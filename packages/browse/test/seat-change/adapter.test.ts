import { afterEach, describe, it, expect } from 'vitest';
import http from 'node:http';
import { createSeatFixtureBrowser, SEAT_ORIGIN } from '../../src/seat-change/index.js';
import { gatedActionDigest } from '../../../contract/src/gated-action.js';
import type { ApprovalConsumeResult, ApprovalTokenVerifier } from '../../../contract/src/gated-action.js';
import type { SeatBrowserPort } from '../../../contract/src/seat-change.js';
import type { BrowserDriver, DisposableBrowser } from '../../src/drivers/driver.js';
import { LocalDisposableDriver } from '../../src/drivers/local-disposable.js';
import { startAirlineFixture } from '../../fixtures/seat-change/airline.js';
import { scope } from '../helpers.js';
const env = () => ({ TM8_BROWSE_CHAT:'1', TM8_WHATSAPP_SEAT_AGENT:'1', TM8_BROWSE_MODE:'fixture', TM8_BRIDGE_ASKS:'1' });
const request = { pnr:'ZYX123', surname:'Finch', passenger:'Ada Finch', leg:'FX100', preference:'window' as const };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const f of cleanups.splice(0).reverse()) await f(); });
/** Deliberate Page double: HTTP fixture/proxy/effects are real; this is NOT Chromium evidence. */
function pageDoubleDriver() {
  let closed = false, proxyUrl = '';
  async function send(target: string, method = 'GET', body = '') {
    const proxy = new URL(proxyUrl);
    return new Promise<number>((resolve, reject) => {
      const req = http.request({hostname:proxy.hostname, port:proxy.port, path:target, method, headers:{'proxy-authorization':'Basic '+Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64'), 'content-type':'application/x-www-form-urlencoded'}}, res => {res.resume();res.on('end',()=>resolve(res.statusCode!));}); req.on('error',reject);req.end(body);
    });
  }
  const driver: BrowserDriver = { kind:'local-disposable', async launch({ proxyServer }) {
    proxyUrl = proxyServer;
    let html = '', url = '';
    const proxy = new URL(proxyServer);
    const page = { async goto(target: string) {
      url = target;
      html = await new Promise<string>((resolve,reject) => {
        const req = http.get({ hostname:proxy.hostname, port:proxy.port, path:target, headers:{ 'proxy-authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64') } }, res => { let data=''; res.on('data',c => data+=c); res.on('end',() => res.statusCode === 200 ? resolve(data) : reject(Error('proxy_refused'))); }); req.on('error',reject);
      });
    }, url: () => url, locator: (selector: string) => ({ count: async () => 1, getAttribute: async (name: string) => name === 'action' ? '/commit' : 'post', locator: () => ({textContent:async () => 'Confirm seat'}), textContent: async () => selector === '#seat-fixture-data' ? /id="seat-fixture-data">(.*?)<\/script>/s.exec(html)?.[1] ?? null : null }) };
    return { page, context:{}, profilePath:'/synthetic-not-a-profile', close:async () => {closed=true;} } as unknown as DisposableBrowser;
  } };
  return { driver, send, closed: () => closed };
}
async function setup(driver?: BrowserDriver) {
  const fixture = await startAirlineFixture(); cleanups.push(fixture.close);
  let spent=false, calls=0;
  let rejection: Exclude<ApprovalConsumeResult,{ok:true}>['reason'] | undefined;
  const verifier: ApprovalTokenVerifier = { consume: async (token, binding) => { calls++; if (rejection) return {ok:false,reason:rejection}; if (token!=='synthetic-token' || binding.taskId!==scope.taskId) return {ok:false,reason:'wrong_task'}; if (spent) return {ok:false,reason:'spent'}; spent=true; return {ok:true,tokenId:'fixture-token-1'}; } };
  const flags=env(), fake=pageDoubleDriver();
  const port=await createSeatFixtureBrowser({driver:driver??fake.driver, authority:{current:()=>scope}, scope, fixtureBase:fixture.base, verifier, env:flags});
  cleanups.push(()=>port.close());
  return { fixture, port, flags, fake, calls:()=>calls, reject:(r:typeof rejection)=>{rejection=r;} };
}
const grant = (review: Awaited<ReturnType<SeatBrowserPort['review']>>) => ({id:'fixture-ask',token:'synthetic-token',actionDigest:gatedActionDigest(review.action),expiresAt:new Date(Date.now()+60000).toISOString()});
describe('seat adapter, HTTP fixture with Page double',()=>{
  it('uses controller canonical lines and preserves restrictions within eight lines',async()=>{
    const {port,fixture}=await setup();
    fixture.state.document.seats[0]!.restrictions=['First condition','Second condition'];
    const r=await port.review(request,'12A');
    expect(r.action.summaryLines).toEqual([
      'Booking: ZYX123','Passenger: Ada Finch','Flight: FX100','Departure: 2030-12-06 23:40',
      `Seat: ${r.seat.label}`,'Restriction: First condition','Restriction: Second condition',
      `Revision: ${fixture.state.document.revision}; POST /commit; Seat ID: 12A; Total: INR 0 minor units`,
    ]);
    fixture.state.document.seats[0]!.restrictions.push('Third condition');
    await expect(port.review(request,'12A')).rejects.toThrow('review_unavailable');
  });
  it('asks only missing surname, passenger and leg; refuses mismatches',async()=>{
    const {port,fixture}=await setup();
    expect(await port.inspect({pnr:'ZYX123',preference:'window'})).toMatchObject({kind:'missing',field:'surname'});
    expect(await port.inspect({pnr:'ZYX123',surname:'Finch',preference:'window'})).toMatchObject({kind:'missing',field:'passenger'});
    expect(await port.inspect({...request,leg:undefined})).toMatchObject({kind:'missing',field:'leg'});
    expect(await port.inspect({...request,departureDate:'2031-12-06'})).toMatchObject({kind:'unavailable'});
    expect(await port.inspect({...request,pnr:'OTHER1'})).toMatchObject({kind:'unavailable'});
    expect(fixture.state.effects).toBe(0);
  });
  it('reads exact prices and geometry, and refuses occupied/aisle/unknown review',async()=>{
    const {port}=await setup(); expect(await port.inspect(request)).toMatchObject({kind:'booking',booking:{pnr:'ZYX123',seats:expect.arrayContaining([expect.objectContaining({id:'14F',amountMinor:65000})])}});
    for (const id of ['13A','12C','12B','99A']) await expect(port.review(request,id)).rejects.toThrow('seat_unavailable');
  });
  it('requires canonical approval, consumes once, exact receipt is read-only',async()=>{
    const {port,fixture,calls}=await setup(); const review=await port.review(request,'12A');
    expect(review.action).toMatchObject({kind:'check_in',origin:SEAT_ORIGIN,amountMinor:0,currency:'INR'});
    expect(review.action.summaryLines).toEqual(expect.arrayContaining(['Booking: ZYX123', 'Passenger: Ada Finch', 'Flight: FX100', 'Departure: 2030-12-06 23:40', 'Seat: 12A', 'Restriction: No extra legroom']));
    expect(await port.receipt(review)).toBeNull(); expect(fixture.state.attempts).toBe(0);
    await port.confirmFree(review,grant(review)); expect(calls()).toBe(1); expect(fixture.state.effects).toBe(1);
    expect(await port.receipt(review)).toEqual({pnr:'ZYX123',passenger:'Ada Finch',leg:'FX100',seat:'12A',references:[{label:'Fixture reference',value:'Fx-Receipt-aB09'}]});
    await expect(port.confirmFree(review,grant(review))).rejects.toThrow('already_attempted'); expect(fixture.state.attempts).toBe(1);
  });
  for (const reason of ['missing','unknown','expired','spent','wrong_action','wrong_task'] as const) it(`independent verifier refuses ${reason}`,async()=>{
    const {port,fixture,reject}=await setup(); reject(reason); const r=await port.review(request,'12A'); await expect(port.confirmFree(r,grant(r))).rejects.toThrow(`approval_${reason}`); expect(fixture.state.attempts).toBe(0);
  });
  it('pay always refuses before consuming or dispatching',async()=>{
    const {port,fixture,calls}=await setup(); const r=await port.review(request,'14F'); expect(r.action.kind).toBe('pay'); await expect(port.confirmFree(r,grant(r))).rejects.toThrow('payment_handoff_required'); expect(calls()).toBe(0);expect(fixture.state.attempts).toBe(0);
  });
  for (const change of ['price','restriction','revision','passenger','leg','sold'] as const) it(`invalidates stale ${change}`,async()=>{
    const {port,fixture,calls}=await setup(); const r=await port.review(request,'12A'),d=fixture.state.document;
    if(change==='price')d.seats[0]!.amountMinor=100;
    if(change==='restriction')d.seats[0]!.restrictions.push('Changed');
    if(change==='revision')d.revision++;
    if(change==='passenger')d.passengers=['Ben Finch'];
    if(change==='leg')d.legs=['FX200'];
    if(change==='sold')d.seats[0]!.available=false;
    await expect(port.confirmFree(r,grant(r))).rejects.toThrow(); expect(calls()).toBe(0);expect(fixture.state.attempts).toBe(0);
  });
  it('rejects caller changes to action and seat',async()=>{
    const {port,fixture}=await setup(); const r=await port.review(request,'12A'); r.action.origin='http://evil.test'; await expect(port.confirmFree(r,grant(r))).rejects.toThrow('stale_review'); expect(fixture.state.effects).toBe(0);
  });
  for(const challenge of ['otp','captcha','password','payment'] as const) it(`pauses for ${challenge}`,async()=>{
    const {port,fixture}=await setup(); fixture.state.document.challenge=challenge; expect(await port.inspect(request)).toEqual({kind:'challenge',reason:challenge}); await expect(port.review(request,'12A')).rejects.toThrow('review_unavailable'); expect(fixture.state.effects).toBe(0);
  });
  it('ambiguous dispatch is never retried and receipt reconciles',async()=>{
    const {port,fixture}=await setup(); const r=await port.review(request,'12A'); fixture.state.ambiguous=true; await expect(port.confirmFree(r,grant(r))).rejects.toThrow(); await expect(port.confirmFree(r,grant(r))).rejects.toThrow('already_attempted'); expect(await port.receipt(r)).toMatchObject({seat:'12A'});expect(fixture.state.effects).toBe(1);
  });
  it('flags and close stop all work, cleanup is idempotent',async()=>{
    const {port,flags,fake}=await setup(); const r=await port.review(request,'12A'); flags.TM8_BROWSE_CHAT='0'; await expect(port.confirmFree(r,grant(r))).rejects.toThrow('seat_disabled'); await port.close();await port.close();expect(fake.closed()).toBe(true);await expect(port.inspect(request)).rejects.toThrow('seat_disabled');
  });
  it('proxy blocks unapproved commit and off-list destinations independently',async()=>{
    const {fake,fixture}=await setup();
    const body=new URLSearchParams({pnr:'ZYX123',passenger:'Ada Finch',leg:'FX100',seat:'12A',revision:'1'}).toString();
    expect(await fake.send(SEAT_ORIGIN+'/commit','POST',body)).not.toBe(200);
    expect(await fake.send('http://evil.test/')).not.toBe(200);
    expect(await fake.send(SEAT_ORIGIN+'/?leak=synthetic')).not.toBe(200);
    expect(fixture.state.attempts).toBe(0);
  });
  it('concurrent confirmations permit one effect',async()=>{
    const {port,fixture}=await setup();const r=await port.review(request,'12A');
    const results=await Promise.allSettled([port.confirmFree(r,grant(r)),port.confirmFree(r,grant(r))]);
    expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(fixture.state.effects).toBe(1);
  });
  it('cancellation during verifier consumption prevents dispatch',async()=>{
    const fixture=await startAirlineFixture();cleanups.push(fixture.close);
    let resume!:()=>void;let entered!:()=>void;const ready=new Promise<void>(r=>{entered=r;});
    const port=await createSeatFixtureBrowser({driver:pageDoubleDriver().driver,authority:{current:()=>scope},scope,fixtureBase:fixture.base,env:env(),verifier:{consume:async()=>{entered();await new Promise<void>(r=>{resume=r;});return {ok:true,tokenId:'cancelled-token'};}}});cleanups.push(()=>port.close());
    const r=await port.review(request,'12A');const confirming=port.confirmFree(r,grant(r));await ready;await port.close();resume();await expect(confirming).rejects.toThrow('seat_disabled');expect(fixture.state.attempts).toBe(0);
  });
  it('unset or unknown flags prevent launch',async()=>{
    const fake=pageDoubleDriver(); for(const flags of [{}, {...env(),TM8_BROWSE_MODE:'live'}, {...env(),TM8_BRIDGE_ASKS:'true'}]) await expect(createSeatFixtureBrowser({driver:fake.driver,authority:{current:()=>scope},scope,fixtureBase:'http://127.0.0.1:1',verifier:{consume:async()=>({ok:false,reason:'missing'})},env:flags})).rejects.toThrow('seat_disabled');
  });
});
const browserDescribe=process.env.TM8_BROWSE_BROWSER_TEST==='1'?describe:describe.skip;
browserDescribe('seat adapter actual sandboxed Chromium',()=>{
  it('reads fixture, approves free seat, reconciles and cleans profile',async()=>{
    const driver=new LocalDisposableDriver({mode:'fixture',executablePath:process.env.TM8_BROWSE_EXECUTABLE,env:{LD_LIBRARY_PATH:'/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu',LD_PRELOAD:'/home/tm8/prod-data/tools/browser/nopkey.so',FONTCONFIG_FILE:'/home/tm8/prod-data/tools/browser/fonts.conf'}});
    const {port,fixture}=await setup(driver); const r=await port.review(request,'12A'); await port.confirmFree(r,grant(r));expect(await port.receipt(r)).toMatchObject({seat:'12A'});expect(fixture.state.effects).toBe(1);await port.close();
  },30000);
});

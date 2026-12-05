/** Real fixture HTTP/proxy + connected production adapters; Page/asks doubles, NOT Chromium evidence. */
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { SeatChangeFlow } from '../../../browse-chat/src/seat-change.js';
import { createSeatFixtureBrowser } from '../../../browse/src/seat-change/index.js';
import { startAirlineFixture } from '../../../browse/fixtures/seat-change/airline.js';
import type { BrowserDriver, DisposableBrowser } from '../../../browse/src/drivers/driver.js';
import { gatedActionDigest, type BridgeAskView, type ApprovalTokenVerifier, type SeatMessage } from '@tm8/contract';
import { createSeatBridgeSession } from '../../src/bridges/seat-agent/index.js';
import { validateOpenAsk, type BridgeAsks } from '../../src/bridges/asks/service.js';
import type { Db } from '../../src/db/types.js';
function pageDouble(): BrowserDriver {
  return { kind:'remote-cdp', async launch({proxyServer}) {
    const proxy=new URL(proxyServer); let html='',url='';
    const page={async goto(target:string){url=target;html=await new Promise<string>((resolve,reject)=>{
      const req=http.get({hostname:proxy.hostname,port:proxy.port,path:target,headers:{'proxy-authorization':'Basic '+Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}},res=>{let data='';res.on('data',c=>data+=c);res.on('end',()=>res.statusCode===200?resolve(data):reject(Error('proxy refused')));});req.on('error',reject);
    });},url:()=>url,locator:(selector:string)=>({count:async()=>1,getAttribute:async(name:string)=>name==='action'?'/commit':'post',locator:()=>({textContent:async()=>'Confirm seat'}),textContent:async()=>selector==='#seat-fixture-data'?/id="seat-fixture-data">(.*?)<\/script>/s.exec(html)?.[1]??null:null})};
    return {page,context:{},profilePath:'remote:synthetic-page-double',close:async()=>{}} as unknown as DisposableBrowser;
  }};
}
const flags=()=>({TM8_BROWSE_CHAT:'1',TM8_WHATSAPP_SEAT_AGENT:'1',TM8_BROWSE_MODE:'fixture',TM8_BRIDGE_ASKS:'1'});
describe('connected seat conversation, bridge ask and guarded browser fixture',()=>{
  it('looks up missing details, selects, approves once and confirms the exact fixture receipt',async()=>{
    const fixture=await startAirlineFixture();fixture.state.document.passengers=['Ada Finch'];fixture.state.document.legs=['FX100'];
    const task=randomUUID(),owner=randomUUID(),bridgeId=randomUUID(),identity='identity-1',session=randomUUID();
    const scope={ownerId:owner,taskId:task,sessionId:session,jobId:randomUUID(),policyVersion:1};
    let grants=0,consumes=0,discarded=0;const sent:SeatMessage[]=[];const views=new Map<string,BridgeAskView>();const tokens=new Map<string,string>();
    const verifier:ApprovalTokenVerifier={async consume(token,binding){const expected=tokens.get(token);if(!expected)return{ok:false,reason:'spent'};if(binding.taskId!==task)return{ok:false,reason:'wrong_task'};if(binding.digest!==expected)return{ok:false,reason:'wrong_action'};tokens.delete(token);consumes++;return{ok:true,tokenId:'synthetic-token-id'};}};
    const asks={...verifier,async open(_identity:string,raw:Parameters<BridgeAsks['open']>[1]){
      const input=validateOpenAsk(raw),id=randomUUID();const view:BridgeAskView={id,kind:input.ask.kind,status:'answered',bridgeId,taskId:task,expiresAt:new Date(Date.now()+60_000).toISOString(),noticeMessageId:null,delivery:'pending'};
      if(input.ask.kind==='choice')view.optionId='12A';
      if(input.ask.kind==='approval'){grants++;const token='tm8a_'+'a'.repeat(43);const digest=gatedActionDigest(input.ask.action);tokens.set(token,digest);view.grant={id,token,actionDigest:digest,expiresAt:view.expiresAt};}
      views.set(id,view);return view;
    },async get(_identity:string,id:string){return views.get(id)!;},async cancel(_identity:string,id:string){const view=views.get(id)!;if(view.grant)tokens.delete(view.grant.token);return view;}} as BridgeAsks;
    const browser=await createSeatFixtureBrowser({driver:pageDouble(),authority:{current:()=>scope},scope,fixtureBase:fixture.base,verifier,env:flags()});
    const bridge=await createSeatBridgeSession({env:flags,binding:{identityId:identity,bridgeId,taskId:task,approverMemberId:owner},authorize:async()=>true,asks,db:{} as Db,discardTask:()=>{discarded++;},notice:async(_db,input)=>{sent.push({kind:'text',text:input.text});return{messageId:randomUUID(),delivery:{status:'pending',outboxId:randomUUID()}};}});
    if(!bridge)throw Error('fixture bridge absent');
    const flow=new SeatChangeFlow({env:flags(),ownerId:owner,taskId:task,browserSessionId:session,origin:'http://seat-fixture.test',browser,bridge,approvalVerifier:verifier,discardTaskValues:()=>{discarded++;},terminalNotice:async text=>{sent.push({kind:'text',text});}});
    try{
      await flow.start('Get a window seat on booking ZYX123');expect(flow.state).toBe('collecting');expect(fixture.state.effects).toBe(0);
      await flow.handleUser('Finch');expect(flow.state).toBe('completed');expect(fixture.state.effects).toBe(1);expect(grants).toBe(1);expect(consumes).toBe(1);expect(discarded).toBeGreaterThan(0);
      const text=sent.flatMap(m=>m.kind==='text'?[m.text]:[]).join('\n');expect(text).toContain('Booking reference: ZYX123');expect(text).toContain('Fx-Receipt-aB09');expect(text).not.toMatch(/passport|card|OTP/i);
    }finally{await browser.close();await bridge.close();await fixture.close();}
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Browser } from 'playwright-core';
import { RemoteSeatContainerDriver, type RemoteSeatLease, type RemoteSeatLeaseBroker } from '../../src/seat-change/remote-driver.js';
import { scope } from '../helpers.js';
const flags = () => ({TM8_BROWSE_CHAT:'1',TM8_WHATSAPP_SEAT_AGENT:'1',TM8_BROWSE_MODE:'fixture',TM8_BRIDGE_ASKS:'1'});
const input = {scope,proxyServer:'http://fixture-user:fixture-pass@127.0.0.1:3456'};
const cleanup: Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const f of cleanup.splice(0))await f().catch(()=>{});});
/** Fake authenticated broker and CDP service. No network or real browser proof. */
function service() {
  const lease: RemoteSeatLease = {id:'remote-lease-1',endpoint:'wss://browser.example.test/devtools/browser/lease-1',headers:{Authorization:'Bearer synthetic-only'},expiresAt:Date.now()+60_000,scope:{...scope},proxyServer:input.proxyServer,attestationId:'authenticated-attestation-1',isolation:{kind:'exclusive-container',freshProfile:true,sandboxEnforced:true,exclusiveTask:true,proxyEnforced:true,directEgressDenied:true,fixtureNetworkOnly:true,downloadsDenied:true,serviceWorkersDenied:true,destroyProfileOnRevoke:true}};
  const page={url:()=> 'about:blank',on:vi.fn()};
  const context={pages:()=>[page],serviceWorkers:()=>[],clearPermissions:vi.fn(async()=>{}),routeWebSocket:vi.fn(async()=>{}),on:vi.fn()};
  const browser={contexts:()=>[context],close:vi.fn(async()=>{}),on:vi.fn()};
  const broker: RemoteSeatLeaseBroker={acquire:vi.fn(async()=>lease),verify:vi.fn(async()=>true),revoke:vi.fn(async()=>{}),destroyed:vi.fn(async()=>true)};
  const connect=vi.fn(async()=>browser as unknown as Browser);
  const env=flags();
  const driver=new RemoteSeatContainerDriver({broker,allowedServiceOrigins:['wss://browser.example.test'],env,connect});
  return {lease,page,context,browser,broker,connect,driver,env};
}
describe('remote container CDP driver with fake service',()=>{
  it('uses exact scoped attested lease and CDP credentials; destroys once',async()=>{
    const s=service(); const runtime=await s.driver.launch(input);cleanup.push(runtime.close);
    expect(s.broker.acquire).toHaveBeenCalledWith(input);expect(s.broker.verify).toHaveBeenCalledWith(s.lease,input);
    expect(s.connect).toHaveBeenCalledWith(s.lease.endpoint,{headers:s.lease.headers,timeout:10000});
    expect(s.context.clearPermissions).toHaveBeenCalledOnce();expect(s.context.routeWebSocket).toHaveBeenCalledOnce();
    await runtime.close();await runtime.close();expect(s.broker.revoke).toHaveBeenCalledExactlyOnceWith(s.lease.id);expect(s.broker.destroyed).toHaveBeenCalledExactlyOnceWith(s.lease.id);expect(s.browser.close).toHaveBeenCalledOnce();
  });
  for(const field of ['freshProfile','sandboxEnforced','exclusiveTask','proxyEnforced','directEgressDenied','fixtureNetworkOnly','downloadsDenied','serviceWorkersDenied','destroyProfileOnRevoke'] as const) it(`refuses absent ${field} isolation proof`,async()=>{
    const s=service();Object.assign(s.lease.isolation,{[field]:false});await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.connect).not.toHaveBeenCalled();expect(s.broker.revoke).toHaveBeenCalledOnce();
  });
  for(const change of ['owner','task','session','proxy','expired','excessive_expiry','http','offlist','url_credentials','query','attestation'] as const) it(`refuses ${change} lease`,async()=>{
    const s=service();
    if(change==='owner')s.lease.scope.ownerId='other';if(change==='task')s.lease.scope.taskId='other';if(change==='session')s.lease.scope.sessionId='other';if(change==='proxy')s.lease.proxyServer='http://other.test';if(change==='expired')s.lease.expiresAt=Date.now()-1;if(change==='excessive_expiry')s.lease.expiresAt=Date.now()+3600000;if(change==='http')s.lease.endpoint='http://browser.example.test/cdp';if(change==='offlist')s.lease.endpoint='wss://evil.test/cdp';if(change==='url_credentials')s.lease.endpoint='wss://user:pass@browser.example.test/cdp';if(change==='query')s.lease.endpoint+='?token=synthetic';if(change==='attestation')s.lease.attestationId='';
    await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.connect).not.toHaveBeenCalled();expect(s.broker.revoke).toHaveBeenCalledOnce();
  });
  it('boolean claims alone cannot substitute for trusted verification',async()=>{
    const s=service();vi.mocked(s.broker.verify).mockResolvedValue(false);await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.connect).not.toHaveBeenCalled();
  });
  it('flags off prevent acquisition; disabling during acquire prevents connection',async()=>{
    const s=service();s.env.TM8_BROWSE_CHAT='0';await expect(s.driver.launch(input)).rejects.toThrow('disabled');expect(s.broker.acquire).not.toHaveBeenCalled();
    s.env.TM8_BROWSE_CHAT='1';vi.mocked(s.broker.acquire).mockImplementation(async()=>{s.env.TM8_BROWSE_CHAT='0';return s.lease;});await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.connect).not.toHaveBeenCalled();
  });
  it('connection failure revokes lease and has no local fallback',async()=>{
    const s=service();s.connect.mockRejectedValue(Error('synthetic connection failure'));await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.connect).toHaveBeenCalledOnce();expect(s.broker.revoke).toHaveBeenCalledOnce();expect(s.broker.destroyed).toHaveBeenCalledOnce();
  });
  it('rejects inherited navigation and multiple contexts',async()=>{
    const s=service();s.page.url=()=> 'https://unrelated.test/';await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.browser.close).toHaveBeenCalledOnce();
    const t=service();t.browser.contexts=()=>[t.context,t.context];await expect(t.driver.launch(input)).rejects.toThrow('isolation_unavailable');
  });
  it('cleanup failure refuses future launches and never reports successful repeated close',async()=>{
    const s=service();const runtime=await s.driver.launch(input);vi.mocked(s.broker.destroyed).mockResolvedValue(false);
    await expect(runtime.close()).rejects.toThrow('isolation_unavailable');await expect(runtime.close()).rejects.toThrow('isolation_unavailable');await expect(s.driver.launch(input)).rejects.toThrow('isolation_unavailable');expect(s.broker.acquire).toHaveBeenCalledOnce();
  });
  it('lease expiry triggers remote revoke and destruction confirmation',async()=>{
    vi.useFakeTimers();try{const s=service();s.lease.expiresAt=Date.now()+500;const runtime=await s.driver.launch(input);cleanup.push(runtime.close);await vi.advanceTimersByTimeAsync(501);expect(s.broker.revoke).toHaveBeenCalledOnce();expect(s.broker.destroyed).toHaveBeenCalledOnce();}finally{vi.useRealTimers();}
  });
});

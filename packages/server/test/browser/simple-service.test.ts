import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// Loaded dynamically so the baseline records behavioral assertions as failures, not a failed suite import.
const load=()=>import('../../src/browser/simple-service.js');
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
function setup(){
  const dir=mkdtempSync(join(tmpdir(),'browser-service-'));dirs.push(dir);
  const binding={jobId:'00000000-0000-4000-8000-000000000001',spaceId:'space',ownerId:'owner',chatId:'chat',replyTo:'message',memberId:'member',bridgeId:'bridge',taskId:'task'};
  let allowed=true,now=100;
  const notice=vi.fn(async()=>{});
  return {dir,binding,notice,setAllowed:(v:boolean)=>{allowed=v;},setTime:(v:number)=>{now=v;},options:{file:join(dir,'jobs.json'),captureOrigin:'https://capture.example.com',authorize:async()=>allowed,notice,now:()=>now}};
}
describe('generic browser host service',()=>{
  it('U1 authenticates capture, burns once, drops values and resumes automatically only after browser ack',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();const s=new BrowserSimpleService(f.options);await s.start(f.binding);
    const h=await s.openInput(f.binding,'https://merchant.example.com');
    expect(h.url).toMatch(/^https:\/\/capture.example.com\/browser-input#/);
    await expect(s.submit(new URL(h.url).hash.slice(1),'other','no-save-fixture-sentinel')).rejects.toThrow();
    await s.submit(new URL(h.url).hash.slice(1),'owner','no-save-fixture-sentinel','space');
    await expect(s.submit(new URL(h.url).hash.slice(1),'owner','second')).rejects.toThrow();expect(f.notice).toHaveBeenCalledTimes(1);
    const value=await s.takeInput(f.binding,h.id);expect(value?.toString()).toBe('no-save-fixture-sentinel');value?.fill(0);
    expect(await s.takeInput(f.binding,h.id)).toBeNull();
    await s.inputComplete(f.binding,h.id);expect(f.notice).toHaveBeenCalledTimes(2);
    await expect(s.inputComplete(f.binding,h.id)).rejects.toThrow();
    expect(readFileSync(f.options.file,'utf8')).not.toContain('no-save-fixture-sentinel');s.close();
  });
  it('U2 fences another group requester, cross-chat use, revocation and callbacks',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();const s=new BrowserSimpleService(f.options);await s.start(f.binding);
    for(const change of [{spaceId:'other-space'},{ownerId:'other'},{chatId:'other'},{replyTo:'other'},{memberId:'other'}])expect(await s.allowed({...f.binding,...change})).toBe(false);
    f.setAllowed(false);expect(await s.allowed(f.binding)).toBe(false);await expect(s.openInput(f.binding,'https://merchant.example.com')).rejects.toThrow();s.close();
  });
  it('U4 recovers once after >24h; a crash after enqueue retries the same durable notice key',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();const first=new BrowserSimpleService(f.options);await first.start(f.binding);first.close();
    f.setTime(49*3600000);let fail=true;const delivered=new Map<string,string>();
    const notice=vi.fn(async(_b:unknown,text:string,key:string)=>{delivered.set(key,text);if(fail)throw new Error('crash after enqueue');});
    const second=new BrowserSimpleService({...f.options,notice});await second.recover();expect(delivered.size).toBe(1);second.close();
    fail=false;const third=new BrowserSimpleService({...f.options,notice});await third.recover();await third.recover();
    expect(delivered.size).toBe(1);expect(notice).toHaveBeenCalledTimes(2);const text=[...delivered.values()][0]!;
    for(const word of ['task','tabs','cookies','input','refs','unknown'])expect(text).toContain(word);
    expect(await third.allowed(f.binding)).toBe(false);third.close();
  });
  it('U4 invalidates interrupted jobs on bridge process change but not socket reconnect',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();const s=new BrowserSimpleService(f.options);
    await s.bridgeHello('runtime','boot-a',['bridge']);await s.start(f.binding);
    await s.bridgeHello('runtime','boot-a',['bridge']);expect(f.notice).not.toHaveBeenCalled();
    await s.bridgeHello('runtime','boot-b',['bridge']);await s.bridgeHello('runtime','boot-b',['bridge']);
    expect(f.notice).toHaveBeenCalledTimes(1);expect(await s.allowed(f.binding)).toBe(false);s.close();
  });
  it('U4 child cleanup cannot erase a restart notice still waiting for enqueue',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();let fail=true;
    const notice=vi.fn(async()=>{if(fail)throw new Error('outbox temporarily unavailable');});
    const s=new BrowserSimpleService({...f.options,notice});await s.bridgeHello('runtime','a',['bridge']);await s.start(f.binding);
    await s.bridgeHello('runtime','b',['bridge']);await s.finish(f.binding);fail=false;await s.recover();
    expect(notice).toHaveBeenCalledTimes(2);expect(readFileSync(f.options.file,'utf8')).toContain('notified');s.close();
  });
  it('U1 expires and wipes input; missing capture configuration gives a truthful refusal',async()=>{
    const {BrowserSimpleService}=await load();const f=setup();const s=new BrowserSimpleService(f.options);await s.start(f.binding);const h=await s.openInput(f.binding,'https://merchant.example.com');
    await s.submit(new URL(h.url).hash.slice(1),'owner','no-save-fixture-sentinel','space');f.setTime(301000);await expect(s.takeInput(f.binding,h.id)).rejects.toThrow();s.close();
    const off=new BrowserSimpleService({...f.options,captureOrigin:undefined});await off.finish(f.binding);const next={...f.binding,jobId:'00000000-0000-4000-8000-000000000002'};await off.start(next);await expect(off.openInput(next,'https://merchant.example.com')).rejects.toThrow('capture');off.close();
  });
});

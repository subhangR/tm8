import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserSimpleService } from '../../src/browser/simple-service.js';
import { createSimpleBrowserRoute } from '../../src/browser/simple-route.js';
import { simpleBrowserHost } from '../../../mcp/src/browser/simple-host.js';
import type { RequestIdentity } from '../../src/http/types.js';
const cleanups:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const close of cleanups.splice(0))await close();});
async function setup(){
  const dir=mkdtempSync(join(tmpdir(),'browser-route-'));const file=join(dir,'jobs.json');
  const notices:string[]=[];let binding:any;
  const service=new BrowserSimpleService({file,captureOrigin:'https://capture.example.com',authorize:async()=>true,notice:async(_b,text)=>{notices.push(text);}});
  const route=createSimpleBrowserRoute({service,captureOrigin:'https://capture.example.com',
    resolveIdentity:async headers=>{
      const key=headers.authorization;
      if(key==='Bearer runtime')return {kind:'bearer',authKind:'agent_runtime',identityId:'owner',runtimeChatId:'chat',sessionId:'runtime'};
      if(key==='Bearer human'||key==='Bearer foreign'||key==='Bearer pinned')return {kind:'bearer',authKind:'browser',identityId:key==='Bearer foreign'?'other':'owner',sessionSpaceId:key==='Bearer pinned'?'other-space':'space'};
      return {kind:'anonymous'};
    },binding:async(identity:RequestIdentity,jobId:string)=>binding={jobId,spaceId:'space',ownerId:identity.identityId!,chatId:'chat',replyTo:'message',memberId:'member',bridgeId:'bridge'}});
  const server=createServer((req,res)=>{void route(req,res).then(handled=>{if(!handled){res.statusCode=404;res.end();}});});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${(server.address() as any).port}`;
  cleanups.push(async()=>{service.close();await new Promise<void>(r=>server.close(()=>r()));rmSync(dir,{recursive:true,force:true});});
  const host=simpleBrowserHost({TM8_BROWSER_HOST_URL:base,TM8_BROWSER_HOST_TOKEN:'runtime'});
  const submit=(token:string,id:string,value:string,origin='https://capture.example.com')=>fetch(`${base}/browser-input/submit`,{method:'POST',headers:{authorization:`Bearer ${token}`,origin,'content-type':'application/json'},body:JSON.stringify({id,value})});
  return {base,host,notices,submit,service,file};
}
describe('separate no-save HTTP transport',()=>{
  it('drives the real loopback host client; capture cookie identity must match and model-visible link cannot consume',async()=>{
    const f=await setup();await f.host.start();expect(await f.host.authorize()).toBe(true);
    const handoff=await f.host.requestInput({origin:'https://merchant.example.com',purpose:'private-field'});const capture=new URL(handoff.url).hash.slice(1);
    expect(capture).not.toBe(handoff.id);expect(f.notices.join('\n')).not.toContain(handoff.id);
    expect((await f.submit('foreign',capture,'no-save-fixture-sentinel')).status).toBe(403);
    expect((await f.submit('human',capture,'no-save-fixture-sentinel','https://foreign.example.com')).status).toBe(403);
    expect((await f.submit('runtime',capture,'no-save-fixture-sentinel')).status).toBe(403);
    expect((await f.submit('pinned',capture,'no-save-fixture-sentinel')).status).toBe(403);
    expect((await f.submit('human',capture,'no-save-fixture-sentinel')).status).toBe(200);
    expect((await f.submit('human',capture,'second')).status).toBe(403);
    const secret=await f.host.takeInput(handoff.id,new AbortController().signal);expect(secret.toString()).toBe('no-save-fixture-sentinel');secret.fill(0);
    await f.host.inputComplete(handoff.id);expect(f.notices).toHaveLength(2);
    expect(readFileSync(f.file,'utf8')).not.toContain('no-save-fixture-sentinel');await f.host.finish();
  });
  it('serves a no-store capture page with no third-party assets or secret query parameters',async()=>{
    const f=await setup();const response=await fetch(`${f.base}/browser-input`);const text=await response.text();
    expect(response.headers.get('cache-control')).toContain('no-store');expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(text).toContain("history.replaceState");expect(text).toContain("'x-tm8-client':'browser-private-entry'");expect(text).not.toContain('localStorage');expect(text).not.toContain('<script src=');
    expect((await fetch(`${f.base}/v2/browser-simple`,{method:'POST',body:'{"operation":"start"}'})).status).toBe(403);
  });
});

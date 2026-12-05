import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, chmod, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createConfiguredGeneralBrowserProviders } from '../../src/bridges/general-browser-provider.js';
import { ChatLaunchDirectory } from '../../src/chat/credential-boundary.js';
import type { Db } from '../../src/db/types.js';
const owner='019f0000-0000-7000-8000-000000000001',task='019f0000-0000-7000-8000-000000000002',session='019f0000-0000-7000-8000-000000000003',space='019f0000-0000-7000-8000-000000000004';
const roots:string[]=[];afterEach(async()=>{for(const path of roots.splice(0))await rm(path,{recursive:true,force:true});});
async function fixture(local=false){
 const dir=await mkdtemp(join(tmpdir(),'browser-provider-'));roots.push(dir);
 const configPath=join(dir,'node.json');const node={...(local?{}:{transport:'remote'}),brokerUrl:'https://gateway.example/leases',brokerHeaders:{Authorization:'SYNTHETIC_NODE_ONLY'},serviceOrigins:['wss://gateway.example'],publicOrigins:['https://example.com']};
 await writeFile(configPath,JSON.stringify(node),{mode:0o600});
 const env={TM8_GENERAL_BROWSER:'1',TM8_GENERAL_BROWSER_READONLY:'1',TM8_GENERAL_BROWSER_NODE_CONFIG:configPath};
 let tasks=[task],denyRevoke=false,wrong=false,broaden=false,badExpiry=false;let binding={ownerId:owner,sessionId:session,taskId:task};let expiresAt='';
 const query=vi.fn(async()=>tasks.map(id=>({id})));const db={tx:async(_claims,fn)=>fn({query})} as unknown as Db;
 const calls:any[]=[];
 const request=vi.fn(async(url,init)=>{
   const body=JSON.parse(init.body);calls.push({url,body,headers:init.headers});expect(init.redirect).toBe('error');
   if(body.operation==='revoke')return new Response(JSON.stringify({ok:!denyRevoke}));
   if(body.operation==='acquire'){
     expiresAt=new Date(Date.now()+600000).toISOString();binding={ownerId:wrong?'019f0000-0000-7000-8000-000000000099':owner,sessionId:session,taskId:task};
     return new Response(JSON.stringify({leaseId:body.leaseId,config:{...(local?{local:{proxyServer:'http://scope:synthetic@127.0.0.1:43210'}}:{transport:'remote'}),binding,expiresAt,endpoint:{url:'wss://gateway.example/cdp',headers:{Authorization:'SYNTHETIC_SCOPED_ONLY'},allowedOrigins:['wss://gateway.example']},authorization:{url:'https://gateway.example/authorize',headers:{Authorization:'SYNTHETIC_SCOPED_ONLY'}},publicOrigins:[broaden?'https://other.example':'https://example.com'],publicEgressEnforced:true}}));
   }
   return new Response(JSON.stringify({ok:true,binding,expiresAt:badExpiry?'bad':expiresAt}));
 }) as typeof fetch;
 const context={sessionId:session,spaceId:space,teamMemberId:owner,taskIds:[task],cwd:dir,resume:false};
 return {dir,configPath,env,db,request,calls,query,context,setTasks:(t:string[])=>{tasks=t;},wrong:()=>{wrong=true;},broaden:()=>{broaden=true;},deny:(v:boolean)=>{denyRevoke=v;},badExpiry:()=>{badExpiry=true;}};
}
describe('configured production remote browser providers',()=>{
 it('does nothing by default and refuses public node configuration',async()=>{
  const f=await fixture();expect(await createConfiguredGeneralBrowserProviders({env:{},dataDir:f.dir,db:f.db,request:f.request})).toBeNull();expect(f.request).not.toHaveBeenCalled();
  await chmod(f.configPath,0o644);await expect(createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request})).rejects.toThrow(/blocked/);expect(f.request).not.toHaveBeenCalled();
 });
 it('mints scoped worker files from trusted context, isolates broker credentials and revokes on session end',async()=>{
  const f=await fixture(),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  const approved=await p.worker({identityId:owner,authKind:'agent'},f.context);expect(approved?.binding).toEqual({ownerId:owner,sessionId:session,taskId:task,allowedHosts:['example.com']});
  const bytes=await readFile(approved!.configPath!);expect(createHash('sha256').update(bytes).digest('hex')).toBe(approved!.configSha256);expect(bytes.toString()).not.toContain('SYNTHETIC_NODE_ONLY');expect((await stat(approved!.configPath!)).mode&0o777).toBe(0o600);
  expect(f.calls[0].body.source).toEqual({ownerId:owner,spaceId:space,sessionId:session,taskIds:[task]});
  await p.releaseSession(session);await expect(stat(approved!.configPath!)).rejects.toThrow();expect(f.calls.at(-1).body.operation).toBe('revoke');await p.close();
 });
 it('requests guarded local transport by default and publishes only its scoped proxy configuration',async()=>{
  const f=await fixture(true),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  const launch=await p.worker({identityId:owner},f.context);
  expect(f.calls[0].body.transport).toBe('local');
  const config=JSON.parse(await readFile(launch!.configPath!,'utf8'));expect(config.transport).toBeUndefined();
  expect(config.local.proxyServer).toBe('http://scope:synthetic@127.0.0.1:43210');expect(config.publicOrigins).toEqual(['https://example.com']);
  await p.releaseSession(session);await p.close();
 });
 it('does not invent a task for unscoped chat and supports authenticated scoped chat with live revalidation',async()=>{
  const f=await fixture(),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  const input={chatId:session,requesterIdentityId:owner,requesterAuthKind:'browser',spaceId:space} as any;
  f.setTasks([]);expect(await p.chat.prepare(input,{} as any,{} as any,[])).toBeNull();expect(f.request).not.toHaveBeenCalled();
  f.setTasks([task]);const lease=(await p.chat.prepare(input,{} as any,{} as any,[]))!;await lease.revalidate();
  f.badExpiry();await expect(lease.revalidate()).rejects.toThrow(/blocked/);f.setTasks([]);await expect(lease.revalidate()).rejects.toThrow(/blocked/);await lease.release();await p.close();
 });
 it('rejects untrusted authority before contacting broker',async()=>{
  const f=await fixture(),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  for(const auth of [{},{identityId:owner,authKind:'link'},{identityId:owner,viaLinkId:'link'}])await expect(p.worker(auth,f.context)).rejects.toThrow(/blocked/);
  expect(f.request).not.toHaveBeenCalled();await p.close();
 });
 it('burns and revokes wrong owner or widened host leases using the client-selected id',async()=>{
  for(const mode of ['wrong','broaden'] as const){const f=await fixture();f[mode]();const p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
   await expect(p.worker({identityId:owner},f.context)).rejects.toThrow(/blocked/);expect(f.calls.at(-1).body.operation).toBe('revoke');expect(f.calls.at(-1).body.leaseId).toBe(f.calls[0].body.leaseId);await p.close();}
 });
 it('keeps failed revocation retryable while deleting the local capability immediately',async()=>{
  const f=await fixture(),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  const a=await p.worker({identityId:owner},f.context);f.deny(true);await expect(p.releaseSession(session)).rejects.toThrow(/blocked/);await expect(stat(a!.configPath!)).rejects.toThrow();f.deny(false);await p.releaseSession(session);await p.close();
 });
 it('attempts remote revoke when local cleanup fails and retains retry state',async()=>{
  const f=await fixture(),p=(await createConfiguredGeneralBrowserProviders({env:f.env,dataDir:f.dir,db:f.db,request:f.request}))!;
  await p.worker({identityId:owner},f.context);
  const removal=vi.spyOn(ChatLaunchDirectory.prototype,'release').mockRejectedValueOnce(new Error('synthetic IO failure'));
  await expect(p.releaseSession(session)).rejects.toThrow(/blocked/);
  expect(f.calls.filter(c=>c.body.operation==='revoke')).toHaveLength(1);
  removal.mockRestore();await p.releaseSession(session);expect(f.calls.filter(c=>c.body.operation==='revoke')).toHaveLength(2);await p.close();
 });

});

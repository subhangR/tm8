/** Production composition for a private, operator-approved remote lease broker. */
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { GeneralBrowserLaunchProvider, GeneralBrowserSurfaceInput } from '@tm8/execution';
import { ChatLaunchDirectory } from '../chat/credential-boundary.js';
import type { ChatGeneralBrowserPreparation } from '../chat/harness-composition.js';
import type { Db, DbClaims } from '../db/types.js';

interface Binding { ownerId:string; sessionId:string; taskId:string }
interface LeaseConfig {
  binding:Binding; expiresAt:string; transport?:'local'|'remote';
  local?:{proxyServer:string;executablePath?:string;scratchRoot?:string};
  endpoint:{url:string;headers:Record<string,string>;allowedOrigins:string[]};
  authorization:{url:string;headers:Record<string,string>};
  publicOrigins:string[]; publicEgressEnforced:true;
}
interface NodeConfig { transport?:'local'|'remote'; brokerUrl:string; brokerHeaders:Record<string,string>; serviceOrigins:string[]; publicOrigins:string[] }
interface Lease { config:Pick<GeneralBrowserSurfaceInput,'env'|'binding'|'configPath'|'configSha256'>; release():Promise<void>; revalidate():Promise<void> }
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const refused=()=>new Error('General browser blocked: approved lease service or task authorization unavailable');
const headers=(raw:unknown):raw is Record<string,string> => !!raw && typeof raw==='object' && !Array.isArray(raw)
  && Object.keys(raw).length>0 && Object.entries(raw).every(([k,v])=>!!k && typeof v==='string' && !!v && !/[\r\n]/.test(k+v));
const same=(a:Binding,b:Binding)=>a.ownerId===b.ownerId && a.sessionId===b.sessionId && a.taskId===b.taskId;
const tls=(raw:string)=>{const u=new URL(raw);if(u.protocol!=='https:' || u.username || u.password || u.search || u.hash)throw refused();return u;};
function origins(raw:unknown):string[] {
  if(!Array.isArray(raw)||!raw.length||raw.length>32)throw refused();
  return raw.map(v=>{const u=tls(v);if(u.pathname!=='/'||u.port||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)||/\.(local|localhost|internal|test|invalid)$/i.test(u.hostname))throw refused();return u.origin;});
}
async function readNodeConfig(path:string):Promise<NodeConfig> {
  if(!isAbsolute(path))throw refused();
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const s=await fd.stat();if(!s.isFile()||s.size>16384||(s.mode&0o077)!==0||s.uid!==process.getuid?.())throw refused();
    const c=JSON.parse(await fd.readFile('utf8')) as NodeConfig;
    if(c.transport!==undefined&&!['local','remote'].includes(c.transport))throw refused();
    tls(c.brokerUrl);if(!headers(c.brokerHeaders)||!Array.isArray(c.serviceOrigins)||!c.serviceOrigins.length)throw refused();
    c.serviceOrigins=c.serviceOrigins.map(raw=>{const u=new URL(raw);if(!['https:','wss:'].includes(u.protocol)||u.origin!==raw||u.username||u.password)throw refused();return u.origin;});
    c.publicOrigins=origins(c.publicOrigins);return c;
  }finally{await fd.close();}
}
async function jsonRequest(request:typeof fetch,url:string,auth:Record<string,string>,body:unknown):Promise<unknown> {
  try {
  const res=await request(url,{method:'POST',headers:{...auth,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw refused();
  const reader=res.body?.getReader();if(!reader)throw refused();let length=0;const chunks:Uint8Array[]=[];
  try{for(;;){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>16384)throw refused();chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { throw refused(); }
}
export interface ConfiguredGeneralBrowserProviders {
  worker:GeneralBrowserLaunchProvider;
  chat:ChatGeneralBrowserPreparation;
  releaseSession(sessionId:string):Promise<void>;
  close():Promise<void>;
}
/** No config read, directory, broker call or browser connection while switches are off. */
export async function createConfiguredGeneralBrowserProviders(options:{env:NodeJS.ProcessEnv;dataDir:string;db:Db;request?:typeof fetch}):Promise<ConfiguredGeneralBrowserProviders|null> {
  const {env,db}=options;
  if(env.TM8_GENERAL_BROWSER!=='1'||env.TM8_GENERAL_BROWSER_READONLY!=='1'||!env.TM8_GENERAL_BROWSER_NODE_CONFIG)return null;
  try {
    const node=await readNodeConfig(env.TM8_GENERAL_BROWSER_NODE_CONFIG);
    const request=options.request??fetch;
    const base=await realpath(options.dataDir);
    let closed=false;
    const leases=new Map<string,{sessionId:string;release():Promise<void>}>();
    async function allowed(claims:DbClaims,spaceId:string,sessionId:string,taskIds:string[]):Promise<string[]> {
      if(closed || !UUID.test(claims.identityId??'') || (claims as DbClaims&{viaLinkId?:string}).viaLinkId || claims.authKind==='link'
        || !UUID.test(spaceId)||!UUID.test(sessionId)||!taskIds.length||taskIds.some(t=>!UUID.test(t)))throw refused();
      // Same-space readable tasks only, under the launcher's verified claims/RLS.
      return db.tx(claims,async q=>(await q.query<{id:string}>(`select id from public.entities where id=any($1::uuid[]) and space_id=$2 and kind='task' and deleted_at is null and internal.entity_readable(id) order by id`,[taskIds,spaceId])).map(r=>r.id));
    }
    async function acquire(claims:DbClaims,spaceId:string,sessionId:string,taskIds:string[]):Promise<Lease> {
      const tasks=await allowed(claims,spaceId,sessionId,taskIds);if(!tasks.length)throw refused();
      if(leases.size>=256)throw refused();
      const leaseId=randomUUID();let binding:Binding|undefined;
      const localRoot=await ChatLaunchDirectory.create(base,{chatId:sessionId,generation:0,ownerLeaseId:leaseId,claimFence:leaseId});
      let timer:NodeJS.Timeout|undefined, released=false, inFlight:Promise<void>|undefined;
      const release=async():Promise<void>=>{
        if(released)return;if(inFlight)return inFlight;
        inFlight=(async()=>{
          // Burn the local capability before independent remote revoke. Failure stays retryable.
          let failed=false;
          try { await localRoot.release(); } catch { failed=true; }
          try {
            const result=await jsonRequest(request,node.brokerUrl,node.brokerHeaders,{operation:'revoke',leaseId,...(binding?{binding}:{})}) as {ok?:boolean};
            if(result.ok!==true)failed=true;
          } catch { failed=true; }
          if(failed)throw refused();
          released=true;clearTimeout(timer);leases.delete(leaseId);
        })().finally(()=>{inFlight=undefined;});return inFlight;
      };
      leases.set(leaseId,{sessionId,release});
      try {
        const response=await jsonRequest(request,node.brokerUrl,node.brokerHeaders,{operation:'acquire',leaseId,source:{ownerId:claims.identityId,spaceId,sessionId,taskIds:tasks},transport:node.transport??'local',publicOrigins:node.publicOrigins,ttlSeconds:1200}) as {leaseId?:string;config?:LeaseConfig};
        const c=response.config;binding=c?.binding;
        if(c) {
          if((c.transport??'local')!==(node.transport??'local'))throw refused();
          if(c.transport!=='remote') {
            const proxy=new URL(c.local?.proxyServer??'');
            if(proxy.protocol!=='http:'||proxy.hostname!=='127.0.0.1'||!proxy.port||!proxy.username||!proxy.password||proxy.pathname!=='/'||proxy.search||proxy.hash
              ||(c.local?.executablePath!==undefined&&!isAbsolute(c.local.executablePath))||(c.local?.scratchRoot!==undefined&&!isAbsolute(c.local.scratchRoot)))throw refused();
          }
        }
        if(closed || response.leaseId!==leaseId || !c || !binding || binding.ownerId!==claims.identityId||binding.sessionId!==sessionId||!tasks.includes(binding.taskId)
          || c.publicEgressEnforced!==true||Date.parse(c.expiresAt)<=Date.now()||!Number.isFinite(Date.parse(c.expiresAt))||Date.parse(c.expiresAt)>Date.now()+1200000
          || !headers(c.endpoint?.headers)||!headers(c.authorization?.headers))throw refused();
        const endpoint=new URL(c.endpoint.url),auth=tls(c.authorization.url);
        if(!['wss:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||!node.serviceOrigins.includes(endpoint.origin)
          || auth.origin!==endpoint.origin.replace(/^wss:/,'https:')||!c.endpoint.allowedOrigins?.includes(endpoint.origin)
          || c.endpoint.allowedOrigins.some(o=>!node.serviceOrigins.includes(o)))throw refused();
        const publicOrigins=origins(c.publicOrigins);if(publicOrigins.some(o=>!node.publicOrigins.includes(o)))throw refused();
        const bytes=JSON.stringify(c);const path=await localRoot.write('browser.json',bytes);
        timer=setTimeout(()=>{void release().catch(()=>{});},Math.max(1,Date.parse(c.expiresAt)-Date.now()));timer.unref();
        const exact=binding;
        return {config:{env:{TM8_GENERAL_BROWSER:'1',TM8_GENERAL_BROWSER_READONLY:'1'},binding:{...exact,allowedHosts:publicOrigins.map(o=>new URL(o).hostname)},configPath:path,configSha256:createHash('sha256').update(bytes).digest('hex')},release,
          async revalidate(){
            if(released||closed||Date.parse(c.expiresAt)<=Date.now()||!(await allowed(claims,spaceId,sessionId,[exact.taskId])).includes(exact.taskId))throw refused();
            const answer=await jsonRequest(request,c.authorization.url,c.authorization.headers,{binding:exact}) as {ok?:boolean;binding?:Binding;expiresAt?:string};
            if(answer.ok!==true||!Number.isFinite(Date.parse(answer.expiresAt??''))||!answer.binding||!same(answer.binding,exact)||Date.parse(answer.expiresAt??'')<=Date.now()||Date.parse(answer.expiresAt??'')>Date.parse(c.expiresAt))throw refused();
          }};
      }catch{await release().catch(()=>{});throw refused();}
    }
    const releaseSession=async(sessionId:string)=>{const results=await Promise.allSettled([...leases.values()].filter(l=>l.sessionId===sessionId).map(l=>l.release()));if(results.some(r=>r.status==='rejected'))throw refused();};
    return {
      worker:async(auth,context)=>{
        const lease=await acquire(auth as DbClaims,context.spaceId,context.sessionId,[...context.taskIds]);
        try { await lease.revalidate(); return {...lease.config,ownerId:lease.config.binding!.ownerId}; }
        catch { await lease.release().catch(()=>{}); throw refused(); }
      },
      chat:{async prepare(input){
        const claims:DbClaims={identityId:input.requesterIdentityId,...(input.requesterAuthKind?{authKind:input.requesterAuthKind}:{}),...(input.requesterAuthSessionId?{authSessionId:input.requesterAuthSessionId}:{})};
        const tasks=await db.tx(claims,async q=>(await q.query<{id:string}>(`select distinct t.id from public.edges e join public.entities t on t.id=e.dst_id where e.src_id=$1 and e.type='about' and e.space_id=$2 and t.space_id=$2 and t.kind='task' and t.deleted_at is null and internal.entity_readable(t.id) order by t.id limit 32`,[input.chatId,input.spaceId])).map(r=>r.id));
        if(!tasks.length)return null; // No invented task or borrowed binding for an unscoped chat.
        return acquire(claims,input.spaceId,input.chatId,tasks);
      }},releaseSession,
      async close(){closed=true;const results=await Promise.allSettled([...leases.values()].map(l=>l.release()));if(results.some(r=>r.status==='rejected'))throw refused();},
    };
  }catch{throw refused();}
}

/** Production WhatsApp composition. Identity, current requester and reply destination come from stored rows. */
import { join } from 'node:path';
import type { Db, DbClaims } from '../db/types.js';
import type { RequestIdentity, IdentityResolver } from '../http/types.js';
import { bridgesWorkerClaims } from '../bridges/outbox.js';
import { BrowserSimpleService, type BrowserJobBinding } from './simple-service.js';
import type {BridgeAsks} from '../bridges/asks/service.js';
import { createSimpleBrowserRoute } from './simple-route.js';
export function createConfiguredSimpleBrowser(options:{db:Db;dataDir:string;resolveIdentity:IdentityResolver;captureOrigin?:string;asks?:BridgeAsks}){
  const {db}=options;
  const claims=(identity:RequestIdentity):DbClaims=>({identityId:identity.identityId,authKind:identity.authKind,authSessionId:identity.sessionId,sessionSpaceId:identity.sessionSpaceId,viaLinkId:identity.viaLinkId});
  async function binding(identity:RequestIdentity,jobId:string):Promise<BrowserJobBinding|null>{
    if(identity.authKind!=='agent_runtime'||!identity.identityId||!identity.runtimeChatId||!identity.sessionId||identity.viaLinkId)return null;
    const rows=await db.query<Omit<BrowserJobBinding,'jobId'>>(claims(identity),`
      select b.space_id as "spaceId",m.identity_id as "ownerId",t.chat_id as "chatId",t.user_message_id as "replyTo",
             m.entity_id as "memberId",b.entity_id as "bridgeId"
        from public.chat_turns t
        join public.members m on m.entity_id=t.requested_by_member_id and m.status='active'
        join public.bridges b on b.target_id=t.chat_id and b.target_kind='chat' and b.provider='whatsapp'
          and b.ended_at is null and b.paused_at is null
        join public.messages requested on requested.entity_id=t.user_message_id
        join public.messages source on source.message_batch_id=requested.message_batch_id and source.anchor_id=b.entity_id
        join public.message_origins origin on origin.message_id=source.entity_id and origin.bridge_id=b.entity_id and origin.direction='in'
       where t.chat_id=$1 and t.state='running' and t.lease_expires_at>now()
         and m.identity_id=$2 and t.claimed_authority->>'identityId'=$2
       order by t.started_at desc limit 1`,[identity.runtimeChatId,identity.identityId]);
    const row=rows[0];return row?{...row,jobId}:null;
  }
  const service:BrowserSimpleService=new BrowserSimpleService({file:join(options.dataDir,'browser-simple','jobs.json'),captureOrigin:options.captureOrigin,
    ...(options.asks?{payments:{
      async ask(b:BrowserJobBinding,prompt:string,ttlSeconds:number){
        if(!b.bridgeId)throw new Error('Payment blocked: WhatsApp bridge unavailable.');
        return options.asks!.open(b.ownerId,{bridgeId:b.bridgeId,approverMemberId:b.memberId,ttlSeconds,ask:{kind:'choice',prompt,options:[{id:'approve',label:'Approve this payment-link handoff once'},{id:'decline',label:'Decline'}]}});
      },
      async answer(b:BrowserJobBinding,id:string):Promise<'pending'|'approve'|'decline'>{
        const a=await options.asks!.get(b.ownerId,id);
        if(a.bridgeId!==b.bridgeId)return 'decline';
        return a.status==='open'?'pending':a.status==='answered'&&a.optionId==='approve'?'approve':'decline';
      },
    }}:{}),
    async authorize(b):Promise<boolean>{
      if(!b.bridgeId||!service.bridgeReady(b.bridgeId))return false;
      // Independent current-inbound check: the configuring identity/session alone is not authority.
      const rows=await db.query<{ok:boolean}>({identityId:b.ownerId,sessionSpaceId:b.spaceId},`
        select true as ok from public.chat_turns t
        join public.members m on m.entity_id=t.requested_by_member_id and m.status='active'
        join public.bridges br on br.entity_id=$4 and br.target_id=t.chat_id and br.ended_at is null and br.paused_at is null
        where t.chat_id=$1 and t.user_message_id=$2 and t.state='running' and t.lease_expires_at>now()
          and m.identity_id=$3 and m.entity_id=$5 and t.claimed_authority->>'identityId'=$3`,[b.chatId,b.replyTo,b.ownerId,b.bridgeId,b.memberId]);
      return rows[0]?.ok===true;
    },
    async notice(b,text,key){
      if(!b.bridgeId)throw new Error('Browser notification bridge unavailable');
      const result=await db.rpc<{delivery:{status:string}}>(bridgesWorkerClaims(),'internal.browser_post_notice',[b.bridgeId,b.chatId,text,b.replyTo,key]);
      if(result.delivery.status!=='pending')throw new Error('Browser notification enqueue refused');
    },
  });
  return {service,route:createSimpleBrowserRoute({...options,service,binding})};
}

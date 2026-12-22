/** Production WhatsApp composition. Identity, current requester and reply destination come from stored rows. */
import { join } from 'node:path';
import type { Db, DbClaims } from '../db/types.js';
import type { RequestIdentity, IdentityResolver } from '../http/types.js';
import { bridgesWorkerClaims } from '../bridges/outbox.js';
import { BrowserSimpleService, type BrowserJobBinding } from './simple-service.js';
import type {BridgeAsks} from '../bridges/asks/service.js';
import { createSimpleBrowserRoute } from './simple-route.js';
import { SignInDesk } from '../saved-logins/sign-in.js';
import type { SavedLoginStore } from '../saved-logins/store.js';
export function createConfiguredSimpleBrowser(options:{db:Db;dataDir:string;resolveIdentity:IdentityResolver;captureOrigin?:string;asks?:BridgeAsks;logins?:SavedLoginStore}){
  const {db}=options;
  const claims=(identity:RequestIdentity):DbClaims=>({identityId:identity.identityId,authKind:identity.authKind,authSessionId:identity.sessionId,sessionSpaceId:identity.sessionSpaceId,viaLinkId:identity.viaLinkId});
  /**
   * A SPAWNED WORK SESSION's requester. There is no chat turn behind it, so the
   * thing that must be live is the session itself: the credential already binds
   * identity to `work_session_id` on the verified auth row (migration 303), and
   * a resumed session re-mints, revoking the old token — so identity resolution
   * upstream already handles revocation. What is left to check here is that the
   * session has not exited, which is what makes the capability end with the run.
   *
   * No chat, no bridge and no member: the binding is deliberately narrower than
   * the chat one, and `simple-route` refuses payment and private-entry for a
   * binding shaped like this.
   */
  async function sessionBinding(identity:RequestIdentity,jobId:string):Promise<BrowserJobBinding|null>{
    const rows=await db.query<{spaceId:string}>(claims(identity),`
      select e.space_id as "spaceId"
        from public.work_sessions ws
        join public.entities e on e.id=ws.entity_id and e.deleted_at is null
       where ws.entity_id=$1 and ws.status in ('spawning','running','idle')
       limit 1`,[identity.workSessionId]);
    const row=rows[0];
    return row?{jobId,spaceId:row.spaceId,ownerId:identity.identityId!,workSessionId:identity.workSessionId!}:null;
  }
  async function binding(identity:RequestIdentity,jobId:string):Promise<BrowserJobBinding|null>{
    if(!identity.identityId||!identity.sessionId||identity.viaLinkId)return null;
    if(identity.authKind==='agent'&&identity.workSessionId)return sessionBinding(identity,jobId);
    if(identity.authKind!=='agent_runtime'||!identity.runtimeChatId)return null;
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
  async function notice(b:BrowserJobBinding,text:string,key:string):Promise<void>{
    if(!b.bridgeId)throw new Error('Browser notification bridge unavailable');
    const result=await db.rpc<{delivery:{status:string}}>(bridgesWorkerClaims(),'internal.browser_post_notice',[b.bridgeId,b.chatId,text,b.replyTo,key]);
    if(result.delivery.status!=='pending')throw new Error('Browser notification enqueue refused');
  }
  const service:BrowserSimpleService=new BrowserSimpleService({file:join(options.dataDir,'browser-simple','jobs.json'),captureOrigin:options.captureOrigin,
    ...(options.asks?{payments:{
      async ask(b:BrowserJobBinding,prompt:string,ttlSeconds:number){
        // No approver member means no human to approve: a session-scoped job is
        // already refused at the route, and this is the second lock on the same door.
        if(!b.bridgeId||!b.memberId)throw new Error('Payment blocked: WhatsApp bridge unavailable.');
        return options.asks!.open(b.ownerId,{bridgeId:b.bridgeId,approverMemberId:b.memberId,ttlSeconds,ask:{kind:'choice',prompt,options:[{id:'approve',label:'Approve this payment-link handoff once'},{id:'decline',label:'Decline'}]}});
      },
      async answer(b:BrowserJobBinding,id:string):Promise<'pending'|'approve'|'decline'>{
        const a=await options.asks!.get(b.ownerId,id);
        if(a.bridgeId!==b.bridgeId)return 'decline';
        return a.status==='open'?'pending':a.status==='answered'&&a.optionId==='approve'?'approve':'decline';
      },
    }}:{}),
    async authorize(b):Promise<boolean>{
      // A session-scoped job stays authorised exactly as long as its session runs.
      // Re-read it on every call rather than trusting the binding we stored, so a
      // session that exits loses its browser on the very next navigation.
      if(b.workSessionId){
        if(b.chatId||b.bridgeId)return false;
        const live=await db.query<{ok:boolean}>({identityId:b.ownerId,sessionSpaceId:b.spaceId},`
          select true as ok from public.work_sessions ws
            join public.entities e on e.id=ws.entity_id and e.deleted_at is null
           where ws.entity_id=$1 and e.space_id is not distinct from $2
             and ws.status in ('spawning','running','idle')`,[b.workSessionId,b.spaceId??null]);
        // A browser signed in for its person ends once someone outside the space writes to the session.
        return live[0]?.ok===true&&(!options.logins||!signIn?.isSignedIn(b.jobId)||await options.logins.mayContinue({identityId:b.ownerId,sessionSpaceId:b.spaceId},b.workSessionId));
      }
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
    notice,
  });
  /**
   * The WhatsApp group a work session answers, for a link to the person it works for. A bridge can
   * feed a session as well as a chat, and then the job has no chat of its own. Quotes that person's
   * last message in the group when there is one.
   */
  async function groupOf(b:BrowserJobBinding):Promise<{bridgeId:string;replyTo:string|null}|null>{
    const rows=await db.query<{bridgeId:string;replyTo:string|null}>({identityId:b.ownerId,sessionSpaceId:b.spaceId},`
      select br.entity_id as "bridgeId",(select source.entity_id from public.messages asked
          join public.members me on me.entity_id=asked.author_id and me.identity_id=$2
          join public.messages source on source.message_batch_id=asked.message_batch_id and source.anchor_id=br.entity_id
         where asked.anchor_id=br.target_id order by asked.created_at desc limit 1) as "replyTo"
        from public.bridges br
       where br.target_kind='work_session' and br.target_id=$1 and br.provider='whatsapp' and br.ended_at is null and br.paused_at is null
       limit 1`,[b.workSessionId,b.ownerId]);
    return rows[0]??null;
  }
  const signIn:SignInDesk|undefined=options.logins&&new SignInDesk({store:options.logins,linkOrigin:options.captureOrigin,allowed:b=>service.allowed(b),
    async chatOf(b){
      if(b.chatId)return b.bridgeId?(text,key)=>notice(b,text,key):null;
      const group=b.workSessionId?await groupOf(b):null;
      return group&&(async(text,key)=>{
        const result=await db.rpc<{delivery:{status:string}}>(bridgesWorkerClaims(),'internal.bridge_post_notice',[group.bridgeId,text,group.replyTo,key]);
        if(result.delivery.status!=='pending')throw new Error('Browser notification enqueue refused');
      });
    }});
  return {service,route:createSimpleBrowserRoute({...options,service,binding,...(signIn?{signIn}:{})})};
}

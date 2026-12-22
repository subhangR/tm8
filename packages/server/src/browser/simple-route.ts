/** Separate raw private-input transport: never use the catalog JSON/audit/message path. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { IdentityResolver, RequestIdentity } from '../http/types.js';
import { readJsonBody } from '../http/body.js';
import { BrowserSimpleService, type BrowserJobBinding } from './simple-service.js';
import { ENTRY_HEADERS, ENTRY_PAGE } from './entry-page.js';
import { answerPerson, runSignInOperation } from './sign-in-route.js';
import type { SignInDesk } from '../saved-logins/sign-in.js';
export interface SimpleBrowserRouteOptions {
  service:BrowserSimpleService; resolveIdentity:IdentityResolver; captureOrigin?:string;
  /** Saved logins (466). Absent: sites can be browsed, not signed in to. */
  signIn?:SignInDesk;
  /** Resolve from authenticated current inbound turn. Never trust a caller's chat/member/owner. */
  binding(identity:RequestIdentity,jobId:string):Promise<BrowserJobBinding|null>;
}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
/**
 * What a SESSION-scoped job may do: look at pages, and nothing that needs a
 * human. Payment handoff and private no-save entry both work by messaging the
 * requester on their WhatsApp bridge and waiting for them to act; a spawned
 * worker has no requester chat, so there is no one to approve, no one to type
 * the secret, and no one to warn afterwards. Refusing here, on the binding's
 * own shape, keeps that explicit instead of leaving it to a `!b.bridgeId`
 * throw deeper in the service. Signing in is different: a login already saved needs nobody, and a
 * session that answers a WhatsApp group can be sent a link there. SignInDesk refuses the link when
 * there is no such group.
 */
const SESSION_SCOPED_OPERATIONS=new Set(['start','authorize','finish','login-find','login-open','login-ask','login-wait','login-code','login-finish']);
export function createSimpleBrowserRoute(d:SimpleBrowserRouteOptions){
  return async(req:IncomingMessage,res:ServerResponse):Promise<boolean>=>{
    const path=new URL(req.url??'/','http://local.invalid').pathname;
    if(!['/v2/browser-simple','/browser-input','/browser-input/describe','/browser-input/submit'].includes(path))return false;
    const send=(status:number,value:unknown)=>{res.writeHead(status,{...ENTRY_HEADERS,'content-type':'application/json'});res.end(JSON.stringify(value));};
    try{
      if(path==='/browser-input'&&req.method==='GET'){
        if(!d.captureOrigin)return send(503,{error:'Secure capture unavailable'}),true;
        res.writeHead(200,{...ENTRY_HEADERS,'content-type':'text/html; charset=utf-8'});res.end(ENTRY_PAGE);return true;
      }
      if(req.method!=='POST')return send(405,{error:'Method unavailable'}),true;
      if(path!=='/v2/browser-simple'){const answer=await answerPerson(d,req,path==='/browser-input/submit');send(answer.status,answer.body);return true;}
      const identity=await d.resolveIdentity(req.headers,{remoteAddress:req.socket.remoteAddress,disableAutoOwner:true});
      if(identity.kind!=='bearer'||!identity.identityId||identity.viaLinkId)return send(403,{error:'Authenticated requester required'}),true;
      // `agent_runtime` is a chat turn; `agent` is a spawned work session. Both are
      // agents acting for a human, and neither is trusted here: the binding resolver
      // below still has to find a live requester (a running chat turn, or a live work
      // session) before any job exists. A read-scoped credential never browses.
      if((identity.authKind!=='agent_runtime'&&identity.authKind!=='agent')||identity.apiScope==='read')return send(403,{error:'Runtime required'}),true;
      const {value}=await readJsonBody(req,8192);const input=value as Record<string,unknown>;
      if(!input||typeof input.jobId!=='string'||!UUID.test(input.jobId))throw new Error();
      const teardown=input.operation==='finish'&&identity.identityId;
      const binding=teardown&&identity.runtimeChatId?d.service.bindingForRuntime(input.jobId,identity.identityId!,identity.runtimeChatId)
        :teardown&&identity.workSessionId?d.service.bindingForSession(input.jobId,identity.identityId!,identity.workSessionId)
        :await d.binding(identity,input.jobId);if(!binding)throw new Error();
      if(!binding.chatId&&!SESSION_SCOPED_OPERATIONS.has(String(input.operation)))
        return send(403,{error:'Browser payment and private entry need a requester chat; this is a spawned session'}),true;
      if(d.signIn&&typeof input.operation==='string'&&input.operation.startsWith('login-')){
        if(!await d.service.allowed(binding))throw new Error();
        send(200,await runSignInOperation(d.signIn,identity,binding,input));
      }
      else if(input.operation==='start'){await d.service.start(binding);send(200,{ok:true});}
      else if(input.operation==='finish'){await d.service.finish(binding);d.signIn?.ended(binding.jobId);send(200,{ok:true});}
      else if(input.operation==='authorize')send(200,{ok:await d.service.allowed(binding)});
      else if(input.operation==='payment-open')send(200,await d.service.openPayment(binding,input.checkout));
      else if(input.operation==='payment-release'&&typeof input.id==='string')send(200,await d.service.releasePayment(binding,input.id,input.checkout));
      else if(input.operation==='payment-receipt'&&typeof input.id==='string')send(200,await d.service.paymentReceipt(binding,input.id,input.checkout));
      else if(input.operation==='input-open'&&typeof input.origin==='string'&&input.purpose==='private-field')send(200,await d.service.openInput(binding,input.origin));
      else if(input.operation==='input-take'&&typeof input.id==='string'){
        const secret=await d.service.takeInput(binding,input.id);
        try{send(200,secret?{value:secret.toString('utf8')}:{pending:true});}finally{secret?.fill(0);}
      }
      else if(input.operation==='input-complete'&&typeof input.id==='string'){await d.service.inputComplete(binding,input.id);send(200,{ok:true});}
      else throw new Error();
    }catch(error){const message=error instanceof Error&&/^Payment (blocked|receipt blocked):/.test(error.message)?error.message:'Browser requester, input or session unavailable';if(!res.headersSent)send(403,{error:message});else res.destroy();}
    return true;
  };
}

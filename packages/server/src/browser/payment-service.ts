/** Host-held single-use handoff grants. There is deliberately no agent payment submit transport. */
import {randomBytes,createHash} from 'node:crypto';
import {checkedCheckout,checkoutBinding,paymentPrompt} from '@tm8/contract';
import type {BrowserJobBinding} from './simple-service.js';
export interface PaymentAsker {
  /** Trusted bridge choice adapter: only the original member's authenticated chat response can approve. */
  ask(binding:BrowserJobBinding,prompt:string,ttlSeconds:number):Promise<{id:string}>;
  answer(binding:BrowserJobBinding,askId:string):Promise<'pending'|'approve'|'decline'>;
}
const keyOf=(id:string)=>createHash('sha256').update(id).digest('hex');
interface Grant {binding:string;checkout:string;askId:string;expiresAt:number;state:'pending'|'spent'|'released'|'receipt'|'invalid'}
export class PaymentHandoffs {
  private readonly grants=new Map<string,Grant>();
  constructor(private readonly d:{asker?:PaymentAsker;now:()=>number;allowed:(b:BrowserJobBinding)=>Promise<boolean>;mark:(b:BrowserJobBinding)=>void;notice:(b:BrowserJobBinding,text:string,key:string)=>Promise<void>}){}
  private binding(b:BrowserJobBinding){return JSON.stringify([b.jobId,b.spaceId,b.ownerId,b.memberId,b.chatId,b.replyTo,b.bridgeId,b.workSessionId]);}
  async open(b:BrowserJobBinding,raw:unknown){
    if(!this.d.asker)throw new Error('Payment blocked: requester chat approval is unavailable (TM8_BRIDGE_ASKS). No payment was submitted.');
    if(!await this.d.allowed(b))throw new Error('Payment blocked: original requester/chat is no longer authorized.');
    const c=checkedCheckout(raw);if(c.status==='paid')throw new Error('Payment blocked: this checkout is already paid. Verify its receipt; do not pay again.');
    for(const [id,g] of this.grants){if(g.expiresAt<=this.d.now()&&!(['released','receipt'].includes(g.state)))this.grants.delete(id);else if(g.binding===this.binding(b)&&g.state==='pending')g.state='invalid';}
    if(this.grants.size>=256)throw new Error('Payment blocked: handoff capacity reached.');
    const prompt=paymentPrompt(c);if(prompt.length>1000)throw new Error('Payment blocked: exact checkout summary exceeds the chat approval limit; no truncated approval is allowed.');
    const expiresAt=this.d.now()+300000;
    const ask=await this.d.asker.ask(b,prompt,300);
    if(!await this.d.allowed(b))throw new Error('Payment blocked: requester authorization changed.');
    // The capability remains inside the browser host/child, never model tools or page text.
    const id=randomBytes(32).toString('base64url');
    this.grants.set(id,{binding:this.binding(b),checkout:checkoutBinding(c),askId:ask.id,expiresAt,state:'pending'});
    return {id};
  }
  private async grant(b:BrowserJobBinding,id:string){
    const g=this.grants.get(id);
    if(!g||g.binding!==this.binding(b)||!await this.d.allowed(b))throw new Error('Payment blocked: original requester/chat grant unavailable; obtain fresh approval.');
    if(g.expiresAt<=this.d.now()&&g.state==='pending'){g.state='invalid';throw new Error('Payment blocked: approval expired; ask again.');}
    return g;
  }
  async release(b:BrowserJobBinding,id:string,raw:unknown){
    const c=checkedCheckout(raw),live=checkoutBinding(c),g=await this.grant(b,id);
    if(g.state!=='pending')throw new Error('Payment blocked: approval spent or invalid; obtain fresh approval.');
    if(g.checkout!==live||c.status==='paid'){g.state='invalid';throw new Error('Payment blocked: price, merchant, origin, items or cart changed; stop and ask again.');}
    const answer=await this.d.asker!.answer(b,g.askId);
    // Recheck after asynchronous bridge/database work. Concurrent release can only win once.
    if(g.state!=='pending')throw new Error('Payment blocked: approval spent; obtain fresh approval.');
    if(g.expiresAt<=this.d.now()){g.state='invalid';throw new Error('Payment blocked: approval expired; ask again.');}
    if(!await this.d.allowed(b)||g.state!=='pending')throw new Error('Payment blocked: requester authorization changed or approval spent.');
    if(answer==='pending')return {pending:true};
    if(answer==='decline'){g.state='invalid';throw new Error('Payment blocked: requester declined; no payment was submitted.');}
    g.state='spent';
    // Persist possible external completion BEFORE publishing a link, including uncertain delivery.
    this.d.mark(b);
    await this.d.notice(b,`Approved once: ${paymentPrompt(c)}\nComplete this checkout yourself: ${c.paymentUrl}\nComplete 3DS/OTP/CAPTCHA only on the merchant/PSP page. Then ask to check the receipt. Do not retry a payment with an unknown result.`,`browser-payment:${b.jobId}:${keyOf(id)}`);
    g.state='released';return {released:true};
  }
  async receipt(b:BrowserJobBinding,id:string,raw:unknown){
    const c=checkedCheckout(raw),g=await this.grant(b,id);
    if(!['released','receipt'].includes(g.state)||g.checkout!==checkoutBinding(c))throw new Error('Payment receipt blocked: checkout changed or no released handoff. Verify directly with the merchant; do not pay again.');
    if(c.status!=='paid')return {pending:true,challenge:c.status==='challenge'};
    await this.d.notice(b,`Merchant ${c.merchant}, checkout ${c.checkoutId}: payment confirmed. Confirmation number (verbatim): ${c.receipt}`,`browser-payment-receipt:${b.jobId}:${keyOf(id)}`);
    g.state='receipt';return {receipt:c.receipt};
  }
  forget(b:BrowserJobBinding){for(const [id,g]of this.grants)if(g.binding===this.binding(b))this.grants.delete(id);}
  close(){this.grants.clear();}
}

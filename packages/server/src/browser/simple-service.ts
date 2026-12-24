/** Durable metadata + transient private entry. Raw values never enter the journal, messages or audit. */
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {PaymentHandoffs,type PaymentAsker} from './payment-service.js';

export interface BrowserJobBinding {
  jobId:string; spaceId?:string; ownerId:string;
  /** Chat-scoped job: the requester's chat, the message that asked and the bridge that can answer them. */
  chatId?:string; replyTo?:string; memberId?:string; bridgeId?:string;
  /** Session-scoped job: a spawned work session browsing with no requester chat behind it. Mutually exclusive with `chatId`. */
  workSessionId?:string;
  taskId?:string;
}
/**
 * One browser at a time per REQUESTER, and a requester is either a chat or a
 * spawned work session. Keying the exclusivity on `chatId` alone would make
 * every session-scoped job (all with `chatId === undefined`) collide with every
 * other one, so a second spawned agent would silently interrupt the first.
 */
const scopeOf=(b:BrowserJobBinding)=>b.chatId?`chat:${b.chatId}`:`work-session:${b.workSessionId}`;
/**
 * `bootId`: the tm8 that it began under, until something else has ended it. `signedIn`: it was given a login. A journal
 * from before that was noted does not say, so then it may have been.
 */
interface Job { binding:BrowserJobBinding; bootId:string; state:'active'|'interrupted'|'notified'|'finished'; startedAt:number; paymentHandoff?:boolean; signedIn?:boolean }
interface Input { captureKey:string; jobId:string; expiresAt:number; state:'open'|'submitted'|'taken'; value?:Buffer }
export interface BrowserSimpleServiceOptions {
  file:string; captureOrigin?:string;
  /** Trusted server resolver checks the current inbound requester, membership and revocation. */
  authorize(binding:BrowserJobBinding):Promise<boolean>;
  /** Must durably enqueue through an idempotent outbox, using key unchanged across retries. */
  notice(binding:BrowserJobBinding,text:string,key:string):Promise<void>;
  now?:()=>number;
  payments?:PaymentAsker;
}
const digest=(id:string)=>createHash('sha256').update(id).digest('hex');
const same=(a:BrowserJobBinding,b:BrowserJobBinding)=>a.spaceId===b.spaceId&&a.ownerId===b.ownerId&&a.chatId===b.chatId&&a.replyTo===b.replyTo&&a.memberId===b.memberId&&a.bridgeId===b.bridgeId&&a.workSessionId===b.workSessionId&&a.taskId===b.taskId;
const refused=()=>new Error('Browser requester, input or session is unavailable');
export class BrowserSimpleService {
  private readonly bootId=randomUUID();
  private readonly jobs:Map<string,Job>;
  private readonly readyBridges=new Set<string>();
  private readonly bridgeBoots=new Map<string,string>();
  private readonly inputs=new Map<string,Input>();
  private readonly now:()=>number;
  private closed=false;
  private readonly payments:PaymentHandoffs;
  private recovery?:Promise<void>;
  private timer?:NodeJS.Timeout;
  constructor(private readonly d:BrowserSimpleServiceOptions){
    this.now=d.now??Date.now;
    this.payments=new PaymentHandoffs({asker:d.payments,now:this.now,allowed:b=>this.allowed(b),notice:d.notice,mark:b=>{const job=this.jobs.get(b.jobId);if(!job)throw refused();job.paymentHandoff=true;this.save();}});
    if(d.captureOrigin){const u=new URL(d.captureOrigin);if(u.protocol!=='https:'||u.origin!==d.captureOrigin||u.username||u.password)throw new Error('Invalid browser capture origin');}
    mkdirSync(dirname(d.file),{recursive:true,mode:0o700});
    this.jobs=new Map(existsSync(d.file)?JSON.parse(readFileSync(d.file,'utf8')) as Array<[string,Job]>:[]);
  }
  private save(){
    const temp=`${this.d.file}.tmp`;
    const fd=openSync(temp,'w',0o600);
    try{writeFileSync(fd,JSON.stringify([...this.jobs]));fsyncSync(fd);}finally{closeSync(fd);}
    renameSync(temp,this.d.file);
    const directory=openSync(dirname(this.d.file),'r');try{fsyncSync(directory);}finally{closeSync(directory);}
  }
  private sweep(){for(const [key,input]of this.inputs)if(input.expiresAt<=this.now()){input.value?.fill(0);this.inputs.delete(key);}}
  /**
   * Is this browser still at work? A chat ends with its tm8, and its browser with it. A work session in a session host
   * lives on while tm8 restarts, so its browser does too, as long as the session itself (`authorize`) and until the
   * session starts another one.
   */
  private atWork(job:Job){return job.state==='active'&&(job.bootId===this.bootId||!!job.binding.workSessionId);}
  /** It is about to be given a login. Noted first, so that a tm8 after this one knows it too. */
  givesLogin(jobId:string){const job=this.jobs.get(jobId);if(!job)throw refused();job.signedIn=true;this.save();}
  /** Then it has to end once an outsider asks its session for something (`SavedLoginStore.mayContinue`). */
  isSignedIn(jobId:string){const job=this.jobs.get(jobId);return !!job&&job.signedIn!==false;}
  async start(binding:BrowserJobBinding){
    if(this.closed||!await this.d.authorize(binding))throw refused();
    const old=this.jobs.get(binding.jobId);
    if(old){if(this.atWork(old)&&same(old.binding,binding))return;throw refused();}
    // A shared chat's unfinished task stays with its original requester, including across child processes.
    const scope=scopeOf(binding);
    if([...this.jobs.values()].some(j=>j.state==='active'&&j.bootId===this.bootId&&scopeOf(j.binding)===scope&&j.binding.ownerId!==binding.ownerId))throw refused();
    if(this.jobs.size>=10000)throw new Error('Browser restart journal capacity reached');
    // One active browser per chat: a replacement child invalidates the old capabilities even
    // if the host process itself stayed up. Preserve its uncertain-payment notice for retry.
    for(const job of this.jobs.values())if(job.state==='active'&&scopeOf(job.binding)===scope){job.state='interrupted';job.bootId='browser-child-replaced';this.payments.forget(job.binding);}
    this.jobs.set(binding.jobId,{binding:{...binding},bootId:this.bootId,state:'active',startedAt:this.now(),signedIn:false});this.save();await this.recover();
  }
  async allowed(binding:BrowserJobBinding){
    const job=this.jobs.get(binding.jobId);
    const current=()=>!this.closed&&!!job&&this.jobs.get(binding.jobId)===job&&this.atWork(job)&&same(job.binding,binding);
    return current()&&await this.d.authorize(job!.binding)&&current();
  }
  bindingForRuntime(jobId:string,ownerId:string,chatId:string):BrowserJobBinding|null{
    const b=this.jobs.get(jobId)?.binding;return b&&b.ownerId===ownerId&&b.chatId===chatId?{...b}:null;
  }
  /**
   * The `finish` counterpart for a spawned session, for the same reason the chat
   * one exists: teardown must still work once the session is no longer live and
   * `authorize` would refuse. It proves nothing beyond "this credential's own
   * session owns this job", which is all releasing a browser needs.
   */
  bindingForSession(jobId:string,ownerId:string,workSessionId:string):BrowserJobBinding|null{
    const b=this.jobs.get(jobId)?.binding;return b&&b.ownerId===ownerId&&b.workSessionId===workSessionId?{...b}:null;
  }
  bridgeReady(bridgeId:string){return this.readyBridges.has(bridgeId);}
  async bridgeHello(runtimeId:string,bootId:string,bridgeIds:readonly string[]){
    for(const id of bridgeIds)this.readyBridges.add(id);
    if(this.bridgeBoots.get(runtimeId)===bootId)return;
    this.bridgeBoots.set(runtimeId,bootId);
    for(const job of this.jobs.values())if(job.state==='active'&&job.binding.bridgeId&&bridgeIds.includes(job.binding.bridgeId)){
      job.state='interrupted';job.bootId='bridge-restart';
      for(const [id,input]of this.inputs)if(input.jobId===job.binding.jobId){input.value?.fill(0);this.inputs.delete(id);}
    }
    this.save();await this.recover();
  }
  async finish(binding:BrowserJobBinding){
    const job=this.jobs.get(binding.jobId);if(!job||!same(job.binding,binding))throw refused();
    this.payments.forget(binding);
    for(const [key,input]of this.inputs)if(input.jobId===binding.jobId){input.value?.fill(0);this.inputs.delete(key);}
    // Cleanup must not acknowledge a restart notice that has not reached the outbox.
    if(this.atWork(job))job.state='finished';
    this.save();
  }
  async openInput(binding:BrowserJobBinding,origin:string){
    if(!this.d.captureOrigin)throw new Error('Authenticated HTTPS no-save capture is unavailable');
    const merchant=new URL(origin);if(merchant.protocol!=='https:'||merchant.origin!==origin||merchant.username||merchant.password)throw refused();
    this.sweep();
    if(!await this.allowed(binding)||this.inputs.size>=256||[...this.inputs.values()].some(i=>i.jobId===binding.jobId))throw refused();
    const id=randomBytes(32).toString('base64url'),captureId=randomBytes(32).toString('base64url');
    this.inputs.set(digest(id),{captureKey:digest(captureId),jobId:binding.jobId,expiresAt:this.now()+300000,state:'open'});
    const url=`${this.d.captureOrigin}/browser-input#${captureId}`;
    try{await this.d.notice(binding,`Private entry is needed for browser task ${binding.taskId??binding.jobId}. Open this one-time no-save link while signed in as the requester: ${url}. Never send the value in chat.`,`browser-input-open:${binding.jobId}:${digest(id)}`);}catch{this.inputs.delete(digest(id));throw refused();}
    return {id,url};
  }
  /** Whose link this is, so the entry page can say why it refuses before anything is typed. Null once it is over. */
  inputFor(id:string):{ownerId:string;spaceId?:string}|null{
    this.sweep();const input=[...this.inputs.values()].find(i=>i.captureKey===digest(id)&&i.state==='open');
    const binding=input&&this.jobs.get(input.jobId)?.binding;return binding?{ownerId:binding.ownerId,...(binding.spaceId?{spaceId:binding.spaceId}:{})}:null;
  }
  async submit(id:string,ownerId:string,value:string,callerSpaceId?:string){
    this.sweep();const found=[...this.inputs].find(([,i])=>i.captureKey===digest(id));
    const key=found?.[0],input=found?.[1],job=input&&this.jobs.get(input.jobId);
    if(!key||!input||input.state!=='open'||!job||job.binding.ownerId!==ownerId||(callerSpaceId!==undefined&&callerSpaceId!==job.binding.spaceId)||!await this.allowed(job.binding)||typeof value!=='string'||!value||Buffer.byteLength(value)>4096)throw refused();
    // Mark consumed before any await after validation. A second submission cannot replace the value.
    if(this.inputs.get(key)!==input||input.state!=='open')throw refused();
    input.state='submitted';input.value=Buffer.from(value,'utf8');
  }
  async takeInput(binding:BrowserJobBinding,id:string):Promise<Buffer|null>{
    this.sweep();const key=digest(id),input=this.inputs.get(key);
    if(!input||input.jobId!==binding.jobId||!await this.allowed(binding))throw refused();
    if(this.inputs.get(key)!==input||input.expiresAt<=this.now())throw refused();
    if(input.state!=='submitted')return null;
    const value=input.value!;delete input.value;input.state='taken';return value;
  }
  async inputComplete(binding:BrowserJobBinding,id:string){
    this.sweep();const key=digest(id),input=this.inputs.get(key);
    if(!input||input.jobId!==binding.jobId||input.state!=='taken'||!await this.allowed(binding))throw refused();
    if(this.inputs.get(key)!==input||input.expiresAt<=this.now())throw refused();
    this.inputs.delete(key);
    await this.d.notice(binding,`Private entry completed for browser task ${binding.taskId??binding.jobId}. The browser resumed; reread the page before continuing. No submission or payment was made.`,`browser-input:${binding.jobId}:${key}`);
  }
  openPayment(b:BrowserJobBinding,checkout:unknown){return this.payments.open(b,checkout);}
  releasePayment(b:BrowserJobBinding,id:string,checkout:unknown){return this.payments.release(b,id,checkout);}
  paymentReceipt(b:BrowserJobBinding,id:string,checkout:unknown){return this.payments.receipt(b,id,checkout);}
  /**
   * Call on boot, once this server has the port: before that, the browsers of another boot may still be at work. From then
   * on it retries automatically. Enqueue and journal ack may crash in either order.
   */
  recover():Promise<void>{
    // Do not age out interrupted jobs: a quiet chat still needs its notice after 24h.
    if(!this.closed)this.timer??=setInterval(()=>{this.sweep();void this.recover().catch(()=>{});},5000).unref();
    if(this.recovery)return this.recovery;
    this.recovery=(async()=>{
      for(const job of this.jobs.values()){
        // Only a chat has somebody to tell. The agent of a work session learns from its
        // next call when its browser is gone, and that one may have outlived the restart.
        if(job.bootId===this.bootId||!job.binding.chatId||job.state==='notified'||job.state==='finished')continue;
        job.state='interrupted';this.payments.forget(job.binding);this.save();
        try{
          await this.d.notice(job.binding,`Browser task ${job.binding.taskId??job.binding.jobId} in chat ${job.binding.chatId}, requested by message ${job.binding.replyTo}, was interrupted by a bridge/server/browser-host restart or replacement browser child. Lost: tabs, cookies/login, unfinished input, private handoffs and element refs. Any previous external effect has unknown outcome; check before retrying. Consumed approval tokens stay spent.${job.paymentHandoff?' A payment link was handed off or delivery was uncertain: you may have been charged if you completed it. Verify the merchant checkout/order history, receipt and bank/PSP statement; never automatically retry a submit.':' This browser did not submit any payment.'}`,`browser-restart:${job.binding.jobId}`);
          job.state='notified';this.save();
        }catch{/* Keep metadata for retry, including a crash after successful enqueue. */}
      }
    })().finally(()=>{this.recovery=undefined;});return this.recovery;
  }
  close(){this.closed=true;clearInterval(this.timer);for(const input of this.inputs.values())input.value?.fill(0);this.inputs.clear();this.payments.close();}
}

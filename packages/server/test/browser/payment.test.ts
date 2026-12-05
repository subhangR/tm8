import {afterEach, expect, it, vi} from 'vitest';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BrowserSimpleService} from '../../src/browser/simple-service.js';
const services:BrowserSimpleService[]=[], dirs:string[]=[];
afterEach(()=>{services.splice(0).forEach(s=>s.close());dirs.splice(0).forEach(d=>rmSync(d,{recursive:true,force:true}));});
const checkout={origin:'https://merchant.example',merchant:'Fixture Books',checkoutId:'cart-42',amountMinor:1375,currency:'USD',items:['1 × Fixture book'],paymentUrl:'https://merchant.example/checkout/cart-42',status:'unpaid' as const};
function setup(){
 const dir=mkdtempSync(join(tmpdir(),'payment-test-'));dirs.push(dir);let now=1000,allowed=true;
 const binding={jobId:'00000000-0000-4000-8000-000000000001',ownerId:'requester',memberId:'member',chatId:'group',replyTo:'inbound',bridgeId:'bridge'};
 let approved=false;
 const ask=vi.fn(async(_b:unknown,_prompt:string,_ttl:number)=>({id:'ask-1'}));const answer=vi.fn(async(_b:unknown,_id:string):Promise<'approve'|'pending'|'decline'>=>approved?'approve':'pending');const notice=vi.fn(async(_b:unknown,_text:string,_key:string)=>{});
 const options={file:join(dir,'jobs.json'),now:()=>now,authorize:async()=>allowed,notice,payments:{ask,answer}};
 const service=new BrowserSimpleService(options);services.push(service);
 return {service:service as any,binding,options,notice,ask,answer,approve:()=>{approved=true;},time:(n:number)=>{now=n;},revoke:()=>{allowed=false;}};
}
it('P1 displays the final taxed total and item/cart/merchant binding through the trusted chat asker',async()=>{
 const f=setup();await f.service.start(f.binding);const opened=await f.service.openPayment(f.binding,checkout);
 expect(opened.id).toBeTruthy();expect(f.ask).toHaveBeenCalledWith(f.binding,expect.stringContaining('13.75 USD'),300);
 const prompt=f.ask.mock.calls[0]![1] as string;for(const value of ['Fixture Books','cart-42','Fixture book','https://merchant.example'])expect(prompt).toContain(value);
 expect(JSON.stringify(opened)).not.toContain(checkout.paymentUrl);
});
it('P2 refuses pending approval; consumes a fresh grant once before releasing the merchant link',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);
 expect(await f.service.releasePayment(f.binding,h.id,checkout)).toEqual({pending:true});expect(f.notice).not.toHaveBeenCalled();
 f.approve();expect(await f.service.releasePayment(f.binding,h.id,checkout)).toEqual({released:true});
 expect(f.notice).toHaveBeenCalledWith(f.binding,expect.stringContaining(checkout.paymentUrl),expect.any(String));
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow(/spent|fresh/i);
});
it.each([{amountMinor:1376},{currency:'EUR'},{merchant:'Other'},{checkoutId:'cart-43'},{origin:'https://other.example',paymentUrl:'https://other.example/checkout/cart-42'},{items:['2 × Fixture book']},{paymentUrl:'https://merchant.example/checkout/other'}])('P3 invalidates any live checkout change %j',async change=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();
 await expect(f.service.releasePayment(f.binding,h.id,{...checkout,...change})).rejects.toThrow(/changed.*ask again/i);
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow();expect(f.notice).not.toHaveBeenCalled();
});
it('P4 binds requester/chat/job and expiry, including concurrent attempts',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();
 for(const change of [{ownerId:'other'},{chatId:'other'},{jobId:'other'},{memberId:'other'}])await expect(f.service.releasePayment({...f.binding,...change},h.id,checkout)).rejects.toThrow();
 const results=await Promise.allSettled([f.service.releasePayment(f.binding,h.id,checkout),f.service.releasePayment(f.binding,h.id,checkout)]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
 const h2=await f.service.openPayment(f.binding,checkout);f.time(302000);await expect(f.service.releasePayment(f.binding,h2.id,checkout)).rejects.toThrow(/expired/i);
});
it('P5 restart never retries a submit and states that a handed-off payment may have charged',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();await f.service.releasePayment(f.binding,h.id,checkout);f.service.close();
 const restarted=new BrowserSimpleService(f.options);services.push(restarted);await restarted.recover();
 expect(f.notice.mock.calls.at(-1)![1]).toMatch(/may have been charged.*merchant.*receipt.*never.*retry/is);
 expect(readFileSync(f.options.file,'utf8')).not.toContain('paymentUrl');
 await expect((restarted as any).releasePayment(f.binding,h.id,checkout)).rejects.toThrow();
});
it('P6 accepts only a same-checkout paid receipt and sends its exact confirmation text',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();await f.service.releasePayment(f.binding,h.id,checkout);
 await expect(f.service.paymentReceipt(f.binding,h.id,{...checkout,status:'paid',checkoutId:'wrong',receipt:'RCPT-42'})).rejects.toThrow();
 await f.service.paymentReceipt(f.binding,h.id,{...checkout,status:'paid',receipt:'RCPT-42'});
 expect(f.notice.mock.calls.at(-1)![1]).toContain('RCPT-42');
});

it('P12 keeps a grant spent after uncertain link delivery and survives revocation during approval lookup',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();
 f.notice.mockRejectedValueOnce(new Error('outbox enqueue outcome unknown'));
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow();
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow(/spent/);
 expect(readFileSync(f.options.file,'utf8')).toContain('paymentHandoff');
 const h2=await f.service.openPayment(f.binding,checkout);f.answer.mockImplementationOnce(async()=>{f.revoke();return 'approve';});
 await expect(f.service.releasePayment(f.binding,h2.id,checkout)).rejects.toThrow(/authorization/);
 expect(f.notice).toHaveBeenCalledTimes(1);
});
it('P13 expiry during approval lookup stops link publication; overlong summaries are refused without truncation',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();f.answer.mockImplementationOnce(async()=>{f.time(302000);return 'approve';});
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow(/expired/);expect(f.notice).not.toHaveBeenCalled();
 await expect(f.service.openPayment(f.binding,{...checkout,merchant:'M'.repeat(100),checkoutId:'C'.repeat(100),items:Array(4).fill('I'.repeat(100)),origin:'https://'+Array(4).fill('a'.repeat(50)).join('.')+'.example',paymentUrl:'https://'+Array(4).fill('a'.repeat(50)).join('.')+'.example/checkout'})).rejects.toThrow(/truncated/);
});
it('P14 replacement browser child reports an uncertain charge even while the host process stays alive',async()=>{
 const f=setup();await f.service.start(f.binding);const h=await f.service.openPayment(f.binding,checkout);f.approve();await f.service.releasePayment(f.binding,h.id,checkout);
 await f.service.start({...f.binding,jobId:'00000000-0000-4000-8000-000000000002'});
 expect(f.notice.mock.calls.at(-1)![1]).toMatch(/replacement browser child.*may have been charged/s);
 await expect(f.service.releasePayment(f.binding,h.id,checkout)).rejects.toThrow();
});

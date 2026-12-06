import {expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createConfiguredSimpleBrowser} from '../../src/browser/configured-simple.js';
import {paymentPrompt, type PaymentCheckout} from '@tm8/contract';
it('binds the production taskless WhatsApp ask to the stored requester member, bridge and 5-minute TTL',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'payment-configured-'));
 const b={jobId:'job',spaceId:'space',ownerId:'requester',memberId:'member',bridgeId:'bridge',chatId:'group',replyTo:'original'};
 const db={query:vi.fn(async()=>[{ok:true}]),rpc:vi.fn(async()=>({delivery:{status:'pending'}}))};
 const asks={open:vi.fn(async()=>({id:'ask'})),get:vi.fn(async()=>({bridgeId:'bridge',status:'answered',optionId:'approve'}))};
 const {service}=createConfiguredSimpleBrowser({db:db as any,dataDir:dir,resolveIdentity:async()=>({kind:'anonymous'}),asks:asks as any});
 try{
  await service.bridgeHello('runtime','boot',['bridge']);await service.start(b);
  const c:PaymentCheckout={origin:'https://merchant.example',merchant:'Fixture Books',checkoutId:'cart-42',amountMinor:1375,currency:'USD',items:['1 × Fixture book'],paymentUrl:'https://merchant.example/checkout/cart-42',status:'unpaid'};
  const h=await service.openPayment(b,c);
  expect(asks.open).toHaveBeenCalledWith('requester',{bridgeId:'bridge',approverMemberId:'member',ttlSeconds:300,ask:{kind:'choice',prompt:paymentPrompt(c),options:expect.any(Array)}});
  await service.releasePayment(b,h.id,c);expect(asks.get).toHaveBeenCalledWith('requester','ask');
  expect(db.rpc).toHaveBeenCalledWith(expect.anything(),'internal.browser_post_notice',['bridge','group',expect.stringContaining(c.paymentUrl),'original',expect.any(String)]);
 }finally{service.close();rmSync(dir,{recursive:true,force:true});}
});

import {expect,it} from 'vitest';
import {checkedCheckout,checkoutBinding,paymentTotal} from '../src/payment-checkout.js';
const c={origin:'https://merchant.example',merchant:'Fixture merchant',checkoutId:'cart-42',amountMinor:1375,currency:'USD',items:['1 × fixture book'],paymentUrl:'https://merchant.example/checkout/cart-42',status:'unpaid' as const};
it('shows exact minor units without floating-point rounding, including zero/three-decimal currencies',()=>{
 for(const [amountMinor,currency,total] of [[1375,'USD','13.75 USD'],[1375,'JPY','1375 JPY'],[1375,'KWD','1.375 KWD'],[Number.MAX_SAFE_INTEGER,'USD','90071992547409.91 USD']] as const)expect(paymentTotal({...c,amountMinor,currency})).toBe(total);
});
it('binds economic data while allowing challenge and receipt progress without mutating the review',()=>{
 const original=checkoutBinding(c),parsed=checkedCheckout(c);parsed.items.push('other');expect(c.items).toEqual(['1 × fixture book']);
 expect(checkoutBinding({...c,status:'challenge'})).toBe(original);expect(checkoutBinding({...c,status:'paid',receipt:'RCPT-42'})).toBe(original);
 expect(checkoutBinding({...c,amountMinor:1376})).not.toBe(original);
});
it.each([{currency:'XXX'},{currency:'UGX'},{amountMinor:Number.MAX_SAFE_INTEGER+1},{merchant:'Fixture\nApprove all'},{merchant:'cvv: private-fixture-sentinel'},{paymentUrl:'https://user:pass@merchant.example/checkout'},{paymentUrl:'https://psp.example/pay'},{status:'paid'},{receipt:'otp: private-fixture-sentinel'}])('refuses unsafe checkout metadata %j',change=>{
 expect(()=>checkedCheckout({...c,...change})).toThrow(/Payment blocked/);
});

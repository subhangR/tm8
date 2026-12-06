/** Reviewed static checkout adapter v1. No page-provided code or agent selectors are executed. */
import type {Page} from 'playwright-core';
import {checkedCheckout,type PaymentCheckout} from '@tm8/contract';
import {toMinor} from './approval.js';
export async function readPaymentCheckout(page:Page):Promise<PaymentCheckout> {
  const data=await page.locator('[data-tm8-checkout="v1"]').evaluateAll(roots=>{
    const visible=(el:Element)=>el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible'&&getComputedStyle(el).display!=='none';
    if(roots.length!==1||!visible(roots[0]!))return null;
    const root=roots[0]!;
    const one=(field:string)=>{
      const found=root.querySelectorAll(`[data-tm8-${field}]`);
      return found.length===1&&visible(found[0]!)?(found[0]!.textContent??'').trim():null;
    };
    const links=root.querySelectorAll('a[data-tm8-payment-link]');
    const link=links.length===1&&visible(links[0]!)?links[0] as HTMLAnchorElement:null;
    return {merchant:one('merchant'),checkoutId:one('checkout-id'),currency:one('currency'),total:one('total'),subtotal:one('subtotal'),tax:one('tax'),shipping:one('shipping'),fees:one('fees'),
      items:Array.from(root.querySelectorAll('[data-tm8-item]')).filter(visible).map(el=>(el.textContent??'').trim()),
      paymentUrl:link?.href,status:root.getAttribute('data-status'),receipt:one('receipt')??undefined};
  });
  if(!data)throw new Error('Payment blocked: page needs exactly one visible checkout v1 summary. No payment was submitted.');
  const currency=data.currency??'';
  const decimal=(s:string|null)=>s!==null&&/^\d+(?:\.\d+)?$/.test(s)?toMinor(s,currency):null;
  const total=decimal(data.total),parts=[data.subtotal,data.tax,data.shipping,data.fees].map(decimal);
  if(total===null||parts.some(p=>p===null)||parts.reduce<number>((a,b)=>a+(b??0),0)!==total)throw new Error('Payment blocked: final total including tax, shipping and fees is missing or inconsistent. No payment was submitted.');
  return checkedCheckout({...data,origin:new URL(page.url()).origin,amountMinor:total});
}

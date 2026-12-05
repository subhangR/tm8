/** Payment-link v1: public checkout metadata only. Never carries payment credentials. */
import {formatMinorAmount} from './bridge-asks.js';
import {gatedCanonicalJson} from './gated-action.js';
import {privateChatValue, requestsPrivateChatInput} from './private-input.js';
export interface PaymentCheckout {
  origin:string;
  merchant:string;
  checkoutId:string;
  amountMinor:number;
  currency:string;
  items:string[];
  paymentUrl:string;
  status:'unpaid'|'challenge'|'paid';
  receipt?:string;
}
export function checkedCheckout(raw:unknown):PaymentCheckout {
  const fail=(field:string):never=>{throw new Error(`Payment blocked: checkout ${field} is missing, unsafe or ambiguous. No payment was submitted.`);};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('metadata');
  const c=raw as PaymentCheckout;
  const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v)&&!privateChatValue(v)&&!requestsPrivateChatInput(v);
  if(!text(c.merchant,100))return fail('merchant');
  if(!text(c.checkoutId,100)||!/^[-A-Za-z0-9_.:]+$/.test(c.checkoutId))return fail('id');
  if(!Number.isSafeInteger(c.amountMinor)||c.amountMinor<0)return fail('final total');
  if(typeof c.currency!=='string'||!new Set(['USD','INR','EUR','GBP','AED','QAR','SAR','SGD','JPY','AUD','CAD','CHF','OMR','KWD','BHD','KRW','VND','CLP','ISK','UGX','JOD','TND']).has(c.currency))return fail('currency');
  try {new Intl.NumberFormat('en',{style:'currency',currency:c.currency});}catch{return fail('currency');}
  if(!Array.isArray(c.items)||c.items.length<1||c.items.length>4||!c.items.every(i=>text(i,100)))return fail('item summary');
  try {
    const origin=new URL(c.origin),link=new URL(c.paymentUrl);
    if(origin.protocol!=='https:'||origin.origin!==c.origin||origin.username||origin.password||link.origin!==c.origin||link.username||link.password||link.hash||c.paymentUrl.length>1000||!text(c.paymentUrl,1000))return fail('HTTPS merchant link/origin');
  } catch{return fail('HTTPS merchant link/origin');}
  if(!['unpaid','challenge','paid'].includes(c.status))return fail('status');
  if(c.receipt!==undefined&&!text(c.receipt,120))return fail('receipt');
  if(c.status==='paid'&&!c.receipt)return fail('receipt');
  return {origin:c.origin,merchant:c.merchant,checkoutId:c.checkoutId,amountMinor:c.amountMinor,currency:c.currency,items:[...c.items],paymentUrl:c.paymentUrl,status:c.status,...(c.receipt?{receipt:c.receipt}:{})};
}
/** Status may advance through 3DS to paid; the approved economic fields must never change. */
export function checkoutBinding(c:PaymentCheckout):string {
  const {status:_status,receipt:_receipt,...binding}=checkedCheckout(c);
  return gatedCanonicalJson(binding);
}
export function paymentTotal(c:PaymentCheckout):string {
  return formatMinorAmount(c.amountMinor,c.currency);
}
export function paymentPrompt(c:PaymentCheckout):string {
  return `Approve ONE payment-link handoff (expires in 5 minutes).\nMerchant: ${c.merchant}\nOrigin: ${c.origin}\nCheckout: ${c.checkoutId}\nItems: ${c.items.join('; ')}\nFINAL total including tax, shipping and fees: ${paymentTotal(c)}\nYou complete payment on the merchant page. Check this exact total there; if anything changes, stop and ask again. Never send card/CVV/OTP in chat. This approval cannot submit or retry a charge.`;
}

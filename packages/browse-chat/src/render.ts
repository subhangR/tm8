import type { ActionPreview, MessagePart, MessagePlan, Mismatch, Money, Option, Question, Receipt, TakeoverGrant } from './schema.js';
import { secretShaped } from './understand.js';
export const MAX_PART_LENGTH = 360;
export function money(value: Money): string {
  if (!Number.isSafeInteger(value.minor) || value.minor < 0 || !/^(AED|USD|GBP|EUR|INR)$/.test(value.currency)) throw new Error('Invalid exact money');
  return `${value.currency} ${Math.floor(value.minor / 100)}.${String(value.minor % 100).padStart(2, '0')}`;
}
export function display(value: string): string {
  if (!value || value.length > 160 || /[\x00-\x1f\x7f]/.test(value) || secretShaped(value)) throw new Error('Unsafe display data');
  return value;
}
export function text(purpose: string, value: string): MessagePart {
  if (value.length > MAX_PART_LENGTH) throw new Error('Message must be split by idea');
  return { kind: 'text', purpose, text: value };
}
export function plan(...parts: MessagePart[]): MessagePlan { return { parts }; }
export function question(q: Question): MessagePlan { return plan(text('question', q.text)); }
export function shortlist(options: readonly Option[], pick: number): MessagePlan {
  if (!options.length || options.length > 5 || !options[pick]) throw new Error('Invalid shortlist');
  const parts: MessagePart[] = options.map((o, i) => {
    // Image is an opaque fixture/file reference, never an outbound remote fetch.
    if (!/^(?:fixture:\/\/|file:)[a-zA-Z0-9_./-]+$/.test(o.image)) throw new Error('Image needs a sanitized file reference');
    const caption = `${i + 1}. ${display(o.label)} · ${money(o.price)}`;
    return { kind: 'image', purpose: 'option', image: o.image, caption, optionNumber: i + 1 };
  });
  parts.push(text('recommendation', `My pick: ${pick + 1}. ${display(options[pick]!.reason)}`));
  parts.push(text('choice', 'Which do you prefer? Reply with a number or a name.'));
  return { parts };
}
export function preview(p: ActionPreview, mismatches: readonly Mismatch[], approvalId?: string): MessagePlan {
  const parts: MessagePart[] = [text('detail', `${p.kind === 'pay' ? 'Payment' : 'Submission'}: ${display(p.summary)}`), text('detail', `Destination: ${display(p.merchant)} · ${display(p.origin)}`)];
  for (const [key, value] of Object.entries(p.details)) parts.push(text('detail', `${friendly(key)}: ${display(String(value))}`));
  for (const item of p.lineItems) parts.push(text('detail', `${display(item.label)}: ${money({ minor: item.minor, currency: p.total.currency })}`));
  parts.push(text('total', `Exact total: ${money(p.total)}`));
  if (mismatches.length) parts.push(text('mismatch', `Please review these differences: ${mismatches.map(friendly).join(', ')}. Nothing will be submitted.`));
  else if (approvalId) parts.push(text('approval', `May I ${p.kind === 'pay' ? 'pay' : 'submit'} these exact details for ${money(p.total)}? Reply “approve ${approvalId}” or “cancel”.`));
  return { parts };
}
function friendly(key: string): string {
  return ({ departureDate: 'departure date', returnDate: 'return date', checkIn: 'check-in', checkOut: 'check-out', arrivalDate: 'arrival date', flightNumber: 'flight number', arrivalPort: 'arrival airport', travelOrigin: 'travelling from', destinationAddress: 'destination address', budgetMinor: 'budget', lineItems: 'price breakdown' } as Record<string, string>)[key] ?? key;
}
export function receipt(r: Receipt): MessagePlan {
  return { parts: r.references.map(ref => text('receipt', `${display(ref.label)}: ${display(ref.value)}`)) };
}
export function handoff(g: TakeoverGrant): MessagePlan {
  const need = ({ otp: 'verification', password: 'sign-in', captcha: 'CAPTCHA', payment: 'payment approval' })[g.reason];
  return plan(text('handoff', `Please complete ${need} in the secure browser. Do not send passwords or verification codes here.`), text('handoff-link', `Open your private browser: ${g.url}`));
}
export function progress(): MessagePlan { return plan(text('progress', 'I’m checking the options and final prices. I’ll send a short list next.')); }
/** Mechanical style evidence; semantic quality still needs human review. */
export function styleViolations(part: MessagePart): string[] {
  const value = part.kind === 'image' ? part.caption : part.text;
  const failures: string[] = [];
  if (!value.trim() || value.length > MAX_PART_LENGTH) failures.push('length');
  if (/\b(?:Tier.?2|schema|executor|idempotenc\w*|slot.fill\w*|payload|CDP)\b/i.test(value)) failures.push('jargon');
  if (part.kind === 'image' && (!value.startsWith(`${part.optionNumber}. `) || !/\b(?:AED|USD|GBP|EUR|INR) \d+\.\d{2}\b/.test(value) || !part.image)) failures.push('caption');
  if (value.includes('\n')) failures.push('multiple-ideas');
  if (!['option','question','recommendation','choice','detail','total','approval','mismatch','receipt','handoff','handoff-link','progress','status','secret-warning'].includes(part.purpose)) failures.push('purpose');
  const requests = value.replace(/Do not send passwords or verification codes here\./g, '');
  if (/\b(?:send|type|paste|reply with|tell|share|provide)\b[^.!?]{0,40}\b(?:otp|password|verification code)\b/i.test(requests)) failures.push('secret-request');
  return failures;
}

import { describe, expect, it } from 'vitest';
import type { InboundFrame, ServerFrame } from '@tm8/contract';
import { guardPrivateInbound, guardPrivateOutbound, hidePrivateValues, privateChatValue, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '../../src/bridges/private-input.js';
import { createBridgeAsks, validateOpenAsk } from '../../src/bridges/asks/service.js';
import type { Db, Querier } from '../../src/db/types.js';
/** Verbatim agent reply from prod message 01a25292-8c97-7ad0-a5ce-118372189301 (2026-12-07T22:14Z). */
const AIR_SUVIDHA_REPLY = [
  "Sure. Quick note first: Air Suvidha was the old COVID-era form and has been discontinued. The form for arrivals in India now is the e-Arrival Card (indianvisaonline.gov.in/earrival), which is for foreign passport holders. Customs declarations go through the ATITHI app. Is the e-Arrival Card the one you need?",
  "",
  "If yes, please send:",
  "- Full name (as on passport), nationality, date of birth, gender",
  "- Flight number, arrival date and arrival airport in India",
  "- Address in India, email, mobile number, and an emergency contact",
  "- Anyone else travelling with you (I can add them as members)",
  "",
  "Please DON'T send your passport number here. I'll send you a secure one-time link for it. The site also has a CAPTCHA, so I'll pass that step to you.",
].join('\n');
const base = { bridgeId: '11111111-1111-4111-8111-111111111111', approverMemberId: '22222222-2222-4222-8222-222222222222', taskId: '33333333-3333-4333-8333-333333333333' };
describe('private details never use chat capture', () => {
  for (const format of ['otp','cvv','passport_number','id_number','date','text'] as const) it(`refuses ${format} one-time chat ask`, () => {
    expect(() => validateOpenAsk({ ...base, ask: { kind: 'one_time_input', format, prompt: 'Private detail' } })).toThrow('authenticated no-save');
  });
  for (const prompt of ['Please send your passport number.', 'What is your OTP?', 'Reply with your ID number.', 'Passport details?', 'Enter card details here.']) it(`blocks outbound request: ${prompt}`, () => {
    expect(requestsPrivateChatInput(prompt)).toBe(true);
    const frame: ServerFrame = { type: 'send', outboxId: 'o', connectionId: 'c', conversationId: 'g', text: prompt };
    expect(guardPrivateOutbound(frame)).toEqual({ ...frame, text: PRIVATE_INPUT_NOTICE });
  });
  it('lets the real e-Arrival reply through: document descriptors and a safety note are not a request', () => {
    expect(requestsPrivateChatInput(AIR_SUVIDHA_REPLY)).toBe(false);
    expect(privateChatValue(AIR_SUVIDHA_REPLY)).toBe(false);
    const frame: ServerFrame = { type: 'send', outboxId: 'o', connectionId: 'c', conversationId: 'g', text: AIR_SUVIDHA_REPLY };
    expect(guardPrivateOutbound(frame)).toEqual(frame);
  });
  for (const allowed of [
    'Full name (as on passport), nationality, date of birth',
    'Please send your full name as it appears on your passport.',
    "Please DON'T send your passport number here. I'll send you a secure one-time link for it.",
    'The e-Arrival Card is for foreign passport holders.',
    'Bring your passport and boarding pass to the counter.',
    'Do not share your OTP with anyone, including me.',
  ]) it(`allows descriptor or safety text: ${allowed.slice(0, 48)}`, () => {
    expect(requestsPrivateChatInput(allowed)).toBe(false);
    const frame: ServerFrame = { type: 'send', outboxId: 'o', connectionId: 'c', conversationId: 'g', text: allowed };
    expect(guardPrivateOutbound(frame)).toEqual(frame);
  });
  for (const prompt of [
    'Full name (as on passport), nationality — and please send your passport number too.',
    "What's your OTP?",
    'I need your card number to finish the booking.',
    'Card details:',
    'Please upload a photo of your passport.',
    'Please send:\n- Full name\n- Passport number\n- Date of birth',
    "Please DON'T send your card number here. Actually, just send your CVV.",
  ]) it(`still blocks a request for the value itself: ${prompt.slice(0, 48)}`, () => {
    expect(requestsPrivateChatInput(prompt)).toBe(true);
    const frame: ServerFrame = { type: 'send', outboxId: 'o', connectionId: 'c', conversationId: 'g', text: prompt };
    expect(guardPrivateOutbound(frame)).toEqual({ ...frame, text: PRIVATE_INPUT_NOTICE });
  });
  it('allows private handoff link instructions and warnings without claiming an available link', () => {
    expect(requestsPrivateChatInput(PRIVATE_INPUT_NOTICE)).toBe(false);
    expect(requestsPrivateChatInput('Open your private browser: https://private.invalid/capture')).toBe(false);
    expect(guardPrivateOutbound({ type: 'typing', connectionId: 'c', conversationId: 'g', state: 'composing' })).toMatchObject({ type: 'typing' });
  });
  for (const value of ['OTP: 654321','passport: Z7654321','1234 5678 9012 3456','Z7654321','ABCDE1234F','cvv: private-fixture-sentinel','password: correcthorse','card number is 4111 1111 1111 1111']) it(`masks synthetic private paste: ${value}`, () => {
    expect(privateChatValue(value)).toBe(true);
    const f = { sender: { externalId: 'member-1', bot: false }, body: value, kind: 'text', media: [] } as unknown as InboundFrame;
    expect(guardPrivateInbound(f).frame.body).toBe(PRIVATE_INPUT_HIDDEN);
  });
  // WhatsApp writes a tagged person as "@" and an id of 14 or 15 digits: the length of a card number.
  const TAG = '258420431134809', PERSON = '69106644611197';
  const said = (body: string, mentions: string[] = [], media: unknown[] = []) => guardPrivateInbound({
    sender: { externalId: 'member-1', bot: false }, body, kind: 'text', media, mentions } as unknown as InboundFrame);
  it('lets a message that tags somebody through, unchanged', () => {
    for (const body of [`@${TAG} please check this`, `ask @${PERSON} and @${TAG}`, `@${TAG}`, `https://example.com/work @${TAG}`]) {
      const r = said(body, [`${TAG}@lid`, `${PERSON}:12@lid`]);
      expect(r.hidden, body).toBe(false); expect(r.frame.body).toBe(body);
    }
    expect(said('', [`${TAG}@lid`], [{ fileName: 'a.png', caption: `@${TAG} look`, handle: 'h' }]).hidden).toBe(false);
  });
  it('still refuses a private value next to a tag', () => {
    for (const body of [`@${TAG} 4111 1111 1111 1111`, `@${TAG} 482913`, `@${TAG} OTP: 482913`, `@${TAG} password: correcthorse`, `@${TAG} Z7654321`]) {
      expect(said(body, [`${TAG}@lid`]).hidden, body).toBe(true);
    }
  });
  it('takes only the ids the provider lists as tags for tags', () => {
    expect(said('@4111111111111111').hidden).toBe(true);
    expect(said('@4111111111111111', [`${TAG}@lid`]).hidden).toBe(true);
    expect(said(`@${TAG}4 hello`, [`${TAG}@lid`]).hidden).toBe(true);
    expect(said(TAG, [`${TAG}@lid`]).hidden).toBe(true); // the bare number, not a tag
  });
  it('lets a link with a long number through, but not a labelled value in it or a card number beside it', () => {
    for (const body of ['https://www.linkedin.com/posts/x-activity-7412345678901234567-abc', 'see https://shop.example/p?id=7412345678901234 please']) expect(said(body).hidden, body).toBe(false);
    for (const body of ['https://shop.example/pay?card=4111111111111111', 'https://a.example/v?otp=482913', 'https://a.example/?password=correcthorse',
      'https://shop.example/p 4111 1111 1111 1111', 'https://shop.example/p my card number is 4111 1111 1111 1111']) expect(said(body).hidden, body).toBe(true);
  });
  it('drops private media handle and caption before storage/fetch', () => {
    const f = { sender: { externalId: 'member-1', bot: false }, body: 'attached', kind: 'document', media: [{ fileName: 'passport-synthetic.png', caption: '', handle: 'synthetic-private-handle' }] } as unknown as InboundFrame;
    const guarded=guardPrivateInbound(f); expect(guarded.hidden).toBe(true); expect(guarded.frame.media).toEqual([]); expect(JSON.stringify(guarded.frame)).not.toContain('synthetic-private-handle');
  });
  it('leaves booking refs and seat choices intact', () => {
    for (const text of ['Get a window seat on booking ZYX123', '12A', '1', 'Finch']) expect(privateChatValue(text)).toBe(false);
    // A named document is not a disclosed number: an identifier handed over carries a digit.
    for (const text of ['The e-Arrival Card is for foreign passport holders.', 'Your passport is valid for 2 years.', 'The passport number is required at the airport.']) expect(privateChatValue(text)).toBe(false);
  });
  it('leaves travel and show dates intact but still treats bare digit codes as private', () => {
    for (const text of ['2027-01-20', '2027-1-5', '20-01-2027', '5-1-2027']) expect(privateChatValue(text)).toBe(false);
    for (const text of ['654321', '20270120', '1234-5678', '2027-13-01', '2027-01-40', '3000-01-01', '12-34-56']) expect(privateChatValue(text)).toBe(true);
  });
  const send = (text: string): ServerFrame => ({ type: 'send', outboxId: 'o', connectionId: 'c', conversationId: 'g', text });
  for (const reply of [
    'Deployed. Run 50681427324 passed at 1734700000000, session 01a294ed-bea2-77da-9197-24449ac71076.',
    'Call me on +91 94903 89521 or +971 50 123 4567 if it fails.',
    'Your order 2026122013164602 ships tomorrow; tracking 4400 1234 5678 90.',
    'The verification code is sent to your phone. Enter it in the WhatsApp app to link the device.',
    'Password is required on the login page, so I stopped there.',
    'Open WhatsApp, tap Linked devices, then type the code shown on your phone.',
    'Please enter your OTP on the bank page when it asks.',
    'The card is for foreign passport holders; bring 2 copies.',
  ]) it(`delivers an ordinary reply unchanged: ${reply.slice(0, 44)}`, () => {
    expect(guardPrivateOutbound(send(reply))).toEqual(send(reply));
  });
  it('hides only a private value inside a reply and still delivers the rest', () => {
    expect(guardPrivateOutbound(send('Booked. Use OTP: 482913 at the desk, card 4111 1111 1111 1111.'))).toEqual(
      send('Booked. Use OTP: [hidden] at the desk, card [hidden].'));
    expect(hidePrivateValues('login password: hunter22, then reply')).toBe('login password: [hidden], then reply');
    expect(hidePrivateValues('pin is 4821.')).toBe('pin is [hidden].');
  });
  it('still replaces a reply that asks for the value in this chat', () => {
    for (const ask of ['Please enter your OTP here.', 'Type the verification code in this chat.', 'Send me the verification code from the app.'])
      expect(guardPrivateOutbound(send(ask))).toEqual(send(PRIVATE_INPUT_NOTICE));
  });
  it('retires a legacy open ask without invoking the one-time sink', async () => {
    let puts=0; const rpc:string[]=[];
    const row={ id:'ask-1', bridgeId:base.bridgeId, kind:'one_time_input', inputFormat:'passport_number', mayAnswer:true, status:'open', taskId:base.taskId, requestedByIdentityId:'identity-1', approverMemberId:base.approverMemberId, prompt:'old request', expiresAt:'2030-01-01T00:00:00Z' };
    const service=createBridgeAsks({ db:{ rpc:async()=>null } as unknown as Db, sink:{ async put(){puts++; return {handle:'never'};} }, notice:async()=>({messageId:'n',delivery:{status:'pending',outboxId:'o'}}) });
    const interception=await service.intercept('Z7654321',{ q:{async rpc(name:string){rpc.push(name); return name==='bridge_ask_candidates'?{quoted:row,open:[]}:row;}} as unknown as Querier, bridgeId:base.bridgeId,senderExternalId:'member-1',replyToExternalMessageId:'quoted',hasMedia:true });
    expect(puts).toBe(0); expect(rpc).toContain('bridge_ask_settle'); expect(interception?.dropMedia).toBe(true); expect(interception?.body).not.toContain('Z7654321');
  });
});

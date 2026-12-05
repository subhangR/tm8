// Government arrival self-declaration (Air Suvidha-style): email OTP sign-in ->
// declaration form -> review -> user approves -> submit -> acknowledgement.
//
// The OTP, passport number and date of birth are one-time values (the agent never
// holds them). Health answers come from the user's request, and the "information is
// true" declaration is asked of the user explicitly; the flow never ticks a legal
// declaration on its own. The review summary masks passport and date of birth.
//
// PROOF IS AGAINST A LOCAL MOCK ONLY. Never point this at a real government site
// without the owner's explicit go-ahead for that site.

import { approveAndCommit, expectPage, type FlowContext, FlowStop, pick, readSummaryLines, snap } from './core.js';
import type { ActionDescriptor } from './ports.js';

export interface ArrivalFormSiteProfile {
  readonly startUrl: string;
  readonly sel: {
    readonly email: string;
    readonly phone: string;
    readonly sendOtp: string;
    readonly otp: string;
    readonly verify: string;
    readonly fullName: string;
    readonly passport: string;
    readonly nationality: string;
    readonly dateOfBirth: string;
    readonly flightNumber: string;
    readonly arrivalDate: string;
    readonly seatNumber: string;
    readonly departureCountry: string;
    readonly address: string;
    readonly localPhone: string;
    readonly symptoms: (answer: 'yes' | 'no') => string;
    readonly consent: string;
    readonly continue: string;
    readonly summary: string;
    readonly submit: string;
    readonly ackRef: string;
    readonly ackDownload: string;
  };
  readonly submitLabel: string;
}

export interface ArrivalFormRequest {
  readonly email: string;
  readonly phone: string;
  readonly fullName: string;
  readonly nationality: string;
  readonly flightNumber: string;
  readonly arrivalDate: string;
  readonly seatNumber: string;
  readonly departureCountry: string;
  readonly addressInCountry: string;
  readonly localPhone: string;
  /** The traveller's own answer to the health question. */
  readonly symptoms: 'yes' | 'no';
}

export interface ArrivalFormResult {
  readonly acknowledgement: string;
  readonly downloadUrl: string;
  readonly action: ActionDescriptor;
}

export async function fillArrivalForm(ctx: FlowContext, site: ArrivalFormSiteProfile, req: ArrivalFormRequest): Promise<ArrivalFormResult> {
  const { browser: b, secrets } = ctx;
  await b.goto(site.startUrl);
  await b.fill(site.sel.email, req.email);
  await b.fill(site.sel.phone, req.phone);
  await b.click(site.sel.sendOtp);
  await expectPage(ctx, site.sel.otp, 'OTP page');
  await b.fill(site.sel.otp, await secrets.oneTime({ taskId: ctx.taskId, kind: 'otp', prompt: `Enter the OTP the arrival-form site just sent to ${req.email}` }));
  await b.click(site.sel.verify);
  await expectPage(ctx, site.sel.fullName, 'declaration form');

  await b.fill(site.sel.fullName, req.fullName);
  await b.fill(site.sel.passport, await secrets.oneTime({ taskId: ctx.taskId, kind: 'passport_number', prompt: `Passport number for ${req.fullName}` }));
  await b.fill(site.sel.nationality, req.nationality);
  await b.fill(site.sel.dateOfBirth, await secrets.oneTime({ taskId: ctx.taskId, kind: 'date', prompt: `Date of birth for ${req.fullName} (YYYY-MM-DD)` }));
  await b.fill(site.sel.flightNumber, req.flightNumber);
  await b.fill(site.sel.arrivalDate, req.arrivalDate);
  await b.fill(site.sel.seatNumber, req.seatNumber);
  await b.fill(site.sel.departureCountry, req.departureCountry);
  await b.fill(site.sel.address, req.addressInCountry);
  await b.fill(site.sel.localPhone, req.localPhone);
  await b.check(site.sel.symptoms(req.symptoms));

  const declare = await pick(ctx, `Government declaration for ${req.fullName}: "I declare the information above is true." Do you make this declaration?`, [
    { id: 'yes', label: 'Yes, I declare it is true' },
    { id: 'no', label: 'No, stop' },
  ]);
  if (declare !== 'yes') throw new FlowStop('user_cancelled', 'declaration not made by the user');
  await b.check(site.sel.consent);
  await snap(ctx, 'arrival-form-filled');
  await b.click(site.sel.continue);
  await expectPage(ctx, site.sel.summary, 'declaration review');

  const action = await approveAndCommit(ctx, {
    kind: 'submit',
    selector: site.sel.submit,
    label: site.submitLabel,
    readReview: async () => ({ lines: await readSummaryLines(ctx, site.sel.summary) }),
  });
  await expectPage(ctx, site.sel.ackRef, 'acknowledgement');
  const acknowledgement = await b.text(site.sel.ackRef);
  const [link] = await b.rows(site.sel.ackDownload, { href: '@href' });
  await snap(ctx, 'arrival-ack', `acknowledgement ${acknowledgement}`);
  return { acknowledgement, downloadUrl: new URL(link?.href ?? '', b.url()).toString(), action };
}

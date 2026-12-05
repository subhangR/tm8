import { z } from 'zod';
export const SEAT_ORIGIN = 'http://seat-fixture.test';
const text = z.string().min(1).max(160);
export const optionSchema = z.object({ id: text, label: text, position: z.enum(['window','aisle','middle','unknown']), available: z.boolean(), amountMinor: z.number().int().safe().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/), restrictions: z.array(text).max(10) }).strict();
export const documentSchema = z.object({
  pnr: z.literal('ZYX123'), surname: z.literal('Finch'),
  passengers: z.array(z.enum(['Ada Finch','Ben Finch'])).min(1).max(2),
  legs: z.array(z.enum(['FX100','FX200'])).min(1).max(2),
  departureDate: z.literal('2030-12-06'), departureTime: z.literal('23:40'),
  revision: z.number().int().positive(), seats: z.array(optionSchema).max(30),
  challenge: z.enum(['otp','captcha','password','payment']).optional(),
  assigned: z.array(z.object({ passenger: text, leg: text, seat: text, reference: text }).strict()).max(4),
}).strict();
export type FixtureDocument = z.infer<typeof documentSchema>;
export function commitBody(passenger: string, leg: string, seat: string, revision: number): string {
  return new URLSearchParams({ pnr: 'ZYX123', passenger, leg, seat, revision: String(revision) }).toString();
}
export function validCommit(body: string): boolean {
  const p = new URLSearchParams(body);
  return p.size === 5 && p.get('pnr') === 'ZYX123' && ['Ada Finch','Ben Finch'].includes(p.get('passenger') ?? '') && ['FX100','FX200'].includes(p.get('leg') ?? '') && /^[0-9]{1,2}[A-F]$/.test(p.get('seat') ?? '') && /^[1-9][0-9]*$/.test(p.get('revision') ?? '') && body === commitBody(p.get('passenger')!, p.get('leg')!, p.get('seat')!, Number(p.get('revision')));
}

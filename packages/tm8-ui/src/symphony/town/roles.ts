/**
 * THREE JOBS THAT STAND AT NO ORDINARY DESK. Everybody else has the desk of the work they do, and a coordinator has its round.
 * `dispatcher`: hands each task to the right teammate and does none itself, so it stands at the post office by the camp.
 * `advisor`: answers what others ask and owns no task, so it sits on a stool beside them. tm8's Helper is one.
 * `dreamer`: tidies what the teammates remember, at a desk in the Library.
 */
import { jobForName } from '../../bots/resolve';

export type Role = 'dispatcher' | 'advisor' | 'dreamer';
/** `mode`: what tm8 itself calls it. It knows a dispatcher, also one with another name. */
export function roleOf(name: string | null | undefined, mode?: string | null): Role | null {
  if (mode === 'dispatcher') return 'dispatcher';
  if (!name) return null;
  const job = jobForName(name);
  return job === 'dispatcher' || job === 'dreamer' ? job : job === 'helper' || /\badvis[eo]r/i.test(name) ? 'advisor' : null;
}

/** Where one sits or stands. `memories`: the desk of the dreamer. */
export type Seat = 'desk' | 'post' | 'stool' | 'memories';
/** Those have no desk, so they count as no work of a place. */
export const hasDesk = (seat: Seat): boolean => seat === 'desk' || seat === 'memories';
export const POST = { w: 5, d: 2.3 } as const;
/** How high one sits on a stool. */
export const STOOL = .62;

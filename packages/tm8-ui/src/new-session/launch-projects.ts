import { browserStorage } from '../data/browser-store';

/**
 * WHICH PROJECT A LAUNCH STARTS IN. The one used last in this Space comes
 * first, then those with a name, then those that carry only their id: a
 * folder opened once without a name is not what work usually goes to.
 */
const LAST_KEY = 'tm8.launch.project.v1';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hasOnlyAnId = (name: string): boolean => ID.test(name.trim());

/** What to call it: its name, else its folder, else the start of its id. */
export function projectWords(name: string, detail?: string): string {
  if (!hasOnlyAnId(name)) return name;
  const folder = /(\/\S.*)$/.exec(detail ?? '')?.[1]?.replace(/\/+$/, '').split('/').pop();
  return folder && !hasOnlyAnId(folder) ? folder : `Unnamed project ${name.slice(0, 8)}`;
}

export function inLaunchOrder<T extends { id: string; name: string }>(projects: readonly T[], last: string | null): readonly T[] {
  const rank = (p: T) => (p.id === last ? 0 : hasOnlyAnId(p.name) ? 2 : 1);
  return [...projects].sort((a, b) => rank(a) - rank(b));
}

function readAll(): Record<string, string> {
  try {
    const all: unknown = JSON.parse(browserStorage()?.getItem(LAST_KEY) ?? '{}');
    return all && typeof all === 'object' ? all as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** The project this person launched into last, in this Space. */
export const readLastProject = (spaceId: string): string | null => readAll()[spaceId] ?? null;

export function writeLastProject(spaceId: string, projectId: string): void {
  try {
    browserStorage()?.setItem(LAST_KEY, JSON.stringify({ ...readAll(), [spaceId]: projectId }));
  } catch {
    /* a full or refused store loses a convenience, never a launch */
  }
}

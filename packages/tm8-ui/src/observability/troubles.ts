/** What is wrong on each page, in a word or three, for the lists of pages and the head of a page. */
import type { ObservePage } from '../routes/types';
import { pageStates } from './needs';
import { useLive, type ObserveReads } from './reads';

export function useTroubles(reads: ObserveReads): Partial<Record<ObservePage, string>> {
  const overview = useLive(reads.overview, null);
  const alerts = useLive(reads.alerts, null);
  return pageStates(overview.data, alerts.data);
}

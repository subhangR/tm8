/**
 * OBSERVE: the pages about what agents and the tm8 server are doing. The graph, its other page, is in `src/graph`.
 * What the shell gets here is small. The pages and their charts come when one is opened (`loaded-when-opened.test.ts`).
 */
export { LazyObserveScreen, LazyObserveUnserved } from './LazyObserveScreen';
export { ObserveNav, type MenuRow } from './ObserveNav';
export { pageOf, type ObserveAccess, type ObservePlace } from './page-list';
export { createTelemetryPort, type TelemetryPort } from './port';
export { observeReads, type ObserveReads } from './reads';
export { talkReads, type TalkReads } from './talk/reads';

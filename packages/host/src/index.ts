/** What tm8 uses of the host. The host itself is a program: main.ts. */
export * from './connection.js';
export { execClean, isStarting, spawnClean, type Place } from './exec-clean.js';
export { hear } from './hear.js';
export { OutputBuffer, type ReplaySlice } from './output-buffer.js';
export * from './protocol.js';
export { typeInto } from './typing.js';

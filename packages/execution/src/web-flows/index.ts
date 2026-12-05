// @tm8/execution/web-flows — lane L5 of the safe web-actions programme
// (task 01a2451f-3fb2). Site-specific playbooks for booking travel, airline
// check-in, government arrival forms and shopping, built only on the three ports
// in ports.ts (L3 browser, L4 approvals, L2 secrets). Playbook docs:
// docs/web-flows/README.md. Nothing here is wired into the server or enabled.

export * from './ports.js';
export * from './core.js';
export * from './flights.js';
export * from './hotels.js';
export * from './checkin.js';
export * from './arrival-form.js';
export * from './shopping.js';

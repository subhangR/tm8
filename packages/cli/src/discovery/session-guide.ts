import type { GuideSection } from './form-guide.js';

/**
 * `tm8 help session`: how to walk the agent graph, and the words that mean the same thing.
 *
 * Agents arrived at this page knowing one word ("launch", "parent", "stop", "follow up") and the
 * commands were filed under another, so they could list fifteen session commands and still not
 * find who started them or which sessions were theirs. The CLI, the direct MCP tools and the
 * Sadhan connector each name the same act differently; this is the one place that maps them.
 * Every command named here is registered (test/graph-view.test.ts checks each one resolves).
 */
export function sessionGuide(): GuideSection[] {
  return [
    {
      title: 'Walk the agent graph',
      lines: [
        'tm8 whoami: your own session id, Space and actor.',
        'tm8 session tree: who launched your session, and every session it launched. Pass a session or chat id to start anywhere else.',
        'tm8 session list --status running --status idle: every live session in the Space. --mine keeps the ones your session launched.',
        'tm8 task list --mine, then tm8 task show <task-id>: the work, and the sessions on one task.',
        'tm8 session transcript <work-session-id> reads what a session said; tm8 message send --to <work-session-id> "<body>" tells it something.',
      ],
    },
    {
      title: 'One thing, several words',
      lines: [
        'start = launch = spawn = delegate: `tm8 session spawn` starts a session (the Sadhan connector calls it sadhan_start_session). `tm8 session launch` starts nothing: it reads what a session was told at spawn.',
        'launcher, not parent: a spawned session gets a `launched_by` edge to the session or chat that started it, and no parent. `tm8 session tree` reads those edges.',
        'status is the process (spawning|running|idle|exited|failed); outcome is the work (open|completed|stopped). An exited session can still have open work.',
        'complete settles the work and then closes the process (`tm8 session complete`); terminate closes the process, and records open work as stopped unless you pass --complete (`tm8 session terminate`; session_stop and sadhan_stop_agent over MCP).',
        'follow up = prompt = steer: `tm8 message send --to <work-session-id> "<body>"` (session_followup and sadhan_send_to_agent over MCP). There is no separate prompt command.',
      ],
    },
  ];
}

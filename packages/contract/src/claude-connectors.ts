/**
 * launch.claudeConnectors — the connectors of the caller's own claude.ai
 * account (Gmail, Figma, Drive…), for the launch dialog.
 *
 * They are off in every session. `ExecutionSpawnInput.claudeConnectors` names
 * the ones a person switches on for one launch; the agent then acts with that
 * person's own account.
 */

/** What a session finds: only `ready` is worth switching on. */
export type ClaudeConnectorState = 'ready' | 'needs-sign-in' | 'failed' | 'no-answer';

/** One connector as Claude Code names it, `claude.ai Gmail`, and its https address. */
export interface ClaudeConnectorPick {
  name: string;
  url: string;
}

export interface ClaudeConnectorsView {
  /** Whose Claude login this launch would run on; null when `unavailable`. */
  login: 'member' | 'node' | null;
  /** Why this launch can have none, in words for the person; null when it can. */
  unavailable: string | null;
  connectors: (ClaudeConnectorPick & { label: string; state: ClaudeConnectorState; tools: number | null })[];
  /** When the answer was read; null: never yet. */
  checkedAt: string | null;
  /** A check is running: ask again in a moment. */
  checking: boolean;
  /** Why the last check failed; null when it did not. */
  problem: string | null;
}

/** Upper bound on `claudeConnectors` of one launch. */
export const CLAUDE_CONNECTORS_LIMIT = 64;

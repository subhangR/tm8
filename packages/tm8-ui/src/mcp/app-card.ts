/**
 * THE APP CARD, AS DATA.
 *
 * A card on Connect Apps says three things: which app, what it does, and the
 * one thing to do next. This module decides all three from the catalog row, so
 * the page and the detail view can never word the same app two ways.
 *
 * NOTHING HERE DECIDES ACCESS. The status comes from `rowStatusOf`, which only
 * orders what the server reported. This file picks the words and the button.
 *
 * WHY THE NAME AND THE LINE ARE CLEANED UP. A connector added from the MCP
 * Registry or a `.mcp.json` file is called `adobe-commerce-mcp` and described
 * by its provenance: a package spec, a version, a hash, a file path. That text
 * is true and useful to whoever maintains the server, and it stays in the
 * detail view. It is not what a person scanning a grid of apps needs.
 */
import { mcpCatalogEntry } from '@tm8/contract';
import { limitedAccessCount, rowStatusOf, STATUS_REASON_COPY, type ConnectorRowStatus } from './connector-rows';
import type { McpServer } from './port';

/** Words that keep their capitals when a raw id is turned into a name. */
const ACRONYMS = new Set(['ai', 'api', 'aws', 'ci', 'cd', 'cli', 'cms', 'crm', 'css', 'db', 'dns', 'erp', 'gcp', 'hr', 'html', 'http', 'id', 'io', 'ios', 'js', 'llm', 'ml', 'pdf', 'qa', 'sdk', 'seo', 'sms', 'sql', 'ui', 'url', 'ux', 'vm', 'xml']);
/** Plumbing words on the ends of a raw id that say nothing about the app. */
const FILLER = new Set(['mcp', 'server', 'connector']);

/**
 * `adobe-commerce-mcp` reads "Adobe Commerce". A name somebody typed with
 * capitals or spaces is left exactly as they typed it.
 */
export function displayName(server: Pick<McpServer, 'title'>): string {
  const raw = server.title.trim();
  if (!raw || /[A-Z\s]/.test(raw)) return raw;
  // A name that is a web address (`monday.com`) is already how the app writes itself.
  if (/^[a-z0-9-]+\.(com|io|ai|app|dev|so)$/.test(raw)) return raw;
  let words = raw.split(/[-_./]+/).filter(Boolean);
  while (words.length > 1 && FILLER.has(words[words.length - 1]!)) words = words.slice(0, -1);
  while (words.length > 1 && FILLER.has(words[0]!)) words = words.slice(1);
  if (words.length === 0) return raw;
  return words.map(word => ACRONYMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/**
 * A tool's id as a short phrase: `search_issues` reads "Search issues" and
 * `getUserById` reads "Get user by ID". The id itself stays one click away.
 */
export function toolLabel(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_.\-/:]+/).filter(Boolean).map(word => word.toLowerCase());
  if (words.length === 0) return name;
  const text = words.map(word => ACRONYMS.has(word) ? word.toUpperCase() : word).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Text that belongs to the maintainer: versions, hashes, package specs, paths, flags, ids. */
const TECHNICAL = [
  /sha\d{3}/i, /\b[0-9a-f]{12,}\b/i, /\bv?\d+\.\d+\.\d+/, /@\d/, /(^|\s)--?[a-z][\w-]*/i,
  /\b(npx|uvx|npm|pip|docker|stdio|sdk|localhost)\b/i, /[\w.-]+\/[\w.-]+\/[\w.-]+/, /\btask[\s_-]?id\b/i,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-/i, /[{}[\]<>|=]/, /https?:\/\//i,
];

/** Would this description read as noise on a card? */
export function isTechnicalText(text: string): boolean {
  return TECHNICAL.some(pattern => pattern.test(text));
}

const SUMMARY_MAX = 96;

/** The first sentence, cut at a word when it runs long. */
function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const stop = clean.search(/[.!?](\s|$)/);
  const sentence = stop > 0 ? clean.slice(0, stop + 1) : clean;
  if (sentence.length <= SUMMARY_MAX) return sentence;
  const cut = sentence.slice(0, SUMMARY_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[,;:\s]+$/, '')}…`;
}

/**
 * ONE plain line about what the app does. The catalog's own summary where the
 * app came from the catalog, the description somebody wrote when it reads as
 * prose, and otherwise a line that is true of any app of that kind.
 */
export function plainSummary(server: Pick<McpServer, 'description' | 'transport' | 'source'>): string {
  const catalogId = server.source?.catalogId;
  const entry = catalogId ? mcpCatalogEntry(catalogId) : undefined;
  if (entry) return firstSentence(entry.summary);
  const written = server.description.trim();
  if (written && !isTechnicalText(written)) return firstSentence(written);
  return server.transport === 'stdio' ? 'A custom app that runs on this tm8 server.' : 'A custom app added to this Space.';
}

/** The technical description, when the card left it out. The detail view shows it under Details. */
export function technicalNote(server: Pick<McpServer, 'description'>): string | null {
  const written = server.description.trim();
  return written && isTechnicalText(written) ? written : null;
}

export type CardTone = 'ok' | 'idle' | 'warn' | 'error' | 'off' | 'wait';

/**
 * What the card's one button does.
 *  - `connect` and `reconnect` start a sign-in (or open the key form).
 *  - `retry` checks the app again.
 *  - `approve` and `enable` are an admin's own writes.
 *  - `manage` and `review` open the detail view.
 */
export type CardAction = 'connect' | 'reconnect' | 'retry' | 'approve' | 'enable' | 'manage' | 'review';

export interface AppCardState {
  tone: CardTone;
  /** Two or three words: the status. */
  label: string;
  /** One sentence saying why, when the status is not self-evident. */
  reason?: string;
  /** The connected account's name, beside a "Connected" status. */
  account?: string;
  action?: { kind: CardAction; label: string; primary: boolean };
  row: ConnectorRowStatus;
}

const RECONNECT_REASON: Record<string, string> = {
  credential_expired: 'Your sign-in expired.',
  credential_revoked: 'This account was disconnected.',
  needs_reconnect: 'Your sign-in stopped working.',
  credential_definition_changed: 'An admin changed this app. Sign in again to keep using it.',
};

/** One card's status, reason and action for this viewer. */
export function appCardState(server: McpServer, admin: boolean): AppCardState {
  const row = rowStatusOf(server);
  const manage = { kind: 'manage' as const, label: 'Manage', primary: false };
  const canFix = admin && server.canManage;
  switch (row.status) {
    case 'ready': {
      const account = row.account ? row.account.accountLabel ?? row.account.label : undefined;
      if (limitedAccessCount(row) > 0) {
        return { row, tone: 'warn', label: 'Limited access', reason: 'Some tools need more access. Sign in again to allow them.', ...(account ? { account } : {}), action: { kind: 'manage', label: 'Fix', primary: true } };
      }
      return { row, tone: 'ok', label: server.auth === 'none' ? 'Ready' : 'Connected', ...(account ? { account } : {}), action: manage };
    }
    case 'credential_required':
      return { row, tone: 'idle', label: 'Not connected', action: { kind: 'connect', label: 'Connect', primary: true } };
    case 'credential_expired': case 'credential_revoked': case 'needs_reconnect': case 'credential_definition_changed': {
      const why = row.statusReason ? `Sign in again: ${STATUS_REASON_COPY[row.statusReason]}.` : RECONNECT_REASON[row.status]!;
      return { row, tone: 'warn', label: 'Needs attention', reason: why, action: { kind: 'reconnect', label: 'Reconnect', primary: true } };
    }
    case 'not_approved':
      return server.canApprove ?? admin
        ? { row, tone: 'wait', label: 'Waiting for approval', reason: 'A member asked for this app.', action: { kind: 'approve', label: 'Approve', primary: true } }
        : { row, tone: 'wait', label: 'Waiting for approval', reason: 'An admin needs to approve this app first.' };
    case 'disabled':
      return canFix
        ? { row, tone: 'off', label: 'Off', reason: 'Nobody can use this app while it is off.', action: { kind: 'enable', label: 'Turn on', primary: true } }
        : { row, tone: 'off', label: 'Off', reason: 'An admin switched this app off.' };
    case 'stdio_not_trusted':
      return canFix
        ? { row, tone: 'warn', label: 'Needs review', reason: 'This app runs a command on the server. Review it before anyone uses it.', action: { kind: 'review', label: 'Review', primary: true } }
        : { row, tone: 'off', label: 'Needs setup', reason: 'An admin needs to finish setting this app up.' };
    case 'server_unavailable':
      return { row, tone: 'error', label: 'Not responding', reason: 'tm8 could not reach this app on the last check.', action: { kind: 'retry', label: 'Try again', primary: true } };
    case 'access_denied': case 'credential_unavailable':
      return { row, tone: 'idle', label: 'Not connected', reason: 'Someone else’s account is here, but it is not shared with you.', action: { kind: 'connect', label: 'Connect', primary: true } };
    case 'provider_blocked':
      return { row, tone: 'off', label: 'Needs setup', reason: 'This app has not approved tm8 yet.', ...(canFix ? { action: { kind: 'review' as const, label: 'Review', primary: true } } : {}) };
    default:
      return { row, tone: 'off', label: 'Unavailable', reason: 'This app’s settings could not be read.', ...(canFix ? { action: { kind: 'review' as const, label: 'Review', primary: false } } : {}) };
  }
}

/** Cards that need something from the viewer come first; the rest keep the catalog's order. */
export function attentionFirst<T extends { state: AppCardState }>(cards: readonly T[]): T[] {
  const urgent = (card: T) => card.state.tone === 'warn' || card.state.tone === 'error' ? 0 : 1;
  return cards.map((card, index) => ({ card, index })).sort((a, b) => urgent(a.card) - urgent(b.card) || a.index - b.index).map(item => item.card);
}

/**
 * SECRETS NEVER REACH THE SCREEN through an opened step. A shell line can
 * carry a token and its output can print one (`cat .env`), and the runtimes
 * store both as they were. So every command, input and output is masked here
 * before it is drawn or copied.
 *
 * This hides a secret from a reader and from a screenshot. It does not remove
 * it from the stored turn: that is the server's job.
 *
 * The token shapes are those of `execution/src/spawn/secret-redaction.ts`
 * (which the web app may not import) plus the ones a terminal prints.
 */
export const SECRET_MASK = '[hidden]';

const KEY = String.raw`[\w-]{0,40}(?:api[_-]?key|access[_-]?key|token|secret|password|passwd|authorization|credential)s?`;

const RULES: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, SECRET_MASK],
  [/(^|[^A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|tm8[sacr]_[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g, `$1${SECRET_MASK}`],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${SECRET_MASK}`],
  // https://user:password@host
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{0,200}:)[^\s@/]+@/gi, `$1${SECRET_MASK}@`],
  // --password hunter2, --api-key=…
  [new RegExp(String.raw`(--${KEY}(?:=|\s+))(?:"[^"\n]*"|'[^'\n]*'|[^\s"']+)`, 'gi'), `$1${SECRET_MASK}`],
  // DB_PASSWORD=…, as an environment line or a shell prefix
  [new RegExp(String.raw`(\b${KEY}=)(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&;]+)`, 'gi'), `$1${SECRET_MASK}`],
  // "password": "…" — quoted values only, so `token: string` in code stays code
  [new RegExp(String.raw`(\b${KEY}["']?\s*[:=]\s*)(?:"[^"\n]+"|'[^'\n]+')`, 'gi'), `$1"${SECRET_MASK}"`],
  // password: hunter2x — bare, only when it looks like a value and not a word
  [new RegExp(String.raw`(\b${KEY}\s*:\s*)(?=[^\s"',;]*\d)[^\s"',;()]{8,}`, 'gi'), `$1${SECRET_MASK}`],
];

export function maskSecrets(text: string): string {
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

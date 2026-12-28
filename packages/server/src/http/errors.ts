/**
 * The DEV-8 error middleware: every failure leaves this server as the closed
 * taxonomy's wire body and nothing else.
 *
 *   { error: { code, message, details?, requestId, retryable } }
 *
 * with HTTP status = `ERROR_STATUS[code]`. There is exactly one serializer
 * (`toWireError`) and one writer (`sendWireError`) — no route may hand-build
 * an error response, because the conformance suite asserts this shape on
 * every error path and a second code path is a second chance to drift.
 *
 * `CollabError` (from the frozen contract) is THE error type handlers throw.
 * Anything else that escapes a handler is a bug in the server, and is
 * reported as `upstream_unavailable` (503) with a generic message — internal
 * failure text never reaches the client.
 */
import type { ServerResponse } from 'node:http';
import {
  CollabError,
  ERROR_STATUS,
  isCollabError,
  type CommandErrorCode,
  type WireErrorBody,
} from '@tm8/contract';

/**
 * Postgres SQLSTATE → contract taxonomy (published by Cygnus, W1b db block).
 *
 * This is a MECHANICAL TABLE by design. The rule agreed with the db block:
 * never regex an error message to decide a code. Anything not in this table
 * degrades to `upstream_unavailable` — a wrong-but-honest 503, never a
 * plausible-but-wrong 400. When the db block adds a SQLSTATE, it lands here.
 *
 * Unused in the skeleton (no database yet); it exists so the W2 db seam has
 * one obvious place to call and cannot invent a second mapping.
 */
export const SQLSTATE_TO_ERROR_CODE: Readonly<Record<string, CommandErrorCode>> = {
  '28000': 'unauthenticated',
  '42501': 'forbidden',
  P0002: 'not_found',
  // 22P02 invalid_text_representation — almost always a malformed uuid reaching
  // a `uuid` parameter (e.g. `projectId: 'proj-missing-x'`). `not_found` is the
  // honest answer: a string that cannot BE a uuid cannot identify a row, so it
  // is not found, and it is not retryable. Left in the catch-all it became a
  // 503, which tells the client "the node is broken, retry" about a request
  // that will never succeed — wrong on both the code and the retry flag.
  '22P02': 'not_found',
  '22023': 'invalid_input',
  '23514': 'invariant_violation',
  '23503': 'invariant_violation',
  // A RESTRICT referential action, which PostgreSQL 18 reports under its own
  // SQLSTATE. Through 17, `ri_ReportViolation` raised every RI failure as a
  // plain 23503; 18 gives RESTRICT the standard's dedicated 23001, on the
  // grounds that the foreign key may still be satisfiable and RESTRICT refuses
  // regardless. Same refusal, same invariant, so the same taxonomy entry —
  // unmapped it fell to the catch-all and became a retryable 503, exactly the
  // failure the 22P02 note above describes.
  '23001': 'invariant_violation',
  '23505': 'invariant_violation',
  '40001': 'version_conflict',
  '53400': 'limit_exceeded',
  '54000': 'payload_too_large',
  // 57014 query_canceled: Postgres ended the statement at `statement_timeout`
  // (db/client.ts) and rolled it back. Not a refusal, the same call can succeed
  // a moment later, so it stays the retryable 503 it was in the catch-all.
  // db/errors.ts gives it a text of its own.
  '57014': 'upstream_unavailable',
  '0A000': 'not_implemented',
  // Forms (migration 209). Custom class TF, one SQLSTATE per refusal, so the
  // code is still decided by SQLSTATE alone. TFD01 is a second draft in flight.
  TFA01: 'form_answers_invalid',
  TFN01: 'form_not_open',
  TFS01: 'form_structure_frozen',
  TFL01: 'form_response_limit',
  TFR01: 'form_respondent_not_allowed',
  TFD01: 'conflict',
  // 211: a form question/section key or position already taken, or an
  // illegal lifecycle transition; details.reason says which.
  TFC01: 'conflict',
  // Attention v2 (256): an undo past its window, a withdraw of a row that is
  // not an open agent row, a reused batch id; details.reason says which.
  TAC01: 'conflict',
  // Bridges (395): target_has_bridge (D25), already_connected (D20), bridge_ended;
  // details.reason says which.
  TBC01: 'conflict',
  // Product crafts (470): a page role another page has; details.reason says which.
  TCC01: 'conflict',
};

/** Translate a driver error carrying a SQLSTATE into the taxonomy. */
export function errorCodeForSqlState(sqlState: string | undefined): CommandErrorCode {
  if (!sqlState) return 'upstream_unavailable';
  return SQLSTATE_TO_ERROR_CODE[sqlState] ?? 'upstream_unavailable';
}

export interface WireErrorResponse {
  status: number;
  body: WireErrorBody;
}

/**
 * Serialize any thrown value into the wire error body.
 *
 * `requestId` comes from the request, NOT from the error: `CollabError`
 * mints its own id at construction time, which is useful in the UI seam but
 * wrong on the wire, where the id must match the one the request is logged
 * and audited under.
 */
export function toWireError(err: unknown, requestId: string): WireErrorResponse {
  if (isCollabError(err)) {
    // A version_conflict carries `current: EntityDetail`; the wire body has no
    // dedicated slot for it, so it rides in `details` (04 §4).
    const details =
      err.details ?? (err.current === undefined ? undefined : { current: err.current });
    return {
      status: ERROR_STATUS[err.code],
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(details === undefined ? {} : { details }),
          requestId,
          retryable: err.retryable,
        },
      },
    };
  }

  return {
    status: ERROR_STATUS.upstream_unavailable,
    body: {
      error: {
        code: 'upstream_unavailable',
        message: 'internal server error',
        requestId,
        retryable: true,
      },
    },
  };
}

/**
 * Anything that is NOT a `CollabError` becomes a generic 503 on the wire, by
 * design — internal failure text never reaches the client. That rule is right
 * and stays, but it used to mean the cause reached NOBODY: the pipeline's one
 * catch called the writer and nothing else, so a real crash inside a handler
 * showed up as `internal server error` in the browser and left no trace on the
 * server either. Diagnosing the `/v2/execution/spawn` 503 started with adding
 * this line, which is the evidence that it was missing.
 *
 * Logged HERE rather than at the catch site so it cannot be forgotten by a
 * second caller: `sendWireError` is the only writer, so every unexpected
 * escape is logged exactly once, correlated by the same `requestId` the client
 * is holding.
 */
function logUnexpected(err: unknown, requestId: string): void {
  const detail = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
  console.error(`[tm8] unhandled error (requestId=${requestId}): ${detail}`);
}

/**
 * A REFUSAL IS ALSO EVIDENCE, and until now this server threw it away.
 *
 * `logUnexpected` covers the crashes. Everything the taxonomy names —
 * `invalid_input`, `forbidden`, `payload_too_large`, `unauthenticated` — went
 * to the client and NOWHERE else, so a refusal was invisible from the node
 * side. That is not a theoretical gap: a file-attachment failure was reported
 * with "check the logs and you will see what happened", and the logs held
 * nothing at all, for every refusal on that path, by construction.
 *
 * CODE, STATUS AND THE REQUEST ID ONLY. `details` is deliberately not logged —
 * it carries entity payloads and `current: EntityDetail` on a version
 * conflict — and the message is our own prose from the raise site, never
 * client input. `warn`, not `error`: a refused request is the server working.
 */
function logRefusal(err: CollabError, status: number, requestId: string): void {
  console.warn(`[tm8] refused (requestId=${requestId}) ${status} ${err.code}: ${err.message}`);
}

/**
 * `Retry-After` in whole seconds, or null when the error does not carry one.
 * Read from `details.retryAfterSeconds` so the raiser owns the number — the
 * writer has no idea what limit was tripped or when its window rolls.
 */
function retryAfterSecondsOf(err: unknown): number | null {
  if (!isCollabError(err)) return null;
  const value = (err.details as Record<string, unknown> | undefined)?.retryAfterSeconds;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/** The one and only error writer. */
export function sendWireError(res: ServerResponse, err: unknown, requestId: string): void {
  const { status, body } = toWireError(err, requestId);
  if (isCollabError(err)) logRefusal(err, status, requestId);
  else logUnexpected(err, requestId);
  if (res.headersSent) {
    res.end();
    return;
  }
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'x-tm8-request-id': requestId,
  };
  // A 429 without `Retry-After` tells a client to back off and refuses to say
  // by how much, so every client invents its own answer and the well-behaved
  // ones back off hardest. The value is carried in the error's details by
  // whoever raised it; nothing else may set this header.
  const retryAfter = retryAfterSecondsOf(err);
  if (retryAfter !== null) headers['retry-after'] = String(retryAfter);
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

/** Terse constructors, so call sites read as the rule they enforce. */
export function fail(
  code: CommandErrorCode,
  message: string,
  details?: Record<string, unknown>,
): CollabError {
  return new CollabError(code, message, details === undefined ? {} : { details });
}

export function notImplemented(opName: string): CollabError {
  // DEV-13 honesty: an unbuilt operation says so with 501. It never 404s
  // (which would deny the contract) and never fakes a 200.
  return new CollabError('not_implemented', `operation ${opName} is not implemented on this node`);
}

export { CollabError };

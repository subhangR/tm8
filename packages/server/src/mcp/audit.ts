import { CollabError, MERGE_HUMAN_ONLY, McpCallAuditOutcomeSchema, decodeCursor, encodeCursor, type McpAuditListResult } from '@tm8/contract';
import type { Db, DbClaims } from '../db/types.js';
import type { FacadeDeps } from '../facade/deps.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { claimsFor, limitOf, requireUuidParam } from '../facade/context.js';
import { requireHumanSession } from '../facade/handlers/w2/credentials.js';
import type { McpProxyGrant } from './proxy.js';

/*
 * §5.6 per-call audit (346). Every proxied call writes a row, a refused one
 * included, and no row ever holds an argument or a result: the tool name and
 * the byte sizes are all that is kept. Root and chain come from the grant that
 * `read_mcp_session_binding` produced; a call refused before there was a grant
 * leaves them null and `record_mcp_call_audit` reads the same recorded binding.
 */

/**
 * Why a call was refused, as a short stable slug, or null when the error is not
 * a refusal (an upstream failure is `failed`, not `denied`). Keyed on the
 * messages the authorize/proxy refusals already throw, so none of them changes.
 */
const DENY_REASONS: ReadonlyArray<readonly [string, string]> = [
 ['MCP runtime unavailable','runtime_unavailable'],
 ['MCP session bearer mismatch','session_mismatch'],
 ['MCP connector is not selected','not_selected'],
 ['MCP connector access has changed','access_changed'],
 ['MCP provenance root is no longer a member of every space in the chain','root_left_chain_space'],
 ['MCP provenance root is no longer a member of this space','root_not_member'],
 ['MCP session unavailable','session_unavailable'],
 ['MCP session changed','session_changed'],
 ['MCP connector definition changed','definition_changed'],
 ['MCP connector unavailable; definition changed','definition_changed'],
 ['MCP connector unavailable','connector_unavailable'],
 ['MCP executable is not trusted','executable_untrusted'],
 ['Select an MCP account before launch','credential_required'],
 ['MCP credential changed','credential_changed'],
 ['MCP account binding mismatch','credential_changed'],
 ['MCP root member is not a member','root_not_member'],
 // 357, the external-token endpoint: the token, the Space or the connector
 // stopped admitting this caller. Named so an audit row says WHICH, instead of
 // a flat 'forbidden' for every external refusal.
 ['MCP token access is unavailable','token_not_admitted'],
 ['MCP connector is not available to external clients','external_clients_off'],
 ['this MCP token is read-only','token_read_only'],
 [MERGE_HUMAN_ONLY,'person_only'],
];
export function mcpDenyReason(error:unknown):string|null {
 const message=error instanceof Error?error.message:'';
 for(const [prefix,reason] of DENY_REASONS)if(message.startsWith(prefix))return reason;
 // The caller's own membership, checked by the binding reader before §6's.
 if(/not a member of this space/.test(message))return 'not_member';
 const code=(error as {code?:unknown}|null)?.code;
 if(error instanceof CollabError && code==='forbidden')return 'forbidden';
 if(code==='42501')return 'forbidden';
 return null;
}

/*
 * The cause after one of these fixed prefixes, for the person running a test:
 * "HTTP 404", "ENOTFOUND", "exited with code 1". Each suffix is built only from
 * a status number, an errno code or an exit status (`@tm8/integrations`
 * transport and protocol, `stdio.ts`), never from a provider body or from
 * subprocess output, so it cannot carry a secret.
 */
const DETAIL_PREFIXES=['MCP subprocess unavailable: ','MCP endpoint unavailable: ','MCP upstream request failed: '];
export function mcpFailureDetail(error:unknown):string|undefined {
 const message=error instanceof Error?error.message:'';
 const prefix=DETAIL_PREFIXES.find(candidate=>message.startsWith(candidate));
 const detail=prefix?message.slice(prefix.length).trim():'';
 return detail?detail.slice(0,200):undefined;
}

export interface McpCallAuditEntry {
 sessionId:string; serverId:string; method:'tools/list'|'tools/call'; tool:string|null;
 outcome:'started'|'succeeded'|'failed'|'denied'|'refreshed';
 grant?:McpProxyGrant|undefined; denyReason?:string|null; latencyMs?:number; requestBytes:number; responseBytes?:number|null;
}
/** Written under the session's own runtime bearer: the writer accepts no other. */
export function recordMcpCall(db:Pick<Db,'rpc'>,claims:DbClaims,entry:McpCallAuditEntry):Promise<unknown> {
 return db.rpc(claims,'record_mcp_call_audit',[entry.sessionId,entry.serverId,entry.grant?.credentialId??null,entry.method,entry.tool,entry.outcome,
  entry.grant?.rootMemberId??null,entry.grant?.chain?.length?entry.grant.chain:null,entry.denyReason??null,
  entry.latencyMs===undefined?null:Math.max(0,Math.round(entry.latencyMs)),entry.requestBytes,entry.responseBytes??null]);
}
/**
 * The tool a `tools/call` names, never its arguments. The name is the caller's
 * own text, so control characters are stripped: a NUL makes Postgres refuse the
 * whole insert, which would let a session suppress its own denied row.
 */
export function mcpToolName(method:string,params:unknown):string|null {
 if(method!=='tools/call' || !params || typeof params!=='object')return null;
 const name=(params as {name?:unknown}).name;
 if(typeof name!=='string')return null;
 // eslint-disable-next-line no-control-regex
 const clean=name.replace(/[\u0000-\u001f\u007f-\u009f]/g,'').trim().slice(0,200).trim();
 return clean||null;
}
/**
 * A row that must exist whatever the caller sent: a refusal, or the outcome of
 * a call that already reached the provider. Never throws. If the write fails it
 * is retried once without the tool name, the only caller-controlled text in the
 * row; if that fails too it is logged, never surfaced in place of the call's
 * own result.
 */
export async function recordMcpCallSafely(db:Pick<Db,'rpc'>,claims:DbClaims,entry:McpCallAuditEntry,log:(message:string)=>void=console.warn):Promise<void> {
 try {await recordMcpCall(db,claims,entry);return;}
 catch(error){
  if(entry.tool!==null){
   try {await recordMcpCall(db,claims,{...entry,tool:null});return;}
   catch(retry){log(`mcp audit: could not record a ${entry.outcome} call even without its tool name: ${String(retry)}`);return;}
  }
  log(`mcp audit: could not record a ${entry.outcome} call: ${String(error)}`);
 }
}
/**
 * A connector TEST call (`mcp.servers.test`, 359): run under the caller's human
 * session, so no work session and no chain. The writer derives the Space and
 * the root (the caller) itself; only the outcome and sizes come from here.
 */
export interface McpTestAuditEntry {
 serverId:string; credentialId:string|null; outcome:'started'|'succeeded'|'failed'|'denied';
 denyReason?:string|null; latencyMs:number; requestBytes:number; responseBytes?:number|null;
}
export function recordMcpTestCall(db:Pick<Db,'rpc'>,claims:DbClaims,entry:McpTestAuditEntry):Promise<unknown> {
 return db.rpc(claims,'record_mcp_test_audit',[entry.serverId,entry.credentialId,entry.outcome,entry.denyReason??null,
  Math.max(0,Math.round(entry.latencyMs)),entry.requestBytes,entry.responseBytes??null]);
}
/** As `recordMcpCallSafely`: the test's own result is never replaced by a failed audit write. */
export async function recordMcpTestCallSafely(db:Pick<Db,'rpc'>,claims:DbClaims,entry:McpTestAuditEntry,log:(message:string)=>void=console.warn):Promise<void> {
 try {await recordMcpTestCall(db,claims,entry);}
 catch(error){log(`mcp audit: could not record a ${entry.outcome} test call: ${String(error)}`);}
}
export function byteSize(value:unknown):number {
 return value===undefined?0:Buffer.byteLength(JSON.stringify(value) ?? '');
}

interface AuditRow { id:string }
export function registerMcpAuditHandlers(registry:HandlerRegistry,deps:FacadeDeps):void {
 // Human oversight surface (lead ruling on #1321): an agent bearer carries its
 // owner's identity and must not read the Space's audit through it.
 registry.registerAll({'mcp.audit.list':requireHumanSession(async ctx=>{
  const spaceId=requireUuidParam(ctx,'spaceId');
  const limit=limitOf(ctx.query.get('limit'));
  const uuid=(name:string)=>{const value=ctx.query.get(name);if(!value)return null;
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new CollabError('invalid_input',`${name} must be a uuid`);return value;};
  const rawOutcome=ctx.query.get('outcome');
  const outcome=rawOutcome?McpCallAuditOutcomeSchema.safeParse(rawOutcome):null;
  if(outcome && !outcome.success)throw new CollabError('invalid_input',`outcome must be one of ${McpCallAuditOutcomeSchema.options.join(', ')}`);
  const cursor=ctx.query.get('cursor');let before:string|null=null;
  if(cursor){const {k}=decodeCursor(cursor);if(k.length!==2||k[0]!==spaceId||typeof k[1]!=='string'||!/^[0-9]+$/.test(k[1]))throw new CollabError('invalid_cursor','Invalid MCP audit cursor');before=k[1];}
  const result=await deps.db.rpc<{items:AuditRow[];scope:'space'|'own'}>(claimsFor(await deps.owner(),ctx),'list_mcp_call_audit',
   [spaceId,uuid('sessionId'),uuid('chatId'),uuid('serverId'),uuid('memberId'),outcome?.data??null,before,limit+1]);
  const page=result.items.slice(0,limit);
  return {items:page,scope:result.scope,nextCursor:result.items.length>limit?encodeCursor([spaceId,page.at(-1)!.id]):null} as McpAuditListResult;
 })});
}

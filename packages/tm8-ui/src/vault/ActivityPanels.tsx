import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { VaultMaskedScreenshotSchema, type VaultOutput } from '@tm8/contract';
import {
  CommandNotice, ErrorNotice, LoadState, Metadata, PageControls, actorLabel, dateLabel, hasOwnerSession,
  useVaultCommand, useVaultResource, type SurfaceProps,
} from './ui';
import { vaultError } from './errors';

export function SessionsPanel({ port, status, readOnly, onStatusChange }: SurfaceProps) {
  const load = useCallback(() => port.sessionsList(), [port]);
  const resource = useVaultResource(load);
  const command = useVaultCommand();
  return <section aria-labelledby="vault-sessions-title">
    <h3 id="vault-sessions-title">Vault sessions</h3><p>Revoking a vault session ends that device’s vault access.</p>
    <button type="button" onClick={resource.reload}>Refresh sessions</button><LoadState {...resource} /><CommandNotice command={command} />
    {resource.value ? <ul className="vault-list">{resource.value.sessions.map((session) => <li key={session.id}>
      <strong>{session.deviceLabel ?? 'Unnamed device'}</strong> {session.current ? <span className="vault-badge">this session</span> : null}
      <Metadata entries={[
        ['State', session.revokedAt ? 'revoked' : Date.parse(session.expiresAt) <= Date.now() ? 'expired' : 'active'],
        ['Created', dateLabel(session.createdAt)], ['Last used', dateLabel(session.lastUsedAt)],
        ['Expires', dateLabel(session.expiresAt)], ['Refresh family expires', dateLabel(session.refreshExpiresAt)],
      ]} />
      {!session.revokedAt ? <button type="button" disabled={readOnly || command.busy || !hasOwnerSession(status)}
        onClick={() => void command.run(() => port.sessionRevoke(session.id), () => {
          command.setNotice('Vault session revoked.'); resource.reload(); onStatusChange();
        })}>Revoke session {session.deviceLabel ?? session.id}</button> : null}
    </li>)}</ul> : null}
    {resource.value?.sessions.length === 0 ? <p>No vault sessions.</p> : null}
  </section>;
}

/**
 * The feed and the chain verification load SEPARATELY (follow-up 01a2015c-ba45, G-C2-8). The
 * broker rate-limits audit verify as its own class, so a 429 on verify must not blank the feed,
 * and paging the feed must not spend the verify budget: verify runs on mount and on the button.
 * After a refused re-verify the last good result stays on screen, marked as earlier.
 */
export function AuditPanel({ port, onChainStatus }: SurfaceProps & { onChainStatus(broken: boolean): void }) {
  const [cursor, setCursor] = useState<string>();
  const loadFeed = useCallback(() => port.auditList(cursor ? { cursor } : {}), [port, cursor]);
  const loadVerification = useCallback(async () => {
    try { return { ok: true as const, verification: await port.auditVerify() }; }
    catch (error) { return { ok: false as const, error: vaultError(error) }; }
  }, [port]);
  const feed = useVaultResource(loadFeed);
  const check = useVaultResource(loadVerification);
  const [lastGood, setLastGood] = useState<Awaited<ReturnType<typeof port.auditVerify>> | null>(null);
  useEffect(() => { if (check.value?.ok) setLastGood(check.value.verification); }, [check.value]);
  const fresh = check.value?.ok ? check.value.verification : null;
  const verification = fresh ?? lastGood;
  const verifyError = check.value && !check.value.ok ? check.value.error : null;
  // Only a rate-limit refusal keeps the feed on screen. Any other verification failure fails
  // closed, as before: no partially loaded feed is shown.
  const failClosed = verifyError !== null && verifyError.code !== 'rate_limited';
  const broken = verification?.status === 'broken' || feed.value?.chain.status === 'broken';
  useEffect(() => { if (feed.value || verification) onChainStatus(broken); }, [feed.value, verification, broken, onChainStatus]);
  const verifyAgain = () => { check.reload(); feed.reload(); };
  return <section aria-labelledby="vault-audit-title">
    <h3 id="vault-audit-title">Audit</h3><p>Import commits and item activity appear here as metadata.</p>
    <button type="button" onClick={verifyAgain} disabled={check.loading}>Verify audit chain</button>
    <LoadState loading={feed.loading || check.loading} error={feed.error} />
    {verifyError?.code === 'rate_limited'
      ? <p className="vault-warning" role="status">The audit chain was verified too often just now, so this check was refused. The feed below is still current. Try Verify again in a minute.</p>
      : <ErrorNotice message={verifyError?.message ?? null} />}
    {failClosed ? null : <>
    {broken ? <div className="vault-alarm" role="alert"><h4>Audit chain broken</h4>
      <p>Vault writes are locked. Contact the vault operator to investigate the integrity failure.</p>
      <p>First broken sequence: {verification?.firstBrokenSeq ?? 'unavailable'}</p>
    </div> : verification || feed.value ? <p className={verification?.status === 'verified' ? 'vault-success' : 'vault-warning'}>
      Chain {verification ? verification.status : 'not checked'}{verification && !fresh ? ' (earlier check)' : ''}
      {feed.value ? `; feed ${feed.value.chain.status}` : ''}.
    </p> : null}
    {verification ? <Metadata entries={[
      ['Checked through sequence', verification.checkedThroughSeq],
      ['Head hash', verification.headHash],
      ['Checkpoint', verification.checkpoint
        ? `${verification.checkpoint.sink}: ${verification.checkpoint.anchored ? 'anchored' : 'not anchored'}`
        : 'No independent checkpoint is available'],
    ]} /> : null}
    {feed.value ? <>
      <ol className="vault-list">{feed.value.events.map((event) => <li key={event.seq}>
        <strong>{event.action}</strong><Metadata entries={[
          ['Sequence', event.seq], ['At', dateLabel(event.at)], ['Actor', actorLabel(event.actor)], ['Item', event.itemId],
          ...Object.entries(event.params).map(([key, value]): [string, React.ReactNode] =>
            [key, Array.isArray(value) ? value.join(', ') : String(value)]),
        ]} />
      </li>)}</ol>
      {feed.value.events.length === 0 ? <p>No audit events.</p> : null}
      <PageControls cursor={cursor} next={feed.value.nextCursor} onCursor={setCursor} />
    </> : null}
    </>}
  </section>;
}

/** PNG signature is checked independently of the declared MIME type. */
export function MaskedScreenshot({ screenshot }: { screenshot: unknown }) {
  const parsed = VaultMaskedScreenshotSchema.safeParse(screenshot);
  let valid = parsed.success;
  if (parsed.success) {
    try {
      const bytes = atob(parsed.data.dataBase64);
      const signature = [137, 80, 78, 71, 13, 10, 26, 10];
      valid = bytes.length >= 8 && signature.every((byte, index) => bytes.charCodeAt(index) === byte);
    } catch { valid = false; }
  }
  if (!valid || !parsed.success) return <ErrorNotice message="The masked screenshot was refused: invalid PNG." />;
  return <figure className="vault-screenshot">
    <img src={`data:image/png;base64,${parsed.data.dataBase64}`} width={parsed.data.width} height={parsed.data.height}
      alt="Masked operation screenshot" />
    <figcaption>{parsed.data.maskedRegions} masked regions</figcaption>
  </figure>;
}

export function OperationsPanel({ port }: SurfaceProps) {
  const [operationId, setOperationId] = useState('');
  const [operation, setOperation] = useState<VaultOutput<'vault.operations.get'> | null>(null);
  const command = useVaultCommand();
  function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setOperation(null);
    void command.run(() => port.operationGet(operationId), setOperation);
  }
  return <section aria-labelledby="vault-operations-title">
    <h3 id="vault-operations-title">Operation outcome</h3><p>Read an existing operation’s recorded result.</p>
    <form className="vault-form" onSubmit={read}>
      <label>Operation ID<input required pattern="[0-9a-fA-F-]{36}" value={operationId} onChange={(event) => setOperationId(event.target.value)} /></label>
      <button type="submit" disabled={command.busy}>Read operation</button>
    </form><CommandNotice command={command} />
    {operation ? <div aria-label="Recorded operation outcome">
      <Metadata entries={[
        ['Kind', operation.kind], ['State', operation.state], ['Item', operation.itemId],
        ['Created', dateLabel(operation.createdAt)],
      ]} />
      {operation.result && 'code' in operation.result ? <p className="vault-warning">Operation refused: {operation.result.code}</p> : null}
      {operation.kind === 'fill' && operation.result && 'screenshot' in operation.result && operation.result.screenshot
        ? <MaskedScreenshot screenshot={operation.result.screenshot} /> : null}
      {operation.state === 'unknown' ? <p className="vault-warning">Outcome unknown. The broker must reconcile it before retry.</p> : null}
    </div> : null}
  </section>;
}

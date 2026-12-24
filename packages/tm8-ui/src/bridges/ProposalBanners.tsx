import { useEffect, useState } from 'react';
import type { BridgeMemoryProposal } from '@tm8/contract';
import type { BridgesPort } from './api';
import { bridgeFailureOf } from './format';

/**
 * What the group asked to be remembered (`/remember`, D29), one by one above
 * the tabs, as an open hand-over is. Each raises a request for attention on the
 * bridge, and this is where that leads: only a person decides, in tm8.
 */
export function ProposalBanners({ bridgeId, port }: { bridgeId: string; port: Pick<BridgesPort, 'proposals'> }) {
  const { proposals } = port;
  const [pending, setPending] = useState<readonly BridgeMemoryProposal[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    let live = true;
    void proposals?.pending(bridgeId).then((items) => { if (live) setPending(items); }, () => { if (live) setNote('What the group asked to be remembered could not be loaded.'); });
    return () => { live = false; };
  }, [proposals, bridgeId]);
  if (!proposals) return null;
  return (
    <>
      {pending.map((proposal) => (
        <ProposalBanner
          key={proposal.id}
          proposal={proposal}
          decide={(decision) => proposals.decide(proposal, decision)}
          onDecided={(said) => { setNote(said); setPending((all) => all.filter((one) => one.id !== proposal.id)); }}
        />
      ))}
      {note ? <p className="brg-hint" role="status">{note}</p> : null}
    </>
  );
}

function ProposalBanner({ proposal, decide, onDecided }: {
  proposal: BridgeMemoryProposal;
  decide(decision: 'accept' | 'drop'): Promise<unknown>;
  onDecided(note: string): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (decision: 'accept' | 'drop') => {
    setBusy(true);
    setError('');
    try {
      await decide(decision);
      onDecided(decision === 'accept' ? 'Remembered. Agents that work for this group carry it.' : 'Dropped. Nothing was remembered.');
    } catch (err) {
      setError(bridgeFailureOf(err));
      setBusy(false);
    }
  };
  return (
    <section className="brg-handover" role="region" aria-label="Proposed memory" data-testid="bridge-proposal">
      <p className="brg-handover__text">
        <strong>{proposal.proposerName || 'A member'} asks tm8 to remember:</strong> “{proposal.statement}”
        {proposal.mentionsSecret ? ' It speaks of a secret. Accept it only if it holds none.' : null}
      </p>
      {proposal.canDecide ? (
        <div className="brg-handover__actions">
          <button type="button" className="pn-btn pn-btn--primary" disabled={busy} onClick={() => void act('accept')}>Accept</button>
          <button type="button" className="pn-btn" disabled={busy} onClick={() => void act('drop')}>Drop</button>
        </div>
      ) : (
        <p className="brg-hint">
          {proposal.proposerTrust === 'asserted'
            ? 'A member of the group whose own number is verified decides, or an admin of this space.'
            : 'A member of the group whose number is linked decides.'}
        </p>
      )}
      {error ? <p className="brg-error" role="alert">{error}</p> : null}
    </section>
  );
}

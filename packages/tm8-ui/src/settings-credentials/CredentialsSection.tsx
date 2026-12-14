import { useMemo } from 'react';
import type { CredentialsStatusView } from '@tm8/contract';
import { SectionFrame } from '../settings-space';
import { CredentialsProviderBlock } from './CredentialsProviderBlock';
import { ServiceKeysBlock } from './ServiceKeysBlock';
import type { CredentialsPort, CredentialsSharePort, ServiceKeysPort } from './port';
import './credentials.css';

export interface CredentialsSectionProps {
  port: CredentialsPort;
  heading?: string;
  /** Same-origin route prefix for the node that owns the login session. */
  serverBaseUrl?: string;
  /**
   * Called whenever this section has re-read the credential status — i.e.
   * after every connect, disconnect and harvest, since each is followed by a
   * reload.
   *
   * IT EXISTS BECAUSE THIS SECTION IS NOT THE ONLY THING SHOWING THAT STATE.
   * The account menu carries a setup nudge derived from the same status, and
   * it was previously refreshed only by the setup dialog — so connecting
   * GitHub HERE left the menu still saying GitHub was not connected until a
   * reload. One derivation with two readers needs the second reader told.
   *
   * IT HANDS OVER THE VALUE IT JUST READ, and that is not a convenience.
   * `credentials.status` is human-only and SHELLS OUT on the node — `claude
   * auth status`, `gh auth status`, one per provider. A callback that only
   * said "something changed" would make every read here cost two of those.
   * The reader derives from this value and issues no second call.
   */
  onStatusRead?: (status: CredentialsStatusView) => void;
  /**
   * Service keys (today: TypeSafe, for ✦ Ask Jev). Rendered below the agent
   * logins when the host wires it; absent, the block is simply not shown.
   */
  serviceKeysPort?: ServiceKeysPort;
  sharePort?: CredentialsSharePort;
}

export function CredentialsSection({
  port,
  heading = 'Agent logins',
  serverBaseUrl,
  onStatusRead,
  serviceKeysPort,
  sharePort,
}: CredentialsSectionProps) {
  /* Observe the same read the shared block performs. This avoids a second
     credentials.status request while allowing Settings to add its frame-level
     empty state and connection-health summary. */
  const observedPort = useMemo<CredentialsPort>(() => ({
    async load() {
      const value = await port.load();
      // Every write in the block below reloads, so this one hook covers
      // connect, disconnect and harvest without three separate wrappers.
      onStatusRead?.(value);
      return value;
    },
    disconnect: (provider) => port.disconnect(provider),
    startLogin: (provider) => port.startLogin(provider),
    finishLogin: (workSessionId) => port.finishLogin(workSessionId),
  }), [port, onStatusRead]);

  return (
    <SectionFrame title={heading} bodyTestId="credentials-body">
      <p className="set-cred__lede" data-testid="credentials-scope">
        Your logins follow you across spaces. Enter keys and codes only in the private login terminal.
      </p>

      <div className="set-cred__shared">
        <CredentialsProviderBlock port={observedPort} serverBaseUrl={serverBaseUrl} sharePort={sharePort} showIntro={false} />
      </div>

      {serviceKeysPort ? <ServiceKeysBlock port={serviceKeysPort} /> : null}
    </SectionFrame>
  );
}

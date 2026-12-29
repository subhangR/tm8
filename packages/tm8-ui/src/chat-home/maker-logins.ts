/**
 * WHICH MAKERS THIS PERSON CAN RUN A MODEL OF, from what the server already
 * answers: the person's own logins, the logins of the space, and what the space
 * and the server allow.
 *
 * ONLY WHAT IS KNOWN. A maker is `none` when every way is closed, and the answer
 * is simply absent when one of them cannot be seen from here: whether the server
 * has a login of its own is not told to a member. Absent is offered like `ready`;
 * the server refuses it if it must, and the chat says why (`answers.ts`). Nothing
 * is left out of the short list on a guess.
 */
import type {
  ChatCredentialProvider,
  CredentialsSpacePolicyView,
  CredentialsSpaceReadinessView,
  CredentialsStatusView,
} from '@tm8/contract';

export type MakerLogin =
  /** At least one way is open. */
  | 'ready'
  /** No login of their own, none in the space, and the server's own is not allowed. */
  | 'none'
  /** The program these models run in is not installed on this server. */
  | 'no tool';

export type MakerLogins = Partial<Record<ChatCredentialProvider, MakerLogin>>;

/** Models of these makers run on the person's own login and nothing else. */
const OWN_ONLY: readonly ChatCredentialProvider[] = ['kimi', 'grok', 'groq', 'deepseek', 'antigravity'];
const SHARED = ['anthropic', 'openai'] as const;

export function makerLogins(
  mine: CredentialsStatusView | null,
  space: CredentialsSpaceReadinessView | null,
  policy: CredentialsSpacePolicyView | null,
): MakerLogins {
  const out: MakerLogins = {};
  const own = new Map((mine?.providers ?? []).map((row) => [row.provider, row]));
  for (const maker of OWN_ONLY) {
    const row = own.get(maker);
    if (!row) continue;
    if (row.connected) out[maker] = 'ready';
    else if (row.status === 'unavailable') out[maker] = 'no tool';
    // `stale` means nobody could tell whether it still works.
    else if (row.status !== 'stale') out[maker] = 'none';
  }
  for (const maker of SHARED) {
    const row = own.get(maker);
    const sources = policy?.providers.find((entry) => entry.provider === maker)?.allowedSources ?? null;
    const allows = (source: 'member' | 'space' | 'node') => sources === null || sources.includes(source);
    const shared = space?.canLaunch.providers[maker];
    if ((row?.connected && allows('member')) || shared?.ready) { out[maker] = 'ready'; continue; }
    if (!row || !shared || !policy || row.status === 'stale') continue;
    const server = allows('node') && policy.node.find((entry) => entry.provider === maker)?.allowNode !== false;
    // A login of the space that is nobody's default can still be picked in the chat's settings.
    if (!server && shared.activeCredentials === 0) out[maker] = 'none';
  }
  return out;
}

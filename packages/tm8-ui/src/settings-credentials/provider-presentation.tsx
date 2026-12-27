/**
 * The one UI table that translates vendor-shaped provider ids into things a
 * person can recognise. Keep every provider-specific presentation fact here:
 * callers look up an entry and never branch on an id themselves.
 *
 * A company whose models a session can run on is drawn by the shared
 * `kit/AgentToolIcon`, so its card and the Sessions list show one mark. The
 * remaining marks are restrained geometry. Every stroke/fill follows
 * `currentColor`, so the same inline SVG works in both themes without an image
 * asset or an icon-library dependency.
 */
import type { ComponentType, SVGProps } from 'react';
import type { CredentialProviderName, CredentialsStatusView } from '@tm8/contract';
import { AgentToolIcon, AntigravityLogo, DeepSeekLogo, GrokLogo, GroqLogo, KimiLogo } from '../kit/AgentToolIcon';

type ProviderMark = ComponentType<SVGProps<SVGSVGElement>>;

export interface CredentialProviderPresentation {
  name: string;
  /**
   * The vendor CLI this credential belongs to, or `null` when there is no CLI.
   *
   * Nullable because of Kimi and Groq. Every other provider is reached by
   * running someone's binary, and the card says which one so that "Unavailable"
   * can name the thing to install. Those two have no vendor CLI at all — tm8's
   * own paste prompt captures an API key — and the binary the server actually
   * measures for them is `node`, which ships with the server and is never
   * missing. Printing `node` on a Kimi card would answer a question nobody
   * asked and imply that installing node is what connects Kimi. `null` says the
   * true thing instead: this credential is a key, not a program.
   */
  binary: string | null;
  icon: ProviderMark;
  /** The only legacy store-completeness exception in the status response. */
  needsGitCredentialStore: boolean;
}

const markProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  xmlns: 'http://www.w3.org/2000/svg',
  'aria-hidden': true,
  focusable: 'false',
} as const;

// The marks shared with the Sessions list, at the card's size.
function ClaudeCodeMark() {
  return <AgentToolIcon model={null} tool="claude-code" size={22} />;
}

function CodexMark() {
  return <AgentToolIcon model={null} tool="codex" size={22} />;
}

const atCardSize = (Logo: ProviderMark): ProviderMark => (props) => <Logo {...props} width={22} height={22} />;

function GitHubMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} {...markProps}>
      <path d="M7 5v8a4 4 0 0 0 4 4h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M7 9h7a3 3 0 0 1 3 3v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="7" cy="5" r="2" fill="currentColor" />
      <circle cx="17" cy="17" r="2" fill="currentColor" />
    </svg>
  );
}

/** Keep legacy credentials readable on older nodes, outside personal setup. */
const retiredLogins = new Set(['gemini', 'hermes', 'groq']);
export function isActiveLogin(provider: string) {
  return !retiredLogins.has(provider);
}

export function personalLogins(status: CredentialsStatusView) {
  const entries = new Map(status.providers.map(entry => [entry.provider, entry]));
  return Array.from(entries.values()).filter(entry => isActiveLogin(entry.provider));
}

function GeminiMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} {...markProps}>
      <path
        d="M12 3.25c.65 4.85 3.9 8.1 8.75 8.75-4.85.65-8.1 3.9-8.75 8.75C11.35 15.9 8.1 12.65 3.25 12 8.1 11.35 11.35 8.1 12 3.25Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="1.35" fill="currentColor" />
    </svg>
  );
}

function HermesMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} {...markProps}>
      <path d="M12 4v16M9 7h6M9 17h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path
        d="M11 9C7.4 6.4 4.7 7.1 3.5 10c2.45-.7 4.7.1 7.5 2M13 12c2.8-1.9 5.05-2.7 7.5-2-1.2-2.9-3.9-3.6-7.5-1"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CursorMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} {...markProps}>
      <path
        d="M5 4.5 18.5 11.25l-6 2.15-2.25 6.1L5 4.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m12.5 13.4 4.3 4.3"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const CREDENTIAL_PROVIDER_PRESENTATIONS = {
  anthropic: {
    name: 'Claude Code',
    binary: 'claude',
    icon: ClaudeCodeMark,
    needsGitCredentialStore: false,
  },
  openai: {
    name: 'Codex',
    binary: 'codex',
    icon: CodexMark,
    needsGitCredentialStore: false,
  },
  github: {
    name: 'GitHub',
    binary: 'gh',
    icon: GitHubMark,
    needsGitCredentialStore: true,
  },
  gemini: {
    name: 'Gemini',
    binary: 'gemini',
    icon: GeminiMark,
    needsGitCredentialStore: false,
  },
  hermes: {
    name: 'Hermes',
    binary: 'hermes',
    icon: HermesMark,
    needsGitCredentialStore: false,
  },
  cursor: {
    name: 'Cursor',
    binary: 'cursor-agent',
    icon: CursorMark,
    needsGitCredentialStore: false,
  },
  // The two API-key providers. `binary: null` is explained on the field above.
  // The names carry the vendor rather than the model family — a member pastes a
  // key from platform.moonshot.ai, and "Kimi" alone would not tell them which
  // console to open.
  kimi: {
    name: 'Kimi (Moonshot AI)',
    binary: null,
    icon: atCardSize(KimiLogo),
    needsGitCredentialStore: false,
  },
  deepseek: { name: 'DeepSeek', binary: 'dsh', icon: atCardSize(DeepSeekLogo), needsGitCredentialStore: false },
  grok: { name: 'Grok', binary: null, icon: atCardSize(GrokLogo), needsGitCredentialStore: false },
  antigravity: { name: 'Antigravity', binary: 'agy', icon: atCardSize(AntigravityLogo), needsGitCredentialStore: false },
  groq: {
    name: 'Groq',
    binary: null,
    icon: atCardSize(GroqLogo),
    needsGitCredentialStore: false,
  },
} as const satisfies Record<CredentialProviderName, CredentialProviderPresentation>;

function UnknownProviderMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} {...markProps}>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    </svg>
  );
}

/**
 * A provider id this build has no row for. The contract type says it cannot
 * happen, but the wire can: a server newer than this bundle (a rolling
 * upgrade, a cached tab) lists a provider the table has never heard of, and a
 * bare index then hands `undefined` to every caller, which crashed the whole
 * Agent logins panel on `.needsGitCredentialStore` (01a0fb54-a2ab). The
 * fallback names the provider by its id, claims no binary and no legacy
 * store exception, so the card renders as a plain, honest unknown.
 */
function unknownPresentation(provider: string): CredentialProviderPresentation {
  return {
    name: provider,
    binary: null,
    icon: UnknownProviderMark,
    needsGitCredentialStore: false,
  };
}

export function presentationOf(provider: CredentialProviderName): CredentialProviderPresentation {
  return Object.prototype.hasOwnProperty.call(CREDENTIAL_PROVIDER_PRESENTATIONS, provider)
    ? CREDENTIAL_PROVIDER_PRESENTATIONS[provider]
    : unknownPresentation(String(provider));
}

/**
 * What to print in the small monospace chip beside a provider's name.
 *
 * One function rather than `?? 'API key'` at each call site: the fallback is a
 * claim about the credential's SHAPE, and three copies of it would be three
 * places to disagree the next time a provider arrives with neither a CLI nor a
 * key.
 */
export function providerBinaryLabel(provider: CredentialProviderName): string {
  return presentationOf(provider).binary ?? 'API key';
}

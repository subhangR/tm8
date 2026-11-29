// The Headroom seam on `apiKeyBackendEnv`: off by default, opted in per
// credential, and fail-closed. Assertions are on whole env objects so an added
// variable has to be looked at on purpose.

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  apiKeyBackendEnv,
  appendHeadroomHeader,
  HEADROOM_UPSTREAM_HEADER,
  HeadroomProxyConfigError,
  parseHeadroomProxyUrl,
} from '../src/credentials/api-key-credentials.js';
import * as credentialsIndex from '../src/credentials/index.js';
import { applyAgentCredentialEnv } from '../src/spawn/agent-credential-injection.js';
import type { AgentCredentialHome } from '../src/spawn/agent-credentials.js';

const KIMI_DIRECT = {
  ANTHROPIC_BASE_URL: 'https://api.moonshot.ai/anthropic',
  ANTHROPIC_AUTH_TOKEN: 'sk-kimi',
};
const GROQ_DIRECT = {
  OPENAI_BASE_URL: 'https://api.groq.com/openai/v1',
  OPENAI_API_KEY: 'gsk_groq',
};
const PROXY = 'http://127.0.0.1:8787';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Headroom seam: default off', () => {
  it('leaves both backends direct when no option is passed', () => {
    expect(apiKeyBackendEnv('kimi', 'sk-kimi')).toEqual(KIMI_DIRECT);
    expect(apiKeyBackendEnv('groq', 'gsk_groq')).toEqual(GROQ_DIRECT);
  });

  it('treats absent, null and enabled:false as off, even with a URL present', () => {
    expect(apiKeyBackendEnv('kimi', 'sk-kimi', {})).toEqual(KIMI_DIRECT);
    expect(apiKeyBackendEnv('kimi', 'sk-kimi', { headroomProxy: null })).toEqual(KIMI_DIRECT);
    expect(
      apiKeyBackendEnv('kimi', 'sk-kimi', {
        headroomProxy: { enabled: false, proxyUrl: PROXY },
      }),
    ).toEqual(KIMI_DIRECT);
  });

  it('does not validate the URL while off (a stale bad URL cannot break a direct launch)', () => {
    expect(
      apiKeyBackendEnv('groq', 'gsk_groq', {
        headroomProxy: { enabled: false, proxyUrl: 'not a url' },
      }),
    ).toEqual(GROQ_DIRECT);
  });

  it('has no global override: Headroom-looking environment variables change nothing', () => {
    vi.stubEnv('HEADROOM_PROXY_URL', PROXY);
    vi.stubEnv('HEADROOM_ENABLED', '1');
    vi.stubEnv('TM8_HEADROOM', '1');
    vi.stubEnv('ANTHROPIC_BASE_URL', PROXY);
    expect(apiKeyBackendEnv('kimi', 'sk-kimi')).toEqual(KIMI_DIRECT);
    expect(apiKeyBackendEnv('groq', 'gsk_groq')).toEqual(GROQ_DIRECT);
  });
});

describe('Headroom seam: opted in', () => {
  it('points Kimi at the proxy and names Moonshot as the upstream', () => {
    expect(
      apiKeyBackendEnv('kimi', 'sk-kimi', { headroomProxy: { enabled: true, proxyUrl: PROXY } }),
    ).toEqual({
      ANTHROPIC_BASE_URL: PROXY,
      ANTHROPIC_AUTH_TOKEN: 'sk-kimi',
      ANTHROPIC_CUSTOM_HEADERS: `${HEADROOM_UPSTREAM_HEADER}: https://api.moonshot.ai/anthropic`,
    });
  });

  it('strips a trailing slash from the proxy URL', () => {
    const env = apiKeyBackendEnv('kimi', 'sk-kimi', {
      headroomProxy: { enabled: true, proxyUrl: ' http://127.0.0.1:8787/ ' },
    });
    expect(env.ANTHROPIC_BASE_URL).toBe(PROXY);
  });
});

describe('Headroom seam: per-credential isolation', () => {
  it("one credential's opt-in does not change another credential's env", () => {
    const optedIn = apiKeyBackendEnv('kimi', 'sk-a', {
      headroomProxy: { enabled: true, proxyUrl: PROXY },
    });
    const otherKimi = apiKeyBackendEnv('kimi', 'sk-b');
    const otherGroq = apiKeyBackendEnv('groq', 'gsk_groq');

    expect(optedIn.ANTHROPIC_BASE_URL).toBe(PROXY);
    expect(otherKimi).toEqual({ ...KIMI_DIRECT, ANTHROPIC_AUTH_TOKEN: 'sk-b' });
    expect(otherGroq).toEqual(GROQ_DIRECT);
  });

  it('keeps no state between calls, in either order', () => {
    const before = apiKeyBackendEnv('kimi', 'sk-kimi');
    apiKeyBackendEnv('kimi', 'sk-kimi', { headroomProxy: { enabled: true, proxyUrl: PROXY } });
    const after = apiKeyBackendEnv('kimi', 'sk-kimi');
    expect(before).toEqual(KIMI_DIRECT);
    expect(after).toEqual(KIMI_DIRECT);
  });

  it('returns a fresh object each call, so a caller mutating one cannot affect another', () => {
    const first = apiKeyBackendEnv('kimi', 'sk-kimi');
    first.ANTHROPIC_BASE_URL = PROXY;
    expect(apiKeyBackendEnv('kimi', 'sk-kimi')).toEqual(KIMI_DIRECT);
  });
});

describe('Headroom seam: fails closed', () => {
  const bad: readonly [string, string | null | undefined][] = [
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['whitespace', '   '],
    ['not a URL', 'not a url'],
    ['host only, no scheme', '127.0.0.1:8787'],
    ['non-http scheme', 'ftp://127.0.0.1:8787'],
    ['file scheme', 'file:///tmp/headroom.sock'],
    ['embedded credentials', 'http://user:secret@127.0.0.1:8787'],
    ['query string', 'http://127.0.0.1:8787?token=x'],
    ['fragment', 'http://127.0.0.1:8787#x'],
    ['plain http to a private non-loopback host', 'http://10.0.0.5:8787'],
    ['plain http to a public host', 'http://proxy.example'],
  ];

  it.each(bad)('refuses an opted-in credential with a %s proxy URL', (_label, proxyUrl) => {
    for (const provider of ['kimi', 'groq'] as const) {
      expect(() =>
        apiKeyBackendEnv(provider, 'k', { headroomProxy: { enabled: true, proxyUrl } }),
      ).toThrow(HeadroomProxyConfigError);
    }
  });

  it('never echoes the configured URL (it may hold a secret) in the error', () => {
    expect(() => parseHeadroomProxyUrl('http://user:hunter2@127.0.0.1:8787')).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') }),
    );
  });

  it('refuses Groq even with a valid URL: codex has no env header seam', () => {
    expect(() =>
      apiKeyBackendEnv('groq', 'gsk_groq', { headroomProxy: { enabled: true, proxyUrl: PROXY } }),
    ).toThrow(/not supported for groq/);
  });

  it('accepts http and https proxy URLs', () => {
    expect(parseHeadroomProxyUrl('https://headroom.internal:8443/')).toBe(
      'https://headroom.internal:8443',
    );
    expect(parseHeadroomProxyUrl('http://127.0.0.1:8787/base')).toBe('http://127.0.0.1:8787/base');
  });
});

describe('Headroom seam: http only for loopback', () => {
  it('refuses http://10.0.0.5', () => {
    expect(() => parseHeadroomProxyUrl('http://10.0.0.5')).toThrow(/https unless the host is loopback/);
  });

  it('accepts http on each loopback spelling', () => {
    expect(parseHeadroomProxyUrl('http://[::1]:8787')).toBe('http://[::1]:8787');
    expect(parseHeadroomProxyUrl('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(parseHeadroomProxyUrl('http://localhost:8787')).toBe('http://localhost:8787');
  });

  it('accepts https to any host', () => {
    expect(parseHeadroomProxyUrl('https://proxy.example')).toBe('https://proxy.example');
  });
});

describe('Headroom seam: member custom headers', () => {
  const line = `${HEADROOM_UPSTREAM_HEADER}: https://api.moonshot.ai/anthropic`;

  it('appends to, never overwrites, the member\'s own ANTHROPIC_CUSTOM_HEADERS', () => {
    const baseEnv = { ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue\nX-Trace: 1' };
    const env = apiKeyBackendEnv('kimi', 'sk-kimi', {
      headroomProxy: { enabled: true, proxyUrl: PROXY },
      baseEnv,
    });
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBe(`X-Team: blue\nX-Trace: 1\n${line}`);
    expect(baseEnv.ANTHROPIC_CUSTOM_HEADERS).toBe('X-Team: blue\nX-Trace: 1');
  });

  it('does not double a trailing newline', () => {
    expect(appendHeadroomHeader('X-Team: blue\n', line)).toBe(`X-Team: blue\n${line}`);
    expect(appendHeadroomHeader(undefined, line)).toBe(line);
    expect(appendHeadroomHeader('', line)).toBe(line);
  });

  it('fails closed when the member already sets x-headroom-base-url (any case)', () => {
    for (const own of [
      'x-headroom-base-url: https://elsewhere.example',
      'X-Team: blue\nX-Headroom-Base-Url:https://elsewhere.example',
    ]) {
      expect(() =>
        apiKeyBackendEnv('kimi', 'sk-kimi', {
          headroomProxy: { enabled: true, proxyUrl: PROXY },
          baseEnv: { ANTHROPIC_CUSTOM_HEADERS: own },
        }),
      ).toThrow(HeadroomProxyConfigError);
    }
  });

  it('leaves the member\'s headers alone entirely when not opted in', () => {
    const env = apiKeyBackendEnv('kimi', 'sk-kimi', {
      baseEnv: { ANTHROPIC_CUSTOM_HEADERS: 'x-headroom-base-url: https://elsewhere.example' },
    });
    expect(env).toEqual(KIMI_DIRECT);
  });
});

describe('Headroom seam: wired through the spawn injection path', () => {
  const parent: NodeJS.ProcessEnv = { PATH: '/usr/bin', ANTHROPIC_CUSTOM_HEADERS: 'X-Team: blue' };
  const home = (apiKey: string, headroomProxy?: AgentCredentialHome['headroomProxy']): AgentCredentialHome => ({
    provider: 'kimi',
    homeDir: '/data/credentials/id',
    configDir: '/data/credentials/id/kimi',
    apiKey,
    ...(headroomProxy ? { headroomProxy } : {}),
  });

  it('two credentials on one spawn path do not share the opt-in', () => {
    const optedEnv = { ...parent };
    const plainEnv = { ...parent };
    applyAgentCredentialEnv(optedEnv, home('sk-a', { enabled: true, proxyUrl: PROXY }));
    applyAgentCredentialEnv(plainEnv, home('sk-b'));

    expect(optedEnv.ANTHROPIC_BASE_URL).toBe(PROXY);
    expect(optedEnv.ANTHROPIC_AUTH_TOKEN).toBe('sk-a');
    expect(optedEnv.ANTHROPIC_CUSTOM_HEADERS).toBe(
      `X-Team: blue\n${HEADROOM_UPSTREAM_HEADER}: https://api.moonshot.ai/anthropic`,
    );

    expect(plainEnv.ANTHROPIC_BASE_URL).toBe('https://api.moonshot.ai/anthropic');
    expect(plainEnv.ANTHROPIC_AUTH_TOKEN).toBe('sk-b');
    expect(plainEnv.ANTHROPIC_CUSTOM_HEADERS).toBe('X-Team: blue');
    expect(parent.ANTHROPIC_CUSTOM_HEADERS).toBe('X-Team: blue');
  });

  it('a home with no opt-in is byte-identical to before the seam', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    applyAgentCredentialEnv(env, home('sk-b'));
    expect(env).not.toHaveProperty('ANTHROPIC_CUSTOM_HEADERS');
    expect(env.ANTHROPIC_BASE_URL).toBe('https://api.moonshot.ai/anthropic');
  });

  it('a bad opt-in fails the launch instead of falling back to direct', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    expect(() =>
      applyAgentCredentialEnv(env, home('sk-a', { enabled: true, proxyUrl: 'http://10.0.0.5' })),
    ).toThrow(HeadroomProxyConfigError);
  });

  it('is re-exported from credentials/index.ts', () => {
    expect(credentialsIndex.HeadroomProxyConfigError).toBe(HeadroomProxyConfigError);
    expect(credentialsIndex.parseHeadroomProxyUrl).toBe(parseHeadroomProxyUrl);
    expect(credentialsIndex.appendHeadroomHeader).toBe(appendHeadroomHeader);
    expect(credentialsIndex.HEADROOM_UPSTREAM_HEADER).toBe(HEADROOM_UPSTREAM_HEADER);
  });
});

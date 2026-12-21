import { readFileSync } from 'node:fs';
import * as z from 'zod';
import type { JWK } from 'jose';

export interface Config {
  origin: string; upstream: string; database: string; encryptionKey: Uint8Array;
  cookieKeys: string[]; jwks: { keys: JWK[] }; port: number;
  /** Whether the consent page starts with "Let it run agents and chats" ticked. The person can always change it. */
  agentsByDefault: boolean;
  /** OpenAI's domain token for the ChatGPT plugin listing, served at /.well-known/openai-apps-challenge. */
  openaiChallenge?: string;
}
const origin = z.string().url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && url.origin === value;
}, 'Use an exact HTTPS origin without a trailing slash');
export function loadConfig(path: string): Config {
  const input = z.object({ origin, upstream: origin, database: z.string().min(1),
    encryptionKey: z.string().regex(/^[a-f0-9]{64}$/i),
    cookieKeys: z.array(z.string().min(32)).min(1),
    jwks: z.object({ keys: z.array(z.record(z.string(), z.unknown())).min(1) }),
    port: z.number().int().min(1024).max(65535).default(17790),
    agentsByDefault: z.boolean().default(true),
    openaiChallenge: z.string().regex(/^[A-Za-z0-9._~-]{8,512}$/).optional(),
  }).strict().parse(JSON.parse(readFileSync(path, 'utf8')));
  if (input.origin !== input.upstream) throw new Error('Deploy on the same HTTPS origin as Sadhan');
  return { ...input, encryptionKey: Buffer.from(input.encryptionKey, 'hex'), jwks: input.jwks as { keys: JWK[] } };
}

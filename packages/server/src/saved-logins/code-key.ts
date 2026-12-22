/**
 * Two-step (authenticator app) codes: RFC 6238 over RFC 4226. The key stays on the server; only the
 * current code ever leaves it, for a sign-in in progress.
 */
import { createHmac } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS = { SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' } as const;

interface CodeKey { key: string; algorithm: keyof typeof ALGORITHMS; digits: number; period: number }

function base32(text: string): Buffer {
  let bits = 0; let value = 0; const bytes: number[] = [];
  for (const letter of text) {
    value = ((value << 5) | ALPHABET.indexOf(letter)) & 0xfff; bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 0xff); }
  }
  return Buffer.from(bytes);
}

/**
 * What a site shows when you turn two-step sign-in on: its setup key ("JBSW Y3DP EHPK 3PXP"), or the
 * whole `otpauth://totp/...` address behind the QR code. Returns the form that is sealed; null when
 * it is neither, or is a kind this cannot make codes for.
 */
export function parseCodeKey(typed: string): string | null {
  const text = typed.trim();
  let key = text; let algorithm = 'SHA1'; let digits = 6; let period = 30;
  if (/^otpauth:/i.test(text)) {
    let url: URL;
    try { url = new URL(text); } catch { return null; }
    if (url.host.toLowerCase() !== 'totp' && !/^\/\/totp\//i.test(url.pathname)) return null;
    key = url.searchParams.get('secret') ?? '';
    algorithm = (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '');
    digits = Number(url.searchParams.get('digits') ?? 6);
    period = Number(url.searchParams.get('period') ?? 30);
  }
  key = key.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  // 16 letters (80 bits) is the shortest key sites hand out; a six-digit code pasted here is not a key.
  if (!/^[A-Z2-7]{16,256}$/.test(key) || !Object.hasOwn(ALGORITHMS, algorithm)
    || ![6, 7, 8].includes(digits) || !Number.isInteger(period) || period < 15 || period > 120) return null;
  const parsed: CodeKey = { key, algorithm: algorithm as CodeKey['algorithm'], digits, period };
  return JSON.stringify(parsed);
}

/** The code a site expects at `now`. `sealed` is what {@link parseCodeKey} returned. */
export function currentCode(sealed: string, now: number = Date.now()): string {
  const { key, algorithm, digits, period } = JSON.parse(sealed) as CodeKey;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)));
  const digest = createHmac(ALGORITHMS[algorithm], base32(key)).update(counter).digest();
  const at = digest[digest.length - 1]! & 0xf;
  return String((digest.readUInt32BE(at) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

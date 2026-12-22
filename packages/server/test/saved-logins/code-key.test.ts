import { describe, expect, it } from 'vitest';
import { currentCode, parseCodeKey } from '../../src/saved-logins/code-key.js';

/** RFC 6238 appendix B. Its keys are the ASCII digits repeated to the hash's length. */
const base32 = (ascii: string) => {
  const bits = [...Buffer.from(ascii)].map(byte => byte.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map(five => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(five.padEnd(5, '0'), 2)]).join('');
};
const uri = (algorithm: string, length: number) =>
  `otpauth://totp/Shop:me@example.com?secret=${base32('1234567890'.repeat(7).slice(0, length))}&algorithm=${algorithm}&digits=8&period=30`;

describe('two-step codes', () => {
  it.each([
    ['SHA1', 20, 59, '94287082'], ['SHA256', 32, 59, '46119246'], ['SHA512', 64, 59, '90693936'],
    ['SHA1', 20, 1111111109, '07081804'], ['SHA256', 32, 1111111111, '67062674'], ['SHA512', 64, 1234567890, '93441116'],
    ['SHA1', 20, 2000000000, '69279037'], ['SHA1', 20, 20000000000, '65353130'],
  ])('matches RFC 6238 for %s at %i', (algorithm, length, seconds, code) =>
    expect(currentCode(parseCodeKey(uri(algorithm, length))!, seconds * 1000)).toBe(code));

  it('takes a setup key the way sites print it, and makes 6 digits every 30 seconds', () => {
    const key = parseCodeKey(' gezd gnbv gy3t qojq-gezd gnbv gy3t qojq ')!;
    expect(currentCode(key, 59_000)).toBe('287082');
    expect(currentCode(key, 30_000)).toBe(currentCode(key, 59_999));
    expect(currentCode(key, 60_000)).not.toBe(currentCode(key, 59_999));
  });

  it.each(['', '482913', '482 913', 'not a key!', 'JBSWY3DP', 'otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1', 'otpauth://totp/x',
    'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&digits=12', 'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&algorithm=MD5', 'https://example.com'])(
    'refuses %j', (typed) => expect(parseCodeKey(typed)).toBeNull());
});

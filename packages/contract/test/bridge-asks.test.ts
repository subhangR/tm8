import { describe, expect, it } from 'vitest';

import { APPROVAL_TOKEN_PATTERN, ONE_TIME_INPUT_FORMATS, formatMinorAmount, gatedActionDigest } from '../src/index.js';

describe('bridge asks contract (L4)', () => {
  it('formats a minor amount deterministically, without locale', () => {
    expect(formatMinorAmount(400000, 'INR')).toBe('4000.00 INR');
    expect(formatMinorAmount(5, 'USD')).toBe('0.05 USD');
    expect(formatMinorAmount(0, 'EUR')).toBe('0.00 EUR');
    expect(formatMinorAmount(1500, 'JPY')).toBe('1500 JPY');
    expect(formatMinorAmount(1234, 'KWD')).toBe('1.234 KWD');
  });

  it('pins the token shape: tm8a_ + 43 base64url', () => {
    expect(APPROVAL_TOKEN_PATTERN.test(`tm8a_${'A'.repeat(43)}`)).toBe(true);
    expect(APPROVAL_TOKEN_PATTERN.test(`tm8a_${'A'.repeat(42)}`)).toBe(false);
    expect(APPROVAL_TOKEN_PATTERN.test(`tm8a_${'A'.repeat(42)}=`)).toBe(false);
  });

  it('never collects a full card number (PCI scope)', () => {
    expect(ONE_TIME_INPUT_FORMATS).toEqual(['otp', 'cvv', 'passport_number', 'id_number', 'date', 'text']);
    expect(ONE_TIME_INPUT_FORMATS as readonly string[]).not.toContain('card');
  });

  it('re-exports the single approval binding from gated-action.ts', () => {
    expect(typeof gatedActionDigest).toBe('function');
  });
});

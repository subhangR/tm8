import { describe, expect, it } from 'vitest';
import { privateChatValue, privateValueShape } from '../src/private-input.js';

describe('privateValueShape (browser values, no field label)', () => {
  it.each(['OTP: 482913', 'otp is 482913', 'Card number: 4111 1111 1111 1111', 'password: hunter2', 'Password=x', 'passport number: K1234567', 'K1234567', 'ABCDE1234F'])
    ('treats %s as private', value => expect(privateValueShape(value)).toBe(true));
  it.each(['2994', '560001', '1797', '+971 4 123 4567', 'Axis Bank Business Supreme Debit Card- Buy 1 Get 1', 'Password is required', 'Forgot password?', 'HDFC Credit Card offer', 'Dubai', '2027-01-15', 'pan-india'])
    ('treats %s as public', value => expect(privateValueShape(value)).toBe(false));
  it('leaves the chat rule unchanged: a bare code in chat is still private there', () => {
    expect(privateChatValue('482913')).toBe(true);
  });
});

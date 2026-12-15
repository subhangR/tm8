import { describe, expect, it } from 'vitest';
import { CODEX_ERROR_DETAIL_MAX_CHARS, codexErrorMessage } from '../src/runtime/CodexAppServerAdapter.js';

describe('codexErrorMessage', () => {
  it('carries the provider reason Codex relays, instead of a bare "inference error"', () => {
    expect(codexErrorMessage({ message: 'tools[2].type: unknown variant `namespace`' }))
      .toBe('Codex reported an inference error: tools[2].type: unknown variant `namespace`');
  });

  it('falls back to the generic text when Codex gives no reason', () => {
    for (const error of [undefined, null, {}, { message: 42 }, { message: '   ' }]) {
      expect(codexErrorMessage(error)).toBe('Codex reported an inference error');
    }
  });

  it('redacts credential-shaped tokens and caps the reason', () => {
    const message = codexErrorMessage({ message: `bad key sk-${'a'.repeat(40)}\n${'x'.repeat(1000)}` });
    expect(message).not.toContain('sk-aaaa');
    expect(message).toContain('[credential-redacted]');
    expect(message.length).toBeLessThanOrEqual('Codex reported an inference error: '.length + CODEX_ERROR_DETAIL_MAX_CHARS);
  });
});

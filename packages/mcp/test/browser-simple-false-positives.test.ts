/**
 * False refusals found by the 2026-12-16 live persona runs (Track B/C), on the mock runtime.
 * Each case pairs the public value that must now pass with the private one that must still fail.
 */
import { describe, expect, it, vi } from 'vitest';
import { createSimpleBrowserRuntime, shownUrl } from '../src/browser/simple-runtime.js';
import { fixture } from './fixtures/simple-browser.js';

const text = (result: { content: Array<{ text?: string }> }) => result.content.map(part => part.text ?? '').join('');
async function open(f: ReturnType<typeof fixture>) {
  const runtime = await createSimpleBrowserRuntime(f.options);
  expect((await runtime.callTool('browser_navigate', { url: 'https://example.com/' })).isError).not.toBe(true);
  return runtime;
}

describe('simple browser false positives', () => {
  it('navigates to a URL whose query has a short numeric id, but not to one carrying a secret', async () => {
    const f = fixture(); const runtime = await open(f);
    // Agoda city=2994 (Dubai) was refused as an OTP.
    expect((await runtime.callTool('browser_navigate', { url: 'https://www.agoda.com/search?city=2994&checkIn=2027-01-15' })).isError).not.toBe(true);
    expect((await runtime.callTool('browser_navigate', { url: 'https://example.com/pan-india/offers?pincode=560001' })).isError).not.toBe(true);
    for (const url of ['https://example.com/verify?otp=482913', 'https://example.com/pay?cc=4111111111111111', 'https://example.com/x?q=passport%3A%20K1234567'])
      expect(text(await runtime.callTool('browser_navigate', { url })), url).toContain('looks private');
    await runtime.close();
  });

  it('types a ZIP code or phone number into an ordinary field, but never a card number or into a password field', async () => {
    const f = fixture(); const runtime = await open(f);
    await runtime.callTool('browser_snapshot', {});
    expect((await runtime.callTool('browser_type', { target: 'e1', text: '560001' })).isError).not.toBe(true);
    expect(f.search.fill).toHaveBeenLastCalledWith('560001', { timeout: 15000 });
    expect(text(await runtime.callTool('browser_type', { target: 'e1', text: '4111 1111 1111 1111' }))).toContain('looks private');
    expect(text(await runtime.callTool('browser_type', { target: 'e2', text: '2994' }))).toContain('looks private');
    expect(f.pass.fill).not.toHaveBeenCalled();
    await runtime.close();
  });

  it('says a site name does not exist instead of calling it private', async () => {
    const f = fixture();
    const runtime = await createSimpleBrowserRuntime({ ...f.options, resolve: async (host: string) => {
      if (host === 'sony.ae') throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      return host === 'intranet.example' ? [{ address: '10.0.0.5', family: 4 as const }] : [{ address: '93.184.216.34', family: 4 as const }];
    } });
    expect(text(await runtime.callTool('browser_navigate', { url: 'https://sony.ae/' }))).toContain('does not exist or could not be found');
    expect(text(await runtime.callTool('browser_navigate', { url: 'https://intranet.example/' }))).toContain('not on the public internet');
    await runtime.close();
  });

  it('sends Escape to the focused element without a target, and refuses Enter without one', async () => {
    const f = fixture(); const runtime = await open(f);
    const press = vi.fn(async () => {});
    f.page.keyboard = { press }; f.page.evaluate = vi.fn(async () => false);
    expect((await runtime.callTool('browser_press_key', { key: 'Escape' })).isError).not.toBe(true);
    expect(press).toHaveBeenCalledWith('Escape');
    // Enter with no target activates an unread control: refused (by the guard's commit gate or here).
    expect((await runtime.callTool('browser_press_key', { key: 'Enter' })).isError).toBe(true);
    expect(text(await runtime.callTool('browser_press_key', { key: 'Space' }))).toContain('key is not allowed');
    expect(press).toHaveBeenCalledTimes(1);
    await runtime.close();
  });

  it('shows path and ordinary query values, hides tokens, secrets and fragments', () => {
    expect(shownUrl('https://www.booking.com/searchresults.html?ss=Dubai&checkin=2027-01-15#map')).toBe('https://www.booking.com/searchresults.html?ss=Dubai&checkin=2027-01-15');
    expect(shownUrl('https://x.example/cb?code=abc&state=xyz&access_token=t&id=42')).toBe('https://x.example/cb?code=[hidden]&state=[hidden]&access_token=[hidden]&id=42');
    expect(shownUrl('https://x.example/reset/eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz')).toBe('https://x.example/reset/[hidden]');
    expect(shownUrl('https://x.example/a/b?c=d', true)).toBe('https://x.example/');
  });
});

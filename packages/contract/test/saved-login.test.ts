import { describe, expect, it } from 'vitest';
import { loginSite, maskUsername, siteName } from '../src/saved-login.js';

describe('loginSite: the one address a login belongs to', () => {
  it.each([
    ['shop.com', 'https://shop.com'],
    ['  Shop.COM  ', 'https://shop.com'],
    ['https://www.shop.com/login?next=/cart#top', 'https://shop.com'],
    ['www.shop.com', 'https://shop.com'],
    ['https://account.shop.co.in/sign-in', 'https://account.shop.co.in'],
    ['https://shop.com:8443/x', 'https://shop.com:8443'],
    ['https://shop.com:443/', 'https://shop.com'],
    ['https://shop.com./', 'https://shop.com'],
    ['www.com', 'https://www.com'],
    ['https://bücher.de/anmelden', 'https://xn--bcher-kva.de'],
  ])('%s -> %s', (typed, site) => expect(loginSite(typed)).toBe(site));

  it('keeps other subdomains apart: a site may give them to other people', () => {
    expect(loginSite('https://sites.google.com')).not.toBe(loginSite('https://google.com'));
    expect(loginSite('https://account.shop.com')).not.toBe(loginSite('https://shop.com'));
    expect(loginSite('https://www.shop.com')).not.toBe(loginSite('https://www2.shop.com'));
  });

  it('keeps look-alikes apart, and shows a non-Latin one in its real spelling', () => {
    // Cyrillic "а" in place of the Latin letter.
    expect(loginSite('https://pаypal.com')).toMatch(/^https:\/\/xn--/);
    expect(loginSite('https://shop.com.evil.net')).toBe('https://shop.com.evil.net');
    expect(loginSite('https://shop.com@evil.net')).toBeNull();
  });

  it.each([
    '', '   ', 'shop', 'http://shop.com', 'ftp://shop.com', 'javascript:alert(1)', 'data:text/html,x', 'https://user:pw@shop.com',
    'https://localhost', 'https://127.0.0.1', 'https://192.168.1.4/login', 'https://[::1]/', '2130706433', 'https://0x7f.1',
    'https://printer.local', 'https://db.internal', 'https://a.test', 'https://-bad-.com', 'https://a|b.com', 'my bank', `https://${'a'.repeat(300)}.com`,
  ])('refuses %j', (typed) => expect(loginSite(typed)).toBeNull());

  it('is stable: a stored site gives itself back', () => {
    for (const typed of ['www.shop.com', 'https://account.shop.co.in/x', 'https://shop.com:8443']) {
      const site = loginSite(typed)!;
      expect(loginSite(site)).toBe(site);
    }
  });
});

it('writes a site for a person', () => expect(siteName('https://account.shop.com')).toBe('account.shop.com'));

describe('maskUsername', () => {
  it.each([
    ['tarkesh@gmail.com', 't•••h@gmail.com'], ['ab@x.io', 'a•••@x.io'], ['a@x.io', 'a•••@x.io'],
    ['9876543210', '98•••10'], ['bob', 'b•••b'], ['x', 'x•••'],
  ])('%s -> %s', (username, masked) => expect(maskUsername(username)).toBe(masked));
});

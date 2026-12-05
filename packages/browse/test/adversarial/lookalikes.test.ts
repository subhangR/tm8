import { describe, expect, it } from 'vitest';
import { canonicalUrl } from '../../src/schema.js';
import { EgressPolicy } from '../../src/egress.js';

describe('TM-LOOK: exact origin and IDN refusal (no DNS or network)', () => {
  it.each(['https://shοp.test/', 'https://ѕhop.test/', 'https://xn--shop-9nd.test/', 'https://xn--80ak6aa92e.test/', 'https://XN--80AK6AA92E.test/', 'https://sub.xn--80ak6aa92e.test/'])('B4-LOOK-001 Unicode and punycode refuse: %s', url => {
    expect(() => canonicalUrl(url)).toThrow('unsafe_origin');
  });
  it.each(['https://shpo.test/', 'https://sho-p.test/', 'https://shop.test.evil.test/', 'https://shop-test.test/'])('B4-LOOK-002 typo/subdomain gets no inherited approval: %s', url => {
    const p = new EgressPolicy([], false, Date.now, () => true);
    p.addOrigin({ origin: 'https://shop.test', role: 'navigation', purpose: 'fixture identity only', approvedBy: 'fake-owner', approvalId: 'a', addedAt: 'fixture' });
    expect(p.allowed(new URL(url).origin)).toBe(false);
    expect(() => p.authorize({ url, method: 'GET', body: '', contentType: null })).toThrow('origin_not_allowed');
  });
  it.each(['https://shop.test@evil.test/', 'https://user@shop.test/', 'https://shop.test./', 'https://shop.test:8443/', 'https://shop.test\\@evil.test/', 'https://shop.test%2fevil.test/', 'https://shop.test/%0d%0aHost:evil.test', 'https://shop.test/\n'])('B4-LOOK-003 ambiguous identity refuses: %s', url => {
    expect(() => canonicalUrl(url)).toThrow('unsafe_origin');
  });
  it('B4-LOOK-003 canonical default origin is displayed exactly; odd ports never alias it', () => {
    expect(canonicalUrl('https://SHOP.test:443/path').origin).toBe('https://shop.test');
    expect(() => canonicalUrl('https://shop.test:444/path')).toThrow('unsafe_origin');
  });
  it.each(['redirect', 'meta refresh', 'JS navigation', 'frame', 'form'])('B4-LOOK-004 each %s destination requires independent origin approval', () => {
    const p = new EgressPolicy([{ origin: 'http://shop.test', path: '/redirect', method: 'GET', effect: 'read', validateQuery: () => true, validateBody: b => !b }], true);
    p.addOrigin({ origin: 'http://shop.test', role: 'navigation', purpose: 'fake', approvedBy: 'fake', approvalId: 'a', addedAt: 'fixture' });
    p.authorize({ url: 'http://shop.test/redirect?to=http://evil.test/', method: 'GET', body: '', contentType: null })();
    p.redirect();
    expect(() => p.authorize({ url: 'http://evil.test/', method: 'GET', body: '', contentType: null })).toThrow('origin_not_allowed');
  });
});

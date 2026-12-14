import { describe, expect, it } from 'vitest';
import { IdentityProfileUpdateInputSchema } from '../src/index.js';

const parse = (contacts: unknown) => IdentityProfileUpdateInputSchema.safeParse({
  clientMutationId: 'profile-test',
  contacts,
});

describe('private contact patches', () => {
  it('supports updates, omissions and explicit clears independently of the legacy profile email', () => {
    const contacts = {
      email: 'ada+profile@example.test',
      phone: '+44 (20) 1234-5678',
      linkedin: 'https://www.linkedin.com/in/ada-lovelace/',
      github: 'https://github.com/ada',
    };
    expect(parse(contacts)).toMatchObject({ success: true, data: { contacts } });
    expect(parse({ phone: null }).success).toBe(true);
    expect(IdentityProfileUpdateInputSchema.safeParse({
      clientMutationId: 'profile-test', email: 'legacy@example.test',
    }).success).toBe(true);
  });

  it.each([
    { email: 'ada' }, { email: '' }, { phone: 'call me' }, { phone: '123' },
    { phone: '+1234567890123456' }, { linkedin: 'https://linkedin.com.evil.test/in/ada' },
    { linkedin: 'https://linkedin.com/company/ada' }, { github: 'http://github.com/ada' },
    { github: 'https://github.com/ada/repository' }, { github: 'https://ada@github.com/ada' },
    { identityId: 'another-person' },
  ])('rejects invalid contact values and extra keys %j', (contacts) => {
    expect(parse(contacts).success).toBe(false);
  });
});

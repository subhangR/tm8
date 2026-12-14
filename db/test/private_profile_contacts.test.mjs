import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorld, cmid, denied, json, literal, ok, OWNER_URL, uuid } from './helpers.mjs';

const w = buildWorld('idcontact');
const alice = { claims: { ...w.claimsA, 'tm8.auth_kind': 'browser' } };
const bob = { claims: { ...w.claimsB, 'tm8.auth_kind': 'browser' } };
const read = 'select public.get_identity_profile_contacts()';
const nullable = (value) => value === null ? 'null' : literal(value);
const write = (patch, id = cmid('contact'), name = null, globalId = null) =>
  `select public.update_identity_profile_with_contacts(
    ${nullable(name)}, null, null, ${nullable(globalId)}, ${literal(id)}, ${literal(JSON.stringify(patch))}::jsonb)`;
const shared = `select to_jsonb(p) from public.user_profiles p where identity_id = ${literal(w.identityA)}`;
const account = `select jsonb_build_object('email', email, 'username', username) from public.accounts
                  where identity_id = ${literal(w.identityA)}`;

test('private edits leave the shared profile, account, default identity and ledger free of contact data', () => {
  ok(`select public.join_public_space(${uuid(w.spaceB)})`, alice);
  const before = json(shared, bob);
  const original = json(account, { url: OWNER_URL });
  const contacts = {
    email: 'private@example.test', phone: '+1 202 555 0140',
    linkedin: 'https://www.linkedin.com/in/ada', github: 'https://github.com/ada',
  };
  const id = cmid('contacts-set');
  const result = json(write(contacts, id), alice);
  assert.equal(result.identityId, w.identityA);
  assert.deepEqual(json(read, alice), contacts);
  assert.deepEqual(json(read, bob), {});
  assert.deepEqual(json(shared, bob), before);
  assert.deepEqual(json(account, { url: OWNER_URL }), original);
  const identity = json('select public.current_identity()', alice);
  const ledger = json(`select result from public.command_ledger where client_mutation_id = ${literal(id)}`,
    { url: OWNER_URL });
  for (const value of Object.values(contacts)) {
    for (const view of [result, identity, ledger]) assert.ok(!JSON.stringify(view).includes(value));
  }
  denied('no direct reads of the private table', 'select * from internal.identity_profile_contacts',
    { ...bob, expect: '42501' });
});

test('mixed saves are atomic, allow clearing a single value and replay without reapplying it', () => {
  const id = cmid('contact-mixed');
  const request = write({ email: 'edited@example.test', phone: null }, id, 'Ada');
  const result = json(request, alice);
  assert.equal(result.displayName, 'Ada');
  assert.equal(json(read, alice).email, 'edited@example.test');
  assert.equal(json(read, alice).phone, undefined);
  assert.equal(json(read, alice).github, 'https://github.com/ada');
  json(write({ email: null }), alice);
  assert.deepEqual(json(request, alice), result);
  assert.equal(json(read, alice).email, undefined);
  denied('another identity cannot replay this mutation', request, { ...bob, expect: '23514' });

  const before = json(read, alice);
  denied('failed public edit rolls back private edits',
    write({ github: null }, cmid('contact-invalid'), 'Rejected', 'bad'), { ...alice, expect: '23514' });
  assert.deepEqual(json(read, alice), before);
});

test('contacts require a human session, even for the same identity', () => {
  for (const kind of ['', 'agent', 'agent_runtime', 'link', 'mcp']) {
    const opts = { claims: { ...w.claimsA, 'tm8.auth_kind': kind }, expect: '42501' };
    denied('human-only read', read, opts);
    denied('human-only write', write({ github: null }), opts);
  }
  for (const patch of [{ identityId: w.identityB }, { phone: 42 }, { email: '' }]) {
    denied('invalid patch', write(patch), { ...alice, expect: '22023' });
  }
});

import { describe, expect, it } from 'vitest';

import {
  CRAFT_APPROVALS, CRAFT_PAGE_ROLES, CRAFT_STEPS, CraftStateSchema, RecordCraftApprovalInputSchema, approvalState, craftApprovals,
  type CraftApprovalRecord, type CraftPageRole, type CraftProductState, type CraftRolePage,
} from '../src/index.js';

const page = (role: CraftPageRole, version: number | null, entityId = `${role}-page`): CraftRolePage => ({ role, entityId, version });
const at = (role: CraftPageRole, version: number, entityId = `${role}-page`) => ({ role, entityId, version });
const answer = (approval: 1 | 2 | 3, decision: 'approved' | 'changes_asked', pages: ReturnType<typeof at>[]): CraftApprovalRecord => ({
  id: `answer-${approval}`, approval, decision, pages, note: decision === 'approved' ? null : 'Bigger numbers',
  by: { id: 'member', displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z',
});
const keys = (product: CraftProductState) => craftApprovals(product).map((a) => a.state.key);

describe('a product craft: steps, roles, approvals', () => {
  it('has ten steps in order, and every role belongs to one of them', () => {
    expect(CRAFT_STEPS.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const steps = CRAFT_STEPS.map((s) => s.id);
    // The pages come in the order of their steps.
    const places = CRAFT_PAGE_ROLES.map((r) => steps.indexOf(r.step));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('asks three times, and no page is covered twice', () => {
    expect(CRAFT_APPROVALS.map((a) => a.n)).toEqual([1, 2, 3]);
    const covered = CRAFT_APPROVALS.flatMap((a) => a.covers);
    expect(new Set(covered).size).toBe(covered.length);
    // The runbook is written after the build, so no approval waits for it.
    expect(CRAFT_PAGE_ROLES.map((r) => r.role).filter((role) => !covered.includes(role))).toEqual(['runbook']);
  });
});

describe('approvalState: the first line that fits decides', () => {
  const now = [page('brief', 3), page('prototype', 5)];
  const approved = [at('brief', 3), at('prototype', 5)];

  it('approved, while every page is still at the version that was approved', () => {
    expect(approvalState({ approved, now, waitsFor: null })).toMatchObject({ key: 'approved', word: 'Approved', needsYou: false });
  });

  it('changed since approval, with the page and both versions', () => {
    const state = approvalState({ approved, now: [page('brief', 3), page('prototype', 6)], waitsFor: null });
    expect(state).toMatchObject({ key: 'changed', word: 'Changed since approval', needsYou: true });
    expect(state.why).toBe('Prototype went from version 5 to version 6 after it was approved.');
  });

  it('notices a page taken out, emptied, or swapped for another one at the same version', () => {
    const why = (pages: CraftRolePage[]) => approvalState({ approved, now: pages, waitsFor: null }).why;
    expect(why([page('brief', 3)])).toBe('Prototype was taken out after it was approved.');
    expect(why([page('brief', 3), page('prototype', null)])).toBe('Prototype was emptied after it was approved.');
    expect(why([page('brief', 3, 'another'), page('prototype', 5)])).toBe('Brief became another page after it was approved.');
    expect(why([page('brief', 4), page('prototype', 7)]))
      .toBe('Brief went from version 3 to version 4 and Prototype went from version 5 to version 7 after they were approved.');
  });

  it('does not ask again before it can be answered', () => {
    const state = approvalState({ approved, now: [page('prototype', 5)], waitsFor: 'Not written yet: Brief.' });
    expect(state).toMatchObject({ key: 'changed', needsYou: false });
    expect(state.why).toBe('Brief was taken out after it was approved. Not written yet: Brief.');
  });

  it('changes asked, waiting, not ready', () => {
    expect(approvalState({ approved: null, now, changesAsked: true, waitsFor: null })).toMatchObject({ key: 'changes-asked', word: 'Changes asked', needsYou: false });
    expect(approvalState({ approved: null, now, waitsFor: null })).toMatchObject({ key: 'waiting', word: 'Waiting for you', needsYou: true });
    expect(approvalState({ approved: null, now: [], waitsFor: 'Approval 1 comes first.' }))
      .toMatchObject({ key: 'not-ready', word: 'Not ready', why: 'Approval 1 comes first.', needsYou: false });
  });
});

describe('craftApprovals: the three of them, worked out from the craft', () => {
  const written = CRAFT_PAGE_ROLES.map((r, i) => page(r.role, i + 1));
  const first = answer(1, 'approved', [at('brief', 1), at('prototype', 2)]);
  const second = answer(2, 'approved', [at('solution', 3), at('architecture', 4), at('infrastructure', 5)]);

  it('asks for nothing while the pages are not written, and says which', () => {
    const [one, two] = craftApprovals({ pages: [page('brief', 2), page('solution', 1)], approvals: [] });
    expect(one).toMatchObject({ state: { key: 'not-ready' }, waitsFor: 'Not written yet: Prototype.', last: null });
    expect(two!.waitsFor).toBe('Approval 1 comes first.');
    expect(keys({ pages: [page('brief', null), page('prototype', 1)], approvals: [] })).toEqual(['not-ready', 'not-ready', 'not-ready']);
  });

  it('asks one after the other', () => {
    expect(keys({ pages: written, approvals: [] })).toEqual(['waiting', 'not-ready', 'not-ready']);
    expect(keys({ pages: written, approvals: [first] })).toEqual(['approved', 'waiting', 'not-ready']);
    expect(keys({ pages: written, approvals: [first, second] })).toEqual(['approved', 'approved', 'waiting']);
  });

  it('holds the next approval back when a page of the one before it changes, and keeps a yes already given', () => {
    const moved = written.map((p) => (p.role === 'brief' ? page('brief', 9) : p));
    const open = craftApprovals({ pages: moved, approvals: [first] });
    expect(open.map((a) => a.state.key)).toEqual(['changed', 'not-ready', 'not-ready']);
    expect(open[0]!.moved).toEqual(['brief']);
    expect(open[1]!.waitsFor).toBe('Approval 1 comes first: a page it covers changed.');
    const later = craftApprovals({ pages: moved, approvals: [first, second] });
    expect(later.map((a) => a.state.key)).toEqual(['changed', 'approved', 'not-ready']);
    expect(later[2]!.waitsFor).toBe('Approval 1 comes first: a page it covers changed.');
  });

  it('waits for the change that was asked for, and asks again when a page moved', () => {
    const asked = answer(1, 'changes_asked', [at('brief', 1), at('prototype', 2)]);
    expect(keys({ pages: written, approvals: [asked] })[0]).toBe('changes-asked');
    const [back] = craftApprovals({ pages: written.map((p) => (p.role === 'prototype' ? page('prototype', 3) : p)), approvals: [asked] });
    expect(back).toMatchObject({ state: { key: 'waiting' }, moved: ['prototype'], last: { note: 'Bigger numbers' } });
  });
});

describe('the shapes', () => {
  it('a blank craft reads as before, a product adds its pages and answers', () => {
    const blank = { kind: 'craft', pageCount: 1, pageKinds: ['doc'] };
    expect(CraftStateSchema.parse(blank)).toEqual(blank);
    const product = { ...blank, product: { pages: [page('brief', null)], approvals: [answer(1, 'approved', [at('brief', 1)])] } };
    expect(CraftStateSchema.parse(product)).toEqual(product);
  });

  it('an answer names the pages it is about, and asking for changes needs a note', () => {
    const entityId = '01a29f47-634f-7379-a63d-93cf1d9d2501';
    const input = { clientMutationId: 'm', approval: 1, decision: 'approved', pages: [{ role: 'brief', entityId, version: 3 }] };
    expect(RecordCraftApprovalInputSchema.safeParse(input).success).toBe(true);
    expect(RecordCraftApprovalInputSchema.safeParse({ ...input, pages: [] }).success).toBe(false);
    expect(RecordCraftApprovalInputSchema.safeParse({ ...input, decision: 'changes_asked' }).success).toBe(false);
    expect(RecordCraftApprovalInputSchema.safeParse({ ...input, decision: 'changes_asked', note: '  ' }).success).toBe(false);
    expect(RecordCraftApprovalInputSchema.safeParse({ ...input, decision: 'changes_asked', note: 'Bigger numbers' }).success).toBe(true);
    // Nobody answers in somebody else's name.
    expect(RecordCraftApprovalInputSchema.safeParse({ ...input, actorId: entityId }).success).toBe(false);
  });
});

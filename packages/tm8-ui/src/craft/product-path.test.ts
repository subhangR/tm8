/**
 * THE PATH OF A PRODUCT CRAFT: what its ten steps and its pages say, worked out
 * from the craft's facts and the contract's approval rule and from nothing else.
 */
import { describe, expect, it } from 'vitest';
import { CRAFT_APPROVALS, CRAFT_PAGE_ROLES, type CraftApprovalNumber, type CraftApprovalRecord, type CraftPageRole, type CraftProductState } from '@tm8/contract';
import { productPath } from './product-path';

type Versions = Partial<Record<CraftPageRole, number | null>>;

/** A product with these pages. A role left out has no page; null is a page nothing is written on. */
const product = (versions: Versions, approvals: CraftApprovalRecord[] = []): CraftProductState => ({
  pages: CRAFT_PAGE_ROLES.flatMap(({ role }) => (versions[role] === undefined ? [] : [{ role, entityId: `${role}-page`, version: versions[role]! }])),
  approvals,
});
/** An answer about these versions. `moved`: the pages that say something else since, which the node knows. */
const answer = (approval: CraftApprovalNumber, versions: Versions, decision: 'approved' | 'changes_asked' = 'approved', moved: CraftPageRole[] = []): CraftApprovalRecord => ({
  id: `answer-${approval}`, approval, decision, moved, note: decision === 'approved' ? null : 'Bigger numbers',
  pages: CRAFT_APPROVALS[approval - 1]!.covers.map((role) => ({ role, entityId: `${role}-page`, version: versions[role]! })),
  by: { id: 'olive', displayName: 'Olive' }, at: '2026-12-22T10:00:00.000Z',
});
const words = (state: CraftProductState) => productPath(state).steps.map((step) => step.word);
const pageWords = (state: CraftProductState) => Object.fromEntries(productPath(state).steps.flatMap((step) => step.pages.map((page) => [page.info.role, page.word])));

const EMPTY: Versions = { brief: null, solution: null, architecture: null, infrastructure: null, plan: null, tests: null, runbook: null };
const WRITTEN: Versions = { brief: 3, prototype: 5, solution: 2, architecture: 4, infrastructure: 1, plan: 6, tests: 2, runbook: null };
const LATER = (word: string) => Array.from({ length: 6 }, () => word);

describe('the ten steps', () => {
  it('a new product has not started, and its brief comes first', () => {
    const path = productPath(product(EMPTY));
    expect(path.steps.map((step) => step.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(path.steps.map((step) => step.word)).toEqual(Array.from({ length: 10 }, () => 'Not started'));
    expect([path.current.name, path.written, path.next?.info.role, path.waiting]).toEqual(['Plan', 0, 'brief', null]);
  });

  it('says how much of a step is written, and where a person is needed', () => {
    expect(words(product({ ...EMPTY, brief: 3 }))).toEqual(['Written', 'Not started', 'Not started', 'Not started', ...LATER('Not started')]);
    const asked = productPath(product({ ...EMPTY, brief: 3, prototype: 5 }));
    expect(asked.steps[1]!.word).toBe('Waiting for you');
    expect([asked.waiting?.title, asked.next]).toEqual(['Approve the prototype', null]);
  });

  it('a step is approved when every page of it is', () => {
    const state = product({ ...WRITTEN, solution: null }, [answer(1, WRITTEN)]);
    expect(words(state).slice(0, 4)).toEqual(['Approved', '2 of 3 written', 'Written', 'Written']);
    expect(words(product(WRITTEN, [answer(1, WRITTEN), answer(2, WRITTEN)])).slice(0, 4)).toEqual(Array.from({ length: 4 }, () => 'Approved'));
  });

  it('is at the next page to write, or at the approval that comes next', () => {
    const at = (state: CraftProductState) => productPath(state).current.name;
    const [one, two, three] = [answer(1, WRITTEN), answer(2, WRITTEN), answer(3, WRITTEN)];
    expect(at(product(EMPTY))).toBe('Plan');
    expect(at(product({ ...EMPTY, brief: 3 }))).toBe('Design');
    expect(at(product({ ...EMPTY, brief: 3, prototype: 5 }))).toBe('Design');
    expect(at(product({ ...WRITTEN, infrastructure: null }, [one]))).toBe('Infrastructure');
    expect(at(product(WRITTEN, [one]))).toBe('Infrastructure');
    expect(at(product({ ...WRITTEN, tests: null }, [one, two]))).toBe('Build');
    expect(productPath(product({ ...WRITTEN, tests: null }, [one, two])).next?.info.role).toBe('tests');
    expect(at(product(WRITTEN, [one, two, three]))).toBe('Build');
    /* An approved page that changed takes the product back to its approval. */
    expect(at(product({ ...WRITTEN, brief: 4 }, [answer(1, WRITTEN, 'approved', ['brief']), two, three]))).toBe('Design');
  });

  it('knows nothing of steps 5 to 10: not started until the build may start, not recorded after', () => {
    const before = [answer(1, WRITTEN), answer(2, WRITTEN)];
    expect(words(product(WRITTEN, before)).slice(4)).toEqual(LATER('Not started'));
    expect(words(product(WRITTEN, [...before, answer(3, WRITTEN)])).slice(4)).toEqual(LATER('Not recorded'));
    expect(words(product(WRITTEN, [...before, answer(3, WRITTEN, 'changes_asked')])).slice(4)).toEqual(LATER('Not started'));
  });

  it('says a step was changed, or sent back', () => {
    const moved = productPath(product({ ...WRITTEN, prototype: 6 }, [answer(1, WRITTEN, 'approved', ['prototype']), answer(2, WRITTEN)]));
    expect(moved.steps.slice(0, 4).map((step) => step.word)).toEqual(['Approved', 'Changed since approval', 'Approved', 'Approved']);
    expect(moved.waiting?.n).toBe(1);
    expect(words(product(WRITTEN, [answer(1, WRITTEN, 'changes_asked')]))[1]).toBe('Changes asked');
  });

  it('security is part of the architecture page, and says what that page says', () => {
    const secure = (state: CraftProductState) => productPath(state).steps[2]!;
    expect(secure(product(WRITTEN)).partOf?.info.role).toBe('architecture');
    expect(secure(product(WRITTEN)).pages).toEqual([]);
    expect([secure(product(EMPTY)).word, secure(product(WRITTEN)).word]).toEqual(['Not started', 'Written']);
  });
});

describe('the pages', () => {
  it('each says what is true of it', () => {
    expect(pageWords(product(WRITTEN, [answer(1, WRITTEN)]))).toEqual({
      brief: 'Approved', prototype: 'Approved', solution: 'Written', architecture: 'Written',
      infrastructure: 'Written', plan: 'Written', tests: 'Written', runbook: 'Not started' });
    /* A page that was approved and then emptied or taken out is not one that never started. */
    expect(pageWords(product({ ...WRITTEN, brief: null }, [answer(1, WRITTEN, 'approved', ['brief'])])).brief).toBe('Changed since approval');
    const { prototype: _gone, ...rest } = WRITTEN;
    expect(pageWords(product(rest, [answer(1, WRITTEN, 'approved', ['prototype'])])).prototype).toBe('Changed since approval');
    expect(pageWords(product(rest)).prototype).toBe('Not started');
  });

  it('stays approved at a later version that says the same: a label, a layout', () => {
    const path = productPath(product({ ...WRITTEN, brief: 4 }, [answer(1, WRITTEN)]));
    expect([path.steps[0]!.word, path.steps[0]!.pages[0]!.word, path.waiting?.n]).toEqual(['Approved', 'Approved', 2]);
  });

  it('an approval stands after the last page of its step that it covers', () => {
    const stands = productPath(product(WRITTEN)).steps.flatMap((step) => step.pages.flatMap((page) => (page.approval ? [[page.info.role, page.approval.n]] : [])));
    expect(stands).toEqual([['prototype', 1], ['infrastructure', 2], ['plan', 3]]);
  });
});

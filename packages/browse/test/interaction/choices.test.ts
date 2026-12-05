import { describe, expect, it } from 'vitest';
import { harness, owner } from '../forms/helpers.js';

const empty = { kind: 'synthetic_fixture' as const, values: {} };
describe('structured missing-choice loop', () => {
  it('asks one date, seat and size at a time, accepts text/number/name, preserves and applies every answer', async () => {
    const h = harness();
    let result = await h.session.plan('op', empty);
    if (result.state !== 'needs_input') throw new Error('expected date');
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]!.prompt).toBe('What departure date works for you?');
    await h.session.answer(owner, { questionId: result.questions[0]!.questionId, optionId: null, text: '2027-02-03' }, 'op');
    result = await h.session.plan('op', empty);
    if (result.state !== 'needs_input') throw new Error('expected seat');
    expect(result.questions[0]!.prompt).toBe('Which seat do you want?');
    await h.session.answer(owner, { questionId: result.questions[0]!.questionId, optionId: null, text: '2' }, 'op');
    result = await h.session.plan('op', empty);
    if (result.state !== 'needs_input') throw new Error('expected size');
    expect(result.questions[0]!.prompt).toBe('What size do you need?');
    await h.session.answer(owner, { questionId: result.questions[0]!.questionId, optionId: null, text: 'Large' }, 'op');
    result = await h.session.plan('op', empty);
    if (result.state !== 'ready') throw new Error('expected ready');
    await h.session.apply(result.planId, result.preview.previewId);
    expect(h.current.fields.slice(1, 4).map(f => f.value)).toEqual(['2027-02-03', 'aisle', 'large']);
  });
  it('accepts only an issued option ID, never a casual yes or invented choice', async () => {
    const h = harness(); const profile = { kind: 'synthetic_fixture' as const, values: { date: '2027-01-05', size: 'small' } };
    const result = await h.session.plan('op', profile);
    if (result.state !== 'needs_input') throw new Error('expected seat');
    const question = result.questions[0]!;
    expect(question.approvalId).toBeNull(); expect(question.intentHash).toBeNull(); expect(question.kind).toBe('choice');
    for (const text of ['yes', '99', '0', 'FAKE unlisted seat']) {
      await expect(h.session.answer(owner, { questionId: question.questionId, optionId: null, text }, 'op')).rejects.toThrow();
    }
    await h.session.answer(owner, { questionId: question.questionId, optionId: question.options[0]!.optionId, text: null }, 'op');
    await expect(h.session.answer(owner, { questionId: question.questionId, optionId: question.options[0]!.optionId, text: null }, 'op')).rejects.toThrow();
  });
  it.each(['expiry', 'wrong-owner', 'wrong-session', 'changed-document', 'invalid-date'])('rejects %s answers', async failure => {
    const h = harness(); const result = await h.session.plan('op', empty);
    if (result.state !== 'needs_input') throw new Error('expected question');
    const auth = structuredClone(owner);
    if (failure === 'expiry') h.advance(300_000);
    if (failure === 'wrong-owner') auth.ownerId = 'foreign';
    if (failure === 'wrong-session') auth.scope.sessionId = 'foreign';
    if (failure === 'changed-document') h.current.target.documentVersion++;
    await expect(h.session.answer(auth, { questionId: result.questions[0]!.questionId, optionId: null,
      text: failure === 'invalid-date' ? '2027-02-30' : '2027-02-03' }, 'op')).rejects.toThrow();
    expect(h.adapter.write).not.toHaveBeenCalled();
  });
});

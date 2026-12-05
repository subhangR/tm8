import type { Scope, UserAnswer, UserQuestion } from '../contract.js';
import { equal, fail, MAX_AGE_MS, newId, text, validateValue, type DetectedField } from '../forms/model.js';

/** Injected by a trusted fixture owner adapter; this is not a production credential. */
export interface FixtureOwner { source: 'fixture'; ownerId: string; scope: Scope }
export type QuestionCopy = (field: { label: string; hasOptions: boolean }) => string;
/** C0-approved copy, 2026-12-05. Labels come from the trusted fixture spec. */
export const questionCopy: QuestionCopy = ({ label, hasOptions }) => {
  if (/date/i.test(label)) return 'What departure date works for you?';
  if (/seat/i.test(label)) return 'Which seat do you want?';
  if (/size/i.test(label)) return 'What size do you need?';
  return hasOptions ? `Which ${label} do you want?` : `What is your ${label}?`;
};
interface Pending { question: UserQuestion; field: DetectedField; observation: string }

/** Missing-detail answers never approve an action or invoke the approval gate. */
export class ChoiceLoop {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly scope: Scope, private readonly copy: QuestionCopy,
    private readonly now: () => number = Date.now, private readonly id: () => string = newId) {}

  ask(field: DetectedField, observation: string): UserQuestion {
    if (field.sensitive || field.unsupported || field.hidden || field.disabled) fail('sensitive_field');
    for (const pending of this.pending.values()) {
      if (pending.field.fieldRef === field.fieldRef && pending.observation === observation
        && this.now() < Date.parse(pending.question.expiresAt)) return structuredClone(pending.question);
    }
    const created = this.now();
    const options = field.options.map(option => ({ optionId: this.id(), label: option.label }));
    const prompt = this.copy({ label: field.label, hasOptions: options.length > 0 });
    text(prompt, 8192);
    const question: UserQuestion = {
      schemaVersion: 1, questionId: this.id(), scope: structuredClone(this.scope),
      kind: options.length ? 'choice' : 'missing_detail', prompt,
      requiredFields: [field.fieldRef], options, approvalId: null, intentHash: null,
      previewId: null, handoff: null, createdAt: new Date(created).toISOString(),
      expiresAt: new Date(created + MAX_AGE_MS).toISOString(),
    };
    this.pending.set(question.questionId, { question, field: structuredClone(field), observation });
    return structuredClone(question);
  }

  answer(owner: FixtureOwner, answer: UserAnswer, observation: string): { fieldRef: string; value: string } {
    if (owner.source !== 'fixture' || owner.ownerId !== this.scope.ownerId || !equal(owner.scope, this.scope)) fail('outside_task');
    if (Object.keys(answer).sort().join(',') !== 'optionId,questionId,text') fail('unsupported');
    text(answer.questionId, 128);
    if (answer.optionId !== null) text(answer.optionId, 128);
    if (answer.text !== null) text(answer.text);
    const pending = this.pending.get(answer.questionId);
    if (!pending || pending.observation !== observation || this.now() >= Date.parse(pending.question.expiresAt)
      || this.now() < Date.parse(pending.question.createdAt)) fail('stale_preview');
    const { question, field } = pending;
    let value: string;
    if (question.options.length) {
      if ((answer.optionId === null) === (answer.text === null)) fail('missing_detail');
      const byName = field.options.map((o, i) => ({ o, i })).filter(({ o }) => o.label === answer.text || o.value === answer.text);
      const index = answer.optionId !== null ? question.options.findIndex(o => o.optionId === answer.optionId)
        : /^[1-9][0-9]*$/.test(answer.text!) ? Number(answer.text) - 1 : byName.length === 1 ? byName[0]!.i : -1;
      const option = field.options[index];
      if (!option) fail('missing_detail');
      value = option.value;
    } else {
      if (answer.optionId !== null || answer.text === null) fail('missing_detail');
      value = answer.text;
    }
    validateValue(field, value);
    this.pending.delete(answer.questionId);
    return { fieldRef: field.fieldRef, value };
  }
  clear(): void { this.pending.clear(); }
}

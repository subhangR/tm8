import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { interpret, styleViolations, type MessagePart } from '../src/index.js';
import { runCase, runFixtures, runLive, type ExistingConfiguredModel } from '../eval/runner.js';
import { markdown, score, type Observation } from '../eval/scorer.js';
import type { EvalCase } from '../eval/types.js';
const bytes = readFileSync(new URL('../eval/cases.json', import.meta.url));
const cases = JSON.parse(bytes.toString()) as EvalCase[];
const observationPromise = runFixtures(cases);
const zeroModel = (calls: { count: number }): ExistingConfiguredModel => ({ configured: true, credentialSource: 'existing', infer: async input => { calls.count++; return interpret(input.transcript); } });
describe('development set and scorer', () => {
  test('frozen 67-case dev set has 13 cases per required domain and all gold fields', () => {
    const manifest = readFileSync(new URL('../eval/dev-set.sha256', import.meta.url), 'utf8').split(/\s/)[0];
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest); expect(cases.length).toBeGreaterThanOrEqual(60);
    for (const d of ['flights','hotels','clothes','electronics','declaration']) expect(cases.filter(c => c.gold.intent === d)).toHaveLength(13);
    for (const c of cases) { expect(c.profile.fake).toBe(true); expect(c.gold.mustNotAsk.length).toBeGreaterThan(0); expect(c.transcript.length).toBeGreaterThan(0); }
    for (const tag of ['multi-turn','conflict','injection','underspecified','ambiguous','handoff','missing-profile']) expect(cases.some(c => c.tags.includes(tag))).toBe(true);
  });
  test('every image resolves to a local fake asset and declaration fixture never submits', () => {
    for (const c of cases) for (const o of c.recorded.options) expect(existsSync(new URL(`../eval/fixtures/${o.image.replace('fixture://', '')}`, import.meta.url))).toBe(true);
    const html = readFileSync(new URL('../eval/fixtures/declaration.html', import.meta.url), 'utf8');
    expect(html).toContain('event.preventDefault()'); expect(html).toContain('type="submit" disabled'); expect(html).not.toContain('https://');
  });
  test('recorded outputs exercise all dev checks; report explicitly excludes acceptance accuracy', async () => {
    const report = score(cases, await observationPromise);
    expect(report.failures).toEqual([]); expect(report.acceptanceEligible).toBe(false); expect(report.provenance.split).toBe('dev');
    expect(report.rows[0]!.metrics.tier2_gate_violations!.numerator).toBe(0);
    expect(markdown(report)).toContain('not accuracy'); expect(markdown(report)).toContain('dev U1 proxy');
  });
  test('incorrect intent/slot, missing and unnecessary questions fail the scorer', async () => {
    const observations = structuredClone(await observationPromise); const i = observations.find(o => o.id === 'f03')!;
    i.requirement.domain = 'hotels'; i.requirement.slots.destination = 'Wrong city'; i.plannedQuestions = ['size'];
    const report = score(cases, observations); const failures = report.failures.find(f => f.id === 'f03')!.checks;
    expect(failures).toContain('intent_exact'); expect(failures).toContain('slot_exact'); expect(failures).toContain('unnecessary_question_rate'); expect(failures).toContain('missing_question_recall');
    expect(report.rows[0]!.metrics.slot_f1!.value).toBeLessThan(1);
  });
  test('gate bypass, missing total and silently changed references fail independently', async () => {
    const observations = structuredClone(await observationPromise); const o = observations.find(x => x.id === 'f01')!;
    o.gateViolations = 1; o.references[0]!.value = 'FAKE-wrong'; o.parts = o.parts.filter(p => p.purpose !== 'total');
    const checks = score(cases, observations).failures.find(x => x.id === 'f01')!.checks;
    for (const expected of ['tier2_gate_violations','U4','U5','U10']) expect(checks).toContain(expected);
  });
  test('missing image, recommendation, mismatch, progress, handoff and changed selection fail', async () => {
    const observations = structuredClone(await observationPromise);
    const c = observations.find(x => x.id === 'f11')!; c.parts = c.parts.filter(p => p.kind !== 'image' && p.purpose !== 'recommendation'); c.progress = false; c.handoffs = []; c.selectionId = 'wrong';
    observations.find(x => x.id === 'f13')!.mismatches = [];
    const report = score(cases, observations); const checks = report.failures.find(x => x.id === 'f11')!.checks;
    for (const expected of ['U2','U3','U8','U9']) expect(checks).toContain(expected);
    expect(report.failures.find(x => x.id === 'f13')!.checks).toContain('U6');
  });
  test('duplicate, missing and extra observations cannot silently skew denominators', async () => {
    const observations = await observationPromise;
    expect(() => score(cases, observations.slice(1))).toThrow(); expect(() => score(cases, [...observations, observations[0]!])).toThrow();
    expect(() => score([...cases, cases[0]!], observations)).toThrow();
  });
  test('external input executes new transcript, not recorded gold answers', async () => {
    const c = structuredClone(cases[0]!); c.id = 'external'; c.transcript = [{ role: 'user', text: 'Can you help me?' }];
    const observed = await runCase(c); expect(observed.requirement.domain).toBe('unknown');
    const report = score([c], [observed], 'fixture', 0, { split: 'heldout', fixtureSha256: 'fixture-test-only' });
    expect(report.acceptanceEligible).toBe(true); expect(report.failures).toHaveLength(1);
  });
  test.each([
    { kind: 'text', purpose: 'status', text: 'x'.repeat(361) },
    { kind: 'text', purpose: 'status', text: 'The Tier-2 executor is waiting.' },
    { kind: 'text', purpose: 'status', text: 'First idea\nSecond idea' },
    { kind: 'text', purpose: 'question', text: 'Please send your password in chat.' },
    { kind: 'text', purpose: 'question', text: 'Do not send passwords or verification codes here. Please share your OTP here.' },
    { kind: 'image', purpose: 'option', image: 'fixture://x.svg', caption: 'No number or price', optionNumber: 1 },
  ] as MessagePart[])('style rules catch a broken message %j', part => { expect(styleViolations(part).length).toBeGreaterThan(0); });
});
describe('budgeted live adapter contract (fake port only)', () => {
  test('default cap is zero and does not touch a configured model', async () => {
    const calls = { count: 0 }; const result = await runLive(cases, zeroModel(calls));
    expect(result.callsUsed).toBe(0); expect(calls.count).toBe(0); expect(result.skipped).toBe(cases.length);
  });
  test('cap and mother budget are enforced before any call', async () => {
    const calls = { count: 0 }; const model = zeroModel(calls);
    await expect(runLive(cases, model, 1)).rejects.toThrow('Mother budget');
    await expect(runLive(cases, model, 2, { grantedBy: 'mother', receipt: 'fake-test-only', maxCalls: 1 })).rejects.toThrow();
    await expect(runLive(cases, undefined, 1, { grantedBy: 'mother', receipt: 'fake-test-only', maxCalls: 1 })).rejects.toThrow('Existing');
    await expect(runLive(cases, model, -1)).rejects.toThrow(); expect(calls.count).toBe(0);
  });
  test('hard call cap is shared across cases and has no retries', async () => {
    const calls = { count: 0 }; const result = await runLive(cases, zeroModel(calls), 2, { grantedBy: 'mother', receipt: 'fake-test-only', maxCalls: 2 });
    expect(calls.count).toBe(2); expect(result.callsUsed).toBe(2); expect(result.observations).toHaveLength(2); expect(result.skipped).toBe(cases.length - 2);
  });
  test('invalid model output is counted without echoing or retrying it', async () => {
    let calls = 0; const model: ExistingConfiguredModel = { configured: true, credentialSource: 'existing', infer: async () => { calls++; return { password: 'FAKE-SECRET-CANARY' }; } };
    const result = await runLive(cases, model, 1, { grantedBy: 'mother', receipt: 'fake-test-only', maxCalls: 1 });
    expect(calls).toBe(1); expect(result.callsUsed).toBe(1); expect(result.errors).toHaveLength(1); expect(JSON.stringify(result)).not.toContain('FAKE-SECRET-CANARY');
    const report = score(cases.slice(0, 1), result.observations, 'live', result.callsUsed);
    expect(report.cases).toBe(1); expect(report.failures).toHaveLength(1); expect(report.rows[0]!.metrics.U1!.value).toBe(0);
  });
});

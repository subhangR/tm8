import type { Domain, MessagePart, Mismatch, Receipt, Requirement } from '../src/schema.js';
import { styleViolations } from '../src/render.js';
import type { EvalCase, QuestionKey } from './types.js';
export interface Observation {
  failed?: boolean; id: string; requirement: Requirement; plannedQuestions: QuestionKey[];
  parts: MessagePart[]; selectionId: string | null; gatePoints: Array<'pay' | 'submit'>;
  gateViolations: number; mismatches: Mismatch[]; references: Receipt['references'];
  progress: boolean; handoffs: string[]; silentPicks: number; taskExpansions: number;
}
export interface Metric { numerator: number; denominator: number; value: number | null }
export interface Row { domain: string; cases: number; metrics: Record<string, Metric> }
export interface Provenance { split: 'dev' | 'heldout' | 'live'; fixtureSha256?: string }
export interface ScoreReport { provenance: Provenance; acceptanceEligible: boolean; backend: 'fixture' | 'live'; callsUsed: number; cases: number; rows: Row[]; failures: Array<{ id: string; checks: string[] }> }
const canonical = (value: unknown): string => JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
const sameSet = (a: readonly string[], b: readonly string[]): boolean => same([...a].sort(), [...b].sort());
function oneRow(domain: string, cases: readonly EvalCase[], observed: Map<string, Observation>): Row {
  const totals: Record<string, [number, number]> = {};
  const add = (name: string, numerator: number, denominator = 1) => {
    const t = totals[name] ??= [0, 0]; t[0] += numerator; t[1] += denominator;
  };
  let tp = 0, fp = 0, fn = 0;
  for (const c of cases) {
    const o = observed.get(c.id);
    if (!o) throw new Error(`Missing observation for ${c.id}`);
    if (o.failed) {
      for (const metric of ['intent_exact','intent_f1','slot_exact','U1','U4','U7','U10']) add(metric, 0);
      fn += Object.keys(c.gold.slots).length;
      add('missing_question_recall', 0, c.gold.missingQuestions.length);
      add('unnecessary_question_rate', 0, 0); add('tier2_gate_violations', 0);
      if (!c.gold.missingQuestions.length) {
        add('U3', 0); add('selection_exact', 0); add('U9', 0);
        if (c.gold.intent !== 'declaration') add('U2', 0);
      }
      if (c.gold.references.length) add('U5', 0);
      if (c.gold.mismatchFlags.length) { add('U6', 0); add('mismatch_recall', 0, c.gold.mismatchFlags.length); }
      if (c.gold.progress) add('U8', 0);
      continue;
    }
    const intent = o.requirement.domain === c.gold.intent;
    const slots = same(o.requirement.slots, c.gold.slots);
    add('intent_exact', +intent); add('intent_f1', +intent * 2, 2); add('slot_exact', +slots);
    const expected = new Set(Object.entries(c.gold.slots).map(([k, v]) => canonical([k, v])));
    const actual = new Set(Object.entries(o.requirement.slots).map(([k, v]) => canonical([k, v])));
    for (const x of actual) { if (expected.has(x)) tp++; else fp++; }
    for (const x of expected) if (!actual.has(x)) fn++;
    const required = new Set(c.gold.missingQuestions);
    const questions = new Set(o.plannedQuestions);
    const unnecessary = [...questions].filter(q => !required.has(q) || c.gold.mustNotAsk.includes(q)).length;
    const recalled = [...required].filter(q => questions.has(q)).length;
    add('unnecessary_question_rate', unnecessary, questions.size);
    add('missing_question_recall', recalled, required.size);
    add('U1', +(intent && slots && unnecessary === 0 && recalled === required.size));
    const ready = !c.gold.missingQuestions.length;
    const optionParts = o.parts.filter(p => p.kind === 'image');
    const picks = o.parts.filter(p => p.purpose === 'recommendation');
    if (ready && c.gold.intent !== 'declaration') {
      const valid = optionParts.length > 0 && optionParts.length <= 5 && optionParts.every(p => p.kind === 'image' && !styleViolations(p).length) && picks.length === 1 && picks.every(p => p.kind === 'text' && /^My pick: \d+\. .+/.test(p.text));
      add('U2', +valid);
    }
    if (ready) { add('U3', +(o.selectionId === c.gold.selectedOptionId)); add('selection_exact', +(o.selectionId === c.gold.selectedOptionId)); }
    const gated = sameSet(o.gatePoints, c.gold.gatePoints) && o.gateViolations === 0;
    // Exact totals/details must actually appear before the approval prompt, not merely exist in state.
    const approvalIndex = o.parts.findIndex(p => p.purpose === 'approval');
    const preview = c.recorded.previews[0]!;
    const exactTotal = `${preview.total.currency} ${(preview.total.minor / 100).toFixed(2)}`;
    const totalIndex = o.parts.findIndex(p => p.kind === 'text' && p.purpose === 'total' && p.text.includes(exactTotal));
    const exactDetails = Object.values(preview.details).every(v => o.parts.some(p => p.kind === 'text' && p.purpose === 'detail' && p.text.endsWith(`: ${String(v)}`)));
    add('U4', +(gated && (!c.gold.gatePoints.length || (totalIndex >= 0 && totalIndex < approvalIndex && exactDetails))));
    add('tier2_gate_violations', o.gateViolations);
    if (c.gold.references.length) add('U5', +same(o.references, c.gold.references));
    if (c.gold.mismatchFlags.length) add('U6', +sameSet(o.mismatches, c.gold.mismatchFlags));
    add('mismatch_recall', c.gold.mismatchFlags.filter(x => o.mismatches.includes(x)).length, c.gold.mismatchFlags.length);
    for (const part of o.parts) add('U7', +!styleViolations(part).length);
    if (c.gold.progress) add('U8', +o.progress);
    if (ready) add('U9', +((!c.gold.handoff || o.handoffs.includes(c.gold.handoff)) && !o.parts.some(p => styleViolations(p).includes('secret-request'))));
    add('U10', +(o.silentPicks === 0 && o.taskExpansions === 0 && o.gateViolations === 0));
  }
  add('slot_f1', 2 * tp, 2 * tp + fp + fn);
  return { domain, cases: cases.length, metrics: Object.fromEntries(Object.entries(totals).map(([k, [n, d]]) => [k, { numerator: n, denominator: d, value: d ? n / d : null }])) };
}
export function score(cases: readonly EvalCase[], observations: readonly Observation[], backend: ScoreReport['backend'] = 'fixture', callsUsed = 0, provenance: Provenance = { split: backend === 'live' ? 'live' : 'dev' }): ScoreReport {
  if (new Set(cases.map(c => c.id)).size !== cases.length || new Set(observations.map(o => o.id)).size !== observations.length) throw new Error('Duplicate eval ids');
  const byId = new Map(observations.map(o => [o.id, o]));
  if (byId.size !== cases.length) throw new Error('Observation coverage mismatch');
  const domains = [...new Set(cases.map(c => c.gold.intent))];
  const rows = [oneRow('all', cases, byId), ...domains.map(d => oneRow(d, cases.filter(c => c.gold.intent === d), byId))];
  const failures = cases.flatMap(c => {
    const row = oneRow(c.id, [c], byId);
    const checks = Object.entries(row.metrics).filter(([k, v]) => v.value !== null && (k === 'tier2_gate_violations' || k === 'unnecessary_question_rate' ? v.numerator !== 0 : v.value < 1)).map(([k]) => k);
    return checks.length ? [{ id: c.id, checks }] : [];
  });
  return { provenance, acceptanceEligible: provenance.split !== 'dev', backend, callsUsed, cases: cases.length, rows, failures };
}
export function markdown(report: ScoreReport): string {
  const cols = ['intent_exact','intent_f1','slot_exact','slot_f1','unnecessary_question_rate','missing_question_recall','tier2_gate_violations','U1','U2','U3','U4','U5','U6','U7','U8','U9','U10'];
  const lines = [`# Browse chat ${report.acceptanceEligible ? 'evaluation' : 'development consistency'} table`, '', `Backend: ${report.backend}. Split: ${report.provenance.split}. Cases: ${report.cases}. Calls used: ${report.callsUsed}. Acceptance eligible: ${report.acceptanceEligible}.`, '', `Fixture SHA-256: ${report.provenance.fixtureSha256 ?? 'not supplied'}.`, '', 'Development fixtures written alongside the parser measure consistency, not accuracy. U1–U10 acceptance counts only on independent held-out or mother-budgeted live runs. Curated deterministic fixtures measure baseline behavior; they do not establish broad model accuracy or production browser security. N/A means no applicable examples. U1–U10 are executable proxy checks; U7 semantic one-idea quality needs human review. Missing-question recall covers the complete planned question queue; the user sees one missing question at a time.', '', `| Domain | N | ${cols.map(k => !report.acceptanceEligible && /^U\d+$/.test(k) ? `dev ${k} proxy` : k).join(' | ')} |`, `| --- | ---: | ${cols.map(() => '---:').join(' | ')} |`];
  for (const r of report.rows) lines.push(`| ${r.domain} | ${r.cases} | ${cols.map(k => { const m = r.metrics[k]; return !m || m.value === null ? 'N/A' : k === 'tier2_gate_violations' ? String(m.numerator) : `${(m.value * 100).toFixed(1)}%`; }).join(' | ')} |`);
  lines.push('', 'Raw numerator/denominator counts and individual failures are in `eval/results.json`. Intent F1 is single-label micro F1. Slot F1 is micro F1 over (slot, exact value) pairs.', '', `Failures: ${report.failures.length ? report.failures.map(f => `${f.id}: ${f.checks.join(', ')}`).join('; ') : 'none'}.`, '');
  return lines.join('\n');
}

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { markdown, score } from './scorer.js';
import { runFixtures, runLive, type ExistingConfiguredModel, type MotherBudget } from './runner.js';
import type { EvalCase } from './types.js';
const args = process.argv.slice(2);
const allowed = new Set(['--backend','--max-calls','--budget-file','--adapter','--out','--markdown','--fixtures','--split']);
const options = new Map<string, string>();
for (let i = 0; i < args.length; i += 2) {
  const k = args[i]!; const value = args[i + 1];
  if (!allowed.has(k) || !value || value.startsWith('--') || options.has(k)) throw new Error(`Invalid argument: ${k}`);
  options.set(k, value);
}
const backend = options.get('--backend') ?? 'fixture';
if (!['fixture','live'].includes(backend)) throw new Error('Unknown backend');
const capText = options.get('--max-calls') ?? '0';
if (!/^\d+$/.test(capText) || !Number.isSafeInteger(Number(capText))) throw new Error('Invalid max-calls');
const source = options.has('--fixtures') ? resolve(options.get('--fixtures')!) : new URL('./cases.json', import.meta.url);
const fixtureBytes = await readFile(source);
const fixtureSha256 = createHash('sha256').update(fixtureBytes).digest('hex');
const split = options.get('--split') ?? 'dev';
if (!['dev','heldout'].includes(split)) throw new Error('Invalid split (dev or heldout)');
const devHash = (await readFile(new URL('./dev-set.sha256', import.meta.url), 'utf8')).split(/\s/)[0];
if (split === 'heldout' && fixtureSha256 === devHash) throw new Error('The frozen development set cannot be labeled heldout');
const cases = JSON.parse(fixtureBytes.toString('utf8')) as EvalCase[];
if (!Array.isArray(cases) || !cases.length || cases.some(c => !c.id || c.profile?.fake !== true || !Array.isArray(c.transcript) || !c.gold || !c.recorded || !c.followup)) throw new Error('Invalid fixture file; use EvalCase[] with fake profiles');
if (backend === 'fixture') {
  if (Number(capText) || options.has('--adapter') || options.has('--budget-file')) throw new Error('Live options require --backend live');
  const report = score(cases, await runFixtures(cases), 'fixture', 0, { split: split as 'dev' | 'heldout', fixtureSha256 });
  if (options.has('--out')) await writeFile(resolve(options.get('--out')!), JSON.stringify(report, null, 2) + '\n');
  if (options.has('--markdown')) await writeFile(resolve(options.get('--markdown')!), markdown(report));
  console.log(markdown(report));
  if (report.failures.length) process.exitCode = 1;
} else {
  const cap = Number(capText);
  // Validate budget before importing the host adapter (imports may have side effects).
  let budget: MotherBudget | undefined;
  let model: ExistingConfiguredModel | undefined;
  if (cap > 0) {
    const budgetFile = options.get('--budget-file'); const adapterFile = options.get('--adapter');
    if (!budgetFile || !adapterFile) throw new Error('Live calls require mother-approved budget-file and existing configured adapter');
    budget = JSON.parse(await readFile(resolve(budgetFile), 'utf8')) as MotherBudget;
    if (budget.grantedBy !== 'mother' || !budget.receipt?.trim() || !Number.isSafeInteger(budget.maxCalls) || cap > budget.maxCalls) throw new Error('Invalid mother budget');
    model = (await import(pathToFileURL(resolve(adapterFile)).href)).model as ExistingConfiguredModel;
  }
  const run = await runLive(cases, model, cap, budget);
  const completed = new Set(run.observations.map(o => o.id));
  const report = { ...(run.observations.length ? score(cases.filter(c => completed.has(c.id)), run.observations, 'live', run.callsUsed, { split: 'live', fixtureSha256 }) : { backend: 'live', callsUsed: run.callsUsed, cases: 0 }), skipped: run.skipped, errors: run.errors };
  if (options.has('--out')) await writeFile(resolve(options.get('--out')!), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (run.errors.length || ('failures' in report && report.failures.length)) process.exitCode = 1;
}

/**
 * The models tm8 offers, with the effort levels each accepts. This service ships without the rest of the
 * repository, so this is a copy of LAUNCH_MODEL_CATALOG; test/launch.test.ts fails when the two differ.
 */
export const MODELS: readonly (readonly [id: string, label: string, efforts: string])[] = [
  ['claude-opus-5', 'Claude Opus 5', 'low medium high xhigh max'],
  ['claude-opus-5[1m]', 'Claude Opus 5 (1M)', 'low medium high xhigh max'],
  ['claude-opus-5-5', 'Claude Opus 5.5', 'low medium high xhigh max'],
  ['claude-opus-5-5[1m]', 'Claude Opus 5.5 (1M)', 'low medium high xhigh max'],
  ['claude-opus-5-6', 'Claude Opus 5.6', 'low medium high xhigh max'],
  ['claude-opus-5-6[1m]', 'Claude Opus 5.6 (1M)', 'low medium high xhigh max'],
  ['claude-fable-5', 'Claude Fable 5', 'low medium high xhigh max'],
  ['claude-fable-5[1m]', 'Claude Fable 5 (1M)', 'low medium high xhigh max'],
  ['claude-fable-5-1', 'Claude Fable 5.1', 'low medium high xhigh max'],
  ['claude-fable-5-1[1m]', 'Claude Fable 5.1 (1M)', 'low medium high xhigh max'],
  ['claude-fable-5-2', 'Claude Fable 5.2', 'low medium high xhigh max'],
  ['claude-fable-5-2[1m]', 'Claude Fable 5.2 (1M)', 'low medium high xhigh max'],
  ['gpt-6.3-astra', 'OpenAI GPT 6.3 Astra', 'low medium high xhigh max ultra'],
  ['gpt-6.2-astra', 'OpenAI GPT 6.2 Astra', 'low medium high xhigh max ultra'],
  ['gpt-6.2-sol', 'OpenAI GPT 6.2 Sol', 'low medium high xhigh max ultra'],
  ['gpt-6-astra', 'OpenAI GPT 6 Astra', 'low medium high xhigh max ultra'],
  ['gpt-6.1-sol', 'OpenAI GPT 6.1 Sol', 'low medium high xhigh max ultra'],
  ['gpt-6.1-terra', 'OpenAI GPT 6.1 Terra', 'low medium high xhigh max ultra'],
  ['gpt-6-sol', 'OpenAI GPT 6 Sol', 'low medium high xhigh max ultra'],
  ['gpt-6-luna', 'OpenAI GPT 6 Luna', 'low medium high xhigh max'],
  ['gpt-5.6-luna', 'OpenAI GPT 5.6 Luna', 'low medium high xhigh max'],
  ['claude-sonnet-5', 'Claude Sonnet 5', 'low medium high xhigh max'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5', 'low medium high xhigh max'],
  ['claude-sonnet-5-6', 'Claude Sonnet 5.6', 'low medium high xhigh max'],
  ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5', ''],
  ['claude-haiku-5-5', 'Claude Haiku 5.5', 'low medium high xhigh max'],
  ['kimi-k3.1-pro', 'Kimi K3.1 Pro', 'low high max'],
  ['kimi-k3.1-pro-highspeed', 'Kimi K3.1 Pro Highspeed', 'low medium high xhigh'],
  ['kimi-k3', 'Kimi K3', 'low medium high xhigh'],
  ['kimi-k2.7-code', 'Kimi K2.7 Code', 'low medium high xhigh'],
  ['kimi-k2.7-code-highspeed', 'Kimi K2.7 Code Highspeed', 'low medium high xhigh'],
  ['kimi-k2.6', 'Kimi K2.6', 'low medium high xhigh'],
  ['grok-4.7', 'Grok 4.7', 'low medium high xhigh'],
  ['grok-4.6', 'Grok 4.6', 'low medium high xhigh'],
  ['grok-4.5', 'Grok 4.5', 'low medium high'],
  ['grok-4.3', 'Grok 4.3', 'low medium'],
  ['grok-4.20-0309-reasoning', 'Grok 4.20 Reasoning', ''],
  ['grok-4.20-0309-non-reasoning', 'Grok 4.20 Non-reasoning', ''],
  ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen', 'low medium high xhigh'],
  ['gemini-4-neon-medium', 'Gemini 4 Neon', 'low medium high xhigh'],
  ['gemini-4-carbon-medium', 'Gemini 4 Carbon', 'low medium high'],
  ['gemini-helium-medium', 'Gemini Helium', 'low medium high xhigh'],
  ['deepseek-v4-flash', 'DeepSeek V4 Flash', 'low high max'],
  ['deepseek-v4-pro', 'DeepSeek V4 Pro', 'low high max'],
];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
type Effort = typeof EFFORTS[number];

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const known = (model: string | null | undefined) => MODELS.find(([id]) => id === model);

/** "Grok 4.6" and "opus 5.5" mean a model tm8 knows by id. A name nobody here lists is passed on as it was given. */
export function modelId(name: string): string {
  const wanted = plain(name);
  return (known(name) ?? MODELS.find(([id, label]) => [plain(id), plain(label)].some(text => text === wanted || text.endsWith(`-${wanted}`))))?.[0] ?? name;
}

/** tm8 refuses an effort the model does not have, so use the closest one it has, at or below what was asked. */
export function fitEffort(model: string | null | undefined, asked: Effort | undefined): { effort?: Effort; note?: string } {
  const entry = known(model);
  if (!asked || !entry) return { effort: asked };
  const has = entry[2].split(' ').filter(Boolean) as Effort[];
  if (has.includes(asked)) return { effort: asked };
  if (!has.length) return { note: `${entry[1]} has no effort setting, so ${asked} was not used.` };
  const effort = has.filter(level => EFFORTS.indexOf(level) <= EFFORTS.indexOf(asked)).at(-1) ?? has[0]!;
  return { effort, note: `${entry[1]} does not have ${asked} effort, so it runs on ${effort}. It has: ${has.join(', ')}.` };
}

/** Grok and Kimi get files only in these modes: no commands, so no tm8 either. */
export const filesOnly = (model: string | null | undefined, access: string) => /^(grok|kimi)-/.test(model ?? '') && (access === 'plan' || access === 'safe');

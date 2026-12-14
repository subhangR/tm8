import type { ChatModelOption } from '../types';
import type { ModelChoice } from './composer-model';

const PROVIDERS = new Map([
  ['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['moonshot', 'Moonshot AI'],
  ['deepseek', 'DeepSeek'], ['grok', 'xAI'], ['antigravity', 'Google Antigravity'], ['groq', 'Groq'], ['custom', 'Custom'],
]);

/** Group on the stable IDs. A local rename must not change the family or routing. */
function familyOf(id: string): string {
  const claude = /^claude-(opus|fable|sonnet|haiku)-/.exec(id);
  const gpt = /^gpt-[\d.]+-(astra|sol|terra|luna)$/.exec(id);
  const name = claude?.[1] ?? gpt?.[1];
  if (name) return name[0]!.toUpperCase() + name.slice(1);
  if (id.startsWith('grok-')) return 'Grok';
  if (id.startsWith('kimi-')) return 'Kimi';
  if (id.startsWith('gemini-')) return 'Gemini';
  return '';
}

function modelName({ id, label }: ModelChoice): string {
  // The original 5.6 Sol catalog label omits its variant.
  if (id === 'gpt-5.6-sol' && /^(OpenAI )?GPT 5\.6$/i.test(label)) return `${label} Sol`;
  if (id.endsWith('[1m]') && !/\b1m\b/i.test(label)) return `${label} (1M)`;
  return label.trim() || id;
}

/** Custom catalog names can collide. Keep their IDs visible even while filtering. */
export function namedModelChoices(choices: readonly ModelChoice[]): ModelChoice[] {
  const names = choices.map(modelName);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return choices.map((choice, index) => {
    const name = names[index]!;
    return { ...choice, label: duplicates.has(name) ? `${name} (${choice.id})` : name };
  });
}

export interface ModelGroup {
  provider: string;
  family: string;
  choices: ModelChoice[];
}

/** Preserve catalog order within each family, including separate, keyboard-selectable context variants. */
export function modelGroups(choices: readonly ModelChoice[], models: readonly ChatModelOption[], query: string): ModelGroup[] {
  const byId = new Map(models.map(model => [model.model, model]));
  const providers = new Map<string, Map<string, ModelGroup>>();
  const terms = query.trim().toLowerCase().split(/\s+/);
  for (const choice of choices) {
    const model = byId.get(choice.id);
    const key = model?.provider.trim() || (model ? 'Other' : 'Saved model');
    const provider = PROVIDERS.get(key.toLowerCase()) ?? key;
    const family = familyOf(choice.id);
    const search = [provider, key, family, choice.label, choice.id, model?.agentTool].join(' ').toLowerCase();
    if (!terms.every(term => search.includes(term))) continue;
    const families = providers.get(provider) ?? new Map<string, ModelGroup>();
    providers.set(provider, families);
    const group = families.get(family) ?? { provider, family, choices: [] };
    group.choices.push(choice);
    families.set(family, group);
  }
  return [...providers.values()].flatMap(families => [...families.values()]);
}

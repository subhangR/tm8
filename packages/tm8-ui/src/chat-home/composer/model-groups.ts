import { chatCredentialProviderForModel } from '@tm8/contract';
import { CREDENTIAL_PROVIDER_LABEL } from '../../domain/launch';
import { modelNames } from '../../domain/model-catalog';
import type { ChatModelOption } from '../types';
import { CHAT_WORDS } from '../words';
import type { Door } from './ComposerPopover';
import type { ModelChoice } from './composer-model';

/** Who makes a model, in the words the app's login pages use; null when nobody said. A maker tm8 has no word for goes by its own. */
export function knownMaker(model: Pick<ChatModelOption, 'model' | 'provider'>): string | null {
  const known = chatCredentialProviderForModel(model.model);
  if (known) return CREDENTIAL_PROVIDER_LABEL[known];
  const given = model.provider.trim();
  return given === '' || given.toLowerCase() === 'custom' ? null : given[0]!.toUpperCase() + given.slice(1);
}

/** The heading a model stands under in the list. */
export const makerName = (model: Pick<ChatModelOption, 'model' | 'provider'>): string => knownMaker(model) ?? CHAT_WORDS.addedByYou;

/** Every choice under a name of its own. Two equal names are told apart by maker, tool or number, never by the identifier. */
export function namedModelChoices(choices: readonly ModelChoice[], models: readonly ChatModelOption[]): ModelChoice[] {
  const byId = new Map(models.map((model) => [model.model, model]));
  const names = modelNames(choices.map((choice) => {
    const model = byId.get(choice.id);
    return { model: choice.id, label: choice.label, ...(model ? { maker: makerName(model), tool: toolName(model.agentTool) } : {}) };
  }));
  return choices.map((choice) => ({ ...choice, label: names.get(choice.id) ?? choice.label }));
}

/** `claude-code` → Claude Code. */
function toolName(tool: string): string {
  return tool.split(/[-_\s]+/).filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ');
}

export interface ModelGroup {
  maker: string;
  choices: ModelChoice[];
  /** Why none of this maker's models can run, when that is so for all of them. */
  why?: string;
  door?: Door;
}

/**
 * All of them by maker, in the order of tm8's list, the makers that can run
 * first. A search looks at the name, the maker, the tool and the identifier:
 * who knows an identifier finds the model by it, and still reads a name.
 */
export function modelGroups(choices: readonly ModelChoice[], models: readonly ChatModelOption[], query: string): ModelGroup[] {
  const byId = new Map(models.map((model) => [model.model, model]));
  const terms = query.trim().toLowerCase().split(/\s+/);
  const whole = new Map<string, ModelChoice[]>();
  const found = new Map<string, ModelChoice[]>();
  for (const choice of choices) {
    const model = byId.get(choice.id);
    const maker = model ? makerName(model) : CHAT_WORDS.notOffered;
    whole.set(maker, [...(whole.get(maker) ?? []), choice]);
    const text = [maker, choice.label, choice.id, model?.agentTool].join(' ').toLowerCase();
    if (terms.every((term) => text.includes(term))) found.set(maker, [...(found.get(maker) ?? []), choice]);
  }
  const groups = [...found].map(([maker, rows]): ModelGroup => {
    const all = whole.get(maker)!;
    const why = all[0]!.disabledReason;
    return why && all.every((choice) => choice.disabledReason === why)
      ? { maker, choices: rows, why, ...(all[0]!.door ? { door: all[0]!.door } : {}) }
      : { maker, choices: rows };
  });
  return [...groups.filter((group) => !group.why), ...groups.filter((group) => group.why)];
}

/**
 * WHICH BOT A TEAMMATE IS: the character, from the picked one or the name; the
 * shell and the tier, from the model it runs on.
 */
import { launchModelProvider, storedLaunchModel, type LaunchModelCatalogEntry, type LaunchModelEffort } from '@tm8/contract';
import { jobOf, PLAIN, type EyeShape } from './characters';

export type BotCompany = 'claude' | 'chatgpt' | 'gemini' | 'grok' | 'kimi' | 'deepseek' | 'other';
export type BotTier = 1 | 2 | 3 | 4;
/** Lit segments of six. 0 = no effort on record, or none to set: no ring is drawn. */
export type BotEffort = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Colour AND eyes differ per company, so the difference never rests on colour alone. */
export const COMPANY: Readonly<Record<BotCompany, { name: string; eye: EyeShape }>> = {
  claude: { name: 'Claude', eye: 'pill' },
  chatgpt: { name: 'ChatGPT', eye: 'round' },
  gemini: { name: 'Gemini', eye: 'diamond' },
  grok: { name: 'Grok', eye: 'slant' },
  kimi: { name: 'Kimi', eye: 'smile' },
  deepseek: { name: 'DeepSeek', eye: 'half' },
  other: { name: 'Another model', eye: 'dash' },
};

/** A company added to the catalog does not compile until it has a shell here. */
const PROVIDER: Readonly<Record<LaunchModelCatalogEntry['provider'], BotCompany>> = {
  anthropic: 'claude', openai: 'chatgpt', antigravity: 'gemini', grok: 'grok',
  moonshot: 'kimi', deepseek: 'deepseek', groq: 'other',
};

/**
 * Tier by the family word in the model id, so a new version of a known family needs
 * no edit. Claude and GPT follow their makers' own order. Gemini goes by price, Grok
 * and Kimi by version: neither names a ladder. A model that matches nothing is a 2.
 */
const TIERS: readonly (readonly [RegExp, BotTier])[] = [
  [/haiku/, 1], [/sonnet/, 2], [/opus/, 3], [/fable/, 4],
  [/luna/, 1], [/terra/, 2], [/\bsol\b/, 3], [/astra/, 4],
  [/hydrogen/, 1], [/helium/, 2], [/neon/, 3], [/carbon/, 4],
  [/grok-4\.7/, 4], [/grok-4\.6/, 3], [/grok-4\.5/, 2], [/grok/, 1],
  [/kimi-k3\.1/, 4], [/kimi-k3/, 3], [/kimi-k2\.7/, 2], [/kimi/, 1],
  [/deepseek.*pro/, 3], [/deepseek.*flash/, 1],
];

export interface ModelLook { company: BotCompany; tier: BotTier }

export function modelLook(model: string | null | undefined): ModelLook {
  const entry = storedLaunchModel(model);
  const id = (model ?? '').toLowerCase();
  return {
    company: entry ? PROVIDER[entry.provider] : 'other',
    tier: TIERS.find(([word]) => word.test(id))?.[1] ?? 2,
  };
}

const EFFORT: Readonly<Record<LaunchModelEffort, BotEffort>> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5, ultra: 6 };
export const effortLook = (effort: LaunchModelEffort | null | undefined): BotEffort => (effort ? EFFORT[effort] ?? 0 : 0);

/**
 * A PICKED BOT lives in the teammate's own `avatar` field as `bot:<job>`. A client
 * that does not know the scheme fails to load it as an image and shows the letter,
 * which is what it showed before. `bot:auto` means "go by the name": the node keeps
 * the old value when it is sent null, so going back needs a word of its own.
 */
const SCHEME = 'bot:';
export const botAvatar = (job: string | null): string => `${SCHEME}${job ?? 'auto'}`;
export const isBotAvatar = (avatar: string | null | undefined): boolean => avatar?.startsWith(SCHEME) ?? false;
/** The picked job, or null when none is picked or this build does not have it. */
export function pickedJob(avatar: string | null | undefined): string | null {
  const id = avatar?.startsWith(SCHEME) ? avatar.slice(SCHEME.length) : null;
  return id && jobOf(id) ? id : null;
}

/** First match wins, so the narrow words come before the wide ones. */
const BY_NAME: readonly (readonly [RegExp, string])[] = [
  [/\bteammate manager/, 'teammate-manager'], [/\bgraph architect/, 'graph-architect'],
  [/\b(coordinat|orchestrat)/, 'coordinator'], [/\bdispatch/, 'dispatcher'],
  [/\breview/, 'reviewer'], [/\b(accept|verif|check)/, 'verifier'], [/\beval/, 'evaluator'],
  [/\bsecur/, 'security'], [/\b(debug|bug)/, 'debugger'], [/\b(test|qa\b)/, 'tester'], [/\b(perf|speed)/, 'performance'],
  [/\bfront.?end/, 'frontend'], [/\bback.?end/, 'backend'], [/\b(mobile|android|ios\b|pwa\b)/, 'mobile'],
  [/\b(integrat|connector)/, 'integrator'], [/\bcraft/, 'crafter'],
  [/\b(database|postgres|dba\b)/, 'database'], [/\bdata eng/, 'data-engineer'], [/\banaly/, 'analyst'], [/\b(architect|cto\b)/, 'architect'],
  [/\b(ux\b|user research)/, 'ux-researcher'], [/\billustrat/, 'illustrator'], [/\b(image|photo)/, 'image-maker'],
  [/\bvideo/, 'video-editor'], [/\b(3d\b|modell?er)/, 'modeller'], [/\bdesign/, 'designer'],
  [/\b(release|deploy)/, 'release'], [/\b(devops|sre\b)/, 'devops'], [/\b(incident|on.?call)/, 'incident'],
  [/\b(monitor|watch)/, 'monitor'], [/\b(cost|billing|finance)/, 'cost'], [/\b(infra|cloud)/, 'infra'],
  [/\b(translat|locali[sz])/, 'translator'], [/\bsales/, 'sales'], [/\b(market|brand)/, 'marketer'], [/\b(growth|seo\b)/, 'growth'],
  [/\b(writ|author|content|copy)/, 'writer'], [/\bedit/, 'editor'],
  [/\bdream/, 'dreamer'], [/\b(librar|knowledge|memor)/, 'librarian'], [/\b(tutor|teach)/, 'tutor'],
  [/\bresearch/, 'researcher'], [/\bsupport/, 'support'], [/\b(help|advis)/, 'helper'],
  [/\bproduct/, 'product'], [/\bplan/, 'planner'], [/\b(lead|owner|director|program)/, 'programme-lead'],
];
/** The character a name suggests. A name that says no job is a Worker, which is what it is. */
export function jobForName(name: string): string {
  const words = name.toLowerCase();
  return BY_NAME.find(([word]) => word.test(words))?.[1] ?? 'worker';
}

export interface BotLook extends ModelLook { job: string }
/**
 * WHO SOMEBODY IS, as one bot, the same on every surface. `known`: the teammate as its Space has it. `run`: the model this
 * run uses. A model nobody lists still says more than none, so the teammate's own is kept only when the run named nothing.
 */
export function botOf(known: { name: string; model?: string | null | undefined; avatar?: string | null | undefined } | null, run?: string | null): BotLook {
  const model = run && launchModelProvider(run) ? run : known?.model ?? run;
  return { job: known ? pickedJob(known.avatar) ?? jobForName(known.name) : PLAIN, ...modelLook(model) };
}

/** "Claude Opus 5.6", or the raw id of a model nobody lists. */
export const modelWords = (model: string | null | undefined): string | null => storedLaunchModel(model)?.label ?? (model || null);

/**
 * WHICH TEAM A TEAMMATE IS IN, from its name: a Space can have hundreds, and nobody finds one in a flat list. A picked
 * character (`bot:security`) is no name, so it counts only where the name says nothing.
 */
import { jobOf } from './characters';

export interface TeamKind { key: string; name: string; /** Who stands for it in a picture. */ face: string }
/** In the order they are shown. */
export const TEAMS = [
  { key: 'build', name: 'Development', face: 'backend' },
  { key: 'screens', name: 'Front end and mobile', face: 'frontend' },
  { key: 'security', name: 'Security', face: 'security' },
  { key: 'check', name: 'Testing and review', face: 'tester' },
  { key: 'design', name: 'Design and motion', face: 'designer' },
  { key: 'data', name: 'Data and AI', face: 'analyst' },
  { key: 'cloud', name: 'Cloud and operations', face: 'devops' },
  { key: 'games', name: 'Games and 3D', face: 'modeller' },
  { key: 'marketing', name: 'Marketing and content', face: 'marketer' },
  { key: 'sales', name: 'Sales and support', face: 'sales' },
  { key: 'plan', name: 'Planning', face: 'planner' },
  { key: 'office', name: 'Finance, legal and people', face: 'cost' },
  { key: 'research', name: 'Research and learning', face: 'researcher' },
  { key: 'maps', name: 'Maps and field work', face: 'infra' },
  { key: 'health', name: 'Health and care', face: 'helper' },
  { key: 'help', name: 'Everyday help', face: 'support' },
] as const satisfies readonly TeamKind[];
export type TeamKey = (typeof TEAMS)[number]['key'];

/** First match wins, so the narrow words come before the wide ones. */
const BY_NAME: readonly (readonly [TeamKey, RegExp])[] = [
  ['games', /\b(game|godot|unity|unreal|roblox|level designer|xr\b|visionos|spatial computing|spatial\/metal|3d\b|blender|shader|narrative designer|economy designer|technical artist|modell?er\b)/],
  ['security', /(secur|secops|penetration|threat|vapt|privacy|identity & (access|trust)|agentic identity|fedramp|secrets|compliance auditor|^re\b|reverse.engineer|incident respon)/],
  ['maps', /\b(gis\b|geo|cartograph|spatial data|drone|bim\b|civil eng|electrical eng|filament)/],
  ['health', /(health|clinical|medical|care companion|wellbeing)/],
  ['office', /(legal|governance|compliance|esg\b|financ|fp&a|\btax\b|investment|accounts payable|bookkeep|pricing|billing|payment|\bcost|\bhr\b|recruit|resume|loan officer)/],
  ['marketing', /\b(market|mkt\b|seo\b|social|content|brand\b|growth|ads?\b|ppc\b|paid|campaign|podcast|tiktok|douyin|weibo|wechat official|xiaohongshu|zhihu|bilibili|kuaishou|baidu|instagram|linkedin|twitter|x\/twitter|reddit|livestream|pr &|developer (advocate|community)|aeo\b|ai citation|search optimizer|display buyer|writ|author|co-author|article|copy|tracking|translat|publisher|storytell|carousel|app store|e-commerce spec|private domain|editor\b)/],
  ['sales', /\b(sales|account strat|deal|customer|outbound|proposal|pipeline analyst|offer|support|hospitality|discovery coach|real estate|retail customer|e-commerce)/],
  ['check', /\b(review|test|verif|qa\b|e2e|tdd|audit|benchmark|evidence|reality checker|evaluat|walkthrough|debug|accessib|accept)/],
  ['screens', /\b(front.?end|mobile|android|ios\b|ui builder|desktop app|cms\b|drupal|wordpress|uswds|wechat mini|react|surface engineer|internationali)/],
  ['design', /\b(design|ui\b|ux\b|motion|animat|illustrat|visual|image|photo|video|atomicvideo|artist|diagram|whimsy|music|audio|crafter)/],
  ['data', /\b(data|ai\b|ml\b|llm|rag\b|prompt|analy|statistic|knowledge graph|postgres|gaussdb|crawl|scrap|search|mcp\b|multi-agent)/],
  ['cloud', /\b(devops|sre\b|site reliab|infra|cloud|network|platform eng|release|deploy|monitor|finops|it service|servicenow|prod operator|iot\b|firmware)/],
  ['build', /\b(develop|engineer|backend|build|coder|code|software|integrat|prototyp|worker|codex|refactor|dev\b|api\b|salesforce|opus|fable|git workflow|session)/],
  ['plan', /\b(coordinat|orchestrat|dispatch|plan|product|project|strateg|lead\b|manager|chief|owner|producer|sprint|operations|consult|workflow|jira|steward|program|supply chain|idea|clarify)/],
  ['research', /\b(research|academ|anthropo|histor|psycholog|narratolog|tutor|teach|librar|knowledge|memor|dream|trend|study|mentor|scholar|document|docs|notes|summary|experiment|feedback)/],
  ['build', /\b(architect|graph|teammate\b)/],
];
/** The job a picked character stands for, where the name says none. */
const BY_FAMILY: Readonly<Record<string, TeamKey>> = { lead: 'plan', build: 'build', check: 'check', data: 'data', make: 'design', ops: 'cloud', words: 'marketing', help: 'help' };

export function teamOf(name: string, picked?: string | null): TeamKey {
  /* "Frontend Builder (no AI slop)": what stands in brackets is not the job. */
  const words = name.toLowerCase().replace(/\([^)]*\)/g, '').trim();
  const named = BY_NAME.find(([, word]) => word.test(words))?.[0];
  const family = named || !picked ? undefined : jobOf(picked)?.fam;
  return named ?? (family ? BY_FAMILY[family] : undefined) ?? 'help';
}

/** "Agency · Penetration Tester" is called Penetration Tester wherever its team is said already. */
export function shortName(name: string): string {
  const parts = name.split(' · ');
  return parts.length > 1 && parts[0]!.length <= 16 ? parts.slice(1).join(' · ') : name;
}

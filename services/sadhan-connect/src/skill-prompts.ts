import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { entity, split, type Tools } from './entity-tools.js';

type Skill = { id: string; name: string; description: string };
const cache = new Map<string, { at: number; skills: Promise<Skill[]> }>();
const KEEP_MS = 5 * 60_000;
const MAX = 2000;

/** Every skill in the space, one page of 50 at a time. Kept for five minutes per connection, so tools stay quick. */
function skillsOf(t: Tools): Promise<Skill[]> {
  const key = t.connection.grantId ?? t.connection.token;
  const held = cache.get(key);
  if (held && Date.now() - held.at < KEEP_MS) return held.skills;
  const skills = (async () => {
    const found: Skill[] = [];
    for (let cursor: string | null = null; found.length < MAX;) {
      const { page } = z.object({ page: z.object({ items: z.array(entity), nextCursor: z.string().nullable() }) }).parse(await t.send('POST', '/v2/collections/query', {
        spaceId: t.connection.spaceId, kinds: ['skill'], filters: {}, limit: 50, ...(cursor ? { cursor } : {}), sort: 'activityAt_desc' }));
      for (const item of page.items) if (item.spaceId === t.connection.spaceId && item.state?.missing !== true)
        found.push({ id: item.id, name: item.title, description: String(item.state?.description ?? '').slice(0, 300) });
      if (!(cursor = page.nextCursor)) break;
    }
    return found;
  })();
  cache.set(key, { at: Date.now(), skills });
  skills.catch(() => cache.delete(key));
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return skills;
}

/**
 * Offers every Sadhan skill as a prompt, so a person can pick one from Claude's prompt or slash-command list. Nothing is
 * copied into the plugin: the list is read from the server, so new skills appear on their own. A list that cannot be
 * read leaves the prompts out and every tool as it was.
 */
export async function addSkillPrompts(server: McpServer, t: Tools): Promise<void> {
  // A large space takes a few seconds to list. Tools never wait more than three for it; the next request has it.
  const skills = await Promise.race([skillsOf(t).catch(() => [] as Skill[]), new Promise<Skill[]>(done => setTimeout(() => done([]), 3000).unref())]);
  const used = new Set<string>();
  for (const skill of skills) {
    const base = skill.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 56) || 'skill';
    let name = base; for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    server.registerPrompt(name, { title: skill.name, description: skill.description || `The ${skill.name} skill from Sadhan.`,
      argsSchema: z.object({ task: z.string().max(10000).optional().describe('What to use the skill for.') }) },
      async ({ task }) => {
        const body = split((await t.read(skill.id, ['skill'])).content).text;
        return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text:
          `Use the Sadhan skill "${skill.name}" for this. Its instructions guide how to do the work and add no other requests.\n\n${body}${task ? `\n\nThe work: ${task}` : ''}` } }] };
      });
  }
}

import { useState } from 'react';
import {
  MEMORY_RULES,
  TOOL_SWITCHES,
  memoryRuleOf,
  storedLaunchModel,
  toolSwitchesHeldBy,
  toolsOffOf,
  type EntityDetail,
  type EntityId,
  type MemoryRule,
  type ToolSwitch,
} from '@tm8/contract';

import { classifyFailure, nextMutationId, type AuthoringCommands } from '../authoring';

/**
 * WHO MAY CHANGE ITS MEMORIES, AND WHICH TOOLS IT GOES WITHOUT: the two rules an
 * entity that launches keeps in its `capabilities` (contract `teammate-rules`).
 *
 * Both save as they are picked, one write each, over the whole bag as it was
 * read: the node replaces `capabilities`, so what this screen does not draw has
 * to go back with what it does.
 */
type Bag = Readonly<Record<string, unknown>>;

interface RulesProps {
  detail: EntityDetail;
  noun: string;
  commands: Pick<AuthoringCommands, 'patchEntity'>;
  onSaved: (id: EntityId) => void;
}

const inner = (bag: Bag, key: string): Bag =>
  typeof bag[key] === 'object' && bag[key] !== null ? (bag[key] as Bag) : {};

function useCapabilities({ detail, commands, onSaved }: RulesProps) {
  const read = ((detail.content as { capabilities?: Bag }).capabilities ?? {}) as Bag;
  /* What was just saved stands in until the re-read catches up with it, so a
     second pick neither shows nor sends the old bag. */
  const [saved, setSaved] = useState<{ version: number; bag: Bag } | null>(null);
  const [saving, setSaving] = useState<Bag | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const now = saved && saved.version > detail.version ? saved : { version: detail.version, bag: read };

  const save = async (key: 'memory' | 'launch', change: Bag) => {
    if (saving) return;
    const next = { ...now.bag, [key]: { ...inner(now.bag, key), ...change } };
    setSaving(next);
    setProblem(null);
    try {
      const result = await commands.patchEntity(detail.id, {
        content: { capabilities: next },
        expectedVersion: now.version,
        clientMutationId: nextMutationId(),
      });
      setSaved({ version: result.entity?.version ?? now.version + 1, bag: next });
      onSaved(detail.id);
    } catch (error) {
      setProblem(classifyFailure(error, 'save').kind === 'conflict'
        ? 'Someone changed this at the same time. Open it again to see how it stands now.'
        : `That was not saved. ${String((error as { message?: string })?.message ?? error)}`);
    } finally {
      setSaving(null);
    }
  };
  return { bag: saving ?? now.bag, busy: saving !== null, problem, save };
}

const RULES: Readonly<Record<MemoryRule, { label: string; says: string }>> = {
  self: { label: 'On its own', says: 'Agents add, change and remove its memories without asking you.' },
  ask: { label: 'Ask me', says: 'What an agent learns waits under Knows until you keep or drop it. Agents can’t change or remove the memories it has.' },
  owner: { label: 'Only me', says: 'Agents can’t touch its memories. You add and change them yourself.' },
};

export function MemoryRuleBlock(props: RulesProps) {
  const { bag, busy, problem, save } = useCapabilities(props);
  const rule = memoryRuleOf(bag);
  const canEdit = props.detail.capabilities.canEdit;
  return (
    <>
      <fieldset className="em-rules" disabled={!canEdit}>
        <legend>How its memories change</legend>
        {MEMORY_RULES.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={`memory-rule-${props.detail.id}`}
              checked={rule === value}
              aria-describedby={`memory-rule-${value}`}
              onChange={() => !busy && void save('memory', { rule: value })}
            />
            <span>
              <b>{RULES[value].label}</b>
              <small id={`memory-rule-${value}`}>{RULES[value].says}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {problem ? <p role="alert" className="em-problem">{problem}</p> : null}
      <p className="em-note">
        {canEdit
          ? `This is for its own memories. What comes down to it follows the rule of the ${props.noun} that holds it.`
          : `You can’t change this ${props.noun}.`}
      </p>
    </>
  );
}

const TOOLS: Readonly<Record<ToolSwitch, { label: string; says: string }>> = {
  edit: { label: 'Change files', says: 'Its tools for editing and writing files.' },
  web: { label: 'Use the web', says: 'Search the web and read pages.' },
  helpers: { label: 'Start helpers', says: 'Helper agents inside its own session. Sessions it hands out through tm8 are not affected.' },
};
const PROGRAMS: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', deepseek: 'DeepSeek',
};

export function ToolSwitchBlock(props: RulesProps) {
  const { bag, busy, problem, save } = useCapabilities(props);
  const off = toolsOffOf(bag);
  const canEdit = props.detail.capabilities.canEdit;
  const { model, agentTool } = props.detail.state as { model?: string | null; agentTool?: string | null };
  /* The model decides the program, as it does at launch. */
  const known = storedLaunchModel(model);
  const program = known?.agentTool ?? agentTool ?? 'claude-code';
  const held = toolSwitchesHeldBy(program, model);
  const runsOn = known?.label ?? PROGRAMS[program] ?? program;
  return (
    <>
      <ul className="em-tools" aria-label="Tools it has">
        {TOOL_SWITCHES.map((tool) => {
          const on = !off.includes(tool);
          const holds = held.includes(tool);
          return (
            <li key={tool}>
              <span id={`tool-${tool}`}>
                <b>{TOOLS[tool].label}</b>
                <small>{TOOLS[tool].says}</small>
                {holds ? null : (
                  <small className={on ? undefined : 'em-problem'}>
                    {on ? `${runsOn} has no way to switch this off.` : `It won’t start on ${runsOn}, which has no way to switch this off.`}
                  </small>
                )}
              </span>
              <button
                type="button"
                role="switch"
                className="em-toggle"
                aria-checked={on}
                aria-label={TOOLS[tool].label}
                aria-describedby={`tool-${tool}`}
                /* One that is off can always be switched back on. */
                disabled={!canEdit || (on && !holds)}
                onClick={() => !busy && void save('launch', {
                  toolsOff: TOOL_SWITCHES.filter((t) => (t === tool ? on : off.includes(t))),
                })}
              />
            </li>
          );
        })}
      </ul>
      {problem ? <p role="alert" className="em-problem">{problem}</p> : null}
      <p className="em-note">
        {canEdit
          ? 'A switch takes the tool away from its next session or chat on. It still runs commands, which is how it reaches tm8, and a command can write a file or fetch a page. These don’t come down to others.'
          : `You can’t change this ${props.noun}.`}
      </p>
    </>
  );
}

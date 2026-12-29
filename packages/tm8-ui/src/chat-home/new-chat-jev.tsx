import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { ChatMode, EntityId, LaunchModelEffort, ModelSuggestion, ModelTier } from '@tm8/contract';

import {
  JevEntryPoint,
  modelApplyRefusal,
  modelLabel,
  useJevSuggestions,
  type JevApplyHost,
  type JevEntityGroup,
  type JevModelChoice,
  type JevPanelSource,
  type JevPort,
} from '../jev';
import type { LaunchContextRow, LaunchGroupEdit, LaunchSelectionDefaults, LaunchSelectionEdits } from '../domain/launch-selection';
import type { CatalogModel } from '../domain/model-catalog';
import { Button } from '../kit';
import type { MessageReference } from './references';
import { roleOfMode, roleSpec } from './composer';
import type { ChatModelOption } from './types';
import { CHAT_WORDS, JEV_WORDS } from './words';

/**
 * ASK JEV IN THE NEW-CHAT COMPOSER (Phase 1 of doc 01a154f2).
 *
 * The same `launch.suggest` the Run popup asks, about the prompt being typed:
 * the subject is the chat's `about` entity, else the space's home anchor, and
 * the draft is the prompt. Never the picked project: a project is not a graph
 * entity, so the server refuses it as a subject (`not_found`) and every group fails. Jev only RECOMMENDS. Each
 * pick reaches the composer on an Apply click and is then ordinary composer
 * state the person can still change before Send:
 *
 *  - model + effort → the model picker (sent by `chat.start`, sticky),
 *  - mode           → the mode, from Jev's work kind (client-side mapping),
 *  - teammate       → the teammate picker,
 *  - skills         → `/skill` references in the opening message,
 *  - memories and references → entity references in the opening message
 *                     (a stopgap: `chat.start` carries no context ids yet).
 *
 * Only before the first message: once the chat has started the button is
 * gone, and Send never waits for Jev.
 */

/** What the new-chat composer needs from the host to ask Jev. */
export interface ChatJevPort {
  jev: JevPort;
  /** The space's home anchor (its default channel): the subject when the chat has no `about`. */
  homeAnchor(spaceId: string): Promise<EntityId | null>;
  /** True when the viewer can run Codex (an OpenAI credential of their own or the space's). */
  codexAvailable(spaceId: string): Promise<boolean>;
}

/**
 * The Claude model on each rung of Jev's ladder (`TIER_LADDER` in
 * `packages/jev/src/model.ts`; the test holds the two equal). Without an
 * OpenAI credential a Codex pick is left out and the same rung's Claude model
 * is recommended instead.
 */
export const CLAUDE_RUNG: Readonly<Record<ModelTier, string>> = {
  economy: 'claude-haiku-5-5',
  standard: 'claude-sonnet-5',
  premium: 'claude-opus-5',
  frontier: 'claude-opus-5[1m]',
};

export function withoutCodex(suggestion: ModelSuggestion): ModelSuggestion {
  if (suggestion.agentTool !== 'codex') return suggestion;
  const model = CLAUDE_RUNG[suggestion.tier];
  return {
    ...suggestion,
    model,
    agentTool: 'claude-code',
    reasons: [...suggestion.reasons, JEV_WORDS.openAiLeftOut],
  };
}

/**
 * Jev's work kind as a chat mode (Phase 1: a client-side mapping; a native
 * mode answer is Phase 2). Null: the kind says nothing about the mode.
 */
export function modeForWorkKind(workKind: string): ChatMode | null {
  switch (workKind) {
    case 'implement':
    case 'operate':
      return 'build';
    case 'coordinate':
      return 'orchestrate';
    case 'design':
      return 'plan';
    case 'review':
    case 'investigate':
      return 'ask';
    default:
      return null;
  }
}

/** What a row of a group is, where the group alone says it. */
const GROUP_KIND: Partial<Record<JevEntityGroup, string>> = { skills: 'skill', memories: 'memory' };

const NO_EDIT: LaunchGroupEdit = { removed: [], added: [] };
const NO_EDITS: LaunchSelectionEdits = { memories: NO_EDIT, skills: NO_EDIT, references: NO_EDIT };
/* A chat loads nothing per group that the body would have to name: every row
   Apply ticks is an ADD, and there is no default to untick. */
const NOTHING_LOADED: LaunchSelectionDefaults = {
  memories: { status: 'ready', rows: [], total: 0 },
  skills: { status: 'ready', rows: [], total: 0 },
  references: { status: 'ready', rows: [], total: 0 },
};

export const CHAT_JEV_TITLE = JEV_WORDS.title;
export const CHAT_JEV_NOTE = JEV_WORDS.note;

export interface NewChatJevArgs {
  port?: ChatJevPort | undefined;
  spaceId: string;
  /** The chat's `about` entity, when the host has one. */
  aboutId?: EntityId | undefined;
  /** The draft prompt. */
  draft: string;
  teammateId: string;
  setTeammate(id: string): void;
  models: readonly ChatModelOption[];
  modelId: string;
  effort: LaunchModelEffort | null;
  /** Sets the new chat's model and, when Jev names one, its effort under `mode`. */
  setModel(model: string, effort: LaunchModelEffort | null, mode: ChatMode): void;
  mode: ChatMode;
  setMode(mode: ChatMode): void;
  /** A host that pins the mode (Craft): Jev's mode is not offered. */
  modeLocked: boolean;
  /** Changes when a chat has started: the next new chat asks Jev afresh. */
  resetKey: string | number;
}

export interface NewChatJev {
  /** What Apply put in the opening message, in apply order. */
  references: readonly MessageReference[];
  removeReference(id: EntityId): void;
  /** The way in, or null without a port. */
  entry: ReactElement | null;
}

export function useNewChatJev(args: NewChatJevArgs): NewChatJev {
  const { port, spaceId, aboutId, draft, teammateId, models, modelId, effort, mode, modeLocked, resetKey } = args;

  /* WHAT JEV IS ASKED ABOUT: the about entity, else the home anchor. Not the
     project: it is not an entity, and the server answers it `not_found`. */
  const [homeAnchor, setHomeAnchor] = useState<EntityId | null | undefined>(undefined);
  const [codex, setCodex] = useState(false);
  useEffect(() => {
    if (!port) return;
    let cancelled = false;
    port.homeAnchor(spaceId).then((id) => { if (!cancelled) setHomeAnchor(id); }, () => { if (!cancelled) setHomeAnchor(null); });
    /* Unknown is no: a Codex chat cannot run without a key, so it is left out. */
    port.codexAvailable(spaceId).then((yes) => { if (!cancelled) setCodex(yes); }, () => { if (!cancelled) setCodex(false); });
    return () => { cancelled = true; };
  }, [port, spaceId]);
  const subjectId = aboutId ?? homeAnchor ?? '';

  const jevDraft = useMemo(() => {
    const text = draft.trim();
    return { title: (text.split('\n')[0] ?? '').slice(0, 200), description: text };
  }, [draft]);

  /* The skills and context Apply chose, kept as the group edits the hook writes. */
  const [edits, setEdits] = useState<LaunchSelectionEdits>(NO_EDITS);
  const [rows, setRows] = useState<ReadonlyMap<string, LaunchContextRow>>(new Map());

  const selected = models.find((m) => m.model === modelId);
  /* Mode Apply writes before Apply all's model does, in the same click — the
     effort is remembered per mode, so the model's effort must land under it. */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const catalog = useMemo<CatalogModel[]>(
    () => models.map((m) => ({ ...m, note: m.note ?? '', builtIn: true, overridden: false })),
    [models],
  );

  const live = useRef(args);
  live.current = args;
  const host: JevApplyHost = {
    defaults: NOTHING_LOADED,
    edits,
    setEdit(group, edit, added) {
      setEdits((current) => ({ ...current, [group]: edit }));
      if (added && added.length > 0) {
        setRows((current) => {
          const next = new Map(current);
          for (const row of added) next.set(row.id, row);
          return next;
        });
      }
      return null;
    },
    setTeammate: (id) => live.current.setTeammate(id),
    model: selected ? { model: selected.model, agentToolId: selected.agentTool, reasoningEffort: effort } : null,
    setModel: (choice: JevModelChoice) => live.current.setModel(choice.model, choice.reasoningEffort, modeRef.current),
    modelRefusal: (suggestion) => {
      const why = modelApplyRefusal(suggestion, {
        catalog,
        credentialRefusal: (tool) => (tool === 'codex' && !codex ? JEV_WORDS.noOpenAi : null),
      });
      return why === null || why === JEV_WORDS.noOpenAi ? why : JEV_WORDS.cannotRun;
    },
  };

  const adjustModel = useCallback((s: ModelSuggestion) => (codex ? s : withoutCodex(s)), [codex]);
  const jev = useJevSuggestions({
    port: port?.jev ?? null,
    spaceId,
    subjectId,
    teammateId: teammateId || null,
    draft: jevDraft,
    host,
    adjustModel,
    resetKey,
    /* The teammate Jev ranks for is the person's pick: a change makes the answer
       out of date, and they ask again — no uninvited charged call. */
    reaskOnChange: false,
  });

  /* MODE: Jev's work kind, applied like any other pick. */
  const [modeApplied, setModeApplied] = useState<{ value: ChatMode; previous: ChatMode } | null>(null);
  const suggestion = jev.groups.model.status === 'ok' ? jev.groups.model.value : null;
  const suggestedMode = suggestion ? modeForWorkKind(suggestion.workKind) : null;
  const modeRefusal = !suggestion
    ? JEV_WORDS.notYet
    : modeLocked
      ? CHAT_WORDS.craftWay
      : !suggestedMode
        ? JEV_WORDS.noWay
        : suggestedMode === mode && !modeApplied
          ? JEV_WORDS.already
          : null;
  const applyMode = useCallback((): boolean => {
    if (modeRefusal || !suggestedMode) return false;
    setModeApplied((current) => ({ value: suggestedMode, previous: current?.previous ?? modeRef.current }));
    modeRef.current = suggestedMode;
    live.current.setMode(suggestedMode);
    return true;
  }, [modeRefusal, suggestedMode]);
  const undoMode = useCallback(() => {
    if (!modeApplied) return;
    modeRef.current = modeApplied.previous;
    live.current.setMode(modeApplied.previous);
    setModeApplied(null);
  }, [modeApplied]);
  const modeReplaced = modeApplied !== null && modeApplied.value !== mode;

  const lastReset = useRef(resetKey);
  useEffect(() => {
    if (lastReset.current === resetKey) return;
    lastReset.current = resetKey;
    setEdits(NO_EDITS);
    setRows(new Map());
    setModeApplied(null);
  }, [resetKey]);

  /* Apply all and Undo all carry the mode too — first, so the model's effort lands under it. */
  const source: JevPanelSource = {
    ...jev,
    askRefusal: jev.askRefusal === null || subjectId !== '' ? jev.askRefusal : homeAnchor === undefined ? JEV_WORDS.oneMoment : JEV_WORDS.nothingToGoBy,
    applyAll: () => {
      applyMode();
      return jev.applyAll();
    },
    undoAll: () => {
      jev.undoAll();
      if (modeApplied && !modeReplaced) undoMode();
    },
  };

  const references = useMemo<MessageReference[]>(() => (['skills', 'memories', 'references'] as const).flatMap((group) =>
    edits[group].added.map((id) => {
      const row = rows.get(id);
      return { id, kind: GROUP_KIND[group] ?? row?.kind ?? 'doc', title: row?.title ?? CHAT_WORDS.entry };
    })), [edits, rows]);

  const removeReference = useCallback((id: EntityId) => {
    setEdits((current) => {
      const next = { ...current };
      for (const group of ['skills', 'memories', 'references'] as const) {
        if (current[group].added.includes(id)) next[group] = { ...current[group], added: current[group].added.filter((x) => x !== id) };
      }
      return next;
    });
  }, []);

  const modeRow = suggestion ? (
    <section className="jev-part" data-testid="jev-section-mode">
      <h3 className="jev-part__name">{CHAT_WORDS.whatItDoes}</h3>
      <div className="jev-part__body">
        <p className="jev-part__value" data-testid="jev-panel-mode-value">
          {suggestedMode ? roleSpec(roleOfMode(suggestedMode)).word : JEV_WORDS.noWay}
        </p>
        {modeReplaced ? <p className="jev-part__note" data-testid="jev-replaced-mode">{JEV_WORDS.changedSince}</p> : null}
      </div>
      <div className="jev-part__act">
        {modeApplied && !modeReplaced ? (
          <>
            <span className="jev-part__state" data-testid="jev-applied-mode">{JEV_WORDS.applied}</span>
            <Button look="quiet" data-testid="jev-undo-mode" aria-label={`${JEV_WORDS.undo}: ${CHAT_WORDS.whatItDoes}`} onClick={undoMode}>{JEV_WORDS.undo}</Button>
          </>
        ) : (
          <Button data-testid="jev-apply-mode" aria-label={`${modeReplaced ? JEV_WORDS.applyAgain : JEV_WORDS.apply}: ${CHAT_WORDS.whatItDoes}`} refused={modeRefusal} onClick={applyMode}>
            {modeReplaced ? JEV_WORDS.applyAgain : JEV_WORDS.apply}
          </Button>
        )}
      </div>
    </section>
  ) : null;

  const label = suggestion ? modelLabel(suggestion, catalog) : '';
  const entry = port ? (
    <JevEntryPoint
      floating
      jev={source}
      modelLabel={label}
      title={CHAT_JEV_TITLE}
      panelNote={CHAT_JEV_NOTE}
      panelExtra={modeRow}
    />
  ) : null;

  return { references, removeReference, entry };
}

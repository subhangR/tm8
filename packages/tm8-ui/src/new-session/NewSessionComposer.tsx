import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { LaunchModelEffort } from '@tm8/contract';

import {
  AttachmentChips,
  ComposerCard,
  TriggerPopover,
  skillReference,
  useRichInput,
  type TriggerOption,
} from '../rich-input';
import type { FileUploadTask } from '../files/upload';
import {
  SCRATCH_OPTION,
  personalModelLogin,
  type LaunchAccessMode,
  type LaunchCredentialSource,
  type LaunchMode,
  type LaunchTeammate,
  type WorkdirMode,
} from '../domain/launch';
import type { ModelChoice } from '../chat-home/composer/composer-model';
import { ModelEffortPicker } from '../chat-home/composer/ModelEffortPicker';
import type { ChatModelOption } from '../chat-home/types';
import { CHAT_WORDS } from '../chat-home/words';
import type { ShortListRow } from '../domain/model-catalog';
import { WORDS } from '../domain/words';
import { Avatar, Button, VectorIcon } from '../kit';
import { McpPicker, type ConnectorPick } from '../mcp/McpPicker';
import { MobileSheet, useMobileSurface } from '../mobile';
import { useDismissable } from '../panels/useDismissable';
import { TITLE_MAX } from './prompt-title';
import { LAUNCH_KEYS } from '../keyboard';
import { AS_SET_UP, COPY, MAY_DO } from './start-words';
import { LAUNCH_HINTS, focusMenuChoice, isTextField, launchActionFor, moveMenuFocus } from './launch-keys';

/**
 * THE START BOX: the words of the job, and Start.
 *
 * With the choices as they stand that is one press after the last word: Enter,
 * or the button. Every choice says in plain words what holds now, stands in one
 * row under the words, and is one press away: the model with its effort (the
 * control of the chat, so that a model is chosen in one way everywhere), who
 * does it, where it works, whether on its own copy, and what it may do without
 * asking. What few people change (a name, whose login, whether it leads others,
 * connectors, plugins) is behind "More".
 *
 * ON A PHONE the row would be three rows of thumbs. There the model stands
 * alone, because it is what people change most, and beside it one button that
 * says who and where, and opens a sheet with everything else.
 *
 * IN THE PLACE OF THE CHAT'S BOX (`besideChat`, for Home: one box, two ways) it
 * has the chat's own card around it, so nothing moves when a person changes
 * from one to the other. At rest it is the field and Start. The choices come
 * with the first letter, or with Escape in the empty field, so nobody can start
 * without having seen them, and they go again when somebody leaves it empty. On
 * a phone all of them are one button there, and its sheet opens on the models:
 * two presses take another one.
 *
 * PROPS-ONLY, NO STORE. Everything arrives as a prop and every decision leaves
 * as a callback, so it renders in a test and a gallery without a node behind
 * it. The screen owns the create/spawn AND the config state; this owns the box
 * and which of its menus is open.
 *
 * What it shares with the chat's box is the part that matters: `useRichInput`,
 * `TriggerPopover` and `AttachmentChips`, so skills, paste, drag-drop, upload
 * staging and IME-safe Enter are one implementation.
 */

/** One row of the menu of places: no project, or a linked one. */
export interface ComposerWorkdir {
  /** `'scratch'`, or the project id. */
  id: string;
  name: string;
  /** The sub-line: the project's detail (trust · path) or the scratch description. */
  detail: string;
  /** Present ⇒ not selectable, rendered disabled WITH this reason (L6). */
  disabledReason?: string;
}

export interface NewSessionComposerProps {
  draft: string;
  onDraftChange(next: string): void;
  /** Enter, or the Start button. The screen decides what that means. */
  onSubmit(): void;
  /** True while the create/spawn is in flight — withdraws Enter and the button. */
  busy: boolean;
  /** Whether an empty prompt withholds Start. */
  requirePrompt?: boolean;
  /** The prompt's placeholder. */
  promptPlaceholder?: string;
  /** Escape with NO menu open, when this card is hosted as a popup. */
  onDismissRequest?: () => void;
  /**
   * Why this cannot be started right now, in words. Present means Start is
   * refused WITH A REASON rather than greyed out silently.
   */
  refusal?: string | null;
  /** What holds Start for a moment and is no refusal. Only the button says it. */
  wait?: string | null;
  /**
   * A previous attempt's reason, shown under the card WITHOUT withholding
   * Start: trying again is the point of keeping it.
   */
  notice?: string | null;
  /** The same as `refusal` and `notice`, with what helps: drawn in their place. */
  answer?: ReactNode;
  /**
   * The name the task gets if the title field stays empty — derived live from
   * the prompt's intent. Shown as the title input's placeholder.
   */
  derivedTitle: string;
  /** The explicit title override. Empty means "use the derived one". */
  title: string;
  /** Absent: it has the name of what it works on. */
  onTitleChange?: ((next: string) => void) | undefined;

  /** Scratch first, then the linked projects. */
  workdirs: readonly ComposerWorkdir[];
  workdirId: string;
  onPickWorkdir(id: string): void;

  /** Worktree vs the shared checkout, inside a project target. */
  workdirMode: WorkdirMode;
  onWorkdirModeChange(next: WorkdirMode): void;
  /** Absent/false: there is no project, and so no copy of one to choose. */
  workdirChoosable?: boolean;

  /** The roster, already recency-ordered by the screen's data layer. */
  teammates: readonly LaunchTeammate[];
  /** `null` is AUTO: the screen resolves the first (most recently launched) row. */
  teammateId: string | null;
  /** It goes on with the work of several, and each keeps its teammate until one is chosen for all. */
  sameAsBefore?: boolean;
  onPickTeammate(id: string | null): void;

  /** The models this server offers, for the model control, which is the one of the chat. */
  models: readonly ChatModelOption[];
  /** Each of them again, with why it cannot be taken now. Absent: all can. */
  modelChoices?: readonly ModelChoice[] | undefined;
  /** The rows the control opens on. */
  shortModels?: readonly ShortListRow[] | undefined;
  onOpenModelSettings?: (() => void) | undefined;
  model: string | null;
  onPickModel(id: string): void;

  effort: LaunchModelEffort | null;
  onEffortChange(next: LaunchModelEffort | null): void;

  /** `null`: nobody chose, and nothing is sent of it. */
  accessMode: LaunchAccessMode | null;
  /** Here that can stay so: the menu has it as an answer. */
  accessAsSetUp?: boolean;
  onAccessModeChange(next: LaunchAccessMode | null): void;

  /** The vendor whose login "More" chooses. `null`: there is no choice, and the row says why. */
  credentialProviderLabel: string | null;
  /** `null` is Auto: mine if connected, else the space default, else the node's (D4). */
  credential: LaunchCredentialSource | null;
  onCredentialChange(next: LaunchCredentialSource | null): void;

  /** What a claude-code agent loads beyond the repo. False: this tool has no such choice. */
  harnessApplies?: boolean;
  /** `null` is the teammate's default; nothing is sent. */
  harnessSurface?: 'minimal' | 'inherit' | null;
  onHarnessChange?(next: 'minimal' | 'inherit' | null): void;
  /** Installed plugin ids (`name@marketplace`); null while unknown. */
  installedPlugins?: readonly string[] | null;
  /** Why the Plugins list is empty or absent, in words; null when it has rows. */
  installedPluginsNote?: string | null;
  /** Per installed plugin, how many skill entities it has (F3); null: unknown. */
  pluginSkillCounts?: Readonly<Record<string, number>> | null;
  /** `null` is the teammate's list; an array is this launch's exact pick. */
  plugins?: readonly string[] | null;
  onPluginsChange?(next: readonly string[] | null): void;
  /** §10.5: the connectors this start gives it. The box asks how they stand also while their list is folded away. Absent ⇒ no such row. */
  connectors?: ConnectorPick & { onReady(ready: boolean, problem: string | null): void };

  mode: LaunchMode;
  onModeChange(next: LaunchMode): void;

  skillOptions?: readonly TriggerOption[];
  attach?: (file: File) => FileUploadTask;
  autoFocus?: boolean;
  /** It stands where the chat's box stands: in the chat's card, and at rest without its choices. */
  besideChat?: boolean;
  /** Opens this choice when the box appears: somebody came here for it. */
  openFirst?: 'model' | 'login' | null;
  /** What a host has to say at the top or at the foot of one of the menus. `done` closes it. */
  around?: Partial<Record<ChoiceId, { top?: ReactNode; foot?(done: () => void): ReactNode }>>;
  /** A host's own choice, before More. */
  extra?: Choice | null;
  /** What it can be asked to do. A host that starts one on a task that is there can also have it passed on. */
  ways?: readonly LaunchMode[];
  /** Why what it may do is no choice this time. */
  mayDoRefused?: string | null;
  /** A menu was opened, for a host that reads what is in it only then. */
  onOpenChoice?(id: ChoiceId): void;
}

/* ------------------------------------------------------------------ words */

/** The ones offered here, of the domain's five. The other two are the teammate's own settings. */
const MAY_DO_OPTIONS: readonly LaunchAccessMode[] = ['auto', 'safe', 'fullAccess'];

/** What it is asked to do, and what that means. */
export const WAYS: Readonly<Partial<Record<LaunchMode, readonly [name: string, means: string]>>> = {
  worker: [WORDS.ways.work, 'It works alone.'],
  coordinator: [WORDS.ways.split, 'It starts agents of its own, gives them the parts and puts the result together.'],
  dispatcher: [WORDS.ways.passOn, 'It picks the teammate who does it, and does nothing itself.'],
};
const TWO_WAYS: readonly LaunchMode[] = ['worker', 'coordinator'];
const LOADS: readonly { value: 'minimal' | 'inherit' | null; label: string; hint: string }[] = [
  { value: null, label: 'As the teammate is set up', hint: 'Mostly the short list below.' },
  { value: 'minimal', label: 'Only what the job needs', hint: 'The skills of the project and of the teammate, and the plugins you choose.' },
  // D4: this decides plugins and skills, NEVER connectors.
  { value: 'inherit', label: 'Everything that is installed', hint: 'All skills and plugins of the account on this server. Connectors are chosen on their own.' },
];
export const LOGINS: readonly { value: LaunchCredentialSource | null; short: string; label: string; means: string }[] = [
  { value: null, short: 'Choose for me', label: 'Choose for me', means: 'Your own login if you have one, then the space’s, then this server’s.' },
  { value: 'member', short: 'Mine', label: 'Mine', means: 'Your own login. Without one it does not start.' },
  { value: 'node', short: 'This server’s', label: 'This server’s', means: 'The login that this server has for everybody.' },
];

export type ChoiceId = 'team' | 'workdir' | 'copy' | 'perm' | 'extra' | 'dots';
export type SubName = 'cred' | 'mode' | 'harness' | 'plugins' | 'connectors' | 'github' | 'budget';
export interface Choice {
  id: ChoiceId;
  /** The question it answers. */
  name: string;
  /** What holds now. */
  value: string;
  testId: string;
  menuTestId: string;
  /** Its letter, after Escape. */
  key?: string;
  /** Why there is nothing to choose. */
  refused?: string | null;
  options(done: () => void): ReactNode;
}

const CARET = ['M4.5 6.5 8 10l3.5-3.5'];
const TICK = ['M3.5 8.5l3 3 6-7'];

/** One answer among several: its name, what it means, and a tick on the one that holds. */
export function Option({ on, name, means, refused, lead, title, testId, many = false, press }: {
  on: boolean; name: string; means?: string | null | undefined; refused?: string | undefined; lead?: ReactNode; title?: string | undefined; testId?: string; many?: boolean; press(): void;
}) {
  return (
    <button type="button" role={many ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={on} aria-disabled={refused ? true : undefined} title={refused ?? title} className="nsx-opt" data-testid={testId}
      onClick={(event) => { event.stopPropagation(); if (!refused) press(); }}>
      {lead}
      <span className="nsx-opt__text"><span className="nsx-opt__name">{name}</span>{refused ?? means ? <span className="nsx-opt__means">{refused ?? means}</span> : null}</span>
      <span className="nsx-opt__tick" aria-hidden="true">{on ? <VectorIcon paths={TICK} size={14} strokeWidth={1.6} /> : null}</span>
    </button>
  );
}

export function NewSessionComposer({
  draft, onDraftChange, onSubmit, busy, requirePrompt = true, promptPlaceholder = 'What should it do?', onDismissRequest, refusal, wait = null, notice, answer, derivedTitle, title, onTitleChange,
  workdirs, workdirId, onPickWorkdir, workdirMode, onWorkdirModeChange, workdirChoosable = true, teammates, teammateId, sameAsBefore = false, onPickTeammate, models, modelChoices, shortModels, onOpenModelSettings, model, onPickModel,
  effort, onEffortChange, accessMode, accessAsSetUp = false, onAccessModeChange, credentialProviderLabel, credential, onCredentialChange, harnessApplies = false, harnessSurface = null, onHarnessChange,
  connectors, installedPlugins = null, installedPluginsNote = null, pluginSkillCounts = null, plugins = null, onPluginsChange, mode, onModeChange, skillOptions, attach, autoFocus, besideChat = false, openFirst = null,
  around = {}, extra = null, ways = TWO_WAYS, mayDoRefused = null, onOpenChoice,
}: NewSessionComposerProps) {
  const area = useRef<HTMLTextAreaElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const { oneSurface } = useMobileSurface();
  /* On a phone the chat's row has room for one button and Start. */
  const oneButton = oneSurface && besideChat;

  /* One menu at a time: opening another closes the first. On a phone it is the
     open part of the sheet, and `sheet` says whether that is up. */
  const [open, setOpen] = useState<ChoiceId | null>(openFirst === 'login' ? 'dots' : null);
  const [sheet, setSheet] = useState(openFirst === 'login' || (openFirst === 'model' && oneButton));
  /* The model control is its own popover. Each new number opens it. */
  const [modelAsked, askForModel] = useState(0);
  const modelByKey = useRef(false);
  useEffect(() => { if (openFirst === 'model' && !oneButton) askForModel((n) => n + 1); }, [openFirst, oneButton]);
  const [sub, setSub] = useState<SubName | null>(openFirst === 'login' ? 'cred' : null);
  const [connectorsOn, setConnectorsOn] = useState<number | null>(null);
  const close = () => { setOpen(null); setSub(null); setSheet(false); };
  /* Somebody has begun: with a letter, or with Escape in the empty field. It is over when they go somewhere else and left nothing in it. */
  const [begun, setBegun] = useState(openFirst !== null);
  useEffect(() => { if (draft !== '') setBegun(true); }, [draft]);
  useEffect(() => {
    if (!besideChat || !begun || draft !== '') return undefined;
    const left = ({ target }: Event) => { if (target instanceof Element && !card.current?.contains(target) && !target.closest('[role="dialog"], .msheet')) setBegun(false); };
    document.addEventListener('pointerdown', left);
    document.addEventListener('focusin', left);
    return () => { document.removeEventListener('pointerdown', left); document.removeEventListener('focusin', left); };
  }, [besideChat, begun, draft]);
  const toggle = (id: ChoiceId) => { if (open !== id) onOpenChoice?.(id); setOpen((current) => (current === id ? null : id)); setSub(null); };

  /* KEYBOARD (Esc, then a letter — see `launch-keys.ts`). `keysActive`: Esc has
     left the words for the card, and the hint line names the letters only then,
     never for somebody with a mouse or a thumb. `byKey` marks a menu opened from the keyboard, so its options take
     focus and, once it closes, focus comes back to the card instead of
     falling to the page. A pointer-opened menu leaves focus where it was. */
  const [keysActive, setKeysActive] = useState(false);
  const byKey = useRef(false);
  useEffect(() => {
    const root = card.current;
    if (!root || !byKey.current) return;
    if (open !== null) {
      const menu = root.querySelector<HTMLElement>('[role="menu"]');
      if (menu) focusMenuChoice(menu);
      return;
    }
    byKey.current = false;
    // Only when focus fell to the page (the picked option unmounted) — never
    // pull it back from wherever a click outside just put it.
    if (document.activeElement === null || document.activeElement === document.body) root.focus();
  }, [open]);

  /* Escape and outside-pointer dismissal, shared with every other popover in
     the package. Scoped to `open !== null` so Escape is only CONSUMED while a
     menu is actually up. On a phone the sheet has its own. */
  useDismissable(open !== null && !oneSurface, card, close);

  /* THE SECOND ESCAPE LAYER — active only while NO menu is open, so the two
     listeners are mutually exclusive and cannot race. Registered only when a
     host actually passes the request. */
  useEffect(() => {
    if (open !== null || !onDismissRequest) return;
    const onKey = (event: KeyboardEvent) => {
      // The card already used this Escape to leave the prompt for the card.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onDismissRequest();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onDismissRequest]);

  const rich = useRichInput({
    value: draft,
    onChange: onDraftChange,
    areaRef: area,
    triggers: [{
      sigil: '/',
      options: skillOptions,
      onSelect: (option) => ({ insert: skillReference(option.display, option.id) }),
    }],
    attachments: { start: attach, placement: { mode: 'chip' } },
    /* The shared rule (`enterSends.ts`) keeps the IME guard — a create flow
       that misfires mid-word is worse here, because the result is a process
       — and makes Return a newline on a phone, where Start is the button. */
    onSend: () => {
      if (!busy && !refusal && !wait && !(requirePrompt && draft.trim() === '')) onSubmit();
    },
  });
  const attachments = rich.attachments!;
  /* A field that takes the keyboard with words in it goes on behind the last one. */
  useEffect(() => {
    const el = area.current;
    if (autoFocus && el && document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
    // Once, when the box appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const resting = besideChat && !begun && draft === '' && !busy && attachments.staged.length === 0;
  const wordless = requirePrompt && draft.trim() === '';
  const blocked = busy || Boolean(refusal ?? wait) || attachments.blocked || wordless;
  const whyBlocked = busy ? 'It is starting' : refusal ?? wait ?? (attachments.blocked ? 'A file is still on its way' : wordless ? 'Write what it should do first' : null);

  /* ---------------------------------------------------------------- choices */

  const place = workdirs.find((w) => w.id === workdirId) ?? null;
  const placeName = (w: ComposerWorkdir) => (w.id === SCRATCH_OPTION.id ? WORDS.noProject : w.name);
  const autoTeammate = teammates[0] ?? null;
  const teammate = (teammateId ? teammates.find((t) => t.id === teammateId) : null) ?? null;
  const who = teammate ?? (sameAsBefore ? null : autoTeammate);
  const whoName = who?.name ?? (sameAsBefore ? 'The same as before' : 'Nobody yet');
  const way = WAYS[mode] ?? WAYS.worker!;
  const personalLogin = personalModelLogin(model);
  const loadsEnabled = harnessApplies && Boolean(onHarnessChange);
  const pluginsEnabled = loadsEnabled && harnessSurface !== 'inherit' && Boolean(onPluginsChange);
  const otherTool = 'Only Claude Code has this choice, and this model runs on another tool.';
  const togglePlugin = (id: string) => {
    const current = plugins ?? [];
    onPluginsChange?.(current.includes(id) ? current.filter((p) => p !== id) : [...current, id].sort());
  };

  const more = () => (
    <>
      {onTitleChange ? <label className="nsx-name">
        <span>Its name</span>
        <input
          data-testid="nsx-title"
          value={title}
          maxLength={TITLE_MAX}
          disabled={busy}
          /* Safari's AutoFill CONTACT button: a contact card has a (job)
             "title" field, so its heuristic matches this one and overrides
             `autocomplete="off"`. These attributes reduce the match; the
             reliable switch-off is in the CSS (user report 2026-09-07). */
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          name="tm8-hdr-input"
          placeholder={derivedTitle || 'Taken from the first sentence'}
          onChange={(event) => onTitleChange(event.target.value)}
          onClick={(event) => event.stopPropagation()}
        />
      </label> : null}
      <Part id="cred" name={WORDS.login} value={personalLogin ? `Your ${personalLogin} login` : LOGINS.find((l) => l.value === credential)?.short ?? 'Choose for me'} open={sub === 'cred'} onToggle={setSub} testId="nsx-credential-row"
        refused={personalLogin ? `This model works with your own ${personalLogin} login.` : credentialProviderLabel === null ? 'This model’s tool has no login to choose.' : null}>
        {LOGINS.map((l) => <Option key={l.label} on={credential === l.value} name={l.label} means={l.means} press={() => onCredentialChange(l.value)} />)}
      </Part>
      <Part id="mode" name="How it works" value={way[0]} open={sub === 'mode'} onToggle={setSub} testId="nsx-mode-row">
        {ways.map((id) => <Option key={id} on={mode === id} name={WAYS[id]![0]} means={WAYS[id]![1]} press={() => onModeChange(id)} />)}
      </Part>
      {connectors ? (
        <Part id="connectors" name="Connectors" value={connectorsOn === null ? '' : CHAT_WORDS.on(connectorsOn)} open={sub === 'connectors'} onToggle={setSub} testId="nsx-connectors-row">
          <div data-testid="nsx-connectors-menu"><McpPicker {...connectors} onReady={undefined} disabled={busy} /><p className="nsx-note" role="note">The connectors of your own Claude app are not among them. An agent gets the ones that are chosen here.</p></div>
        </Part>
      ) : null}
      <Part id="harness" name="What it loads" value={LOADS.find((o) => o.value === harnessSurface)?.label ?? ''} open={sub === 'harness'} onToggle={setSub} testId="nsx-harness-row" refused={loadsEnabled ? null : otherTool}>
        {LOADS.map((o) => <Option key={o.label} on={harnessSurface === o.value} name={o.label} means={o.hint} press={() => onHarnessChange?.(o.value)} />)}
      </Part>
      <Part id="plugins" name="Plugins" value={harnessSurface === 'inherit' ? 'All' : plugins === null ? 'The teammate’s' : plugins.length === 0 ? 'None' : String(plugins.length)} open={sub === 'plugins'} onToggle={setSub}
        testId="nsx-plugins-row" refused={pluginsEnabled ? null : loadsEnabled ? 'It loads everything that is installed already.' : otherTool}>
        <div data-testid="nsx-plugins-menu">
          <Option on={plugins === null} name="The teammate’s" means="Its own list, and what its skills need." press={() => onPluginsChange?.(null)} />
          {(installedPlugins ?? []).map((id) => {
            const [name, from] = id.split('@');
            const skills = pluginSkillCounts?.[id] ?? 0;
            return (
              <Option key={id} many on={plugins?.includes(id) === true} name={name ?? id} means={[from, skills > 0 ? `${skills} skill${skills === 1 ? '' : 's'}` : null].filter(Boolean).join(', ')} testId={`nsx-plugin-${id}`}
                press={() => togglePlugin(id)} />
            );
          })}
          {installedPluginsNote ? <p className="nsx-note" role="note">{installedPluginsNote}</p> : null}
        </div>
      </Part>
    </>
  );

  const choices: Choice[] = [
    {
      id: 'team', name: WORDS.whoDoesIt, value: whoName, testId: 'nsx-team', menuTestId: 'nsx-team-menu', key: LAUNCH_KEYS.teammate,
      options: (done) => (
        <>
          {sameAsBefore ? <Option on={teammateId === null} name="The same as before" means="Each job keeps its teammate." press={() => { onPickTeammate(null); done(); }} />
            : <Option on={teammateId === null} name="Choose for me" means={autoTeammate ? `Now ${autoTeammate.name}, who worked last` : 'There is no teammate here yet.'} press={() => { onPickTeammate(null); done(); }} />}
          {teammates.map((t) => (
            <Option key={t.id} on={teammateId === t.id} name={t.name} means={t.owner ? `${t.owner}’s` : null} lead={<Avatar actorId={t.id} provenance="agent" label={t.name} initials={t.initial} size={22} />}
              press={() => { onPickTeammate(t.id); done(); }} />
          ))}
        </>
      ),
    },
    {
      id: 'workdir', name: 'Project', value: place ? placeName(place) : 'Choose a project', testId: 'nsx-workdir', menuTestId: 'nsx-workdir-menu', key: LAUNCH_KEYS.workdir,
      options: (done) => workdirs.map((w) => (
        <Option key={w.id} on={w.id === workdirId} name={placeName(w)} means={w.id === SCRATCH_OPTION.id ? 'An empty folder of its own.' : w.detail} refused={w.disabledReason} press={() => { onPickWorkdir(w.id); done(); }} />
      )),
    },
    ...(workdirChoosable ? [{
      id: 'copy' as const, name: 'Where in the project', value: COPY[workdirMode][0], testId: 'nsx-copy', menuTestId: 'nsx-copy-menu', key: LAUNCH_KEYS.worktree,
      options: (done: () => void) => (['worktree', 'project'] as const).map((id) => <Option key={id} on={workdirMode === id} name={COPY[id][1]} means={COPY[id][2]} press={() => { onWorkdirModeChange(id); done(); }} />),
    }] : []),
    {
      id: 'perm', name: WORDS.mayDo, value: mayDoRefused ? MAY_DO.fullAccess[0] : accessMode ? MAY_DO[accessMode][0] : AS_SET_UP[0], testId: 'nsx-perm', menuTestId: 'nsx-perm-menu', key: LAUNCH_KEYS.permission, refused: mayDoRefused,
      options: (done) => (
        <>
          {accessAsSetUp ? <Option on={accessMode === null} name={AS_SET_UP[0]} means={AS_SET_UP[1]} press={() => { onAccessModeChange(null); done(); }} /> : null}
          {MAY_DO_OPTIONS.map((id) => <Option key={id} on={accessMode === id} name={MAY_DO[id][0]} means={MAY_DO[id][1]} press={() => { onAccessModeChange(id); done(); }} />)}
        </>
      ),
    },
    ...(extra ? [extra] : []),
    { id: 'dots', name: 'More', value: 'More', testId: 'nsx-dots', menuTestId: 'nsx-dots-menu', key: LAUNCH_KEYS.options, options: more },
  ];
  const inside = (choice: Choice, done: () => void) => <>{around[choice.id]?.top}{choice.options(done)}{around[choice.id]?.foot?.(done)}</>;

  const openByKey = (id: ChoiceId) => {
    if (!choices.some((choice) => choice.id === id && !choice.refused)) return;
    byKey.current = true;
    toggle(id);
  };

  const onCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const consume = () => { event.preventDefault(); event.stopPropagation(); };
    /* In the prompt or the title, only Escape is ours: it leaves the field for
       the card. Every other key is typing. A popover the field owns (the skill
       picker) takes its Escape first and prevents it, which the guard above
       respects. */
    if (isTextField(event.target)) {
      if (event.key === 'Escape') { consume(); setKeysActive(true); setBegun(true); card.current?.focus(); }
      return;
    }
    if (open !== null && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const menu = card.current?.querySelector<HTMLElement>('[role="menu"]');
      if (menu) { consume(); moveMenuFocus(menu, event.key === 'ArrowDown' ? 1 : -1); }
      return;
    }
    /* Escape with a menu up never gets here (`useDismissable` takes it at
       capture). With none up, a popup host's own listener dismisses the card;
       the full-screen card hands focus back to the page, where the app's
       single-key shortcuts live. */
    if (event.key === 'Escape') {
      if (onDismissRequest) return;
      consume();
      card.current?.blur();
      if (draft === '') setBegun(false);
      return;
    }
    if (busy) return;
    // Enter on a control activates THAT control; on the card itself it starts.
    if (event.key === 'Enter') {
      if (event.target !== card.current) return;
      consume();
      if (!blocked) onSubmit();
      return;
    }
    const action = launchActionFor(event.key);
    if (action === null) return;
    consume();
    switch (action) {
      case 'model': case 'effort': close(); modelByKey.current = true; askForModel((n) => n + 1); break;
      case 'permission': openByKey('perm'); break;
      case 'teammate': openByKey('team'); break;
      case 'workdir': openByKey('workdir'); break;
      case 'options': openByKey('dots'); break;
      case 'worktree': openByKey('copy'); break;
      case 'prompt': close(); area.current?.focus(); break;
    }
  };

  const start = (
    <Button look="primary" className="nsx-start" data-testid="nsx-send" refused={blocked ? whyBlocked : null} onClick={(event) => { event.stopPropagation(); onSubmit(); }}>
      {busy ? 'Starting…' : 'Start'}
    </Button>
  );
  const shown = choices.find((choice) => choice.id === open) ?? null;
  const labelOf = (id: string) => modelChoices?.find((choice) => choice.id === id)?.label ?? models.find((entry) => entry.model === id)?.label ?? null;
  const modelControl = (
    <ModelEffortPicker label="Model" testId="nsx-model" className="nsx-model" models={models} choices={modelChoices ?? models.map((entry) => ({ id: entry.model, label: entry.label }))} short={shortModels} value={model ?? ''}
      onChange={(id) => {
        onPickModel(id);
        // Whoever came by a letter is back on the card, where Enter starts.
        if (modelByKey.current) card.current?.focus();
        modelByKey.current = false;
      }}
      effort={effort} onEffortChange={onEffortChange} request={modelAsked} onOpenSettings={onOpenModelSettings} disabled={busy} />
  );

  const chips = <AttachmentChips attachments={attachments} testId="nsx-attachments" />;
  const field = (
    <>
      <textarea
        ref={area}
        value={draft}
        aria-label="What it should do"
        aria-describedby={!resting && (refusal || notice || answer) ? 'nsx-refusal' : undefined}
        disabled={busy}
        autoFocus={autoFocus}
        placeholder={promptPlaceholder}
        /* The chat's card makes the field as high as its words. */
        rows={besideChat ? 1 : 4}
        {...rich.areaProps}
      />
      <TriggerPopover
        popover={rich.popover}
        label="Available skills"
        renderOption={(option) => (
          <>
            <span className="ri-popover__name">{`/${option.display}`}</span>
            {option.meta ? <span className="ri-popover__meta">{option.meta}</span> : null}
          </>
        )}
        emptyText="No matching skills"
        testId="nsx-skill-picker"
      />
    </>
  );
  const row = oneSurface ? (
    <>
      {oneButton ? null : modelControl}
      {resting ? null : (
        <button type="button" className="nsx-choice nsx-choice--all" data-testid="nsx-choices" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => { setSheet(true); setOpen(null); setSub(null); }}>
          <span>{[oneButton && model ? labelOf(model) : null, whoName, place ? placeName(place) : null].filter(Boolean).join(', ')}</span>
          <VectorIcon paths={CARET} size={14} />
        </button>
      )}
      {start}
    </>
  ) : (
    <>
      {resting ? null : (
        <div className="nsx-choices">
          {modelControl}
          {choices.map((choice) => (
            <div key={choice.id} className="nsx-anchor">
              <button
                type="button"
                className="nsx-choice"
                data-testid={choice.testId}
                aria-keyshortcuts={choice.key}
                aria-haspopup="menu"
                aria-expanded={open === choice.id}
                aria-disabled={choice.refused ? true : undefined}
                aria-label={choice.id === 'dots' ? 'More choices' : `${choice.name}: ${choice.value}`}
                title={choice.refused ?? (choice.id === 'dots' ? undefined : choice.name)}
                onClick={(event) => { event.stopPropagation(); if (!choice.refused) toggle(choice.id); }}
              >
                <span>{choice.value}</span>
                <VectorIcon paths={CARET} size={12} />
              </button>
              {shown?.id === choice.id ? <Menu choice={choice}>{inside(choice, close)}</Menu> : null}
            </div>
          ))}
        </div>
      )}
      {start}
    </>
  );

  return (
    <div className="nsx-composer-wrap" data-surface={oneSurface ? 'phone' : undefined}>
      {/* Draws nothing. The list is there only while its row is open, and Start has to know at any time whether a pick can be sent. */}
      {connectors ? <McpPicker {...connectors} headless onCount={setConnectorsOn} /> : null}
      {/* A press on the empty box closes its menus. Not a keyboard surface: Escape does the same job. */}
      <div
        className={besideChat ? 'nsx-beside' : 'nsx-composer'}
        data-busy={busy || undefined}
        data-rest={resting || undefined}
        ref={card}
        onClick={() => { if (!oneSurface) close(); }}
        /* Focusable but not a tab stop: Esc from the prompt lands here, and
           the card's letters work from here (see `onCardKeyDown`). */
        tabIndex={-1}
        role="group"
        aria-label={WORDS.startAgent}
        data-testid="nsx-card"
        onKeyDown={onCardKeyDown}
        onFocus={(event) => { if (isTextField(event.target)) setKeysActive(false); }}
        onPointerDown={() => setKeysActive(false)}
        onBlur={(event) => {
          if (!card.current?.contains(event.relatedTarget as Node | null)) setKeysActive(false);
        }}
      >
        {besideChat ? <ComposerCard className="tch-composer" draft={draft} above={chips} field={field} foot={row} />
          : <>{chips}<div className="ri-host">{field}</div><div className="nsx-foot">{row}</div></>}
      </div>

      {oneSurface && sheet ? (
        <MobileSheet title="Choices" size="content" onDismiss={close} testId="nsx-sheet">
          <div className="nsx-sheet">
            {oneButton ? (
              <div className="nsx-sheet__part">
                <div className="nsx-sheet__name"><span>Model</span>{modelControl}</div>
                <div role="menu" aria-label="Model" data-testid="nsx-model-few">
                  {(shortModels ?? []).map(({ model: id, defaultOf }) => (
                    <Option key={id} on={id === model} name={labelOf(id) ?? 'A model without a name'} means={defaultOf ? `${defaultOf}’s default` : null} refused={modelChoices?.find((choice) => choice.id === id)?.disabledReason}
                      testId={`nsx-few-${id}`} press={() => { onPickModel(id); close(); }} />
                  ))}
                </div>
              </div>
            ) : null}
            {choices.map((choice) => (
              <div key={choice.id} className="nsx-sheet__part">
                <button type="button" className="nsx-sheet__name" aria-expanded={open === choice.id} aria-disabled={choice.refused ? true : undefined} title={choice.refused ?? undefined} data-testid={choice.testId}
                  onClick={() => { if (!choice.refused) toggle(choice.id); }}>
                  <span>{choice.name}</span><span>{choice.id === 'dots' ? '' : choice.refused ?? choice.value}</span>
                </button>
                {open === choice.id ? <div role="menu" aria-label={choice.name} data-testid={choice.menuTestId}>{inside(choice, choice.id === 'dots' ? () => undefined : close)}</div> : null}
              </div>
            ))}
          </div>
        </MobileSheet>
      ) : null}

      {/* The card's letters, named only while they work. A touch screen has no such keys. */}
      {keysActive && !oneSurface ? (
        <p className="nsx-keys" data-testid="nsx-keys" aria-hidden="true">
          {LAUNCH_HINTS.map((hint) => <span key={hint.label} className="nsx-keys__hint"><kbd>{hint.key}</kbd> {hint.label}</span>)}
        </p>
      ) : null}

      {resting ? null : answer ? <div className="nsx-answer" id="nsx-refusal">{answer}</div>
        : (refusal ?? notice) ? <p className="nsx-refusal" id="nsx-refusal" role="alert">{refusal ?? notice}</p> : null}
      {!resting && who?.modelNote && model === who.model ? <p className="nsx-note" role="note" data-testid="launch-model-note">{who.modelNote}</p> : null}
    </div>
  );
}

/** Between what a menu here can stand: the page's own scroller ends under the header, and what reaches past its top cannot be scrolled to. */
function edgesAround(menu: Element): { top: number; bottom: number } {
  for (let at = menu.parentElement; at; at = at.parentElement) {
    if (!['', 'visible'].includes(getComputedStyle(at).overflowY)) {
      const { top, bottom } = at.getBoundingClientRect();
      return { top: Math.max(0, top), bottom: Math.min(window.innerHeight, bottom) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

/** The answers to one question, above or below its button: wherever there is more room. */
function Menu({ choice, children }: { choice: Choice; children: ReactNode }) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ side: 'up' | 'down'; room: number; end: boolean } | null>(null);
  useLayoutEffect(() => {
    const anchor = menu.current?.parentElement?.getBoundingClientRect();
    if (!anchor) return;
    const edge = edgesAround(menu.current!);
    const [above, below] = [anchor.top - edge.top, edge.bottom - anchor.bottom];
    const down = below >= Math.min(480, above);
    setAt({ side: down ? 'down' : 'up', room: (down ? below : above) - 24, end: anchor.left + 340 > window.innerWidth });
  }, []);
  return (
    <div ref={menu} className="nsx-menu" data-side={at?.side ?? 'down'} data-end={at?.end || undefined} style={at ? { maxHeight: Math.min(560, at.room) } : undefined} role="menu" aria-label={choice.name} data-testid={choice.menuTestId}
      onClick={(event) => event.stopPropagation()}>
      {choice.id === 'dots' ? null : <p className="nsx-menu__name">{choice.name}</p>}
      {children}
    </div>
  );
}

/** One of the things behind "More": what holds now, and its answers under it when it is pressed. */
export function Part({ id, name, value, open, onToggle, refused, testId, children }: {
  id: SubName; name: string; value: string; open: boolean; onToggle(next: (current: SubName | null) => SubName | null): void; refused?: string | null; testId: string; children: ReactNode;
}) {
  return (
    <>
      <button type="button" className="nsx-part" aria-expanded={open} aria-disabled={refused ? true : undefined} title={refused ?? undefined} data-testid={testId}
        onClick={(event) => { event.stopPropagation(); if (!refused) onToggle((current) => (current === id ? null : id)); }}>
        <span>{name}</span><span className="nsx-part__value">{value}<VectorIcon paths={CARET} size={12} /></span>
      </button>
      {open && !refused ? <div className="nsx-part__in">{children}</div> : null}
    </>
  );
}

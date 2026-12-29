/**
 * NEW: everything a person can make, behind one button with a word, on every screen.
 *
 * It holds what stood in three places before: five buttons without words over the list, four on the start screen, and
 * the dotted "+" of the list. What can be made comes from `NEW_KINDS`, which the `n` keys and Search read too. A
 * terminal is not an entry, so it is a row of its own: it asks which project's folder to open in.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AGENT_TYPE, getKind, KindIcon, SURFACE_ART, typeWords, WORDS } from '../../domain';
import { NEW_KINDS } from '../../keyboard';
import { VectorIcon } from '../../kit';
import { useDismissable } from '../../panels/useDismissable';
import { useSessionStart } from '../../views/useSessionStart';
import { getKindAdapter } from '../adapters/registry';
import type { KindId } from '../runtime/types';
import { useShellFrame } from './context';
import './frame.css';

const PLUS_ART = ['M8 3.25v9.5', 'M3.25 8h9.5'];
/** The first of `NEW_KINDS`, above the line: what is made every day. */
const EVERY_DAY = 5;

/** A project a terminal can open in. */
interface TerminalProject {
  id: string;
  name: string;
  folder: string;
  refused: string | null;
}

export function NewMenu() {
  const { gate, spaceId, createKind, openEntity } = useShellFrame();
  const [open, setOpen] = useState<'menu' | 'terminal' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(null), []);
  useDismissable(open !== null, [button, menu], close);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const { data, onNotice } = gate;
  const terminal = useSessionStart({
    spaceId: spaceId as never,
    seam: data?.seam,
    reconcileCommand: data?.reconcileCommand,
    onOpen: (id) => openEntity(AGENT_TYPE, id),
    onError: (_verb, error) => onNotice({
      id: 'new-terminal', tone: 'error', title: 'The terminal could not be started',
      body: `The server said: ${String((error as { message?: string })?.message ?? error)}`, ttlMs: 8000,
    }),
  });
  const projects: TerminalProject[] = (data?.launch?.projects ?? []).filter((project) => !project.scratch).map((project) => ({
    id: project.id,
    name: project.name,
    folder: project.detail.replace(/^trusted · /, ''),
    refused: project.trusted ? null : 'Not trusted yet. An admin can allow it in Settings.',
  }));

  const walk = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    rows[(at + step + rows.length) % rows.length]?.focus();
  };
  const make = (kind: string) => {
    close();
    createKind(kind);
  };
  const openTerminal = (project: string | null) => {
    close();
    terminal.startTerminal(project);
  };

  const entries = NEW_KINDS.filter((entry) => getKindAdapter(entry.kind as KindId).creatable === true);
  const row = (entry: (typeof NEW_KINDS)[number]) => (
    <Item key={entry.kind} icon={<KindIcon kind={entry.kind} size={16} />} word={typeWords(getKind(entry.kind)).one} keys={`n ${entry.key}`} onPick={() => make(entry.kind)} testId={`new-${entry.kind}`} />
  );

  return (
    <div className="fr-new">
      <button
        ref={button}
        type="button"
        className="fr-tool"
        aria-haspopup="menu"
        aria-expanded={open !== null}
        data-testid="new-button"
        onClick={() => setOpen((was) => (was ? null : 'menu'))}
      >
        <VectorIcon paths={PLUS_ART} size={16} strokeWidth={1.6} />
        {WORDS.new}
      </button>
      {open === 'menu' ? (
        <div ref={menu} className="fr-menu" role="menu" aria-label={WORDS.new} data-testid="new-menu" onKeyDown={walk}>
          {entries.slice(0, EVERY_DAY).map(row)}
          <Item
            icon={<VectorIcon paths={SURFACE_ART.terminal} size={16} />}
            word="Terminal"
            refused={terminal.onAction ? null : 'There is no server here to open one on'}
            onPick={() => setOpen('terminal')}
            testId="new-terminal"
          />
          <hr className="fr-menu__rule" />
          {entries.slice(EVERY_DAY).map(row)}
        </div>
      ) : null}
      {open === 'terminal' ? (
        <div ref={menu} className="fr-menu" role="menu" aria-label="Open a terminal in" data-testid="new-terminal-menu" onKeyDown={walk}>
          <p className="fr-menu__head">Open a terminal in</p>
          {projects.map((project) => (
            <Item key={project.id} word={project.name} note={project.refused ?? project.folder} refused={project.refused} onPick={() => openTerminal(project.id)} testId={`new-terminal-${project.id}`} />
          ))}
          <Item word={WORDS.noProject} note="An empty folder of its own" onPick={() => openTerminal(null)} testId="new-terminal-none" />
        </div>
      ) : null}
    </div>
  );
}

function Item({ icon, word, note, keys, refused, onPick, testId }: {
  icon?: ReactNode;
  word: string;
  note?: string;
  keys?: string;
  refused?: string | null;
  onPick(): void;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="fr-menu__row"
      aria-disabled={refused ? true : undefined}
      aria-keyshortcuts={keys}
      title={refused ?? undefined}
      data-testid={testId}
      onClick={() => {
        if (!refused) onPick();
      }}
    >
      {icon}
      <span className="fr-menu__words">
        {word}
        {note ? <span className="fr-menu__note">{note}</span> : null}
      </span>
      {keys ? <kbd className="fr-keys" aria-hidden>{keys}</kbd> : null}
    </button>
  );
}

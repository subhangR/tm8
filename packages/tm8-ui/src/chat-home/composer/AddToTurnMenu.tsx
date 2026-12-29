/**
 * ＋: WHAT GOES WITH THE NEXT MESSAGE. A file or a picture, something from this
 * space, a skill; and the connectors this chat may use.
 *
 * Everything picked here really reaches the agent. A file is stored and put on the
 * message; an entry and a skill are named in it (`references.ts`), and stand above
 * the field until it is sent. The menu used to have ticks for skills that were never
 * sent, and a row "Reference entity" that could not be pressed.
 *
 * On a phone the box holds only the field and its one row (chat v2 mockup 01a14cba),
 * so what goes with the message is listed here, on top, and ＋ carries its number.
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { KindIcon } from '../../domain';
import type { TriggerOption } from '../../rich-input';
import { useMobileSurface } from '../../mobile';
import { EntryPicker } from '../EntryPicker';
import { CHAT_WORDS } from '../words';
import { ComposerIcon } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';
import './menu-rows.css';

/** One thing that goes with the message. */
export interface AttachedItem {
  key: string;
  icon: ReactNode;
  name: string;
  /** What it is, or how far it is: "Picture, 412 KB", "Uploading", why it failed. */
  meta: string;
  failed?: boolean;
  onRemove: () => void;
  onRetry?: () => void;
}

export interface AddToTurnMenuProps {
  /** Absent ⇒ this place cannot take files, and does not offer them. */
  onChooseFiles?: ((files: FileList) => void) | undefined;
  /** Finds entries of this space by their title. Absent ⇒ not offered. */
  search?: ((text: string) => Promise<readonly EntitySummary[]>) | undefined;
  onAddEntry?: (entry: EntitySummary) => void;
  skills?: readonly TriggerOption[] | undefined;
  onAddSkill?: (skill: TriggerOption) => void;
  /** Goes with the message already: not offered a second time. */
  has?: (id: string) => boolean;
  /** The connectors of this chat: how many are on, and the list behind it. */
  connectors?: { value: string; list: ReactNode } | undefined;
  /** What goes with the message; listed and counted here on a phone only. */
  attached?: readonly AttachedItem[];
  testId?: string;
}

type View = 'all' | 'entry' | 'skills' | 'connectors';

const VIEW_WORDS: Readonly<Record<View, string>> = {
  all: CHAT_WORDS.add, entry: CHAT_WORDS.fromThisSpace, skills: CHAT_WORDS.skills, connectors: CHAT_WORDS.connectors,
};

export function AddToTurnMenu({
  onChooseFiles, search, onAddEntry, skills, onAddSkill, has = () => false, connectors, attached = [], testId = 'tch-add',
}: AddToTurnMenuProps) {
  const { oneSurface: phone } = useMobileSurface();
  const [view, setView] = useState<View>('all');
  const choose = (accept: string | undefined, close: () => void) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (accept) input.accept = accept;
    input.onchange = () => {
      if (input.files?.length) onChooseFiles?.(input.files);
      close();
    };
    input.click();
  };
  return (
    <ComposerPopover
      label={CHAT_WORDS.addToMessage}
      heading={VIEW_WORDS[view]}
      testId={testId}
      badge={phone ? attached.length : 0}
      title={CHAT_WORDS.addToMessage}
      menuWidth={320}
      menuHeight={view === 'all' ? 220 : 420}
      fitViewport
      className="tch-attach"
      onClosed={() => setView('all')}
      trigger={<ComposerIcon name="plus" />}
    >
      {(close) => (
        <div data-testid={`${testId}-${view}`}>
          {phone && attached.length > 0 ? <Attached items={attached} /> : null}
          {view === 'all' ? (
            <>
              {onChooseFiles && phone ? <AddRow icon={<ComposerIcon name="picture" />} label={CHAT_WORDS.picture} testId={`${testId}-image`} onPress={() => choose('image/*', close)} /> : null}
              {onChooseFiles ? <AddRow icon={<KindIcon kind="file" size={16} />} label={phone ? CHAT_WORDS.file : CHAT_WORDS.fileOrPicture} testId={`${testId}-file`} onPress={() => choose(undefined, close)} /> : null}
              {search && onAddEntry ? <AddRow icon={<ComposerIcon name="search" />} label={CHAT_WORDS.fromThisSpace} testId={`${testId}-entry`} onPress={() => setView('entry')} more /> : null}
              {skills && onAddSkill ? <AddRow icon={<KindIcon kind="skill" size={16} />} label={CHAT_WORDS.skill} testId={`${testId}-skills`} onPress={() => setView('skills')} more /> : null}
              {connectors ? <AddRow icon={<ComposerIcon name="plug" />} label={CHAT_WORDS.connectors} value={connectors.value} testId={`${testId}-connectors`} onPress={() => setView('connectors')} more /> : null}
            </>
          ) : (
            <>
              <button type="button" className="tch-menu__back" data-testid={`${testId}-back`} onClick={() => setView('all')}>
                <ComposerIcon name="chevronLeft" />
                {phone ? CHAT_WORDS.add : VIEW_WORDS[view]}
              </button>
              {view === 'entry' && search ? (
                <EntryPicker testId={`${testId}-find`} search={search} taken={(entry) => has(entry.id)} onPick={(entry) => { onAddEntry?.(entry); close(); }} />
              ) : view === 'skills' && skills ? (
                <SkillList skills={skills} has={has} testId={testId} onPick={(skill) => { onAddSkill?.(skill); close(); }} />
              ) : view === 'connectors' ? connectors?.list : null}
            </>
          )}
        </div>
      )}
    </ComposerPopover>
  );
}

function AddRow({ icon, label, value, onPress, more = false, testId }: {
  icon: ReactNode;
  label: string;
  value?: string;
  onPress: () => void;
  /** Leads to a page of its own. */
  more?: boolean;
  testId: string;
}) {
  return (
    <button type="button" className="tch-choice" data-testid={testId} onClick={onPress}>
      <span className="tch-choice__icon" aria-hidden="true">{icon}</span>
      <span className="tch-choice__text"><span className="tch-choice__name">{label}</span></span>
      {value ? <span className="tch-choice__hint">{value}</span> : null}
      {more ? <ComposerIcon name="chevronRight" size={14} /> : null}
    </button>
  );
}

/** Past this many skills the list grows a search field. */
const SEARCH_AT = 6;

function SkillList({ skills, has, onPick, testId }: {
  skills: readonly TriggerOption[];
  has: (id: string) => boolean;
  onPick: (skill: TriggerOption) => void;
  testId: string;
}) {
  const { oneSurface: phone } = useMobileSurface();
  const [query, setQuery] = useState('');
  const found = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/);
    return skills.filter((skill) => {
      const text = `${skill.display} ${skill.meta ?? ''}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    });
  }, [skills, query]);
  if (skills.length === 0) return <p className="tch-menu__note">{CHAT_WORDS.noSkills}</p>;
  return (
    <>
      {skills.length > SEARCH_AT ? (
        <input
          type="search"
          className="tch-find__field"
          autoFocus={!phone}
          placeholder={CHAT_WORDS.findSkill}
          aria-label={CHAT_WORDS.findSkill}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <div className="tch-choices">
        {found.map((skill) => {
          const there = has(skill.id);
          return (
            <button
              key={skill.id}
              type="button"
              className="tch-choice"
              data-two={skill.meta ? true : undefined}
              data-testid={`${testId}-skill-${skill.id}`}
              aria-disabled={there || undefined}
              onClick={() => { if (!there) onPick(skill); }}
            >
              <span className="tch-choice__text">
                <span className="tch-choice__name">{skill.display}</span>
                {skill.meta ? <span className="tch-choice__hint">{skill.meta}</span> : null}
              </span>
              {there ? <ComposerIcon name="check" /> : null}
            </button>
          );
        })}
        {found.length === 0 ? <p className="tch-menu__note" role="status">{CHAT_WORDS.nothingFound}</p> : null}
      </div>
    </>
  );
}

function Attached({ items }: { items: readonly AttachedItem[] }) {
  return (
    <section className="tch-goes" aria-label={CHAT_WORDS.goesWithIt}>
      <h3 className="tch-menu__heading">{CHAT_WORDS.goesWithIt}</h3>
      <ul aria-live="polite">
        {items.map((item) => (
          <li key={item.key} className="tch-goes__item" data-failed={item.failed || undefined}>
            <span className="tch-choice__icon" aria-hidden="true">{item.icon}</span>
            <span className="tch-choice__text">
              <span className="tch-choice__name">{item.name}</span>
              <span className="tch-choice__hint" role={item.failed ? 'alert' : undefined}>{item.meta}</span>
            </span>
            {item.onRetry ? <button type="button" className="tch-goes__again" onClick={item.onRetry}>{CHAT_WORDS.tryAgain}</button> : null}
            <button type="button" className="tch-iconbtn" onClick={item.onRemove} aria-label={CHAT_WORDS.removeNamed(item.name)}>
              <ComposerIcon name="close" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

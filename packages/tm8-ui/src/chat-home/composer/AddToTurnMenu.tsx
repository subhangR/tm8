/**
 * ＋ — "ADD TO THIS TURN": what the turn can DRAW ON.
 *
 * The admission test for a row here: does it change what the turn can draw
 * on? Attachments are content in; skills are behaviour packs; MCPs are tool
 * servers. Anything that changes how the turn BEHAVES is a setting and lives
 * in the row or the rail, not here.
 *
 * Two temporalities, split by a rule: the top section is ONE-SHOT and makes
 * pills; the bottom is STICKY and shows as checked. Active state never lives
 * only inside the closed menu — the host draws enabled skills as pills beside
 * the ＋ and this trigger carries their count.
 *
 * ON THE PHONE IT IS THE ＋ SHEET (chat v2 mockup 01a14cba): the card holds
 * only the field and the foot, so everything that rides along with this
 * message — staged files, enabled skills, entity refs — is listed at the top of
 * the sheet as "Attached to this message · N" with a ✕ each, and ＋ carries N.
 * Under it, the Add grid; Skill / Team / Connectors open their list in place.
 *
 * ON THE DESKTOP it is a short list (`AddMenu`): skills and plugins open on a
 * page of their own. What a chat cannot take is left out rather than drawn
 * dead; plugins refused for THIS chat stay, with the reason.
 */
import { useState, type ChangeEvent, type ReactNode } from 'react';
import type { TriggerOption } from '../../rich-input';
import { useMobileSurface } from '../../mobile';
import { displayName } from '../../mcp/app-card';
import { ComposerIcon, type ComposerIconName } from './ComposerIcons';
import { ComposerPopover } from './ComposerPopover';

/** One row of the phone sheet's "Attached to this message" list. */
export interface AttachedItem {
  key: string;
  /** A glyph for what it is (file, image, skill, entity) — decorative. */
  icon: string;
  name: string;
  /** "image · 412 KB", "skill", "uploading…", a failure's reason. */
  meta: string;
  /** Drawn in the alert colour: a failed upload. */
  failed?: boolean;
  removeLabel: string;
  onRemove: () => void;
  onRetry?: () => void;
}

export interface AddToTurnMenuProps {
  /** Present ⇒ the file rows are live. */
  onChooseFiles?: (files: FileList) => void;
  skillOptions?: readonly TriggerOption[];
  enabledSkills: readonly string[];
  onToggleSkill: (id: string) => void;
  /** Opens the typed `/` picker, for a roster too long to check one by one. */
  onBrowseSkills?: () => void;
  disabled?: boolean;
  testId?: string;
  /** One more section, folded under `extraLabel` (the compact composer's Coordinator team). */
  extra?: ReactNode;
  extraLabel?: string;
  /** Present ⇒ the connectors picker (or its load failure) in place of the no-catalog note. */
  connectors?: ReactNode;
  /**
   * The connectors row is PRESENT and REFUSED, with this as the reason (G13's
   * Codex lane, a Space-link chat). Distinct from `connectors` being absent,
   * which means this surface has no catalog at all: "not available for Codex
   * chats yet" and "this node exposes no MCP catalog" are different facts and
   * the menu must not render one as the other.
   */
  connectorsReason?: string;
  /**
   * Phone only: everything riding with this message. The card draws none of
   * it there, so this list is where it is seen and removed, and its length is
   * the badge on ＋. Ignored off the phone, where the host draws its chips.
   */
  attached?: readonly AttachedItem[];
}

type SheetView = 'add' | 'skills' | 'team' | 'connectors';

export function AddToTurnMenu({
  onChooseFiles,
  skillOptions,
  enabledSkills,
  onToggleSkill,
  onBrowseSkills,
  disabled = false,
  testId = 'tch-add',
  extra,
  extraLabel,
  connectors,
  connectorsReason,
  attached = [],
}: AddToTurnMenuProps) {
  const { oneSurface: phone } = useMobileSurface();
  const filesReason = 'uploading isn’t wired on this surface — this chat was mounted without an attachment port';
  const pick = (accept: string | undefined, close: () => void) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (accept) input.accept = accept;
    input.onchange = (event) => {
      const files = (event.target as HTMLInputElement).files;
      if (files && files.length) onChooseFiles?.(files);
      close();
    };
    input.click();
  };
  return (
    <ComposerPopover
      label="Add to this turn"
      testId={testId}
      badge={phone ? attached.length : enabledSkills.length}
      disabled={disabled}
      title="add to this turn — files, images, skills"
      menuWidth={extra ? 380 : 340}
      menuHeight={extra ? 520 : 440}
      fitViewport
      className="tch-attach"
      trigger={<ComposerIcon name="plus" />}
    >
      {(close) => phone ? (
        <AddSheet
          testId={testId}
          attached={attached}
          onPhoto={onChooseFiles ? () => pick('image/*', close) : undefined}
          onFile={onChooseFiles ? () => pick(undefined, close) : undefined}
          filesReason={filesReason}
          skills={
            <SkillChecks
              testId={testId}
              skillOptions={skillOptions}
              enabledSkills={enabledSkills}
              onToggleSkill={onToggleSkill}
              onBrowseSkills={onBrowseSkills ? () => { close(); onBrowseSkills(); } : undefined}
            />
          }
          team={extra}
          teamLabel={extraLabel}
          connectors={connectors}
          {...(connectorsReason ? { connectorsReason } : {})}
        />
      ) : (
        <AddMenu
          testId={testId}
          onFile={onChooseFiles ? () => pick(undefined, close) : undefined}
          onImage={onChooseFiles ? () => pick('image/*', close) : undefined}
          filesReason={filesReason}
          skillsOn={enabledSkills.length}
          skills={
            <SkillChecks
              testId={testId}
              skillOptions={skillOptions}
              enabledSkills={enabledSkills}
              onToggleSkill={onToggleSkill}
              onBrowseSkills={onBrowseSkills ? () => { close(); onBrowseSkills(); } : undefined}
            />
          }
          team={extra}
          teamLabel={extraLabel}
          connectors={connectors}
          {...(connectorsReason ? { connectorsReason } : {})}
        />
      )}
    </ComposerPopover>
  );
}

/** The desktop menu: a short list, and each longer choice on a page of its own with a way back. */
function AddMenu({ testId, onFile, onImage, filesReason, skillsOn, skills, team, teamLabel, connectors, connectorsReason }: {
  testId: string;
  onFile: (() => void) | undefined;
  onImage: (() => void) | undefined;
  filesReason: string;
  skillsOn: number;
  skills: ReactNode;
  team: ReactNode | undefined;
  teamLabel: string | undefined;
  connectors: ReactNode | undefined;
  connectorsReason?: string;
}) {
  const [view, setView] = useState<SheetView>('add');
  const page = view === 'skills' ? { title: 'Skills', body: skills }
    : view === 'team' && team ? { title: teamLabel ?? 'Team', body: team }
    : view === 'connectors' && connectors ? { title: 'Plugins', body: connectors } : null;
  if (page) {
    return (
      <div className="tch-addmenu" data-testid={`${testId}-view-${view}`}>
        <button type="button" className="tch-addmenu__back" autoFocus aria-label={`Back from ${page.title}`} onClick={() => setView('add')}>
          <ComposerIcon name="chevronLeft" /> {page.title}
        </button>
        {page.body}
      </div>
    );
  }
  const row = (key: string, icon: ComposerIconName, title: string, line: string, onClick: (() => void) | undefined, opens = false) => (
    <button
      type="button"
      className="tch-addmenu__row"
      data-testid={`${testId}-${key}`}
      aria-label={title}
      aria-description={line}
      aria-disabled={onClick ? undefined : true}
      title={onClick ? undefined : line}
      onClick={() => onClick?.()}
    >
      <span className="tch-addmenu__icon"><ComposerIcon name={icon} /></span>
      <span className="tch-addmenu__text"><b>{title}</b><small>{line}</small></span>
      {opens ? <ComposerIcon name="chevronRight" /> : null}
    </button>
  );
  return (
    <div className="tch-addmenu">
      {row('file', 'file', 'Attach a file', onFile ? 'From your computer' : filesReason, onFile)}
      {row('image', 'image', 'Add an image', onImage ? 'A photo or screenshot' : filesReason, onImage)}
      {row('skills', 'skill', 'Skills', skillsOn ? `${skillsOn} on for this message` : 'Know-how the agent can follow', () => setView('skills'), true)}
      {team ? row('team', 'team', teamLabel ?? 'Team', 'Who works on this', () => setView('team'), true) : null}
      {connectorsReason ? row('connectors-off', 'plug', 'Plugins', connectorsReason, undefined)
        : connectors ? row('connectors', 'plug', 'Plugins', 'Apps the agent can use, like Gmail', () => setView('connectors'), true) : null}
    </div>
  );
}

/** How many skills one page of the list draws; the search finds the rest. */
const SKILL_PAGE = 40;

/** The sticky skill checklist — the desktop menu's section and the phone sheet's Skill view. */
function SkillChecks({
  testId,
  skillOptions,
  enabledSkills,
  onToggleSkill,
  onBrowseSkills,
}: {
  testId: string;
  skillOptions: readonly TriggerOption[] | undefined;
  enabledSkills: readonly string[];
  onToggleSkill: (id: string) => void;
  onBrowseSkills: (() => void) | undefined;
}) {
  const [query, setQuery] = useState('');
  if (!skillOptions || !skillOptions.length) {
    return <p className="tch-pickmenu__note">No skills are published in this space.</p>;
  }
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const found = skillOptions.filter((skill) => {
    const text = `${skill.display} ${skill.meta ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const on = (skill: TriggerOption) => enabledSkills.includes(skill.id);
  const shown = [...found.filter(on), ...found.filter((skill) => !on(skill))].slice(0, SKILL_PAGE);
  return (
    <div className="tch-addmenu__skills" role="group" aria-label="Skills">
      {skillOptions.length > 8 ? (
        <input
          type="search"
          className="tch-addmenu__search"
          aria-label="Search skills"
          placeholder={`Search ${skillOptions.length} skills`}
          data-testid={`${testId}-skill-search`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {shown.length ? null : <p className="tch-pickmenu__note">No skill matches “{query.trim()}”.</p>}
      {shown.map((skill) => {
        return (
          <label key={skill.id} className="tch-addmenu__skill" data-on={on(skill) || undefined}>
            <input
              type="checkbox"
              data-testid={`${testId}-skill-${skill.id}`}
              checked={on(skill)}
              onChange={(_event: ChangeEvent<HTMLInputElement>) => onToggleSkill(skill.id)}
            />
            <span className="tch-addmenu__skillname" title={skill.display}>{displayName({ title: skill.display })}</span>
          </label>
        );
      })}
      {found.length > shown.length && onBrowseSkills ? (
        <button
          type="button"
          className="tch-addmenu__row" data-more
          data-testid={`${testId}-browse`}
          onClick={onBrowseSkills}
        >
          Browse all {skillOptions.length} skills
        </button>
      ) : null}
    </div>
  );
}

/**
 * THE PHONE'S ＋ SHEET, as the mockup draws it: the attached list, then a
 * four-column Add grid of 72px tiles. Tiles that open a list (Skill, Team,
 * Connectors) swap the grid for that list with a ‹ back to it; the attached
 * list stays on top throughout so a toggle is seen landing there.
 */
function AddSheet({
  testId,
  attached,
  onPhoto,
  onFile,
  filesReason,
  skills,
  team,
  teamLabel,
  connectors,
  connectorsReason,
}: {
  testId: string;
  attached: readonly AttachedItem[];
  onPhoto: (() => void) | undefined;
  onFile: (() => void) | undefined;
  filesReason: string;
  skills: ReactNode;
  team: ReactNode | undefined;
  teamLabel: string | undefined;
  connectors: ReactNode | undefined;
  connectorsReason?: string;
}) {
  /* Lives here, not in the menu, so it resets every time the sheet closes. */
  const [view, setView] = useState<SheetView>('add');
  const entityReason = 'the chat wire carries no entity mentions yet — paste an id or a link into the message instead';
  const tile = (key: string, icon: string, label: string, onClick: (() => void) | undefined, reason?: string) => (
    <button
      key={key}
      type="button"
      className="tch-addsheet__tile"
      data-testid={`${testId}-${key}`}
      aria-disabled={onClick ? undefined : true}
      title={onClick ? undefined : reason}
      onClick={() => onClick?.()}
    >
      <span className="tch-addsheet__icon" aria-hidden>{icon}</span>
      {label}
    </button>
  );
  const sub = (title: string, body: ReactNode) => (
    <div className="tch-addsheet__sub" data-testid={`${testId}-view-${view}`}>
      <button type="button" className="tch-addsheet__back" onClick={() => setView('add')}>
        <span aria-hidden>‹</span> {title}
      </button>
      {body}
    </div>
  );
  return (
    <div className="tch-addsheet" data-testid={`${testId}-body`}>
      {attached.length ? (
        <>
          <p className="tch-addsheet__label">Attached to this message · {attached.length}</p>
          <ul className="tch-addsheet__attached" aria-label="Attached to this message" aria-live="polite">
            {attached.map((item) => (
              <li key={item.key} className="tch-addsheet__item" data-failed={item.failed || undefined}>
                <span className="tch-addsheet__icon" aria-hidden>{item.icon}</span>
                <span className="tch-addsheet__text">
                  <b>{item.name}</b>
                  <i role={item.failed ? 'alert' : undefined}>{item.meta}</i>
                </span>
                {item.onRetry ? (
                  <button type="button" className="tch-addsheet__retry" onClick={item.onRetry} aria-label={`Try ${item.name} again`}>
                    retry
                  </button>
                ) : null}
                <button type="button" className="tch-addsheet__x" onClick={item.onRemove} aria-label={item.removeLabel}>
                  <span aria-hidden>✕</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {view === 'skills' ? sub('Skills', skills)
        : view === 'team' && team ? sub(teamLabel ?? 'Team', team)
        : view === 'connectors' && connectors ? sub('Connectors', connectors)
        : (
          <>
            <p className="tch-addsheet__label">Add</p>
            <div className="tch-addsheet__grid">
              {tile('image', '📷', 'Photo', onPhoto, filesReason)}
              {tile('file', '📎', 'File', onFile, filesReason)}
              {tile('entity', '#', 'Entity', undefined, entityReason)}
              {tile('skills', '⚡', 'Skill', () => setView('skills'))}
              {team ? tile('team', '👥', 'Team', () => setView('team')) : null}
              {connectorsReason
                ? tile('connectors', '🔌', 'Connectors', undefined, connectorsReason)
                : connectors ? tile('connectors', '🔌', 'Connectors', () => setView('connectors')) : null}
            </div>
          </>
        )}
    </div>
  );
}

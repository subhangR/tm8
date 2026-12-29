/**
 * THE STYLE LIBRARY — everything behind "Customize…" (styles spec v8 §9.1).
 *
 * A dialog the shell hosts (`StyleEditorHost`), holding what used to be an
 * inline list in the account menu:
 *
 *   · My styles: use one, or open it to edit, export or delete it.
 *   · Shared in this space: use, view, allow its custom CSS, copy to mine.
 *   · Built-in: every bundled style under its plain name.
 *   · Match system: one light style and one dark style, each in its own slot.
 *   · New style, Import, and Reset (§6.8 item 6: the way back to a known look).
 *
 * HOVER PREVIEW is unchanged: resting the mouse on a row for 400 ms paints it
 * in this tab only, and leaving the row or choosing reverts it.
 *
 * A personal style nobody named shows as "My style N". The stored title is
 * not changed; the editor's Title field renames it.
 */
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BUILTIN_STYLE_IDS,
  OFFERED_BUILTIN_STYLES,
  importStyle,
  type ActorSummary,
  type StyleRef,
  type StyleWarning,
} from '@tm8/contract';

import { relTime } from '../kit/time';
import type { StyleEditorTarget } from './StyleEditor';
import {
  messageOf,
  useCatalogLists,
  useHoverPreview,
  useStyleState,
  type HoverPreview,
  type StylePickerSeam,
} from './StylePicker';
import { pickStyleFile, titleFromFileName } from './style-io';
import {
  appearanceModeOf,
  builtinDisplayTitle,
  builtinIsDark,
  isMatchingSystem,
  nextPersonalStyleTitle,
  personalStyleLabels,
  setAppearanceMode,
  styleDisplayTitle,
} from './style-presets';
import {
  chooseStyle,
  chooseStylePair,
  knownSpaceDefault,
  knownStylePrefs,
  setStyleCssTrust,
  stylePrefsWritable,
} from './style-sync';
import './style-editor.css';
import './style-picker.css';

export interface StyleLibraryProps {
  seam: StylePickerSeam | null;
  spaceId: string | null;
  /** The space's members, to name who pushed a version. */
  members: readonly ActorSummary[];
  onClose: () => void;
  /** Open the editor; the library closes itself first. */
  onOpenEditor: (target: StyleEditorTarget, warnings?: StyleWarning[]) => void;
}

function pusherName(members: readonly ActorSummary[], memberId: string | null): string | null {
  if (!memberId) return null;
  const actor = members.find((m) => m.id === memberId);
  if (!actor) return null;
  return actor.isAgent ? `${actor.displayName} (agent)` : actor.displayName;
}

interface RowProps {
  title: string;
  meta?: string | null;
  /** A highlighted chip after the meta line (the upstream badge). */
  badge?: string | null;
  hover?: ReturnType<HoverPreview['bind']>;
  inUse: boolean;
  busy: boolean;
  onUse: () => void;
  children?: ReactNode;
  testId?: string;
}

function Row({ title, meta, badge, hover, inUse, busy, onUse, children, testId }: RowProps) {
  return (
    <li className="stylepick__item" {...hover}>
      <button
        type="button"
        className="stylepick__use"
        aria-pressed={inUse}
        disabled={busy}
        onClick={onUse}
        data-testid={testId}
      >
        <span className="stylepick__mark" aria-hidden>
          {inUse ? '●' : '○'}
        </span>
        <span className="stylepick__text">
          <span className="stylepick__title">{title}</span>
          {meta ? <span className="stylepick__meta">{meta}</span> : null}
          {badge ? (
            <span className="stylepick__badge" data-testid="style-upstream-badge">
              {badge}
            </span>
          ) : null}
        </span>
      </button>
      {children}
    </li>
  );
}

const MODE_SENTENCE = { light: 'Appearance is set to Light.', dark: 'Appearance is set to Dark.' } as const;

export function StyleLibrary({ seam, spaceId, members, onClose, onOpenEditor }: StyleLibraryProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const style = useStyleState();
  const { lists, error: listError, reload } = useCatalogLists(seam, spaceId, true);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = useCallback(async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setActionError(null);
    try {
      await action();
    } catch (e) {
      setActionError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }, []);

  const preview = useHoverPreview(seam, true);
  const revertPreview = preview.revert;
  const use = useCallback(
    (ref: StyleRef) => {
      revertPreview();
      return run(ref, () => chooseStyle(ref));
    },
    [run, revertPreview],
  );
  const edit = (target: StyleEditorTarget, warnings?: StyleWarning[]) => {
    revertPreview();
    onClose();
    onOpenEditor(target, warnings);
  };

  const prefs = knownStylePrefs();
  const trusted = useMemo(() => new Set(prefs?.trustedCss ?? []), [prefs]);
  const labels = useMemo(() => {
    const map = personalStyleLabels(lists.mine);
    for (const s of lists.space) map.set(s.ref, s.title);
    return map;
  }, [lists]);
  const label = (ref: string, title?: string | null) => styleDisplayTitle(ref, title, labels);

  const now = Date.now();
  const current = style.current;
  const system = isMatchingSystem(style);
  const mode = appearanceModeOf(style);
  const inUse = (ref: string) => current.ref === ref || (system && style.dark?.ref === ref);
  const spaceDefault = knownSpaceDefault();
  const listed = new Set<string>([...lists.mine.map((m) => m.ref), ...lists.space.map((s) => s.ref)]);
  const currentOrphan = !current.ref.startsWith('builtin:') && !listed.has(current.ref);

  const statusNote =
    current.status === 'removed'
      ? 'Removed from the space. Showing your saved copy.'
      : current.status === 'detached'
        ? 'No longer readable. Showing your saved copy.'
        : null;

  /* The two slots for Match system. Built-ins are sorted into the slot they
     suit; custom styles can be either, so both slots offer them. */
  const custom = [
    ...lists.mine.map((m) => ({ ref: m.ref, title: label(m.ref, m.title) })),
    ...lists.space.map((s) => ({ ref: s.ref, title: s.title })),
  ];
  const slotOptions = (dark: boolean, chosen: { ref: string; title: string | null } | null) => {
    const options = [
      ...OFFERED_BUILTIN_STYLES.filter((b) => builtinIsDark(b.id) === dark).map((b) => ({
        ref: b.id as string,
        title: builtinDisplayTitle(b.id) ?? b.title,
      })),
      ...custom,
    ];
    if (chosen && !options.some((o) => o.ref === chosen.ref)) {
      options.push({ ref: chosen.ref, title: label(chosen.ref, chosen.title) });
    }
    return options;
  };
  const lightRef = current.ref;
  const darkRef = style.dark?.ref ?? BUILTIN_STYLE_IDS.dark;

  const dialog = (
    /* It hangs on the page's body, outside the app that says which look is on, so it says it itself. */
    <div className="cv2-root styleed__scrim" data-theme={style.active.darkish ? 'dark' : undefined} data-testid="style-library">
      <div className="styleed stylelib" role="dialog" aria-modal="true" aria-labelledby="stylelib-title">
        <header className="styleed__head">
          <div className="styleed__titles">
            <h3 className="styleed__title" id="stylelib-title">
              Styles
            </h3>
            <span className="styleed__sub">Pick a style to use it. Open one of yours to edit, export or delete it.</span>
          </div>
          <button ref={closeRef} type="button" className="styleed__close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>

        {/* Any press in the panel ends a hover preview first, so an action
            (Edit opening a draft, Copy, Use) never runs under a preview. */}
        <div className="stylepick stylepick--library" onPointerDownCapture={revertPreview}>
          {actionError || listError ? (
            <p className="stylepick__error" role="alert">
              {actionError ?? listError}
            </p>
          ) : null}
          {!stylePrefsWritable() ? <p className="stylepick__note">Saved on this device only.</p> : null}

          {currentOrphan ? (
            <section className="stylepick__group" aria-label="Current style">
              <ul className="stylepick__list">
                <Row title={label(current.ref, current.title)} meta={statusNote} inUse busy={busy !== null} onUse={() => {}} />
              </ul>
            </section>
          ) : null}

          {lists.mine.length > 0 ? (
            <section className="stylepick__group" aria-label="My styles">
              <h4 className="stylepick__head">My styles</h4>
              <ul className="stylepick__list">
                {lists.mine.map((m) => {
                  const bits = [`edited ${relTime(m.updatedAt, now)}`];
                  if (m.publishedAs) bits.push(m.publishedVersion ? `shared as v${m.publishedVersion}` : 'shared with a space');
                  const upstream =
                    m.pulledFrom?.upstreamVersion && m.pulledFrom.upstreamVersion > m.pulledFrom.version
                      ? `upstream v${m.pulledFrom.upstreamVersion} available`
                      : null;
                  if (current.ref === m.ref && statusNote) bits.push(statusNote);
                  return (
                    <Row
                      key={m.id}
                      title={label(m.ref, m.title)}
                      meta={bits.join(' · ')}
                      badge={upstream}
                      hover={preview.bind(m.ref as StyleRef, true)}
                      inUse={inUse(m.ref)}
                      busy={busy !== null}
                      onUse={() => void use(m.ref as StyleRef)}
                    >
                      <span className="stylepick__actions">
                        <button
                          type="button"
                          className="stylepick__action"
                          disabled={busy !== null}
                          aria-label={`Edit ${label(m.ref, m.title)}`}
                          onClick={() => edit({ kind: 'personal', id: m.id })}
                          data-testid={`style-edit-${m.id}`}
                        >
                          Edit
                        </button>
                      </span>
                    </Row>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {lists.space.length > 0 ? (
            <section className="stylepick__group" aria-label="Shared in this space">
              <h4 className="stylepick__head">Shared in this space</h4>
              <ul className="stylepick__list">
                {lists.space.map((s) => {
                  const who = pusherName(members, s.pushedBy);
                  const bits = [`v${s.version}`];
                  if (who) bits.push(`shared by ${who}`);
                  if (s.pushedAt) bits.push(relTime(s.pushedAt, now));
                  if (s.isDefault || spaceDefault?.defaultStyle === s.ref) bits.push('space default');
                  const cssBlocked = s.hasCss && !trusted.has(s.id);
                  if (s.hasCss) bits.push(cssBlocked ? 'contains custom CSS' : 'custom CSS allowed');
                  return (
                    <Row
                      key={s.id}
                      title={s.title}
                      meta={bits.join(' · ')}
                      hover={preview.bind(s.ref as StyleRef, !cssBlocked)}
                      inUse={inUse(s.ref)}
                      busy={busy !== null}
                      onUse={() => void use(s.ref as StyleRef)}
                      testId={`style-row-${s.id}`}
                    >
                      <span className="stylepick__actions">
                        <button
                          type="button"
                          className="stylepick__action"
                          disabled={busy !== null}
                          title="See its colours, custom CSS and versions"
                          onClick={() => edit({ kind: 'space', id: s.id })}
                        >
                          View
                        </button>
                        {s.hasCss && stylePrefsWritable() ? (
                          <button
                            type="button"
                            className="stylepick__action"
                            disabled={busy !== null}
                            title={cssBlocked ? 'Run this style’s custom CSS for you' : 'Stop running its custom CSS'}
                            onClick={() => void run(`trust:${s.id}`, () => setStyleCssTrust(s.id, cssBlocked))}
                          >
                            {cssBlocked ? 'Allow CSS' : 'Block CSS'}
                          </button>
                        ) : null}
                        {seam?.pullStyle ? (
                          <button
                            type="button"
                            className="stylepick__action"
                            disabled={busy !== null}
                            title="Copy into a style of your own that you can edit"
                            onClick={() =>
                              void run(`pull:${s.id}`, async () => {
                                await seam.pullStyle!(s.ref);
                                reload();
                              })
                            }
                          >
                            Copy to mine
                          </button>
                        ) : null}
                      </span>
                    </Row>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section className="stylepick__group" aria-label="Built-in styles">
            <h4 className="stylepick__head">Built-in</h4>
            <ul className="stylepick__list">
              {OFFERED_BUILTIN_STYLES.map((b) => (
                <Row
                  key={b.id}
                  title={builtinDisplayTitle(b.id) ?? b.title}
                  hover={preview.bind(b.id, false)}
                  inUse={inUse(b.id)}
                  busy={busy !== null}
                  onUse={() => void use(b.id)}
                  testId={`style-row-${b.id}`}
                />
              ))}
            </ul>
          </section>

          <section className="stylepick__group stylepick__group--foot" aria-label="Match system">
            <h4 className="stylepick__head">Match system</h4>
            {system ? (
              <div className="stylepick__pair">
                <label className="stylepick__slot">
                  <span>When this device is light</span>
                  <select
                    className="stylepick__select"
                    value={lightRef}
                    disabled={busy !== null}
                    onChange={(e) => void run('pair', () => chooseStylePair(e.target.value as StyleRef, darkRef as StyleRef))}
                    data-testid="style-pair-light"
                  >
                    {slotOptions(false, current).map((o) => (
                      <option key={o.ref} value={o.ref}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="stylepick__slot">
                  <span>When this device is dark</span>
                  <select
                    className="stylepick__select"
                    value={darkRef}
                    disabled={busy !== null}
                    onChange={(e) => void run('pair', () => chooseStylePair(lightRef, e.target.value as StyleRef))}
                    data-testid="style-pair-dark"
                  >
                    {slotOptions(true, style.dark).map((o) => (
                      <option key={o.ref} value={o.ref}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <p className="stylepick__follow">
                {MODE_SENTENCE[mode === 'dark' ? 'dark' : 'light']} Match system to use one style by day and another by night.
                <button
                  type="button"
                  className="stylepick__action"
                  disabled={busy !== null}
                  onClick={() => void run('pair', () => setAppearanceMode('system', style))}
                  data-testid="style-match-system"
                >
                  Match system
                </button>
              </p>
            )}
          </section>
        </div>

        <footer className="stylelib__foot">
          {seam?.createPersonalStyle ? (
            <>
              <button
                type="button"
                className="styleed__btn styleed__btn--primary"
                disabled={busy !== null}
                title="Start from the built-in closest to what you see now"
                onClick={() =>
                  void run('new', async () => {
                    const from = style.active.darkish ? BUILTIN_STYLE_IDS.dark : BUILTIN_STYLE_IDS.light;
                    const res = await seam.createPersonalStyle!({ from, title: nextPersonalStyleTitle(lists.mine) });
                    edit({ kind: 'personal', id: res.style.id }, res.warnings);
                  })
                }
                data-testid="style-new"
              >
                New style…
              </button>
              <button
                type="button"
                className="styleed__btn"
                disabled={busy !== null}
                title="A .tm8style.json file or an exported .css file"
                onClick={() =>
                  void run('import', async () => {
                    const file = await pickStyleFile();
                    if (!file) return;
                    const imported = importStyle(file.text);
                    const res = await seam.createPersonalStyle!({
                      title: titleFromFileName(file.name),
                      foundation: imported.doc.foundation,
                      vars: imported.doc.vars,
                      css: imported.doc.css,
                    });
                    edit({ kind: 'personal', id: res.style.id }, [...imported.warnings, ...res.warnings]);
                  })
                }
                data-testid="style-import"
              >
                Import…
              </button>
            </>
          ) : null}
          <span className="stylelib__spacer" />
          <button
            type="button"
            className="styleed__btn"
            disabled={busy !== null}
            onClick={() => void use(BUILTIN_STYLE_IDS.light)}
            data-testid="style-reset"
          >
            Reset to {builtinDisplayTitle(BUILTIN_STYLE_IDS.light)}
          </button>
        </footer>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}

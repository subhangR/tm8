import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CommandResult, EntityDetail } from '@tm8/contract';
import type { ContentBlockRef } from '../../domain';
import { getKind } from '../../domain';
import {
  BODY_FIELD,
  DocTitleField,
  DownloadDocControl,
  EditEntryControl,
  freshDocTitle,
  isEmptyDoc,
  isFreshArrival,
  isFreshDoc,
  noteFreshArrived,
  noteFreshDocEmpty,
  printDoc,
  RichDocView,
  useAutoTitle,
  useDocSave,
  type DocAttach,
  type DocCommands,
} from '../../doc-edit';
import type { MarkdownFileHref } from '../../kit';
import { useMobileSurface } from '../../mobile';
import type { TriggerOption } from '../../rich-input';
import { ReaderBody } from './ReaderBody';

/**
 * READER SURFACE — the Content body of every `reader`-archetype kind, in its
 * two stances.
 *
 *   read  — `ReaderBody`: the outline chips over the document rendered as
 *           markdown, with the oracle's `Edit` primary above it.
 *   edit  — `DocSplitView` on a desktop: markdown source beside its live
 *           preview, sharing one draft, mounted exactly where the handover
 *           says the editor goes — "replaces the Content-tab body while
 *           editing, i.e. where ReaderBody renders". On a phone, `DocEditor`:
 *           one pane and a Write⇄Preview toggle. See the fork below.
 *
 * WHY THIS FILE EXISTS AT ALL. `useDocSave` is a hook and `PanelBody` is a
 * function that early-returns eight different bodies — a hook there would run
 * conditionally. One component per stance-holding archetype is the shape that
 * keeps the hook unconditional, which is the same reason `EntityDetailPanel`
 * hoists `useTaskSave` above its own early returns.
 *
 * NO KIND LITERAL (§15.2). The switch that routes here is on `panel.archetype`
 * — registry DATA — and the refusal sentence comes from the same row's
 * `panel.capabilityReasons.canEdit`. `doc` is the only kind carrying `reader`
 * today; a second one gets this surface by adding a row, not by editing this
 * file.
 *
 * ONE SAVE HANDLE PER DOC. The handover's warning is load-bearing: a second
 * `useDocSave` for the same entity would fork the user's text into two drafts.
 * The handle is created here and here only; a Z4 split view, when it is
 * wired, must receive THIS handle rather than make its own.
 *
 * THE TWO CONTROLS THAT LOOK LIKE ONE, and are not. `Cancel` (inside the
 * split's `SaveActions`) drops the DRAFT and stays in edit — the stance is the
 * host's, which is the handover's §7.3.2 split rather than an oversight.
 * `⇲ collapse` leaves the stance, and is withheld while the draft is dirty so
 * that no single click can discard text under a label that does not say
 * "discard" (L6: visible, dead, and stating the reason).
 */
export interface ReaderSurfaceProps {
  /**
   * Where the read stance's Edit / Download controls render (the Workspace
   * action strip). Absent ⇒ the toolbar row above the document, unchanged;
   * null ⇒ the host's slot is not mounted yet, so nothing is drawn.
   */
  toolbarSlot?: HTMLElement | null;
  /** Where Download goes when the host wants only Edit in `toolbarSlot`. Absent ⇒ beside Edit. */
  toolbarRestSlot?: HTMLElement | null;
  /** The host names the doc, so a first heading that repeats its title is left out (see `ReaderBody`). */
  titleOnce?: boolean;
  /** Where the reader's outline renders (see `ReaderBody.outlineSlot`). */
  outlineSlot?: HTMLElement | null;
  /**
   * The host's title band (the Workspace tab's title bar). While editing, the
   * title is written THERE, so a doc reads top-down as one title band and then
   * the text, both from the left edge (Subhang, 2026-10-07: "a title section
   * on the top, that is separated, then the writing section"). Absent ⇒ the
   * editor draws its own title row; null ⇒ the slot is not mounted yet.
   */
  titleSlot?: HTMLElement | null;
  detail: EntityDetail;
  blocks: readonly ContentBlockRef[];
  historyUnavailableReason: string;
  onOpenEntity?: (id: string) => void;
  /**
   * The doc executor, accepted PARTIALLY because the panel's `commands` prop
   * is the shared authoring port and only some hosts wire the entity half.
   * No `patchEntity` ⇒ `Edit` renders disabled-with-reason ("editing is not
   * wired here"), never a live control that drops the keystrokes.
   * `Seam['commands']` satisfies this structurally — no cast anywhere.
   */
  commands?: Partial<DocCommands> | null;
  onSaved?: (result: CommandResult) => void;
  onReloadDetail?: (current: EntityDetail) => void;
  /**
   * Resolves `![](tm8://file/<id>)` to bytes. Handed to BOTH stances, and that
   * is the point: a preview that resolves images differently from the reader is
   * not a preview. Absent ⇒ every internal image states itself in both places
   * rather than one of them guessing a URL.
   */
  fileHref?: MarkdownFileHref;
  /**
   * Uploads a file against this document and writes its reference at the
   * caret. Absent ⇒ the editor's insert control renders disabled-with-reason.
   */
  attach?: DocAttach;
  /** An upload landed — the host refetches so the strip shows the new edge. */
  onAttached?: () => void;
  /**
   * Skills the source's `/` trigger can REFERENCE (R1 — a committed skill is
   * a `tm8://skill/<id>` link in the body; nothing is invoked). Absent ⇒ `/`
   * types plain text, which is what it did before the panel host had a seam
   * to read them from.
   */
  skillOptions?: readonly TriggerOption[];
}

export function ReaderSurface(props: ReaderSurfaceProps) {
  const { detail, onOpenEntity } = props;
  /* A doc New doc just created opens in the editor with the caret in its
     text (task 01a15e22: the title writes itself from the first line, see
     `useAutoTitle`); every other doc opens to read. Read once, at mount —
     the effect below spends the arrival. */
  const [arrival] = useState(() => isFreshArrival(detail.id));
  const [editing, setEditing] = useState(arrival);
  const editRoot = useRef<HTMLDivElement | null>(null);
  const { oneSurface } = useMobileSurface();

  const config = getKind(detail.kind);
  const editRefusal = config.panel.capabilityReasons?.canEdit;

  /**
   * The narrowing, and the one place it happens. This is a PROJECTION, not an
   * adapter: the same function reference is handed on, so there is no wrapper
   * in which `expectedVersion` could be dropped — which `doc-edit/commands.ts`
   * names as the failure that would silently turn every conflict into an
   * overwrite. Memoised so the save handle's callbacks keep their identity.
   */
  const patchEntity = props.commands?.patchEntity;
  const commands = useMemo<DocCommands | null>(
    () => (patchEntity ? { patchEntity } : null),
    [patchEntity],
  );

  const save = useDocSave({
    detail,
    commands,
    editRefusal,
    onSaved: props.onSaved,
    onReload: props.onReloadDetail,
    /* Saves as you type, keeps a device copy, never discards on a key. */
    autosave: true,
  });

  useEffect(() => {
    if (arrival) noteFreshArrived(detail.id);
  }, [arrival, detail.id]);

  /* The caret goes to the text, not the title: the title follows the first
     line until the person names the doc themselves. The rich editor mounts
     its node a frame late, so a miss is retried once. */
  useEffect(() => {
    if (!arrival) return;
    const focusBody = () => editRoot.current?.querySelector<HTMLElement>(BODY_FIELD)?.focus();
    if (editRoot.current?.querySelector(BODY_FIELD)) {
      focusBody();
      return;
    }
    const frame = requestAnimationFrame(focusBody);
    return () => cancelAnimationFrame(frame);
  }, [arrival]);

  /* Only a doc made in this window names itself: an older "Untitled" one was
     left that way by someone, and opening it to edit must not rename it. */
  useAutoTitle(save, editing && isFreshDoc(detail.id));

  /* A fresh doc that is still untitled and empty when its tab closes is
     deleted by the workspace sweep; this keeps the sweep's answer current. */
  useEffect(() => {
    if (isFreshDoc(detail.id)) noteFreshDocEmpty(detail.id, isEmptyDoc(save.title, save.body, freshDocTitle(detail.id)));
  }, [detail.id, save.title, save.body]);

  /**
   * A different entity in the same panel slot is a DIFFERENT DOCUMENT. Without
   * this the panel would carry the stance — and worse, a dirty draft — from
   * the doc the user just closed onto the one they just opened, and the next
   * ⌘enter would write one document's text into another's record.
   */
  const shownId = useRef(detail.id);
  useEffect(() => {
    if (shownId.current === detail.id) return;
    shownId.current = detail.id;
    setEditing(false);
  }, [detail.id]);

  /**
   * DOWNLOAD PDF prints the RENDERED document, so it reads the node the reader
   * is already looking at rather than re-rendering the markdown into a second
   * DOM that could disagree with it. The query is scoped to this surface's own
   * body — never `document.querySelector` — so a second reader mounted
   * elsewhere (a split, a preview, a phone sheet) cannot be the one that gets
   * printed. `printDoc` clones; the live node is never touched.
   *
   * IT IS ALSO ASYNC, and the promise is deliberately dropped. It resolves when
   * the browser's own `print()` returns — immediately in some browsers, only on
   * dismissal in others — which is not a moment this surface has anything to do
   * at, and its `false` means only "superseded or could not print", both of
   * which are already handled inside. `DownloadDocControl` has
   * refused up front when printing is unavailable, and a second press is
   * reconciled by `printDoc`'s own generation guard rather than by a busy flag
   * here, which would have to be threaded through the control's disabled state
   * for a wait that is imperceptible whenever the diagrams are already drawn.
   *
   * Hooks live ABOVE the `editing` fork for the reason this whole file exists:
   * a ref or a callback declared inside the branch would run conditionally.
   */
  const bodyRef = useRef<HTMLDivElement>(null);
  const downloadPdf = useCallback(() => {
    const node = bodyRef.current?.querySelector<HTMLElement>('[data-testid="reader-markdown"]');
    /* No rendered body ⇒ nothing to print. `ReaderBody` draws its designed
       empty in that case, and `DownloadDocControl` has already refused. */
    if (node == null) return;
    void printDoc({ title: detail.title, body: node });
  }, [detail.title]);

  if (editing) {
    /**
     * ONE RICH EDITOR IS THE EDIT SURFACE (New doc UX, 2026-10-07), on the
     * desktop and the phone alike. It replaced the source/preview split (user
     * ruling 2026-07-31) and the phone's Write⇄Preview toggle (2026-08-20):
     * once the text is written as it reads, there is no second pane to show.
     * A body it cannot keep opens as markdown source instead (`RichDocView`).
     *
     * `oneSurface` still decides where the title goes: the phone has no title
     * bar to write into, so the editor draws its own.
     *
     * ONE EXIT. Done in the editor's own bar, withheld during a conflict with
     * `collapseRefusal` carrying the true reason.
     */
    /* UNDER AUTOSAVE, Done saves what is pending and leaves — nothing is
       lost by leaving. Only a conflict holds the editor open, because the
       answer to it lives in this editor's banner. */
    const exit = {
      onCollapse:
        save.state.phase === 'conflict'
          ? undefined
          : () => {
              void save.flush();
              setEditing(false);
            },
      collapseRefusal: {
        cause: 'This document has a save conflict',
        remedy: 'choose load theirs or overwrite in the banner first',
      },
    };

    /* The phone has no title bar to write into (the host skips it there too). */
    const titleElsewhere = props.titleSlot !== undefined && !oneSurface;
    return (
      <div
        ref={editRoot}
        className="rs-root"
        data-testid="reader-surface"
        data-stance="edit"
        data-arrangement={oneSurface ? 'phone' : 'desktop'}
      >
        {titleElsewhere && props.titleSlot
          ? createPortal(
              <DocTitleField
                save={save}
                onEnter={() => editRoot.current?.querySelector<HTMLElement>(BODY_FIELD)?.focus()}
              />,
              props.titleSlot,
            )
          : null}
        <RichDocView
          save={save}
          detail={detail}
          fileHref={props.fileHref}
          attach={props.attach}
          onAttached={props.onAttached}
          skillOptions={props.skillOptions}
          titleElsewhere={titleElsewhere}
          {...exit}
        />
      </div>
    );
  }

  const download = <DownloadDocControl detail={detail} onDownload={downloadPdf} compact={oneSurface && props.toolbarRestSlot === undefined} />;
  const barControls = (
    <>
      <EditEntryControl
        detail={detail}
        commands={commands}
        editRefusal={editRefusal}
        onEnterEdit={commands ? () => setEditing(true) : undefined}
        compact={oneSurface}
      />
      {props.toolbarRestSlot === undefined ? download : null}
    </>
  );
  /* THE PHONE'S BAR IS TWO GLYPHS AT THE TOP RIGHT (owner ruling 2026-10-19):
     the labelled row, with the read-only sentence under Edit, was the second
     band of chrome above the text. The sentence still opens on a tap. */
  return (
    <div className="rs-root" data-testid="reader-surface" data-stance="read" data-arrangement={oneSurface ? 'phone' : 'desktop'}>
      {props.toolbarSlot ? (
        createPortal(<div className="rs-bar rs-bar--slotted">{barControls}</div>, props.toolbarSlot)
      ) : props.toolbarSlot === undefined ? (
        <div className={oneSurface ? 'rs-bar rs-bar--phone' : 'rs-bar'}>{barControls}</div>
      ) : null}
      {props.toolbarRestSlot ? createPortal(download, props.toolbarRestSlot) : null}
      <div className="rs-body" ref={bodyRef}>
        <ReaderBody
          detail={detail}
          blocks={props.blocks}
          historyUnavailableReason={props.historyUnavailableReason}
          onOpenEntity={onOpenEntity}
          fileHref={props.fileHref}
          {...(props.outlineSlot !== undefined ? { outlineSlot: props.outlineSlot } : {})}
          {...(props.titleOnce ? { titleOnce: true } : {})}
        />
      </div>
    </div>
  );
}

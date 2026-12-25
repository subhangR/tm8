/**
 * EVERY host that mounts an `EntityDetailPanel` must hand it every SEAM-BACKED
 * surface the panel cannot reach for itself: `debugSurface`, `attachments` and
 * `graphSurface`.
 *
 * THE BUG THIS EXISTS TO PREVENT, because it has now happened TWICE. The panel
 * layer is presentational and never touches a seam, so each of these arrives as
 * a host-supplied prop while the chrome around it renders regardless. The
 * failure is silent, and it was silent in the same way both times:
 *
 *  - `debugSurface` — only `EntityView` passed it, so the Debug chip appeared
 *    in the Workspace, the Channel view and the Graph screen with nothing
 *    behind it, falling back to "unavailable in this view".
 *  - `attachments` — only `EntityView` passed it, and this one was WORSE: with
 *    no uploader AND no files already attached, `AttachmentStrip` renders
 *    `null` by design (an inert dropzone is worse than none). So there was no
 *    chip, no fallback and no empty state — attaching a file was simply
 *    impossible on the main workspace screen, invisibly.
 *  - `graphSurface` — added WITH its surface rather than after a host was found
 *    dead, which is the only reason it is not a third entry in that list.
 *
 * A STATIC SCAN rather than N render tests, deliberately: the failure mode is a
 * NEW mount site nobody thought to wire, and only a scan of all of them can
 * catch a host that does not exist yet. Same shape as `no-branching` and
 * `hex-ban`, which guard their invariants the same way.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = new URL('..', import.meta.url).pathname;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * The JSX element starting at `<EntityDetailPanel`, up to its matching close.
 *
 * Closes on `/>` or `>` AT THE OPENING TAG'S OWN INDENTATION. Matching the
 * first `/>` at any depth ends the block early — these mounts pass whole
 * elements as props (`conversationSurface={<LazySessionChatSurface … />}`), and a
 * nested close would truncate the block before the attribute being checked,
 * failing a host that is in fact wired correctly.
 */
function mountBlocks(source: string, tag = '<EntityDetailPanel'): string[] {
  const blocks: string[] = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const open = lines[i]!;
    if (!open.includes(tag)) continue;
    const indent = open.slice(0, open.indexOf('<'));
    const collected: string[] = [];
    for (let j = i; j < lines.length; j += 1) {
      collected.push(lines[j]!);
      if (j > i && (lines[j] === `${indent}/>` || lines[j] === `${indent}>`)) break;
    }
    blocks.push(collected.join('\n'));
  }
  return blocks;
}

describe('every EntityDetailPanel mount wires its seam-backed surfaces', () => {
  const mounts = sourceFiles(SRC)
    .flatMap((file) => mountBlocks(readFileSync(file, 'utf8')).map((block) => ({ file, block })));
  const hosts = Array.from(new Set(mounts.map((m) => m.file)))
    .map((f) => [f.slice(f.indexOf('/src/') + 1), f] as const);

  /**
   * SHARED MOUNTS — a component whose whole job is to be the ONE copy of a
   * mount, taking its ports from a host bundle instead of building them.
   * `auxPanel.tsx` is the first: EntityView's third column and the chat
   * surface's aside show the same panel, and a second hand-copy of eleven
   * props across two screens is exactly the drift this file exists to stop.
   *
   * The rule below — "the file that mounts must also call the helper" — was
   * always a PROXY for "this wiring is not hand-rolled". A shared mount does
   * not weaken that invariant, it relocates it, so the assertion follows ONE
   * HOP: every file that RENDERS the shared mount must build the ports through
   * the shared helpers. Delete an entry from this map and the original
   * file-scoped rule applies to it again, unchanged.
   */
  const SHARED_MOUNTS: ReadonlyMap<string, string> = new Map([
    ['auxPanel.tsx', '<AuxEntityPanel'],
  ]);

  /** The files that must own the port: the mount's own, or its renderers'. */
  function portOwners(file: string): string[] {
    const tag = SHARED_MOUNTS.get(basename(file));
    if (tag === undefined) return [file];
    const renderers = sourceFiles(SRC).filter(
      (candidate) => candidate !== file && readFileSync(candidate, 'utf8').includes(tag),
    );
    // A shared mount nobody renders is dead code wearing a helper's clothes.
    expect(renderers.length, `${file} is a shared mount with no renderers`).toBeGreaterThan(0);
    return renderers;
  }

  it('finds the mount sites at all (guards against a vacuous pass)', () => {
    // If the scan silently matched nothing, the assertions below would pass
    // while proving nothing. Four production hosts mount the panel today.
    expect(mounts.length).toBeGreaterThanOrEqual(4);
  });

  // Label each case by file so a failure names the host that forgot.
  it.each(hosts)('%s passes debugSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('debugSurface'),
        `an <EntityDetailPanel> in ${file} does not pass debugSurface, so its Debug chip ` +
          'would render the "unavailable in this view" fallback',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes launchContextSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('launchContextSurface'),
        `an <EntityDetailPanel> in ${file} does not pass launchContextSurface, so a session's ` +
          'Connections tab would silently lose its LAUNCH CONTEXT section in that view',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes gitSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('gitSurface'),
        `an <EntityDetailPanel> in ${file} does not pass gitSurface, so its Git chip ` +
          'would render the "unavailable in this view" fallback',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes changesSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('changesSurface'),
        `an <EntityDetailPanel> in ${file} does not pass changesSurface, so its Changes chip ` +
          'would render the "unavailable in this view" fallback — and the Changes chip is the ' +
          'one a reviewer reaches for before committing, so an unwired host would look like ' +
          'a session with nothing to review rather than a host with nothing wired',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes taskGitSection at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('taskGitSection'),
        `an <EntityDetailPanel> in ${file} does not pass taskGitSection, so a gated task ` +
          'would draw a Complete button with no verdict behind it',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes the shared task access surface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(block.includes('taskAccessSection={taskAccessSectionFor('),
        `${file} must expose the same task access reading in every panel host`).toBe(true);
    }
  });

  it.each(hosts)('%s passes graphSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('graphSurface'),
        `an <EntityDetailPanel> in ${file} does not pass graphSurface, so its Graph chip ` +
          'would render the "unavailable in this view" fallback',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes sessionStatsSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('sessionStatsSurface'),
        `an <EntityDetailPanel> in ${file} does not pass sessionStatsSurface, so an exited ` +
          'session on this host falls back to the blank canvas — a ring, a verdict and no ' +
          'post-mortem. Silent in exactly the way debugSurface and attachments were: the ' +
          'canvas still renders, it just says nothing',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes sessionContextSurface at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('sessionContextSurface'),
        `an <EntityDetailPanel> in ${file} does not pass sessionContextSurface, so a live ` +
          'session on this host shows no context number on its panel bar — and nothing on ' +
          'screen says one is missing',
      ).toBe(true);
    }
  });

  it.each(hosts)('%s passes membershipAuthoring at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('membershipAuthoring'),
        `an <EntityDetailPanel> in ${file} does not pass membershipAuthoring, so the membership ` +
          "block's add control refuses with the unwired reason — collections would be " +
          'read-only on this host while editable one screen over',
      ).toBe(true);
    }
  });

  /**
   * THE SURFACE SET, asserted as a set — not one prop at a time. The slot
   * behind `conversationSurface` has now been repointed once for real: it held
   * the session chat, and the session panel's arm is the Transcript. That is
   * exactly what this set was written to survive, and it did — the repoint
   * touched no host. The guard names every member a host must supply for the
   * conversation surface to work WHATEVER fills the slot. A presence check on
   * one prop would go stale the day the slot is repointed; a missing member of
   * this set is the same three-host outage this assertion was added after.
   */
  const CONVERSATION_SURFACE_SET: readonly { prop: string; why: string }[] = [
    { prop: 'conversationSurface', why: 'the slot itself — absent, the panel renders its "unavailable in this view" alert' },
    { prop: 'viewerMemberId', why: "the viewer's identity — absent, posts run as 'anonymous' and own-message treatments cannot work" },
    { prop: 'contentSurface', why: 'the terminal⇄conversation request — absent, the surface switch has no host memory' },
    { prop: 'onContentSurfaceChange', why: 'the way back — absent, "switch to terminal" from the surface is dead' },
    {
      prop: 'discussionSurface',
      why: 'the Discussion tab\'s conversation — absent, the tab that exists on EVERY entity '
        + 'renders the host-missing alert. This is the member most likely to be forgotten, '
        + 'because Discussion is the one tab a host never has to think about: it is always there',
    },
  ];

  it.each(hosts)('%s supplies the complete conversation-surface set at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      const missing = CONVERSATION_SURFACE_SET.filter(({ prop }) => !block.includes(prop));
      expect(
        missing.map(({ prop, why }) => `${prop} (${why})`),
        `an <EntityDetailPanel> in ${file} is missing part of the conversation-surface set`,
      ).toEqual([]);
    }
  });

  /**
   * THE SESSION CANVAS'S CONTROLS — Resume, its in-flight guard, Mark lost and
   * the outcome verbs. Only WorkspaceView passed them, by hand, so the same
   * exited session opened from a kind screen, the aux column, a channel or the
   * graph drew "Resume is not wired on this surface yet." The helper is the
   * only accepted shape: four props hand-copied per host is how four of five
   * hosts came to have none.
   */
  it.each(hosts)('%s spreads panelSessionControlsFor at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('{...panelSessionControlsFor('),
        `an <EntityDetailPanel> in ${file} does not spread panelSessionControlsFor(), so an ` +
          'exited, failed or stale session opened there renders Resume, Mark lost, Complete and ' +
          'Stop for good DISABLED with "not wired on this surface"',
      ).toBe(true);
      for (const prop of ['onResumeSession=', 'resumingSession=', 'onMarkSessionExited=', 'onSessionVerb=']) {
        expect(
          block.includes(prop),
          `${file} hand-wires ${prop.slice(0, -1)}; spread panelSessionControlsFor() so every host stays identical`,
        ).toBe(false);
      }
    }
  });

  it('wires the session controls on ALL FIVE named hosts — none may drop out of the scan', () => {
    // The per-host case above iterates whatever the scan found; this pins the
    // five hosts the resume outage was reported on, so a host whose mount the
    // scan stops matching fails here instead of silently passing.
    const wired = new Set(
      mounts.filter((m) => m.block.includes('{...panelSessionControlsFor(')).map((m) => basename(m.file)),
    );
    for (const host of ['WorkspaceView.tsx', 'EntityView.tsx', 'auxPanel.tsx', 'ChannelView.tsx', 'GraphScreen.tsx']) {
      expect(wired.has(host), `${host} mounts EntityDetailPanel without panelSessionControlsFor()`).toBe(true);
    }
  });

  it.each(hosts)('%s passes attachments at every mount', (_label, file) => {
    for (const { block } of mounts.filter((m) => m.file === file)) {
      expect(
        block.includes('attachments='),
        `an <EntityDetailPanel> in ${file} does not pass attachments, so its attachment strip ` +
          'would render NOTHING on an entity with no files yet — no uploader, no empty state',
      ).toBe(true);
    }
  });

  it('composes every surface through its shared helper, not by hand', () => {
    // Four hand-rolled copies is how three of them drifted in the first place.
    for (const { file, block } of mounts) {
      if (block.includes('debugSurface')) {
        expect(
          block.includes('debugSurfaceFor'),
          `${file} builds debugSurface inline; use debugSurfaceFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('gitSurface')) {
        expect(
          block.includes('gitSurfaceFor'),
          `${file} builds gitSurface inline; use gitSurfaceFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('changesSurface')) {
        expect(
          block.includes('changesSurfaceFor'),
          `${file} builds changesSurface inline; use changesSurfaceFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('taskGitSection')) {
        expect(
          block.includes('taskGitSectionFor'),
          `${file} builds taskGitSection inline; use taskGitSectionFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('launchContextSurface')) {
        expect(
          block.includes('launchContextSurfaceFor'),
          `${file} builds launchContextSurface inline; use launchContextSurfaceFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('graphSurface')) {
        expect(
          block.includes('graphSurfaceFor'),
          `${file} builds graphSurface inline; use graphSurfaceFor() so every host stays identical`,
        ).toBe(true);
      }
      if (block.includes('sessionStatsSurface')) {
        expect(
          block.includes('sessionStatsSurfaceFor'),
          `${file} builds sessionStatsSurface inline; use sessionStatsSurfaceFor() so the read ` +
            'stays one-shot and file-scanning on every host — a hand-rolled copy that polls ' +
            'would re-scan a whole transcript on a timer for a session that cannot change',
        ).toBe(true);
      }
      if (block.includes('sessionContextSurface')) {
        expect(
          block.includes('sessionContextSurfaceFor'),
          `${file} builds sessionContextSurface inline; use sessionContextSurfaceFor() so every ` +
            'host polls the one shared tail read at the same liveness-gated pace',
        ).toBe(true);
      }
      if (block.includes('conversationSurface')) {
        expect(
          block.includes('conversationSurfaceFor'),
          `${file} builds conversationSurface inline; use conversationSurfaceFor() so WHICH surface ` +
            'fills the slot (channel feed, session chat, discussion, transcript) is decided in ' +
            'one place and can never drift per host',
        ).toBe(true);
      }
      if (block.includes('attachments=')) {
        for (const owner of portOwners(file)) {
          expect(
            readFileSync(owner, 'utf8').includes('attachmentsFor'),
            `${owner} builds its attachments port by hand; use attachmentsFor() so every host ` +
              'treats an absent seam the same way',
          ).toBe(true);
        }
      }
      if (block.includes('membershipAuthoring')) {
        // The authoring lane holds state, so the composer is a HOOK called
        // once per host (`useMembershipSurface`) with `authoringFor(detail)`
        // at the mount — the direction/picker/refusal mapping must not be
        // rebuilt per host, which is exactly how the first four copies of
        // this wiring drifted apart.
        for (const owner of portOwners(file)) {
          expect(
            readFileSync(owner, 'utf8').includes('useMembershipSurface'),
            `${owner} builds membershipAuthoring by hand; use useMembershipSurface() so every ` +
              'host maps the registry block the same way',
          ).toBe(true);
        }
        expect(
          block.includes('authoringFor('),
          `${file} passes membershipAuthoring from somewhere other than authoringFor(detail); ` +
            'the per-subject mapping lives in the shared surface',
        ).toBe(true);
      }
    }
  });

  /*
   * WHAT THIS PAIR OF ASSERTIONS CAN AND CANNOT PROVE, stated because the
   * earlier single assertion here was believed to prove more than it did.
   *
   * It required the STRING `onAttachmentUploaded` to appear in the mount block
   * and nothing else. It therefore stayed green for the entire life of a
   * defect in which all four hosts passed `() => data.pull?.(id)` — a call that
   * cannot refresh an open panel, because `pull` early-returns whenever the
   * detail is already cached and an open panel's always is. The prop was spelt
   * correctly and did nothing, which is precisely the state a wiring guard is
   * supposed to make impossible.
   *
   * A scan cannot execute a callback, so the second assertion below names the
   * verb instead: the refetch must be the INVALIDATING one, and `pull` is
   * explicitly refused in this position. What a scan is still uniquely good at
   * is catching a host nobody has written yet, which is why it stays.
   *
   * THE EFFECT ITSELF is proved by execution, in `attachment-refresh.test.tsx`:
   * a real `useGateData` over a fake seam, an upload landing, and the strip
   * gaining a row it did not have.
   */
  it('refetches the anchor once an upload lands', () => {
    // The new `attached_to` edge arrives on the entity's own detail, so a host
    // that uploads without refetching shows the strip's spinner clearing and no
    // new row — which reads exactly like a failed upload.
    for (const { file, block } of mounts) {
      if (!block.includes('attachments=')) continue;
      expect(
        block.includes('onAttachmentUploaded'),
        `${file} uploads without refetching, so a landed attachment would not appear until ` +
          'the panel is reopened',
      ).toBe(true);
    }
  });

  it('refetches with the INVALIDATING verb — `pull` cannot refresh an open panel', () => {
    for (const { file, block } of mounts) {
      if (!block.includes('attachments=')) continue;
      const wiring = block
        .split('\n')
        .filter((line) => line.includes('onAttachmentUploaded'))
        .join('\n');
      expect(
        wiring.includes('refetchDetail'),
        `${file} wires onAttachmentUploaded to something other than refetchDetail(). The ` +
          'anchor must be RE-READ; a cache-fill call is a no-op on a panel that is already open',
      ).toBe(true);
      expect(
        /\bpull\b/.test(wiring),
        `${file} wires onAttachmentUploaded to pull(). pull() early-returns when the detail is ` +
          'already cached — which an open panel\'s always is — so the strip would never update',
      ).toBe(false);
    }
  });
});

describe('every PhoneEntityPage mount can show a file', () => {
  /* The page most kinds have on a phone. It drew no picture, no film and no
     download for anybody who opened an entry from a link, and nothing said so. */
  it('passes downloadHref at every mount', () => {
    const mounts = sourceFiles(SRC)
      .flatMap((file) => mountBlocks(readFileSync(file, 'utf8'), '<PhoneEntityPage').map((block) => ({ file, block })));
    expect(mounts.length).toBeGreaterThanOrEqual(2);
    for (const { file, block } of mounts) {
      expect(block.includes('downloadHref='), `a <PhoneEntityPage> in ${file} cannot fetch a file`).toBe(true);
    }
  });
});

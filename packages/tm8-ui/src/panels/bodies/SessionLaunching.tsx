/**
 * AN AGENT ON ITS WAY (task 01a182d2): what stands there from the press until it
 * works. What was started, the steps as they are taken, how long it has been,
 * and when it fails the server's own reason with a way to change it and try
 * again.
 *
 * CONTRACT: presentation only. In: a `LaunchPageModel` (`launch-handoff/page`,
 * the one place its state is decided) and, from context, the page's host
 * (`launch-handoff/page-host`; absent ⇒ no buttons). Out: the verbs' calls.
 *
 * ONE PAGE ON BOTH SIDES OF THE SWAP. Work's launch tab draws it before the
 * node has answered, and the session's work view draws it while the session
 * boots — so the moment the tab becomes the session's, the viewer sees the
 * same page carry on, not a second one replacing it.
 *
 * AND THE SAME HEAD AS THE PAGE THAT FOLLOWS (`agents-board/AgentProgress`):
 * its name, how it stands and for how long, and who does it on what, in one
 * column of the same width. Only what is under it changes when it works.
 */
import { useEffect, useState } from 'react';
import {
  BOOT_STALE_MS,
  bootIsFresh,
  formatElapsed,
  launchPageModel,
  retireLaunch,
  useLaunchForSession,
  useLaunchPageHost,
  type BootingSession,
  type BootStep,
  type LaunchPageModel,
  type LaunchPageState,
  type PhaseMark,
} from '../../launch-handoff';
import { Button, StateMark, VectorIcon } from '../../kit';
import type { StateTone } from '../../domain/words';
import '../../agents-board/agent-progress.css';
import './session-launching.css';

const STANDS: Record<Exclude<LaunchPageState, 'live'>, readonly [word: string, tone: StateTone]> = {
  starting: ['Starting', 'run'],
  checking: ['Checking whether it started', 'run'],
  reconnecting: ['Reconnecting', 'run'],
  booting: ['Starting', 'run'],
  failed: ['It did not start', 'trouble'],
};

/** Status is never colour alone (tokens.css): every mark also says itself. */
const MARK_WORDS: Record<PhaseMark, string> = {
  done: 'done',
  active: 'in progress',
  pending: 'not yet',
  failed: 'failed',
};

/**
 * Elapsed ms since `startedAt`, ticking while `running`: tenths matter for
 * the first ten seconds, whole seconds after, so the timer slows with them.
 */
function useElapsed(startedAt: number, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      timer = setTimeout(tick, at - startedAt < 10_000 ? 100 : 1_000);
    };
    tick();
    return () => clearTimeout(timer);
  }, [startedAt, running]);
  return Math.max(0, now - startedAt);
}

/**
 * What a session's work view shows for its boot: the page while it boots, or
 * null once the session's own surfaces should show.
 *
 *   - Booting is shown only while the boot is PLAUSIBLY LIVE: this window
 *     launched it, or its last phase change (else its birth) is inside the
 *     node's lost-session window. A session stuck in `spawning` past that —
 *     a node that crashed mid-boot — gets its surfaces back; `stale` lets the
 *     view say, in one line, that it never finished starting.
 *   - A failed boot stays on the page only when this window launched it — it
 *     holds the launch, so it can offer the retry; any other failed session is
 *     the work view's to tell.
 */
export function useSessionLaunching(boot: BootingSession | null): { page: LaunchPageModel | null; stale: boolean } {
  const record = useLaunchForSession(boot?.id);
  /* A recorded boot overwrites its phase with `failed`, so the last step seen
     is kept to put the failure on the row after it. */
  const step = boot?.bootPhase && boot.bootPhase !== 'failed' ? boot.bootPhase : null;
  const [lastStep, setLastStep] = useState<BootStep | null>(step);
  useEffect(() => {
    if (step) setLastStep(step);
  }, [step]);
  const model = boot ? launchPageModel(record, boot, step ?? lastStep) : null;
  /* Freshness is a fact about the CLOCK, so the view re-asks at the moment it
     would change: a boot on screen when it crosses the lost-session window
     gives way to its surfaces without anything else re-rendering it. */
  const [, setCrossed] = useState(0);
  const freshUntil = boot && model?.state === 'booting' && !record
    ? Date.parse(boot.bootPhaseAt ?? boot.createdAt) + BOOT_STALE_MS
    : Number.NaN;
  useEffect(() => {
    if (!Number.isFinite(freshUntil)) return;
    const wait = freshUntil - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setCrossed((n) => n + 1), wait + 50);
    return () => clearTimeout(timer);
  }, [freshUntil]);
  /* Live: the launch has nothing left to say — retire its record (the page
     gives way to the surfaces; the prompt body need not outlive this). */
  const retire = model?.state === 'live' && record ? record.id : null;
  useEffect(() => {
    if (retire) retireLaunch(retire);
  }, [retire]);
  if (model?.state === 'booting') {
    return record || bootIsFresh(boot!, Date.now()) ? { page: model, stale: false } : { page: null, stale: true };
  }
  if (model?.state === 'failed' && model.launchId) return { page: model, stale: false };
  return { page: null, stale: false };
}

const ART = { done: ['M3.5 8.5l3 3 6-7'], failed: ['M4.5 4.5l7 7', 'M11.5 4.5l-7 7'] } as const;

/** `named`: nothing above it says what it is called. */
export function SessionLaunching({ model, named = true }: { model: LaunchPageModel; named?: boolean }) {
  const actions = useLaunchPageHost();
  const running = model.state === 'starting' || model.state === 'checking' || model.state === 'reconnecting' || model.state === 'booting';
  const elapsed = useElapsed(model.startedAt, running);
  const [word, tone] = STANDS[model.state === 'live' ? 'booting' : model.state];
  const { launchId, failure } = model;
  const act = actions && launchId ? { ...actions, launchId } : null;
  /* It begins with a name, which stands as somebody wrote it. Without one it begins with a word of ours. */
  const line = model.facts.join(', ').replace(/^(?:on|in|its|no) /, (word) => word.charAt(0).toUpperCase() + word.slice(1));

  return (
    <section className="ap slaunch" data-testid="session-launching" data-state={model.state} aria-busy={running} aria-label={`${word}: ${model.title}`}>
      <div className="ap__in">
        {named ? <h1 className="ap-name">{model.title}</h1> : null}
        <header className="ap-standing">
          <p className="ap-standing__state">
            <span role="status"><StateMark tone={tone}>{word}</StateMark></span>
            {running ? <span className="slaunch__clock">for <span data-testid="session-launching-clock">{formatElapsed(elapsed)}</span></span> : null}
          </p>
          {line ? <p className="ap-quiet" data-testid="session-launching-line">{line}.</p> : null}
        </header>

        <ol aria-label="How far it is">
          {model.phases.map((row) => (
            <li key={row.id} data-mark={row.mark} data-testid={`session-launching-phase-${row.id}`}>
              <span className="slaunch__mark" aria-hidden="true">{row.mark === 'done' || row.mark === 'failed' ? <VectorIcon paths={ART[row.mark]} size={14} strokeWidth={1.8} /> : null}</span>
              <span className="slaunch__says">{row.says}</span>
              {row.id === 'admitted' && row.mark === 'done' && model.admittedMs !== null ? <span className="slaunch__took">{formatElapsed(model.admittedMs)}</span> : null}
              <span className="kit-hidden">{`, ${MARK_WORDS[row.mark]}`}</span>
            </li>
          ))}
        </ol>

        {model.state === 'reconnecting' ? <p className="ap-quiet" data-testid="session-launching-reconnecting">Finding out how far its start is.</p> : null}
        {model.state === 'checking' ? (
          <p className="ap-quiet" data-testid="session-launching-checking">The server did not answer in time. tm8 looks whether the agent started, so that it does not start twice.</p>
        ) : null}

        {failure ? (
          <div className="slaunch__failure" role="alert" data-testid="session-launching-failure">
            <p>{failure.message}</p>
            {act ? (
              <div className="slaunch__acts">
                {failure.candidates.map((c) => <Button key={c.id} onClick={() => act.choose(act.launchId, c.id)}>{`Open “${c.title}”`}</Button>)}
                <Button look="primary" data-testid="session-launching-retry" onClick={() => act.editAndRetry(act.launchId)}>Change it and try again</Button>
                <Button look="quiet" data-testid="session-launching-dismiss" onClick={() => act.dismiss(act.launchId)}>Close</Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

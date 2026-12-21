/**
 * SERVER HEALTH AT A GLANCE — the account card's reading of the status strip.
 *
 * Same two reads, same refresh and the same audience as the strip
 * (`useStatusStrip`): host figures only for a viewer the node answers (node
 * admins), live counts for everyone. What changes is the drawing. The stacked
 * strip showed seven raw numbers in small caps; this shows three labelled
 * bars, one sentence that says whether anything needs attention, and the
 * counts.
 *
 * Bars turn amber at 75% and red at 90% (`toneOfFraction`, the strip's own
 * thresholds). Colour never carries the meaning alone: the sentence names
 * the problem and every bar prints its figure.
 */
import type { NodeMetricsView, SpaceId } from '@tm8/contract';

import type { LivenessSnapshot, Seam } from '../data/seam';
import { DASH, formatBytes, formatDuration, formatPercent, toneOfFraction, type Tone } from './format';
import { useStatusStrip } from './useStatusStrip';
import './server-health.css';

export interface ServerHealthProps {
  seam: Seam;
  spaceId: SpaceId;
}

export interface HealthSummary {
  tone: Tone;
  text: string;
}

interface Gauges {
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  loadTone: Tone;
}

function gaugesOf(host: NodeMetricsView): Gauges {
  const load = host.loadAverage;
  return {
    cpu: host.cpu.percent === null ? null : host.cpu.percent / 100,
    memory: host.memory.totalBytes > 0 ? host.memory.usedBytes / host.memory.totalBytes : null,
    disk: host.disk && host.disk.totalBytes > 0 ? host.disk.usedBytes / host.disk.totalBytes : null,
    /* The strip's rule: load past the core count is busy, past 1.5x is very busy. */
    loadTone:
      load && host.cpu.cores > 0
        ? load[0] >= host.cpu.cores * 1.5
          ? 'alert'
          : load[0] >= host.cpu.cores
            ? 'warn'
            : 'normal'
        : 'normal',
  };
}

const RANK: Record<Tone, number> = { normal: 0, warn: 1, alert: 2 };

/**
 * One line for the whole server. The worst problem leads; a second one is
 * added when there is one, and nothing past that, so it stays a glance.
 */
export function healthSummary(host: NodeMetricsView): HealthSummary {
  const g = gaugesOf(host);
  const cpuTone = toneOfFraction(g.cpu);
  const busy: Tone = RANK[cpuTone] >= RANK[g.loadTone] ? cpuTone : g.loadTone;
  const issues: HealthSummary[] = [
    { tone: toneOfFraction(g.disk), text: toneOfFraction(g.disk) === 'alert' ? 'Disk almost full' : 'Disk filling up' },
    { tone: toneOfFraction(g.memory), text: toneOfFraction(g.memory) === 'alert' ? 'Memory almost full' : 'Memory running high' },
    { tone: busy, text: busy === 'alert' ? 'Server very busy' : 'Server busy' },
  ]
    .filter((issue) => issue.tone !== 'normal')
    .sort((a, b) => RANK[b.tone] - RANK[a.tone]);
  if (issues.length === 0) return { tone: 'normal', text: 'Running well' };
  return { tone: issues[0]!.tone, text: issues.slice(0, 2).map((i) => i.text).join('. ') };
}

function Bar({
  label,
  fraction,
  value,
  title,
  testId,
}: {
  label: string;
  fraction: number | null;
  value: string;
  title: string;
  testId: string;
}) {
  const tone = toneOfFraction(fraction);
  const percent = fraction === null ? 0 : Math.max(0, Math.min(100, Math.round(fraction * 100)));
  return (
    <div className={`srvhealth__bar srvhealth__bar--${tone}`} title={title} data-testid={testId}>
      <span className="srvhealth__label">{label}</span>
      <span
        className="srvhealth__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={fraction === null ? 'Not measured' : value}
      >
        <span className="srvhealth__fill" style={{ width: `${percent}%` }} />
      </span>
      <span className="srvhealth__value">{value}</span>
    </div>
  );
}

function HostHealth({ host, stale }: { host: NodeMetricsView; stale: boolean }) {
  const g = gaugesOf(host);
  const summary = healthSummary(host);
  const load = host.loadAverage;
  return (
    <>
      <div className="srvhealth__top">
        <span className="srvhealth__title">Server</span>
        <span className={`srvhealth__summary srvhealth__summary--${summary.tone}`} role="status" data-testid="server-health-summary">
          <span className="srvhealth__dot" aria-hidden />
          {summary.text}
        </span>
      </div>
      <Bar
        label="CPU"
        fraction={g.cpu}
        value={formatPercent(g.cpu)}
        title={`${g.cpu === null ? 'Not measured' : `${formatPercent(g.cpu)} busy`} across ${host.cpu.cores} cores`}
        testId="server-health-cpu"
      />
      <Bar
        label="Memory"
        fraction={g.memory}
        value={`${formatBytes(host.memory.usedBytes).replace(' GB', '')} of ${formatBytes(host.memory.totalBytes)}`}
        title={`${formatPercent(g.memory)} of memory in use, not counting cache the system can free`}
        testId="server-health-memory"
      />
      {host.disk ? (
        <Bar
          label="Disk"
          fraction={g.disk}
          value={formatPercent(g.disk)}
          title={`${formatBytes(host.disk.usedBytes)} used of ${formatBytes(host.disk.totalBytes)} on ${host.disk.path}`}
          testId="server-health-disk"
        />
      ) : null}
      <p className="srvhealth__detail" data-testid="server-health-detail">
        {load ? (
          <span title={`Load average ${load.map((l) => l.toFixed(2)).join(' / ')} over 1, 5 and 15 minutes on ${host.cpu.cores} cores`}>
            Load {load[0].toFixed(2)}
          </span>
        ) : null}
        <span
          title={`The tm8 server process: ${formatBytes(host.process.rssBytes)} in memory, ${formatBytes(host.process.heapUsedBytes)} JS heap, up ${formatDuration(host.process.uptimeSeconds)}`}
        >
          tm8 uses {formatBytes(host.process.rssBytes)}
        </span>
        {stale ? <span className="srvhealth__stale">Last reading. The latest check failed.</span> : null}
      </p>
    </>
  );
}

function Counts({ liveness }: { liveness: LivenessSnapshot | null }) {
  const sessions = liveness?.liveSessionCount ?? null;
  const chats = liveness?.liveChatCount ?? null;
  const working = liveness?.workingChatCount ?? null;
  const show = (n: number | null) => (n === null ? DASH : String(n));
  return (
    <div className="srvhealth__counts">
      <span
        className="srvhealth__count"
        title={sessions === null ? 'Not measured yet' : 'Work sessions running in this space'}
        data-testid="server-health-sessions"
      >
        <strong>{show(sessions)}</strong> {sessions === 1 ? 'session' : 'sessions'}
      </span>
      <span
        className="srvhealth__count"
        title={chats === null ? 'Not measured yet' : 'Chats open in this space'}
        data-testid="server-health-chats"
      >
        <strong>{show(chats)}</strong> {chats === 1 ? 'chat' : 'chats'}
        {working ? <span className="srvhealth__working">{working} answering</span> : null}
      </span>
    </div>
  );
}

export function ServerHealth({ seam, spaceId }: ServerHealthProps) {
  const { host, hostAccess, hostStale, liveness } = useStatusStrip(seam, spaceId);
  return (
    <section className="srvhealth" aria-label="Server status" data-testid="server-health">
      {hostAccess === 'granted' && host ? <HostHealth host={host} stale={hostStale} /> : null}
      <Counts liveness={liveness} />
    </section>
  );
}

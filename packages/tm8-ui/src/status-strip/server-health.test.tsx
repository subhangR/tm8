// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeMetricsView, SpaceId } from '@tm8/contract';

import type { LivenessSnapshot, Seam } from '../data/seam';
import { ServerHealth, healthSummary } from './ServerHealth';

const SPACE = '00000000-0000-4000-8000-0000000000aa' as SpaceId;
const GB = 1024 ** 3;

function metrics(over: Partial<NodeMetricsView> = {}): NodeMetricsView {
  return {
    sampledAt: '2026-12-21T07:00:00.000Z',
    cpu: { percent: 23.4, cores: 10 },
    memory: { totalBytes: 32 * GB, usedBytes: 16 * GB },
    loadAverage: [2.1, 2.0, 1.9],
    disk: { path: '/data', totalBytes: 1000 * GB, usedBytes: 400 * GB },
    process: { rssBytes: 601 * 1024 ** 2, heapUsedBytes: 200 * 1024 ** 2, uptimeSeconds: 3725 },
    hostUptimeSeconds: 100_000,
    ...over,
  };
}

function seamWith(host: (() => Promise<NodeMetricsView>) | null, live: Partial<LivenessSnapshot> = {}): Seam {
  const snap = {
    spaceId: SPACE,
    liveEntityIds: [],
    nodeBootId: 'boot',
    checkedAt: '2026-12-21T07:00:00.000Z',
    eventHwm: 1,
    liveSessionCount: 0,
    liveChatCount: 1,
    workingChatCount: 0,
    ...live,
  } as LivenessSnapshot;
  return {
    ...(host ? { nodeMetrics: vi.fn(host) } : {}),
    liveness: { refresh: vi.fn(async () => snap), onChange: () => () => {}, statusOf: () => 'unknown' },
  } as unknown as Seam;
}

afterEach(cleanup);

describe('healthSummary', () => {
  it('says the server is running well when nothing is high', () => {
    expect(healthSummary(metrics())).toEqual({ tone: 'normal', text: 'Running well' });
  });

  it('leads with the worst problem and adds one more', () => {
    const summary = healthSummary(
      metrics({
        cpu: { percent: 82, cores: 10 },
        disk: { path: '/data', totalBytes: 1000 * GB, usedBytes: 940 * GB },
      }),
    );
    expect(summary).toEqual({ tone: 'alert', text: 'Disk almost full. Server busy' });
  });

  it('counts a load past the core count as busy even when CPU reads low', () => {
    expect(healthSummary(metrics({ loadAverage: [16, 12, 10] }))).toEqual({ tone: 'alert', text: 'Server very busy' });
    expect(healthSummary(metrics({ memory: { totalBytes: 32 * GB, usedBytes: 25 * GB } }))).toEqual({
      tone: 'warn',
      text: 'Memory running high',
    });
  });
});

describe('ServerHealth', () => {
  it('draws labelled meters, the summary and the counts for a node admin', async () => {
    render(
      <ServerHealth
        seam={seamWith(async () => metrics({ disk: { path: '/data', totalBytes: 1000 * GB, usedBytes: 940 * GB } }))}
        spaceId={SPACE}
      />,
    );
    await waitFor(() => expect(screen.queryByTestId('server-health-cpu')).not.toBeNull());
    expect(screen.getByRole('meter', { name: 'CPU' }).getAttribute('aria-valuenow')).toBe('23');
    expect(screen.getByRole('meter', { name: 'Disk' }).getAttribute('aria-valuenow')).toBe('94');
    expect(screen.getByTestId('server-health-disk').className).toContain('srvhealth__bar--alert');
    expect(screen.getByTestId('server-health-memory').textContent).toBe('Memory16 of 32 GB');
    expect(screen.getByTestId('server-health-summary').textContent).toBe('Disk almost full');
    expect(screen.getByTestId('server-health-detail').textContent).toContain('Load 2.10');
    expect(screen.getByTestId('server-health-detail').textContent).toContain('tm8 uses 601 MB');
    await waitFor(() => expect(screen.getByTestId('server-health-chats').textContent).toBe('1 chat'));
    expect(screen.getByTestId('server-health-sessions').textContent).toBe('0 sessions');
  });

  it('shows only the counts to a viewer the node refuses', async () => {
    const refused = async () => {
      throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
    };
    render(<ServerHealth seam={seamWith(refused, { liveSessionCount: 2, liveChatCount: 3, workingChatCount: 1 })} spaceId={SPACE} />);
    await waitFor(() => expect(screen.getByTestId('server-health-sessions').textContent).toBe('2 sessions'));
    expect(screen.getByTestId('server-health-chats').textContent).toBe('3 chats1 answering');
    expect(screen.queryByTestId('server-health-cpu')).toBeNull();
    expect(screen.queryByTestId('server-health-summary')).toBeNull();
  });
});

// @vitest-environment jsdom
/**
 * Settings → Configs draws what `spaces.configs` answers and nothing else:
 * grouped settings with a plain name, value and where each is changed; the
 * technical name, default, definition and exact route under "Technical
 * details"; a secret as presence only; the server's own reason when node env
 * is withheld.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConfigKnobView, SpaceConfigsView } from '@tm8/contract';
import { ConfigsSection, settingTitle, valueLabel } from './ConfigsSection';

afterEach(cleanup);

const knob = (over: Partial<ConfigKnobView>): ConfigKnobView => ({
  name: 'X', group: 'G', summary: 's', value: { kind: 'unset' }, source: 'default',
  default: null, definedAt: 'a.ts:1', change: 'env', ...over,
});

const VIEW: SpaceConfigsView = {
  spaceId: 's1',
  node: {
    visible: true,
    knobs: [
      knob({ name: 'TM8_DB_POOL_MAX', group: 'Storage & database', value: { kind: 'value', text: '16' }, source: 'env', default: '8', definedAt: 'packages/server/src/http/config.ts:471' }),
      knob({ name: 'TYPESAFE_API_KEY', group: 'Keys', value: { kind: 'secret', present: true }, source: 'env' }),
    ],
  },
  cli: [knob({ name: 'TM8_BASE_URL', group: 'CLI', value: { kind: 'unobservable', reason: 'r' }, source: 'env' })],
  code: [knob({ name: 'MEMORY_TICK_LIMIT', group: 'Jev selection', value: { kind: 'value', text: '32' }, source: 'code', change: 'code' })],
  teammates: [{ id: 't1', name: 'Ada', knobs: [knob({ name: 'capabilities.launch.harnessSurface', group: 'Teammate launch', value: { kind: 'value', text: 'minimal' }, source: 'persona', change: 'persona' })] }],
  profiles: [],
};

describe('ConfigsSection', () => {
  it('renders every knob the server returns, grouped, with a plain name, its value and where it is changed', async () => {
    render(<ConfigsSection heading="Configs" load={async () => VIEW} />);
    const pool = await screen.findByTestId('config-TM8_DB_POOL_MAX');
    expect(pool.textContent).toContain('Database pool maximum');
    expect(pool.textContent).toContain('16');
    expect(pool.textContent).toContain('Set on the server');
    expect(pool.textContent).toContain('The default is 8.');
    expect(pool.textContent).toContain('Cannot be changed here. A server admin sets it, then restarts the server.');
    expect(screen.getByTestId('config-TYPESAFE_API_KEY').textContent).toContain('Set (value hidden)');
    const limit = screen.getByTestId('config-MEMORY_TICK_LIMIT');
    expect(limit.textContent).toContain('Built in');
    expect(limit.textContent).toContain('It changes only with a new version of tm8.');
    expect(screen.getByTestId('config-capabilities.launch.harnessSurface').textContent).toContain('Set on the teammate');
    expect(screen.getByTestId('config-TM8_BASE_URL').textContent).toContain('Set on your own computer');
    expect(screen.getByText('Storage & database')).toBeTruthy();
  });

  it('keeps the technical name, default, definition and exact route under Technical details', async () => {
    render(<ConfigsSection heading="Configs" load={async () => VIEW} />);
    const pool = await screen.findByTestId('config-TM8_DB_POOL_MAX');
    const tech = pool.querySelector('details') as HTMLDetailsElement;
    expect(within(tech).getByText('Technical details')).toBeTruthy();
    expect(tech.textContent).toContain('TM8_DB_POOL_MAX');
    expect(tech.textContent).toContain('Default8');
    expect(tech.textContent).toContain('packages/server/src/http/config.ts:471');
    expect(tech.textContent).toContain('set TM8_DB_POOL_MAX in the server environment and restart');
    // Outside the disclosure the row carries no file path and no variable name.
    const outside = (pool.textContent ?? '').replace(tech.textContent ?? '', '');
    expect(outside).not.toContain('config.ts');
    expect(outside).not.toContain('TM8_DB_POOL_MAX');
    expect(screen.getByTestId('config-MEMORY_TICK_LIMIT').textContent).toContain('code change');
    expect(screen.getByTestId('config-capabilities.launch.harnessSurface').textContent).toContain('edit the teammate');
    const cli = screen.getByTestId('config-TM8_BASE_URL');
    expect(cli.textContent).toContain('set TM8_BASE_URL in your shell');
    expect(cli.textContent).toContain('You set it on the computer where you run the tm8 command.');
  });

  it('a search narrows every family by plain name, technical name or summary, and says how many match', async () => {
    render(<ConfigsSection heading="Configs" load={async () => VIEW} />);
    await screen.findByTestId('config-TM8_DB_POOL_MAX');
    const search = screen.getByRole('searchbox', { name: 'Find a setting' });
    fireEvent.change(search, { target: { value: 'database pool' } });
    expect(screen.getByTestId('config-TM8_DB_POOL_MAX')).toBeTruthy();
    expect(screen.queryByTestId('config-TYPESAFE_API_KEY')).toBeNull();
    expect(screen.queryByTestId('configs-part-code')).toBeNull();
    expect(screen.getByTestId('configs-search-count').textContent).toBe('1 setting matches');
    expect((screen.getByTestId('configs-part-node') as HTMLDetailsElement).open).toBe(true);
    fireEvent.change(search, { target: { value: 'tm8_base_url' } });
    expect(screen.getByTestId('config-TM8_BASE_URL')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'nothing-like-this' } });
    expect(screen.getByTestId('configs-search-count').textContent).toBe('No settings match');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.getByTestId('config-TYPESAFE_API_KEY')).toBeTruthy();
  });

  it('derives a plain title from a technical name', () => {
    expect(settingTitle('TM8_DB_POOL_MAX')).toBe('Database pool maximum');
    expect(settingTitle('ANTHROPIC_API_KEY')).toBe('Anthropic API key');
    expect(settingTitle('capabilities.launch.harnessSurface')).toBe('Harness surface');
    expect(settingTitle('TM8_PUBLIC_ORIGIN')).toBe('Public origin');
  });

  it('states the server reason when node env is withheld', async () => {
    const hidden: SpaceConfigsView = { ...VIEW, node: { visible: false, reason: 'node admins only' } };
    render(<ConfigsSection heading="Configs" load={async () => hidden} />);
    expect((await screen.findByTestId('configs-node-hidden')).textContent).toBe('node admins only');
    expect(screen.queryByTestId('config-TM8_DB_POOL_MAX')).toBeNull();
  });

  it('says a failed read out loud', async () => {
    render(<ConfigsSection heading="Configs" load={async () => { throw new Error('forbidden'); }} />);
    expect(await screen.findByText('Configs could not be read.')).toBeTruthy();
  });

  it('labels secrets by presence only', () => {
    expect(valueLabel({ kind: 'secret', present: false })).toBe('not set');
    expect(valueLabel({ kind: 'secret', present: true })).toBe('set (value hidden)');
  });
});

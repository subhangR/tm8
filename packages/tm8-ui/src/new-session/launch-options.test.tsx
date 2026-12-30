// @vitest-environment jsdom
/**
 * What the launch dialog hides behind two buttons: the person's own Claude
 * connectors, and the closed rows of ···. Each must reach the spawn, and
 * nothing may reach it that was not switched on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor, within } from '@testing-library/react';
import type { ClaudeConnectorsView, ProjectId } from '@tm8/contract';

import { LaunchOptionsProvider, type LaunchOptionsPort } from './launch-options';
import { inLaunchOrder, projectWords } from './launch-projects';
import { renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });

const url = (label: string) => `https://${label.toLowerCase()}.example/mcp`;
const row = (label: string, state: 'ready' | 'needs-sign-in' = 'ready') => ({ name: `claude.ai ${label}`, label, url: url(label), state, tools: state === 'ready' ? 3 : null });
const view = (over: Partial<ClaudeConnectorsView> = {}): ClaudeConnectorsView => ({
  login: 'member', unavailable: null, connectors: [row('Figma'), row('Gmail'), row('Notion', 'needs-sign-in')],
  checkedAt: new Date().toISOString(), checking: false, problem: null, ...over,
});
const open = (port: LaunchOptionsPort, over: Parameters<typeof renderPopup>[0] = {}) =>
  renderPopup(over, (card) => <LaunchOptionsProvider port={port}>{card}</LaunchOptionsProvider>);
const GMAIL = { name: 'claude.ai Gmail', url: url('Gmail') };

describe('the connectors of the person’s own Claude account', () => {
  it('are off: nothing is asked and nothing is sent until the list is opened and one is switched on', async () => {
    const claudeConnectors = vi.fn(async () => view());
    const dialog = open({ claudeConnectors });
    await dialog.ready();
    expect(claudeConnectors).not.toHaveBeenCalled();
    expect((await dialog.spawn()).claudeConnectors).toBeUndefined();
  });

  it('exactly the one that is switched on is sent, and the button counts it', async () => {
    const dialog = open({ claudeConnectors: async () => view() });
    fireEvent.click(dialog.getByTestId('lcd3-connectors-button'));
    fireEvent.click(await dialog.findByTestId('claude-connector-Gmail'));
    expect(dialog.getByTestId('lcd3-connectors-button').textContent).toContain('1 connector');
    expect((await dialog.spawn()).claudeConnectors).toEqual([GMAIL]);
  });

  it('one that a session cannot use has no switch, only its name and where to sign in', async () => {
    const dialog = open({ claudeConnectors: async () => view() });
    fireEvent.click(dialog.getByTestId('lcd3-connectors-button'));
    fireEvent.click(await dialog.findByTestId('claude-connectors-other'));
    expect(dialog.queryByTestId('claude-connector-Notion')).toBeNull();
    expect(dialog.getByTestId('claude-connectors').textContent).toMatch(/NotionSign in again/);
  });

  it('are remembered for that teammate only when asked to', async () => {
    const port = { claudeConnectors: async () => view() };
    const first = open(port);
    fireEvent.click(first.getByTestId('lcd3-connectors-button'));
    fireEvent.click(await first.findByTestId('claude-connector-Gmail'));
    await first.spawn();
    first.unmount();
    const second = open(port);
    await second.ready();
    expect(second.getByTestId('lcd3-connectors-button').textContent).toContain('Connectors');
    fireEvent.click(second.getByTestId('lcd3-connectors-button'));
    fireEvent.click(await second.findByTestId('claude-connector-Gmail'));
    fireEvent.click(second.getByTestId('claude-connectors-remember'));
    await second.spawn();
    second.unmount();
    const third = open(port);
    await waitFor(() => expect(third.getByTestId('lcd3-connectors-button').textContent).toContain('1 connector'));
    expect((await third.spawn()).claudeConnectors).toEqual([GMAIL]);
  });

  it('a remembered one that stopped working is left out, and said', async () => {
    localStorage.setItem('tm8.launch.claudeConnectors.v1', JSON.stringify({ 'tm-forge': [GMAIL] }));
    const dialog = open({ claudeConnectors: async () => view({ connectors: [row('Figma'), row('Gmail', 'needs-sign-in')] }) });
    await waitFor(() => expect(dialog.getByTestId('claude-connectors-lost').textContent).toContain('Gmail cannot be used now'));
    expect((await dialog.spawn()).claudeConnectors).toBeUndefined();
  });

  it('a login without them says why, and a remembered pick is not sent', async () => {
    localStorage.setItem('tm8.launch.claudeConnectors.v1', JSON.stringify({ 'tm-forge': [GMAIL] }));
    const dialog = open({ claudeConnectors: async () => view({ login: null, unavailable: 'This session runs on the space’s Claude login.', connectors: [], checkedAt: null }) });
    await waitFor(() => expect(dialog.getByTestId('claude-connectors-none').textContent).toContain('the space’s Claude login'));
    expect((await dialog.spawn()).claudeConnectors).toBeUndefined();
  });

  it('a server that does not know the question yet says so, and Launch still works', async () => {
    const dialog = open({ claudeConnectors: async () => { throw Object.assign(new Error('no operation bound to GET /v2/…'), { code: 'not_found' }); } });
    fireEvent.click(dialog.getByTestId('lcd3-connectors-button'));
    await waitFor(() => expect(dialog.getByTestId('claude-connectors-none').textContent).toContain('needs the newer version'));
    expect((await dialog.spawn()).claudeConnectors).toBeUndefined();
  });

  it('another tool has none, and the node is not asked', async () => {
    const claudeConnectors = vi.fn(async () => view());
    const dialog = open({ claudeConnectors }, { teammates: [{ id: 'tm-c', label: 'coder', agentTool: 'codex', model: 'gpt-5.6-sol' }] });
    fireEvent.click(dialog.getByTestId('lcd3-connectors-button'));
    expect(dialog.getByTestId('claude-connectors-none').textContent).toContain('Claude Code sessions only');
    expect(claudeConnectors).not.toHaveBeenCalled();
  });
});

describe('the rows of ···', () => {
  const row_ = (dialog: ReturnType<typeof open>, id: string) => { fireEvent.click(dialog.getByTestId(`lcd-g-${id}`)); };
  it('are closed, and each says its value', async () => {
    const dialog = open({});
    fireEvent.click(dialog.getByTestId('lcd-advanced-toggle'));
    const rows = within(dialog.getByTestId('lcd-groups')).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual(['Model loginAutomatic', 'GitHub loginAutomatic', 'HarnessDefault', 'PluginsDefault', 'Interaction profileAutomatic', 'Session nameAs the task', 'Reading limitsDefault']);
    expect(rows.every((r) => r.getAttribute('aria-expanded') === 'false')).toBe(true);
  });

  it('what is set there is sent', async () => {
    const dialog = open({
      spaceLogins: async () => ({ spaceId: 'sp-1', credentials: [{ id: 'cred-1', provider: 'anthropic', label: 'Team', status: 'active', isDefault: false }] }) as never,
      profiles: [{ id: 'prof-1', name: 'Quiet', status: 'active' }] as never,
    });
    fireEvent.click(dialog.getByTestId('lcd-advanced-toggle'));
    row_(dialog, 'login');
    fireEvent.click(await dialog.findByTestId('lcd-credential-space:cred-1'));
    row_(dialog, 'github');
    fireEvent.click(dialog.getByTestId('lcd-github-credential-member'));
    row_(dialog, 'harness');
    fireEvent.click(dialog.getByTestId('lcd-harness-inherit'));
    row_(dialog, 'profile');
    fireEvent.click(dialog.getByTestId('lcd-profile-prof-1'));
    row_(dialog, 'name');
    fireEvent.change(dialog.getByTestId('lcd-session-name'), { target: { value: 'Night shift' } });
    expect(await dialog.spawn()).toMatchObject({
      credentialSources: { anthropic: 'space', github: 'member' }, spaceCredentialIds: { anthropic: 'cred-1' },
      harnessSurface: 'inherit', interactionProfileId: 'prof-1', title: 'Night shift',
    });
  });

  it('untouched, they send nothing', async () => {
    const input = await open({}).spawn();
    for (const key of ['credentialSources', 'spaceCredentialIds', 'harnessSurface', 'plugins', 'interactionProfileId', 'contextBudgets', 'claudeConnectors']) expect(input).not.toHaveProperty(key);
  });
});

describe('the project', () => {
  const ID = '01a00bbd-c383-703f-8c1a-000000000000';
  const projects = [
    { projectId: ID as ProjectId, name: ID, trusted: true, detail: 'trusted · /Users/me/code/notes' },
    { projectId: 'pj-a' as ProjectId, name: 'alpha', trusted: true },
    { projectId: 'pj-b' as ProjectId, name: 'beta', trusted: true },
  ];

  it('starts in one with a name, never one that has only an id', async () => {
    expect((await open({}, { projects }).spawn()).projectId).toBe('pj-a');
  });

  it('starts in the one used last here, whoever used it, and then in this person’s own last', async () => {
    const port = { lastProject: async () => 'pj-b' };
    const first = open(port, { projects });
    await waitFor(() => expect(first.getByTestId('nsx-workdir').textContent).toContain('beta'));
    fireEvent.click(first.getByTestId('nsx-workdir'));
    fireEvent.click(within(first.getByTestId('nsx-workdir-menu')).getByText('alpha'));
    await first.spawn();
    first.unmount();
    expect((await open(port, { projects }).spawn()).projectId).toBe('pj-a');
  });

  it('one without a name is called by its folder', () => {
    expect(projectWords(ID, 'trusted · /Users/me/code/notes')).toBe('notes');
    expect(projectWords(ID)).toBe('Unnamed project 01a00bbd');
    expect(inLaunchOrder(projects.map((p) => ({ id: p.projectId, name: p.name })), null).map((p) => p.id)).toEqual(['pj-a', 'pj-b', ID]);
  });
});

// @vitest-environment jsdom
/** THE START BOX: the words of the job and one press. Every choice says what holds now, and is one press away in plain words. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { LaunchTeammate } from '../domain/launch';
import { modelCatalog } from '../domain/model-catalog';
import { retiredWordsIn } from '../domain/words';
import { MobileSurfaceProvider } from '../mobile';
import { NewSessionComposer, type NewSessionComposerProps } from './NewSessionComposer';

afterEach(cleanup);

const TEAMMATES: readonly LaunchTeammate[] = [
  { id: 'tm-forge', name: 'forge', initial: 'F', model: 'claude-sonnet-5', agentTool: 'claude-code', owner: '@ada' },
  { id: 'tm-scout', name: 'scout', initial: 'S', model: 'claude-opus-5', agentTool: 'claude-code', owner: '@ada' },
];
const WORKDIRS = [
  { id: 'scratch', name: 'Scratch', detail: 'No project — a server-managed temporary directory.' },
  { id: 'pj-a', name: 'shop', detail: '~/code/shop' },
  { id: 'pj-b', name: 'vendor-import', detail: '', disabledReason: 'Nobody has said yet that this project can be trusted.' },
] as const;

const MODELS = modelCatalog('test');

function propsOf(over: Partial<NewSessionComposerProps>): NewSessionComposerProps {
  return {
    draft: 'Fix the flaky test.', onDraftChange: vi.fn(), onSubmit: vi.fn(), busy: false, refusal: null, derivedTitle: 'Fix the flaky test', title: '', onTitleChange: vi.fn(),
    workdirs: WORKDIRS, workdirId: 'pj-a', onPickWorkdir: vi.fn(), workdirMode: 'worktree', onWorkdirModeChange: vi.fn(), workdirChoosable: true,
    teammates: TEAMMATES, teammateId: null, onPickTeammate: vi.fn(), models: MODELS, model: 'claude-sonnet-5', onPickModel: vi.fn(), effort: 'high', onEffortChange: vi.fn(), accessMode: 'auto', onAccessModeChange: vi.fn(),
    credentialProviderLabel: 'Anthropic', credential: null, onCredentialChange: vi.fn(), mode: 'worker', onModeChange: vi.fn(), ...over,
  };
}
function box(over: Partial<NewSessionComposerProps> = {}, phone = false) {
  const props = propsOf(over);
  const tree = <NewSessionComposer {...props} />;
  const view = render(phone ? <MobileSurfaceProvider sheetHost={document.body}>{tree}</MobileSurfaceProvider> : tree);
  return { ...view, props };
}
/** A press by hand. They are counted. */
let presses = 0;
const press = (id: string | HTMLElement) => { presses += 1; fireEvent.click(typeof id === 'string' ? screen.getByTestId(id) : id); };
const pick = (menu: string, name: string) => press(within(screen.getByTestId(menu)).getByText(name));

describe('from the words to a running agent', () => {
  it('is one press with the choices as they stand, or Enter', () => {
    const { props } = box();
    presses = 0;
    press('nsx-send');
    expect([presses, vi.mocked(props.onSubmit).mock.calls.length]).toEqual([1, 1]);
    fireEvent.keyDown(screen.getByLabelText('What it should do'), { key: 'Enter' });
    expect(props.onSubmit).toHaveBeenCalledTimes(2);
    // Not in the middle of a word that is still being composed.
    fireEvent.keyDown(screen.getByLabelText('What it should do'), { key: 'Enter', isComposing: true });
    expect(props.onSubmit).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['who does it', 'forge', 'nsx-team', 'scout', 'onPickTeammate', 'tm-scout'],
    ['project', 'shop', 'nsx-workdir', 'No project', 'onPickWorkdir', 'scratch'],
    ['its own copy', 'Its own copy', 'nsx-copy', 'The project’s own folder', 'onWorkdirModeChange', 'project'],
    ['what it may do', 'Asks when unsure', 'nsx-perm', 'Never asks', 'onAccessModeChange', 'fullAccess'],
  ] as const)('the choice of %s says what holds now, is one press away, and one more takes another answer', (_what, now, id, other, change, value) => {
    const { props } = box();
    expect(screen.getByTestId(id).textContent).toBe(now);
    presses = 0;
    press(id);
    expect(presses).toBe(1);
    pick(`${id}-menu`, other);
    expect(props[change]).toHaveBeenCalledWith(value);
    // An answer closes its menu, and nothing has started.
    expect(screen.queryByTestId(`${id}-menu`)).toBeNull();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('the model control is the chat’s: it says the model and its effort, two presses take another model, and the effort is in the same place', () => {
    const { props } = box();
    const control = screen.getByTestId('nsx-model');
    expect(control.textContent).toBe('Claude Sonnet 5High');
    presses = 0;
    press(control);
    press('nsx-model-claude-opus-5');
    expect([presses, vi.mocked(props.onPickModel).mock.calls]).toEqual([2, [['claude-opus-5']]]);
    expect(screen.queryByTestId('nsx-model-menu')).toBeNull();
    press(control);
    press('nsx-model-effort-max');
    expect(props.onEffortChange).toHaveBeenCalledWith('max');
  });

  it('a model that would stop at its first step says until when, and cannot be taken', () => {
    const { props } = box({ modelChoices: MODELS.map((m) => ({ id: m.model, label: m.label, ...(m.model === 'claude-opus-5' ? { disabledReason: 'Used up until Thu, Dec 31, 13:00' } : {}) })) });
    press('nsx-model');
    press('nsx-model-all');
    const row = screen.getByTestId('nsx-model-claude-opus-5');
    expect(row.textContent).toContain('Used up until Thu, Dec 31, 13:00');
    press(row);
    expect(props.onPickModel).not.toHaveBeenCalled();
  });

  it('each of them, open, has no word of the machine on it', () => {
    const { container } = box({ harnessApplies: true, onHarnessChange: vi.fn(), onPluginsChange: vi.fn(), installedPlugins: [] });
    for (const id of ['nsx-model', 'nsx-team', 'nsx-workdir', 'nsx-copy', 'nsx-perm', 'nsx-dots']) {
      press(id);
      const menu = screen.getByTestId(`${id}-menu`);
      expect(menu.textContent).not.toBe('');
      expect(retiredWordsIn(`${container.textContent!} ${menu.textContent!}`)).toEqual([]);
    }
  });

  it('one menu is open at a time, and Escape closes it', () => {
    box();
    press('nsx-team');
    press('nsx-perm');
    expect(screen.queryByTestId('nsx-team-menu')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('nsx-perm-menu')).toBeNull();
  });
});

describe('a choice that cannot be made says why', () => {
  it('a project that is not trusted', () => {
    const { props } = box();
    press('nsx-workdir');
    const row = within(screen.getByTestId('nsx-workdir-menu')).getByText('vendor-import').closest('button')!;
    expect([row.getAttribute('aria-disabled'), row.textContent]).toEqual(['true', 'vendor-importNobody has said yet that this project can be trusted.']);
    press(row);
    expect(props.onPickWorkdir).not.toHaveBeenCalled();
  });

  it('without a project there is no copy of one to choose', () => {
    box({ workdirChoosable: false, workdirId: 'scratch' });
    expect(screen.queryByTestId('nsx-copy')).toBeNull();
    expect(screen.getByTestId('nsx-workdir').textContent).toBe('No project');
  });

  it('nobody is chosen yet: it says who it would be', () => {
    box();
    press('nsx-team');
    expect(within(screen.getByTestId('nsx-team-menu')).getByText('Now forge, who worked last')).toBeTruthy();
  });
});

describe('what few people change is behind More', () => {
  it('its name is made from the words until somebody writes another', () => {
    const { props } = box();
    press('nsx-dots');
    const name = screen.getByTestId('nsx-title') as HTMLInputElement;
    expect(name.placeholder).toBe('Fix the flaky test');
    fireEvent.change(name, { target: { value: 'Flaky test hunt' } });
    expect(props.onTitleChange).toHaveBeenCalledWith('Flaky test hunt');
  });

  it('whose login it works with, and whether it leads others', () => {
    const { props } = box();
    press('nsx-dots');
    expect(screen.getByTestId('nsx-credential-row').textContent).toContain('Choose for me');
    press('nsx-credential-row');
    press(screen.getByRole('menuitemradio', { name: /^Mine/ }));
    expect(props.onCredentialChange).toHaveBeenCalledWith('member');
    press('nsx-mode-row');
    press(screen.getByRole('menuitemradio', { name: /It starts agents of its own/ }));
    expect(props.onModeChange).toHaveBeenCalledWith('coordinator');
  });

  it('a model whose tool has no login to choose says so', () => {
    const { props } = box({ credentialProviderLabel: null });
    press('nsx-dots');
    expect(screen.getByTestId('nsx-credential-row').title).toBe('This model’s tool has no login to choose.');
    press('nsx-credential-row');
    expect(props.onCredentialChange).not.toHaveBeenCalled();
  });

  const LOADS: Partial<NewSessionComposerProps> = { harnessApplies: true, harnessSurface: null, installedPlugins: ['marketing@synced', 'sales@synced'], plugins: null };
  const loads = (over: Partial<NewSessionComposerProps> = {}) => { const it = box({ ...LOADS, onHarnessChange: vi.fn(), onPluginsChange: vi.fn(), ...over }); press('nsx-dots'); return it; };

  it('what it loads, and which plugins, with how many skills each brings', () => {
    const { props } = loads({ pluginSkillCounts: { 'sales@synced': 2 } });
    expect([screen.getByTestId('nsx-harness-row').textContent, screen.getByTestId('nsx-plugins-row').textContent]).toEqual(['What it loadsAs the teammate is set up', 'PluginsThe teammate’s']);
    press('nsx-harness-row');
    press(screen.getByRole('menuitemradio', { name: /^Everything that is installed/ }));
    expect(props.onHarnessChange).toHaveBeenCalledWith('inherit');
    press('nsx-plugins-row');
    expect(screen.getByTestId('nsx-plugin-sales@synced').textContent).toBe('salessynced, 2 skills');
    expect(screen.getByTestId('nsx-plugin-marketing@synced').textContent).toBe('marketingsynced');
    press('nsx-plugin-sales@synced');
    expect(props.onPluginsChange).toHaveBeenCalledWith(['sales@synced']);
  });

  it('a plugin that is taken away leaves the others', () => {
    const { props } = loads({ plugins: ['marketing@synced', 'sales@synced'] });
    expect(screen.getByTestId('nsx-plugins-row').textContent).toBe('Plugins2');
    press('nsx-plugins-row');
    press('nsx-plugin-sales@synced');
    expect(props.onPluginsChange).toHaveBeenCalledWith(['marketing@synced']);
  });

  it.each([
    ['everything is loaded already', { harnessSurface: 'inherit' }, 'nsx-plugins-row', 'It loads everything that is installed already.'],
    ['another tool has no such choice', { harnessApplies: false }, 'nsx-harness-row', 'Only Claude Code has this choice, and this model runs on another tool.'],
  ] as const)('%s', (_why, over, row, says) => {
    loads(over);
    expect([screen.getByTestId(row).getAttribute('aria-disabled'), screen.getByTestId(row).title]).toEqual(['true', says]);
  });

  it('a server that cannot list its plugins says why', () => {
    loads({ installedPlugins: null, installedPluginsNote: 'This server cannot list its plugins.' });
    press('nsx-plugins-row');
    expect(screen.getByTestId('nsx-plugins-menu').textContent).toContain('This server cannot list its plugins.');
  });
});

describe('Start', () => {
  it.each([
    ['nothing is written', { draft: '', derivedTitle: '' }, 'Write what it should do first'],
    ['it is on its way', { busy: true }, 'It is starting'],
    ['it cannot be started', { refusal: 'All 24 places for agents are taken' }, 'All 24 places for agents are taken'],
  ] as const)('%s: it can still be reached with the keyboard, says why, and starts nothing', (_why, over, says) => {
    const { props } = box(over);
    const start = screen.getByTestId('nsx-send') as HTMLButtonElement;
    expect([start.disabled, start.getAttribute('aria-disabled'), start.title]).toEqual([false, 'true', says]);
    press(start);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('what went wrong the last time does not hold it back', () => {
    const { props } = box({ notice: 'The server gave no reason.' });
    expect(screen.getByRole('alert').textContent).toBe('The server gave no reason.');
    press('nsx-send');
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('on a phone', () => {
  it('the words, the model, one button with the other choices, and Start: one press', () => {
    const { props } = box({}, true);
    expect([screen.getByTestId('nsx-model').textContent, screen.getByTestId('nsx-choices').textContent]).toEqual(['Claude Sonnet 5High', 'forge, shop']);
    presses = 0;
    press('nsx-send');
    expect([presses, vi.mocked(props.onSubmit).mock.calls.length]).toEqual([1, 1]);
  });

  it('one press shows every other choice with what holds now, and one more its answers', () => {
    const { props } = box({}, true);
    presses = 0;
    press('nsx-choices');
    const sheet = within(screen.getByTestId('nsx-sheet'));
    expect(['nsx-team', 'nsx-workdir', 'nsx-copy', 'nsx-perm'].map((id) => sheet.getByTestId(id).textContent)).toEqual([
      'Who does itforge', 'Projectshop', 'Where in the projectIts own copy', 'What it may do without askingAsks when unsure',
    ]);
    expect(presses).toBe(1);
    press('nsx-team');
    pick('nsx-team-menu', 'scout');
    expect(props.onPickTeammate).toHaveBeenCalledWith('tm-scout');
    expect(screen.queryByTestId('nsx-sheet')).toBeNull();
  });

  it('names no key: a phone has none', () => {
    box({}, true);
    const words = screen.getByLabelText('What it should do');
    words.focus();
    fireEvent.keyDown(words, { key: 'Escape' });
    expect(screen.queryByTestId('nsx-keys')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\bEsc\b/);
  });
});

/* The menu behind "More" once grew up under the header, and its first line could not be scrolled to. */
describe('a menu keeps to the page it is on', () => {
  /** The button at 545 to 577 in a window of 900. The page around it, which scrolls, from `top` on. */
  function menuIn(top: number, bottom = 900) {
    const place = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return (this.id === 'page' ? { top, bottom, left: 0 } : { top: 545, bottom: 577, left: 300 }) as DOMRect;
    });
    vi.stubGlobal('innerHeight', 900);
    try {
      const { unmount } = render(<div id="page" style={{ overflowY: 'auto' }}><NewSessionComposer {...propsOf({})} /></div>);
      press('nsx-dots');
      const { dataset, style } = screen.getByTestId('nsx-dots-menu');
      const got = [dataset.side, style.maxHeight];
      unmount();
      return got;
    } finally { place.mockRestore(); vi.unstubAllGlobals(); }
  }

  it('upwards it ends under the header, and downwards at the edge of the page', () => {
    expect(menuIn(56)).toEqual(['up', '465px']);
    expect(menuIn(0)).toEqual(['up', '521px']);
    // Where the header leaves less room above than there is below, it opens downwards.
    expect(menuIn(300)).toEqual(['down', '299px']);
    expect(menuIn(300, 860)).toEqual(['down', '259px']);
  });
});

describe('in the place of the chat’s box, on Home', () => {
  const FEW = [{ model: 'claude-sonnet-5', why: 'in use' }, { model: 'claude-opus-5', why: 'default', defaultOf: 'scout' }] as const;
  function home(over: Partial<NewSessionComposerProps> = {}, phone = false) {
    const props = propsOf({ shortModels: FEW, ...over });
    function Page() {
      const [draft, setDraft] = useState('');
      return <><button type="button">Elsewhere</button><NewSessionComposer {...props} draft={draft} onDraftChange={setDraft} besideChat /></>;
    }
    render(phone ? <MobileSurfaceProvider sheetHost={document.body}><Page /></MobileSurfaceProvider> : <Page />);
    return props;
  }
  const field = () => screen.getByLabelText('What it should do');
  const write = (text: string) => fireEvent.change(field(), { target: { value: text } });
  const inTheBox = () => within(screen.getByTestId('nsx-card')).getAllByRole('button').map((button) => button.textContent);
  const ALL = ['Claude Sonnet 5High', 'forge', 'shop', 'Its own copy', 'Asks when unsure', 'More', 'Start'];

  it('has the chat’s own card, rests as the field and Start, and says nothing yet', () => {
    home({ refusal: 'All 24 places for agents are taken' });
    expect(screen.getByTestId('nsx-card').firstElementChild!.className).toBe('ri-card tch-composer');
    expect([inTheBox(), screen.queryByRole('alert')]).toEqual([['Start'], null]);
  });

  it('the first letter brings every choice, together with a Start that can be pressed and never after it', () => {
    const props = home();
    expect(screen.getByTestId('nsx-send').title).toBe('Write what it should do first');
    write('F');
    expect([inTheBox(), screen.getByTestId('nsx-send').getAttribute('aria-disabled')]).toEqual([ALL, null]);
    presses = 0;
    press('nsx-team');
    pick('nsx-team-menu', 'scout');
    expect([presses, vi.mocked(props.onPickTeammate).mock.calls]).toEqual([2, [['tm-scout']]]);
  });

  it('so does Escape in the empty field, and then the letters of the choices work', () => {
    home();
    field().focus();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect([inTheBox(), document.activeElement]).toEqual([ALL, screen.getByTestId('nsx-card')]);
    fireEvent.keyDown(document.activeElement!, { key: 'a' });
    expect(screen.getByTestId('nsx-team-menu')).toBeTruthy();
  });

  it('emptied again they stay while somebody is in the box, and go when they leave it', () => {
    home();
    write('F');
    write('');
    expect(inTheBox()).toEqual(ALL);
    // The menu of the models hangs outside of the box, and is part of it.
    press('nsx-model');
    fireEvent.pointerDown(screen.getByTestId('nsx-model-menu'));
    expect(inTheBox()).toHaveLength(ALL.length);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerDown(screen.getByText('Elsewhere'));
    expect(inTheBox()).toEqual(['Start']);
  });

  it('on a phone every choice is behind one button, and two presses take another model', () => {
    const props = home({}, true);
    expect(inTheBox()).toEqual(['Start']);
    write('F');
    expect(inTheBox()).toEqual(['Claude Sonnet 5, forge, shop', 'Start']);
    presses = 0;
    press('nsx-choices');
    const sheet = within(screen.getByTestId('nsx-sheet'));
    expect(within(sheet.getByTestId('nsx-model-few')).getAllByRole('menuitemradio').map((row) => [row.textContent, row.getAttribute('aria-checked')])).toEqual([['Claude Sonnet 5', 'true'], ['Claude Opus 5scout’s default', 'false']]);
    // Every other model and the effort are in the chat's own control beside it, and the other choices under it.
    expect(['nsx-model', 'nsx-team', 'nsx-workdir', 'nsx-copy', 'nsx-perm', 'nsx-dots'].filter((id) => !sheet.queryByTestId(id))).toEqual([]);
    press('nsx-few-claude-opus-5');
    expect([presses, vi.mocked(props.onPickModel).mock.calls, screen.queryByTestId('nsx-sheet')]).toEqual([2, [['claude-opus-5']], null]);
  });
});

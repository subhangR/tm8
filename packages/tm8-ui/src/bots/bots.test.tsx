// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HOUSE_TEAMMATE_NAMES, LAUNCH_MODEL_CATALOG } from '@tm8/contract';
import { Avatar } from '../kit/Avatar';
import { BotBlock } from './BotBlock';
import { botPicture } from './bot-picture';
import { buildBot } from './bot-model';
import { BotDrawing } from './BotDrawing';
import { BotFinishPicker } from './BotFinishPicker';
import { FAMILIES, JOBS } from './characters';
import { addTeammateLooks, publishTeammateLooks } from './directory';
import { BOT_FINISH_KEY, resetBotFinishForTest } from './finish-store';
import { crowdBody, crowdHead } from './crowd';
import { COMPANY, botAvatar, botOf, effortLook, isBotAvatar, jobForName, modelLook, pickedJob } from './resolve';

/* jsdom has no WebGL: the stage is covered in a browser, and its fallback here. */
const bot = (root: ParentNode) => root.querySelector('[data-bot]');

beforeEach(() => { localStorage.clear(); resetBotFinishForTest(); publishTeammateLooks(new Map()); });
afterEach(cleanup);

describe('the characters', () => {
  it('has 48, each its own drawing in a family that exists', () => {
    expect(JOBS).toHaveLength(48);
    expect(new Set(JOBS.map((j) => j.id)).size).toBe(48);
    for (const j of JOBS) expect(FAMILIES.some((f) => f.id === j.fam), j.id).toBe(true);
    const drawn = JOBS.map((j) => render(<BotDrawing job={j.id} company="claude" />).container.innerHTML.replace(/«?:?r[\w:]*»?|data-bot="[^"]*"/g, ''));
    expect(new Set(drawn).size).toBe(48);
  });

  it('draws no broken number at either size, in either finish', () => {
    for (const j of JOBS) for (const detail of ['small', 'full'] as const) for (const finish of ['toy', 'clay'] as const) {
      const html = render(<BotDrawing job={j.id} company="gemini" tier={4} effort={6} detail={detail} finish={finish} />).container.innerHTML;
      expect(html, `${j.id} ${detail} ${finish}`).not.toMatch(/NaN|Infinity|undefined/);
      cleanup();
    }
  });
});

describe('which bot a teammate is', () => {
  it('gives every default teammate a bot of its own', () => {
    const names = new Set([...Object.values(HOUSE_TEAMMATE_NAMES),
      'Coordinator', 'Planner', 'Researcher', 'Worker', 'Crafter', 'Reviewer', 'Tester', 'TM8 Helper', 'Dispatcher', 'Dreamer']);
    const jobs = [...names].map(jobForName);
    expect(new Set(jobs).size).toBe(names.size);
    expect(jobForName('forge')).toBe('worker');
  });

  it('knows the company and tier of every model on the list', () => {
    for (const { model } of LAUNCH_MODEL_CATALOG) {
      expect(COMPANY[modelLook(model).company], model).toBeDefined();
      expect([1, 2, 3, 4]).toContain(modelLook(model).tier);
    }
    expect(modelLook(null)).toEqual({ company: 'other', tier: 2 });
    expect(modelLook('somebody-elses-model')).toEqual({ company: 'other', tier: 2 });
  });

  it('tells companies apart by eyes as well as colour', () => {
    const eyes = Object.values(COMPANY).map((c) => c.eye);
    expect(new Set(eyes).size).toBe(eyes.length);
  });

  it('reads a picked bot, and ignores one it does not have', () => {
    expect(pickedJob(botAvatar('designer'))).toBe('designer');
    expect(pickedJob(botAvatar(null))).toBeNull();
    expect(pickedJob('bot:from-a-later-build')).toBeNull();
    expect(pickedJob('https://example.test/a.png')).toBeNull();
    expect(isBotAvatar('https://example.test/a.png')).toBe(false);
  });

  it('lights more of the ring for more effort', () => {
    const lit = (['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const).map(effortLook);
    expect(lit).toEqual([1, 2, 3, 4, 5, 6]);
    expect(effortLook(null)).toBe(0);
  });
});

describe('a bot among many', () => {
  const colour = () => 'rgb(10, 200, 30)';
  it('is the same bot with fewer corners: one shape that stands on its neck', () => {
    for (const j of [...JOBS.map((one) => one.id), 'plain']) {
      const [near, far] = [.5, .12].map((fine) => crowdHead({ job: j, company: 'kimi', tier: 4, finish: 'toy' }, colour, fine, 1)) as [ReturnType<typeof crowdHead>, ReturnType<typeof crowdHead>];
      expect(far.head.index!.count * 4, j).toBeLessThan(near.head.index!.count);
      expect(far.head.index!.count / 3, j).toBeLessThan(1_000);
      expect(crowdHead({ job: j, company: 'kimi', tier: 4, finish: 'toy' }, colour, .12, 1, false).eyes, j).toBeNull();
      for (const { head, eyes: seen, eyeY } of [near, far]) {
        const eyes = seen!;
        for (const shape of [head, eyes]) { shape.computeBoundingBox(); expect([...shape.attributes.position!.array].every(Number.isFinite), j).toBe(true); }
        expect(eyeY, j).toBeGreaterThan(eyes.boundingBox!.min.y);
        expect(eyeY, j).toBeLessThan(eyes.boundingBox!.max.y);
      }
      near.head.boundingBox!.getSize(near.head.boundingBox!.min);
      far.head.boundingBox!.getSize(far.head.boundingBox!.min);
      for (const side of ['x', 'y', 'z'] as const) expect(Math.abs(near.head.boundingBox!.min[side] - far.head.boundingBox!.min[side]), `${j} ${side}`).toBeLessThan(.2);
    }
    expect(crowdBody('kimi', 'clay', colour, .12).all.index!.count / 3).toBeLessThan(400);
  });
  it('leaves the one on its stage as round as it was', () => {
    const bot = buildBot({ job: 'coordinator', company: 'claude', tier: 4, effort: 0, finish: 'toy' }, colour);
    let corners = 0;
    bot.root.traverse((one) => { const shape = (one as { geometry?: { index: { count: number } | null; attributes: { position: { count: number } } } }).geometry; if (shape) corners += shape.index?.count ?? shape.attributes.position.count; });
    expect(corners).toBe(76_098);
  });
  it('is a picture without anything of the page in it, with other eyes when it asks for them', () => {
    const look = botOf({ name: 'Reviewer', model: 'claude-opus-5-5' });
    for (const detail of ['small', 'full'] as const) {
      const own = botPicture(look, 'toy', detail, (name) => (name === 'claude-glow' ? 'rgb(1, 2, 3)' : 'rgb(9, 9, 9)'));
      expect(own.svg).not.toMatch(/var\(|NaN|undefined/);
      expect(own.svg).toContain('rgb(1, 2, 3)');
      expect(own.neck).toBeLessThan(own.y + own.h);
      expect(botPicture(look, 'toy', detail, colour, 'rgb(4, 5, 6)').svg).toContain('rgb(4, 5, 6)');
    }
  });
});

describe('Avatar', () => {
  it('draws an agent as a bot over its letter, and a person as a letter', () => {
    const agent = render(<Avatar actorId="t1" provenance="agent" label="Reviewer" />).container;
    expect(bot(agent)?.getAttribute('data-bot')).toBe('reviewer');
    expect(agent.textContent).toBe('R');
    expect(bot(render(<Avatar actorId="u1" provenance="human" label="Reviewer" />).container)).toBeNull();
  });

  it('keeps a real picture, and never loads a picked bot as one', () => {
    const pictured = render(<Avatar actorId="t1" provenance="agent" label="Reviewer" src="https://example.test/a.png" />).container;
    expect(pictured.querySelector('img')).not.toBeNull();
    expect(bot(pictured)).toBeNull();
    const picked = render(<Avatar actorId="t1" provenance="agent" label="Reviewer" src="bot:designer" />).container;
    expect(picked.querySelector('img')).toBeNull();
    expect(bot(picked)?.getAttribute('data-bot')).toBe('designer');
  });

  it('takes the model and the pick from the published roster, live', () => {
    const { container } = render(<Avatar actorId="t1" provenance="agent" label="Reviewer" />);
    expect(bot(container)?.getAttribute('data-bot-company')).toBe('other');
    const model = LAUNCH_MODEL_CATALOG.find((m) => m.provider === 'openai')!.model;
    act(() => publishTeammateLooks(new Map([['t1', { name: 'Reviewer', model, avatar: 'bot:tester' }]])));
    expect(bot(container)?.getAttribute('data-bot-company')).toBe('chatgpt');
    expect(bot(container)?.getAttribute('data-bot')).toBe('tester');
  });

  it('knows a teammate of another Space that is on screen', () => {
    act(() => addTeammateLooks(new Map([['far', { name: 'Mira', model: null, avatar: 'bot:tester' }]])));
    expect(bot(render(<Avatar actorId="far" provenance="agent" label="Mira" />).container)?.getAttribute('data-bot')).toBe('tester');
  });

  it('shows the run’s own model and effort when it names them', () => {
    const model = LAUNCH_MODEL_CATALOG.find((m) => m.provider === 'anthropic')!.model;
    const { container } = render(<Avatar actorId="t1" provenance="agent" label="Worker" size={64} model={model} effort="high" />);
    expect(bot(container)?.getAttribute('data-bot-company')).toBe('claude');
    expect(bot(container)?.getAttribute('data-bot-effort')).toBe('3');
  });
});

describe('the finish', () => {
  it('starts glossy, changes every bot on screen, and is remembered', () => {
    const { container } = render(<><BotFinishPicker /><div id="other"><BotDrawing job="worker" company="claude" /></div></>);
    const other = container.querySelector('#other')!;
    const glossy = other.innerHTML;
    expect(screen.getByRole('radio', { name: 'Glossy' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Soft clay' }));
    expect(screen.getByRole('radio', { name: 'Soft clay' }).getAttribute('aria-checked')).toBe('true');
    expect(other.innerHTML).not.toBe(glossy);
    expect(localStorage.getItem(BOT_FINISH_KEY)).toBe('clay');
  });
});

describe('the teammate page', () => {
  it('says what the bot stands for, and saves a pick', async () => {
    const onPick = vi.fn(async () => {});
    render(<div className="cv2-root"><BotBlock name="Reviewer" model={null} avatar={null} onPick={onPick} /></div>);
    expect(screen.getByText('Reads the work and says what to fix')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change bot' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Designer' }));
    expect(onPick).toHaveBeenCalledWith('bot:designer');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the picker open and says why when the save fails', async () => {
    render(<div className="cv2-root"><BotBlock name="Reviewer" model={null} avatar="bot:designer" onPick={async () => { throw new Error('You are offline'); }} /></div>);
    fireEvent.click(screen.getByRole('button', { name: 'Change bot' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go by the name' }));
    expect(await screen.findByText('Not saved: You are offline')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('offers no picker where nothing can be saved', () => {
    render(<BotBlock name="Reviewer" model={null} avatar={null} />);
    expect(screen.queryByRole('button', { name: 'Change bot' })).toBeNull();
  });
});

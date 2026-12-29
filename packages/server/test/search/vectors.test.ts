/** The pieces of the vector runtime that need neither a database nor a model host. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { readSearchConfig } from '../../src/search/config.js';
import { embedEnvironment, embedProgramArgs, embedCommand, findEmbedProgram, passageText, VectorCache, type ClaimedChunk } from '../../src/search/vectors.js';

const chunk = (over: Partial<ClaimedChunk>): ClaimedChunk => ({
  chunkId: 1, kind: 'doc', title: '', header: '', heading: '', body: '', anchorTitle: null, ...over,
});

describe('passage text', () => {
  it('puts where a passage sits before what it says', () => {
    expect(passageText(chunk({ title: 'Matchmaking design', heading: 'Rating bands', body: 'Players are matched within a band.' })))
      .toBe('Matchmaking design · Rating bands\nPlayers are matched within a band.');
  });

  it('does not repeat a heading that is the title', () => {
    expect(passageText(chunk({ title: 'Runbook', heading: 'Runbook', body: 'Restart the worker.' }))).toBe('Runbook\nRestart the worker.');
  });

  it('embeds a reply under the thing it was written on', () => {
    expect(passageText(chunk({ kind: 'message', anchorTitle: 'Billing export', body: 'Yes, ship it.' }))).toBe('Billing export\nYes, ship it.');
    expect(passageText(chunk({ kind: 'message', title: 'Re: export', anchorTitle: 'Billing export', body: 'Yes.' })))
      .toBe('Re: export · on Billing export\nYes.');
  });

  it('keeps the first passage\'s header and cuts what the model would not read', () => {
    expect(passageText(chunk({ title: 'Task', header: 'status: open', body: 'Body.' }))).toBe('Task\nstatus: open\nBody.');
    expect(passageText(chunk({ title: 'T', body: 'x'.repeat(5000) }), 300)).toHaveLength(300);
    expect(passageText(chunk({}))).toBe('');
  });
});

describe('vector cache', () => {
  it('forgets the question asked longest ago', () => {
    const cache = new VectorCache(2);
    cache.set('a', [1]);
    cache.set('b', [2]);
    expect(cache.get('a')).toEqual([1]); // 'a' is now the most recent
    cache.set('c', [3]);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toEqual([1]);
    expect(cache.get('c')).toEqual([3]);
    expect(cache.size).toBe(2);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('finding the model program', () => {
  const root = mkdtempSync(join(tmpdir(), 'tm8-embed-find-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const program = (dir: string): string => {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'tm8-embed');
    writeFileSync(path, '#!/bin/sh\n');
    chmodSync(path, 0o755);
    return path;
  };

  it('is off until the node asks for local models, so an update downloads and starts nothing', () => {
    const bin = join(root, 'asked');
    const path = program(bin);
    const found = (env: NodeJS.ProcessEnv): string | null => findEmbedProgram(readSearchConfig(env, '/data'), { PATH: bin });
    expect(found({})).toBeNull();
    expect(found({ TM8_SEARCH_MODELS: 'off' })).toBeNull();
    expect(found({ TM8_SEARCH_MODELS: 'on' })).toBe(path);
    expect(found({ TM8_SEARCH_MODELS: 'on', TM8_EMBED_BIN: '' })).toBeNull();
    expect(found({ TM8_EMBED_BIN: path })).toBe(path);
  });

  it('gets paths and its own settings, never the database address or a key', () => {
    expect(embedEnvironment({
      PATH: '/bin', HOME: '/home/x', TM8_EMBED_MODEL: 'm', TM8_DATABASE_URL: 'postgres://secret', ANTHROPIC_API_KEY: 'k', TM8_SETUP_TOKEN: 't',
    })).toEqual({ PATH: '/bin', HOME: '/home/x', TM8_EMBED_MODEL: 'm' });
  });

  it('is off when the knob is set but empty, whatever is installed', () => {
    const bin = join(root, 'off');
    program(bin);
    expect(findEmbedProgram({ embedBin: null }, { PATH: bin })).toBeNull();
  });

  it('uses the configured program only if it can be run', () => {
    const path = program(join(root, 'configured'));
    expect(findEmbedProgram({ embedBin: path }, {})).toBe(path);
    expect(findEmbedProgram({ embedBin: join(root, 'missing') }, { PATH: join(root, 'configured') })).toBeNull();
  });

  it('looks on PATH, then in ~/.local/bin', () => {
    const onPath = program(join(root, 'path'));
    const local = program(join(root, 'home', '.local', 'bin'));
    expect(findEmbedProgram({ embedBin: undefined }, { PATH: join(root, 'path'), HOME: join(root, 'home') })).toBe(onPath);
    expect(findEmbedProgram({ embedBin: undefined }, { PATH: '/nonexistent', HOME: join(root, 'home') })).toBe(local);
    expect(findEmbedProgram({ embedBin: undefined }, { PATH: '/nonexistent' })).toBeNull();
  });

  it('uses the checkout\'s own copy only once its dependencies are installed', () => {
    const repo = join(root, 'repo');
    const path = program(join(repo, 'services', 'embed', 'bin'));
    expect(findEmbedProgram({ embedBin: undefined }, { PATH: '/nonexistent' }, repo)).toBeNull();
    mkdirSync(join(repo, 'services', 'embed', 'node_modules', 'onnxruntime-node'), { recursive: true });
    expect(findEmbedProgram({ embedBin: undefined }, { PATH: '/nonexistent' }, repo)).toBe(path);
  });

  it('runs a node script with the server\'s own node, anything else as it is', () => {
    const dir = join(root, 'scripts');
    mkdirSync(dir, { recursive: true });
    const script = join(dir, 'tm8-embed');
    writeFileSync(script, '#!/usr/bin/env node\nconsole.log(1);\n');
    const shell = join(dir, 'wrapper');
    writeFileSync(shell, '#!/bin/sh\nexec node x\n');
    const node = { execPath: '/opt/node/bin/node', isNode: true };
    expect(embedCommand(script, node)).toEqual({ command: '/opt/node/bin/node', args: [script] });
    expect(embedCommand(shell, node)).toEqual({ command: shell, args: [] });
    expect(embedCommand(join(dir, 'missing'), node)).toEqual({ command: join(dir, 'missing'), args: [] });
    expect(embedCommand(script, { execPath: '/usr/bin/bun', isNode: false })).toEqual({ command: script, args: [] });
  });

  it('starts the program with the models directory and the thread cap', () => {
    expect(embedProgramArgs({ modelsDir: '/data/models', embedThreads: 2, rerank: true })).toEqual(['serve', '--models', '/data/models', '--threads', '2']);
    expect(embedProgramArgs({ modelsDir: '/m', embedThreads: 4, rerank: false })).toEqual(['serve', '--models', '/m', '--threads', '4', '--no-rerank']);
  });
});

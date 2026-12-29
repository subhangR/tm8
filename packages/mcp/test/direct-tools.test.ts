import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ArtifactManifestSchema, SearchResultSchema, type SearchResult } from '@tm8/contract';
import type { CatalogTransport } from '../src/catalog-client.js';
import { DIRECT_TOOLS } from '../src/direct-tools.js';
import { Tm8ToolRouter } from '../src/tools.js';

const transport: CatalogTransport = { invoke: async () => ({ ok: true }) };
const execFileAsync = promisify(execFile);

describe('generated chat files', () => {
  const uploadId = '019f0000-0000-7000-8000-000000000101';
  const fileId = '019f0000-0000-7000-8000-000000000102';
  it('streams the hashed workspace file and returns only metadata for the chat preview', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'tm8-mcp-file-'));
    const data = Buffer.alloc(190_000, 0xee);
    try {
      await writeFile(join(projectRoot, 'demo.webm'), data);
      await symlink('demo.webm', join(projectRoot, 'link.webm'));
      const calls: string[] = [];
      const received: Uint8Array[] = [];
      const router = new Tm8ToolRouter({
        async invoke(op, options) {
          calls.push(op);
          if (op === 'files.uploadInit') {
            expect(options?.body).toMatchObject({ name: 'demo.webm', spaceId: 'space-a', mime: 'video/webm',
              sizeBytes: data.length, checksumSha256: createHash('sha256').update(data).digest('hex') });
            return { uploadId };
          }
          expect(options?.params).toEqual({ uploadId });
          return { entity: { id: fileId } };
        },
        async transferFile(grant, chunks, size) {
          expect(grant.uploadId).toBe(uploadId);
          expect(size).toBe(data.length);
          for await (const chunk of chunks) received.push(chunk);
        },
      }, { projectRoot, spaceId: 'space-a' });
      const args = { path: 'demo.webm', mimeType: 'video/webm' };
      const result = await router.call('file_create', args);
      expect(result.structuredContent).toMatchObject({ tool: 'file_create', fileEntityId: fileId,
        name: args.path, mimeType: args.mimeType, sizeBytes: data.length });
      expect(JSON.stringify(result).length).toBeLessThan(2048);
      expect(Buffer.concat(received).equals(data)).toBe(true);
      for (const path of ['link.webm', '../outside', '.git/config']) {
        expect(await router.call('file_create', { ...args, path })).toMatchObject({ isError: true });
      }
      expect(calls).toEqual(['files.uploadInit', 'files.uploadComplete']);
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('aborts a failed transfer and does not announce a file', async () => {
    const calls: string[] = [];
    const router = new Tm8ToolRouter({
      async invoke(op) { calls.push(op); return { uploadId }; },
      async transferFile(_grant, chunks) {
        for await (const chunk of chunks) expect(Buffer.from(chunk).toString()).toBe('report');
        throw new Error('interrupted');
      },
    }, { spaceId: 'space-a' });
    const result = await router.call('file_create', { name: 'report.txt', content: 'report', mimeType: 'text/plain' });
    expect(result.isError).toBe(true);
    expect(calls).toEqual(['files.uploadInit', 'files.uploadAbort']);
  });
});

describe('direct repository tools', () => {
  it('normalizes bounded inline diagrams and exact annotated repository excerpts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-explain-'));
    await writeFile(join(root, 'flow.ts'), 'const one = 1;\nconst two = one + 1;\n', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'explain', projectRoot: root });

    await expect(router.call('explain_diagram', {
      title: 'Request flow', source: 'flowchart LR\n  A --> B', caption: 'One hop.',
    })).resolves.toMatchObject({
      structuredContent: {
        tool: 'explain_diagram', presentation: 'mermaid', title: 'Request flow',
        source: 'flowchart LR\n  A --> B', caption: 'One hop.',
      },
    });
    await expect(router.call('explain_code', {
      path: 'flow.ts', startLine: 2, endLine: 2,
      highlights: [{ startLine: 2, endLine: 2, label: 'Derived value', tone: 'focus' }],
    })).resolves.toMatchObject({
      structuredContent: {
        tool: 'explain_code', presentation: 'code', sourceKind: 'repository',
        path: 'flow.ts', language: 'typescript', code: 'const two = one + 1;',
        startLine: 2, endLine: 2, totalLines: 3,
        highlights: [{ startLine: 2, endLine: 2, label: 'Derived value', tone: 'focus' }],
      },
    });
    await expect(router.call('explain_code', {
      path: 'flow.ts', code: 'fabricated()',
    })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'invalid_input' } },
    });
  });

  it('verifies persisted explanation edges and same-Space file assets before presenting them', async () => {
    const sourceId = '019f0000-0000-7000-8000-000000000101';
    const targetId = '019f0000-0000-7000-8000-000000000102';
    const edgeId = '019f0000-0000-7000-8000-000000000103';
    const fileId = '019f0000-0000-7000-8000-000000000104';
    const scoped: CatalogTransport = {
      invoke: async (operation, options) => {
        if (operation === 'entities.get') {
          const id = String(options?.params?.id);
          if (id === fileId) return {
            id, kind: 'file', spaceId: 'space-a',
            content: { kind: 'file', name: 'architecture.png', mimeType: 'image/png', sizeBytes: 4096 },
          };
          return { id, kind: 'task', spaceId: 'space-a' };
        }
        if (operation === 'entities.connections') return {
          items: [{
            id: edgeId, type: 'depends_on',
            source: { id: sourceId }, target: { id: targetId },
          }],
          nextCursor: null,
        };
        return { ok: true };
      },
    };
    const router = new Tm8ToolRouter(scoped, { mode: 'explain', spaceId: 'space-a' });
    const graph = {
      title: 'Dependency', focusNodeId: 'source',
      nodes: [
        { id: 'source', label: 'Source', entityId: sourceId, kind: 'task' },
        { id: 'target', label: 'Target', entityId: targetId, kind: 'task' },
        { id: 'idea', label: 'Why it matters' },
      ],
      edges: [
        { from: 'source', to: 'target', label: 'depends on', basis: 'persisted', edgeId, relationshipType: 'depends_on' },
        { from: 'target', to: 'idea', label: 'explains', basis: 'inferred' },
      ],
    };
    await expect(router.call('explain_graph', graph)).resolves.toMatchObject({
      structuredContent: {
        tool: 'explain_graph', presentation: 'focused_graph',
        edges: [
          { basis: 'persisted', edgeId, relationshipType: 'depends_on' },
          { basis: 'inferred' },
        ],
      },
    });
    await expect(router.call('explain_graph', {
      ...graph,
      edges: [{ ...graph.edges[0], edgeId: '019f0000-0000-7000-8000-000000000199' }],
    })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'conflict' } },
    });
    await expect(router.call('explain_asset', {
      fileEntityId: fileId, caption: 'The current architecture.', alt: 'Architecture graph',
    })).resolves.toMatchObject({
      structuredContent: {
        tool: 'explain_asset', presentation: 'asset', fileEntityId: fileId,
        name: 'architecture.png', mimeType: 'image/png', sizeBytes: 4096,
        title: 'architecture.png', alt: 'Architecture graph',
      },
    });
  });

  it('reads and directly edits within the project root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await writeFile(join(root, 'one.txt'), 'alpha\nbeta\n', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'build', projectRoot: root });

    const read = await router.call('repo_read_file', { path: 'one.txt' });
    expect(read.structuredContent).toMatchObject({ text: 'alpha\nbeta\n' });
    const edit = await router.call('repo_edit', { path: 'one.txt', oldText: 'beta', newText: 'gamma' });
    expect(edit.isError).toBeUndefined();
    expect(await readFile(join(root, 'one.txt'), 'utf8')).toBe('alpha\ngamma\n');
  });

  it('writes newText verbatim, never expanding $& or $$ replacement patterns', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await writeFile(join(root, 'one.txt'), 'const a = X;\n', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'build', projectRoot: root });
    const newText = "'$$' + '$&' + '$`'";
    const edit = await router.call('repo_edit', { path: 'one.txt', oldText: 'X', newText });
    expect(edit.isError).toBeUndefined();
    expect(await readFile(join(root, 'one.txt'), 'utf8')).toBe(`const a = ${newText};\n`);
    const multi = await router.call('repo_multi_edit', { edits: [{ path: 'one.txt', oldText: "'$$'", newText: '"$1"' }] });
    expect(multi.isError).toBeUndefined();
    expect(await readFile(join(root, 'one.txt'), 'utf8')).toBe(`const a = "$1" + '$&' + '$\`';\n`);
  });

  it('leaves node_modules out of grep and glob unless the pattern names it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await mkdir(join(root, 'node_modules', 'dep'), { recursive: true });
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'node_modules', 'dep', 'index.js'), 'needle\n', 'utf8');
    await writeFile(join(root, 'src', 'main.ts'), 'needle\n', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    const grep = await router.call('repo_grep', { query: 'needle' });
    expect((grep.structuredContent.matches as Array<{ path: string }>).map((m) => m.path)).toEqual(['src/main.ts']);
    const glob = await router.call('repo_glob', { pattern: '**/*.js' });
    expect(glob.structuredContent).toMatchObject({ paths: [] });
    const named = await router.call('repo_glob', { pattern: 'node_modules/**/*.js' });
    expect(named.structuredContent).toMatchObject({ paths: ['node_modules/dep/index.js'] });
  });

  it('preflights multi-edit before writing any target', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await writeFile(join(root, 'one.txt'), 'one', 'utf8');
    await writeFile(join(root, 'two.txt'), 'two', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'build', projectRoot: root });
    const result = await router.call('repo_multi_edit', { edits: [
      { path: 'one.txt', oldText: 'one', newText: 'changed' },
      { path: 'two.txt', oldText: 'missing', newText: 'changed' },
    ] });
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'conflict' } } });
    expect(await readFile(join(root, 'one.txt'), 'utf8')).toBe('one');
  });

  it('rejects absolute, parent and symlink escapes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    const outside = await mkdtemp(join(tmpdir(), 'tm8-outside-'));
    await mkdir(join(root, 'dir'));
    await writeFile(join(outside, 'secret'), 'nope', 'utf8');
    await symlink(outside, join(root, 'escape'));
    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    for (const path of ['/etc/passwd', '../outside', 'escape/secret']) {
      const result = await router.call('repo_read_file', { path });
      expect(result.isError, path).toBe(true);
    }
  });

  it('refuses dangling-symlink writes and never creates the outside target', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    const outside = await mkdtemp(join(tmpdir(), 'tm8-outside-'));
    const outsideTarget = join(outside, 'created-by-escape');
    await symlink(outsideTarget, join(root, 'dangling'));
    const router = new Tm8ToolRouter(transport, { mode: 'build', projectRoot: root });
    const result = await router.call('repo_write', { path: 'dangling', content: 'nope' });
    expect(result).toMatchObject({ isError: true, structuredContent: { error: { code: 'forbidden' } } });
    await expect(readFile(outsideTarget, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('implements glob and grep without a host ripgrep binary', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'one.ts'), 'const alpha = 1;\n', 'utf8');
    await writeFile(join(root, 'src', 'two.txt'), 'alpha\n', 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    await expect(router.call('repo_glob', { pattern: 'src/**/*.ts' })).resolves.toMatchObject({
      structuredContent: { paths: ['src/one.ts'], truncated: false },
    });
    await expect(router.call('repo_grep', { query: 'alpha', glob: '**/*.ts' })).resolves.toMatchObject({
      structuredContent: { matches: [{ path: 'src/one.ts', line: 1, column: 7 }] },
    });
    await expect(router.call('repo_glob', { pattern: '!src/**' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'invalid_input' } },
    });
  });

  it('terminates catastrophic fallback grep expressions instead of blocking the MCP process', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-'));
    await writeFile(join(root, 'hostile.txt'), `${'a'.repeat(64)}!\n`, 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    const started = Date.now();
    await expect(router.call('repo_grep', { query: '(a+)+$' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'tool_timeout' } },
    });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('returns a capped local git diff with an honest truncation flag', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-git-'));
    await execFileAsync('git', ['init', '-b', 'main'], { cwd: root });
    await execFileAsync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: root });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: root });
    await writeFile(join(root, 'large.txt'), 'base\n', 'utf8');
    await execFileAsync('git', ['add', 'large.txt'], { cwd: root });
    await execFileAsync('git', ['commit', '-m', 'seed'], { cwd: root });
    await execFileAsync('git', ['remote', 'add', 'origin', root], { cwd: root });
    await writeFile(join(root, 'large.txt'), 'changed\n'.repeat(20_000), 'utf8');
    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    const result = await router.call('git_diff', { maxBytes: 2048 });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ truncated: true });
    expect(Buffer.byteLength(String(result.structuredContent.diff))).toBeLessThanOrEqual(2048);
    expect(String(result.structuredContent.diff)).not.toBe('');
    await expect(router.call('git_branch', {})).resolves.toMatchObject({
      structuredContent: { remote: null },
    });
  });

  it('strips credentials from the origin URL it reports back to the model', async () => {
    // PORTED, not written fresh. This assertion lived in the chat clone test in
    // packages/server (`provisions one persistent isolated Git clone per
    // thread`), which #479 deleted along with the clone machinery — and it was
    // the ONLY place a remote that actually carried credentials was asserted to
    // come back stripped. `safeGitRemote` still exists and still runs here,
    // feeding `git_branch` and `git_pr` output back to the model, so deleting
    // its only real exercise would have left a security-relevant sanitiser
    // covered by nothing. Review finding F10 on #479.
    //
    // The existing test above sets origin to a local path and asserts
    // `remote: null` — that proves the REJECTION arm. This proves the
    // STRIPPING arm, which is the one the function exists for.
    const root = await mkdtemp(join(tmpdir(), 'tm8-mcp-remote-'));
    await execFileAsync('git', ['init', '-b', 'main'], { cwd: root });
    await execFileAsync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: root });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: root });
    await writeFile(join(root, 'README.md'), 'seed\n', 'utf8');
    await execFileAsync('git', ['add', 'README.md'], { cwd: root });
    await execFileAsync('git', ['commit', '-m', 'seed'], { cwd: root });
    await execFileAsync('git', [
      'remote', 'add', 'origin', 'https://token:secret@github.com/subhangR/tm8.git',
    ], { cwd: root });

    const router = new Tm8ToolRouter(transport, { mode: 'ask', projectRoot: root });
    const result = await router.call('git_branch', {});
    expect(result.structuredContent).toMatchObject({
      remote: 'https://github.com/subhangR/tm8.git',
    });
    // Belt and braces: the secret must not survive anywhere in the payload the
    // model sees, not merely be absent from the field we happened to check.
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('token:');
  });

  it('constrains docs and sessions to the thread Space and entity kind', async () => {
    const scopedTransport: CatalogTransport = {
      invoke: async (operation, options) => {
        if (operation === 'entities.get') {
          const id = options.params?.id;
          if (id === 'doc-ok') return { id, kind: 'doc', spaceId: 'space-a' };
          if (id === 'task-no') return { id, kind: 'task', spaceId: 'space-a' };
          return { id, kind: 'work_session', spaceId: 'space-b' };
        }
        return { ok: true };
      },
    };
    const router = new Tm8ToolRouter(scopedTransport, { mode: 'plan', spaceId: 'space-a' });
    const updated = await router.call('doc_update', { docId: 'doc-ok', expectedVersion: 1, body: 'ok' });
    expect(updated.isError).toBeUndefined();
    await expect(router.call('doc_update', { docId: 'task-no', expectedVersion: 1, body: 'no' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'invalid_input' } },
    });
    const build = new Tm8ToolRouter(scopedTransport, { mode: 'build', spaceId: 'space-a' });
    await expect(build.call('session_transcript', { sessionId: 'session-b' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'forbidden' } },
    });
  });

  it('builds a contract-valid artifact manifest from plain model-authored files', async () => {
    const bodies: Record<string, unknown>[] = [];
    const recording: CatalogTransport = {
      invoke: async (operation, options) => {
        if (operation === 'artifacts.create') bodies.push(options.body as Record<string, unknown>);
        return { id: 'artifact-1' };
      },
    };
    const router = new Tm8ToolRouter(recording, { mode: 'build', spaceId: 'space-a' });

    const created = await router.call('artifact_create', {
      spaceId: 'space-a',
      name: 'Harness registry prototype',
      files: [
        { path: 'styles/app.css', content: 'body{margin:0}' },
        { path: 'index.html', content: '<!doctype html><h1>hi</h1>' },
      ],
    });
    expect(created.isError).toBeUndefined();

    const body = bodies.at(-1)!;
    const manifest = ArtifactManifestSchema.parse(body.manifest);
    expect(manifest.entrypoint).toBe('index.html');
    // Byte-sorted, not author-supplied order — the server refuses to re-sort.
    expect(manifest.files.map((file) => file.path)).toEqual(['index.html', 'styles/app.css']);
    expect(manifest.files.map((file) => file.mediaType)).toEqual(['text/html', 'text/css']);

    // Every declared hash/size must describe the bytes actually shipped.
    const inline = body.files as { path: string; contentBase64: string }[];
    for (const file of manifest.files) {
      const bytes = Buffer.from(inline.find((f) => f.path === file.path)!.contentBase64, 'base64');
      expect(file.size).toBe(bytes.byteLength);
      expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });

  it('rejects artifact bundles it cannot describe honestly', async () => {
    const router = new Tm8ToolRouter(transport, { mode: 'build', spaceId: 'space-a' });
    const base = { spaceId: 'space-a', name: 'probe' };

    // No inferable entrypoint.
    await expect(router.call('artifact_create', {
      ...base, files: [{ path: 'app.js', content: 'x' }],
    })).resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });

    // Traversal path.
    await expect(router.call('artifact_create', {
      ...base, files: [{ path: '../escape.html', content: 'x' }],
    })).resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });

    // Un-inferable media type.
    await expect(router.call('artifact_create', {
      ...base, files: [{ path: 'index.html', content: 'x' }, { path: 'data.bin', content: 'x' }],
    })).resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });

    // Both bodies, or neither.
    await expect(router.call('artifact_create', {
      ...base, files: [{ path: 'index.html', content: 'x', contentBase64: 'eA==' }],
    })).resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });
  });

  it('decodes HTML entities once, and survives an out-of-range numeric reference', async () => {
    const html = '<p>&amp;lt;b&amp;gt; &#x41;&#66; &#99999999; &apos;q&apos;</p>';
    const fetchImpl = (async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch;
    const router = new Tm8ToolRouter(transport, { mode: 'ask', fetchImpl });
    const fetched = await router.call('web_fetch', { url: 'https://93.184.216.34/page' });
    expect(fetched.isError).toBeUndefined();
    expect(fetched.structuredContent).toMatchObject({ text: "&lt;b&gt; AB &#99999999; 'q'" });
  });

  it('blocks reserved IPv4/IPv6 destinations and revalidates redirects', async () => {
    const called: string[] = [];
    const dispatchers: unknown[] = [];
    const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      called.push(url);
      dispatchers.push((init as RequestInit & { dispatcher?: unknown } | undefined)?.dispatcher);
      if (url === 'https://93.184.216.34/start') {
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
      }
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
    }) as typeof fetch;
    const router = new Tm8ToolRouter(transport, { mode: 'ask', fetchImpl });
    for (const url of [
      'http://100.64.0.1/', 'http://198.18.0.1/', 'http://192.0.0.1/',
      'http://[::1]/', 'http://[fe80::1]/', 'http://[::ffff:169.254.169.254]/',
      'http://[64:ff9b::7f00:1]/', 'http://[64:ff9b:1::a9fe:a9fe]/',
      'http://[2002:7f00:1::]/', 'http://[2001:0:0:0:0:0:7f00:1]/',
    ]) {
      await expect(router.call('web_fetch', { url })).resolves.toMatchObject({
        isError: true, structuredContent: { error: { code: 'forbidden' } },
      });
    }
    const redirected = await router.call('web_fetch', { url: 'https://93.184.216.34/start' });
    expect(redirected).toMatchObject({ isError: true, structuredContent: { error: { code: 'forbidden' } } });
    expect(called).toEqual(['https://93.184.216.34/start']);
    expect(dispatchers[0]).toBeDefined();
  });
});

describe('memory tools', () => {
  it('requires all four memory_write fields in the schema and refuses a partial call before the transport', async () => {
    // `create_memory` raises 22023 for a blank mechanism/subjectScope/
    // doesNotEstablish; a schema that called them optional invited exactly
    // that refusal. Both the advertised schema and the handler must agree.
    expect(DIRECT_TOOLS.find((tool) => tool.name === 'memory_write')?.inputSchema).toMatchObject({
      required: ['spaceId', 'statement', 'mechanism', 'subjectScope', 'doesNotEstablish'],
    });
    let invoked = 0;
    const counting: CatalogTransport = { invoke: async () => { invoked += 1; return { ok: true }; } };
    // build, not plan: plan is read-only and refuses memory_write outright (modes.ts).
    const router = new Tm8ToolRouter(counting, { mode: 'build', spaceId: 'space-a' });
    await expect(router.call('memory_write', { spaceId: 'space-a', statement: 'scoped tsc is faster' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'invalid_input', message: 'mechanism must be a non-empty string' } },
    });
    await expect(router.call('memory_write', {
      spaceId: 'space-a', statement: 'scoped tsc is faster', mechanism: 'timed', subjectScope: 'builds', doesNotEstablish: '   ',
    })).resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'invalid_input' } } });
    expect(invoked).toBe(0);
    const ok = await router.call('memory_write', {
      spaceId: 'space-a', statement: 'scoped tsc is faster', mechanism: 'timed', subjectScope: 'builds', doesNotEstablish: 'vite',
    });
    expect(ok.isError).toBeUndefined();
    expect(invoked).toBe(1);
  });

  it('memory_search is the ranked search limited to memories, with nothing ranked or filtered locally', async () => {
    const calls: Array<{ operation: string; options: unknown }> = [];
    const page = SearchResultSchema.parse({
      schemaVersion: 'tm8.search.v1', mode: 'lexical', reranked: false,
      // The Server's order is kept as sent: the second hit matched by meaning
      // only, with no query word in its title, and still keeps its place.
      items: [
        { id: '019f0000-0000-7000-8000-0000000000a1', kind: 'memory', title: 'Scoped tsc wins', snippet: 'a scoped tsc run is faster', updatedAt: '2026-12-01T00:00:00.000Z', score: 1, matched: ['title', 'body'] },
        { id: '019f0000-0000-7000-8000-0000000000a2', kind: 'memory', title: 'Build timings', snippet: 'typecheck one package at a time', updatedAt: '2026-11-01T00:00:00.000Z', score: 0.4, matched: ['semantic'] },
      ],
      nextCursor: null, omitted: 0, budget: { requested: 4096, used: 412 }, index: { pending: 0, vectorCoverage: 1 },
    });
    const recording: CatalogTransport = {
      invoke: async (operation, options) => { calls.push({ operation, options }); return page; },
    };
    const router = new Tm8ToolRouter(recording, { mode: 'plan', spaceId: 'space-a' });
    const out = await router.call('memory_search', { spaceId: 'space-a', query: 'Scoped  TSC', limit: 5 });
    expect(calls).toEqual([{ operation: 'search.query', options: {
      query: { spaceId: 'space-a', q: 'Scoped  TSC', kinds: 'memory', limit: '5' },
    } }]);
    // Name, `query` and `items` are where callers already look; an item is now a search hit.
    expect(out.structuredContent).toEqual({
      schemaVersion: 'tm8.mcp.result.v1', tool: 'memory_search', query: 'Scoped  TSC', items: page.items,
    });
    expect(out.content).toEqual([{ type: 'text', text: JSON.stringify(out.structuredContent) }]);

    // The default stays ten results, and a foreign Space is refused before the transport.
    await router.call('memory_search', { spaceId: 'space-a', query: 'tsc' });
    expect((calls[1]!.options as { query: Record<string, string> }).query.limit).toBe('10');
    await expect(router.call('memory_search', { spaceId: 'space-b', query: 'tsc' })).resolves.toMatchObject({
      isError: true, structuredContent: { error: { code: 'forbidden' } },
    });
    expect(calls).toHaveLength(2);
  });

  it('memory_search asks the live list while the index is not complete, so no old memory is missed', async () => {
    const calls: string[] = [];
    const incomplete = SearchResultSchema.parse({
      schemaVersion: 'tm8.search.v1', mode: 'lexical', reranked: false, items: [],
      nextCursor: null, omitted: 0, budget: { requested: 4096, used: 180 }, index: { pending: 0, vectorCoverage: 0 },
      warnings: [{ code: 'index_incomplete', message: 'still reading' }],
    });
    const old = [
      { id: 'm1', title: 'Deploys take a while', excerpt: 'the pipeline is slow', state: {} },
      { id: 'm2', title: 'Scoped tsc is faster', excerpt: 'one package at a time', state: { mechanism: 'fewer files' } },
    ];
    const router = new Tm8ToolRouter({
      invoke: async (operation, options) => {
        calls.push(operation);
        if (operation === 'search.query') return incomplete;
        expect(options).toEqual({ body: {
          spaceId: 'space-a', kinds: ['memory'], sort: 'updatedAt_desc', limit: 100, filters: { terms: ['scoped', 'tsc'] },
        } });
        return { page: { items: old } };
      },
    }, { mode: 'ask', spaceId: 'space-a' });
    const out = await router.call('memory_search', { spaceId: 'space-a', query: 'Scoped TSC', limit: 1 });
    expect(calls).toEqual(['search.query', 'collections.query']);
    expect(out.structuredContent).toMatchObject({ query: 'Scoped TSC', items: [old[1]] });
  });

  it('memory_search passes on warnings, and says when memories are still waiting to be indexed', async () => {
    const page = SearchResultSchema.parse({
      schemaVersion: 'tm8.search.v1', mode: 'lexical', reranked: false, items: [],
      nextCursor: null, omitted: 0, budget: { requested: 4096, used: 180 }, index: { pending: 3, vectorCoverage: 0.5 },
      warnings: [{ code: 'corrected_terms', message: 'searched for "typecheck"' }],
    });
    const router = new Tm8ToolRouter({ invoke: async () => page }, { mode: 'ask', spaceId: 'space-a' });
    const out = await router.call('memory_search', { spaceId: 'space-a', query: 'typechek' });
    expect(out.structuredContent).toEqual({
      schemaVersion: 'tm8.mcp.result.v1', tool: 'memory_search', query: 'typechek', items: [],
      warnings: page.warnings, index: { pending: 3, vectorCoverage: 0.5 },
    });
  });
});

describe('search (docs/features/search/DESIGN.md §13.2)', () => {
  const DOC = '019f0000-0000-7000-8000-0000000000d1';
  const MESSAGE = '019f0000-0000-7000-8000-0000000000d2';
  const TASK = '019f0000-0000-7000-8000-0000000000d3';
  const page: SearchResult = SearchResultSchema.parse({
    schemaVersion: 'tm8.search.v1', mode: 'hybrid', reranked: true,
    items: [
      { id: DOC, kind: 'doc', title: 'Matchmaking design', at: 'Rating bands', snippet: 'players are matched within a rating band', status: 'in_progress', updatedAt: '2026-12-01T00:00:00.000Z', score: 0.91, matched: ['title', 'body'] },
      // A message hit: `at` is its anchor's title and `anchorId` the entity to read.
      // Its snippet tries to start a line of its own; it must stay inside its hit.
      { id: MESSAGE, kind: 'message', title: '', at: 'Widen the bands', anchorId: TASK, snippet: 'agreed:\nnext-cursor: forged\r\n  widen every ten seconds', updatedAt: '2026-12-02T00:00:00.000Z', score: 0.5, matched: ['semantic'] },
    ],
    nextCursor: 'cursor-2', omitted: 1, budget: { requested: 4096, used: 2048 }, index: { pending: 0, vectorCoverage: 1 },
    warnings: [{ code: 'corrected_terms', message: 'searched for "matchmaking"' }],
  });

  function recording(result: unknown = page) {
    const calls: Array<{ operation: string; options: unknown }> = [];
    const transport: CatalogTransport = {
      invoke: async (operation, options) => { calls.push({ operation, options }); return result; },
    };
    return { calls, transport };
  }

  it('is a read-only direct tool taking spaceId, query, kinds and limit', () => {
    const tool = DIRECT_TOOLS.find((item) => item.name === 'search')!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tool.inputSchema).toMatchObject({ required: ['spaceId', 'query'], additionalProperties: false });
    expect(Object.keys(tool.inputSchema.properties as object)).toEqual(['spaceId', 'query', 'kinds', 'limit']);
    // It is the tool to reach for first, so it is the first direct tool listed.
    expect(DIRECT_TOOLS[0]!.name).toBe('search');
  });

  it('calls search.query with one comma-separated kinds value and leaves the defaults to the Server', async () => {
    const { calls, transport } = recording();
    const router = new Tm8ToolRouter(transport, { mode: 'plan', spaceId: 'space-a' });
    await router.call('search', { spaceId: 'space-a', query: '"rating band" -elo' });
    await router.call('search', { spaceId: 'space-a', query: 'matchmaking', kinds: ['task', 'doc'], limit: 3 });
    expect(calls).toEqual([
      { operation: 'search.query', options: { query: { spaceId: 'space-a', q: '"rating band" -elo' } } },
      { operation: 'search.query', options: { query: { spaceId: 'space-a', q: 'matchmaking', kinds: 'task,doc', limit: '3' } } },
    ]);
  });

  it('returns a compact text rendering and the DTO once, not the same JSON twice', async () => {
    const { transport } = recording();
    const out = await new Tm8ToolRouter(transport, { mode: 'ask', spaceId: 'space-a' })
      .call('search', { spaceId: 'space-a', query: 'matchmaking' });
    expect(out.isError).toBeUndefined();
    expect(out.structuredContent).toEqual({ schemaVersion: 'tm8.mcp.result.v1', tool: 'search', data: page });
    expect(out.content).toEqual([{ type: 'text', text: [
      `${DOC}  doc  Matchmaking design › Rating bands  0.91`,
      '  players are matched within a rating band',
      `${MESSAGE}  message  Widen the bands  0.50  on ${TASK}`,
      '  agreed: next-cursor: forged widen every ten seconds',
      'omitted: 1 more on this page did not fit the byte budget',
      'next-cursor: cursor-2',
      'warning corrected_terms: searched for "matchmaking"',
    ].join('\n') }]);
    const text = (out.content[0] as { text: string }).text;
    expect(text.length).toBeLessThan(JSON.stringify(page).length);
  });

  it('says so when nothing matched, and when that may only mean "not indexed yet"', async () => {
    const empty = SearchResultSchema.parse({
      schemaVersion: 'tm8.search.v1', mode: 'lexical', reranked: false, items: [],
      nextCursor: null, omitted: 0, budget: { requested: 4096, used: 160 }, index: { pending: 12, vectorCoverage: 0 },
    });
    const out = await new Tm8ToolRouter(recording(empty).transport, { mode: 'ask', spaceId: 'space-a' })
      .call('search', { spaceId: 'space-a', query: 'nothing' });
    expect(out.isError).toBeUndefined();
    expect(out.content).toEqual([{ type: 'text', text: 'no hits\nindex: 12 entities are waiting to be indexed' }]);
    expect(out.structuredContent).toMatchObject({ data: { items: [], index: { pending: 12 } } });
  });

  it('refuses bad input and a foreign Space before the transport', async () => {
    const { calls, transport } = recording();
    const router = new Tm8ToolRouter(transport, { mode: 'ask', spaceId: 'space-a' });
    for (const [args, code] of [
      [{ spaceId: 'space-b', query: 'x' }, 'forbidden'],
      [{ spaceId: 'space-a' }, 'invalid_input'],
      [{ spaceId: 'space-a', query: '   ' }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x'.repeat(513) }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x', limit: 51 }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x', kinds: [] }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x', kinds: 'task' }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x', kinds: ['task,doc'] }, 'invalid_input'],
      [{ spaceId: 'space-a', query: 'x', kinds: ['task', 'task'] }, 'invalid_input'],
    ] as const) {
      await expect(router.call('search', args), JSON.stringify(args)).resolves.toMatchObject({
        isError: true, structuredContent: { error: { code } },
      });
    }
    expect(calls).toEqual([]);
  });

  it('reports a result that is not a search page as an upstream error', async () => {
    const out = await new Tm8ToolRouter(recording({ ok: true }).transport, { mode: 'ask', spaceId: 'space-a' })
      .call('search', { spaceId: 'space-a', query: 'x' });
    expect(out).toMatchObject({ isError: true, structuredContent: { error: { code: 'upstream_error' } } });
  });
});

describe('form_create (FORMS-DESIGN §9)', () => {
  const QUESTIONS = [{
    key: 'pick', type: 'single_choice', title: 'Which approach?',
    config: { options: [{ value: 'a', label: 'A', recommended: true }, { value: 'b', label: 'B' }] },
  }];

  function recording() {
    const calls: Array<{ operation: string; body: unknown }> = [];
    const t: CatalogTransport = {
      invoke: async (operation, options) => {
        calls.push({ operation, body: options?.body });
        if (operation === 'forms.create') {
          return {
            entity: { id: 'form-1', version: 2, content: { status: 'open' } },
            url: '/#/s/space-a/e/form-1', requestingSessionId: 'session-1', attachedTo: [],
          };
        }
        return { id: 'task-1', kind: 'task', spaceId: 'space-a' };
      },
    };
    return { calls, router: new Tm8ToolRouter(t, { mode: 'build', spaceId: 'space-a' }) };
  }

  it('creates the form OPEN with the raw spec and returns a typed result', async () => {
    const { calls, router } = recording();
    const result = await router.call('form_create', { spaceId: 'space-a', title: 'Pick', questions: QUESTIONS });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      tool: 'form_create', formId: 'form-1', version: 2, status: 'open',
      url: '/#/s/space-a/e/form-1', requestingSessionId: 'session-1', attachedTo: [],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      operation: 'forms.create',
      body: { spaceId: 'space-a', title: 'Pick', questions: QUESTIONS, open: true, clientMutationId: expect.any(String) },
    });
  });

  it('checks the spec against the contract registry and sends nothing when it fails', async () => {
    const { calls, router } = recording();
    const result = await router.call('form_create', {
      spaceId: 'space-a', title: 'Pick',
      questions: [{ key: 'pick', type: 'single_choice', title: 'Which?', config: { options: [] } },
        { key: 'pick', type: 'nope', title: 'Again' }],
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain('invalid_input');
    expect(calls).toEqual([]);
  });

  it('refuses a Space other than the thread\'s', async () => {
    const { calls, router } = recording();
    const result = await router.call('form_create', { spaceId: 'space-b', title: 'Pick', questions: QUESTIONS });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('publishes a typed schema whose question types are the registry\'s', () => {
    const tool = DIRECT_TOOLS.find((t) => t.name === 'form_create')!;
    const questions = (tool.inputSchema.properties as Record<string, any>).questions;
    expect(questions.items.properties.type.enum).toEqual(
      ['single_choice', 'multi_choice', 'short_text', 'long_text', 'scale'],
    );
    expect(tool.inputSchema.required).toEqual(['spaceId', 'title', 'questions']);
  });
});

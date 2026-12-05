// Inbound media of any type and size up to the server's ceiling: with `upload: true` on `media.fetch` the runtime spools
// the download to disk (hashing it, refusing past maxBytes) and streams it raw to /v2/bridge-runtime/media-upload,
// instead of one base64 `media` frame the server's JSON cap held to a few tens of MB (a zip arrived as text alone).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { describe, test } from 'node:test'
import { TooLargeError } from '../src/media.js'
import { RuntimeConnection } from '../src/runtime/connection.js'
import { HttpWsLink } from '../src/runtime/link.js'
import type { RuntimeFrames, RuntimeRoute, ServerFrame } from '../src/runtime/protocol.js'
import { Runtime } from '../src/runtime/runtime.js'

const CONN = '01a189f1-0000-7000-8000-000000000001'
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa-media-upload-'))
const fetchFrame = (over: Partial<Extract<ServerFrame, { type: 'media.fetch' }>> = {}): Extract<ServerFrame, { type: 'media.fetch' }> =>
  ({ type: 'media.fetch', requestId: 'req-1', connectionId: CONN, conversationId: 'g@g.us', handle: 'h', maxBytes: 1 << 30, upload: true, ...over })

async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const link = new HttpWsLink({ serverUrl: `http://127.0.0.1:${(server.address() as any).port}`, runtimeId: 'rt', token: () => 'token', log: () => {}, onOpen: async () => {}, onFrame: async () => {} })
  return { link, close: () => { server.closeAllConnections(); server.close() } }
}

describe('link.uploadMedia', () => {
  test('streams a 40 MB file raw with the bearer, size, sha256 and mime', async () => {
    const dir = tmp()
    const bytes = crypto.randomBytes(40 * 1024 * 1024)
    const file = path.join(dir, 'f.part')
    fs.writeFileSync(file, bytes)
    let got: { url?: string; headers?: http.IncomingHttpHeaders; body?: Buffer } = {}
    const { link, close } = await serve(async (req, res) => {
      const parts: Buffer[] = []
      for await (const c of req) parts.push(c as Buffer)
      got = { url: req.url, headers: req.headers, body: Buffer.concat(parts) }
      res.writeHead(204); res.end()
    })
    try {
      await link.uploadMedia({ requestId: 'req-1', mime: 'application/zip', size: bytes.length, sha256: sha(bytes), file })
      assert.equal(got.url, '/v2/bridge-runtime/media-upload?requestId=req-1')
      assert.equal(got.headers!.authorization, 'Bearer token')
      assert.equal(got.headers!['content-length'], String(bytes.length))
      assert.equal(got.headers!['x-tm8-media-sha256'], sha(bytes))
      assert.equal(got.headers!['x-tm8-media-mime'], 'application/zip')
      assert.ok(got.body!.equals(bytes))
    } finally { close(); fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('a 4xx is not retried; a 5xx is', async () => {
    const dir = tmp()
    const file = path.join(dir, 'f.part')
    fs.writeFileSync(file, 'abc')
    const statuses = [409]
    let calls = 0
    const { link, close } = await serve(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      calls++
      res.writeHead(statuses.shift() ?? 204); res.end('{}')
    })
    try {
      await assert.rejects(link.uploadMedia({ requestId: 'r', mime: null, size: 3, sha256: sha(Buffer.from('abc')), file }), /409/)
      assert.equal(calls, 1)
      calls = 0; statuses.push(503)
      await link.uploadMedia({ requestId: 'r', mime: null, size: 3, sha256: sha(Buffer.from('abc')), file })
      assert.equal(calls, 2)
    } finally { close(); fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('RuntimeConnection.fetchMediaToFile', () => {
  const conn = (chunks: Buffer[], mime: string | null) => {
    const c = Object.create(RuntimeConnection.prototype) as RuntimeConnection
    ;(c as any).openInboundMedia = async () => ({ mime, stream: Readable.from(chunks) })
    return c
  }

  test('writes any type to disk with its size and sha256', async () => {
    const dir = tmp()
    const parts = [crypto.randomBytes(1000), crypto.randomBytes(2345)]
    const all = Buffer.concat(parts)
    const file = path.join(dir, 'x.part')
    try {
      const got = await conn(parts, 'application/zip').fetchMediaToFile(fetchFrame(), file)
      assert.deepEqual(got, { mime: 'application/zip', size: all.length, sha256: sha(all) })
      assert.ok(fs.readFileSync(file).equals(all))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('refuses past maxBytes and leaves no file behind', async () => {
    const dir = tmp()
    const file = path.join(dir, 'x.part')
    try {
      await assert.rejects(conn([Buffer.alloc(600), Buffer.alloc(600)], null).fetchMediaToFile(fetchFrame({ maxBytes: 1000 }), file), TooLargeError)
      assert.equal(fs.existsSync(file), false)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('runtime media.fetch with upload', () => {
  function rig(fake: Partial<RuntimeConnection>, uploadMedia?: (i: any) => Promise<void>) {
    const dir = tmp()
    const posts: { route: string; frame: any }[] = []
    const uploads: any[] = []
    const rt = new Runtime({
      runtimeId: 'wa-test', dataDir: dir, log: () => {},
      link: {
        post: async <R extends RuntimeRoute>(route: R, frame: RuntimeFrames[R]) => { posts.push({ route, frame }); return null },
        uploadMedia: uploadMedia ?? (async (i) => { uploads.push({ ...i, bytes: fs.readFileSync(i.file) }) }),
      },
    })
    rt.connections.set(CONN, fake as RuntimeConnection)
    return { rt, posts, uploads, dir }
  }

  test('spools, uploads, and removes the spool file; no base64 frame is sent', async () => {
    const bytes = crypto.randomBytes(5000)
    const { rt, posts, uploads, dir } = rig({
      fetchMediaToFile: async (_f, file) => { fs.writeFileSync(file, bytes); return { mime: 'application/zip', size: bytes.length, sha256: sha(bytes) } },
    })
    try {
      await rt.onFrame(fetchFrame())
      assert.equal(uploads.length, 1)
      assert.equal(uploads[0].requestId, 'req-1')
      assert.equal(uploads[0].sha256, sha(bytes))
      assert.ok(uploads[0].bytes.equals(bytes))
      assert.deepEqual(posts.filter((p) => p.route === 'media'), [])
      assert.deepEqual(fs.readdirSync(path.join(dir, 'media-spool')), [])
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('too large is reported in a media frame with tooLarge', async () => {
    const { rt, posts, dir } = rig({ fetchMediaToFile: async () => { throw new TooLargeError(2000, 1000) } })
    try {
      await rt.onFrame(fetchFrame({ maxBytes: 1000 }))
      const media = posts.filter((p) => p.route === 'media')
      assert.equal(media.length, 1)
      assert.equal(media[0]!.frame.tooLarge, true)
      assert.equal(media[0]!.frame.requestId, 'req-1')
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test('without upload it still answers with the base64 frame', async () => {
    const { rt, posts, dir } = rig({ fetchMedia: async () => ({ mime: 'text/plain', data: Buffer.from('hi') }) })
    try {
      await rt.onFrame(fetchFrame({ upload: undefined }))
      const media = posts.filter((p) => p.route === 'media')
      assert.deepEqual(media.map((m) => m.frame), [{ requestId: 'req-1', mime: 'text/plain', data: Buffer.from('hi').toString('base64') }])
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})

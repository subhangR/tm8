/**
 * The serve-static seam for the built web UI.
 *
 * AM-1/T-D21: there is no desktop shell. `packages/tm8-ui` is a browser app —
 * Vite serves it on 4611 in dev, and in production tm8-server serves the
 * built bundle from `TM8_UI_DIR` on 4610. Same-origin by construction, which
 * is why the CORS posture (S4) can be "same-origin only, no exceptions".
 *
 * Boundaries this handler must never cross:
 * - it is only consulted AFTER `/v2/*` and `/health` have been ruled out, so
 *   it can never shadow an API route or turn a `not_found` into an index.html;
 * - resolved paths are checked to stay inside the configured root after
 *   symlink-free normalization (path-traversal guard, S11's spirit applied to
 *   static assets);
 * - a single-page-app fallback serves `index.html` for extension-less paths
 *   only, so a missing `/assets/x.js` 404s honestly instead of returning HTML
 *   with a 200 (the failure mode that makes SPA bugs unreadable).
 *
 * Caching (2026-10-20, the "Failed to fetch dynamically imported module" card):
 * the HTML entry and the other unhashed files go out `no-cache`, so a reload
 * always revalidates and picks up the build that is actually on disk. Hashed
 * `/assets/*` go out `immutable`, because their names change whenever their
 * bytes do. With no header at all, a proxy in front (Cloudflare adds
 * `max-age=14400` to anything that looks static) decides for us. That never
 * hurts a hashed chunk, but it can hold an old index.html that points at
 * chunks the last deploy deleted. A MISSING `/assets/*` falls through to the
 * JSON `not_found` marked `no-store`: Cloudflare caches that 404 for four hours
 * otherwise, and a chunk that is only late to arrive (a deploy mid-rotation)
 * would stay "missing" long after it exists.
 *
 * When `TM8_UI_DIR` is unset (dev), the handler is absent and unknown paths
 * fall through to the frame's `not_found`.
 *
 * THERE IS EXACTLY ONE BUNDLE, and this handler serves it at the root.
 *
 * Between 2026-08-29 and 2026-09-15 there was a second: a `mountPath` option
 * put the Astryx redesign under `/ui-2.0/` on this same origin, so a version
 * switch could be a navigation rather than a second origin with its own
 * sign-in. That package is gone and so is the option. If a second bundle is
 * ever wanted again, the prefix-stripping it needs is a URL concern only — the
 * traversal guard below already compares against the resolved root and does
 * not care how the path arrived.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';
import { BASE_SECURITY_HEADERS } from './security.js';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

/** Only Vite's content-hashed output under /assets may be cached forever. */
function cacheControlFor(rootDir: string, file: string): string {
  return file.startsWith(join(rootDir, 'assets') + sep) ? IMMUTABLE : REVALIDATE;
}

export interface StaticHandler {
  /** Streams the asset and returns true, or returns false to fall through. `accepts`: the request's `accept-encoding`. */
  serve(pathname: string, res: ServerResponse, accepts?: string | string[]): Promise<boolean>;
  readonly rootDir: string;
}

export function createStaticHandler(uiDir: string): StaticHandler {
  const rootDir = resolve(uiDir);

  async function resolveFile(pathname: string): Promise<string | undefined> {
    const decoded = safeDecode(pathname);
    if (decoded === undefined) return undefined;

    // Normalize BEFORE joining so `../` cannot escape, then verify the result
    // is still under the root — belt and braces, because one of the two alone
    // has historically been enough to get this wrong.
    const relative = normalize(decoded).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    const candidate = resolve(join(rootDir, relative));
    if (candidate !== rootDir && !candidate.startsWith(rootDir + sep)) return undefined;

    const direct = await statFile(candidate);
    if (direct) return candidate;

    // SPA fallback: extension-less paths are client routes, not missing assets.
    if (extname(relative) === '') {
      const indexHtml = join(rootDir, 'index.html');
      if (await statFile(indexHtml)) return indexHtml;
    }
    return undefined;
  }

  return {
    rootDir,
    async serve(pathname, res, accepts) {
      const file = await resolveFile(pathname);
      if (!file) {
        // The frame's error writer merges this into its own headers.
        if (pathname.startsWith('/assets/')) res.setHeader('cache-control', 'no-store');
        return false;
      }

      // The build lays a packed copy beside each script and stylesheet (`vite-plugin-packed.ts`), a fifth smaller than
      // what a proxy makes of it on the way, and no work for anybody. Whoever does not know how to open it gets the file.
      const packed = /\bbr\b/.test(String(accepts ?? '')) && (await statFile(`${file}.br`)) ? `${file}.br` : null;
      res.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': cacheControlFor(rootDir, file),
        ...(packed ? { 'content-encoding': 'br', vary: 'accept-encoding' } : {}),
      });
      await new Promise<void>((resolveStream, rejectStream) => {
        const stream = createReadStream(packed ?? file);
        stream.on('error', rejectStream);
        stream.on('end', resolveStream);
        stream.pipe(res);
      });
      return true;
    },
  };
}

async function statFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

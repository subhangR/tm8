import { resolve } from 'node:path';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pwaShell } from './vite-plugin-pwa-shell';
import { packed } from './vite-plugin-packed';
import { BUILD_TARGET } from './build-target';

/**
 * tm8-ui — the new UI, built from the approved design suite (charter R1).
 * Dev port 4612 is charter-fixed (4610 = tm8-server, 4611 = old UI oracle).
 *
 * The proxy exists for the same reason as the old UI's: tm8-server binds
 * loopback-only with no CORS headers, so the app must stay same-origin.
 * `ws: true` is required — /v2 carries the workspace event stream and the
 * per-session PTY WebSocket. The data layer itself is bridge-owned
 * (src/data/); this is only transport plumbing.
 */
const target = process.env.TM8_SERVER_ORIGIN ?? 'http://127.0.0.1:4610';

/** What the first page needs whatever it is: React, the text of messages and docs, the shapes of the contract. */
const LIBRARIES = /\/node_modules\/(react|react-dom|scheduler|zustand|use-sync-external-store|zod|react-markdown|remark-[a-z-]+|rehype-[a-z-]+|micromark[a-z-]*|mdast-util-[a-z-]+|hast-util-[a-z-]+|unist-util-[a-z-]+|unified|vfile|vfile-message|property-information|character-entities|decode-named-character-reference|style-to-js|style-to-object|inline-style-parser|html-url-attributes|comma-separated-tokens|space-separated-tokens|trim-lines|longest-streak|markdown-table|ccount|bail|trough|extend|is-plain-obj|devlop|escape-string-regexp|zwitch|estree-util-is-identifier-name)\/(?!.*\/node_modules\/)/;

/**
 * THIS PACKAGE IS THE PRODUCT UI, served at `/`, and since 2026-09-15 it is the
 * ONLY UI in this repo. The Astryx redesign (`packages/tm8_ui_2.0`, the
 * alternate at `/ui-2.0/`) and the legacy collab-v2 oracle (`packages/ui`) were
 * both deleted; see `scripts/lib/ui.mjs`, the pointer every launcher, doctor
 * and deploy path reads.
 *
 * THE `/ui-2.0` MOUNT IS GONE IN BOTH ITS CHAINS. It is recorded here because
 * the shape of it is the thing to recognise if a second bundle is ever wanted
 * again: the path STRING lived in five places (the server's mount constant, the
 * alternate bundle's `base`, this package's service worker, and two vite
 * proxies), while the directory POINTER `TM8_UI_2_0_DIR` was a SEPARATE chain
 * through `deploy/prod/env.sh`, `deploy/utho/deploy.sh`, the server's `ui20Dir`
 * and `main.ts`. The two chains met only in `main.ts` — which is why `/ui-2.0/`
 * spent its last weeks 404ing on prod with every path string perfectly correct:
 * the env value named a directory that did not exist. A second mount that ever
 * returns needs both chains, and needs a test that fails when only one is done
 * (`packages/server/test/static-ui.test.ts` holds that line today).
 *
 * Three things follow from being the ROOT bundle, and each was the opposite
 * while this package was the mounted one:
 *
 *  1. NO `base`. Vite's default `/` is correct and must stay implicit-correct:
 *     a mount path is baked into every asset URL at build time, so a `base`
 *     here would make every asset 404 at the root.
 *
 *  2. `build.outDir` is the default `dist`, and `TM8_UI_DIR` names it. The old
 *     `dist-1.0` override was a production interlock against a stale
 *     root-owned `/etc/tm8/prod.env`; that pointer has since been rewritten and
 *     `deploy/utho/deploy.sh` removes the legacy `dist` symlink before building,
 *     so emitting `dist` here no longer risks repointing production.
 *
 *  3. `pwaShell` IS INSTALLED. A service worker belongs to whichever bundle
 *     holds the root scope, and that is this one; `src/pwa/register.ts` guards
 *     on `BASE_URL === '/'` so a mounted build of this package would still
 *     register nothing.
 */
export default defineConfig({
  plugins: [
    react(),
    /**
     * The precache list. `critical` (the HTML, entry chunk and stylesheet) is
     * derived from the bundle; these are the copied-from-`public/` files worth
     * having offline on top of it.
     *
     * The two font faces are Hanken Grotesk 400 and 600 latin — `--pn-ui` at
     * body weight and at the weight every heading, title and tab label uses.
     * They are 69 kB together and they are the difference between the installed
     * app looking like itself on a cold offline launch and falling back to
     * system-ui. The other faces (latin-ext, the serif display face, the mono)
     * are runtime-cached: they are wanted less often and `font-display: swap`
     * means their absence costs a repaint, not a broken screen.
     */
    packed(),
    pwaShell({
      optional: [
        '/manifest.webmanifest',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/icons/icon-maskable-512.png',
        '/icons/apple-touch-icon-180.png',
        '/favicon.ico',
        '/tm8-mark.png',
        '/fonts/HankenGrotesk-400-latin.woff2',
        '/fonts/HankenGrotesk-600-latin.woff2',
      ],
    }),
  ],
  /**
   * The dev dependency scan reads the app's own pages, not `e2e/`. By default
   * Vite scans every HTML file in the package, so one stale harness import (a
   * component deleted from `src/` but not from its harness) aborted
   * optimization for the WHOLE package: `./install.sh` printed an esbuild
   * "No matching export" error and the dev UI's pages failed to load. Harness
   * deps are still found on demand when a harness page is opened.
   */
  optimizeDeps: {
    entries: ['index.html', '*-dev.html', 'mobile-audit.html'],
    esbuildOptions: { target: BUILD_TARGET },
  },
  /**
   * ES2021, not Vite 5's es2020 default, so esbuild never lowers `||=`.
   *
   * Lowering it miscompiled xterm.js 6.0's `requestMode` (the DECRQM handler,
   * `CSI ? Ps $ p`): `let r; (…)(r ||= {})` came out as `(void 0 || (n = {}))`,
   * an assignment to an undeclared name. It threw ReferenceError on the first
   * mode query, the replay's write callback never ran, and LiveTerminal left the
   * terminal at `visibility: hidden` for good. The Antigravity CLI sends
   * `CSI ?2026$p` before it draws anything, so every agy session showed a blank
   * panel (2026-12-19); Claude Code and Codex never query modes. Every browser
   * tm8 supports runs ES2021 natively. `build-target.test.ts` pins this.
   */
  build: {
    target: BUILD_TARGET,
    rollupOptions: {
      output: {
        /* What hardly ever changes, apart from what does with every deploy: after one, a browser loads the smaller half again. */
        manualChunks: (id) => (LIBRARIES.test(id) ? 'libraries' : undefined),
      },
    },
  },
  server: {
    port: 4612,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/v2': { target, changeOrigin: false, ws: true },
      '/health': { target, changeOrigin: false },
      // The server's MCP endpoint for outside clients (Claude Desktop, Cursor),
      // whose URL is built from TM8_PUBLIC_ORIGIN. EXACT path only: a plain
      // '/mcp' prefix key would also capture the UI route /mcp/oauth/callback.
      '^/mcp(\\?.*)?$': { target, changeOrigin: false },
    },
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // Same trap the old UI documented: without NODE_ENV=test React resolves
    // to its production build and every jsdom render dies inside act().
    env: { NODE_ENV: 'test' },
    // jsdom with NO url runs at an OPAQUE ORIGIN, where localStorage is a
    // security REFUSAL by design ("blocked origin") — not a missing API. This
    // url removes that hazard, which is real and worth keeping (A1a's
    // root-cause, 2026-07-28).
    //
    // CORRECTED 2026-07-29: it does NOT restore working storage under this
    // runner, and the original wording here — "per-file stubs are the
    // workaround this retires" — was a claim this comment made before anyone
    // tested it. Measured: the url IS in effect (`location.href` is
    // `http://localhost/`) and `localStorage` is still an object with no
    // `setItem`/`removeItem`, the SAME object on `window` and `globalThis`,
    // which is not jsdom's Storage at any origin. PER-FILE STUBS REMAIN
    // NECESSARY (see `src/views/realSeamFlag.test.ts`).
    //
    // CLOSED 2026-08-18 — the suspect was the culprit, measured in
    // `test-setup.ts`: Node's experimental global `localStorage` (no
    // `--localstorage-file` ⇒ a stub on 22, plain `undefined` on 26) is
    // copied over jsdom's Storage when the worker global is populated. The
    // setup file installs a working Map-backed Storage before every file,
    // which also ends the parallel-run flakiness: per-file stubs used to
    // leak through re-used worker globals, so unstubbed files passed or
    // failed by which neighbour ran first in their worker.
    environmentOptions: { jsdom: { url: 'http://localhost' } },
    setupFiles: ['./test-setup.ts'],
    /*
     * EXCALIDRAW IS STUBBED FOR EVERY SUITE. See `test/excalidraw-stub.tsx`
     * for the why — the short version is that it cannot render in jsdom AND
     * its `open-color` JSON import throws under node resolution, which took
     * the whole drawing body into the panel's CatchBoundary and silently
     * removed the attachment strip below it.
     *
     * The CSS entry is separate and must be aliased too: a bare `.css` import
     * from inside a node-resolved dependency has nothing to handle it here.
     */
    alias: [
      { find: /^@excalidraw\/excalidraw$/, replacement: resolve(__dirname, 'test/excalidraw-stub.tsx') },
      { find: /^@excalidraw\/excalidraw\/index\.css$/, replacement: resolve(__dirname, 'test/excalidraw-stub.css') },
    ],
    /**
     * THE DEADLINE IS A CLAIM ABOUT THE MACHINE, AND THE DEFAULT ONE IS FALSE
     * HERE.
     *
     * vitest's default `testTimeout` is 5000 ms. That is generous for a test
     * that computes something and ample on an idle laptop; it is not ample for
     * a jsdom mount of a React shell on a box where the CPU is shared. MEASURED
     * on this repo's build node — 4 cores, load average 15-24, up to eight agent
     * sessions running suites at once — a full-suite run of this package on
     * clean `origin/main` produced 22 failures across 13 files, and TEN of them
     * were literally `Test timed out in 5000ms`, in files with no defect: the
     * gate suite, home-trails, share-a-link, panel-resize, server-signin, the
     * board screen. The same commit is green on CI.
     *
     * A timeout that fires on a slow machine does not report a slow machine. It
     * reports a FAILURE, indistinguishable in the log from a real one, and that
     * is the whole disease this file's package has been suffering from: a red
     * baseline in which no green means anything. Raising the deadline weakens no
     * assertion — a wrong expectation still fails, it just gets to finish first.
     *
     * 30 s is chosen to be far outside the load the node actually reaches, not
     * finely tuned to it: a value tuned to load average 17 is a new false claim
     * the day the node reaches 30. Files that need MORE still say so locally
     * (`panels.test.tsx` and `board.test.tsx` set 20 s of their own, which this
     * now exceeds; `settings.test.tsx` sets 60 s, which still wins). Override
     * with `TM8_TEST_TIMEOUT_MS` — set it to 5000 to reproduce the default.
     */
    testTimeout: Number(process.env['TM8_TEST_TIMEOUT_MS'] ?? 30_000),
    hookTimeout: Number(process.env['TM8_TEST_TIMEOUT_MS'] ?? 30_000),
  },
});

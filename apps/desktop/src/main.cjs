'use strict';
/**
 * sadhan desktop — Electron main process.
 *
 * This shell does four things and deliberately nothing else:
 *
 *  1. Open ONE window and paint a status line immediately. Measured first
 *     launch is ~8-10 s and every launch after it ~2-3 s (plan §B.4/§C.2), so
 *     there is no wizard, no click-through and no dialog — just a line of text
 *     that stops being true when the app loads.
 *  2. Fork `packages/server/dist/index.js` — the *same* file the server install
 *     runs — as a pure Node process (`ELECTRON_RUN_AS_NODE=1`), and point it at
 *     the Postgres binaries inside the bundle.
 *  3. Load whatever URL that child reports. The renderer is an ordinary
 *     same-origin web client of the sadhan server; it gets no preload, no
 *     `nodeIntegration`, and no desktop-only branch (AM-7/T-D24).
 *  4. Ask the child to shut down on quit, and stop waiting after 5 s.
 *
 * There is NO IPC spawn surface here. Sessions are spawned server-side, by the
 * server, exactly as they are for a browser client — that half of T-D21 was not
 * reversed.
 */

const { app, BrowserWindow, shell, dialog } = require('electron');
const { fork } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');
const path = require('node:path');

const PG_VERSION = '18.6.0';
const PG_MAJOR = '18';

const IS_MAC = process.platform === 'darwin';
/** Height of the shell-painted strip that replaces the native title bar. */
const TITLE_BAR_HEIGHT = 28;
/** Centres the 12px traffic lights vertically in that strip. */
const TRAFFIC_LIGHTS = { x: 12, y: 8 };

/** Grace period for the child's own shutdown chain before SIGKILL (plan §B.5). */
const SHUTDOWN_GRACE_MS = 5_000;

// Preserve the existing database, session and single-instance lock on upgrade.
// New installations use the new display name as their profile directory.
app.setName('sadhan');
const legacyProfile = path.join(app.getPath('appData'), 'tm8');
const profile = existsSync(legacyProfile) ? legacyProfile : path.join(app.getPath('appData'), app.getName());
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);

/** @type {import('electron').BrowserWindow | null} */
let win = null;
/** @type {import('node:child_process').ChildProcess | null} */
let child = null;
let quitting = false;
let loadedApp = false;

/**
 * Where the sadhan tree lives, unpackaged and packaged alike.
 *
 * Packaged, `src/` is inside `app.asar` and the sibling `packages/` and `db/`
 * come along with it; the Postgres tree is an `extraResources` entry beside the
 * asar because 125 Mach-O binaries cannot be executed from inside one.
 */
function resolveLayout() {
  const packaged = app.isPackaged;
  const appRoot = packaged ? path.join(process.resourcesPath, 'app.asar') : path.resolve(__dirname, '..', '..', '..');
  const pgRoot = packaged
    ? path.join(process.resourcesPath, 'pg', PG_VERSION)
    : path.resolve(__dirname, '..', 'resources', 'pg', PG_VERSION);

  return {
    appRoot,
    serverEntry: path.join(appRoot, 'packages', 'server', 'dist', 'index.js'),
    uiDir: path.join(appRoot, 'packages', 'tm8-ui', 'dist'),
    pgBinDir: path.join(pgRoot, 'bin'),
    dataDir: app.getPath('userData'),
  };
}

function setStatus(message, detail) {
  if (win === null || win.isDestroyed() || loadedApp) return;
  // `?.` guards the window between `loadFile` and `did-finish-load`.
  win.webContents
    .executeJavaScript(
      `window.tm8Status?.(${JSON.stringify(String(message))}, ${JSON.stringify(detail ? String(detail) : '')})`,
      true,
    )
    .catch(() => undefined);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    title: 'sadhan',
    backgroundColor: '#101014',
    // No native title bar: it only repeated the word "tm8" above the app. On
    // macOS 'hidden' keeps the traffic lights (close / minimise / zoom) and
    // floats them over the top-left of the page; installTitleBarChrome() gives
    // them a drag strip to sit in. Other platforms keep their native frame.
    ...(IS_MAC ? { titleBarStyle: 'hidden', trafficLightPosition: TRAFFIC_LIGHTS } : {}),
    show: true,
    webPreferences: {
      // The renderer is a web client and nothing more. No preload, because a
      // preload is a capability, and this window has no capability to hand it.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // Chromium's built-in PDF viewer, nothing else: Electron has no other
      // plugins. Without it a PDF in the chat preview frame draws a blank box.
      plugins: true,
    },
  });

  win.webContents.on('did-finish-load', () => installTitleBarChrome());
  win.loadFile(path.join(__dirname, 'status.html')).catch(() => undefined);

  // External links leave the app rather than replacing the sadhan window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    win = null;
  });
}

/**
 * The drag strip that replaces the native title bar, painted by the SHELL.
 *
 * With the title bar hidden, nothing on the page is draggable and the traffic
 * lights sit on top of whatever the app draws in its top-left corner. The
 * renderer has no desktop-only branch (AM-7/T-D24), so the fix belongs here:
 * after every load (status page, app, reload) push the whole page down by one
 * strip and fill that strip with a fixed, draggable element. `#root` is sized
 * `height: 100%` against body, so a border-box body padding shrinks the app
 * rather than overflowing it. Idempotent: a reload re-runs it on a fresh DOM.
 */
function installTitleBarChrome() {
  if (!IS_MAC || win === null || win.isDestroyed()) return;
  const h = `${TITLE_BAR_HEIGHT}px`;
  win.webContents
    .insertCSS(
      `html body { box-sizing: border-box; padding-top: ${h}; }\n` +
        `#tm8-desktop-titlebar { position: fixed; top: 0; left: 0; right: 0; height: ${h};` +
        ` z-index: 2147483647; -webkit-app-region: drag; -webkit-user-select: none;` +
        ` background: var(--pn-surface, #FBFAF6); border-bottom: 1px solid rgba(0, 0, 0, 0.06); }`,
    )
    .catch(() => undefined);
  win.webContents
    .executeJavaScript(
      `(() => { if (document.getElementById('tm8-desktop-titlebar')) return;` +
        ` const bar = document.createElement('div'); bar.id = 'tm8-desktop-titlebar';` +
        ` bar.setAttribute('aria-hidden', 'true'); document.body.appendChild(bar); })()`,
      true,
    )
    .catch(() => undefined);
}

/**
 * Every `node_modules/.bin` directory is removed from PATH.
 *
 * `bun run` and `npm run` PREPEND the `node_modules/.bin` of the package AND
 * EVERY ANCESTOR directory, up to `/node_modules/.bin`. The server hands this
 * PATH to every agent it spawns, and only APPENDS the real install dirs
 * (`withAgentBinDirs`), so any `claude` a package manager happened to leave in
 * an ancestor wins. Measured 2026-09-25: a stray `~/package.json` pinned
 * `@anthropic-ai/claude-code@2.1.77` into `~/node_modules/.bin`, and under
 * `bun run desktop` every lane ran it instead of `/opt/homebrew/bin/claude`
 * (2.1.280). Opus 5.5 then refused with a 400 ("2.1.280 or newer is
 * required"). A packaged `.app` never has these entries; a dev launch
 * should not either.
 */
function withoutPackageManagerBins(pathValue) {
  if (!pathValue) return pathValue;
  return pathValue
    .split(':')
    .filter((dir) => dir !== '' && !/(^|\/)node_modules\/\.bin\/?$/.test(dir))
    .join(':');
}

/**
 * The launching shell's environment, minus every `TM8_*` variable.
 *
 * Started from a terminal inside a sadhan agent lane, the shell inherits that
 * lane's `TM8_AGENT_TOKEN`, `TM8_SESSION_ID`, `TM8_BASE_URL`, … and the server
 * hands its own env to every agent it spawns — so without this, desktop agents
 * would authenticate as, and report to, a session on a different server. This
 * node's `TM8_*` configuration is exactly the set written below, nothing more.
 */
function inheritedEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('TM8_')));
  if (env.PATH !== undefined) env.PATH = withoutPackageManagerBins(env.PATH);
  return env;
}

function startServer() {
  const layout = resolveLayout();

  if (!existsSync(layout.serverEntry)) {
    fatal(
      'sadhan is not built',
      `Expected the server bundle at:\n${layout.serverEntry}\n\n` +
        `Run \`bun run build\` and \`cd packages/tm8-ui && bun run build\` from the repo root.`,
    );
    return;
  }
  if (!existsSync(path.join(layout.pgBinDir, 'postgres'))) {
    fatal(
      'The bundled Postgres is missing',
      `Expected Postgres ${PG_VERSION} at:\n${layout.pgBinDir}\n\n` +
        `Run \`node apps/desktop/scripts/vendor-pg.mjs\`.`,
    );
    return;
  }

  child = fork(layout.serverEntry, [], {
    // A pure Node runtime. Electron's own binary IS the node here — this is
    // what makes it unnecessary to ship a second Node, and it is also what
    // satisfies `PtyHostService`'s refusal to run under bun.
    execPath: process.execPath,
    // Electron main's own argv carries flags Node would reject, and `fork`
    // inherits `execArgv` by default. Source maps match `deploy/prod/run-server.sh`.
    execArgv: ['--enable-source-maps'],
    env: {
      ...inheritedEnv(),
      ELECTRON_RUN_AS_NODE: '1',
      TM8_DESKTOP: '1',
      TM8_DATA_DIR: layout.dataDir,
      TM8_REPO_ROOT: layout.appRoot,
      TM8_UI_DIR: layout.uiDir,
      // Sidecar resolution step 1 (`binaries.ts`) — the whole `.app` hook.
      TM8_PG_BIN_DIR: layout.pgBinDir,
      TM8_PG_MAJOR: PG_MAJOR,
      // Socket only. The port number then names `.s.PGSQL.<port>` inside our
      // own 0700 data dir and cannot collide with the developer's cluster.
      TM8_PG_LISTEN_ADDRESSES: '',
      // Ephemeral HTTP port; the child tells us which one it got.
      TM8_PORT: '0',
      // The Electron main process has no TTY, so colour codes would be noise.
      NO_COLOR: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  child.stdout?.on('data', (b) => process.stdout.write(`[server] ${b}`));
  child.stderr?.on('data', (b) => process.stderr.write(`[server] ${b}`));

  child.on('message', (msg) => {
    if (msg === null || typeof msg !== 'object' || msg.type !== 'tm8:desktop') return;
    if (msg.phase === 'ready' && typeof msg.url === 'string') {
      loadedApp = true;
      win?.loadURL(msg.url).catch((err) => fatal('sadhan started but the window could not load it', String(err)));
      return;
    }
    if (msg.phase === 'failed') {
      fatal(msg.message ?? 'sadhan failed to start', msg.detail);
      return;
    }
    setStatus(msg.message ?? '');
  });

  child.on('exit', (code, signal) => {
    child = null;
    if (quitting) return;
    fatal(
      'The sadhan server stopped',
      `It exited with ${signal !== null ? `signal ${signal}` : `code ${code}`}. See the log above for detail.`,
    );
  });
}

function fatal(title, detail) {
  if (quitting) return;
  console.error(`sadhan: ${title}\n${detail ?? ''}`);
  if (win !== null && !win.isDestroyed() && !loadedApp) {
    setStatus(title, detail ?? '');
  } else {
    dialog.showErrorBox(title, String(detail ?? ''));
  }
}

/**
 * Ask the child to run its own shutdown chain (scheduler → server → preview →
 * delivery → db.end → `sidecar.stop()`), then stop waiting.
 *
 * `pg_ctl -m fast` is the graceful path, but the ungraceful one is already
 * sound and measured at 0.45 s of WAL replay, so there is nothing to be gained
 * by waiting longer than the budget.
 */
function shutdownChild() {
  return new Promise((resolve) => {
    if (child === null) return resolve();
    const proc = child;
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      console.warn(`sadhan: server did not exit in ${SHUTDOWN_GRACE_MS} ms — SIGKILL`);
      proc.kill('SIGKILL');
      done();
    }, SHUTDOWN_GRACE_MS);

    proc.once('exit', done);
    try {
      proc.send({ type: 'tm8:shutdown' });
    } catch {
      proc.kill('SIGTERM');
    }
  });
}

// A second instance would meet `sidecar.lock` and be refused; catching it here
// means the user gets their existing window focused instead of an error.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win === null) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    // A packaged app gets its icon from build/icon.icns (electron-builder). An
    // unpackaged `electron .` runs inside Electron.app and would show ITS icon
    // in the dock, so dev sets the same artwork by hand. Both are cut from the
    // in-app mark by packages/tm8-ui/scripts/generate-icons.mjs.
    if (IS_MAC && !app.isPackaged) {
      const icon = path.join(__dirname, '..', 'build', 'icon.png');
      if (existsSync(icon)) app.dock?.setIcon(icon);
    }
    createWindow();
    startServer();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (event) => {
    if (quitting || child === null) return;
    quitting = true;
    event.preventDefault();
    void shutdownChild().then(() => app.quit());
  });
}

'use strict';
/**
 * tm8 desktop — Electron main process.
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
 *     same-origin web client of the tm8 server; it gets no preload, no
 *     `nodeIntegration`, and no desktop-only branch (AM-7/T-D24).
 *  4. Ask the child to shut down on quit, and stop waiting after 5 s.
 *
 * There is NO IPC spawn surface here. Sessions are spawned server-side, by the
 * server, exactly as they are for a browser client — that half of T-D21 was not
 * reversed.
 */

const { app, BrowserWindow, shell, dialog } = require('electron');
const { fork } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { inheritedEnv } = require('./server-env.cjs');
const { windowChromeCss } = require('./window-chrome.cjs');
const { keepPort, lastPort } = require('./port.cjs');
const { finishUrl, isSignInWindow, mayOpenOutside, stateOf } = require('./sign-in.cjs');

const PG_VERSION = '18.6.0';
const PG_MAJOR = '18';

const IS_MAC = process.platform === 'darwin';
/** On the line of the logo at the top of the sidebar, which `windowChromeCss` moves out of their way. */
const TRAFFIC_LIGHTS = { x: 14, y: 23 };

/** Grace period for the child's own shutdown chain before SIGKILL (plan §B.5). */
const SHUTDOWN_GRACE_MS = 5_000;

// Must precede `app.getPath('userData')` or an unpackaged run would write to
// ~/Library/Application Support/Electron and a packaged one to .../tm8 — i.e.
// `electron .` would not be testing the app's real data directory.
app.setName('tm8');

/** @type {import('electron').BrowserWindow | null} */
let win = null;
/** @type {import('node:child_process').ChildProcess | null} */
let child = null;
let quitting = false;
let loadedApp = false;
/** The app's own address, once the server is up. */
let appUrl = null;
/** The sign-in that waits for the person's browser: its hidden window and the `state` it was sent with. */
let signIn = null;

/**
 * Where the tm8 tree lives, unpackaged and packaged alike.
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
    title: 'tm8',
    backgroundColor: '#101014',
    // No native title bar: it only repeated the word "tm8" above the app. On
    // macOS 'hidden' keeps the traffic lights (close / minimise / zoom) and
    // floats them over the top-left of the page; installWindowChrome() makes
    // room for them. Other platforms keep their native frame.
    ...(IS_MAC ? { titleBarStyle: 'hidden', trafficLightPosition: TRAFFIC_LIGHTS } : {}),
    show: true,
    webPreferences: {
      // The renderer is a web client and nothing more. No preload, because a
      // preload is a capability, and this window has no capability to hand it.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  win.webContents.on('did-finish-load', () => installWindowChrome());
  win.on('enter-full-screen', () => markFullScreen());
  win.on('leave-full-screen', () => markFullScreen());
  win.loadFile(path.join(__dirname, 'status.html')).catch(() => undefined);

  // External links leave the app rather than replacing the tm8 window.
  win.webContents.setWindowOpenHandler((request) => {
    if (isSignInWindow(request)) {
      return { action: 'allow', overrideBrowserWindowOptions: { show: false, webPreferences: { backgroundThrottling: false } } };
    }
    openOutside(request.url);
    return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (child) => holdSignIn(child));

  win.on('closed', () => {
    win = null;
  });
}

function openOutside(url) {
  if (!mayOpenOutside(url)) return;
  shell.openExternal(url).catch((err) => console.error(`tm8: could not open the browser: ${err.message}`));
}

/** See `sign-in.cjs`. The hidden window itself only ever shows tm8's own pages. */
function holdSignIn(child) {
  const waiting = { child, state: null };
  signIn = waiting;
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.on('will-navigate', (event) => {
    if (appUrl !== null && new URL(event.url).origin === new URL(appUrl).origin) return;
    event.preventDefault();
    waiting.state = stateOf(event.url);
    openOutside(event.url);
  });
  child.on('closed', () => {
    if (signIn === waiting) signIn = null;
  });
}

function finishSignIn(search) {
  if (signIn === null || signIn.child.isDestroyed() || appUrl === null) return;
  const url = finishUrl(appUrl, search, signIn.state);
  if (url === null) return;
  signIn.state = null;
  // From inside the page, so that it keeps the window that waits for it.
  signIn.child.webContents.executeJavaScript(`location.replace(${JSON.stringify(url)}); undefined`, true).catch(() => undefined);
  if (win === null) return;
  if (win.isMinimized()) win.restore();
  win.show();
  app.focus({ steal: true });
}

/**
 * What the page needs because it has no native title bar, added by the SHELL.
 *
 * The renderer has no desktop-only branch (AM-7/T-D24), so after every load
 * (status page, app, reload) the shell adds the style of `window-chrome.cjs`.
 * The page keeps the whole window: nothing is pushed down, and in full screen,
 * where macOS hides the traffic lights, nothing is moved at all.
 */
function installWindowChrome() {
  if (!IS_MAC || win === null || win.isDestroyed()) return;
  win.webContents.insertCSS(windowChromeCss()).catch(() => undefined);
  markFullScreen();
}

function markFullScreen() {
  if (!IS_MAC || win === null || win.isDestroyed()) return;
  win.webContents
    .executeJavaScript(`document.documentElement.toggleAttribute('data-tm8-window', ${!win.isFullScreen()}); undefined`, true)
    .catch(() => undefined);
}

async function startServer() {
  const layout = resolveLayout();

  if (!existsSync(layout.serverEntry)) {
    fatal(
      'tm8 is not built',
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

  const port = await lastPort(layout.dataDir);
  if (quitting) return;

  child = fork(layout.serverEntry, [], {
    // A pure Node runtime. Electron's own binary IS the node here — this is
    // what makes it unnecessary to ship a second Node, and it is also what
    // satisfies `PtyHostService`'s refusal to run under bun.
    execPath: process.execPath,
    // Electron main's own argv carries flags Node would reject, and `fork`
    // inherits `execArgv` by default. Source maps match `deploy/prod/run-server.sh`.
    execArgv: ['--enable-source-maps'],
    env: {
      ...inheritedEnv(process.env),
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
      // The port of last time while it is free, else any; the child tells us which one it got.
      TM8_PORT: String(port),
      // The Electron main process has no TTY, so colour codes would be noise.
      NO_COLOR: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  child.stdout?.on('data', (b) => process.stdout.write(`[server] ${b}`));
  child.stderr?.on('data', (b) => process.stderr.write(`[server] ${b}`));

  // It ends after it has said why it could not start, and that reason has to stay on the screen.
  let failed = false;
  child.on('message', (msg) => {
    if (msg !== null && typeof msg === 'object' && msg.type === 'tm8:oauth-return') return finishSignIn(msg.search);
    if (msg === null || typeof msg !== 'object' || msg.type !== 'tm8:desktop') return;
    if (msg.phase === 'ready' && typeof msg.url === 'string') {
      loadedApp = true;
      appUrl = msg.url;
      keepPort(layout.dataDir, msg.url);
      win?.loadURL(msg.url).catch((err) => fatal('tm8 started but the window could not load it', String(err)));
      return;
    }
    if (msg.phase === 'failed') {
      failed = true;
      fatal(msg.message ?? 'tm8 failed to start', msg.detail);
      return;
    }
    setStatus(msg.message ?? '');
  });

  child.on('exit', (code, signal) => {
    child = null;
    if (quitting || failed) return;
    fatal(
      'The tm8 server stopped',
      `It exited with ${signal !== null ? `signal ${signal}` : `code ${code}`}. See the log above for detail.`,
    );
  });
}

function fatal(title, detail) {
  if (quitting) return;
  console.error(`tm8: ${title}\n${detail ?? ''}`);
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
      console.warn(`tm8: server did not exit in ${SHUTDOWN_GRACE_MS} ms — SIGKILL`);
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
    // in-app ribbon mark by packages/tm8-ui/scripts/gen-pwa-icons.py.
    if (IS_MAC && !app.isPackaged) {
      const icon = path.join(__dirname, '..', 'build', 'icon.png');
      if (existsSync(icon)) app.dock?.setIcon(icon);
    }
    createWindow();
    void startServer();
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

import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/sheets';
import { installActiveStyle } from './theme/style-store';
import { App } from './App';
import { loadFixtureSeam } from './data';
import { isRealSeamEnabled } from './views/realSeamFlag';
import { loadFirstPage, loadTheRest } from './views/ahead';
import { openKeptHere } from './views/kept-here';
import { registerServiceWorker } from './pwa/register';
import { installStaleBuildRecovery } from './pwa/stale-build';

/*
 * THE TOKEN SHEET GOES IN BEFORE THE FIRST RENDER, not in an effect.
 *
 * `installActiveStyle()` writes `<style id="tm8-style-active">` into head with
 * the full resolved token table (design §3.1, §5 boot order step 1). It is
 * called below `createRoot`'s import and ABOVE the render for one reason: the
 * alternative is a first paint from `tokens.css`'s light block followed by a
 * flip, which is the exact flash the old `useTheme` initialiser existed to
 * avoid, moved one layer down.
 *
 * ORDER AGAINST THE STYLESHEETS IS LOAD-BEARING AND IS NOT THIS LINE'S JOB.
 * The sheet wins over `tokens.css` by arriving later in head at equal
 * specificity; the CSS imports above are evaluated first (dev) or emitted as a
 * <link> (build), and this element is appended at runtime, so it is always
 * last. The specificity argument itself is in `styleSheetText`.
 */
installActiveStyle();

// Before the first render: a tab that outlives a deploy reloads once instead of
// showing dead lazy surfaces. See src/pwa/stale-build.ts.
installStaleBuildRecovery();

loadFirstPage();

// What was there last time is read from the disk first, a few milliseconds, so that the first frame can show it.
void Promise.all([openKeptHere(), isRealSeamEnabled() ? undefined : loadFixtureSeam()]).then(() => createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
));

// Prod builds only, and only on a secure origin — see src/pwa/register.ts.
registerServiceWorker();
loadTheRest();

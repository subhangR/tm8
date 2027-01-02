'use strict';
/**
 * The style of a macOS window without a title bar. `data-tm8-window` stands on <html> while the window is NOT full screen,
 * and so while the traffic lights are there. Kept apart from `main.cjs`, which needs Electron, so a test can read it.
 */
function windowChromeCss() {
  const w = 'html[data-tm8-window]';
  // Closed, the sidebar is a rail of 48px and the lights are wider: its logo goes under them and its neighbour makes way.
  const railed = `${w} .tws-root:has(> .tws-rail:not(.tws-sb))`;
  return `
${w} .tws-sb-top { padding-left: 64px; }
${railed} > .tws-rail { padding-top: 40px; }
${railed} > .tws-browser .tws-paneltop { padding-left: 24px; }
${railed}:not(:has(> .tws-browser)) > .tws-strip { padding-left: 24px; }
${w} .dk-bar__head { padding-left: 68px; }
${w} .dk-in:not(:has(> .dk-side)) .dk-tabs { padding-left: 76px; }
${w} .tws-sb-head, ${w} .tws-paneltop, ${w} .tws-strip, ${w} .dk-bar__head, ${w} .dk-tabs { -webkit-app-region: drag; }
${w} body::before { content: ''; position: fixed; inset: 0 0 auto; height: 8px; z-index: 2147483647; -webkit-app-region: drag; }
${w} :is(button, a, input, textarea, select, [role='button'], [role='tab'], [role='dialog'], [role='menu'], [role='listbox'], [class*='scrim'], [draggable='true'], .tws-ts-tab) { -webkit-app-region: no-drag; }
`;
}

module.exports = { windowChromeCss };

// @vitest-environment node
/**
 * THE STYLESHEET HALF of the third-party-turn feature — see
 * `third-party-turns.test.tsx` for the DOM half and for why the two are paired.
 *
 * A SEPARATE FILE BECAUSE OF THE ENVIRONMENT. Under `@vitest-environment jsdom`
 * `import.meta.url` is not a file URL, so `new URL('.', import.meta.url).pathname`
 * resolves to nonsense and `readFileSync` opens the wrong path — silently, since
 * the ENOENT surfaces as a suite-level error rather than as a failing assertion.
 * A file read belongs in the node environment, and this file has no DOM to
 * render anyway.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the third-party treatment is actually STYLED', () => {
  /*
   * jsdom loads no stylesheets, so every assertion above passes just as well
   * with a marker nothing paints. This reads the sheet as text — the only
   * instrument in this package that can tell a shipped visual difference from
   * a `data-` attribute nobody styled.
   */
  /* Resolved from THIS FILE, not from the runner's cwd — same spelling
     `chat-home-css-coverage.test.ts` uses, and it works here for the reason
     the header gives: this file runs in the node environment. */
  const css = readFileSync(join(new URL('.', import.meta.url).pathname, 'conversation.css'), 'utf8');

  it('a message from elsewhere stands in the ground of a message; the agent’s own answer does not', () => {
    // The marker decides it: without it every message of an agent is the page's own text.
    const own = css.match(/\.tch-turn\[data-role='assistant'\]:not\(\[data-third-party\]\)[^{]*\.tch-user-body\s*\{[^}]*\}/);
    expect(own, 'no rule that tells an answer from a message sent by another agent').not.toBeNull();
    expect(own![0]).toMatch(/background:\s*none/);
    expect(css).toMatch(/\.tch-user-body \{[^}]*background:\s*var\(--pn-hover\)/);
  });

  it('styles the line that says where it came from', () => {
    expect(css).toMatch(/\.tch-turn__source\s*\{/);
  });
});

/**
 * The JavaScript level the UI bundle is compiled to. See `build.target` in
 * `vite.config.ts` for why it must not be below ES2021; `build-target.test.ts`
 * pins it against the xterm.js code it protects.
 */
export const BUILD_TARGET = 'es2021';

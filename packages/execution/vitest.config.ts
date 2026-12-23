import { defineConfig } from 'vitest/config';

// The suite of the host runs with this one: every start here goes through @tm8/host, and its tests run
// its dist, which the build of this package makes.
export default defineConfig({
  test: { projects: [{ test: { name: 'execution' } }, '../host'] },
});

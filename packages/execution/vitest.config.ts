import { defineConfig } from 'vitest/config';

// The suite of the host runs with this one: every start here goes through @tm8/host, and its tests run
// its dist, which the build of this package makes.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'execution' } },
      // Whoever holds a terminal, the service is the same: its suites with real terminals run a second time, in a host.
      {
        test: {
          name: 'execution in a host',
          include: ['last-words', 'pty-*', 'prompt-*', 'credential-containment', 'spawn-loop'].map((name) => `test/${name}.test.ts`),
          // These two look at how node-pty is called.
          exclude: ['test/pty-env.test.ts', 'test/pty-run-as.test.ts'],
          setupFiles: ['test/in-a-host.ts'],
        },
      },
      '../host',
    ],
  },
});

import { mergeConfig } from 'vite';
import appConfig from '../vite.config';

/* A static build of the Observe harness, for pictures on a busy host. `OBSERVE_DIST` says where it goes. */
export default mergeConfig(appConfig, {
  build: {
    outDir: process.env.OBSERVE_DIST ?? '/tmp/observe-dist',
    emptyOutDir: true,
    rollupOptions: { input: 'e2e/observe-harness.html' },
  },
});

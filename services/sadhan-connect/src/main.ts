import { loadConfig } from './config.js';
import { Store } from './store.js';
import { createApp } from './app.js';
import { log } from './log.js';

const path = process.env.SADHAN_CONFIG_FILE;
if (!path) throw new Error('Set SADHAN_CONFIG_FILE to the private operator configuration file');
const config = loadConfig(path);
const store = new Store(config.database, config.encryptionKey);
const { app } = createApp(config, store);
const sweep = setInterval(() => void store.sweep().catch(() => log('sweep_failed')), 60000).unref();
const server = app.listen(config.port, '127.0.0.1', () => console.log(`Sadhan connector listening on loopback port ${config.port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
  clearInterval(sweep);
  server.close(() => { store.close(); process.exit(0); });
  // Assistants hold streams open indefinitely; give requests in flight a moment, then end them.
  setTimeout(() => server.closeAllConnections(), 3000).unref();
});

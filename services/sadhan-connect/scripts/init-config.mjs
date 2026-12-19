import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { exportJWK, generateKeyPair } from 'jose';

const [output, database, origin = 'https://tm8.sh'] = process.argv.slice(2);
if (!output || !database || !isAbsolute(output) || !isAbsolute(database)) {
  throw new Error('Usage: node scripts/init-config.mjs /private/config.json /private/oauth.sqlite [https://tm8.sh]');
}
const url = new URL(origin);
if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Use an exact HTTPS origin');
const { privateKey } = await generateKeyPair('RS256', { extractable: true });
const key = { ...await exportJWK(privateKey), kid: randomBytes(16).toString('hex'), alg: 'RS256', use: 'sig' };
await writeFile(output, JSON.stringify({ origin, upstream: origin, database, port: 17779,
  encryptionKey: randomBytes(32).toString('hex'), cookieKeys: [randomBytes(48).toString('hex')], jwks: { keys: [key] },
}, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log('Created private configuration. Keep its contents out of chat, logs and version control.');

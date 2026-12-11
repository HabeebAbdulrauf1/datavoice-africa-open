import { mkdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { createGateway } from './gateway.ts';
import { sqliteStore } from './store.ts';
import { createStagingGate } from './staging.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
const requestsPerMinute = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 240);
if (!Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1) {
  throw new Error('RATE_LIMIT_PER_MINUTE must be a positive integer');
}
const host = process.env.BIND_HOST ?? '127.0.0.1';
const databasePath = process.env.DATABASE_PATH ?? '.data/datavoice.sqlite';
if (!databasePath || databasePath === ':memory:') throw new Error('Specify a durable DATABASE_PATH');
const staging = process.env.RAILWAY_PRIVATE_STAGING === '1';
const publicReview = staging && process.env.RAILWAY_PUBLIC_REVIEW === '1';
const password = process.env.STAGING_PASSWORD;
if (staging) {
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (!mount || !resolve(databasePath).startsWith(resolve(mount) + sep)) {
    throw new Error('Private staging requires DATABASE_PATH on the attached Railway volume');
  }
  if (!password) throw new Error('Private staging requires STAGING_PASSWORD');
}
const stagingGate = password && !publicReview ? createStagingGate(password) : undefined;
process.umask(0o077);
mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
const store = sqliteStore(databasePath);
store.run('', Date.now(), () => undefined);
const server = createGateway(undefined, undefined, {
  store, requestsPerMinute, stagingGate, publicReview, publicDemo: staging || process.env.PUBLIC_DEMO === '1',
});
const cleanup = setInterval(() => {
  try {
    store.run('', Date.now(), () => undefined);
  } catch {
    console.error('Could not purge expired demo sessions');
  }
}, 60_000).unref();

server.listen(port, host, () => {
  console.log(`DataVoice Africa synthetic demo listening on http://${host}:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => {
    clearInterval(cleanup);
    store.close();
  }));
}

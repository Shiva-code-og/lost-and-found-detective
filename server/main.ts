import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { db, setSetting } from './db.ts';
import { validateFirebase } from './firebase-config.ts';
import { prepareStorage, demoMode } from './settings.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.argv.includes('--demo')) process.env['DEMO_MODE'] = '1';

const built = existsSync(resolve(process.env['NEXT_DIST_DIR'] || '.next', 'BUILD_ID'));
const dev = process.argv.includes('--dev') || (demoMode() && !built && process.env['NODE_ENV'] !== 'production');
if (!built && !dev) throw new Error('Run npm run build before starting production.');
Object.assign(process.env, { NODE_ENV: dev ? 'development' : 'production' });
process.env['NEXT_TELEMETRY_DISABLED'] = '1';
process.env['ORT_DISABLE_TELEMETRY'] = '1';
const port = Number(process.env['PORT'] || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
const hostname = process.env['HOST'] || '127.0.0.1';
const localOrigin = `http://localhost:${port}`;
const useLocalOrigin = !demoMode() && process.env['APP_ORIGIN'] === localOrigin;

prepareStorage();
db();
validateFirebase();
const { startFirebaseRelay } = await import('./firebase.ts');
if (demoMode()) {
  const { seed } = await import('./seed.ts');
  await seed();
}
setSetting('engine_mode', 'starting');

const { default: next } = await import('next');
const app = next({ dev, hostname, port, turbo: false });
await app.prepare();
const handle = app.getRequestHandler();
const server = createServer({ requestTimeout: 25_000, headersTimeout: 15_000 }, (req, res) => {
  if (useLocalOrigin && req.headers.host === `127.0.0.1:${port}` && (req.method === 'GET' || req.method === 'HEAD') && req.url?.startsWith('/')) {
    res.writeHead(307, { Location: localOrigin + req.url, 'Cache-Control': 'no-store' }).end();
    return;
  }
  void handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end('Request failed.');
  });
});

let worker: Worker | undefined;
let closing = false;
let stopRelay: (() => void) | undefined;

function startWorker() {
  if (closing) return;
  worker = new Worker(new URL('./worker.ts', import.meta.url));
  worker.on('error', (error) => console.error('[worker]', error));
  worker.on('exit', (code) => {
    if (closing) return;
    console.warn(`[worker] Stopped with code ${code}. Restarting.`);
    setSetting('engine_mode', 'starting');
    setTimeout(startWorker, 2500).unref();
  });
}

server.on('error', (error) => {
  console.error('[server]', error.message);
  process.exit(1);
});
server.listen(port, hostname, () => {
  console.log(`The Lost & Found Detective · http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${port}${demoMode() ? ' · demo mode' : ''}`);
  startWorker();
  stopRelay = startFirebaseRelay();
});

function close() {
  if (closing) return;
  closing = true;
  stopRelay?.();
  const timeout = setTimeout(() => process.exit(0), 5000);
  timeout.unref();
  server.close(() => void Promise.all([worker?.terminate(), app.close()]).finally(() => process.exit(0)));
}
process.on('SIGINT', close);
process.on('SIGTERM', close);

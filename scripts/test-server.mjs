import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function eventually(work, { timeout = 27_000, interval = 110 } = {}) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await work();
      if (result) return result;
    } catch (failure) { lastError = failure; }
    await delay(interval);
  }
  throw new Error('Timed out waiting for the requested state.', { cause: lastError });
}

export async function isolatedServer({ overrides = {}, demo = true } = {}) {
  const root = resolve('test-results');
  await mkdir(root, { recursive: true });
  const data = await mkdtemp(join(root, 'instance-'));
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const { port } = socket.address();
  await new Promise((done) => socket.close(done));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/main.ts', ...(demo ? ['--demo'] : [])], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: data, APP_ORIGIN: url, DEMO_MODE: demo ? '1' : '0',
      NODE_ENV: 'production', SECURE_COOKIES: '0', MODEL_WEIGHTS: '', IMAGE_ENCODER: '', PICKUP_TTL_MINUTES: '1440',
      FIREBASE_PROJECT_ID: '', FIREBASE_API_KEY: '', FIREBASE_APP_ID: '', FIREBASE_AUTH_EMULATOR_HOST: '', FIRESTORE_EMULATOR_HOST: '',
      STAFF_EMAILS: '', FINDER_EMAILS: '', ...overrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (value) => { logs = `${logs}${value}`.slice(-12_000); });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    if (dirname(resolve(data)) === root) await rm(data, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    await eventually(async () => (await fetch(`${url}/api/state`)).ok, { timeout: 14_000 });
    return { url, data, stop, logs: () => logs };
  } catch (error) {
    await stop();
    throw new Error(`Test server did not start.\n${logs}`, { cause: error });
  }
}

export function client(url) {
  let cookie;
  async function request(path, { method = 'GET', body, headers } = {}) {
    const response = await fetch(`${url}/api/${path}`, { method, headers: {
      ...(cookie ? { Cookie: cookie } : {}), ...(method !== 'GET' ? { Origin: url } : {}),
      ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers,
    }, body: body instanceof FormData || !body ? body : JSON.stringify(body) });
    const issued = response.headers.get('set-cookie');
    if (issued) cookie = issued.split(';')[0];
    const isJson = response.headers.get('content-type')?.includes('application/json');
    return { status: response.status, body: isJson ? await response.json() : Buffer.from(await response.arrayBuffer()), headers: response.headers };
  }
  return { get: (path) => request(path), post: (path, body = {}, headers) => request(path, { method: 'POST', body, headers }),
    patch: (path, body) => request(path, { method: 'PATCH', body }) };
}

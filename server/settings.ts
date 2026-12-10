import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const demoMode = () => process.env['DEMO_MODE'] === '1';
export const isVercel = () => process.env['VERCEL'] === '1' || Boolean(process.env['VERCEL_REGION']);
export const pollUpdates = () => process.env['POLL_UPDATES'] === '1';

export function hostedWorkspace(path: string) {
  const value = process.env['CAMPUS_WORKSPACE_URL'];
  const url = value && URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password) return null;
  return new URL(path, url.origin).href;
}

export const dataDir = () => resolve(process.env['DATA_DIR'] || (demoMode() ? 'data/demo' : 'data/live'));
export const uploadsDir = () => resolve(dataDir(), 'uploads');
export const modelDir = () => resolve(dataDir(), 'models');
export const pickupTtl = () => Number(process.env['PICKUP_TTL_MINUTES'] || 1440) * 60_000;

export function prepareStorage() {
  mkdirSync(uploadsDir(), { recursive: true, mode: 0o700 });
  mkdirSync(modelDir(), { recursive: true, mode: 0o700 });
  const ttl = pickupTtl();
  if (!Number.isSafeInteger(ttl) || ttl < 60_000 || ttl > 7 * 24 * 60 * 60_000) {
    throw new Error('PICKUP_TTL_MINUTES must be a whole number from 1 to 10080.');
  }
  appSecret();
}

let cachedSecret: string | undefined;

export function appSecret(): string {
  if (cachedSecret) return cachedSecret;
  const configured = process.env['APP_SECRET'];
  if (configured) {
    if (configured.length < 32) throw new Error('APP_SECRET must have at least 32 characters.');
    cachedSecret = configured;
    return configured;
  }
  const path = resolve(dataDir(), 'secret');
  try {
    writeFileSync(path, randomBytes(48).toString('hex'), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  cachedSecret = readFileSync(path, 'utf8');
  if (cachedSecret.length < 32) throw new Error('The stored application secret is invalid.');
  return cachedSecret;
}

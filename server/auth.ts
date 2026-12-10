import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { roleAccounts, type Role } from '../shared/catalog.ts';
import type { User } from '../shared/types.ts';
import { one, run, transaction, type UserRow } from './db.ts';
import { demoMode } from './settings.ts';
import { requireValue, stringField } from './errors.ts';

const scrypt = promisify(scryptCallback);
const sessionAge = 7 * 24 * 60 * 60;
const cookieName = 'campus_session';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function passwordHash(password: string, salt = randomBytes(16).toString('hex')) {
  const bytes = await scrypt(password, salt, 64) as Buffer;
  return `${salt}:${bytes.toString('hex')}`;
}

export function publicUser(row: UserRow): User {
  return { id: row.id, email: row.email, name: row.name, role: row.role, ...(row.firebase_uid ? { firebaseUid: row.firebase_uid } : {}) };
}

function cookieToken(headers: Pick<Headers, 'get'>) {
  const cookie = headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`));
  const value = cookie?.slice(cookieName.length + 1);
  return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
}

export function sessionUser(headers: Pick<Headers, 'get'>): User | null {
  const token = cookieToken(headers);
  if (!token) return null;
  const row = one<UserRow>(`SELECT u.*,f.uid AS firebase_uid FROM sessions s JOIN users u ON u.id=s.user_id
    LEFT JOIN firebase_identities f ON f.user_id=u.id
    WHERE s.token=? AND s.expires_at>? AND (u.is_demo=0 OR ?=1)`, token, Date.now(), Number(demoMode()));
  if (row?.firebase_uid) row.role = firebaseRole(row.email);
  return row ? publicUser(row) : null;
}

function cookie(value: string, maxAge: number) {
  const secure = process.env['APP_ORIGIN']?.startsWith('https:') || process.env['SECURE_COOKIES'] === '1';
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function startSession(request: Request, row: UserRow) {
  const token = randomBytes(32).toString('hex');
  const old = cookieToken(request.headers);
  transaction(() => {
    if (old) run('DELETE FROM sessions WHERE token=?', old);
    run('DELETE FROM sessions WHERE expires_at<=?', Date.now());
    run('INSERT INTO sessions VALUES (?,?,?)', digest(token), row.id, Date.now() + sessionAge * 1000);
  });
  return { user: publicUser(row), cookie: cookie(token, sessionAge) };
}

export function firebaseRole(email: string): Role {
  const normalized = email.toLowerCase();
  const includes = (value: string | undefined) => (value || '').split(',').some((entry) => entry.trim().toLowerCase() === normalized);
  if (includes(process.env['STAFF_EMAILS'])) return 'staff';
  return includes(process.env['FINDER_EMAILS']) ? 'finder' : 'student';
}

export function logout(request: Request) {
  const token = cookieToken(request.headers);
  if (token) run('DELETE FROM sessions WHERE token=?', token);
  return cookie('', 0);
}

export async function login(request: Request, emailValue: unknown, passwordValue: unknown) {
  const email = stringField(emailValue, 'Email', 3, 180).toLowerCase();
  const password = stringField(passwordValue, 'Password', 1, 256);
  const now = Date.now();
  const attempt = one<{ count: number }>(`INSERT INTO login_attempts VALUES (?,1,?)
    ON CONFLICT(email) DO UPDATE SET count=CASE WHEN until<=? THEN 1 ELSE count+1 END,
    until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING count`, email, now + 10 * 60_000, now, now);
  requireValue(attempt && attempt.count <= 10, 429, 'Too many sign-in attempts. Try again in ten minutes.');
  const row = one<UserRow>('SELECT * FROM users WHERE email=? AND (is_demo=0 OR ?=1)', email, Number(demoMode()));
  const hash = await passwordHash(password, row?.password?.split(':')[0] || 'campus-placeholder-salt');
  requireValue(row?.password && timingSafeEqual(Buffer.from(hash), Buffer.from(row.password)), 401, 'Email or password is incorrect.');
  run('DELETE FROM login_attempts WHERE email=? OR until<=?', email, now);
  return startSession(request, row);
}

export function demoLogin(request: Request, role: unknown) {
  requireValue(demoMode(), 404, 'This route is unavailable.');
  requireValue(typeof role === 'string' && Object.hasOwn(roleAccounts, role), 400, 'Choose a demo account.');
  const row = one<UserRow>('SELECT * FROM users WHERE email=? AND is_demo=1', roleAccounts[role as Role].email);
  requireValue(row, 503, 'Demo accounts are still being prepared.');
  return startSession(request, row);
}

export function staffOnly(user: User) {
  requireValue(user.role === 'staff', 403, 'Desk staff permission is required.');
}

export function sameOrigin(request: Request) {
  requireValue(request.headers.get('sec-fetch-site') !== 'cross-site', 403, 'Open the app directly to make changes.');
  const origin = request.headers.get('origin');
  if (!origin) return;
  const configured = process.env['APP_ORIGIN'];
  let permitted = false;
  try {
    permitted = configured
      ? new URL(configured).origin === new URL(origin).origin
      : new URL(origin).host === (request.headers.get('host') || new URL(request.url).host);
  } catch {
    // Invalid Origin headers are rejected below.
  }
  requireValue(permitted, 403, 'Open the app directly to make changes.');
}

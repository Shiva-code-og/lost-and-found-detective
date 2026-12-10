import { randomUUID } from 'node:crypto';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { AppConfig, FirebaseWeb } from '../shared/types.ts';
import { firebaseRole, startSession } from './auth.ts';
import { many, one, run, transaction, type UserRow } from './db.ts';
import { RequestError, requireValue, stringField } from './errors.ts';
import { demoMode } from './settings.ts';

export function firebaseConfig(): FirebaseWeb | null {
  const projectId = process.env['FIREBASE_PROJECT_ID'];
  const apiKey = process.env['FIREBASE_API_KEY'];
  const appId = process.env['FIREBASE_APP_ID'];
  if (!projectId || !apiKey || !appId) return null;
  const auth = process.env['FIREBASE_AUTH_EMULATOR_HOST'];
  const firestore = process.env['FIRESTORE_EMULATOR_HOST'];
  return {
    projectId, apiKey, appId, authDomain: process.env['FIREBASE_AUTH_DOMAIN'] || `${projectId}.firebaseapp.com`,
    ...(auth && firestore ? { emulator: { auth, firestore } } : {}),
  };
}

export function appConfig(): AppConfig {
  const firebase = demoMode() ? null : firebaseConfig();
  return { firebase, passwordLogin: !firebase || process.env['CAMPUS_PASSWORD_LOGIN'] === '1' };
}

export function validateFirebase() {
  const auth = process.env['FIREBASE_AUTH_EMULATOR_HOST'];
  const store = process.env['FIRESTORE_EMULATOR_HOST'];
  if (auth || store) {
    const loopback = /^(127\.0\.0\.1|localhost):\d+$/;
    if (!auth || !store || !loopback.test(auth) || !loopback.test(store)
      || !process.env['FIREBASE_PROJECT_ID']?.startsWith('demo-') || !loopback.test(`${process.env['HOST'] || '127.0.0.1'}:${process.env['PORT'] || 3000}`)) {
      throw new Error('Firebase emulators require a demo- project ID and loopback hosts for the app, Auth, and Firestore.');
    }
  }
  if (!demoMode() && (process.env['FIREBASE_PROJECT_ID'] || process.env['FIREBASE_API_KEY'] || process.env['FIREBASE_APP_ID']) && !firebaseConfig()) {
    throw new Error('Set FIREBASE_PROJECT_ID, FIREBASE_API_KEY, and FIREBASE_APP_ID together.');
  }
}

export function adminApp() {
  const config = firebaseConfig();
  if (!config) throw new Error('Firebase project configuration is required.');
  return getApps().find((app) => app.name === 'campus-firebase') || initializeApp({
    projectId: config.projectId, ...(config.emulator ? {} : { credential: applicationDefault() }),
  }, 'campus-firebase');
}

export async function googleLogin(request: Request, input: unknown) {
  const config = appConfig().firebase;
  requireValue(config, 404, 'Google sign-in is unavailable.');
  const token = stringField(input, 'Google ID token', 100, 10_000);
  let identity;
  try {
    identity = await getAuth(adminApp()).verifyIdToken(token, !config.emulator);
  } catch {
    throw new RequestError(401, 'Google sign-in could not be verified. Sign in again.');
  }
  requireValue(identity.firebase.sign_in_provider === 'google.com' && identity.email_verified && identity.email,
    403, 'Sign in with a verified Google account.');
  const email = identity.email.trim().toLowerCase();
  const name = typeof identity.name === 'string' ? identity.name.trim().slice(0, 80) : '';
  const uid = identity.uid;
  const row = transaction(() => {
    const linked = one<UserRow>('SELECT u.* FROM users u JOIN firebase_identities f ON f.user_id=u.id WHERE f.uid=?', uid);
    const existing = linked || one<UserRow>('SELECT * FROM users WHERE email=? AND is_demo=0', email);
    const emailOwner = one<{ id: string }>('SELECT id FROM users WHERE email=?', email);
    requireValue(!emailOwner || existing?.id === emailOwner.id, 409, 'This Google address is already associated with another account.');
    const previousUid = existing && one<{ uid: string }>('SELECT uid FROM firebase_identities WHERE user_id=?', existing.id);
    requireValue(!previousUid || previousUid.uid === uid, 409, 'This account uses a different Google identity.');
    const role = firebaseRole(email);
    const id = existing?.id || randomUUID();
    if (existing) run('UPDATE users SET name=?,email=?,role=? WHERE id=?', name || existing.name, email, role, id);
    else run('INSERT INTO users (id,email,name,role) VALUES (?,?,?,?)', id, email, name || email.split('@')[0], role);
    run('INSERT OR IGNORE INTO firebase_identities VALUES (?,?)', id, uid);
    run('INSERT OR IGNORE INTO live_revisions (user_id,version) VALUES (?,1)', id);
    return { ...one<UserRow>('SELECT * FROM users WHERE id=?', id)!, firebase_uid: uid };
  });
  return startSession(request, row);
}

export function startFirebaseRelay() {
  if (demoMode() || !firebaseConfig()) return () => {};
  const store = getFirestore(adminApp());
  let busy = false;
  let retryAt = 0;
  const timer = setInterval(async () => {
    if (busy || Date.now() < retryAt) return;
    const rows = many<{ user_id: string; uid: string; version: number }>(`SELECT r.user_id,f.uid,r.version FROM live_revisions r
      JOIN firebase_identities f ON f.user_id=r.user_id WHERE r.version>r.published ORDER BY r.user_id LIMIT 40`);
    if (!rows.length) return;
    busy = true;
    try {
      const batch = store.batch();
      for (const item of rows) batch.set(store.collection('lfdLiveUsers').doc(item.uid), { revision: item.version });
      await batch.commit();
      transaction(() => {
        for (const item of rows) run('UPDATE live_revisions SET published=max(published,?) WHERE user_id=?', item.version, item.user_id);
      });
    } catch {
      console.warn('[firebase] Live updates could not be published. The app connection is still active.');
      retryAt = Date.now() + 15_000;
    } finally {
      busy = false;
    }
  }, 450);
  timer.unref();
  return () => clearInterval(timer);
}

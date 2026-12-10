import type { AppConfig, FirebaseWeb } from '../shared/types.ts';
import { demoMode, pollUpdates } from './settings.ts';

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
  return { firebase, passwordLogin: !firebase || process.env['CAMPUS_PASSWORD_LOGIN'] === '1', pollUpdates: pollUpdates() };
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

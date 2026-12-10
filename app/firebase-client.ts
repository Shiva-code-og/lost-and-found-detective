import { getApp, getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getFirestore, onSnapshot } from 'firebase/firestore';
import type { FirebaseWeb } from '../shared/types.ts';

let authConnected = false;
let storeConnected = false;

function getClient(config: FirebaseWeb) {
  const name = 'campus-google';
  const app = getApps().some((entry) => entry.name === name) ? getApp(name) : initializeApp({
    apiKey: config.apiKey, appId: config.appId, projectId: config.projectId, authDomain: config.authDomain,
  }, name);
  const auth = getAuth(app);
  if (config.emulator && !authConnected) {
    connectAuthEmulator(auth, `http://${config.emulator.auth}`, { disableWarnings: true });
    authConnected = true;
  }
  return { app, auth };
}

export async function googleToken(config: FirebaseWeb) {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const { user } = await signInWithPopup(getClient(config).auth, provider);
  return user.getIdToken();
}

export async function logoutGoogle(config: FirebaseWeb) {
  await signOut(getClient(config).auth);
}

export function watchFirestore(config: FirebaseWeb, uid: string, onRevision: (value: number) => void, onDisconnect: () => void) {
  const { app, auth } = getClient(config);
  const store = getFirestore(app);
  if (config.emulator && !storeConnected) {
    const location = new URL(`http://${config.emulator.firestore}`);
    connectFirestoreEmulator(store, location.hostname, Number(location.port));
    storeConnected = true;
  }
  let stopDocument: (() => void) | undefined;
  const stopAuth = onAuthStateChanged(auth, (user) => {
    stopDocument?.();
    if (user?.uid !== uid) { onDisconnect(); return; }
    stopDocument = onSnapshot(doc(store, 'lfdLiveUsers', uid), { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache) { onDisconnect(); return; }
      const revision = snapshot.data()?.revision;
      if (typeof revision === 'number') onRevision(revision);
    }, onDisconnect);
  }, onDisconnect);
  return () => { stopAuth(); stopDocument?.(); };
}

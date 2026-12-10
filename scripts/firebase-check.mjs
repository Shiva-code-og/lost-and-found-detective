import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { client, eventually, isolatedServer } from './test-server.mjs';

const project = 'demo-lost-found-detective';
const identityHost = '127.0.0.1:9099';
const firestoreHost = '127.0.0.1:8180';
const documents = `http://${firestoreHost}/v1/projects/${project}/databases/(default)/documents`;
const testId = randomUUID().slice(0, 8);
const studentEmail = `student-${testId}@example.test`;
const finderEmail = `finder-${testId}@example.test`;
const deskEmail = `desk-${testId}@example.test`;
const roles = ['student', 'finder', 'staff'];
const config = {
  HOST: '127.0.0.1', FIREBASE_PROJECT_ID: project, FIREBASE_API_KEY: 'local-test', FIREBASE_APP_ID: '1:123:web:local',
  FIREBASE_AUTH_DOMAIN: `${project}.firebaseapp.com`,
  FIREBASE_AUTH_EMULATOR_HOST: identityHost, FIRESTORE_EMULATOR_HOST: firestoreHost, STAFF_EMAILS: deskEmail, FINDER_EMAILS: finderEmail, IMAGE_ENCODER: 'local',
};

async function googleEmulator(email, name) {
  const response = await fetch(`http://${identityHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=local-test`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      requestUri: 'http://localhost', returnSecureToken: true, postBody: new URLSearchParams({
        providerId: 'google.com', id_token: JSON.stringify({ sub: email, email, email_verified: true, name }),
      }).toString(),
    }),
  });
  const result = await response.json();
  assert.equal(response.status, 200, result.error?.message);
  return { token: result.idToken, uid: result.localId };
}

function report(kind, title) {
  const form = new FormData();
  const values = { kind, title, category: 'Electronics', building: 'north-library', occurredAt: Date.now() - 600_000,
    description: 'Silver Sony WH-CH720N over-ear headphones with cream cushions and a teal triangle sticker.',
    ...(kind === 'found' ? { privateQuestion: 'marking', privateDetail: 'BIRCH 71' } : {}) };
  for (const [key, value] of Object.entries(values)) form.append(key, String(value));
  return form;
}

const server = await isolatedServer({ demo: false, overrides: config });
try {
  const profiles = await Promise.all([
    googleEmulator(studentEmail, 'Emulator Student'),
    googleEmulator(finderEmail, 'Emulator Finder'),
    googleEmulator(deskEmail, 'Emulator Desk'),
  ]);
  const [student, finder, staff] = profiles.map(() => client(server.url));
  for (const [i, actor] of [student, finder, staff].entries()) {
    const signed = await actor.post('session/google', { idToken: profiles[i].token, role: 'staff' });
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.role, roles[i]);
  }
  assert.equal((await student.get('desk')).status, 403);
  assert.equal((await finder.get('desk')).status, 403);
  assert.equal((await student.get('finder/handoffs')).status, 403);
  const headers = { Authorization: `Bearer ${profiles[0].token}` };
  const ownPath = `${documents}/lfdLiveUsers/${profiles[0].uid}`;
  const revision = async () => {
    const response = await fetch(ownPath, { headers });
    const body = await response.json();
    return response.ok && Number(body.fields?.revision?.integerValue);
  };
  const before = await eventually(revision);
  assert.equal((await fetch(`${documents}/lfdLiveUsers/${profiles[1].uid}`, { headers })).status, 403);
  assert.equal((await fetch(ownPath, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"fields":{"revision":{"integerValue":"5000"}}}' })).status, 403);

  const lost = await student.post('reports', report('lost', 'Silver Sony headphones'));
  const found = await finder.post('reports', report('found', 'Silver Sony headphones found'));
  assert.equal(lost.status, 201);
  assert.equal(found.status, 201);
  const notice = await eventually(async () => (await student.get('state')).body.notifications.find((row) => row.title === lost.body.title));
  assert.ok(await eventually(async () => (await revision()) > before));
  const claim = await student.post(`matches/${notice.matchId}/claim`, { answer: 'BIRCH 71', supportingNote: 'One cushion has a hand-stitched repair along the inside seam.' });
  assert.equal(claim.status, 201);
  assert.equal((await staff.post(`desk/reports/${found.body.id}/check-in`)).status, 200);
  assert.equal((await staff.post(`desk/claims/${claim.body.id}/decision`, {
    decision: 'approve', method: 'digital', evidenceChecked: true, reason: 'Compared the inside marking and repaired cushion seam with the claim.',
  })).status, 200);
  const ticket = (await student.get('state')).body.notifications.find((row) => row.id === notice.id).claim;
  assert.match(ticket.code, /^[0-9A-F]{8}$/);
  assert.equal((await staff.post(`desk/claims/${claim.body.id}/pickup`, { code: ticket.code, identityChecked: true })).status, 200);
  const handoffs = await finder.get('finder/handoffs');
  assert.equal(handoffs.status, 200);
  assert.equal(handoffs.body.find((row) => row.id === found.body.id).state, 'returned');
  assert.ok(!JSON.stringify(handoffs.body).includes('BIRCH 71'));

  const output = execFileSync(process.execPath, ['scripts/publish-dataset.ts'], { env: { ...process.env, ...config, PORT: '3001' }, encoding: 'utf8' });
  const catalog = await (await fetch(`${documents}/lfdDatasets/delhi-metro-found-items`, { headers })).json();
  assert.equal(catalog.fields.count.integerValue, '6922');
  const dataset = (await client(server.url).get('dataset')).body;
  assert.equal(dataset.total, 6922);
  assert.equal(dataset.records.length, 20);
  assert.match(output, /Published 6922|already published/);

  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined) });
  try {
    const scenarios = [
      { email: studentEmail, entry: '/desk/claims', home: '/dashboard', title: 'Dashboard', page: '/claims', link: 'My claims', denied: '/desk/inventory' },
      { email: finderEmail, entry: '/sign-in', home: '/finder', title: 'Finder dashboard', page: '/handoffs', link: 'My handoffs', denied: '/claims' },
      { email: deskEmail, entry: '/sign-in', home: '/desk', title: 'Desk dashboard', page: '/desk/claims', denied: '/handoffs' },
    ];
    for (const [index, scenario] of scenarios.entries()) {
      const page = await browser.newPage();
      if (index === 0) await page.route('**/api/live', (route) => route.abort());
      await page.goto(server.url + scenario.entry);
      assert.equal(new URL(page.url()).pathname, '/sign-in');
      if (index === 0) assert.equal(new URL(page.url()).searchParams.get('next'), '/desk/claims');
      assert.equal(await page.getByRole('heading', { name: 'Choose a role' }).count(), 0);
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('button', { name: 'Continue with Google' }).click(),
      ]);
      await popup.waitForURL(/127\.0\.0\.1:9099/);
      await popup.getByText(scenario.email, { exact: true }).click();
      await page.waitForURL(server.url + scenario.home);
      const heading = page.getByRole('heading', { name: scenario.title, exact: true });
      await heading.waitFor();
      if (index === 0) await eventually(async () => (await page.locator('.connection-pill').innerText()) === 'Live');
      const active = await page.evaluate(() => fetch('/api/state').then((response) => response.json()));
      assert.equal(active.user.firebaseUid, profiles[index].uid);
      assert.equal(active.user.role, roles[index]);
      assert.equal(active.demo, false);
      assert.equal(await page.getByRole('button', { name: 'Switch role' }).count(), 0);

      await page.goto(server.url + scenario.page);
      assert.equal(new URL(page.url()).pathname, scenario.page);
      if (scenario.link) await page.getByRole('link', { name: scenario.link, exact: true }).waitFor();
      else await page.getByRole('heading', { name: 'Claims', exact: true }).waitFor();
      const denied = await page.request.get(server.url + scenario.denied, { maxRedirects: 0 });
      assert.equal(denied.status(), 307);
      assert.equal(denied.headers().location, scenario.home);
      await page.goto(server.url + scenario.denied);
      await heading.waitFor();
      await page.reload();
      await heading.waitFor();
      const externalNext = await page.request.get(`${server.url}/sign-in?next=https%3A%2F%2Fexample.test`, { maxRedirects: 0 });
      assert.equal(externalNext.headers().location, scenario.home);

      await page.getByRole('button', { name: 'Account menu' }).click();
      await page.getByText(scenario.email, { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.waitForURL(`${server.url}/sign-in`);
      await page.getByRole('button', { name: 'Continue with Google' }).waitFor();
      await page.goto(server.url + scenario.page);
      assert.equal(new URL(page.url()).pathname, '/sign-in');
      await page.close();
    }
  } finally { await browser.close(); }
  console.log('Firebase emulator passed: three Google role sign-ins, server route guards, session refresh and sign-out, private Firestore subscription, full handoff, and 6,922 catalog records.');
} catch (error) {
  console.error(server.logs());
  throw error;
} finally {
  await server.stop();
}

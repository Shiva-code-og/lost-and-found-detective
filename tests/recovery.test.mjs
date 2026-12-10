import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { client, eventually, isolatedServer } from '../scripts/test-server.mjs';

const truth = JSON.parse(readFileSync(new URL('./fixtures/ground-truth.json', import.meta.url), 'utf8'));
const state = async (actor) => (await actor.get('state')).body;
const findNotice = (dash, title) => dash.notifications.find((notice) => notice.title === title);
const digitalApproval = { decision: 'approve', method: 'digital', evidenceChecked: true,
  reason: 'Compared the hidden marking and the repair on the bottle with the submitted evidence.' };
const inPersonApproval = { decision: 'approve', method: 'in_person', evidenceChecked: true,
  reason: 'Compared the original purchase receipt and device serial number at the desk.' };
const ready = (actor) => eventually(async () => {
  const { engine } = await state(actor);
  return engine.mode !== 'starting' && !engine.waiting && !engine.running && engine;
});

function reportForm(details, photo) {
  const body = new FormData();
  for (const [key, value] of Object.entries(details)) if (key !== 'photo') body.set(key, String(value));
  if (photo) body.set('photo', photo, 'amber-trailmark-bottle.webp');
  return body;
}

function readMatch(database, lost, found) {
  return database.prepare('SELECT * FROM matches WHERE lost_id=? AND found_id=?').get(lost, found);
}

test('production demo recovers a fresh photo report and enforces access, evidence, and pickup rules', async (t) => {
  const server = await isolatedServer();
  const anonymous = client(server.url);
  const student = client(server.url);
  const finder = client(server.url);
  const desk = client(server.url);
  const database = new DatabaseSync(join(server.data, 'campus.sqlite'));
  database.exec('PRAGMA busy_timeout=5000;');
  t.after(async () => { database.close(); await server.stop(); });

  assert.equal((await student.post('session/login', { email: 'student@campus.demo', password: 'CampusDemo24!' })).status, 200);
  assert.equal((await finder.post('session/demo', { role: 'finder' })).status, 200);
  assert.equal((await desk.post('session/demo', { role: 'staff' })).status, 200);
  const engine = await ready(student);
  assert.equal(engine.mode, 'pretrained', server.logs());
  assert.equal(engine.failed, 0);
  assert.equal(statSync(join(server.data, 'models', 'mobilenetv2-embedding-int8.onnx')).size, 2368266);
  assert.equal(database.prepare('SELECT count(*) AS total FROM reports').get().total, 40);

  for (const [lost, found] of truth.pairs) {
    const pair = readMatch(database, lost, found);
    assert.equal(pair?.band, 'strong', `${lost} / ${found} scored ${pair?.score}`);
    const top = database.prepare('SELECT found_id FROM matches WHERE lost_id=? ORDER BY score DESC LIMIT 1').get(lost);
    assert.equal(top.found_id, found, `${lost} had an incorrect top-ranked report`);
  }
  for (const [lost, found] of truth.lookAlikes) assert.equal(readMatch(database, lost, found)?.band, 'borderline', `${lost}/${found} should go to desk review`);
  assert.equal(readMatch(database, ...truth.textOnly).mode, 'text');
  assert.ok(findNotice(await state(student), 'Sage field notebook'));
  assert.equal((await state(student)).notifications.filter((notice) => notice.title === 'Silver Sony headphones').length, 1);
  t.diagnostic('Seed evaluation: 10/10 known pairs ranked first and strong, three look-alikes in review, text-only pair notified.');

  const sample = (await state(student)).sample;
  const photo = await student.get(sample.photo.replace('/api/', ''));
  assert.equal(photo.headers.get('content-type'), 'image/webp');
  assert.equal((await student.post('reports', reportForm({ ...sample, kind: 'lost' }, new Blob(['not an image'], { type: 'image/webp' })))).status, 400);
  assert.equal((await student.post('reports', reportForm({ ...sample, kind: 'lost' }, new Blob([Buffer.alloc(6_300_000)], { type: 'image/webp' })))).status, 413);
  assert.equal((await student.post('desk/reports/f01/check-in')).status, 403);
  assert.equal((await student.post('desk/matches/irrelevant/review', { decision: 'contact' })).status, 403);
  assert.equal((await student.get('reports/f01/photo')).status, 404);
  assert.equal((await student.get('reports/f01/events')).status, 404);
  assert.equal((await anonymous.get('reports/f01/photo')).status, 401);
  assert.equal((await student.post('session/logout', {}, { Origin: 'https://different.example' })).status, 403);

  const catalog = await anonymous.get('dataset');
  assert.equal(catalog.status, 200);
  assert.equal(catalog.body.total, 6922);
  assert.equal(catalog.body.stations.length, 224);
  assert.equal(catalog.body.records.length, 20);
  assert.ok(!(await anonymous.get('dataset?page=2')).body.records.some((item) => catalog.body.records.some(({ id }) => id === item.id)));
  const keyPage = await anonymous.get('dataset?category=Keys');
  assert.ok(keyPage.body.records.every(({ category }) => category === 'Keys'));
  const csv = await anonymous.get('dataset/download?category=Keys');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.equal(csv.body.toString('utf8').trimEnd().split('\n').length, keyPage.body.matched + 1);
  assert.ok(!csv.body.includes('PINE 7'));

  // Create a weak text-only report, then edit it into the fresh photo match.
  const intentionallyVague = { ...sample, title: 'Unclear item from a lecture', description: 'Something I left after the afternoon class.', kind: 'lost', category: 'Other' };
  const created = await student.post('reports', reportForm(intentionallyVague));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const report = created.body;
  await ready(student);
  assert.equal((await state(student)).notifications.some((notice) => notice.title === intentionallyVague.title), false);
  const liveForm = () => reportForm({ ...sample, kind: 'lost', revision: 1 }, new Blob([photo.body], { type: 'image/webp' }));
  assert.equal((await finder.patch(`reports/${report.id}`, liveForm())).status, 404);
  assert.equal((await student.patch(`reports/${report.id}`, liveForm())).status, 200);
  assert.equal((await student.patch(`reports/${report.id}`, liveForm())).status, 409);
  const notice = await eventually(async () => findNotice(await state(student), sample.title));
  const liveMatch = readMatch(database, report.id, 'f01');
  assert.equal(liveMatch.band, 'strong');
  assert.equal(liveMatch.mode, 'pretrained');
  assert.equal((await student.get(`reports/${report.id}/photo`)).status, 200);
  assert.equal((await finder.get(`reports/${report.id}/photo`)).status, 404);
  assert.match(notice.question, /marking|initials/);
  assert.ok(!JSON.stringify(await state(student)).includes('PINE 7'));
  assert.ok(!(await state(finder)).notifications.some((entry) => entry.id === notice.id));
  assert.equal((await finder.post(`notifications/${notice.id}/read`)).status, 404);
  assert.equal((await finder.post(`matches/${notice.matchId}/claim`, { answer: 'PINE 7' })).status, 404);

  const job = database.prepare('SELECT id FROM jobs WHERE kind=? AND json_extract(payload,?)=?').get('notification', '$.matchId', notice.matchId);
  database.prepare(`UPDATE jobs SET state='ready',available_at=? WHERE id=?`).run(Date.now(), job.id);
  await eventually(async () => database.prepare('SELECT state FROM jobs WHERE id=?').get(job.id).state === 'done');
  assert.equal(database.prepare('SELECT count(*) AS total FROM notifications WHERE match_id=?').get(notice.matchId).total, 1);
  assert.equal(database.prepare('SELECT count(*) AS total FROM events WHERE report_id=? AND type=?').get(report.id, 'notification').total, 1);

  const endpoint = `matches/${notice.matchId}/claim`;
  const wrong = await student.post(endpoint, { answer: 'MAPLE 9' });
  assert.equal(wrong.status, 201);
  assert.deepEqual(Object.keys(wrong.body).sort(), ['attempts', 'code', 'expiresAt', 'id', 'state', 'updatedAt']);
  assert.equal(wrong.body.state, 'in_review');
  assert.equal(wrong.body.code, null);
  assert.equal((await student.patch(`reports/${report.id}`, liveForm())).status, 409);
  const claimId = wrong.body.id;
  const decisionPath = `desk/claims/${claimId}/decision`;
  const review = (await desk.get('desk')).body.claims.find((claim) => claim.id === claimId);
  assert.equal(review.expected, 'PINE 7');
  assert.deepEqual(review.evidence.map((attempt) => attempt.result), ['different']);
  assert.equal((await desk.post(decisionPath, digitalApproval)).status, 409);
  assert.equal((await desk.post('desk/reports/f01/check-in')).status, 200);
  assert.equal((await desk.post(decisionPath, digitalApproval)).status, 400);
  assert.equal((await student.post(endpoint, { answer: 'pine-7' })).status, 201);
  const noSupport = await desk.post(decisionPath, digitalApproval);
  assert.equal(noSupport.status, 400);
  assert.match(noSupport.body.error, /supporting evidence/);
  const proof = new FormData();
  const supportingNote = 'The handle has a distinctive repair under the rim.';
  proof.set('answer', 'PINE 7');
  proof.set('supportingNote', supportingNote);
  proof.set('proof', new Blob([photo.body], { type: 'image/webp' }), 'private-photo.webp');
  assert.equal((await student.post(endpoint, proof)).status, 201);
  assert.equal((await student.post(endpoint, { answer: 'PINE 7' })).status, 429);
  const privateEvidence = (await desk.get('desk')).body.claims.find((claim) => claim.id === claimId).evidence.at(-1);
  assert.equal(privateEvidence.supportingNote, supportingNote);
  assert.equal(privateEvidence.result, 'match');
  const proofPath = privateEvidence.proofPhoto.replace('/api/', '');
  const authorizedProof = await desk.get(proofPath);
  assert.equal(authorizedProof.status, 200);
  assert.match(authorizedProof.headers.get('cache-control'), /private, no-store/);
  assert.equal((await anonymous.get(proofPath)).status, 401);
  assert.equal((await student.get(proofPath)).status, 403);
  assert.equal((await finder.get(proofPath)).status, 403);
  const claimantView = JSON.stringify(await state(student));
  assert.ok(!claimantView.includes('PINE 7') && !claimantView.includes(supportingNote) && !claimantView.includes(proofPath));
  assert.equal((await desk.post(decisionPath, { ...digitalApproval, evidenceChecked: false })).status, 400);
  assert.equal((await desk.post(decisionPath, { ...digitalApproval, reason: 'Checked' })).status, 400);
  const candidate = (await desk.get('desk')).body.matches.find((entry) => entry.id === notice.matchId);
  assert.deepEqual(candidate.signals.map((signal) => signal.key), ['text', 'category', 'building', 'time', 'image']);
  assert.ok(candidate.signals[4].points > 0);

  const contender = client(server.url);
  const alternateEmail = 'alternate@campus.demo';
  const alternatePassword = 'TestContender92!';
  execFileSync(process.execPath, ['server/account.ts', '--role', 'student', '--email', alternateEmail, '--name', 'Alternate Claimant'], {
    env: { ...process.env, DATA_DIR: server.data, DEMO_MODE: '0', ACCOUNT_PASSWORD: alternatePassword }, stdio: 'pipe',
  });
  assert.equal((await contender.post('session/login', { email: alternateEmail, password: alternatePassword })).status, 200);
  assert.equal((await contender.post('reports', reportForm({ ...sample, kind: 'lost' }))).status, 201);
  const secondNotice = await eventually(async () => findNotice(await state(contender), sample.title));
  const secondClaim = await contender.post(`matches/${secondNotice.matchId}/claim`, { answer: 'PINE 7', supportingNote });
  assert.equal(secondClaim.status, 201);
  const competingApprovals = await Promise.all([0, 1].map(() => desk.post(decisionPath, digitalApproval)));
  assert.deepEqual(competingApprovals.map((result) => result.status).sort(), [200, 409]);
  assert.equal((await desk.post(`desk/claims/${secondClaim.body.id}/decision`, digitalApproval)).status, 409);
  const approved = findNotice(await state(student), sample.title).claim;
  assert.equal(approved.state, 'approved');
  assert.match(approved.code, /^[0-9A-F]{8}$/);
  assert.ok(approved.expiresAt > Date.now());
  const deskView = (await desk.get('desk')).body;
  assert.ok(!JSON.stringify(deskView).includes(approved.code));
  assert.equal(deskView.claims.find(({ id }) => id === claimId).verification.method, 'digital');
  const pickupPath = `desk/claims/${claimId}/pickup`;
  const pickup = { code: approved.code, identityChecked: true };
  assert.equal((await student.post(pickupPath, pickup)).status, 403);
  assert.equal((await desk.post(pickupPath, { code: approved.code })).status, 400);
  const incorrectCode = approved.code === 'FFFFFFFF' ? '00000000' : 'FFFFFFFF';
  for (let attempt = 1; attempt <= 5; attempt++) {
    assert.equal((await desk.post(pickupPath, { ...pickup, code: incorrectCode })).status, attempt === 5 ? 429 : 400);
  }
  assert.equal((await desk.post(pickupPath, pickup)).status, 429);
  database.prepare('UPDATE pickup_attempts SET locked_until=? WHERE claim_id=?').run(Date.now() - 1000, claimId);
  const handoffs = await Promise.all([desk.post(pickupPath, pickup), desk.post(pickupPath, pickup)]);
  assert.deepEqual(handoffs.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await desk.post(pickupPath, pickup)).status, 409);
  assert.equal((await desk.get('desk')).body.claims.find(({ id }) => id === claimId).handoff.identityChecked, true);
  assert.equal(database.prepare('SELECT count(*) AS total FROM handoffs WHERE found_id=?').get('f01').total, 1);
  assert.equal(findNotice(await state(contender), sample.title).claim.state, 'closed');
  const recovered = await state(student);
  assert.equal(recovered.reports.find((entry) => entry.id === report.id).state, 'returned');
  assert.equal(findNotice(recovered, sample.title).claim.code, null);
  const timeline = (await student.get(`reports/${report.id}/events`)).body;
  for (const type of ['submitted', 'edited', 'intake', 'matching', 'notification', 'claim', 'approval', 'pickup']) assert.ok(timeline.some((event) => event.type === type), type);
  t.diagnostic(`Fresh photo report: score ${Math.round(liveMatch.score * 100)}/100, private proof, atomic reservation, identity check, lockout after five wrong codes, one handoff, and reused code rejected with 409.`);

  // Move a second reservation past its expiry to exercise the same scheduled job without sleeping a day.
  const silver = findNotice(recovered, 'Silver Sony headphones');
  const silverClaim = (await student.post(`matches/${silver.matchId}/claim`, { answer: 'Wrong marking' })).body.id;
  assert.equal((await desk.post(`desk/claims/${silverClaim}/decision`, inPersonApproval)).status, 200);
  assert.equal((await desk.get('desk')).body.claims.find(({ id }) => id === silverClaim).verification.method, 'in_person');
  const silverCode = findNotice(await state(student), silver.title).claim.code;
  const expiredAt = Date.now() - 1000;
  database.exec('BEGIN IMMEDIATE');
  database.prepare('UPDATE claims SET expires_at=? WHERE id=?').run(expiredAt, silverClaim);
  database.prepare('UPDATE jobs SET available_at=?,payload=? WHERE kind=? AND json_extract(payload,?)=?')
    .run(expiredAt, JSON.stringify({ claimId: silverClaim, expiresAt: expiredAt }), 'expiry', '$.claimId', silverClaim);
  database.exec('COMMIT');
  await eventually(async () => findNotice(await state(student), silver.title).claim.state === 'expired');
  assert.equal(database.prepare('SELECT state FROM reports WHERE id=?').get('f09').state, 'open');
  assert.equal((await desk.post(`desk/claims/${silverClaim}/pickup`, { code: silverCode, identityChecked: true })).status, 409);
  assert.equal((await desk.post(`desk/claims/${silverClaim}/decision`, inPersonApproval)).status, 200);
  assert.notEqual(findNotice(await state(student), silver.title).claim.code, silverCode);
});

test('missing model uses local photo features and still finds the seeded pairs', async (t) => {
  const server = await isolatedServer({ overrides: { MODEL_WEIGHTS: 'missing-weight-file.onnx' } });
  t.after(() => server.stop());
  const staff = client(server.url);
  assert.equal((await staff.post('session/demo', { role: 'staff' })).status, 200);
  const engine = await ready(staff);
  assert.equal(engine.mode, 'local');
  assert.equal(engine.failed, 0);
  const match = (await staff.get('desk')).body.matches.find((entry) => entry.lost.id === 'l01' && entry.found.id === 'f09');
  assert.equal(match.mode, 'local');
  assert.equal(match.band, 'strong');
  assert.match(match.signals[4].detail, /Local color/);
});

test('live mode disables seed accounts, role switching, and the sample photo', async (t) => {
  const server = await isolatedServer({ demo: false, overrides: { IMAGE_ENCODER: 'local' } });
  t.after(() => server.stop());
  const anonymous = client(server.url);
  for (const path of ['/dashboard', '/finder', '/desk/inventory', '/reports', '/claims', '/notifications', '/handoffs']) {
    const response = await fetch(`${server.url}${path}`, { redirect: 'manual' });
    assert.equal(response.status, 307, path);
    assert.equal(response.headers.get('location'), `/sign-in?next=${encodeURIComponent(path)}`);
    await response.body?.cancel();
  }
  assert.equal((await anonymous.get('desk')).status, 401);
  const live = await state(anonymous);
  assert.equal(live.demo, false);
  assert.equal(live.sample, null);
  assert.equal((await anonymous.get('demo/sample-photo')).status, 404);
  assert.equal((await anonymous.post('session/demo', { role: 'staff' })).status, 404);
  assert.equal((await anonymous.post('session/login', { email: 'desk@campus.demo', password: 'CampusDemo24!' })).status, 401);
  const database = new DatabaseSync(join(server.data, 'campus.sqlite'), { readOnly: true });
  assert.equal(database.prepare('SELECT count(*) AS total FROM reports').get().total, 0);
  database.close();
});

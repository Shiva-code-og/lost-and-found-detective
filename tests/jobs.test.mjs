import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { db, setting, setSetting } from '../server/db.ts';
import { completeJob, enqueue, failJob, requeueNotification, takeJob } from '../server/jobs.ts';

const data = mkdtempSync(join(tmpdir(), 'detective-jobs-'));
process.env.DATA_DIR = data;
after(() => {
  db().close();
  rmSync(data, { recursive: true, force: true });
});

const unexpectedDead = () => assert.fail('The job should still be eligible to run.');

test('a reclaimed attempt and a requeued attempt both reject stale writes', () => {
  enqueue('notification', 'notice', { matchId: 'pair', lostRevision: 1, foundRevision: 1 }, 1000);
  const first = takeJob(unexpectedDead, 1000);
  assert.equal(takeJob(unexpectedDead, first.leaseUntil - 1), undefined);
  const second = takeJob(unexpectedDead, first.leaseUntil);
  assert.equal(second.id, first.id);
  assert.equal(second.attempts, 2);

  completeJob(first, () => assert.fail('A stale attempt must not apply its result.'));
  failJob(first, unexpectedDead, first.leaseUntil);
  assert.equal(takeJob(unexpectedDead, first.leaseUntil), undefined);
  completeJob(second, () => setSetting('notice-result', 'sent'));
  assert.equal(setting('notice-result'), 'sent');

  requeueNotification('notice', false);
  const requeued = takeJob(unexpectedDead, Date.now());
  assert.equal(requeued.id, first.id);
  assert.equal(requeued.attempts, first.attempts);
  completeJob(first, () => assert.fail('An attempt number can be reused only with a new lease.'));
  completeJob(requeued);
  assert.equal(takeJob(unexpectedDead, Date.now()), undefined);
});

test('failed writes roll back, retries back off, and exhausted leases are retired once', () => {
  enqueue('intake', 'report', { reportId: 'draft', revision: 1 }, 1000);
  const first = takeJob(unexpectedDead, 1000);
  assert.throws(() => completeJob(first, () => {
    setSetting('intake-result', 'partial');
    throw new Error('Write failed');
  }), /Write failed/);
  assert.equal(setting('intake-result'), undefined);

  failJob(first, unexpectedDead, 1001);
  assert.equal(takeJob(unexpectedDead, 2600), undefined);
  const second = takeJob(unexpectedDead, 2601);
  assert.equal(second.attempts, 2);
  const final = takeJob(unexpectedDead, second.leaseUntil);
  assert.equal(final.attempts, 3);

  const retired = [];
  assert.equal(takeJob((job) => retired.push(job.id), final.leaseUntil), undefined);
  assert.equal(takeJob(unexpectedDead, final.leaseUntil + 1), undefined);
  assert.deepEqual(retired, [final.id]);
});

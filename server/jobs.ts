import { many, one, run, transaction } from './db.ts';

type ReportRevision = { reportId: string; revision: number };
export type JobPayloads = {
  intake: ReportRevision;
  matching: ReportRevision;
  notification: { matchId: string; lostRevision: number; foundRevision: number };
  expiry: { claimId: string; expiresAt: number };
};

type JobKind = keyof JobPayloads;
export type Job = { id: number; kind: JobKind; payload: string; attempts: number };
export type JobLease = Job & { leaseUntil: number };
const maxAttempts = 3;
const leaseMs = 45_000;

export function enqueue<K extends JobKind>(kind: K, key: string, payload: JobPayloads[K], availableAt = Date.now()) {
  run('INSERT OR IGNORE INTO jobs (key,kind,payload,available_at) VALUES (?,?,?,?)', key, kind, JSON.stringify(payload), availableAt);
}

export function requeueNotification(key: string, retryDead: boolean) {
  run(`UPDATE jobs SET state='ready',attempts=0,available_at=?,error=NULL
    WHERE key=? AND kind='notification' AND (state='done' OR (state='dead' AND ?=1))`, Date.now(), key, Number(retryDead));
}

export function takeJob(onDead: (job: Job) => void, now = Date.now()) {
  return transaction(() => {
    const expired = many<Job>(`UPDATE jobs SET state='dead',lease_until=NULL,error='Lease expired'
      WHERE state='running' AND lease_until<=? AND attempts>=? RETURNING id,kind,payload,attempts`, now, maxAttempts);
    expired.forEach(onDead);
    return one<JobLease>(`UPDATE jobs SET state='running',attempts=attempts+1,lease_until=? WHERE id=(
      SELECT id FROM jobs WHERE ((state='ready' AND available_at<=?) OR (state='running' AND lease_until<=?)) AND attempts<?
      ORDER BY (kind='expiry') DESC,available_at,id LIMIT 1
    ) RETURNING id,kind,payload,attempts,lease_until AS leaseUntil`, now + leaseMs, now, now, maxAttempts);
  });
}

// An attempt can mutate domain state only while it still owns the job. The
// state transition and its result commit or roll back together.
export function completeJob(job: JobLease, work?: () => void) {
  return transaction(() => {
    const completed = run(`UPDATE jobs SET state='done',lease_until=NULL,error=NULL
      WHERE id=? AND state='running' AND attempts=? AND lease_until=?`, job.id, job.attempts, job.leaseUntil);
    if (completed.changes) work?.();
  });
}

export function failJob(job: JobLease, onDead: (job: Job) => void, now = Date.now()) {
  const dead = job.attempts >= maxAttempts;
  transaction(() => {
    const failed = run(`UPDATE jobs SET state=?,lease_until=NULL,available_at=?,error=?
      WHERE id=? AND state='running' AND attempts=? AND lease_until=?`, dead ? 'dead' : 'ready',
    now + 800 * 2 ** job.attempts, 'Processing failed', job.id, job.attempts, job.leaseUntil);
    if (failed.changes && dead) onDead(job);
  });
}

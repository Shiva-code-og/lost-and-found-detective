import { setTimeout as delay } from 'node:timers/promises';
import { currentPair, queueNotification, releaseExpired } from './claims.ts';
import { enqueue, event, many, one, pairEvent, run, setSetting, transaction, type FeatureRow, type JobPayloads, type MatchRow, type ReportRow } from './db.ts';
import { embed, loadEncoder, localFeatures, type Encoder } from './images.ts';
import { photoPath, reportById } from './reports.ts';
import { rankPair, type PhotoFeatures } from './scoring.ts';

type Job = { id: number; kind: keyof JobPayloads; payload: string; attempts: number };
const maxTries = 3;

function failReport(job: Job) {
  if (job.kind === 'intake' || job.kind === 'matching') {
    const { reportId, revision } = JSON.parse(job.payload) as JobPayloads['intake'];
    if (reportById(reportId)?.revision === revision) {
      event(reportId, `failed:${job.kind}:${revision}`, 'processing-error', 'Automatic processing could not finish. Staff can review the report.');
    }
  }
}

function nextJob() {
  return transaction(() => {
    const now = Date.now();
    const expired = many<Job>(`UPDATE jobs SET state='dead',lease_until=NULL,error='Lease expired' WHERE state='running' AND lease_until<=? AND attempts>=? RETURNING *`, now, maxTries);
    expired.forEach(failReport);
    return one<Job>(`UPDATE jobs SET state='running',attempts=attempts+1,lease_until=? WHERE id=(
      SELECT id FROM jobs WHERE ((state='ready' AND available_at<=?) OR (state='running' AND lease_until<=?)) AND attempts<?
      ORDER BY (kind='expiry') DESC,available_at,id LIMIT 1
    ) RETURNING id,kind,payload,attempts`, now + 45_000, now, now, maxTries);
  });
}

function readyReport(reportId: string, revision: number) {
  const row = reportById(reportId);
  return row?.revision === revision && row.state === 'open' ? row : undefined;
}

async function intake({ reportId, revision }: JobPayloads['intake'], encoder: Encoder | null, jobId: number) {
  const report = readyReport(reportId, revision);
  if (!report) return finish(jobId);
  let local: string | null = null;
  let embedding: string | null = null;
  if (report.photo_key) {
    const previous = one<FeatureRow>('SELECT * FROM features WHERE report_id=? AND photo_key=?', reportId, report.photo_key);
    const path = photoPath(report.photo_key);
    local = previous?.local || JSON.stringify(await localFeatures(path));
    embedding = previous?.embedding || null;
    if (encoder && !embedding) {
      try {
        embedding = JSON.stringify(await embed(path, encoder));
      } catch {
        console.warn('[images] An individual photo was indexed with local features.');
      }
    }
  }
  transaction(() => {
    if (readyReport(reportId, revision)) {
      run(`INSERT INTO features VALUES (?,?,?,?,?) ON CONFLICT(report_id) DO UPDATE SET
        revision=excluded.revision,photo_key=excluded.photo_key,local=excluded.local,embedding=excluded.embedding`,
      reportId, revision, report.photo_key, local, embedding);
      const summary = report.photo_key ? `Intake indexed the report and photo${encoder && embedding ? ' with MobileNetV2' : ' with local features'}` : 'Intake indexed a text-only report';
      event(reportId, `intake:${revision}`, 'intake', summary);
      enqueue('matching', `matching:${reportId}:${revision}`, { reportId, revision });
    }
    finish(jobId);
  });
}

function asPhoto(row: Pick<FeatureRow, 'local' | 'embedding'>): PhotoFeatures {
  return { local: row.local ? JSON.parse(row.local) : null, embedding: row.embedding ? JSON.parse(row.embedding) : null };
}

function matching({ reportId, revision }: JobPayloads['matching'], useEncoder: boolean) {
  const report = readyReport(reportId, revision);
  if (!report) return;
  const own = one<FeatureRow>('SELECT * FROM features WHERE report_id=? AND revision=?', reportId, revision);
  if (!own) throw new Error('Intake features are missing.');
  const other = many<ReportRow & Pick<FeatureRow, 'local' | 'embedding'>>(`SELECT r.*,f.local,f.embedding
    FROM reports r JOIN features f ON r.id=f.report_id AND r.revision=f.revision
    WHERE r.state='open' AND r.kind<>? AND r.owner_id<>?`, report.kind, report.owner_id);
  const photo = asPhoto(own);
  let strong = 0;
  let borderline = 0;
  for (const opposite of other) {
    const [lost, found] = report.kind === 'lost' ? [report, opposite] : [opposite, report];
    const [lostPhoto, foundPhoto] = report.kind === 'lost' ? [photo, asPhoto(opposite)] : [asPhoto(opposite), photo];
    const result = rankPair(lost, found, lostPhoto, foundPhoto, useEncoder);
    const id = `${lost.id}~${found.id}`;
    const row = one<MatchRow>(`INSERT INTO matches (id,lost_id,found_id,lost_revision,found_revision,score,band,mode,signals,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(lost_id,found_id) DO UPDATE SET
        score=excluded.score,band=excluded.band,mode=excluded.mode,signals=excluded.signals,
        review=CASE WHEN matches.lost_revision=excluded.lost_revision AND matches.found_revision=excluded.found_revision THEN matches.review ELSE NULL END,
        lost_revision=excluded.lost_revision,found_revision=excluded.found_revision,updated_at=excluded.updated_at RETURNING *`,
    id, lost.id, found.id, lost.revision, found.revision, result.score, result.band, result.mode, JSON.stringify(result.signals), Date.now())!;
    if (row.band === 'strong' && row.review !== 'dismiss') {
      strong++;
      queueNotification(row);
    }
    if (row.band === 'borderline') borderline++;
  }
  const candidates = [strong ? `${strong} strong` : '', borderline ? `${borderline} for review` : ''].filter(Boolean).join(', ');
  event(reportId, `matching:${revision}`, 'matching', `Matching ranked ${other.length} open ${other.length === 1 ? 'report' : 'reports'}${candidates ? ` · ${candidates}` : ''}`);
}

function notify({ matchId, lostRevision, foundRevision }: JobPayloads['notification']) {
  const pair = currentPair(matchId);
  if (!pair || pair.lost.revision !== lostRevision || pair.found.revision !== foundRevision
    || pair.match.review === 'dismiss' || (pair.match.band !== 'strong' && pair.match.review !== 'contact')) return;
  const now = Date.now();
  const result = run('INSERT OR IGNORE INTO notifications (id,user_id,match_id,created_at) VALUES (?,?,?,?)', matchId, pair.lost.owner_id, matchId, now);
  if (result.changes) pairEvent(pair.match, `notification:${matchId}`, 'notification', 'A private match notification was sent', now);
}

function finish(id: number) {
  run(`UPDATE jobs SET state='done',lease_until=NULL,error=NULL WHERE id=?`, id);
}

async function handle(job: Job, encoder: Encoder | null) {
  const payload: unknown = JSON.parse(job.payload);
  if (job.kind === 'intake') return intake(payload as JobPayloads['intake'], encoder, job.id);
  transaction(() => {
    if (job.kind === 'matching') matching(payload as JobPayloads['matching'], Boolean(encoder));
    if (job.kind === 'notification') notify(payload as JobPayloads['notification']);
    if (job.kind === 'expiry') {
      const { claimId, expiresAt } = payload as JobPayloads['expiry'];
      releaseExpired(claimId, expiresAt);
    }
    finish(job.id);
  });
}

async function work() {
  const encoder = await loadEncoder();
  setSetting('engine_mode', encoder ? 'pretrained' : 'local');
  console.log(`[worker] Intake, matching, and notifications online · ${encoder ? 'MobileNetV2 (CPU)' : 'local visual features'}`);
  for (;;) {
    const job = nextJob();
    if (!job) {
      await delay(380);
      continue;
    }
    try {
      await handle(job, encoder);
    } catch (error) {
      const dead = job.attempts >= maxTries;
      console.warn(`[worker] ${job.kind} job ${job.id}, attempt ${job.attempts} failed.`, error instanceof Error ? error.message : '');
      transaction(() => {
        run(`UPDATE jobs SET state=?,lease_until=NULL,available_at=?,error=? WHERE id=?`,
          dead ? 'dead' : 'ready', Date.now() + 800 * 2 ** job.attempts, 'Processing failed', job.id);
        if (dead) failReport(job);
      });
    }
    await delay(6);
  }
}

await work();

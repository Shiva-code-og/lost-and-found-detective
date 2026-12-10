import { setTimeout as delay } from 'node:timers/promises';
import { currentPair, queueNotification, releaseExpired } from './claims.ts';
import { event, many, one, pairEvent, run, setSetting, type FeatureRow, type MatchRow, type ReportRow } from './db.ts';
import { embed, loadEncoder, localFeatures, type Encoder } from './images.ts';
import { completeJob, enqueue, failJob, takeJob, type Job, type JobLease, type JobPayloads } from './jobs.ts';
import { photoPath, reportById } from './reports.ts';
import { rankPair, type PhotoFeatures } from './scoring.ts';

function failReport(job: Job) {
  if (job.kind !== 'intake' && job.kind !== 'matching') return;
  let payload: Partial<JobPayloads['intake']> | null;
  try {
    payload = JSON.parse(job.payload);
  } catch {
    return;
  }
  const { reportId, revision } = payload ?? {};
  if (typeof reportId === 'string' && typeof revision === 'number' && reportById(reportId)?.revision === revision) {
    event(reportId, `failed:${job.kind}:${revision}`, 'processing-error', 'Automatic processing could not finish. Staff can review the report.');
  }
}

function readyReport(reportId: string, revision: number) {
  const row = reportById(reportId);
  return row?.revision === revision && row.state === 'open' ? row : undefined;
}

async function intake({ reportId, revision }: JobPayloads['intake'], encoder: Encoder | null, job: JobLease) {
  const report = readyReport(reportId, revision);
  if (!report) return completeJob(job);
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
  completeJob(job, () => {
    if (readyReport(reportId, revision)) {
      run(`INSERT INTO features VALUES (?,?,?,?,?) ON CONFLICT(report_id) DO UPDATE SET
        revision=excluded.revision,photo_key=excluded.photo_key,local=excluded.local,embedding=excluded.embedding`,
      reportId, revision, report.photo_key, local, embedding);
      const summary = report.photo_key ? `Intake indexed the report and photo${encoder && embedding ? ' with MobileNetV2' : ' with local features'}` : 'Intake indexed a text-only report';
      event(reportId, `intake:${revision}`, 'intake', summary);
      enqueue('matching', `matching:${reportId}:${revision}`, { reportId, revision });
    }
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

async function handle(job: JobLease, encoder: Encoder | null) {
  const payload: unknown = JSON.parse(job.payload);
  switch (job.kind) {
    case 'intake': return intake(payload as JobPayloads['intake'], encoder, job);
    case 'matching': return completeJob(job, () => matching(payload as JobPayloads['matching'], Boolean(encoder)));
    case 'notification': return completeJob(job, () => notify(payload as JobPayloads['notification']));
    case 'expiry': {
      const { claimId, expiresAt } = payload as JobPayloads['expiry'];
      return completeJob(job, () => releaseExpired(claimId, expiresAt));
    }
    default: throw new Error('Unknown job kind.');
  }
}

async function work() {
  const encoder = await loadEncoder();
  setSetting('engine_mode', encoder ? 'pretrained' : 'local');
  console.log(`[worker] Intake, matching, and notifications online · ${encoder ? 'MobileNetV2 (CPU)' : 'local visual features'}`);
  for (;;) {
    const job = takeJob(failReport);
    if (!job) {
      await delay(380);
      continue;
    }
    try {
      await handle(job, encoder);
    } catch (error) {
      console.warn(`[worker] ${job.kind} job ${job.id}, attempt ${job.attempts} failed.`, error instanceof Error ? error.message : '');
      failJob(job, failReport);
    }
    await delay(6);
  }
}

await work();

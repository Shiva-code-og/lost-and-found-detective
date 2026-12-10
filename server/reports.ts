import { randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildings, categories, photoLimit, questions, type Category, type Kind, type Question } from '../shared/catalog.ts';
import type { CaseEvent, Report, User } from '../shared/types.ts';
import { event, many, one, run, transaction, type ReportRow } from './db.ts';
import { RequestError, requireValue, stringField } from './errors.ts';
import { enqueue } from './jobs.ts';
import { uploadsDir } from './settings.ts';

export function photoPath(key: string) {
  if (!/^[\da-f-]{36}\.webp$/.test(key)) throw new Error('Invalid internal photo key.');
  return resolve(uploadsDir(), key);
}

export async function readBody(request: Request, limit: number) {
  requireValue(Number(request.headers.get('content-length') || 0) <= limit, 413, 'The request is too large.');
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new RequestError(413, 'The request is too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function formBody(request: Request) {
  const type = request.headers.get('content-type') || '';
  requireValue(type.startsWith('multipart/form-data;'), 415, 'Use the form to send this information.');
  const body = await readBody(request, photoLimit + 64 * 1024);
  try {
    return await new Response(new Uint8Array(body), { headers: { 'Content-Type': type } }).formData();
  } catch {
    throw new RequestError(400, 'The form could not be read.');
  }
}

export async function writePhoto(file: File) {
  const mime: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  requireValue(file.size <= photoLimit, 413, 'Photos must be 5 MB or smaller.');
  let output: Buffer;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 24_000_000, failOn: 'warning' });
    const info = await image.metadata();
    requireValue(info.format && mime[info.format] && (!file.type || file.type === mime[info.format]), 400, 'Use a JPEG, PNG, or WebP photo.');
    requireValue(info.width >= 48 && info.height >= 48 && (info.pages || 1) === 1, 400, 'Use a still photo at least 48 × 48 pixels.');
    output = await image.rotate().flatten({ background: '#f1eee9' }).resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'The photo could not be read. Try another JPEG, PNG, or WebP.');
  }
  const key = `${randomUUID()}.webp`;
  await writeFile(photoPath(key), output, { flag: 'wx', mode: 0o600 });
  return key;
}

export function retirePhoto(key: string) {
  return unlink(photoPath(key)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') console.warn('[uploads] A retired photo could not be removed.');
  });
}

export function reportById(id: string) {
  return one<ReportRow>('SELECT * FROM reports WHERE id=?', id);
}

function editable(report: ReportRow | undefined, user: User): asserts report is ReportRow {
  requireValue(report?.owner_id === user.id, 404, 'Report was not found.');
  requireValue(report.state === 'open' && !one(`SELECT id FROM claims WHERE (lost_id=? OR found_id=?) AND state IN ('in_review','expired')`, report.id, report.id),
    409, 'Staff are handling a claim for this report. Editing is paused.');
}

export async function saveReport(request: Request, user: User, id?: string) {
  if (id) editable(reportById(id), user);
  const form = await formBody(request);
  const kind = form.get('kind');
  requireValue(kind === 'lost' || kind === 'found', 400, 'Choose lost or found.');
  const title = stringField(form.get('title'), 'Item name', 3, 80);
  const description = stringField(form.get('description'), 'Description', 5, 1000);
  const category = form.get('category');
  requireValue(typeof category === 'string' && categories.includes(category as Category), 400, 'Choose a category.');
  const building = form.get('building');
  requireValue(typeof building === 'string' && Object.hasOwn(buildings, building), 400, 'Choose a campus building.');
  const occurredAt = Number(form.get('occurredAt'));
  const now = Date.now();
  requireValue(Number.isSafeInteger(occurredAt) && occurredAt >= Date.UTC(2000, 0, 1) && occurredAt <= now + 5 * 60_000,
    400, 'Enter a valid date and time in the past.');
  const rawDetail = form.get('privateDetail');
  const detail = kind === 'found' && rawDetail ? stringField(rawDetail, 'Private identifying detail', 2, 300) || null : null;
  const question = form.get('privateQuestion') || 'detail';
  requireValue(!detail || (typeof question === 'string' && Object.hasOwn(questions, question)), 400, 'Choose an ownership question.');
  const file = form.get('photo');
  requireValue(!file || file instanceof File, 400, 'Attach a photo file.');
  const newPhoto = file instanceof File && file.size > 0 ? await writePhoto(file) : null;
  const target = id || randomUUID();
  let retired: string | null = null;
  try {
    transaction(() => {
      const previous = id ? reportById(id) : undefined;
      if (id) {
        editable(previous, user);
        requireValue(previous.kind === kind, 400, 'A report keeps its original lost or found type.');
        requireValue(previous.revision === Number(form.get('revision')), 409, 'This report changed. Reopen it to edit the latest version.');
      }
      const photo = newPhoto || (form.get('removePhoto') !== '1' ? previous?.photo_key : null) || null;
      if (previous?.photo_key && previous.photo_key !== photo) retired = previous.photo_key;
      const revision = (previous?.revision || 0) + 1;
      if (previous) {
        run(`UPDATE reports SET title=?,category=?,description=?,building=?,occurred_at=?,updated_at=?,revision=?,photo_key=?,private_question=?,private_detail=? WHERE id=?`,
          title, category, description, building, occurredAt, now, revision, photo, detail ? question as Question : null, detail, target);
      } else {
        run(`INSERT INTO reports (id,owner_id,kind,title,category,description,building,occurred_at,created_at,updated_at,photo_key,private_question,private_detail)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, target, user.id, kind as Kind, title, category, description, building, occurredAt, now, now,
          photo, detail ? question as Question : null, detail);
      }
      event(target, `report:${revision}`, previous ? 'edited' : 'submitted', previous ? 'Report updated' : `${kind === 'lost' ? 'Lost' : 'Found'} report submitted`, now);
      enqueue('intake', `intake:${target}:${revision}`, { reportId: target, revision });
    });
  } catch (error) {
    if (newPhoto) await retirePhoto(newPhoto);
    throw error;
  }
  if (retired) await retirePhoto(retired);
  return serializeReport(reportById(target)!, true);
}

export function serializeReport(row: ReportRow, privateFields = false): Report {
  const pending = one(`SELECT id FROM jobs WHERE key IN (?,?) AND state IN ('ready','running')`,
    `intake:${row.id}:${row.revision}`, `matching:${row.id}:${row.revision}`);
  const candidates = one<{ total: number }>(`SELECT count(*) AS total FROM notifications n JOIN matches m ON m.id=n.match_id
    JOIN reports l ON l.id=m.lost_id JOIN reports f ON f.id=m.found_id
    WHERE l.id=? AND l.state='open' AND f.state='open' AND m.review IS NOT 'dismiss'
      AND (m.band='strong' OR m.review='contact') AND m.lost_revision=l.revision AND m.found_revision=f.revision`, row.id);
  return {
    id: row.id, kind: row.kind, title: row.title, category: row.category, description: row.description, building: row.building,
    occurredAt: row.occurred_at, updatedAt: row.updated_at, state: row.state, checkedInAt: row.checked_in_at,
    photo: row.photo_key ? `/api/reports/${row.id}/photo?v=${row.revision}` : null, revision: row.revision,
    pending: Boolean(pending), matchCount: candidates?.total || 0,
    ...(privateFields ? { privateQuestion: row.private_question, privateDetail: row.private_detail } : {}),
  };
}

export async function getPhoto(user: User, id: string) {
  const row = reportById(id);
  requireValue(row?.photo_key && (user.role === 'staff' || row.owner_id === user.id), 404, 'Photo was not found.');
  try {
    return await readFile(photoPath(row.photo_key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new RequestError(404, 'Photo was not found.');
    throw error;
  }
}

export function checkIn(user: User, id: string) {
  return transaction(() => {
    const row = reportById(id);
    requireValue(row?.kind === 'found', 404, 'Found report was not found.');
    if (row.checked_in_at) return serializeReport(row);
    requireValue(row.state === 'open', 409, 'This item is unavailable for check-in.');
    const now = Date.now();
    run('UPDATE reports SET checked_in_at=?,checked_in_by=? WHERE id=?', now, user.id, id);
    event(id, 'check-in', 'check-in', 'Item checked in at the desk', now);
    return serializeReport(reportById(id)!);
  });
}

export function recentEvents(user?: User, reportId?: string) {
  return many<CaseEvent>(`SELECT e.id,e.report_id AS reportId,r.title AS reportTitle,e.type,e.summary,e.at
    FROM events e JOIN reports r ON r.id=e.report_id WHERE (? IS NULL OR r.owner_id=?) AND (? IS NULL OR r.id=?)
    ORDER BY e.id DESC LIMIT ?`, user?.id || null, user?.id || null, reportId || null, reportId || null, reportId ? 30 : 16);
}

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { questions } from '../shared/catalog.ts';
import type { ClaimEvidence, ClaimSummary, User } from '../shared/types.ts';
import { enqueue, many, one, pairEvent, run, transaction, type ClaimRow, type MatchRow, type ReportRow } from './db.ts';
import { RequestError, requireValue, stringField } from './errors.ts';
import { photoPath, reportById, retirePhoto, writePhoto } from './reports.ts';
import { normalizeAnswer } from './scoring.ts';
import { appSecret, pickupTtl } from './settings.ts';

export const maxAttempts = 3;
const maxPickupAttempts = 5;
const pickupLockMs = 15 * 60_000;

export function currentPair(id: string, open = true) {
  const match = one<MatchRow>('SELECT * FROM matches WHERE id=?', id);
  if (!match) return null;
  const lost = reportById(match.lost_id);
  const found = reportById(match.found_id);
  if (!lost || !found || lost.revision !== match.lost_revision || found.revision !== match.found_revision) return null;
  if (open && (lost.state !== 'open' || found.state !== 'open')) return null;
  return { match, lost, found };
}

function claimById(id: string) {
  return one<ClaimRow>('SELECT * FROM claims WHERE id=?', id);
}

export function questionFor(found: Pick<ReportRow, 'private_question'>) {
  return found.private_question ? questions[found.private_question] : questions.detail;
}

function pickupCode(claim: ClaimRow) {
  return createHmac('sha256', appSecret()).update(`${claim.id}:${claim.nonce}`).digest('hex').slice(0, 8).toUpperCase();
}

export function claimEvidence(id: string) {
  return many<Omit<ClaimEvidence, 'proofPhoto'> & { photoKey: string | null }>(`SELECT e.id,e.answer,e.result,e.at,
    x.note AS supportingNote,x.photo_key AS photoKey FROM evidence e LEFT JOIN claim_support x ON x.evidence_id=e.id
    WHERE e.claim_id=? ORDER BY e.id`, id).map(({ photoKey, ...entry }): ClaimEvidence => ({
    ...entry, proofPhoto: photoKey ? `/api/desk/claims/${id}/proof/${entry.id}` : null,
  }));
}

export async function getClaimProof(id: string, evidenceId: string) {
  const row = one<{ photo_key: string }>(`SELECT s.photo_key FROM claim_support s JOIN evidence e ON e.id=s.evidence_id
    WHERE e.claim_id=? AND e.id=? AND s.photo_key IS NOT NULL`, id, evidenceId);
  requireValue(row, 404, 'Proof photo was not found.');
  try {
    return await readFile(photoPath(row.photo_key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new RequestError(404, 'Proof photo was not found.');
    throw error;
  }
}

export function claimSummary(claim: ClaimRow): ClaimSummary {
  const attempts = one<{ total: number }>('SELECT count(*) AS total FROM evidence WHERE claim_id=?', claim.id)?.total || 0;
  return {
    id: claim.id, state: claim.state, attempts, updatedAt: claim.updated_at, expiresAt: claim.expires_at,
    code: claim.state === 'approved' && claim.nonce && claim.expires_at && claim.expires_at > Date.now() ? pickupCode(claim) : null,
  };
}

function claimTarget(user: User, matchId: string) {
  const pair = currentPair(matchId);
  const notice = one('SELECT id FROM notifications WHERE user_id=? AND match_id=?', user.id, matchId);
  requireValue(pair && notice && pair.lost.owner_id === user.id && pair.match.review !== 'dismiss'
    && (pair.match.band === 'strong' || pair.match.review === 'contact'), 404, 'This match is no longer available.');
  const existing = one<ClaimRow>('SELECT * FROM claims WHERE claimant_id=? AND found_id=?', user.id, pair.found.id);
  requireValue(!existing || (existing.match_id === pair.match.id && existing.state === 'in_review'), 409, 'Staff already have a decision or claim on file for this item.');
  const tries = existing ? claimEvidence(existing.id).length : 0;
  requireValue(tries < maxAttempts, 429, 'You’ve used all three attempts. Desk staff will review the evidence on file.');
  return { pair, existing, tries };
}

export async function submitClaim(user: User, matchId: string, input: { answer: unknown; supportingNote?: unknown; proof?: unknown }) {
  const answer = stringField(input.answer, 'Ownership answer', 2, 500);
  const supportingNote = input.supportingNote ? stringField(input.supportingNote, 'Supporting evidence', 8, 600) : null;
  requireValue(!input.proof || input.proof instanceof File, 400, 'Choose a photo file for your proof.');
  const file = input.proof instanceof File && input.proof.size ? input.proof : null;
  if (file) claimTarget(user, matchId);
  const key = file ? await writePhoto(file) : null;
  try {
    return transaction(() => saveClaimEvidence(user, matchId, answer, supportingNote, key));
  } catch (error) {
    if (key) await retirePhoto(key);
    throw error;
  }
}

function saveClaimEvidence(user: User, matchId: string, answer: string, supportingNote: string | null, key: string | null) {
    const { pair, existing, tries } = claimTarget(user, matchId);
    const { match, lost, found } = pair;
    const id = existing?.id || randomUUID();
    const now = Date.now();
    const expected = existing ? existing.expected : found.private_detail;
    if (!existing) {
      run(`INSERT INTO claims (id,match_id,lost_id,found_id,claimant_id,question,expected,updated_at) VALUES (?,?,?,?,?,?,?,?)`,
        id, match.id, lost.id, found.id, user.id, questionFor(found), expected, now);
    } else {
      run('UPDATE claims SET updated_at=? WHERE id=?', now, id);
    }
    const normalized = normalizeAnswer(answer);
    const result = expected ? normalized && normalized === normalizeAnswer(expected) ? 'match' : 'different' : 'manual';
    const saved = run('INSERT INTO evidence (claim_id,answer,result,at) VALUES (?,?,?,?)', id, answer, result, now);
    if (supportingNote || key) run('INSERT INTO claim_support (evidence_id,note,photo_key) VALUES (?,?,?)', saved.lastInsertRowid, supportingNote, key);
    run('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE user_id=? AND match_id=?', now, user.id, matchId);
    pairEvent(match, `claim:${id}:${tries + 1}`, 'claim', tries ? 'Additional ownership evidence submitted' : 'Ownership evidence submitted for staff review', now);
    return claimSummary(claimById(id)!);
}

export function reviewMatch(id: string, decision: unknown) {
  requireValue(decision === 'contact' || decision === 'dismiss', 400, 'Choose contact claimant or dismiss.');
  return transaction(() => {
    const pair = currentPair(id);
    requireValue(pair && pair.match.band !== 'weak', 404, 'Candidate is no longer available.');
    requireValue(!one('SELECT id FROM claims WHERE match_id=?', id), 409, 'Review this candidate from the claims tab.');
    run('UPDATE matches SET review=?,updated_at=? WHERE id=?', decision, Date.now(), id);
    if (decision === 'contact') queueNotification(pair.match, true);
    return { review: decision };
  });
}

export function queueNotification(match: MatchRow, staff = false) {
  const { id, lost_revision: lostRevision, found_revision: foundRevision } = match;
  if (one('SELECT id FROM notifications WHERE match_id=?', id)) return;
  const key = `notification:${id}:${lostRevision}:${foundRevision}${staff ? ':desk' : ''}`;
  enqueue('notification', key, { matchId: id, lostRevision, foundRevision });
  run(`UPDATE jobs SET state='ready',attempts=0,available_at=?,error=NULL WHERE key=? AND state='done'`, Date.now(), key);
  if (staff) run(`UPDATE jobs SET state='ready',attempts=0,available_at=?,error=NULL WHERE key=? AND state='dead'`, Date.now(), key);
}

export function decideClaim(user: User, id: string, decision: unknown, input: { reason?: unknown; method?: unknown; evidenceChecked?: unknown }) {
  requireValue(decision === 'approve' || decision === 'reject', 400, 'Choose approve or reject.');
  const reason = input.reason ? stringField(input.reason, 'Desk note', decision === 'approve' ? 12 : 3, 500) : null;
  return transaction(() => {
    const claim = claimById(id);
    requireValue(claim, 404, 'Claim was not found.');
    requireValue(claim.claimant_id !== user.id, 403, 'Another desk staff member must review your own claim.');
    requireValue(claim.state === 'in_review' || claim.state === 'expired', 409, 'This claim already has a decision.');
    const now = Date.now();
    if (decision === 'reject') {
      run(`UPDATE claims SET state='rejected',reason=?,decided_by=?,updated_at=? WHERE id=?`, reason, user.id, now, id);
      pairEvent(claim, `rejection:${id}`, 'rejection', 'Desk staff declined the claim', now);
      return { state: 'rejected' };
    }
    const pair = currentPair(claim.match_id);
    requireValue(pair, 409, 'The item or lost report is already reserved, returned, or no longer current.');
    requireValue(pair.found.checked_in_at, 409, 'Check in the found item before approving this claim.');
    const method = input.method;
    requireValue((method === 'digital' || method === 'in_person') && input.evidenceChecked === true && reason,
      400, 'Choose a verification method, record the details checked, and confirm that you compared the proof.');
    if (method === 'digital') {
      const evidence = claimEvidence(id);
      requireValue(evidence.some((attempt) => attempt.result === 'match') && evidence.some((attempt) => attempt.supportingNote || attempt.proofPhoto),
        400, 'Digital approval needs both a matching answer and supporting evidence. Verify independent proof at the desk when either is missing.');
    }
    run(`INSERT INTO claim_verifications (claim_id,reviewer_id,method,verified_at) VALUES (?,?,?,?)
      ON CONFLICT(claim_id) DO UPDATE SET reviewer_id=excluded.reviewer_id,method=excluded.method,verified_at=excluded.verified_at`, id, user.id, method, now);
    const expiresAt = now + pickupTtl();
    run(`UPDATE claims SET state='approved',reason=?,decided_by=?,nonce=?,expires_at=?,updated_at=? WHERE id=?`, reason, user.id, randomUUID(), expiresAt, now, id);
    run(`UPDATE reports SET state='reserved',updated_at=? WHERE id IN (?,?)`, now, claim.lost_id, claim.found_id);
    pairEvent(claim, `approval:${id}:${expiresAt}`, 'approval', 'Ownership verified and the item reserved for pickup', now);
    enqueue('expiry', `expiry:${id}:${expiresAt}`, { claimId: id, expiresAt }, expiresAt);
    return { state: 'approved', expiresAt };
  });
}

export function releaseExpired(id: string, expiresAt: number) {
  const claim = claimById(id);
  if (!claim || claim.state !== 'approved' || claim.expires_at !== expiresAt || expiresAt > Date.now()) return false;
  const now = Date.now();
  run(`UPDATE claims SET state='expired',nonce=NULL,updated_at=? WHERE id=?`, now, id);
  run(`UPDATE reports SET state='open',updated_at=? WHERE id IN (?,?) AND state='reserved'`, now, claim.lost_id, claim.found_id);
  pairEvent(claim, `expired:${id}:${expiresAt}`, 'expired', 'Pickup code expired and the reservation was released', now);
  for (const reportId of [claim.lost_id, claim.found_id]) {
    const report = reportById(reportId)!;
    enqueue('matching', `rematch:${reportId}:${expiresAt}`, { reportId, revision: report.revision });
  }
  return true;
}

export function confirmPickup(user: User, id: string, rawCode: unknown, identityChecked: unknown) {
  const code = stringField(rawCode, 'Pickup code', 8, 8).toUpperCase();
  requireValue(/^[0-9A-F]{8}$/.test(code), 400, 'Enter the eight-character pickup code.');
  const result = transaction(() => {
    const claim = claimById(id);
    requireValue(claim, 404, 'Claim was not found.');
    requireValue(claim.claimant_id !== user.id, 403, 'Another desk staff member must confirm your own pickup.');
    requireValue(claim.state === 'approved' && claim.nonce && claim.expires_at, 409, 'This claim has no active pickup code.');
    if (releaseExpired(id, claim.expires_at)) return null;
    requireValue(identityChecked === true, 400, 'Confirm the claimant’s identity at the desk before checking the pickup code.');
    const now = Date.now();
    const attempts = one<{ failures: number; locked_until: number | null }>('SELECT failures,locked_until FROM pickup_attempts WHERE claim_id=? AND nonce=?', id, claim.nonce);
    if (attempts?.locked_until && attempts.locked_until > now) return { error: 'locked' } as const;
    if (!timingSafeEqual(Buffer.from(code), Buffer.from(pickupCode(claim)))) {
      const failures = (attempts?.locked_until ? 0 : attempts?.failures || 0) + 1;
      const lockedUntil = failures >= maxPickupAttempts ? now + pickupLockMs : null;
      run(`INSERT INTO pickup_attempts (claim_id,nonce,failures,locked_until) VALUES (?,?,?,?)
        ON CONFLICT(claim_id) DO UPDATE SET nonce=excluded.nonce,failures=excluded.failures,locked_until=excluded.locked_until`, id, claim.nonce, failures, lockedUntil);
      return { error: lockedUntil ? 'locked' : 'incorrect' } as const;
    }
    run('INSERT INTO handoffs (claim_id,found_id,staff_id,at) VALUES (?,?,?,?)', id, claim.found_id, user.id, now);
    run('INSERT INTO handoff_identity_checks (claim_id) VALUES (?)', id);
    run(`UPDATE claims SET state='picked_up',nonce=NULL,updated_at=? WHERE id=?`, now, id);
    run(`UPDATE claims SET state='closed',updated_at=? WHERE id<>? AND (lost_id=? OR found_id=?) AND state IN ('in_review','expired')`,
      now, id, claim.lost_id, claim.found_id);
    run(`UPDATE reports SET state='returned',updated_at=? WHERE id IN (?,?)`, now, claim.lost_id, claim.found_id);
    pairEvent(claim, `pickup:${id}`, 'pickup', 'Desk staff verified identity and recorded the pickup', now);
    return { state: 'picked_up', at: now };
  });
  requireValue(result, 409, 'The pickup code has expired. Review the claim to issue another.');
  if ('error' in result) throw result.error === 'locked'
    ? new RequestError(429, 'Pickup code checks are paused after five incorrect attempts. Try again after the 15-minute pause.')
    : new RequestError(400, 'Pickup code is incorrect.');
  return result;
}

import type { ClaimRow, MatchRow, ReportRow } from './db.ts';
import { many, one, run, setting } from './db.ts';
import type { Dashboard, Desk, Engine, Notification, SampleReport, Signal, User } from '../shared/types.ts';
import { claimEvidence, claimSummary, currentPair, questionFor } from './claims.ts';
import { recentEvents, reportById, serializeReport } from './reports.ts';
import { demoMode } from './settings.ts';
import { requireValue } from './errors.ts';
import { appConfig } from './firebase-config.ts';

type NoticeRow = { id: string; match_id: string; found_id: string; lost_id: string; created_at: number; read_at: number | null };

function notifications(user: User): Notification[] {
  const rows = many<NoticeRow>(`SELECT n.*, m.found_id, m.lost_id FROM notifications n
    JOIN matches m ON n.match_id=m.id JOIN reports l ON l.id=m.lost_id JOIN reports f ON f.id=m.found_id
    LEFT JOIN claims c ON c.match_id=m.id AND c.claimant_id=n.user_id
    WHERE n.user_id=? AND l.owner_id=n.user_id AND
      (c.id IS NOT NULL OR (m.lost_revision=l.revision AND m.found_revision=f.revision AND l.state='open' AND f.state='open'
        AND m.review IS NOT 'dismiss' AND (m.band='strong' OR m.review='contact')))
    ORDER BY n.created_at DESC, n.rowid DESC LIMIT 80`, user.id);
  return rows.map((row) => {
    const claim = one<ClaimRow>('SELECT * FROM claims WHERE match_id=? AND claimant_id=?', row.match_id, user.id);
    const found = reportById(row.found_id)!;
    const lost = reportById(row.lost_id)!;
    return {
      id: row.id, matchId: row.match_id, title: lost.title, building: found.building,
      question: claim?.question || questionFor(found), createdAt: row.created_at, read: Boolean(row.read_at),
      claim: claim ? claimSummary(claim) : null,
    };
  });
}

export function markRead(user: User, id: string) {
  const result = run('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND user_id=?', Date.now(), id, user.id);
  requireValue(result.changes, 404, 'Notification was not found.');
  return { read: true };
}

export function finderHandoffs(user: User) {
  requireValue(user.role === 'finder', 403, 'Finder permission is required.');
  return many<ReportRow>(`SELECT * FROM reports WHERE owner_id=? AND kind='found' ORDER BY updated_at DESC,id`, user.id)
    .map((row) => serializeReport(row));
}

export function dashboard(user: User | null): Dashboard {
  const demo = demoMode();
  const mode = (setting('engine_mode') || 'starting') as Engine['mode'];
  const jobs = one<Omit<Engine, 'mode'>>(`SELECT
    (SELECT count(*) FROM jobs WHERE state='ready' AND available_at<=?) AS waiting,
    (SELECT count(*) FROM jobs WHERE state='running') AS running,
    (SELECT count(*) FROM jobs WHERE state='dead') AS failed`, Date.now())!;
  const notices = user ? notifications(user) : [];
  const reports = user ? many<ReportRow>('SELECT * FROM reports WHERE owner_id=? ORDER BY updated_at DESC,id', user.id).map((row) => serializeReport(row, true)) : [];
  const returned = user ? one<{ total: number }>('SELECT count(*) AS total FROM handoffs')?.total || 0 : 0;
  const sample = demo ? setting('demo_sample') : undefined;
  return {
    demo, config: appConfig(), user, reports, notifications: notices, events: user ? recentEvents(user) : [],
    stats: { open: reports.filter((report) => report.state === 'open').length, unread: notices.filter((notice) => !notice.read).length, returned },
    engine: { mode, ...jobs }, sample: sample ? JSON.parse(sample) as SampleReport : null,
  };
}

function deskHandoff(id: string) {
  const row = one<{ at: number; by: string; checked: number }>('SELECT h.at,u.name AS by,(i.claim_id IS NOT NULL) AS checked FROM handoffs h JOIN users u ON u.id=h.staff_id LEFT JOIN handoff_identity_checks i ON i.claim_id=h.claim_id WHERE h.claim_id=?', id);
  return row ? { at: row.at, by: row.by, identityChecked: Boolean(row.checked) } : null;
}

export function desk(): Desk {
  const inventory = many<ReportRow>(`SELECT * FROM reports WHERE kind='found' ORDER BY (state='returned'), updated_at DESC,id LIMIT 200`).map((row) => serializeReport(row, true));
  const matches = many<MatchRow>(`SELECT m.* FROM matches m JOIN reports l ON m.lost_id=l.id JOIN reports f ON m.found_id=f.id
    WHERE m.band<>'weak' AND m.lost_revision=l.revision AND m.found_revision=f.revision AND l.state='open' AND f.state='open'
    ORDER BY (m.review IS 'dismiss'), m.score DESC, m.updated_at DESC LIMIT 180`).flatMap((match) => {
    const pair = currentPair(match.id);
    if (!pair) return [];
    return [{
      id: match.id, lost: serializeReport(pair.lost), found: serializeReport(pair.found), score: match.score, band: match.band,
      mode: match.mode, review: match.review, signals: JSON.parse(match.signals) as Signal[],
    }];
  });
  const claims = many<ClaimRow & { name: string }>(`SELECT c.*,u.name FROM claims c JOIN users u ON c.claimant_id=u.id ORDER BY c.updated_at DESC LIMIT 150`).map((claim) => ({
    id: claim.id, lost: serializeReport(reportById(claim.lost_id)!), found: serializeReport(reportById(claim.found_id)!),
    claimant: claim.name, state: claim.state, question: claim.question, expected: claim.expected, evidence: claimEvidence(claim.id),
    reason: claim.reason, updatedAt: claim.updated_at, expiresAt: claim.expires_at,
    verification: one<{ method: 'digital' | 'in_person'; by: string; at: number }>('SELECT v.method,u.name AS by,v.verified_at AS at FROM claim_verifications v JOIN users u ON u.id=v.reviewer_id WHERE v.claim_id=?', claim.id) || null,
    handoff: deskHandoff(claim.id),
  }));
  return { inventory, matches, claims, events: recentEvents() };
}

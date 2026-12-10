import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { resolve } from 'node:path';
import type { Building, Category, ImageMode, Kind, Question, Role } from '../shared/catalog.ts';
import type { ClaimState, EventType, MatchBand, ReportState } from '../shared/types.ts';
import { dataDir } from './settings.ts';

const schema = `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('student','finder','staff')), password TEXT, is_demo INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE IF NOT EXISTS firebase_identities (
    user_id TEXT PRIMARY KEY REFERENCES users(id), uid TEXT UNIQUE NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS live_revisions (
    user_id TEXT PRIMARY KEY REFERENCES users(id), version INTEGER NOT NULL, published INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS login_attempts (email TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK(kind IN ('lost','found')),
    title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, building TEXT NOT NULL,
    occurred_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    photo_key TEXT, private_question TEXT, private_detail TEXT,
    state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','reserved','returned')),
    checked_in_at INTEGER, checked_in_by TEXT REFERENCES users(id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS report_owner ON reports(owner_id,updated_at);
  CREATE INDEX IF NOT EXISTS open_reports ON reports(kind,state);
  CREATE TABLE IF NOT EXISTS features (
    report_id TEXT PRIMARY KEY REFERENCES reports(id), revision INTEGER NOT NULL, photo_key TEXT, local TEXT, embedding TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY, lost_id TEXT NOT NULL REFERENCES reports(id), found_id TEXT NOT NULL REFERENCES reports(id),
    lost_revision INTEGER NOT NULL, found_revision INTEGER NOT NULL, score REAL NOT NULL, band TEXT NOT NULL,
    mode TEXT NOT NULL, signals TEXT NOT NULL, review TEXT CHECK(review IN ('contact','dismiss')),
    updated_at INTEGER NOT NULL, UNIQUE(lost_id,found_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS match_found ON matches(found_id,score);
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), match_id TEXT NOT NULL REFERENCES matches(id),
    created_at INTEGER NOT NULL, read_at INTEGER, UNIQUE(user_id,match_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS claims (
    id TEXT PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id), lost_id TEXT NOT NULL REFERENCES reports(id),
    found_id TEXT NOT NULL REFERENCES reports(id), claimant_id TEXT NOT NULL REFERENCES users(id),
    question TEXT NOT NULL, expected TEXT,
    state TEXT NOT NULL DEFAULT 'in_review' CHECK(state IN ('in_review','approved','picked_up','rejected','expired','closed')),
    reason TEXT, decided_by TEXT REFERENCES users(id), nonce TEXT, expires_at INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE(claimant_id,found_id)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS found_reservation ON claims(found_id) WHERE state = 'approved';
  CREATE UNIQUE INDEX IF NOT EXISTS lost_reservation ON claims(lost_id) WHERE state = 'approved';
  CREATE INDEX IF NOT EXISTS claim_lost ON claims(lost_id,state);
  CREATE INDEX IF NOT EXISTS claim_found ON claims(found_id,state);
  CREATE TABLE IF NOT EXISTS evidence (
    id INTEGER PRIMARY KEY, claim_id TEXT NOT NULL REFERENCES claims(id), answer TEXT NOT NULL,
    result TEXT NOT NULL CHECK(result IN ('match','different','manual')), at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS claim_evidence ON evidence(claim_id,id);
  CREATE TABLE IF NOT EXISTS claim_support (
    evidence_id INTEGER PRIMARY KEY REFERENCES evidence(id), note TEXT, photo_key TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS claim_verifications (
    claim_id TEXT PRIMARY KEY REFERENCES claims(id), reviewer_id TEXT NOT NULL REFERENCES users(id),
    method TEXT NOT NULL CHECK(method IN ('digital','in_person')), verified_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS pickup_attempts (
    claim_id TEXT PRIMARY KEY REFERENCES claims(id), nonce TEXT NOT NULL, failures INTEGER NOT NULL, locked_until INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS handoffs (
    claim_id TEXT PRIMARY KEY REFERENCES claims(id), found_id TEXT UNIQUE NOT NULL REFERENCES reports(id),
    staff_id TEXT NOT NULL REFERENCES users(id), at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS handoff_identity_checks (
    claim_id TEXT PRIMARY KEY REFERENCES handoffs(claim_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','running','done','dead')),
    attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, lease_until INTEGER, error TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS job_schedule ON jobs(state,available_at,id);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id), key TEXT NOT NULL,
    type TEXT NOT NULL, summary TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(report_id,key)
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS live_case_event AFTER INSERT ON events BEGIN
    INSERT INTO live_revisions (user_id,version) SELECT id,1 FROM users
      WHERE id=(SELECT owner_id FROM reports WHERE id=NEW.report_id) OR role='staff'
      ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  END;
  CREATE TRIGGER IF NOT EXISTS live_read_notice AFTER UPDATE OF read_at ON notifications WHEN OLD.read_at IS NOT NEW.read_at BEGIN
    INSERT INTO live_revisions (user_id,version) VALUES (NEW.user_id,1)
      ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  END;
  CREATE TRIGGER IF NOT EXISTS live_desk_review AFTER UPDATE OF review ON matches WHEN OLD.review IS NOT NEW.review BEGIN
    INSERT INTO live_revisions (user_id,version) SELECT id,1 FROM users
      WHERE role='staff' OR id=(SELECT owner_id FROM reports WHERE id=NEW.lost_id)
      ON CONFLICT(user_id) DO UPDATE SET version=version+1;
  END;
`;

export interface UserRow { id: string; email: string; name: string; role: Role; password: string | null; is_demo: number; firebase_uid?: string | null }
export interface ReportRow {
  id: string; owner_id: string; kind: Kind; title: string; category: Category; description: string; building: Building;
  occurred_at: number; created_at: number; updated_at: number; revision: number; photo_key: string | null;
  private_question: Question | null; private_detail: string | null; state: ReportState; checked_in_at: number | null;
}
export interface FeatureRow { report_id: string; revision: number; photo_key: string | null; local: string | null; embedding: string | null }
export interface MatchRow {
  id: string; lost_id: string; found_id: string; lost_revision: number; found_revision: number;
  score: number; band: MatchBand; mode: ImageMode; signals: string; review: 'contact' | 'dismiss' | null;
}
export interface ClaimRow {
  id: string; match_id: string; lost_id: string; found_id: string; claimant_id: string; state: ClaimState;
  question: string; expected: string | null; reason: string | null; nonce: string | null; expires_at: number | null; updated_at: number;
}

let connection: DatabaseSync | undefined;

export function db() {
  if (connection) return connection;
  const database = new DatabaseSync(resolve(dataDir(), 'campus.sqlite'));
  database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  database.exec(schema);
  connection = database;
  return database;
}

export function one<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
  return db().prepare(sql).get(...args) as T | undefined;
}

export function many<T>(sql: string, ...args: SQLInputValue[]): T[] {
  return db().prepare(sql).all(...args) as T[];
}

export function run(sql: string, ...args: SQLInputValue[]) {
  return db().prepare(sql).run(...args);
}

export function transaction<T>(work: () => T): T {
  const database = db();
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function setting(key: string) {
  return one<{ value: string }>('SELECT value FROM settings WHERE key=?', key)?.value;
}

export function setSetting(key: string, value: string) {
  run('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
}

export function event(reportId: string, key: string, type: EventType, summary: string, at = Date.now()) {
  run('INSERT OR IGNORE INTO events (report_id,key,type,summary,at) VALUES (?,?,?,?,?)', reportId, key, type, summary, at);
}

export function pairEvent(pair: { lost_id: string; found_id: string }, key: string, type: EventType, summary: string, at = Date.now()) {
  event(pair.lost_id, key, type, summary, at);
  event(pair.found_id, key, type, summary, at);
}

export type JobPayloads = {
  intake: { reportId: string; revision: number };
  matching: { reportId: string; revision: number };
  notification: { matchId: string; lostRevision: number; foundRevision: number };
  expiry: { claimId: string; expiresAt: number };
};

export function enqueue<K extends keyof JobPayloads>(kind: K, key: string, payload: JobPayloads[K], availableAt = Date.now()) {
  run('INSERT OR IGNORE INTO jobs (key,kind,payload,available_at) VALUES (?,?,?,?)', key, kind, JSON.stringify(payload), availableAt);
}

import type { Building, Category, ImageMode, Kind, Question, Role } from './catalog.ts';

export type User = { id: string; name: string; email: string; role: Role; firebaseUid?: string };
export type FirebaseWeb = { apiKey: string; appId: string; projectId: string; authDomain: string; emulator?: { auth: string; firestore: string } };
export type AppConfig = { firebase: FirebaseWeb | null; passwordLogin: boolean; pollUpdates: boolean };
export type DatasetRow = { id: string; kind: 'lost' | 'found'; title: string; category: string; location: string; occurredAt: string; description?: string };
export type PublicDataset = {
  id: string; title: string; publisher: string; source: string; license: string; licenseUrl: string;
  retrievedOn: string; description: string; timeZone: string; upstreamRows: number; records: DatasetRow[];
};
export type DatasetPage = PublicDataset & { total: number; matched: number; page: number; pages: number; categories: string[]; stations: string[] };
export type ReportState = 'open' | 'reserved' | 'returned';
export type Report = {
  id: string;
  kind: Kind;
  title: string;
  category: Category;
  description: string;
  building: Building;
  occurredAt: number;
  updatedAt: number;
  state: ReportState;
  checkedInAt: number | null;
  photo: string | null;
  revision: number;
  pending: boolean;
  matchCount: number;
  privateQuestion?: Question | null;
  privateDetail?: string | null;
};

export type EventType = 'submitted' | 'edited' | 'intake' | 'matching' | 'notification' | 'check-in' | 'claim' | 'approval' | 'rejection' | 'pickup' | 'expired' | 'processing-error';
export type CaseEvent = { id: number; reportId: string; reportTitle: string; type: EventType; summary: string; at: number };
export type MatchBand = 'weak' | 'borderline' | 'strong';
export type Signal = { key: 'text' | 'category' | 'building' | 'time' | 'image'; label: string; value: number | null; points: number; detail: string };
export type ClaimState = 'in_review' | 'approved' | 'picked_up' | 'rejected' | 'expired' | 'closed';
export type VerificationMethod = 'digital' | 'in_person';
export type ClaimEvidence = { id: number; answer: string; result: 'match' | 'different' | 'manual'; at: number; supportingNote: string | null; proofPhoto: string | null };
export type ClaimSummary = { id: string; state: ClaimState; attempts: number; code: string | null; expiresAt: number | null; updatedAt: number };
export type Notification = {
  id: string;
  matchId: string;
  title: string;
  building: Building;
  question: string;
  createdAt: number;
  read: boolean;
  claim: ClaimSummary | null;
};
export type SampleReport = { title: string; description: string; category: Category; building: Building; occurredAt: number; photo: string };
export type Engine = { mode: 'starting' | 'pretrained' | 'local'; waiting: number; running: number; failed: number };
export type Dashboard = {
  demo: boolean;
  config: AppConfig;
  user: User | null;
  reports: Report[];
  notifications: Notification[];
  events: CaseEvent[];
  stats: { open: number; unread: number; returned: number };
  engine: Engine;
  sample: SampleReport | null;
};
export type DeskMatch = {
  id: string;
  lost: Report;
  found: Report;
  score: number;
  band: MatchBand;
  review: 'contact' | 'dismiss' | null;
  mode: ImageMode;
  signals: Signal[];
};
export type DeskClaim = {
  id: string;
  lost: Report;
  found: Report;
  claimant: string;
  state: ClaimState;
  question: string;
  expected: string | null;
  evidence: ClaimEvidence[];
  reason: string | null;
  updatedAt: number;
  expiresAt: number | null;
  verification: { method: VerificationMethod; by: string; at: number } | null;
  handoff: { at: number; by: string; identityChecked: boolean } | null;
};
export type Desk = { inventory: Report[]; matches: DeskMatch[]; claims: DeskClaim[]; events: CaseEvent[] };

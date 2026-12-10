'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ArrowUpRight, Bell, BookOpen, Check, ClipboardList, Clock3, ImageOff, LoaderCircle, LockKeyhole, MapPin, Package, PackageCheck, Radio, ScanSearch, Search, Sparkles, X } from 'lucide-react';
import { buildings } from '../shared/catalog.ts';
import type { CaseEvent, ClaimState, Engine, Report } from '../shared/types.ts';

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${path}`, { cache: 'no-store', ...options });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload as T;
}

export const post = (data: object = {}): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

export function dateTime(value: number) {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(value);
}

export function shortDate(value: number) {
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(value);
}

export function elapsed(value: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - value) / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : shortDate(value);
}

export function Brand() {
  return <div className="brand"><img src="/case-icon.svg" alt="" width="40" height="40" /><span className="brand-words"><strong>Lost &amp; Found</strong><span>Detective</span></span></div>;
}

export function Avatar({ name }: { name: string }) {
  return <span className="avatar" aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>;
}

export function EngineStatus({ engine }: { engine: Engine }) {
  const startup = engine.mode === 'starting';
  const processing = engine.running + engine.waiting;
  return <div className="engine-status">
    <span className="engine-icon"><Radio size={18} /></span>
    <div><strong>{startup ? 'Matching starting' : 'Matching online'}</strong><span>{startup ? 'Loading image engine' : engine.mode === 'pretrained' ? 'MobileNetV2 · CPU' : 'Local image features'}</span>
      {Boolean(processing || engine.failed) && <small>{processing ? `${processing} processing` : ''}{processing && engine.failed ? ' · ' : ''}{engine.failed ? `${engine.failed} need attention` : ''}</small>}
    </div><i className={startup ? 'status-dot warming' : 'status-dot'} />
  </div>;
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'dialog dialog-wide' : 'dialog'} aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-inner">
      <div className="dialog-heading"><h2 id={id}>{title}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={20} /></button></div>
      {children}
    </div>
  </dialog>;
}

export function ErrorNote({ message }: { message: string }) {
  return message ? <p className="error-note" role="alert">{message}</p> : null;
}

export function Busy({ label = 'Loading…' }: { label?: string }) {
  return <div className="busy" role="status"><LoaderCircle size={19} className="spin" />{label}</div>;
}

export function Empty({ title, text, children, icon: Icon = Package }: { title: string; text: string; children?: ReactNode; icon?: typeof Package }) {
  return <div className="empty"><span className="empty-icon"><Icon size={24} /></span><strong>{title}</strong><p>{text}</p>{children}</div>;
}

const eventIcons = {
  submitted: ClipboardList, edited: ClipboardList, intake: ScanSearch, matching: Sparkles, notification: Bell,
  'check-in': Package, claim: LockKeyhole, approval: Check, rejection: X, pickup: PackageCheck, expired: Clock3, 'processing-error': Radio,
};

export function Timeline({ events, compact = false }: { events: CaseEvent[]; compact?: boolean }) {
  if (!events.length) return <Empty title="No activity yet" text="Updates will appear as reports are processed." icon={Clock3} />;
  return <ol className={`timeline ${compact ? 'compact' : ''}`}>
    {events.map((event) => {
      const Icon = eventIcons[event.type] || Clock3;
      return <li key={event.id}><span className={`event-icon event-${event.type}`}><Icon size={15} /></span>
        <div className="event-body"><strong>{event.summary}</strong>{compact && <span>{event.reportTitle}</span>}<time dateTime={new Date(event.at).toISOString()}>{elapsed(event.at)}</time></div>
      </li>;
    })}
  </ol>;
}

export function ReportImage({ report, className = '' }: { report: Report; className?: string }) {
  const Icon = report.category === 'Books & stationery' ? BookOpen : ImageOff;
  return <div className={`report-image ${className} ${report.photo ? '' : 'no-image'}`}>
    {report.photo ? <img src={report.photo} alt={report.title} /> : <div><Icon size={28} /><span>No photo</span></div>}
  </div>;
}

export function ReportStatus({ report }: { report: Report }) {
  if (report.state === 'returned') return <span className="pill pill-green"><Check size={12} />{report.kind === 'lost' ? 'Recovered' : 'Returned'}</span>;
  if (report.state === 'reserved') return <span className="pill pill-brand"><LockKeyhole size={12} />Reserved</span>;
  if (report.pending) return <span className="pill pill-brand"><Clock3 size={12} />Processing</span>;
  if (report.matchCount) return <span className="pill pill-brand"><Sparkles size={12} />{report.matchCount === 1 ? 'Match found' : `${report.matchCount} matches`}</span>;
  if (report.checkedInAt) return <span className="pill pill-green"><Check size={12} />At the desk</span>;
  return <span className="pill pill-neutral">Open</span>;
}

export function ReportCard({ report, onClick }: { report: Report; onClick: () => void }) {
  return <button type="button" className="report-card" onClick={onClick}>
    <div className="report-card-picture"><ReportImage report={report} /><span className={`kind-badge kind-${report.kind}`}><i />{report.kind === 'lost' ? 'Lost' : 'Found'}</span></div>
    <div className="report-card-body"><div className="report-card-title"><strong>{report.title}</strong><ArrowUpRight size={17} /></div>
      <span className="report-location"><MapPin size={14} />{buildings[report.building].name}<span className="meta-dot" />{shortDate(report.occurredAt)}</span>
      <div className="report-card-footer"><ReportStatus report={report} /><span>{report.category}</span></div>
    </div>
  </button>;
}

export const claimLabels: Record<ClaimState, string> = {
  in_review: 'In staff review', approved: 'Ready for pickup', picked_up: 'Returned', rejected: 'Declined', expired: 'Code expired', closed: 'Closed',
};

export function ClaimStatus({ state }: { state: ClaimState }) {
  const style = state === 'approved' || state === 'picked_up' ? 'green' : state === 'in_review' ? 'brand' : state === 'expired' ? 'gold' : 'neutral';
  return <span className={`pill pill-${style}`}>{claimLabels[state]}</span>;
}

export function SearchBox({ value, onChange, label = 'Search reports' }: { value: string; onChange: (text: string) => void; label?: string }) {
  return <label className="search-box"><Search size={17} /><input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} type="search" /></label>;
}

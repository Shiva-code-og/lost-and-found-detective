'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDownToLine, ArrowRight, Bell, CalendarDays, Check, ClipboardList, Copy, KeyRound, LockKeyhole, MapPin, Package, PackageCheck, Pencil, Plus, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { buildings, categories, questions, type Kind } from '../shared/catalog.ts';
import type { CaseEvent, ClaimState, Dashboard, Notification, Report, SampleReport } from '../shared/types.ts';
import { PhotoPicker } from './photo-picker.tsx';
import { api, ClaimStatus, dateTime, Dialog, elapsed, Empty, ErrorNote, errorText, ReportCard, ReportImage, ReportStatus, SearchBox, Timeline } from './ui.tsx';

type OpenReport = (kind: Kind) => void;

export function Overview({ state, openReport, selectReport, openReports, openNotifications, openClaims }: {
  state: Dashboard; openReport: OpenReport; selectReport: (id: string) => void; openReports: () => void; openNotifications: () => void; openClaims: () => void;
}) {
  const activeClaims = state.notifications.filter(({ claim }) => claim?.state === 'in_review' || claim?.state === 'approved').length;
  return <>
    <div className="page-heading"><div><h1>Dashboard</h1><p>Welcome back, {state.user!.name.split(' ')[0]}. Track your reports, matches, and pickups here.</p></div></div>
    <section className="role-hero" aria-labelledby="hero-title">
      <div><h2 id="hero-title">Lost or found something?</h2>
        <p>Tell us what it looks like and where it was last seen. We’ll let you know when there’s a likely match.</p>
        <div className="hero-actions"><button className="button button-accent" onClick={() => openReport('lost')}><Search size={17} />Report a lost item<ArrowRight size={16} className="button-arrow" /></button>
          <button className="button button-ghost" onClick={() => openReport('found')}><Plus size={18} />Report a found item</button></div>
      </div>
      <span className="role-emblem role-emblem-student" aria-hidden="true"><Search size={47} /><Sparkles size={19} /></span>
    </section>
    <div className="statistics" aria-label="Report statistics">
      <button className="stat" onClick={openReports}><span className="stat-icon stat-brand"><ClipboardList size={22} /></span><span><span className="stat-label">Open reports</span><strong>{state.stats.open}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
      <button className="stat" onClick={openNotifications}><span className="stat-icon stat-yellow"><Sparkles size={22} /></span><span><span className="stat-label">Unread matches</span><strong>{state.stats.unread}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
      <button className="stat" onClick={openClaims}><span className="stat-icon stat-green"><KeyRound size={22} /></span><span><span className="stat-label">Active claims</span><strong>{activeClaims}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
    </div>
    <div className="overview-grid">
      <section aria-labelledby="reports-title"><div className="section-heading"><h2 id="reports-title">Recent reports</h2><button className="text-button" onClick={openReports}>View all <ArrowRight size={15} /></button></div>
        {state.reports.length ? <div className="report-grid recent-grid">{state.reports.slice(0, 2).map((report) => <ReportCard key={report.id} report={report} onClick={() => selectReport(report.id)} />)}</div>
          : <div className="panel"><Empty title="No reports yet" text="Your lost and found reports will appear here." icon={ClipboardList}><button className="button button-primary button-small" onClick={() => openReport('lost')}><Plus size={16} />New report</button></Empty></div>}
      </section>
      <section aria-labelledby="activity-title"><div className="section-heading"><h2 id="activity-title">Case activity</h2></div>
        <div className="panel activity-panel"><Timeline events={state.events.slice(0, 4)} compact /></div>
      </section>
    </div>
  </>;
}

export function MyReports({ reports, preferredKind = 'lost', openReport, selectReport }: { reports: Report[]; preferredKind?: Kind; openReport: OpenReport; selectReport: (id: string) => void }) {
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const [search, setSearch] = useState('');
  const shown = reports.filter((report) => (filter === 'all' || report.kind === filter)
    && `${report.title} ${report.description} ${buildings[report.building].name}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <div className="page-heading"><div><h1>My reports</h1><p>Track your lost and found items from report to return.</p></div>
      <button className="button button-primary" onClick={() => openReport(preferredKind)}><Plus size={18} />New report</button></div>
    <div className="filter-bar"><div className="segmented" aria-label="Filter reports">{(['all', 'lost', 'found'] as const).map((type) =>
      <button key={type} aria-pressed={type === filter} onClick={() => setFilter(type)}>{type === 'all' ? 'All reports' : type === 'lost' ? 'Lost' : 'Found'}</button>)}</div><SearchBox value={search} onChange={setSearch} /></div>
    {shown.length ? <div className="report-grid all-reports">{shown.map((report) => <ReportCard report={report} key={report.id} onClick={() => selectReport(report.id)} />)}</div>
      : <div className="panel"><Empty title={reports.length ? 'No matching reports' : 'No reports yet'} text={reports.length ? 'Try a different search or filter.' : 'Create a report to begin looking for matches.'} icon={ClipboardList} /></div>}
  </>;
}

function localInput(time: number) {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ReportForm({ kind: initialKind, edit, sample, onClose, onSave }: {
  kind: Kind; edit?: Report; sample: SampleReport | null; onClose: () => void; onSave: (report: Report) => void;
}) {
  const [kind, setKind] = useState(initialKind);
  const [values, setValues] = useState({ title: edit?.title || '', description: edit?.description || '', category: edit?.category || '',
    building: edit?.building || '', date: localInput(edit?.occurredAt ?? Date.now()) });
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  const [working, setWorking] = useState<'sample' | 'saving' | null>(null);
  const [error, setError] = useState('');
  const update = (key: keyof typeof values, value: string) => setValues((previous) => ({ ...previous, [key]: value }));

  async function loadSample() {
    if (!sample) return;
    setWorking('sample'); setError('');
    try {
      const response = await fetch(sample.photo);
      if (!response.ok) throw new Error('The sample photo could not be loaded.');
      const photo = await response.blob();
      setValues({ title: sample.title, description: sample.description, category: sample.category, building: sample.building, date: localInput(sample.occurredAt) });
      setFile(new File([photo], 'amber-trailmark-bottle.webp', { type: 'image/webp' }));
      setRemove(false);
    } catch (failure) { setError(errorText(failure)); }
    finally { setWorking(null); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const body = new FormData(event.currentTarget);
    body.set('kind', kind);
    body.set('occurredAt', String(new Date(values.date).getTime()));
    if (file) body.set('photo', file);
    if (remove) body.set('removePhoto', '1');
    if (edit) body.set('revision', String(edit.revision));
    setWorking('saving'); setError('');
    try { onSave(await api<Report>(edit ? `reports/${edit.id}` : 'reports', { method: edit ? 'PATCH' : 'POST', body })); }
    catch (failure) { setError(errorText(failure)); }
    finally { setWorking(null); }
  }

  return <Dialog title={edit ? 'Edit report' : kind === 'lost' ? 'Report a lost item' : 'Report a found item'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      {!edit && <div className="segmented report-kind" aria-label="Report type"><button type="button" aria-pressed={kind === 'lost'} onClick={() => setKind('lost')}>Lost item</button><button type="button" aria-pressed={kind === 'found'} onClick={() => setKind('found')}>Found item</button></div>}
      {!edit && kind === 'lost' && sample && <div className="sample-box"><Sparkles size={20} /><div><strong>Try the demo sample</strong><span>Fill in a fictional report and attach its photo.</span></div>
        <button type="button" className="button button-soft button-small" disabled={Boolean(working)} onClick={() => void loadSample()}>{working === 'sample' ? 'Loading…' : 'Use sample report'}</button></div>}
      <label className="field">Item name<input autoFocus name="title" required minLength={3} maxLength={80} value={values.title} onChange={(event) => update('title', event.target.value)} placeholder="e.g. Silver Sony headphones" /></label>
      <div className="form-grid">
        <label className="field">Category<select name="category" required value={values.category} onChange={(event) => update('category', event.target.value)}><option value="">Select a category</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
        <label className="field">Campus building<select name="building" required value={values.building} onChange={(event) => update('building', event.target.value)}><option value="">Select a building</option>{Object.entries(buildings).map(([id, place]) => <option value={id} key={id}>{place.name}</option>)}</select></label>
      </div>
      <label className="field">{kind === 'lost' ? 'When did you last have it?' : 'When was it found?'}<input type="datetime-local" required value={values.date} onChange={(event) => update('date', event.target.value)} /></label>
      <label className="field">Description<textarea name="description" required rows={3} minLength={5} maxLength={1000} value={values.description} onChange={(event) => update('description', event.target.value)} placeholder="Include the color, brand, and any visible features." /></label>
      <div className="field"><span>Photo <small>Optional</small></span>
        <PhotoPicker file={file} existing={!remove ? edit?.photo : null} disabled={Boolean(working)} onChange={(value) => { setFile(value); setRemove(!value); }} />
        <p className="field-help">Frame the item and leave ID cards, contact details, and private identifying marks out of the photo.</p>
        {sample && !edit && kind === 'lost' && <a className="quiet-link" href={`${sample.photo}?download=1`}><ArrowDownToLine size={14} />Download the sample photo</a>}
      </div>
      {kind === 'found' && <div className="privacy-box"><div><LockKeyhole size={18} /><strong>Private ownership check</strong></div>
        <p>Choose a detail someone would know only if the item were theirs. Only you and desk staff can see the answer.</p>
        <label className="field">Question<select name="privateQuestion" defaultValue={edit?.privateQuestion || 'marking'}>{Object.entries(questions).map(([key, question]) => <option key={key} value={key}>{question}</option>)}</select></label>
        <label className="field">Private identifying detail <small>Optional</small><input name="privateDetail" defaultValue={edit?.privateDetail || ''} maxLength={300} placeholder="e.g. Initials written inside the case" /></label>
      </div>}
      <ErrorNote message={error} />
      <div className="dialog-actions"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={Boolean(working)}>{working === 'saving' ? 'Saving…' : edit ? 'Save changes' : 'Submit report'}<ArrowRight size={17} /></button></div>
    </form>
  </Dialog>;
}

export function ReportDetails({ report, liveVersion, onClose, onEdit, openNotifications }: { report: Report; liveVersion: number; onClose: () => void; onEdit: () => void; openNotifications: () => void }) {
  const [events, setEvents] = useState<CaseEvent[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void api<CaseEvent[]>(`reports/${report.id}/events`).then((value) => { if (active) { setEvents(value); setError(''); } }, (failure) => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [report.id, liveVersion]);
  return <Dialog title={report.title} onClose={onClose}>
    <div className="detail-report"><ReportImage report={report} /><div className="detail-info"><ReportStatus report={report} />
      <span><MapPin size={15} />{buildings[report.building].name}</span><span><CalendarDays size={15} />{dateTime(report.occurredAt)}</span><span><Package size={15} />{report.category}</span>
      <p>{report.description}</p>
    </div></div>
    {report.privateDetail && <div className="privacy-box"><div><LockKeyhole size={17} /><strong>Private identifying detail</strong></div><p>{report.privateDetail}</p></div>}
    <div className="dialog-section"><h3>Case timeline</h3><ErrorNote message={error} /><Timeline events={events.slice(0, 9)} /></div>
    <div className="dialog-actions">{report.state === 'open' && <button className="button button-outline" onClick={onEdit}><Pencil size={16} />Edit report</button>}
      {report.matchCount > 0 && <button className="button button-primary" onClick={openNotifications}>View matches<ArrowRight size={16} /></button>}</div>
  </Dialog>;
}

export function Inbox({ notices, select, claimsOnly = false }: { notices: Notification[]; select: (id: string) => void; claimsOnly?: boolean }) {
  return <>
    <div className="page-heading"><div><h1>{claimsOnly ? 'My claims' : 'Notifications'}</h1><p>{claimsOnly ? 'Follow ownership review, pickup codes, and completed returns.' : 'Private matches and updates about your claims.'}</p></div></div>
    {notices.length ? <div className="panel notice-list">{notices.map((notice) => <article className={`notice ${notice.read ? '' : 'unread'}`} key={notice.id}>
      <span className="notice-icon">{notice.claim?.state === 'approved' ? <KeyRound size={22} /> : <Sparkles size={22} />}</span>
      <div className="notice-text"><div><span>{notice.claim ? 'Claim update' : 'Possible match'}</span><time>{elapsed(notice.createdAt)}</time>{!notice.read && <i />}</div><h2>{notice.title}</h2>
        <p><MapPin size={14} /> Found near {buildings[notice.building].name}</p></div>
      <div className="notice-actions">{notice.claim && <ClaimStatus state={notice.claim.state} />}
        <button className="button button-soft button-small" onClick={() => select(notice.id)}>{notice.claim?.state === 'approved' ? 'View pickup code' : notice.claim ? 'View claim' : 'Verify ownership'}<ArrowRight size={15} /></button></div>
    </article>)}</div> : <div className="panel"><Empty title={claimsOnly ? 'No claims yet' : 'You’re all caught up'} text={claimsOnly ? 'When you verify ownership from a match alert, your claim will appear here.' : 'We’ll notify you here when a report has a strong match or the desk contacts you.'} icon={claimsOnly ? KeyRound : Bell} /></div>}
  </>;
}

export function VerifyClaim({ notice, onClose, refresh }: { notice: Notification; onClose: () => void; refresh: () => Promise<void> }) {
  const [answer, setAnswer] = useState('');
  const [supportingNote, setSupportingNote] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const claim = notice.claim;
  const left = 3 - (claim?.attempts || 0);
  const canAnswer = !claim || (claim.state === 'in_review' && left > 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    const body = new FormData();
    body.set('answer', answer);
    if (supportingNote.trim()) body.set('supportingNote', supportingNote.trim());
    if (proof) body.set('proof', proof);
    try { await api(`matches/${notice.matchId}/claim`, { method: 'POST', body }); setAnswer(''); setSupportingNote(''); setProof(null); await refresh(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  let status: React.ReactNode;
  if (claim?.state === 'approved') {
    status = claim.code ? <div className="pickup-ticket"><KeyRound size={25} /><span>One-time pickup code</span><strong>{claim.code}</strong>
      <button className="button button-outline button-small" onClick={() => void navigator.clipboard.writeText(claim.code!).then(() => setCopied(true), () => setError('Copy the code from the display.'))}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy code'}</button>
      <p>Bring this code and your campus ID or signed-in account to the desk.{claim.expiresAt ? ` Expires ${dateTime(claim.expiresAt)}.` : ''}</p></div>
      : <div className="hint-box">The pickup code has expired. Ask desk staff about issuing another code.</div>;
  } else if (claim?.state === 'picked_up') {
    status = <div className="success-box"><PackageCheck size={22} /><div><strong>Item returned</strong><p>Desk staff confirmed the pickup on {dateTime(claim.updatedAt)}.</p></div></div>;
  } else if (claim?.state === 'in_review') {
    status = <div className="success-box"><ShieldCheck size={22} /><div><strong>Evidence sent</strong><p>Desk staff will review your evidence and update this claim.</p></div></div>;
  } else if (claim) {
    const message = claim.state === 'expired' ? 'The reservation was released. Ask desk staff about issuing a new code.'
      : claim.state === 'closed' ? 'The item is no longer available for this claim.' : 'Desk staff declined this claim.';
    status = <div className="hint-box">{message}</div>;
  }

  return <Dialog title={!claim ? 'Verify ownership' : claim.state === 'approved' ? 'Pickup code' : 'Claim status'} onClose={onClose}>
    <div className="claim-header"><div><h3>{notice.title}</h3><p><MapPin size={15} /> Found near {buildings[notice.building].name}</p></div>{claim && <ClaimStatus state={claim.state} />}</div>
    <ClaimProgress state={claim?.state} />
    {status}
    {canAnswer && <form className="form-stack" onSubmit={submit}>
      <div className="ownership-question"><LockKeyhole size={18} /><div><span>Ownership question</span><strong>{notice.question}</strong></div></div>
      <label className="field">Your answer<textarea required minLength={2} maxLength={500} rows={3} value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Describe what you remember." /></label>
      <div className="claim-support">
        <label className="field">Supporting evidence<textarea minLength={8} maxLength={600} rows={2} value={supportingNote} onChange={(event) => setSupportingNote(event.target.value)} placeholder="Another detail staff can compare, such as a repair or accessory" /></label>
        <div className="field"><span>Proof photo <small>Optional</small></span><PhotoPicker file={proof} disabled={busy} onChange={setProof} alt="Attached ownership proof" /></div>
        <p className="field-help">A photo from before the loss or a cropped receipt can help. Cover addresses, payment information, and ID numbers. You can also show proof at the desk.</p>
      </div>
      <p className="field-help">{left} {left === 1 ? 'attempt' : 'attempts'} remaining. Desk staff review your answer and supporting evidence privately.</p>
      <div className="dialog-actions"><button type="button" className="button button-outline" onClick={onClose}>Close</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Sending…' : claim ? 'Add evidence' : 'Submit evidence'}<ArrowRight size={16} /></button></div>
    </form>}
    {!canAnswer && claim?.state === 'in_review' && <p className="field-help">You’ve used all three attempts.</p>}
    <ErrorNote message={error} />
  </Dialog>;
}

function ClaimProgress({ state }: { state?: ClaimState }) {
  const labels = ['Submit evidence', 'Desk review', 'Pickup approved', 'Item returned'];
  const step = state === 'picked_up' ? 3 : state === 'approved' ? 2 : state ? 1 : 0;
  return <ol className="claim-progress" aria-label="Claim progress">{labels.map((label, index) => <li key={label} className={index <= step ? 'reached' : undefined} aria-current={index === step ? 'step' : undefined}>
    <span aria-hidden="true">{index < step ? <Check size={13} /> : index + 1}</span>{label}</li>)}</ol>;
}

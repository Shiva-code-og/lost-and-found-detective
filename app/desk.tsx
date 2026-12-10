'use client';

import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Check, ClipboardCheck, Inbox, KeyRound, LockKeyhole, MapPin, PackageCheck, ScanSearch, ShieldCheck, Sparkles, X } from 'lucide-react';
import { buildings } from '../shared/catalog.ts';
import type { DeskView } from '../shared/navigation.ts';
import type { Desk, DeskClaim, DeskMatch, Report, VerificationMethod } from '../shared/types.ts';
import { api, Busy, ClaimStatus, dateTime, Dialog, Empty, ErrorNote, errorText, post, ReportImage, ReportStatus, SearchBox, Timeline } from './ui.tsx';

type Notify = (message: string) => void;
const tabLabels: Record<DeskView, string> = { overview: 'Overview', inventory: 'Inventory', matches: 'Match review', claims: 'Claims' };
const pageDescriptions: Record<DeskView, string> = {
  overview: 'Check in found items, review matches, and record pickups.',
  inventory: 'Receive found items and track what is held at the desk.',
  matches: 'Review candidate matches and inspect their score breakdowns.',
  claims: 'Review ownership evidence, reserve items, and confirm pickup codes.',
};
const filters: Record<Exclude<DeskView, 'overview'>, [string, string][]> = {
  inventory: [['all', 'All items'], ['pending', 'Awaiting check-in'], ['held', 'At the desk'], ['returned', 'Returned']],
  matches: [['active', 'Active matches'], ['borderline', 'Needs review'], ['strong', 'Strong matches'], ['all', 'All candidates']],
  claims: [['all', 'All claims'], ['review', 'Needs verification'], ['ready', 'Ready for pickup'], ['returned', 'Returned']],
};
const emptyStates = {
  inventory: { title: 'No items in this view', text: 'Found reports appear here for desk check-in.' },
  matches: { title: 'No matches in this view', text: 'Candidates appear here as the matching worker processes reports.' },
  claims: { title: 'No claims in this view', text: 'Claims appear here as students submit ownership evidence.' },
};
const awaitingCheckIn = (report: Report) => !report.checkedInAt && report.state === 'open';
const needsReview = (claim: DeskClaim) => claim.state === 'in_review' || claim.state === 'expired';

export function DeskWorkspace({ data, refresh, notify, view, navigate }: { data: Desk | null; refresh: () => Promise<void>; notify: Notify; view: DeskView; navigate: (view: DeskView, status?: string) => void }) {
  const tab = view;
  const [search, setSearch] = useState('');
  const [size, setSize] = useState(18);
  const [selected, setSelected] = useState<{ kind: 'match' | 'claim' | 'inventory'; id: string } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const requestedFilter = useSearchParams().get('status');
  const options = tab === 'overview' ? [] : filters[tab];
  const filter = options.find(([value]) => value === requestedFilter)?.[0] ?? options[0]?.[0];

  async function checkIn(id: string) {
    setChecking(id); setError('');
    try { await api(`desk/reports/${id}/check-in`, post()); await refresh(); notify('Item checked in at the desk.'); }
    catch (failure) { setError(errorText(failure)); }
    finally { setChecking(null); }
  }
  const query = search.trim().toLowerCase();
  const has = (...parts: string[]) => parts.join(' ').toLowerCase().includes(query);
  const inventory = (data?.inventory || []).filter((report) => has(report.title, buildings[report.building].name, report.category) && (
    filter === 'all' || (filter === 'pending' && awaitingCheckIn(report))
    || (filter === 'held' && report.checkedInAt && report.state !== 'returned') || (filter === 'returned' && report.state === 'returned')));
  const matches = (data?.matches || []).filter((match) => has(match.lost.title, match.found.title) && (
    filter === 'all' || (filter === 'active' && match.review !== 'dismiss') || (filter === 'borderline' && match.band === 'borderline' && !match.review)
    || (filter === 'strong' && match.band === 'strong' && match.review !== 'dismiss')));
  const claims = (data?.claims || []).filter((claim) => has(claim.lost.title, claim.found.title, claim.claimant) && (
    filter === 'all' || (filter === 'review' && needsReview(claim)) || (filter === 'ready' && claim.state === 'approved')
    || (filter === 'returned' && claim.state === 'picked_up')));
  const count = tab === 'inventory' ? inventory.length : tab === 'matches' ? matches.length : claims.length;
  const empty = query ? { title: 'No results found', text: 'Try a different search or filter.' }
    : filter === 'ready' ? { title: 'No pickups waiting', text: 'Approved claims appear here until the desk confirms the handoff.' }
    : filter === 'pending' ? { title: 'No items awaiting check-in', text: 'New found reports appear here until they are checked in.' }
    : null;
  const match = selected?.kind === 'match' ? data?.matches.find((entry) => entry.id === selected.id) : null;
  const claim = selected?.kind === 'claim' ? data?.claims.find((entry) => entry.id === selected.id) : null;
  const item = selected?.kind === 'inventory' ? data?.inventory.find((entry) => entry.id === selected.id) : null;
  const pickups = data?.claims.filter((entry) => entry.state === 'approved') ?? [];
  const queues = [
    { label: 'Awaiting check-in', description: 'Receive found items at the desk', view: 'inventory', filter: 'pending', icon: Inbox, count: data?.inventory.filter(awaitingCheckIn).length ?? 0 },
    { label: 'Matches to review', description: 'Look at borderline candidates', view: 'matches', filter: 'borderline', icon: ScanSearch, count: data?.matches.filter((entry) => entry.band === 'borderline' && !entry.review).length ?? 0 },
    { label: 'Claims to verify', description: 'Review evidence and expired reservations', view: 'claims', filter: 'review', icon: ClipboardCheck, count: data?.claims.filter(needsReview).length ?? 0 },
  ] as const;
  const pending = queues.reduce((total, queue) => total + queue.count, 0);

  return <>
    <div className="page-heading desk-page-heading"><div><h1>{tab === 'overview' ? 'Desk dashboard' : tabLabels[tab]}</h1><p>{pageDescriptions[tab]}</p></div>
      {tab === 'overview' && <button className="button button-primary" onClick={() => navigate('inventory', 'pending')}><Inbox size={17} />Check in an item<ArrowRight size={16} /></button>}
    </div>
    <nav className="desk-navigation" aria-label="Desk sections">{(Object.keys(tabLabels) as DeskView[]).map((key) => <button key={key} aria-current={key === tab ? 'page' : undefined} onClick={() => navigate(key)}>{tabLabels[key]}</button>)}</nav>
    {!data ? <div className="panel"><Busy label="Loading the desk…" /></div> : tab === 'overview' ? <>
      <div className="desk-overview">
        <section className="panel desk-queue" aria-labelledby="desk-queue-title">
          <div className="panel-heading"><h2 id="desk-queue-title">Needs attention</h2><span className={`pill ${pending ? 'pill-gold' : 'pill-green'}`}>{pending ? `${pending} pending` : 'All clear'}</span></div>
          <ul>{queues.map(({ label, description, view, filter, icon: Icon, count }) => <li key={view}>
            <button className="queue-action" onClick={() => navigate(view, filter)}>
              <span className="stat-icon stat-brand"><Icon size={20} /></span><span className="queue-label"><strong>{label}</strong><small>{description}</small></span>
              <strong className="queue-count">{count}</strong><ArrowRight className="queue-arrow" size={16} />
            </button>
          </li>)}</ul>
        </section>
        <section className="pickup-summary" aria-labelledby="pickup-summary-title">
          <div className="pickup-summary-heading"><h2 id="pickup-summary-title">Ready for pickup</h2><KeyRound size={20} aria-hidden="true" /></div>
          <div className="pickup-metric"><strong>{pickups.length}</strong><span>{pickups.length === 1 ? 'item reserved' : 'items reserved'}</span></div>
          {pickups.length ? <ul className="pickup-list">{pickups.slice(0, 2).map((entry) => <li key={entry.id}>
            <button onClick={() => setSelected({ kind: 'claim', id: entry.id })}><span>{entry.lost.title}</span><ArrowRight size={15} /></button>
          </li>)}</ul> : <p>Approved claims appear here when the claimant can collect their item.</p>}
          <button className="button button-accent button-small" onClick={() => navigate('claims', 'ready')}>Open pickup queue<ArrowRight size={15} /></button>
        </section>
      </div>
      <section className="panel desk-activity" aria-labelledby="desk-activity-title"><div className="panel-heading"><h2 id="desk-activity-title">Desk activity</h2></div>
        <div className="activity-panel"><Timeline events={data.events.slice(0, 5)} compact /></div>
      </section>
    </> : <>
      <ErrorNote message={error} />
      <section className="panel desk-panel" aria-label={tabLabels[tab]}>
        <div className="record-toolbar"><div className="search-tools">
          <SearchBox value={search} onChange={(value) => { setSearch(value); setSize(18); }} label={tab === 'claims' ? 'Search claims' : tab === 'matches' ? 'Search matches' : 'Search inventory'} />
          <select aria-label={tab === 'matches' ? 'Filter match review' : `Filter ${tab}`} value={filter} onChange={(event) => { navigate(tab, event.target.value); setSize(18); }}>
            {options.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></div><span className="record-count" role="status">{count} {count === 1 ? 'result' : 'results'}</span>
        </div>
        {!count ? <Empty {...(empty ?? emptyStates[tab])} /> :
          <table className={`record-table case-table${tab === 'matches' ? ' with-scores' : ''}`}>
            <thead><tr><th scope="col">{tab === 'matches' ? 'Report pair' : 'Item'}</th>{tab === 'matches' && <th scope="col">Score</th>}<th scope="col">Status</th><th scope="col">Action</th></tr></thead>
            <tbody>
              {tab === 'inventory' && inventory.slice(0, size).map((report) => <tr className="desk-row" key={report.id}>
                <td><div className="record-title"><ReportImage report={report} className="desk-thumb" /><div className="desk-row-text"><h3>{report.title}</h3><p><MapPin size={14} />{buildings[report.building].name}<span className="meta-dot" />{report.category}</p></div></div></td>
                <td>{awaitingCheckIn(report) ? <span className="pill pill-gold">Awaiting check-in</span> : <ReportStatus report={report} />}</td>
                <td>{awaitingCheckIn(report) ? <button className="button button-soft button-small" disabled={checking === report.id} onClick={() => void checkIn(report.id)}>{checking === report.id ? 'Checking…' : 'Check in'}</button>
                  : <button className="button button-outline button-small" onClick={() => setSelected({ kind: 'inventory', id: report.id })}>View item <ArrowRight size={15} /></button>}</td>
              </tr>)}
              {tab === 'matches' && matches.slice(0, size).map((entry) => <tr className="desk-row" key={entry.id}>
                <td className="desk-row-text"><h3>{entry.lost.title}</h3><p>Found report · {entry.found.title}</p></td>
                <td className="record-score"><strong>{Math.round(entry.score * 100)}</strong><span>/ 100</span></td>
                <td><span className={`pill pill-${entry.review === 'dismiss' ? 'neutral' : entry.band === 'strong' ? 'green' : 'gold'}`}>{entry.review === 'dismiss' ? 'Dismissed' : entry.review === 'contact' ? 'Claimant contacted' : entry.band === 'strong' ? 'Strong match' : 'Needs review'}</span></td>
                <td><button className="button button-outline button-small" onClick={() => setSelected({ kind: 'match', id: entry.id })}>View signals <ArrowRight size={15} /></button></td>
              </tr>)}
              {tab === 'claims' && claims.slice(0, size).map((entry) => <tr className="desk-row" key={entry.id}>
                <td><div className="record-title"><span className="desk-thumb desk-row-icon">{entry.state === 'approved' ? <KeyRound size={21} /> : <ShieldCheck size={21} />}</span><div className="desk-row-text"><h3>{entry.lost.title}</h3><p>{entry.claimant}<span className="meta-dot" />{entry.evidence.length} {entry.evidence.length === 1 ? 'answer' : 'answers'}</p></div></div></td>
                <td><ClaimStatus state={entry.state} /></td>
                <td><button className="button button-soft button-small" onClick={() => setSelected({ kind: 'claim', id: entry.id })}>{entry.state === 'approved' ? 'Confirm pickup' : entry.handoff ? 'View handoff' : 'Review claim'} <ArrowRight size={15} /></button></td>
              </tr>)}
            </tbody>
          </table>}
        {count > size && <div className="load-more"><button className="button button-outline button-small" onClick={() => setSize(size + 18)}>Show more</button></div>}
      </section>
    </>}
    {match && <MatchDetail match={match} close={() => setSelected(null)} refresh={refresh} notify={notify} />}
    {claim && <ClaimDetail claim={claim} close={() => setSelected(null)} refresh={refresh} notify={notify} />}
    {item && <Dialog title={item.title} onClose={() => setSelected(null)}><div className="detail-report"><ReportImage report={item} /><div className="detail-info"><ReportStatus report={item} />
      <span><MapPin size={15} />{buildings[item.building].name}</span><p>{item.description}</p></div></div>
      {item.privateDetail && <div className="privacy-box"><div><LockKeyhole size={16} /><strong>Private identifying detail</strong></div><p>{item.privateDetail}</p></div>}
    </Dialog>}
  </>;
}

function MatchDetail({ match, close, refresh, notify }: { match: DeskMatch; close: () => void; refresh: () => Promise<void>; notify: Notify }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function decide(decision: 'contact' | 'dismiss') {
    setBusy(true); setError('');
    try {
      await api(`desk/matches/${match.id}/review`, post({ decision })); await refresh();
      notify(decision === 'contact' ? 'Private notification queued for the claimant.' : 'Candidate dismissed.'); close();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  return <Dialog title="Match evidence" onClose={close} wide>
    <div className="match-heading"><span className={`match-score ${match.band === 'strong' ? 'score-strong' : ''}`}><strong>{Math.round(match.score * 100)}</strong><small>score</small></span><div><h3>{match.band === 'strong' ? 'Strong match' : 'Borderline candidate'}</h3><p>{match.mode === 'pretrained' ? 'MobileNetV2 · CPU' : match.mode === 'local' ? 'Local image features' : 'Text-only comparison'}</p></div></div>
    <div className="comparison-grid">{[match.lost, match.found].map((item) => <div className="comparison-item" key={item.id}><ReportImage report={item} /><div><span className={`kind-badge kind-${item.kind}`}><i />{item.kind === 'lost' ? 'Lost' : 'Found'}</span><h3>{item.title}</h3><span>{buildings[item.building].name} · {dateTime(item.occurredAt)}</span><p>{item.description}</p></div></div>)}</div>
    <div className="dialog-section"><h3>Score breakdown</h3><div className="signal-list">{match.signals.map((signal) => <div className="signal" key={signal.key}><div><strong>{signal.label}</strong><span>{signal.detail}</span></div><div className="signal-result">{signal.value === null ? 'Omitted' : `+${(signal.points * 100).toFixed(1)} pts`}</div></div>)}</div></div>
    <ErrorNote message={error} />
    <div className="dialog-actions"><button className="button button-outline" onClick={close}>Close</button>
      {match.review !== 'dismiss' && <button className="button button-outline" onClick={() => void decide('dismiss')} disabled={busy}>Dismiss candidate</button>}
      {match.band === 'borderline' && match.review !== 'contact' && <button className="button button-primary" onClick={() => void decide('contact')} disabled={busy}><Sparkles size={16} />Contact claimant</button>}
    </div>
  </Dialog>;
}

function ClaimDetail({ claim, close, refresh, notify }: { claim: DeskClaim; close: () => void; refresh: () => Promise<void>; notify: Notify }) {
  const [note, setNote] = useState('');
  const [method, setMethod] = useState<VerificationMethod | ''>('');
  const [comparedProof, setComparedProof] = useState(false);
  const [identityChecked, setIdentityChecked] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const review = claim.state === 'in_review' || claim.state === 'expired';
  const canVerifyDigitally = claim.evidence.some((entry) => entry.result === 'match')
    && claim.evidence.some((entry) => entry.supportingNote || entry.proofPhoto);
  const available = claim.found.state === 'open' && claim.lost.state === 'open';

  async function action(path: string, payload: object, success: string) {
    setBusy(true); setError('');
    try { await api(path, post(payload)); setCode(''); await refresh(); notify(success); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  function pickup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action(`desk/claims/${claim.id}/pickup`, { code, identityChecked }, 'Pickup recorded. The item has been returned.');
  }
  const decide = (decision: 'approve' | 'reject') => void action(`desk/claims/${claim.id}/decision`, { decision, reason: note, method, evidenceChecked: comparedProof }, decision === 'approve' ? 'Item reserved and a pickup code issued.' : 'Claim declined.');

  return <Dialog title={claim.state === 'approved' ? 'Confirm pickup' : claim.state === 'picked_up' ? 'Handoff recorded' : 'Review claim'} onClose={close}>
    <div className="claim-header"><div><h3>{claim.lost.title}</h3><p>{claim.claimant} · {buildings[claim.found.building].name}</p></div><ClaimStatus state={claim.state} /></div>
    {claim.handoff && <div className="success-box"><PackageCheck size={23} /><div><strong>Item returned</strong><p>{claim.handoff.by} recorded the handoff on {dateTime(claim.handoff.at)}.{claim.handoff.identityChecked && ' Claimant identity checked.'}</p></div></div>}
    {claim.state === 'approved' && <form onSubmit={pickup} className="form-stack pickup-form">
      <p className="field-help">Compare the campus ID or signed-in account with the claimant on file. Ask for the code at the desk.{claim.expiresAt ? ` It expires ${dateTime(claim.expiresAt)}.` : ''}</p>
      <label className="check-field"><input type="checkbox" checked={identityChecked} onChange={(event) => setIdentityChecked(event.target.checked)} />I checked the claimant’s identity in person.</label>
      <label className="field">Pickup code<input required maxLength={8} minLength={8} pattern="[0-9a-fA-F]{8}" autoComplete="off" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="8 characters" /></label>
      <button className="button button-primary" disabled={busy || !identityChecked}><PackageCheck size={17} />{busy ? 'Recording…' : 'Confirm handoff'}</button>
    </form>}
    <div className="dialog-section"><h3>Ownership evidence</h3><div className="privacy-box"><div><LockKeyhole size={16} /><strong>Staff only</strong></div><p>{claim.question}</p><p><strong>Expected answer</strong> {claim.expected || 'No private detail was supplied. Verify with other evidence.'}</p></div>
      <ol className="evidence-list">{claim.evidence.map((attempt, index) => <li key={attempt.id}><div><strong>Attempt {index + 1}</strong><span>{attempt.answer}</span>
        {attempt.supportingNote && <p className="field-help"><strong>Supporting evidence</strong> {attempt.supportingNote}</p>}
        {attempt.proofPhoto && <a className="quiet-link" href={attempt.proofPhoto} target="_blank" rel="noreferrer">View private proof photo</a>}</div>
        <span className={`pill pill-${attempt.result === 'match' ? 'green' : attempt.result === 'different' ? 'gold' : 'neutral'}`}>{attempt.result === 'match' ? 'Matches detail' : attempt.result === 'different' ? 'Different answer' : 'Manual review'}</span></li>)}</ol>
      {claim.verification && !review && <p className="field-help">{claim.verification.by} verified {claim.verification.method === 'digital' ? 'the matching answer and supporting evidence' : 'independent proof in person'} on {dateTime(claim.verification.at)}.</p>}
      {claim.reason && !review && <p className="field-help">Desk note · {claim.reason}</p>}
    </div>
    {review && <div className="form-stack">
      {!available ? <p className="hint-box">This item or lost report is already reserved or returned.</p> : !claim.found.checkedInAt && <div className="check-in-box"><div><strong>Awaiting check-in</strong><p>Confirm the item is at the desk before approving.</p></div><button type="button" className="button button-soft button-small" disabled={busy} onClick={() => void action(`desk/reports/${claim.found.id}/check-in`, {}, 'Item checked in at the desk.')}>Check in</button></div>}
      <label className="field">Verification method<select value={method} onChange={(event) => { setMethod(event.target.value as VerificationMethod | ''); setComparedProof(false); }}>
        <option value="">Choose a method</option><option value="digital" disabled={!canVerifyDigitally}>Matching answer and supporting evidence</option><option value="in_person">Independent proof verified at the desk</option>
      </select></label>
      {!canVerifyDigitally && <p className="field-help">Digital approval needs a matching answer and supporting evidence. For in-person approval, compare a prior photo, receipt, or ownership record with the item.</p>}
      <label className="field">Desk note <small>Required for approval</small><textarea maxLength={500} rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Describe what you checked and how it matched the item." /></label>
      <label className="check-field"><input type="checkbox" checked={comparedProof} onChange={(event) => setComparedProof(event.target.checked)} />I compared the proof with the item or an independent ownership record.</label>
      <div className="dialog-actions"><button className="button button-outline" disabled={busy} onClick={() => decide('reject')}><X size={16} />Decline</button>
        <button className="button button-primary" disabled={busy || !available || !claim.found.checkedInAt || !method || !comparedProof || note.trim().length < 12} onClick={() => decide('approve')}><Check size={17} />{claim.state === 'expired' ? 'Issue fresh code' : 'Approve claim'}</button></div>
    </div>}
    <ErrorNote message={error} />
  </Dialog>;
}

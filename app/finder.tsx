'use client';

import { ArrowRight, ClipboardCheck, Inbox, MapPin, PackageCheck, Plus } from 'lucide-react';
import { buildings } from '../shared/catalog.ts';
import type { Dashboard, Report } from '../shared/types.ts';
import { Busy, Empty, ReportImage, dateTime } from './ui.tsx';

type Actions = { create: () => void; select: (id: string) => void };

function handoffLabel(report: Report) {
  if (report.state === 'returned') return { text: 'Returned', color: 'green' };
  if (report.state === 'reserved') return { text: 'Pickup reserved', color: 'brand' };
  return report.checkedInAt ? { text: 'At the desk', color: 'green' } : { text: 'Awaiting check-in', color: 'gold' };
}

function HandoffRows({ reports, select, create }: { reports: Report[] } & Actions) {
  if (!reports.length) return <div className="panel"><Empty title="No found reports yet" text="Report an item you found to track it through desk check-in and return." icon={Inbox}><button className="button button-primary button-small" onClick={create}><Plus size={16} />Report a found item</button></Empty></div>;
  return <div className="panel desk-panel">{reports.map((report) => {
    const status = handoffLabel(report);
    return <article className="desk-row" key={report.id}>
      <ReportImage report={report} className="desk-thumb" />
      <div className="desk-row-text"><h3>{report.title}</h3><p><MapPin size={14} />{buildings[report.building].name}{report.checkedInAt && <> <span className="meta-dot" /> Checked in {dateTime(report.checkedInAt)}</>}</p></div>
      <div className="desk-row-actions"><span className={`pill pill-${status.color}`}>{status.text}</span><button className="button button-outline button-small" onClick={() => select(report.id)}>View report <ArrowRight size={15} /></button></div>
    </article>;
  })}</div>;
}

export function FinderDashboard({ state, create, select, view }: { state: Dashboard; view: () => void } & Actions) {
  const reports = state.reports.filter((report) => report.kind === 'found');
  const waiting = reports.filter((report) => report.state === 'open' && !report.checkedInAt).length;
  const atDesk = reports.filter((report) => report.checkedInAt && report.state !== 'returned').length;
  const returned = reports.filter((report) => report.state === 'returned').length;
  return <>
    <div className="page-heading"><div><h1>Finder dashboard</h1><p>Welcome back, {state.user!.name.split(' ')[0]}. Track the items you’ve found.</p></div></div>
    <section className="role-hero role-hero-finder" aria-labelledby="finder-intro">
      <div><h2 id="finder-intro">Found something on campus?</h2>
        <p>Report it, bring it to the desk, and follow its check-in and return.</p>
        <div className="hero-actions"><button className="button button-accent" onClick={create}><Plus size={18} />Report a found item</button><button className="button button-ghost" onClick={view}>Track my handoffs<ArrowRight size={16} /></button></div>
      </div><span className="role-emblem role-emblem-finder" aria-hidden="true"><PackageCheck size={48} /></span>
    </section>
    <div className="statistics" aria-label="My handoff statistics">
      <button className="stat" onClick={view}><span className="stat-icon stat-yellow"><Inbox size={22} /></span><span><span className="stat-label">Awaiting check-in</span><strong>{waiting}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
      <button className="stat" onClick={view}><span className="stat-icon stat-brand"><ClipboardCheck size={22} /></span><span><span className="stat-label">At the desk</span><strong>{atDesk}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
      <button className="stat" onClick={view}><span className="stat-icon stat-green"><PackageCheck size={22} /></span><span><span className="stat-label">Returned</span><strong>{returned}</strong></span><ArrowRight className="stat-arrow" size={16} /></button>
    </div>
    <section><div className="section-heading"><h2>Recent found reports</h2><button className="text-button" onClick={view}>View all handoffs <ArrowRight size={15} /></button></div><HandoffRows reports={reports.slice(0, 4)} select={select} create={create} /></section>
  </>;
}

export function FinderHandoffs({ reports, create, select }: { reports: Report[] | null } & Actions) {
  return <>
    <div className="page-heading"><div><h1>My handoffs</h1><p>Track your found reports from drop-off to return.</p></div><button className="button button-primary" onClick={create}><Plus size={18} />Report a found item</button></div>
    {reports ? <HandoffRows reports={reports} select={select} create={create} /> : <div className="panel"><Busy label="Loading handoffs…" /></div>}
  </>;
}

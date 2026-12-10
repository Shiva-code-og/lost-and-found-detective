'use client';

import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Database, MapPin, PackageSearch } from 'lucide-react';
import type { DatasetPage } from '../shared/types.ts';
import { api, Empty, ErrorNote, errorText, SearchBox } from './ui.tsx';

const pageSize = 20;

export function DatasetExplorer({ initial }: { initial: DatasetPage }) {
  const [data, setData] = useState<DatasetPage>(initial);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [station, setStation] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const filters = new URLSearchParams();
  if (search.trim()) filters.set('q', search.trim());
  if (category) filters.set('category', category);
  if (station) filters.set('station', station);
  const filteredQuery = filters.toString();
  useEffect(() => {
    if (!filteredQuery && page === 1) { setData(initial); setError(''); setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true); setError('');
    const delay = window.setTimeout(() => {
      void api<DatasetPage>(`dataset?page=${page}&${filteredQuery}`, { signal: controller.signal }).then(setData, (failure) => {
        if (!controller.signal.aborted) setError(errorText(failure));
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 140);
    return () => { window.clearTimeout(delay); controller.abort(); };
  }, [filteredQuery, page, initial]);

  const start = (data.page - 1) * pageSize;
  const time = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: data.timeZone });
  return <>
    <div className="page-heading"><div><h1>Data library</h1><p>Search, filter, and download <strong>public reference data</strong> for your project.</p></div>
      <a className="button button-primary" href="/api/dataset/download"><ArrowDownToLine size={17} />Download full CSV</a></div>
    <ErrorNote message={error} />
      <section className="dataset-summary panel"><span className="stat-icon stat-brand"><Database size={22} /></span>
        <div><h2>{data.title}</h2><p>{data.description}</p>
          <div className="dataset-links"><a href={data.source} target="_blank" rel="noreferrer">{data.publisher} <ArrowUpRight size={14} /></a>
            <a href={data.licenseUrl} target="_blank" rel="noreferrer">{data.license} <ArrowUpRight size={14} /></a></div></div>
        <div className="dataset-totals"><strong>{data.total.toLocaleString('en')}</strong><span>records · {data.stations.length} stations</span></div>
      </section>
      <section className="panel dataset-records" aria-label="Public records" aria-busy={loading}>
        <div className="record-toolbar dataset-filters"><div className="search-tools"><SearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} label="Search item or location" />
        <select aria-label="Filter by item category" value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}>
          <option value="">All categories</option>{data.categories.map((item) => <option key={item}>{item}</option>)}</select>
        <select aria-label="Filter by station" value={station} onChange={(event) => { setStation(event.target.value); setPage(1); }}>
          <option value="">All stations</option>{data.stations.map((item) => <option key={item}>{item}</option>)}</select></div>
        <div className="dataset-results"><span className="record-count" role="status">{loading ? 'Loading…' : `${data.matched.toLocaleString('en')} ${data.matched === 1 ? 'record' : 'records'}`}</span>
        {filteredQuery && <a className="quiet-link" href={`/api/dataset/download?${filteredQuery}`}><ArrowDownToLine size={14} />Download filtered CSV</a>}</div></div>
        {data.records.length === 0 ? <Empty title="No records found" text="Try a different item, category, or location." icon={PackageSearch} /> :
          <table className="record-table catalog-table"><thead><tr><th scope="col">Item</th><th scope="col">Station</th><th scope="col">Category</th><th scope="col">Received</th></tr></thead>
            <tbody>{data.records.map((record) => <tr key={record.id}>
              <td className="desk-row-text"><h3>{record.title}</h3>{record.description && <p>{record.description}</p>}</td>
              <td className="catalog-station"><MapPin size={14} />{record.location}</td><td><span className="pill pill-neutral">{record.category}</span></td>
              <td><time dateTime={record.occurredAt}>{time.format(new Date(record.occurredAt))}</time></td>
            </tr>)}</tbody>
          </table>}
        {data.pages > 1 && <div className="dataset-pagination"><button className="button button-outline button-small" disabled={loading || data.page === 1} onClick={() => setPage(data.page - 1)}><ArrowLeft size={14} />Previous</button>
          <span>{start + 1}–{start + data.records.length} of {data.matched.toLocaleString('en')}</span>
          <button className="button button-outline button-small" disabled={loading || data.page === data.pages} onClick={() => setPage(data.page + 1)}>Next<ArrowRight size={14} /></button></div>}
      </section>
  </>;
}

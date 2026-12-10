import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatasetPage, PublicDataset } from '../shared/types.ts';

let snapshot: PublicDataset | undefined;

export function publicDataset() {
  return snapshot ??= JSON.parse(readFileSync(resolve('datasets/delhi-metro.json'), 'utf8')) as PublicDataset;
}

function matchingRecords(query: URLSearchParams) {
  const search = (query.get('q') || '').trim().toLowerCase().slice(0, 100);
  const category = query.get('category');
  const station = query.get('station');
  return publicDataset().records.filter((row) => (!category || row.category === category) && (!station || row.location === station)
    && (search === '' || `${row.title} ${row.location} ${row.description || ''}`.toLowerCase().includes(search)));
}

export function datasetPage(query: URLSearchParams): DatasetPage {
  const { records, ...metadata } = publicDataset();
  const matches = matchingRecords(query);
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const requested = Number(query.get('page'));
  const page = Number.isSafeInteger(requested) ? Math.min(pages, Math.max(1, requested)) : 1;
  return { ...metadata, total: records.length, matched: matches.length, page, pages,
    categories: [...new Set(records.map((row) => row.category))].sort(), stations: [...new Set(records.map((row) => row.location))].sort(),
    records: matches.slice((page - 1) * pageSize, page * pageSize),
  };
}

export function datasetCsv(query: URLSearchParams) {
  const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  const rows = matchingRecords(query).map(({ title, category, location, occurredAt, description }) =>
    [title, category, location, occurredAt, description || ''].map(cell).join(','));
  return '\uFEFFItem,Category,Station,Received (local time),Description\r\n' + rows.join('\r\n') + '\r\n';
}

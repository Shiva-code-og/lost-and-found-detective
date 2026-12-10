import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { roleAccounts, type Building, type Category, type Question, type Role } from '../shared/catalog.ts';
import type { SampleReport } from '../shared/types.ts';
import { passwordHash } from './auth.ts';
import { event, run, setting, setSetting, transaction } from './db.ts';
import { enqueue } from './jobs.ts';
import { photoPath } from './reports.ts';
import { demoMode } from './settings.ts';

type Fixture = [string, string, string, Category, string, Building, number, string | null, Question?, string?];
const demoPassword = 'CampusDemo24!';
const guests = ['Priya Shah', 'Eli Turner', 'Sofia Morales', 'Leo Wright', 'Nora Liu', 'Sam Miller', 'Inez Brooks', 'Tom Okafor'];

function seedPhoto(stem: string) {
  const uuid = createHash('sha256').update(stem).digest('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const key = `${uuid}.webp`;
  const target = photoPath(key);
  copyFileSync(resolve('demo/assets', `${stem}.webp`), target);
  chmodSync(target, 0o600);
  return key;
}

export async function seed() {
  if (!demoMode() || setting('demo_seeded')) return;
  const source = JSON.parse(readFileSync(resolve('demo/reports.json'), 'utf8')) as { lost: Fixture[]; found: Fixture[] };
  const hashes = await Promise.all(Object.keys(roleAccounts).map(() => passwordHash(demoPassword)));
  transaction(() => {
    if (setting('demo_seeded')) return;
    const anchor = Math.floor(Date.now() / 60_000) * 60_000;
    Object.entries(roleAccounts).forEach(([role, account], index) => {
      run('INSERT INTO users VALUES (?,?,?,?,?,1)', role, account.email, account.name, role as Role, hashes[index]);
    });
    guests.forEach((name, index) => {
      const id = `other${index + 1}`;
      run('INSERT INTO users VALUES (?,?,?,?,NULL,1)', id, `${id}@campus.demo`, name, 'student');
    });
    for (const kind of ['lost', 'found'] as const) {
      for (const [id, owner, title, category, description, building, offset, stem, question, detail] of source[kind]) {
        const occurred = anchor + Math.round(offset * 3_600_000);
        const created = occurred + 9 * 60_000;
        const checked = kind === 'found' && ['f03', 'f07', 'f09', 'f11', 'f15', 'f16', 'f20'].includes(id) ? created + 6 * 60_000 : null;
        run(`INSERT INTO reports (id,owner_id,kind,title,category,description,building,occurred_at,created_at,updated_at,
          photo_key,private_question,private_detail,checked_in_at,checked_in_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, owner, kind, title, category, description, building, occurred, created, created,
        stem ? seedPhoto(stem) : null, question || null, detail || null, checked, checked ? 'staff' : null);
        event(id, 'report:1', 'submitted', `${kind === 'lost' ? 'Lost' : 'Found'} report submitted`, created);
        if (checked) event(id, 'check-in', 'check-in', 'Item checked in at the desk', checked);
        enqueue('intake', `intake:${id}:1`, { reportId: id, revision: 1 });
      }
    }
    const sample: SampleReport = {
      title: 'Amber Trailmark bottle', category: 'Bottles', building: 'science-center', occurredAt: anchor - 65 * 60_000,
      description: 'Amber Trailmark 24 oz insulated trail bottle. Charcoal flip lid, mountain badge, oval grip and carrying loop. I left it by the study benches.',
      photo: '/api/demo/sample-photo',
    };
    setSetting('demo_sample', JSON.stringify(sample));
    setSetting('demo_seeded', '1');
  });
  console.log('[demo] Seeded 40 campus reports and three demo accounts.');
}

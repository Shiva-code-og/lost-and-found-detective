import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp } from '../server/firebase.ts';
import { firebaseConfig, validateFirebase } from '../server/firebase-config.ts';
import { publicDataset } from '../server/dataset.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
validateFirebase();
const config = firebaseConfig();
if (!config) throw new Error('Configure the intended Firebase project in .env before importing data.');
const dataset = publicDataset();
const { records, ...metadata } = dataset;
const digest = createHash('sha256').update(JSON.stringify(dataset)).digest('hex');
const store = getFirestore(adminApp());
const entry = store.collection('lfdDatasets').doc(dataset.id);
const previous = await entry.get();
if (previous.data()?.sha256 === digest) {
  console.log(`${dataset.title} already published in ${config.projectId}.`);
} else {
  const known = await entry.collection('records').listDocuments();
  const ids = new Set(records.map((record) => record.id));
  const retired = known.filter((reference) => !ids.has(reference.id));
  const batchSize = 400;
  for (let offset = 0; offset < records.length; offset += batchSize) {
    const batch = store.batch();
    for (const record of records.slice(offset, offset + batchSize)) batch.set(entry.collection('records').doc(record.id), record);
    await batch.commit();
  }
  for (let offset = 0; offset < retired.length; offset += batchSize) {
    const batch = store.batch();
    for (const reference of retired.slice(offset, offset + batchSize)) batch.delete(reference);
    await batch.commit();
  }
  await entry.set({ ...metadata, count: records.length, sha256: digest });
  console.log(`Published ${records.length} public records to ${config.projectId}/${dataset.id}.`);
}
await store.terminate();

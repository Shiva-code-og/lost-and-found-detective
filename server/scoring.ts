import { buildings, type ImageMode } from '../shared/catalog.ts';
import type { MatchBand, Signal } from '../shared/types.ts';
import type { ReportRow } from './db.ts';

const stop = new Set('a an the my our it its is was were with and or of in on at by from for as to into item found lost left near around after before there this has have had seen like looks think maybe picked up some about next under over today yesterday'.split(' '));
const generic = new Set('headphone wireless earbud bottle water bag backpack notebook book key case cover strap handle lid cap black white blue red green silver small large'.split(' '));
const synonyms: Record<string, string> = {
  headphones: 'headphone', headset: 'headphone', earbuds: 'earbud', keys: 'key', books: 'book',
  rucksack: 'backpack', flask: 'bottle', flaskbottle: 'bottle', hardback: 'hardcover',
  grey: 'gray', initials: 'initial', stickers: 'sticker', stars: 'star', loops: 'loop',
  scuffed: 'scuff', scratched: 'scratch', scratches: 'scratch', stripes: 'stripe', rings: 'ring',
};
const colors = new Set('red green blue yellow white black purple orange pink silver teal brown navy coral charcoal ivory lilac burgundy olive amber mint cream gray'.split(' '));
const brands = new Set('sony jbl koss hydro contigo camelbak klean nalgene stanley owala bose akg anker logitech apple samsung lenovo asus herschel jansport osprey trailmark'.split(' '));

export function normalizeAnswer(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
}

function tokens(text: string) {
  return new Set(normalizeAnswer(text).split(' ').filter((term) => term.length > 1 && !stop.has(term)).map((term) => synonyms[term] || term));
}

function textComparison(a: ReportRow, b: ReportRow) {
  const left = tokens(`${a.title} ${a.description}`);
  const right = tokens(`${b.title} ${b.description}`);
  const shared = [...left].filter((word) => right.has(word));
  const weight = (word: string) => /\d/.test(word) ? 2 : generic.has(word) ? 0.55 : 1;
  const sum = (words: Iterable<string>) => [...words].reduce((total, word) => total + weight(word), 0);
  const l = sum(left);
  const r = sum(right);
  const overlap = sum(shared);
  const similarity = overlap && (0.64 * overlap / Math.sqrt(l * r) + 0.36 * overlap / Math.min(l, r));
  const differs = (choices: Set<string>) => {
    const a = [...left].filter((word) => choices.has(word));
    const b = [...right].filter((word) => choices.has(word));
    return a.length > 0 && b.length > 0 && !a.some((word) => b.includes(word));
  };
  const conflict = differs(brands) ? 'Different brands reported' : differs(colors) ? 'Different colors reported' : null;
  const hints = shared.sort((x, y) => weight(y) - weight(x)).slice(0, 6);
  return { value: conflict ? similarity * 0.78 : similarity, hints, conflict, distinctive: shared.filter((word) => !generic.has(word)).length };
}

export type ImageFeatures = { color: number[]; edge: number[]; layout: number[] };
export type PhotoFeatures = { local: ImageFeatures | null; embedding: number[] | null };
const clamp = (value: number) => Math.max(0, Math.min(value, 1));

function cosine(a: number[], b: number[]) {
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    left += a[index] ** 2;
    right += b[index] ** 2;
  }
  return left && right ? dot / Math.sqrt(left * right) : 0;
}

function intersection(a: number[], b: number[]) {
  return a.reduce((total, n, i) => total + Math.min(n, b[i]), 0);
}

function comparePhoto(a: PhotoFeatures, b: PhotoFeatures, encoder: boolean): { mode: ImageMode; similarity: number | null; detail: string } {
  if (!a.local || !b.local) return { mode: 'text', similarity: null, detail: 'One or both reports have no photo' };
  const local = 0.60 * intersection(a.local.color, b.local.color) + 0.25 * intersection(a.local.edge, b.local.edge)
    + 0.15 * cosine(a.local.layout, b.local.layout);
  if (!encoder || !a.embedding || !b.embedding) {
    return { mode: 'local', similarity: clamp((local - 0.20) / 0.80), detail: 'Local color, edges, and layout' };
  }
  const embedding = clamp((cosine(a.embedding, b.embedding) - 0.22) / 0.73);
  return { mode: 'pretrained', similarity: clamp(0.78 * embedding + 0.22 * local), detail: 'MobileNetV2 embedding and local visual features' };
}

export function rankPair(lost: ReportRow, found: ReportRow, lostPhoto: PhotoFeatures, foundPhoto: PhotoFeatures, encoder: boolean) {
  const text = textComparison(lost, found);
  const sameCategory = lost.category === found.category;
  const locationA = buildings[lost.building];
  const locationB = buildings[found.building];
  const distance = Math.hypot(locationA.x - locationB.x, locationA.y - locationB.y);
  const place = clamp(1 - distance / 660);
  const hours = (found.occurred_at - lost.occurred_at) / 3_600_000;
  const timing = Math.exp(-Math.abs(hours) / 66) * (hours < -2 ? 0.65 : 1);
  const photo = comparePhoto(lostPhoto, foundPhoto, encoder);
  const weights = { text: .46, category: .14, building: .13, time: .12, image: .15 };
  const totalWeight = photo.similarity === null ? 1 - weights.image : 1;
  const signal = (key: Signal['key'], label: string, value: number | null, detail: string): Signal => ({
    key, label, value, detail, points: value === null ? 0 : value * weights[key] / totalWeight,
  });
  const textDetail = text.hints.length ? `Shared terms: ${text.hints.join(', ')}` : 'No descriptive terms in common';
  const signals: Signal[] = [
    signal('text', 'Description', text.value, text.conflict ? `${textDetail}. ${text.conflict}.` : textDetail),
    signal('category', 'Category', Number(sameCategory), sameCategory ? lost.category : 'Different categories'),
    signal('building', 'Campus proximity', place, distance === 0 ? 'Same building' : `About ${Math.round(distance)} m apart`),
    signal('time', 'Timing', timing, `${Math.round(Math.abs(hours) * 10) / 10} hours apart${hours < -2 ? ', found first' : ''}`),
    signal('image', 'Photo similarity', photo.similarity, photo.detail),
  ];
  const score = clamp(signals.reduce((sum, entry) => sum + entry.points, 0));
  const reliable = sameCategory && text.value >= 0.44 && text.distinctive >= 2 && !text.conflict;
  const band: MatchBand = score >= 0.73 && reliable ? 'strong' : score >= 0.49 && sameCategory ? 'borderline' : 'weak';
  return { score, band, mode: photo.mode, signals };
}

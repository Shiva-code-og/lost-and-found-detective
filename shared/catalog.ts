export const categories = ['Electronics', 'Bottles', 'Bags', 'Books & stationery', 'Keys', 'Clothing', 'Accessories', 'Other'] as const;
export type Category = typeof categories[number];

export const buildings = {
  'north-library': { name: 'North Library', x: 0, y: 0 },
  'student-union': { name: 'Student Union', x: 125, y: 44 },
  'engineering-hall': { name: 'Engineering Hall', x: 240, y: 90 },
  'science-center': { name: 'Science Center', x: 360, y: 90 },
  'recreation-center': { name: 'Recreation Center', x: -295, y: 190 },
  'arts-annex': { name: 'Arts Annex', x: -120, y: -205 },
  'east-residence': { name: 'East Residence', x: 490, y: 310 },
  'central-quad': { name: 'Central Quad', x: 100, y: -110 },
} as const;
export type Building = keyof typeof buildings;

export const questions = {
  marking: 'What unique marking, initials, or text are on the item?',
  contents: 'What specific object or contents are inside the item?',
  damage: 'Describe a distinctive scratch, repair, or other sign of wear.',
  detail: 'Describe a private identifying detail that would help staff verify ownership.',
} as const;
export type Question = keyof typeof questions;
export const roles = { student: 'Student', finder: 'Finder', staff: 'Desk staff' } as const;
export type Role = keyof typeof roles;
export type Kind = 'lost' | 'found';
export type ImageMode = 'pretrained' | 'local' | 'text';
export const photoLimit = 5 * 1024 * 1024;

export const roleAccounts = {
  student: { email: 'student@campus.demo', name: 'Maya Chen' },
  finder: { email: 'finder@campus.demo', name: 'Jordan Park' },
  staff: { email: 'desk@campus.demo', name: 'Alex Rivera' },
} as const;

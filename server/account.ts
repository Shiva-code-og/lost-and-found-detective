import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { roles, type Role } from '../shared/catalog.ts';
import { passwordHash } from './auth.ts';
import { run } from './db.ts';
import { demoMode, prepareStorage } from './settings.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values: { role, email, name } } = parseArgs({ options: { role: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' } } });
const password = process.env['ACCOUNT_PASSWORD'];
if (demoMode()) throw new Error('Account provisioning uses the live data directory. Set DEMO_MODE=0.');
if (!role || !Object.hasOwn(roles, role) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180 || !name?.trim() || name.length > 80) {
  throw new Error('Supply --role student|finder|staff --email EMAIL --name NAME.');
}
if (!password || password.length < 12 || password.length > 256 || password !== password.trim()) {
  throw new Error('Set ACCOUNT_PASSWORD to a password of 12–256 characters with no outer whitespace.');
}
prepareStorage();
run('INSERT INTO users (id,email,name,role,password,is_demo) VALUES (?,?,?,?,?,0)', randomUUID(), email.toLowerCase(), name.trim(), role as Role, await passwordHash(password));
console.log(`Account provisioned for ${email.toLowerCase()}.`);

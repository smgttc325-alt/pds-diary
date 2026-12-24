// Creates an empty database next to the local test database, only for automatic checks.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { useTestDatabase } from '../tools/test-env.mjs';
import { migrate } from '../lib/migrate.js';

const base = useTestDatabase();
if (!base) throw new Error('TEST_DATABASE_URL is missing');
const url = new URL(base);
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Automatic checks run on a local database only');

const name = `pds_auto_${process.pid}`;
const admin = new pg.Client({ connectionString: base });
await admin.connect();
await admin.query(`CREATE DATABASE ${name}`);
url.pathname = `/${name}`;
process.env.DATABASE_URL = url.href;

const { handle } = await import('../lib/app.js');
const { getPool } = await import('../lib/db.js');
export const db = getPool();
export const uuid = randomUUID;

const client = await db.connect();
await migrate(client);
client.release();

export async function api(method, path, body) {
  const response = await handle(new Request(`http://test.local${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

export async function close() {
  await db.end();
  await admin.query(`DROP DATABASE ${name}`);
  await admin.end();
}

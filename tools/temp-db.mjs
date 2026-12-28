// An empty database with all tables, next to the local test database. Used for checks and dropped afterwards.
import pg from 'pg';
import { migrate } from '../lib/migrate.js';
import { useTestDatabase } from './test-env.mjs';

export async function temporaryDatabase(prefix) {
  const base = useTestDatabase();
  if (!base) throw new Error('TEST_DATABASE_URL is missing');
  const url = new URL(base);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Automatic checks run on a local database only');
  const name = `${prefix}_${process.pid}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  await migrate(client);
  return {
    url: url.href,
    client,
    async drop() {
      await client.end();
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    },
  };
}

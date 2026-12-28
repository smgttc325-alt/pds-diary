// node tools/restore-backup.mjs <file>             : restores into a temporary local database, compares, and drops it
// node tools/restore-backup.mjs <file> --to-empty  : restores into RESTORE_DATABASE_URL (.env.local). Refused unless it is empty.
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { compareExports, readExport, restore } from '../lib/export.js';
import { migrate } from '../lib/migrate.js';
import { temporaryDatabase } from './temp-db.mjs';
import { useTestDatabase } from './test-env.mjs';

const [path, mode] = process.argv.slice(2);
if (!path || (mode && mode !== '--to-empty')) { console.error('usage: node tools/restore-backup.mjs <file> [--to-empty]'); process.exit(1); }
const file = JSON.parse(await readFile(path, 'utf8'));

async function openTarget() {
  if (!mode) return temporaryDatabase('pds_restore');
  useTestDatabase();
  if (!process.env.RESTORE_DATABASE_URL) throw new Error('RESTORE_DATABASE_URL is missing');
  const client = new pg.Client({ connectionString: process.env.RESTORE_DATABASE_URL, connectionTimeoutMillis: 15000 });
  await client.connect();
  await migrate(client);
  return { client, drop: () => client.end() };
}

let target;
try {
  target = await openTarget();
  await restore(target.client, file);
  const { changed, missing, added } = compareExports(file, await readExport(target.client));
  const rows = Object.values(file.tables).reduce((total, list) => total + list.length, 0);
  console.log(`되살린 행 ${rows}건. 백업과 다른 값 ${changed.length}개, 없는 행 ${missing.length}건, 더 있는 행 ${added.length}건`);
  if (changed.length || missing.length || added.length) process.exitCode = 1;
} catch (error) {
  // The message of a connection error can contain the host name, so print the code only.
  console.error('되살리지 못했습니다:', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  await target?.drop();
}

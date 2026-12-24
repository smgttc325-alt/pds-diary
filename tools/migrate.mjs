// node tools/migrate.mjs --test    : local test database
// node tools/migrate.mjs --deploy  : run by the Vercel build, on the real database
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { migrate } from '../lib/migrate.js';
import { compareSchema, readSchema } from '../lib/schema.js';
import { useTestDatabase } from './test-env.mjs';

const mode = process.argv[2];
let url;
if (mode === '--test') {
  url = useTestDatabase();
} else if (mode === '--deploy') {
  if (process.env.VERCEL_ENV !== 'production') {
    console.log('Not a production build: database left alone.');
    process.exit(0);
  }
  // Migrations need the direct (not pooled) connection.
  url = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING;
}
if (!url) {
  console.error('No database address for this mode.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000 });
try {
  await client.connect();
  const applied = await migrate(client);
  console.log(`Applied: ${applied.join(', ') || 'nothing new'}`);
  const contract = JSON.parse(await readFile(new URL('../contracts/pds-schema-v2.json', import.meta.url), 'utf8'));
  const problems = compareSchema(contract, await readSchema(client));
  const { rows } = await client.query('SHOW server_version');
  console.log(`Postgres ${rows[0].server_version}, contract differences: ${problems.length}`);
  for (const problem of problems) console.error(`- ${problem}`);
  if (problems.length) process.exitCode = 1;
} catch (error) {
  // The message of a connection error can contain the host name, so print the code only.
  console.error('Migration failed:', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

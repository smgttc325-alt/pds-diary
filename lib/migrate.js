import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

const directory = new URL('../db/migrations/', import.meta.url);

// Applies new migration files in order, each in its own transaction.
export async function migrate(client) {
  await client.query('SELECT pg_advisory_lock(60606)');
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz(3) NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT name, sha256 FROM schema_migrations');
    const done = new Map(rows.map((row) => [row.name, row.sha256]));
    const applied = [];
    for (const name of (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = (await readFile(new URL(name, directory), 'utf8')).replace(/\r\n/g, '\n');
      const sha256 = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== sha256) throw new Error(`Applied migration was edited: ${name}`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, sha256) VALUES ($1, $2)', [name, sha256]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock(60606)');
  }
}

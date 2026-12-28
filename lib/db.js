import pg from 'pg';

const { builtins, setTypeParser } = pg.types;

// Keep DATE columns as 'YYYY-MM-DD' text so no time zone can shift the day.
setTypeParser(builtins.DATE, (value) => value);

// Timestamps always leave the server as Seoul time with an explicit offset.
setTypeParser(builtins.TIMESTAMPTZ, (value) => {
  const iso = value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  const seoul = new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000);
  return seoul.toISOString().replace('Z', '+09:00');
});

let pool;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 10000,
    });
    pool.on('error', () => console.error('database pool error'));
  }
  return pool;
}

// Runs the callback on one connection inside one transaction.
export async function transaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// All reads of one answer see the same moment, so a value and its list cannot differ.
export const snapshot = (read) => transaction(async (client) => {
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  return read(client);
});

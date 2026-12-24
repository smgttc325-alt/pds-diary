import pg from 'pg';

// Keep DATE columns as 'YYYY-MM-DD' text so no time zone can shift the day.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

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

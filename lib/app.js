import { getPool, hasDatabase } from './db.js';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function health() {
  if (!hasDatabase()) return json(503, { database: 'not_configured' });
  const { rows } = await getPool().query(
    "SELECT to_char(now() AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS today",
  );
  return json(200, { database: 'connected', today: rows[0].today, timezone: 'Asia/Seoul' });
}

export async function handle(request) {
  const { pathname } = new URL(request.url);
  try {
    if (request.method === 'GET' && pathname === '/api/health') return await health();
    return json(404, { error: 'not_found' });
  } catch (error) {
    // Never send or log connection details, SQL or stack traces.
    console.error('request failed', error?.code ?? 'unknown');
    return json(500, { error: 'server_error' });
  }
}

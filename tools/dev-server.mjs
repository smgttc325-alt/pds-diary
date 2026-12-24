// Local server: same API code as the deployment, always on the TEST database.
import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env.local');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const target = (value) => {
  const url = new URL(value);
  return `${url.hostname.replace('-pooler', '')}:${url.port || 5432}${url.pathname}`;
};
const real = process.env.DATABASE_URL;
const test = process.env.TEST_DATABASE_URL;
if (real && test && target(real) === target(test)) {
  console.error('TEST_DATABASE_URL points at the real database. Refusing to start.');
  process.exit(1);
}
if (test) process.env.DATABASE_URL = test;
else delete process.env.DATABASE_URL;

const { handle } = await import('../lib/app.js');
const publicDir = path.join(root, 'public');
const port = Number(process.env.PORT) || 5506;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const response = await handle(new Request(url, {
        method: req.method,
        headers: req.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname);
    const file = path.join(publicDir, name);
    if (!file.startsWith(publicDir + path.sep)) throw new Error('outside public');
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': types[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    return res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));

// Loads .env.local and makes sure that only the TEST database can be used on this computer.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const target = (value) => {
  const url = new URL(value);
  return `${url.hostname.replace('-pooler', '')}:${url.port || 5432}${url.pathname}`;
};

let chosen;

// Checked once: afterwards DATABASE_URL is the test address itself.
export function useTestDatabase() {
  if (chosen) return chosen;
  const envFile = fileURLToPath(new URL('../.env.local', import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const real = process.env.DATABASE_URL;
  const test = process.env.TEST_DATABASE_URL;
  if (real && test && target(real) === target(test)) {
    console.error('TEST_DATABASE_URL points at the real database. Refusing to start.');
    process.exit(1);
  }
  if (test) process.env.DATABASE_URL = test;
  else delete process.env.DATABASE_URL;
  chosen = test;
  return test;
}

// Every test file gets its own empty database, only for automatic checks.
import { randomUUID } from 'node:crypto';
import { temporaryDatabase } from '../tools/temp-db.mjs';

const database = await temporaryDatabase('pds_auto');
process.env.DATABASE_URL = database.url;

const { handle } = await import('../lib/app.js');
const { getPool } = await import('../lib/db.js');
export const db = getPool();
export const uuid = randomUUID;
export { handle };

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
  await database.drop();
}

export async function newPlan() {
  return (await api('POST', '/api/plans', {
    title: '[시험] 계획', start_date: '2026-12-24', end_date: '2026-12-26', priority: 3,
    success_criteria: '끝', estimated_minutes: 300, idempotency_key: uuid(),
  })).body.plan;
}

export const todoInput = (extra) => ({
  title: '[시험] 할 일', due_date: '2027-01-05', priority: 2, estimated_minutes: 90,
  tags: ['보안', 'web'], idempotency_key: uuid(), ...extra,
});

export async function newTodo(plan, extra) {
  const { status, body } = await api('POST', `/api/plans/${plan.id}/todos`, todoInput(extra));
  if (status !== 201) throw new Error(JSON.stringify(body));
  return body.todo;
}

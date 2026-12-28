import { getPool, hasDatabase } from './db.js';
import { createExecution, deleteExecution, getRecords } from './executions.js';
import { exportAll } from './export.js';
import { json, readBody, UserError } from './http.js';
import { createPlan, deletePlan, getPlan, listPlans, updatePlan } from './plans.js';
import { createReview, getEvidence, getReview, listReviews } from './reviews.js';
import {
  completeTodo, createTodo, deleteTodo, getTodo, listTodos, reopenTodo, TODAY, updateTodo,
} from './todos.js';

async function health() {
  const { rows } = await getPool().query(
    `SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`,
  );
  return json(200, { database: 'connected', today: rows[0].today, timezone: 'Asia/Seoul' });
}

// The whole diary as one file to save.
async function download() {
  const file = await exportAll();
  const response = json(200, file, 2);
  response.headers.set('content-disposition', `attachment; filename="pds-diary-${file.exported_at.slice(0, 10)}.json"`);
  return response;
}

const routes = [
  ['GET', /^\/api\/health$/, health],
  ['GET', /^\/api\/plans$/, async () => json(200, await listPlans())],
  ['POST', /^\/api\/plans$/, async (request) => {
    const { plan, created } = await createPlan(await readBody(request));
    return json(created ? 201 : 200, { plan });
  }],
  ['GET', /^\/api\/plans\/(\d{1,9})$/, async (request, id) => json(200, await getPlan(id))],
  ['PUT', /^\/api\/plans\/(\d{1,9})$/, async (request, id) => json(200, await updatePlan(id, await readBody(request)))],
  ['DELETE', /^\/api\/plans\/(\d{1,9})$/, async (request, id) => json(200, await deletePlan(id))],
  ['GET', /^\/api\/plans\/(\d{1,9})\/todos$/, async (request, planId) => json(200, await listTodos(planId, new URL(request.url).searchParams))],
  ['POST', /^\/api\/plans\/(\d{1,9})\/todos$/, async (request, planId) => {
    const { todo, created } = await createTodo(planId, await readBody(request));
    return json(created ? 201 : 200, { todo });
  }],
  ['GET', /^\/api\/todos\/(\d{1,9})$/, async (request, id) => json(200, await getTodo(id))],
  ['PUT', /^\/api\/todos\/(\d{1,9})$/, async (request, id) => json(200, await updateTodo(id, await readBody(request)))],
  ['DELETE', /^\/api\/todos\/(\d{1,9})$/, async (request, id) => json(200, await deleteTodo(id))],
  ['POST', /^\/api\/todos\/(\d{1,9})\/complete$/, async (request, id) => json(200, await completeTodo(id, await readBody(request)))],
  ['POST', /^\/api\/todos\/(\d{1,9})\/reopen$/, async (request, id) => json(200, await reopenTodo(id, await readBody(request)))],
  ['GET', /^\/api\/todos\/(\d{1,9})\/records$/, async (request, todoId) => json(200, await getRecords(todoId))],
  ['POST', /^\/api\/todos\/(\d{1,9})\/executions$/, async (request, todoId) => {
    const { execution, created } = await createExecution(todoId, await readBody(request));
    return json(created ? 201 : 200, { execution });
  }],
  ['DELETE', /^\/api\/executions\/(\d{1,9})$/, async (request, id) => json(200, await deleteExecution(id))],
  ['GET', /^\/api\/export$/, download],
  ['GET', /^\/api\/reviews$/, async (request) => json(200, await listReviews(new URL(request.url).searchParams))],
  ['GET', /^\/api\/plans\/(\d{1,9})\/review$/, async (request, planId) => json(200, await getReview(planId))],
  ['GET', /^\/api\/plans\/(\d{1,9})\/review\/([a-z]+)$/, async (request, planId, name) => json(200, await getEvidence(planId, name))],
  ['POST', /^\/api\/plans\/(\d{1,9})\/reviews$/, async (request, planId) => {
    const { review, created } = await createReview(planId, await readBody(request));
    return json(created ? 201 : 200, { review });
  }],
];

export async function handle(request) {
  const { pathname } = new URL(request.url);
  try {
    if (!hasDatabase()) return json(503, { error: '데이터베이스가 아직 연결되지 않았습니다.' });
    for (const [method, pattern, run] of routes) {
      const match = request.method === method && pattern.exec(pathname);
      if (match) return await run(request, ...match.slice(1).map((part) => (/^\d+$/.test(part) ? Number(part) : part)));
    }
    return json(404, { error: '없는 주소입니다.' });
  } catch (error) {
    if (error instanceof UserError) return json(error.status, { error: error.message, field: error.field });
    // Never send or log connection details, SQL or stack traces.
    console.error('request failed', error?.code ?? 'unknown');
    return json(500, { error: '저장하거나 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' });
  }
}

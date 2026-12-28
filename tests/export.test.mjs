import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { api, close, db, handle, newPlan, newTodo, uuid } from './setup.mjs';
import { temporaryDatabase } from '../tools/temp-db.mjs';
import { compareExports, readExport, restore } from '../lib/export.js';

after(close);

const contract = JSON.parse(await readFile(new URL('../contracts/pds-schema-v2.json', import.meta.url), 'utf8'));
const NAMES = Object.keys(contract.tables);
const download = () => handle(new Request('http://test.local/api/export'));
const exported = async () => (await download()).json();
const copy = (value) => JSON.parse(JSON.stringify(value));

// Fills every table, with an edited plan, an undone completion, deleted rows and plans linked by an improvement.
async function fill() {
  const plan = await newPlan();
  await api('PUT', `/api/plans/${plan.id}`, {
    title: '[시험] 고친 계획', start_date: '2026-12-24', end_date: '2026-12-28', priority: 1,
    success_criteria: '끝', estimated_minutes: 200, reason: '"따옴표"와 \\ 그리고\n줄바꿈', base_revision_no: 1,
  });
  const todo = await newTodo(plan, { title: '<script>alert(1)</script>', due_date: null });
  const record = async (todoId) => (await api('POST', `/api/todos/${todoId}/executions`, {
    started_at: '2026-12-20T00:30:00+09:00', ended_at: '2026-12-20T02:00:00+09:00', actual_minutes: 80,
    blocker_reason: '막힘 😀', idempotency_key: uuid(),
  })).body.execution;
  await record(todo.id);
  await api('DELETE', `/api/executions/${(await record(todo.id)).id}`);
  const complete = async () => (await api('POST', `/api/todos/${todo.id}/complete`, { idempotency_key: uuid() })).body.todo;
  await api('POST', `/api/todos/${todo.id}/reopen`, { completion_id: (await complete()).completion_id });
  await complete();
  const gone = await newTodo(plan);
  await api('DELETE', `/api/todos/${gone.id}`);
  const { review } = (await api('POST', `/api/plans/${plan.id}/reviews`, { improvement: '여유를 둔다' })).body;
  const next = (await api('POST', '/api/plans', {
    title: '[시험] 다음', start_date: '2027-01-01', end_date: '2027-01-02', priority: 2, success_criteria: '끝',
    estimated_minutes: 60, source_review_id: review.id, idempotency_key: uuid(),
  })).body.plan;
  const removed = await newPlan();
  await api('DELETE', `/api/plans/${removed.id}`);
  return { plan, todo, gone, removed, next, review };
}

test('C36: one file holds every table, column and row, deleted and undone ones included', async () => {
  const { gone, removed } = await fill();
  const response = await download();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="pds-diary-\d{4}-\d\d-\d\d\.json"$/);
  const file = await response.json();
  assert.deepEqual([file.schema, file.schema_version, file.timezone], [contract.schema, contract.version, 'Asia/Seoul']);
  assert.match(file.exported_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+09:00$/);
  assert.ok(file.duration_unit.includes('분'));
  assert.deepEqual(Object.keys(file.tables).sort(), [...NAMES].sort());
  for (const name of NAMES) {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${name}`);
    assert.ok(rows[0].n > 0, name);
    assert.equal(file.tables[name].length, rows[0].n, name);
    for (const row of file.tables[name]) {
      assert.deepEqual(Object.keys(row).sort(), Object.keys(contract.tables[name].columns).sort(), name);
    }
  }
  assert.ok(file.tables.todos.find((row) => row.id === gone.id).deleted_at);
  assert.ok(file.tables.plans.find((row) => row.id === removed.id).deleted_at);
  assert.ok(file.tables.completions.some((row) => row.reopened_at) && file.tables.completions.some((row) => !row.reopened_at));
});

test('C35: the file has the same ids, dates, values and units as the screens', async () => {
  const { plan, todo } = await fill();
  const { tables } = await exported();
  // Compares every value that is both in the file and in the answer the screen uses.
  const same = (row, seen) => {
    const keys = Object.keys(seen).filter((key) => key in row);
    assert.ok(keys.length >= 6);
    assert.deepEqual(keys.map((key) => [key, row[key]]), keys.map((key) => [key, seen[key]]));
  };
  const screen = (await api('GET', `/api/plans/${plan.id}`)).body;
  same(tables.plans.find((row) => row.id === plan.id), screen.plan);
  screen.revisions.forEach((revision) => same(
    tables.plan_revisions.find((row) => row.plan_id === plan.id && row.revision_no === revision.revision_no), revision));
  const records = (await api('GET', `/api/todos/${todo.id}/records`)).body;
  records.executions.forEach((execution) => same(tables.executions.find((row) => row.id === execution.id), execution));
  assert.equal(tables.executions.find((row) => row.id === records.executions[0].id).started_at, '2026-12-20T00:30:00.000+09:00');
});

test('a backup restores into an empty database with nothing changed, and new rows get new ids', async () => {
  await fill();
  const file = await exported();
  const empty = await temporaryDatabase('pds_restore');
  try {
    await restore(empty.client, copy(file));
    const back = await readExport(empty.client);
    assert.deepEqual(back.tables, file.tables);
    const { rows } = await empty.client.query(
      "INSERT INTO reviews (plan_id, improvement) VALUES ($1, '새 줄') RETURNING id", [file.tables.plans[0].id]);
    assert.equal(rows[0].id, Math.max(...file.tables.reviews.map((row) => row.id)) + 1);
    await assert.rejects(restore(empty.client, copy(file)), /비어 있지 않/);
  } finally {
    await empty.drop();
  }
});

test('a wrong or damaged backup restores nothing at all', async () => {
  await fill();
  const file = await exported();
  const empty = await temporaryDatabase('pds_damaged');
  const count = async () => {
    let total = 0;
    for (const name of NAMES) total += (await empty.client.query(`SELECT count(*)::int AS n FROM ${name}`)).rows[0].n;
    return total;
  };
  try {
    await assert.rejects(restore(empty.client, { ...file, schema_version: 1 }), /백업 파일/);
    const missing = copy(file);
    delete missing.tables.reviews;
    await assert.rejects(restore(empty.client, missing), /백업 파일/);
    const damaged = copy(file);
    damaged.tables.completions.at(-1).todo_id = 999999;
    await assert.rejects(restore(empty.client, damaged));
    assert.equal(await count(), 0);
  } finally {
    await empty.drop();
  }
});

test('comparing two exports names every changed, missing and added row', async () => {
  await fill();
  const before = await exported();
  assert.deepEqual(compareExports(before, await exported()), { changed: [], missing: [], added: [] });
  const now = copy(before);
  now.tables.plans[0].title = '남이 바꿈';
  const [lost] = now.tables.todos.splice(1, 1);
  const [tag] = now.tables.todo_tags.splice(0, 1);
  now.tables.reviews.push({ ...now.tables.reviews[0], id: 777 });
  const found = compareExports(before, now);
  assert.deepEqual(found.changed, [{ table: 'plans', key: `${before.tables.plans[0].id}`, field: 'title', before: before.tables.plans[0].title, after: '남이 바꿈' }]);
  assert.deepEqual(found.missing, [{ table: 'todos', key: `${lost.id}` }, { table: 'todo_tags', key: `${tag.todo_id} ${tag.tag}` }]);
  assert.deepEqual(found.added, [{ table: 'reviews', key: '777' }]);
});

test('C58: when the database cannot be reached, neither the answer nor the log tells anything about it', async () => {
  const code = `const { handle } = await import('./lib/app.js');
    for (const path of ['/api/plans', '/api/export', '/api/health']) {
      const response = await handle(new Request('http://test.local' + path));
      console.log(response.status, await response.text());
    }
    process.exit(0);`;
  const output = await new Promise((resolve) => {
    execFile(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, DATABASE_URL: 'postgres://hidden-user:hidden-word@127.0.0.1:1/hidden-name' },
    }, (error, stdout, stderr) => resolve(stdout + stderr));
  });
  assert.equal(output.match(/^500 /gm)?.length, 3, output);
  assert.doesNotMatch(output, /hidden|127\.0\.0\.1|postgres|SELECT|node_modules|at .*\.js/i);
});

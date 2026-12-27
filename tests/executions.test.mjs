import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { api, close, db, newPlan, newTodo, uuid } from './setup.mjs';

after(close);

const input = (extra) => ({
  started_at: '2026-12-20T09:00:00+09:00', ended_at: '2026-12-20T11:00:00+09:00',
  actual_minutes: 100, blocker_reason: null, idempotency_key: uuid(), ...extra,
});
const save = (todo, extra) => api('POST', `/api/todos/${todo.id}/executions`, input(extra));
const record = async (todo, extra) => {
  const { status, body } = await save(todo, extra);
  assert.equal(status, 201, JSON.stringify(body));
  return body.execution;
};
const read = async (todo) => (await api('GET', `/api/todos/${todo.id}/records`)).body;
const listed = async (todo) => (await api('GET', `/api/plans/${todo.plan_id}/todos`)).body.todos.find((t) => t.id === todo.id);
const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

test('C23-C26: a record comes back with every value as entered, linked to its todo', async () => {
  const todo = await newTodo(await newPlan());
  // 00:30 in Seoul is still the day before in UTC.
  await record(todo, {
    started_at: '2026-12-20T00:30:00+09:00', ended_at: '2026-12-20T02:40:00+09:00',
    actual_minutes: 115, blocker_reason: ' 자료를 찾지 못함 ',
  });
  const { todo: owner, executions } = await read(todo);
  assert.equal(owner.id, todo.id);
  assert.equal(executions.length, 1);
  assert.equal(executions[0].todo_id, todo.id);
  assert.equal(executions[0].started_at, '2026-12-20T00:30:00.000+09:00');
  assert.equal(executions[0].ended_at, '2026-12-20T02:40:00.000+09:00');
  assert.equal(executions[0].actual_minutes, 115);
  assert.equal(executions[0].blocker_reason, '자료를 찾지 못함');
});

test('C27: saving and deleting a record changes no plan, revision, todo, tag or completion', async () => {
  const todo = await newTodo(await newPlan());
  const snapshot = async () => {
    const all = {};
    for (const table of ['plans', 'plan_revisions', 'todos', 'todo_tags', 'completions']) {
      all[table] = (await db.query(`SELECT to_jsonb(x) AS row FROM ${table} x ORDER BY to_jsonb(x)::text`)).rows;
    }
    return all;
  };
  const before = await snapshot();
  const { id } = await record(todo, { blocker_reason: '막힘' });
  assert.deepEqual(await snapshot(), before);
  assert.equal((await api('DELETE', `/api/executions/${id}`)).status, 200);
  assert.deepEqual(await snapshot(), before);
});

test('saving the same form twice at once keeps one record; two forms keep two', async () => {
  const todo = await newTodo(await newPlan());
  const key = uuid();
  const same = await Promise.all([save(todo, { idempotency_key: key }), save(todo, { idempotency_key: key })]);
  assert.deepEqual(same.map((a) => a.status).sort(), [200, 201]);
  assert.deepEqual(same[0].body.execution, same[1].body.execution);
  assert.equal((await read(todo)).executions.length, 1);
  await Promise.all([record(todo), record(todo)]);
  assert.equal((await read(todo)).executions.length, 3);
});

test('a key already used for another todo is refused, not answered with that record', async () => {
  const plan = await newPlan();
  const [a, b] = [await newTodo(plan), await newTodo(plan)];
  const key = uuid();
  await record(a, { idempotency_key: key });
  assert.equal((await save(b, { idempotency_key: key })).status, 409);
  assert.equal((await read(b)).executions.length, 0);
});

test('an empty or blank reason means not blocked', async () => {
  const todo = await newTodo(await newPlan());
  for (const blocker_reason of ['', ' \n ', null, undefined]) {
    assert.equal((await record(todo, { blocker_reason })).blocker_reason, null);
  }
  assert.equal((await listed(todo)).blocked, false);
  await record(todo, { blocker_reason: '환경 문제' });
  assert.equal((await listed(todo)).blocked, true);
});

test('a todo shows how many records it has and their total time, without deleted ones', async () => {
  const todo = await newTodo(await newPlan());
  const totals = async () => { const t = await listed(todo); return [t.execution_count, t.actual_minutes, t.blocked]; };
  assert.deepEqual(await totals(), [0, 0, false]);
  await record(todo, { actual_minutes: 30 });
  const wrong = await record(todo, { actual_minutes: 45, blocker_reason: '착각' });
  assert.deepEqual(await totals(), [2, 75, true]);
  assert.equal((await api('DELETE', `/api/executions/${wrong.id}`)).status, 200);
  assert.deepEqual(await totals(), [1, 30, false]);
  assert.equal((await read(todo)).executions.length, 1);
  assert.equal((await api('DELETE', `/api/executions/${wrong.id}`)).status, 404);
  const { rows } = await db.query('SELECT deleted_at, actual_minutes FROM executions WHERE id = $1', [wrong.id]);
  assert.ok(rows[0].deleted_at);
  assert.equal(rows[0].actual_minutes, 45);
});

test('records are listed by start time, not by the time they were saved', async () => {
  const todo = await newTodo(await newPlan());
  const on = (day) => record(todo, { started_at: `2026-12-${day}T09:00:00+09:00`, ended_at: `2026-12-${day}T11:00:00+09:00` });
  await on(22); await on(20); await on(21);
  assert.deepEqual((await read(todo)).executions.map((e) => e.started_at.slice(8, 10)), ['20', '21', '22']);
});

test('a record and a completion do not depend on each other', async () => {
  const todo = await newTodo(await newPlan());
  await record(todo);
  assert.equal((await listed(todo)).done, false);
  await api('POST', `/api/todos/${todo.id}/complete`, { idempotency_key: uuid() });
  await record(todo);
  const after = await listed(todo);
  assert.deepEqual([after.done, after.execution_count], [true, 2]);
});

test('C21: the completion history shows one record after two clicks and keeps an undone one', async () => {
  const todo = await newTodo(await newPlan());
  const complete = (key) => api('POST', `/api/todos/${todo.id}/complete`, { idempotency_key: key });
  const key = uuid();
  await Promise.all([complete(key), complete(key), complete(uuid())]);
  const [first, ...rest] = (await read(todo)).completions;
  assert.equal(rest.length, 0);
  assert.equal(first.reopened_at, null);
  await api('POST', `/api/todos/${todo.id}/reopen`, { completion_id: first.id });
  await complete(uuid());
  const history = (await read(todo)).completions;
  assert.deepEqual(history.map((c) => c.reopened_at !== null), [true, false]);
  assert.equal(history[0].id, first.id);
});

test('wrong values are refused with the field name and nothing is saved', async () => {
  const todo = await newTodo(await newPlan());
  const before = await count('executions');
  const soon = new Date(Date.now() + (9 * 60 + 30) * 60_000).toISOString().slice(0, 19);
  const cases = [
    [{ started_at: '' }, 'started_at'], [{ started_at: undefined }, 'started_at'],
    [{ started_at: '2026-12-20T09:00' }, 'started_at'], [{ started_at: '2026-12-20T09:00:00Z' }, 'started_at'],
    [{ started_at: '2026-02-30T09:00:00+09:00' }, 'started_at'], [{ started_at: '2026-12-20T24:00:00+09:00' }, 'started_at'],
    [{ ended_at: '2026-12-20T25:00:00+09:00' }, 'ended_at'],
    [{ ended_at: '2026-12-20T09:00:00+09:00' }, 'ended_at'], [{ ended_at: '2026-12-20T08:00:00+09:00' }, 'ended_at'],
    [{ ended_at: `${soon}+09:00` }, 'ended_at'],
    [{ actual_minutes: 0 }, 'actual_minutes'], [{ actual_minutes: 121 }, 'actual_minutes'], [{ actual_minutes: '60' }, 'actual_minutes'],
    [{ blocker_reason: 'a'.repeat(501) }, 'blocker_reason'], [{ blocker_reason: 'a\0' }, 'blocker_reason'], [{ blocker_reason: 1 }, 'blocker_reason'],
    [{ idempotency_key: 'x' }, undefined],
  ];
  for (const [extra, field] of cases) {
    const { status, body } = await save(todo, extra);
    assert.equal(status, 400, JSON.stringify(extra));
    assert.equal(body.field, field, JSON.stringify(extra));
  }
  assert.equal(await count('executions'), before);
  assert.equal((await save(todo, { actual_minutes: 120 })).status, 201);
});

test('records of a deleted todo or plan cannot be read or changed', async () => {
  const plan = await newPlan();
  const todo = await newTodo(plan);
  const other = await newTodo(plan);
  const [a, b] = [await record(todo), await record(other)];
  await api('DELETE', `/api/todos/${todo.id}`);
  assert.equal((await api('GET', `/api/todos/${todo.id}/records`)).status, 404);
  assert.equal((await save(todo)).status, 404);
  assert.equal((await api('DELETE', `/api/executions/${a.id}`)).status, 404);
  await api('DELETE', `/api/plans/${plan.id}`);
  assert.equal((await api('GET', `/api/todos/${other.id}/records`)).status, 404);
  assert.equal((await save(other)).status, 404);
  assert.equal((await api('DELETE', `/api/executions/${b.id}`)).status, 404);
});

test('script text in a reason is stored and returned unchanged', async () => {
  const todo = await newTodo(await newPlan());
  await record(todo, { blocker_reason: '<img src=x onerror=alert(1)>' });
  assert.equal((await read(todo)).executions[0].blocker_reason, '<img src=x onerror=alert(1)>');
});

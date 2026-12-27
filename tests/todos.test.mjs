import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { api, close, db, uuid } from './setup.mjs';
import { TODAY } from '../lib/todos.js';

after(close);

const seoulDay = (offset) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
  .format(Date.now() + offset * 24 * 60 * 60 * 1000);
const newPlan = async () => (await api('POST', '/api/plans', {
  title: '[시험] 계획', start_date: '2026-12-24', end_date: '2026-12-26', priority: 3,
  success_criteria: '끝', estimated_minutes: 300, idempotency_key: uuid(),
})).body.plan;
const input = (extra) => ({
  title: '[시험] 할 일', due_date: '2027-01-05', priority: 2, estimated_minutes: 90,
  tags: ['보안', 'web'], idempotency_key: uuid(), ...extra,
});
const add = async (plan, extra) => {
  const { status, body } = await api('POST', `/api/plans/${plan.id}/todos`, input(extra));
  assert.equal(status, 201, JSON.stringify(body));
  return body.todo;
};
const list = async (plan, query = '') => (await api('GET', `/api/plans/${plan.id}/todos${query}`)).body;
const titles = async (plan, query) => (await list(plan, query)).todos.map((t) => t.title);
const complete = (todo, key = uuid()) => api('POST', `/api/todos/${todo.id}/complete`, { idempotency_key: key });
const reopen = (todo, completionId) => api('POST', `/api/todos/${todo.id}/reopen`, { completion_id: completionId });
const completions = async (todo) => (await db.query('SELECT * FROM completions WHERE todo_id = $1 ORDER BY id', [todo.id])).rows;

test('C09, C14-C17: a new todo comes back with every value as entered', async () => {
  const plan = await newPlan();
  const { id } = await add(plan, { title: ' 요약 쓰기 ', tags: [' web ', '보안', 'web'] });
  const { status, body: { todo } } = await api('GET', `/api/todos/${id}`);
  assert.equal(status, 200);
  assert.equal(todo.plan_id, plan.id);
  assert.equal(todo.title, '요약 쓰기');
  assert.equal(todo.due_date, '2027-01-05');
  assert.equal(todo.priority, 2);
  assert.equal(todo.estimated_minutes, 90);
  assert.deepEqual(todo.tags, ['web', '보안']);
  assert.equal(todo.done, false);
  assert.match(todo.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+09:00$/);
  assert.deepEqual((await list(plan)).todos, [todo]);
});

test('a todo can have no due date and no tags', async () => {
  const todo = await add(await newPlan(), { due_date: null, tags: [] });
  assert.equal(todo.due_date, null);
  assert.deepEqual(todo.tags, []);
  assert.equal(todo.overdue, false);
});

test('sending the same new todo twice at once saves one todo', async () => {
  const plan = await newPlan();
  const sent = input();
  const answers = await Promise.all([1, 2].map(() => api('POST', `/api/plans/${plan.id}/todos`, sent)));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 201]);
  assert.deepEqual(answers[0].body.todo, answers[1].body.todo);
  assert.equal((await list(plan)).todos.length, 1);
});

test('C10: editing replaces the values, keeps the id and leaves the plan alone', async () => {
  const plan = await newPlan();
  const before = (await api('GET', `/api/plans/${plan.id}`)).body;
  const { id } = await add(plan);
  const change = { title: '[시험] 고침', due_date: null, priority: 3, estimated_minutes: 45, tags: ['new'] };
  assert.equal((await api('PUT', `/api/todos/${id}`, change)).status, 200);
  const { todos } = await list(plan);
  assert.equal(todos.length, 1);
  assert.equal(todos[0].id, id);
  assert.equal(todos[0].title, '[시험] 고침');
  assert.equal(todos[0].due_date, null);
  assert.equal(todos[0].priority, 3);
  assert.equal(todos[0].estimated_minutes, 45);
  assert.deepEqual(todos[0].tags, ['new']);
  assert.deepEqual((await api('GET', `/api/plans/${plan.id}`)).body, before);
});

test('C11, C12: a todo can be completed, undone and completed again', async () => {
  const todo = await add(await newPlan());
  const first = (await complete(todo)).body.todo;
  assert.equal(first.done, true);
  assert.ok(Math.abs(Date.parse(first.completed_at) - Date.now()) < 60_000);
  const undone = (await reopen(todo, first.completion_id)).body.todo;
  assert.equal(undone.done, false);
  assert.equal(undone.completed_at, null);
  const second = (await complete(todo)).body.todo;
  assert.equal(second.done, true);
  assert.notEqual(second.completion_id, first.completion_id);
  assert.deepEqual((await completions(todo)).map((c) => c.reopened_at !== null), [true, false]);
});

test('two completions at once leave one record, with the same key and with different keys', async () => {
  const plan = await newPlan();
  const same = uuid();
  for (const keys of [[same, same], [uuid(), uuid()]]) {
    const todo = await add(plan);
    const answers = await Promise.all(keys.map((key) => complete(todo, key)));
    assert.deepEqual(answers.map((a) => [a.status, a.body.todo.done]), [[200, true], [200, true]]);
    assert.equal((await completions(todo)).length, 1);
  }
});

test('repeating an old undo does not undo a newer completion', async () => {
  const todo = await add(await newPlan());
  const old = (await complete(todo)).body.todo.completion_id;
  await reopen(todo, old);
  await complete(todo);
  const { status, body } = await reopen(todo, old);
  assert.equal(status, 200);
  assert.equal(body.todo.done, true);
});

test('an undo cannot touch the completion of another todo', async () => {
  const plan = await newPlan();
  const [a, b] = [await add(plan), await add(plan)];
  const { completion_id: id } = (await complete(a)).body.todo;
  await reopen(b, id);
  assert.equal((await api('GET', `/api/todos/${a.id}`)).body.todo.done, true);
});

test('C13: a deleted todo leaves the list, refuses changes and stays in the database', async () => {
  const plan = await newPlan();
  const kept = await add(plan);
  const todo = await add(plan);
  assert.equal((await api('DELETE', `/api/todos/${todo.id}`)).status, 200);
  const { todos, total } = await list(plan);
  assert.deepEqual(todos.map((t) => t.id), [kept.id]);
  assert.equal(total, 1);
  assert.equal((await api('GET', `/api/todos/${todo.id}`)).status, 404);
  assert.equal((await api('PUT', `/api/todos/${todo.id}`, input())).status, 404);
  assert.equal((await api('DELETE', `/api/todos/${todo.id}`)).status, 404);
  assert.equal((await complete(todo)).status, 404);
  assert.equal((await completions(todo)).length, 0);
  const { rows } = await db.query('SELECT deleted_at FROM todos WHERE id = $1', [todo.id]);
  assert.ok(rows[0].deleted_at);
});

test('the todos of a deleted plan cannot be read or changed', async () => {
  const plan = await newPlan();
  const todo = await add(plan);
  await api('DELETE', `/api/plans/${plan.id}`);
  assert.equal((await api('GET', `/api/plans/${plan.id}/todos`)).status, 404);
  assert.equal((await api('POST', `/api/plans/${plan.id}/todos`, input())).status, 404);
  assert.equal((await api('GET', `/api/todos/${todo.id}`)).status, 404);
  assert.equal((await api('PUT', `/api/todos/${todo.id}`, input())).status, 404);
  assert.equal((await api('DELETE', `/api/todos/${todo.id}`)).status, 404);
  assert.equal((await complete(todo)).status, 404);
});

test('wrong values are refused with the field name and nothing is saved', async () => {
  const plan = await newPlan();
  const cases = [
    [{ title: ' ' }, 'title'], [{ title: 'a'.repeat(201) }, 'title'],
    [{ due_date: '2027-02-30' }, 'due_date'], [{ due_date: undefined }, 'due_date'],
    [{ priority: 0 }, 'priority'], [{ estimated_minutes: 0 }, 'estimated_minutes'],
    [{ tags: 'web' }, 'tags'], [{ tags: [1] }, 'tags'], [{ tags: [' '] }, 'tags'], [{ tags: ['a\0'] }, 'tags'], [{ tags: ['a,b'] }, 'tags'],
    [{ tags: ['a'.repeat(31)] }, 'tags'], [{ tags: [...'abcdefghijk'] }, 'tags'],
    [{ idempotency_key: '' }, undefined],
  ];
  for (const [extra, field] of cases) {
    const { status, body } = await api('POST', `/api/plans/${plan.id}/todos`, input(extra));
    assert.equal(status, 400, JSON.stringify(extra));
    assert.equal(body.field, field);
  }
  assert.equal((await list(plan)).todos.length, 0);
});

test('C18: search looks in titles and tags, ignores case and takes % _ \\ literally', async () => {
  const plan = await newPlan();
  await add(plan, { title: '100% 정리', tags: [] });
  await add(plan, { title: '100점 정리', tags: ['a_b'] });
  await add(plan, { title: 'Dirty COW', tags: ['axb'] });
  await add(plan, { title: 'C:\\temp', tags: ['Race'] });
  const search = (q) => titles(plan, `?q=${encodeURIComponent(q)}`);
  assert.deepEqual(await search('정리'), ['100% 정리', '100점 정리']);
  assert.deepEqual(await search('100%'), ['100% 정리']);
  assert.deepEqual(await search('a_b'), ['100점 정리']);
  assert.deepEqual(await search('dirty cow'), ['Dirty COW']);
  assert.deepEqual(await search('race'), ['C:\\temp']);
  assert.deepEqual(await search('\\'), ['C:\\temp']);
  assert.deepEqual(await search("' OR 1=1 --"), []);
  assert.equal((await search('  ')).length, 4);
});

test('C19: every filter returns exactly the matching todos', async () => {
  const plan = await newPlan();
  const make = (title, extra) => add(plan, { title, tags: [], due_date: null, priority: 1, ...extra });
  await make('어제', { due_date: seoulDay(-1), priority: 3 });
  await make('오늘', { due_date: seoulDay(0), tags: ['web'] });
  await make('내일', { due_date: seoulDay(1), tags: ['webapp'] });
  await complete(await make('어제 완료', { due_date: seoulDay(-1), tags: ['web'] }));
  const blocked = await make('막힘');
  const cleared = await make('막힘 기록 삭제');
  const smooth = await make('막힘 없음');
  for (const [todo, reason, deleted] of [[blocked, '환경 문제', null], [blocked, '자료 없음', null], [cleared, '착각', new Date()], [smooth, null, null]]) {
    await db.query(
      `INSERT INTO executions (todo_id, started_at, ended_at, actual_minutes, blocker_reason, deleted_at, idempotency_key)
       VALUES ($1, now() - interval '1 hour', now(), 30, $2, $3, $4)`,
      [todo.id, reason, deleted, uuid()],
    );
  }
  assert.deepEqual(await titles(plan, '?status=done'), ['어제 완료']);
  assert.deepEqual(await titles(plan, '?status=open&sort=created'), ['어제', '오늘', '내일', '막힘', '막힘 기록 삭제', '막힘 없음']);
  assert.deepEqual(await titles(plan, '?priority=3'), ['어제']);
  assert.deepEqual(await titles(plan, '?tag=web&sort=created'), ['오늘', '어제 완료']);
  assert.deepEqual(await titles(plan, '?overdue=1'), ['어제']);
  assert.deepEqual(await titles(plan, '?blocked=1'), ['막힘']);
  const { todos, total, tags } = await list(plan, '?overdue=1');
  assert.equal(todos[0].overdue, true);
  assert.equal(total, 7);
  assert.deepEqual(tags, ['web', 'webapp']);
  assert.deepEqual((await list(plan)).todos.filter((t) => t.blocked).map((t) => t.title), ['막힘']);
});

test('search, filters and sorting work together, inside one plan only', async () => {
  const [plan, other] = [await newPlan(), await newPlan()];
  await add(other, { title: 'CVE 다른 계획', priority: 3, tags: ['web'] });
  await add(plan, { title: 'CVE 늦은 것', priority: 3, tags: ['web'], due_date: '2027-01-09' });
  await add(plan, { title: 'CVE 빠른 것', priority: 3, tags: ['web'], due_date: '2027-01-08' });
  await add(plan, { title: 'CVE 낮음', priority: 1, tags: ['web'] });
  await add(plan, { title: '정리', priority: 3, tags: ['web'] });
  await complete(await add(plan, { title: 'CVE 끝남', priority: 3, tags: ['web'] }));
  assert.deepEqual(
    await titles(plan, '?q=cve&status=open&priority=3&tag=web&sort=due'),
    ['CVE 빠른 것', 'CVE 늦은 것'],
  );
});

test('C20: the order follows the shown criteria, and ties always come back the same way', async () => {
  const plan = await newPlan();
  const make = (title, due, priority) => add(plan, { title, due_date: due, priority });
  await make('A', '2027-01-02', 1);
  await make('B', '2027-01-01', 1);
  await make('C', '2027-01-01', 3);
  await make('D', null, 3);
  await make('E', '2027-01-01', 3);
  const expected = {
    '': [['C', 'E', 'B', 'A', 'D'], '마감일 빠른 순 → 우선순위 높은 순 → 등록 순'],
    '?sort=due': [['C', 'E', 'B', 'A', 'D'], '마감일 빠른 순 → 우선순위 높은 순 → 등록 순'],
    '?sort=priority': [['C', 'E', 'D', 'B', 'A'], '우선순위 높은 순 → 마감일 빠른 순 → 등록 순'],
    '?sort=created': [['A', 'B', 'C', 'D', 'E'], '등록 순'],
  };
  for (const [query, [order, label]] of Object.entries(expected)) {
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await titles(plan, query), order, query);
    assert.equal((await list(plan, query)).sort.label, label);
  }
});

test('todos that tie on everything are ordered by id, not by their place on disk', async () => {
  const plan = await newPlan();
  for (const id of [900002, 900003, 900001]) {
    await db.query(
      `INSERT INTO todos (id, plan_id, title, priority, estimated_minutes, created_at, idempotency_key)
       VALUES ($1, $2, '같음', 2, 30, '2026-12-24T00:00:00Z', $3)`,
      [id, plan.id, uuid()],
    );
  }
  for (const sort of ['due', 'priority', 'created']) {
    assert.deepEqual((await list(plan, `?sort=${sort}`)).todos.map((t) => t.id), [900001, 900002, 900003], sort);
  }
});

test('unknown filter and sort values are refused instead of ignored', async () => {
  const plan = await newPlan();
  for (const query of ['?sort=title', '?sort=constructor', '?status=x', '?priority=4', '?priority=1;', '?overdue=yes', '?blocked=0', '?q=a%00b', `?q=${'a'.repeat(201)}`]) {
    assert.equal((await api('GET', `/api/plans/${plan.id}/todos${query}`)).status, 400, query);
  }
});

test('"today" is the Seoul date, also between 00:00 and 09:00 Seoul time', async () => {
  const today = async (instant) => (await db.query(
    `SELECT to_char(${TODAY.replace('now()', '$1::timestamptz')}, 'YYYY-MM-DD') AS day`, [instant],
  )).rows[0].day;
  assert.equal(await today('2026-12-27T14:59:59Z'), '2026-12-27');
  assert.equal(await today('2026-12-27T15:00:00Z'), '2026-12-28');
  assert.equal(await today('2026-12-27T23:30:00Z'), '2026-12-28');
});

test('script text in a title and a tag is stored and returned unchanged', async () => {
  const todo = await add(await newPlan(), { title: '<script>alert(1)</script>', tags: ['"><svg onload=alert(1)>'] });
  assert.equal(todo.title, '<script>alert(1)</script>');
  assert.deepEqual(todo.tags, ['"><svg onload=alert(1)>']);
});

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { api, close, db, newPlan, newTodo, uuid } from './setup.mjs';

after(close);

const ZERO = { planned: 0, completed: 0, overdue: 0, blocked: 0, estimated: 0, actual: 0, difference: 0 };
const METRICS = Object.keys(ZERO);
// A Seoul calendar date, counted from today.
const day = async (offset) => (await db.query(
  "SELECT to_char((now() AT TIME ZONE 'Asia/Seoul')::date + $1::int, 'YYYY-MM-DD') AS d", [offset])).rows[0].d;
const review = async (plan) => (await api('GET', `/api/plans/${plan.id}/review`)).body;
const evidence = async (plan, metric) => (await api('GET', `/api/plans/${plan.id}/review/${metric}`)).body;
const complete = async (todo, key = uuid()) => (await api('POST', `/api/todos/${todo.id}/complete`, { idempotency_key: key })).body.todo;
const work = async (todo, actual_minutes, blocker_reason = null) => {
  const { status, body } = await api('POST', `/api/todos/${todo.id}/executions`, {
    started_at: '2026-12-20T09:00:00+09:00', ended_at: '2026-12-20T17:00:00+09:00', actual_minutes, blocker_reason, idempotency_key: uuid(),
  });
  assert.equal(status, 201, JSON.stringify(body));
  return body.execution;
};
const improve = (plan, improvement) => api('POST', `/api/plans/${plan.id}/reviews`, { improvement });
const planInput = (extra) => ({
  title: '[시험] 다음 계획', start_date: '2027-01-04', end_date: '2027-01-08', priority: 2,
  success_criteria: '끝', estimated_minutes: 400, idempotency_key: uuid(), ...extra,
});

// Every boundary in one plan. The expected numbers below were added up by hand.
async function boundaryPlan() {
  const [yesterday, today, tomorrow] = [await day(-1), await day(0), await day(1)];
  const plan = await newPlan();
  const add = (title, due_date, estimated_minutes) => newTodo(plan, { title, due_date, estimated_minutes });
  const a = await add('어제 마감', yesterday, 30);
  await work(a, 40, '자료 없음');
  await work(a, 20, '환경 문제');
  const b = await add('오늘 마감', today, 45);
  await work(b, 50, '   ');
  const c = await add('내일 마감', tomorrow, 15);
  const wrong = await work(c, 99, '잘못 적음');
  await api('DELETE', `/api/executions/${wrong.id}`);
  const d = await add('어제 마감, 완료', yesterday, 60);
  await work(d, 45);
  await complete(d);
  const e = await add('어제 마감, 완료 취소', yesterday, 10);
  await api('POST', `/api/todos/${e.id}/reopen`, { completion_id: (await complete(e)).completion_id });
  await add('마감일 없음', null, 20);
  const g = await add('삭제함', yesterday, 500);
  await work(g, 300, '막힘');
  await complete(g);
  await api('DELETE', `/api/todos/${g.id}`);
  const other = await newTodo(await newPlan(), { title: '다른 계획', due_date: yesterday });
  await work(other, 70, '막힘');
  return plan;
}

test('C28-C32: every value matches the hand count at the boundaries', async () => {
  const { plan, totals, today } = await review(await boundaryPlan());
  assert.deepEqual(totals, {
    planned: 6, completed: 1, overdue: 2, blocked: 1, estimated: 180, actual: 155, difference: -25,
  });
  assert.equal(today, await day(0));
  assert.deepEqual([plan.start_date, plan.end_date, plan.estimated_minutes], ['2026-12-24', '2026-12-26', 300]);
});

test('C83: each value leads to exactly the records that made it', async () => {
  const plan = await boundaryPlan();
  const { totals } = await review(plan);
  const titles = async (metric) => (await evidence(plan, metric)).todos.map((t) => t.title);
  assert.deepEqual((await titles('planned')).sort(),
    ['내일 마감', '마감일 없음', '어제 마감', '어제 마감, 완료', '어제 마감, 완료 취소', '오늘 마감'].sort());
  assert.deepEqual(await titles('completed'), ['어제 마감, 완료']);
  assert.deepEqual((await titles('overdue')).sort(), ['어제 마감', '어제 마감, 완료 취소']);
  assert.deepEqual(await titles('blocked'), ['어제 마감']);
  for (const metric of METRICS) assert.equal((await evidence(plan, metric)).value, totals[metric], metric);

  const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
  const estimated = (await evidence(plan, 'estimated')).todos;
  assert.equal(sum(estimated, 'estimated_minutes'), 180);
  const actual = await evidence(plan, 'actual');
  assert.deepEqual(actual.executions.map((e) => e.actual_minutes).sort(), [20, 40, 45, 50]);
  assert.ok(actual.executions.every((e) => e.todo_title));
  const rows = (await evidence(plan, 'difference')).todos;
  assert.equal(sum(rows, 'actual_minutes') - sum(rows, 'estimated_minutes'), -25);
  const blocked = await evidence(plan, 'blocked');
  assert.deepEqual(blocked.executions.map((e) => e.blocker_reason).sort(), ['자료 없음', '환경 문제']);
  assert.ok(blocked.executions.every((e) => e.todo_id === blocked.todos[0].id));
});

test('C32: a plan without todos or records gives 0 for every value, never null', async () => {
  const empty = await newPlan();
  assert.deepEqual((await review(empty)).totals, ZERO);
  for (const metric of METRICS) {
    const { value, todos, executions } = await evidence(empty, metric);
    assert.deepEqual([value, todos, executions], [0, [], []], metric);
  }
  await newTodo(empty, { due_date: null, estimated_minutes: 25 });
  assert.deepEqual((await review(empty)).totals, { ...ZERO, planned: 1, estimated: 25, difference: -25 });
});

test('C22: two clicks on complete add one to the completed count', async () => {
  const plan = await newPlan();
  const [a, b] = [await newTodo(plan), await newTodo(plan)];
  const completed = async () => (await review(plan)).totals.completed;
  const key = uuid();
  await Promise.all([complete(a, key), complete(a, key)]);
  assert.equal(await completed(), 1);
  await Promise.all([complete(b), complete(b)]);
  assert.equal(await completed(), 2);
});

test('C33: an improvement is carried into the next plan and stays when that plan is edited', async () => {
  const plan = await newPlan();
  const saved = await improve(plan, ' 개념 공부 시간을 두 배로 잡는다 ');
  assert.equal(saved.status, 201);
  assert.equal(saved.body.review.improvement, '개념 공부 시간을 두 배로 잡는다');
  const { id } = saved.body.review;
  const created = await api('POST', '/api/plans', planInput({ source_review_id: id }));
  assert.equal(created.status, 201);
  const next = created.body.plan;

  const read = async () => (await api('GET', `/api/plans/${next.id}`)).body;
  const expected = { id, improvement: '개념 공부 시간을 두 배로 잡는다', plan_id: plan.id, plan_title: plan.title, plan_deleted: false };
  assert.deepEqual((await read()).source_review, expected);
  assert.equal((await read()).revisions[0].source_review_id, id);
  assert.deepEqual((await review(plan)).reviews.map((r) => [r.id, r.next_plans]), [[id, [{ id: next.id, title: next.title }]]]);

  await api('PUT', `/api/plans/${next.id}`, planInput({ estimated_minutes: 500, reason: '더 필요', base_revision_no: 1 }));
  const edited = await read();
  assert.deepEqual(edited.source_review, expected);
  assert.deepEqual(edited.revisions.map((r) => r.source_review_id), [id, id]);
  assert.equal((await api('GET', `/api/plans/${plan.id}`)).body.source_review, null);
});

test('saving the same improvement twice at once keeps one; a changed one is added and shown first', async () => {
  const plan = await newPlan();
  const answers = await Promise.all([improve(plan, '하나'), improve(plan, '하나')]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 201]);
  assert.deepEqual(answers[0].body.review, answers[1].body.review);
  await improve(plan, '둘');
  assert.deepEqual((await review(plan)).reviews.map((r) => r.improvement), ['둘', '하나']);
});

test('wrong improvements and wrong links are refused and nothing is saved', async () => {
  const plan = await newPlan();
  for (const improvement of ['', '  ', undefined, 5, 'a'.repeat(301), 'a\0']) {
    const { status, body } = await improve(plan, improvement);
    assert.deepEqual([status, body.field], [400, 'improvement'], JSON.stringify(improvement));
  }
  assert.deepEqual((await review(plan)).reviews, []);
  const count = async () => (await db.query('SELECT count(*)::int AS n FROM plans')).rows[0].n;
  const before = await count();
  for (const source_review_id of [999999, 0, '1', 1.5]) {
    assert.equal((await api('POST', '/api/plans', planInput({ source_review_id }))).status, 400, String(source_review_id));
  }
  assert.equal(await count(), before);
});

test('a deleted plan has no review; plans made from it keep the improvement', async () => {
  const plan = await newPlan();
  const { id } = (await improve(plan, '남는 개선점')).body.review;
  const next = (await api('POST', '/api/plans', planInput({ source_review_id: id }))).body.plan;
  await api('DELETE', `/api/plans/${plan.id}`);
  assert.equal((await api('GET', `/api/plans/${plan.id}/review`)).status, 404);
  assert.equal((await api('GET', `/api/plans/${plan.id}/review/planned`)).status, 404);
  assert.equal((await improve(plan, '새 개선점')).status, 404);
  assert.equal((await api('POST', '/api/plans', planInput({ source_review_id: id }))).status, 400);
  const { source_review: source } = (await api('GET', `/api/plans/${next.id}`)).body;
  assert.deepEqual([source.improvement, source.plan_deleted], ['남는 개선점', true]);
});

test('a deleted next plan is not shown under the improvement', async () => {
  const plan = await newPlan();
  const { id } = (await improve(plan, '개선점')).body.review;
  const next = (await api('POST', '/api/plans', planInput({ source_review_id: id }))).body.plan;
  await api('DELETE', `/api/plans/${next.id}`);
  assert.deepEqual((await review(plan)).reviews[0].next_plans, []);
});

test('an unknown value name is not found', async () => {
  const plan = await newPlan();
  for (const name of ['nothing', 'constructor', 'PLANNED']) {
    assert.equal((await api('GET', `/api/plans/${plan.id}/review/${name}`)).status, 404, name);
  }
});

test('a period picks the plans that overlap it and does not change their values', async () => {
  const make = async (start_date, end_date) => (await api('POST', '/api/plans', planInput({ start_date, end_date }))).body.plan;
  const [before, first, inside, last, later] = [
    await make('2031-03-01', '2031-03-09'), await make('2031-03-05', '2031-03-10'), await make('2031-03-12', '2031-03-13'),
    await make('2031-03-20', '2031-04-02'), await make('2031-03-21', '2031-03-22')];
  await newTodo(inside, { due_date: '2031-05-01', estimated_minutes: 35 });
  const search = async (query) => (await api('GET', `/api/reviews${query}`)).body;
  const { plans } = await search('?from=2031-03-10&to=2031-03-20');
  assert.deepEqual(plans.map((p) => p.id), [last.id, inside.id, first.id]);
  assert.deepEqual(plans[1].totals, (await review(inside)).totals);
  assert.deepEqual(plans[0].totals, ZERO);
  assert.deepEqual((await search('?from=2031-03-22')).plans.map((p) => p.id), [later.id, last.id]);
  const all = (await search('')).plans.map((p) => p.id);
  assert.ok([before, first, inside, last, later].every((p) => all.includes(p.id)));
  assert.equal((await api('GET', '/api/reviews?from=2031-02-30')).body.field, 'from');
  assert.equal((await api('GET', '/api/reviews?from=2031-03-02&to=2031-03-01')).body.field, 'to');
});

test('reading a review writes nothing, and script text comes back unchanged', async () => {
  const plan = await boundaryPlan();
  const text = '"><svg onload=alert(1)>';
  await improve(plan, text);
  const snapshot = async () => {
    const all = {};
    for (const table of ['plans', 'plan_revisions', 'todos', 'executions', 'completions', 'reviews']) {
      all[table] = (await db.query(`SELECT to_jsonb(x) AS row FROM ${table} x ORDER BY to_jsonb(x)::text`)).rows;
    }
    return all;
  };
  const before = await snapshot();
  assert.equal((await review(plan)).reviews[0].improvement, text);
  for (const metric of METRICS) await evidence(plan, metric);
  assert.deepEqual(await snapshot(), before);
});

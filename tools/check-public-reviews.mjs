// Checks card 4 on a deployed address. Works only inside new plans whose titles start with [시험].
import { call, check, removePlan } from './public-check.mjs';

const uuid = () => crypto.randomUUID();
const newPlan = async (title, extra) => (await call('POST', '/plans', {
  title, start_date: '2026-12-24', end_date: '2026-12-26', priority: 2,
  success_criteria: '회고 기능이 모두 된다', estimated_minutes: 60, idempotency_key: uuid(), ...extra,
})).body.plan;
const { today } = (await call('GET', '/health')).body;
const day = (offset) => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10);
const plan = await newPlan('[시험] 회고 확인');
const made = [plan.id];

const add = async (title, due_date, estimated_minutes) => (await call('POST', `/plans/${plan.id}/todos`, {
  title, due_date, priority: 2, tags: [], estimated_minutes, idempotency_key: uuid(),
})).body.todo;
const work = async (todo, actual_minutes, blocker_reason = null) => (await call('POST', `/todos/${todo.id}/executions`, {
  started_at: '2026-12-20T09:00:00+09:00', ended_at: '2026-12-20T17:00:00+09:00', actual_minutes, blocker_reason, idempotency_key: uuid(),
})).body.execution;
const complete = async (todo, key = uuid()) => (await call('POST', `/todos/${todo.id}/complete`, { idempotency_key: key })).body.todo;
const review = async () => (await call('GET', `/plans/${plan.id}/review`)).body;
const evidence = async (name) => (await call('GET', `/plans/${plan.id}/review/${name}`)).body;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

try {
  check('C32 할 일이 없는 계획은 일곱 값이 모두 0', Object.values((await review()).totals).every((value) => value === 0));

  const a = await add('어제 마감', day(-1), 30);
  const b = await add('오늘 마감', day(0), 45);
  const c = await add('내일 마감', day(1), 15);
  const d = await add('어제 마감, 완료', day(-1), 60);
  const e = await add('어제 마감, 완료 취소', day(-1), 10);
  await add('마감일 없음', null, 20);
  const g = await add('삭제함', day(-1), 500);
  await work(a, 40, '자료 없음');
  await work(a, 20, '환경 문제');
  await work(b, 50, '   ');
  await call('DELETE', `/executions/${(await work(c, 99, '잘못 적음')).id}`);
  await work(d, 45);
  await complete(d);
  await call('POST', `/todos/${e.id}/reopen`, { completion_id: (await complete(e)).completion_id });
  await work(g, 300, '막힘');
  await complete(g);
  await call('DELETE', `/todos/${g.id}`);

  // Added up by hand from the lines above.
  const expected = { planned: 6, completed: 1, overdue: 2, blocked: 1, estimated: 180, actual: 155, difference: -25 };
  const { totals } = await review();
  console.log(`     오늘(서울): ${today}`);
  console.log(`     기대값: ${JSON.stringify(expected)}`);
  console.log(`     집계값: ${JSON.stringify(totals)}`);
  check('C28~C32 일곱 값이 손으로 계산한 값과 같음', same(totals, expected));

  const lists = Object.fromEntries(await Promise.all(Object.keys(expected).map(async (name) => [name, await evidence(name)])));
  const counted = {
    planned: lists.planned.todos.length, completed: lists.completed.todos.length,
    overdue: lists.overdue.todos.length, blocked: lists.blocked.todos.length,
    estimated: sum(lists.estimated.todos, 'estimated_minutes'), actual: sum(lists.actual.executions, 'actual_minutes'),
    difference: sum(lists.difference.todos, 'actual_minutes') - sum(lists.difference.todos, 'estimated_minutes'),
  };
  console.log(`     근거 목록에서 다시 센 값: ${JSON.stringify(counted)}`);
  check('C83 값마다 근거 목록을 다시 세거나 더한 결과가 집계와 같음', same(counted, totals));
  check('C83 지연과 막힘의 근거가 맞는 기록임', same(lists.overdue.todos.map((t) => t.id).sort(), [a.id, e.id].sort())
    && same(lists.blocked.executions.map((x) => x.blocker_reason).sort(), ['자료 없음', '환경 문제']));

  const key = uuid();
  await Promise.all([complete(b, key), complete(b, key)]);
  const once = (await review()).totals.completed;
  await Promise.all([complete(c), complete(c)]);
  const again = (await review()).totals.completed;
  check(`C22 완료를 동시에 두 번 보내면 회고의 완료 수가 1만 늘어남: 1 → ${once} → ${again}`, once === 2 && again === 3);

  const line = '<img src=x onerror=alert(1)> 여유를 둔다';
  const saved = await Promise.all([1, 2].map(() => call('POST', `/plans/${plan.id}/reviews`, { improvement: line })));
  const { id } = saved[0].body.review;
  check('같은 개선점을 동시에 두 번 보내도 1건이고 글자 그대로 저장됨',
    saved[1].body.review.id === id && same((await review()).reviews.map((r) => r.improvement), [line]));
  const next = await newPlan('[시험] 다음 계획', { estimated_minutes: 90, source_review_id: id });
  made.push(next.id);
  const { source_review: source } = (await call('GET', `/plans/${next.id}`)).body;
  check('C33 새 계획에 개선점과 원래 회고가 연결되고, 회고에도 새 계획이 보임',
    source.improvement === line && source.plan_id === plan.id && (await review()).reviews[0].next_plans[0].id === next.id);

  const found = async (query) => (await call('GET', `/reviews${query}`)).body.plans.find((p) => p.id === plan.id);
  check('기간별 회고: 겹치는 기간에서만 나오고 값은 회고와 같음',
    same((await found('?from=2026-12-26&to=2026-12-26')).totals, (await review()).totals)
    && !await found('?from=2026-12-27') && !await found('?to=2026-12-23'));
} finally {
  for (const id of made.reverse()) await removePlan(id);
}

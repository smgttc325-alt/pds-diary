// Checks card 3 on a deployed address. Works only inside a new plan whose title starts with [시험].
import { call, check, removePlan } from './public-check.mjs';

const uuid = () => crypto.randomUUID();
const { plan } = (await call('POST', '/plans', {
  title: '[시험] 실행 기록 확인', start_date: '2026-12-24', end_date: '2026-12-26', priority: 2,
  success_criteria: '실행 기록 기능이 모두 된다', estimated_minutes: 60, idempotency_key: uuid(),
})).body;
const add = async (title) => (await call('POST', `/plans/${plan.id}/todos`, {
  title, due_date: null, priority: 2, tags: ['시험'], estimated_minutes: 30, idempotency_key: uuid(),
})).body.todo;
const records = async (todo) => (await call('GET', `/todos/${todo.id}/records`)).body;
const save = (todo, extra) => call('POST', `/todos/${todo.id}/executions`, {
  started_at: '2026-12-20T00:30:00+09:00', ended_at: '2026-12-20T02:40:00+09:00',
  actual_minutes: 115, blocker_reason: null, idempotency_key: uuid(), ...extra,
});
const complete = (todo, key) => call('POST', `/todos/${todo.id}/complete`, { idempotency_key: key });
const doneCount = async () => (await call('GET', `/plans/${plan.id}/todos?status=done`)).body.todos.length;
// Every value of the plan, its revisions and the todos, without the totals that are counted from the records.
const planned = async () => {
  const { todos } = (await call('GET', `/plans/${plan.id}/todos`)).body;
  return JSON.stringify([
    (await call('GET', `/plans/${plan.id}`)).body,
    todos.map(({ blocked, execution_count, actual_minutes, ...values }) => values),
  ]);
};

try {
  const [a, b, c] = [await add('A'), await add('B'), await add('C')];
  const before = await planned();
  const key = uuid();
  const reason = '<img src=x onerror=alert(1)>';
  const twice = await Promise.all([1, 2].map(() => save(a, { blocker_reason: reason, idempotency_key: key })));
  const { executions } = await records(a);
  check('같은 실행 기록을 동시에 두 번 보내도 1건', twice.every((t) => t.status < 300) && executions.length === 1);
  const [saved] = executions;
  check('C23~C26 시작, 종료, 실제 소요 시간, 막힘 사유가 입력한 값 그대로 할 일에 연결됨',
    saved.todo_id === a.id && saved.started_at === '2026-12-20T00:30:00.000+09:00'
    && saved.ended_at === '2026-12-20T02:40:00.000+09:00' && saved.actual_minutes === 115 && saved.blocker_reason === reason);
  check('C27 저장 전후로 계획, 수정 이력, 할 일의 값이 모두 같음', await planned() === before);

  await save(a, { actual_minutes: 5, blocker_reason: '  ' });
  const { todo, executions: two } = await records(a);
  check('한 할 일에 두 건을 남길 수 있고 시간이 더해짐. 공백뿐인 사유는 막힘이 아님',
    todo.execution_count === 2 && todo.actual_minutes === 120 && two[1].blocker_reason === null);
  await call('DELETE', `/executions/${saved.id}`);
  const left = (await records(a)).todo;
  check('삭제한 기록은 목록과 합계에서 빠짐', left.execution_count === 1 && left.actual_minutes === 5 && !left.blocked);
  const refused = await Promise.all([save(a, { actual_minutes: 131 }), save(a, { ended_at: '2026-12-20T00:30:00+09:00' })]);
  check('종료 − 시작보다 긴 시간, 시작보다 늦지 않은 종료는 거절', refused.every((r) => r.status === 400));

  for (const [name, todoItem, keys] of [['같은', b, [key, key]], ['다른', c, [uuid(), uuid()]]]) {
    const count = await doneCount();
    const answers = await Promise.all(keys.map((k) => complete(todoItem, k)));
    const { completions } = await records(todoItem);
    check(`C21, C22 ${name} 키로 동시에 두 번 완료: 완료 기록 ${completions.length}건, 완료 수 ${count} → ${await doneCount()}`,
      answers.every((r) => r.status === 200) && completions.length === 1 && await doneCount() === count + 1);
  }
} finally {
  await removePlan(plan.id);
}

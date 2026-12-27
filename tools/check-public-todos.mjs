// Checks card 2 on a deployed address. Works only inside a new plan whose title starts with [시험].
import { call, check, removePlan } from './public-check.mjs';

const uuid = () => crypto.randomUUID();
const { plan } = (await call('POST', '/plans', {
  title: '[시험] 할 일 확인', start_date: '2026-12-24', end_date: '2026-12-26', priority: 2,
  success_criteria: '할 일 기능이 모두 된다', estimated_minutes: 60, idempotency_key: uuid(),
})).body;
const todo = (title, due_date, priority, tags = [], estimated_minutes = 30) => ({
  title, due_date, priority, tags, estimated_minutes, idempotency_key: uuid(),
});
const add = async (...values) => (await call('POST', `/plans/${plan.id}/todos`, todo(...values))).body.todo;
const list = async (query = '') => (await call('GET', `/plans/${plan.id}/todos${query}`)).body;
const order = async (query) => (await list(query)).todos.map((t) => t.title).join(' ');
const same = (saved, sent) => ['title', 'due_date', 'priority', 'estimated_minutes'].every((f) => saved[f] === sent[f])
  && saved.tags.join() === sent.tags.join();

try {
  const sent = todo('<script>alert(1)</script>', '2099-01-05', 3, ['web', '보안'], 90);
  const twice = await Promise.all([1, 2].map(() => call('POST', `/plans/${plan.id}/todos`, sent)));
  const { id } = twice[0].body.todo;
  check('같은 할 일을 동시에 두 번 보내도 1건', twice[1].body.todo.id === id && (await list()).todos.length === 1);
  check('C09, C14~C17 입력한 값이 그대로 저장됨', same((await call('GET', `/todos/${id}`)).body.todo, sent));

  const change = { ...todo('고친 제목', null, 1, ['new'], 45) };
  const edited = (await call('PUT', `/todos/${id}`, change)).body.todo;
  check('C10 고친 값이 저장되고 할 일 번호는 그대로', edited.id === id && same((await list()).todos[0], change));

  const key = uuid();
  const done = await Promise.all([key, key, uuid()].map((k) => call('POST', `/todos/${id}/complete`, { idempotency_key: k })));
  const records = new Set(done.map((d) => d.body.todo.completion_id));
  check('C11 완료됨. 동시에 세 번 보내도 완료 기록은 1건', done.every((d) => d.body.todo.done) && records.size === 1);
  const undone = await call('POST', `/todos/${id}/reopen`, { completion_id: [...records][0] });
  check('C12 완료를 취소하면 다시 진행 중', undone.body.todo.done === false && await order('?status=open') === '고친 제목');

  await call('DELETE', `/todos/${id}`);
  check('C13 삭제하면 목록에서 사라짐', (await call('GET', `/todos/${id}`)).status === 404 && (await list()).total === 0);

  await add('A100%', '2099-01-02', 1, ['web']);
  await add('B', '2020-01-01', 1);
  await add('C', '2099-01-01', 3, ['a_b']);
  await add('D', null, 3);
  const e = await add('E', '2099-01-01', 3, ['webapp']);
  await call('POST', `/todos/${e.id}/complete`, { idempotency_key: uuid() });
  const found = async (query) => (await order(`?sort=created&${query}`));
  check('C18 제목과 태그를 검색하고 %와 _는 글자 그대로 찾음',
    await found('q=100%25') === 'A100%' && await found('q=a_b') === 'C' && await found('q=WEB') === 'A100% E');
  check('C19 상태, 우선순위, 태그, 지연으로 거름',
    await found('status=done') === 'E' && await found('priority=3') === 'C D E'
    && await found('tag=web') === 'A100%' && await found('overdue=1') === 'B'
    && await found('status=open&priority=3&q=c') === 'C');

  const expected = { due: 'B C E A100% D', priority: 'C E D B A100%', created: 'A100% B C D E' };
  let sorted = true;
  for (const [sort, titles] of Object.entries(expected)) {
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => order(`?sort=${sort}`)));
    sorted &&= answers.every((answer) => answer === titles);
    console.log(`     ${(await list(`?sort=${sort}`)).sort.label}: ${answers[0]}`);
  }
  check('C20 표시한 기준대로 정렬되고, 다섯 번 조회해도 순서가 같음', sorted);
} finally {
  await removePlan(plan.id);
}

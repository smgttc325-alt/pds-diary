// Checks card 1 on a deployed address. Works only inside a new plan whose title starts with [시험].
import { call, check, removePlan } from './public-check.mjs';

const fields = ['title', 'start_date', 'end_date', 'priority', 'success_criteria', 'estimated_minutes'];
const same = (a, b) => fields.every((f) => a[f] === b[f]);

const input = {
  title: '[시험] 공개 화면 확인', start_date: '2026-12-24', end_date: '2026-12-26', priority: 3,
  success_criteria: '값이 그대로 저장된다 <script>alert(1)</script>', estimated_minutes: 330,
  idempotency_key: crypto.randomUUID(),
};
const twice = await Promise.all([call('POST', '/plans', input), call('POST', '/plans', input)]);
const { id } = twice[0].body.plan;
try {
  check('같은 요청을 동시에 두 번 보내도 계획 1건', id === twice[1].body.plan.id);
  check('C04~C07 입력한 값이 그대로 저장됨', same((await call('GET', `/plans/${id}`)).body.plan, input));
  const change = { ...input, end_date: '2026-12-27', estimated_minutes: 480, reason: '하루 더 필요', base_revision_no: 1 };
  check('계획 수정', (await call('PUT', `/plans/${id}`, change)).status === 200);
  const { plan, revisions } = (await call('GET', `/plans/${id}`)).body;
  check('C08 수정 뒤에도 계획 번호가 같음', plan.id === id && same(plan, change));
  check('C08 1판이 최초 입력값 그대로', revisions.length === 2 && same(revisions[0], input));
} finally {
  await removePlan(id);
}

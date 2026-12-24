// Checks card 1 on a deployed address. Works only inside a new plan whose title starts with [시험].
const base = process.argv[2];
if (!base) { console.error('usage: node tools/check-public-plans.mjs https://...'); process.exit(1); }
const call = async (method, path, body) => {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed += 1; };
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
  await call('DELETE', `/plans/${id}`);
  const { plans } = (await call('GET', '/plans')).body;
  check('시험 계획을 삭제하고 목록에서 사라짐', !plans.some((p) => p.id === id));
}
process.exitCode = failed ? 1 : 0;

// Shared parts of the checks that run against a deployed address.
const base = process.argv[2];
if (!base) { console.error("usage: node tools/check-public-....mjs https://..."); process.exit(1); }

export async function call(method, path, body) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

export function check(name, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) process.exitCode = 1;
}

export async function removePlan(id) {
  await call('DELETE', `/plans/${id}`);
  const { plans } = (await call('GET', '/plans')).body;
  check('시험 계획을 삭제하고 목록에서 사라짐', !plans.some((p) => p.id === id));
}

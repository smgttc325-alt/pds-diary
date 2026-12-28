// node tools/scan-secrets.mjs https://...
// Looks for secret values in the browser code, the deployed files, the answers of the API and the whole Git history.
// Prints counts only, never what was found.
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base) { console.error('usage: node tools/scan-secrets.mjs https://...'); process.exit(1); }
const root = fileURLToPath(new URL('..', import.meta.url));

const PATTERNS = {
  // Addresses of this computer and the made-up name in the checks are not secrets.
  'DB 연결 문자열': /postgres(?:ql)?:\/\/[^\s:"'`]+:[^\s@"'`]+@(?!127\.0\.0\.1|localhost|db(?:-pooler)?\.test)[\w.-]+/gi,
  'Neon 주소': /[\w-]+\.[\w.-]*neon\.tech/gi,
  'Neon 비밀번호': /npg_[A-Za-z0-9]{8,}/g,
  '개인 키': /-----BEGIN [A-Z ]*PRIVATE KEY/g,
  '서비스 토큰': /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16}|vc[a-z]_[A-Za-z0-9]{20,})/g,
  '서명 토큰(JWT)': /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g,
};
const SAMPLES = [
  ['postgres://someone', ':word@ep-x.example.com/db'], ['ep-cool-name.ap-southeast-1.aws.neon', '.tech'], ['npg', '_a1b2c3d4e5f6'],
  ['-----BEGIN RSA PRIVATE', ' KEY'], ['ghp', `_${'a1'.repeat(18)}`], ['eyJhbGciOiJI', 'UzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl'],
].map((parts) => parts.join(''));

// The password of the test database on this computer is searched for as it is. The real one is not on this computer.
const env = await readFile(new URL('../.env.local', import.meta.url), 'utf8').catch(() => '');
const own = env.split(/\r?\n/).map((line) => line.replace(/^[A-Z_]+=/, '').replace(/^["']|["']$/g, ''))
  .filter((value) => value.startsWith('postgres')).flatMap((value) => [value, decodeURIComponent(new URL(value).password)])
  .filter((value) => value.length >= 8);

const count = (text) => Object.values(PATTERNS).reduce((total, pattern) => total + (text.match(pattern)?.length ?? 0), 0)
  + own.reduce((total, value) => total + text.split(value).length - 1, 0);
const report = (name, detail, found) => {
  console.log(`${found ? 'FAIL' : 'PASS'} ${name}: ${found}건 (${detail})`);
  if (found) process.exitCode = 1;
};

const missed = SAMPLES.filter((sample) => !count(sample)).length;
report('검색 자체 점검: 가짜 비밀값을 놓친 수', `가짜 ${SAMPLES.length}개로 시험`, missed);

const files = (await readdir(`${root}/public`, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/').split('/public/')[1]);
const local = await Promise.all(files.map((file) => readFile(`${root}/public/${file}`, 'utf8')));
report('브라우저 코드', `public/ 파일 ${files.length}개`, count(local.join('\n')));

const lf = (text) => text.replaceAll('\r\n', '\n');
const deployed = await Promise.all(files.map(async (file) => (await fetch(`${base}/${file}`)).text()));
report('배포된 파일', `같은 파일 ${files.length}개를 공개 주소에서 받음`, count(deployed.join('\n')));
report('배포된 파일이 소스와 다른 수', '내용 비교', deployed.filter((text, i) => lf(text) !== lf(local[i])).length);
const PRIVATE = ['.env', '.env.local', '.git/config', 'package.json', 'vercel.json', 'lib/db.js', 'api/index.js', 'tools/migrate.mjs', 'db/migrations/001_init.sql'];
const open = await Promise.all(PRIVATE.map(async (file) => (await fetch(`${base}/${file}`)).ok));
report('밖에서 열리는 서버 파일', `${PRIVATE.length}개 주소를 열어 봄`, open.filter(Boolean).length);

const { plans } = await (await fetch(`${base}/api/plans`)).json();
const paths = ['health', 'plans', 'reviews', 'export', 'nothing', 'plans/999999', 'reviews?from=x',
  ...plans.flatMap(({ id }) => [`plans/${id}`, `plans/${id}/todos`, `plans/${id}/review`, `plans/${id}/review/actual`])];
const wrong = [['POST', '{'], ['POST', '[]'], ['POST', '{"title":"\'; --"}'], ['POST', 'x'.repeat(30000)], ['PATCH', '{}']];
const answers = await Promise.all([
  ...paths.map((path) => fetch(`${base}/api/${path}`)),
  ...wrong.map(([method, body]) => fetch(`${base}/api/plans`, { method, body, headers: { 'content-type': 'application/json' } })),
]);
const texts = await Promise.all(answers.map(async (answer) => `${[...answer.headers].join('\n')}\n${await answer.text()}`));
report('네트워크 응답', `머리글과 본문 ${answers.length}개, 그중 오류 응답 ${answers.filter((a) => !a.ok).length}개`, count(texts.join('\n')));
report('오류 응답에 나온 SQL·스택·파일 경로', '같은 응답', texts.filter((text, i) => !answers[i].ok && /SELECT |INSERT |\.js:\d|node_modules|\/var\/task|ECONN/.test(text)).length);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1e9 });
report('Git 이력 전체', `git log -p --all, commit ${git('rev-list', '--all', '--count').trim()}개`, count(git('log', '-p', '--all', '--text')));
const names = new Set(git('log', '--all', '--name-only', '--format=').split('\n').filter(Boolean));
report('Git에 올라간 적 있는 환경변수 파일', '.env.example 제외', [...names].filter((name) => /(^|\/)\.env/.test(name) && !name.endsWith('.env.example')).length);

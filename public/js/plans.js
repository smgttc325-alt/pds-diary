import { api } from './api.js';
import { h } from './dom.js';
import { dateInput, durationField, field, priorityField, savingForm, totalMinutes } from './form.js';
import { dateTime, difference, minutes, period, PRIORITIES } from './format.js';
import { todoSection } from './todos.js';

// The plan values in display order: [label, how to show it].
const FIELDS = [
  ['제목', (p) => p.title],
  ['기간', period],
  ['우선순위', (p) => PRIORITIES[p.priority]],
  ['성공 기준', (p) => p.success_criteria],
  ['예상 시간', (p) => minutes(p.estimated_minutes)],
];

const valueList = (plan) => h('dl', { class: 'values' },
  FIELDS.map(([label, show]) => h('div', {}, h('dt', {}, label), h('dd', {}, show(plan)))));

export async function planList() {
  const { plans } = await api('GET', '/plans');
  return [
    h('div', { class: 'heading' },
      h('h1', {}, '계획'),
      h('div', { class: 'end' },
        h('a', { class: 'button', href: '#/reviews' }, '기간별 회고'),
        h('a', { class: 'button primary', href: '#/plans/new' }, '새 계획'))),
    plans.length
      ? h('ul', { class: 'cards' }, plans.map((plan) => h('li', {},
        h('a', { class: 'card', href: `#/plans/${plan.id}` },
          h('strong', {}, plan.title),
          h('span', {}, `${period(plan)} · 우선순위 ${PRIORITIES[plan.priority]} · 예상 ${minutes(plan.estimated_minutes)}`)))))
      : h('p', { class: 'empty' }, '아직 계획이 없습니다. 「새 계획」을 눌러 첫 계획을 세워 보세요.'),
    h('section', {},
      h('h2', {}, '내보내기'),
      h('p', { class: 'meta' }, '계획, 수정 이력, 할 일, 실행 기록, 완료 기록, 회고 전체를 JSON 파일 하나로 받습니다. 삭제하거나 취소한 기록도 표시와 함께 들어 있습니다.'),
      h('p', { class: 'meta' }, '로그인이 없어 링크를 아는 사람은 기록을 고치거나 지울 수도 있습니다. 가끔 받아서 보관해 두세요.'),
      h('p', {}, h('a', { class: 'button', href: '/api/export', download: true }, '전체 데이터 내보내기'))),
  ];
}

export async function planDetail(id, query) {
  const [{ plan, revisions, source_review: source }, todos] = await Promise.all([api('GET', `/plans/${id}`), todoSection(id, query)]);
  const carried = source && await carriedImprovement(plan, source);
  const message = h('p', { class: 'error', role: 'alert' });
  const remove = async (event) => {
    if (!confirm(`"${plan.title}" 계획을 삭제할까요? 목록에서 사라집니다.`)) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api('DELETE', `/plans/${id}`);
      location.hash = '#/';
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  };
  return [
    h('p', {}, h('a', { href: '#/' }, '← 계획 목록')),
    h('h1', {}, plan.title),
    h('p', { class: 'meta' }, `계획 번호 ${plan.id} · ${plan.current_revision_no}판 · 마지막 저장 ${dateTime(plan.updated_at)}`),
    ...(carried ? [carried] : []),
    valueList(plan),
    h('div', { class: 'actions' },
      h('a', { class: 'button primary', href: `#/plans/${id}/review` }, '회고 보기'),
      h('a', { class: 'button', href: `#/plans/${id}/edit` }, '계획 수정'),
      h('button', { type: 'button', class: 'button danger', onclick: remove }, '삭제')),
    message,
    todos,
    history(revisions),
  ];
}

// The improvement this plan was made from, next to the values of the plan it came from.
async function carriedImprovement(plan, source) {
  const line = h('p', {}, '지난 회고에서 가져온 개선점: ', h('b', {}, source.improvement));
  if (source.plan_deleted) return h('div', { class: 'improvement' }, line, h('p', { class: 'meta' }, '원래 계획은 삭제되었습니다.'));
  const [{ plan: before }, { totals }] = await Promise.all([
    api('GET', `/plans/${source.plan_id}`), api('GET', `/plans/${source.plan_id}/review`)]);
  return h('div', { class: 'improvement' }, line,
    h('p', {}, h('a', { href: `#/plans/${source.plan_id}/review` }, `원래 회고 보기: ${source.plan_title}`)),
    h('p', { class: 'meta' },
      `지난 결과: 할 일의 예상 합계 ${minutes(totals.estimated)}, 실제 합계 ${minutes(totals.actual)}, 차이 ${difference(totals.difference)}`),
    h('table', {},
      h('thead', {}, h('tr', {}, ['항목', '지난 계획', '이 계획'].map((name) => h('th', { scope: 'col' }, name)))),
      h('tbody', {}, FIELDS.map(([label, show]) => h('tr', {},
        h('th', { scope: 'row' }, label), h('td', {}, show(before)), h('td', {}, show(plan)))))));
}

function history(revisions) {
  const items = revisions.map((revision, index) => {
    const title = revision.revision_no === 1 ? '최초 계획 (1판)' : `${revision.revision_no}판`;
    const head = h('h3', {}, title, ' ', h('time', { datetime: revision.created_at }, dateTime(revision.created_at)));
    if (index === 0) return h('li', {}, head, valueList(revision));
    const before = revisions[index - 1];
    const changes = FIELDS.filter(([, show]) => show(before) !== show(revision));
    return h('li', {}, head,
      h('p', {}, h('b', {}, '수정 이유: '), revision.reason),
      h('table', {},
        h('thead', {}, h('tr', {}, ['항목', '바꾸기 전', '바꾼 뒤'].map((name) => h('th', { scope: 'col' }, name)))),
        h('tbody', {}, changes.map(([label, show]) => h('tr', {},
          h('th', { scope: 'row' }, label), h('td', {}, show(before)), h('td', {}, show(revision)))))),
      h('details', {}, h('summary', {}, `${revision.revision_no}판의 전체 값`), valueList(revision)));
  });
  return h('section', { class: 'history' },
    h('h2', {}, '수정 이력'),
    h('p', { class: 'meta' }, '계획을 고쳐도 최초 계획과 이전 판은 지워지지 않습니다. 시각은 서울 기준입니다.'),
    h('ol', {}, items));
}

// source is the improvement a new plan starts from: its number, the way back, and a box that shows it.
export async function planForm(id, source) {
  const plan = id ? (await api('GET', `/plans/${id}`)).plan : null;
  // Made once per form, so pressing save twice sends the same key.
  const key = crypto.randomUUID();
  return [
    source
      ? h('p', {}, h('a', { href: source.back }, '← 회고로 돌아가기'))
      : h('p', {}, h('a', { href: plan ? `#/plans/${id}` : '#/' }, plan ? '← 계획으로 돌아가기' : '← 계획 목록')),
    h('h1', {}, plan ? '계획 수정' : source ? '다음 계획' : '새 계획'),
    ...(source ? [source.box] : []),
    plan
      ? h('p', { class: 'meta' }, `저장하면 ${plan.current_revision_no + 1}판이 생기고, 최초 계획은 그대로 남습니다.`)
      : h('p', { class: 'meta' }, '기능을 시험하려면 제목을 "[시험]"으로 시작해 주세요.'),
    savingForm([
      field('title', '제목', h('input', { type: 'text', required: true, maxlength: 200, value: plan?.title ?? '' })),
      h('div', { class: 'pair' },
        field('start_date', '시작일', dateInput(plan?.start_date, { required: true })),
        field('end_date', '종료일', dateInput(plan?.end_date, { required: true }))),
      priorityField(plan?.priority),
      field('success_criteria', '성공 기준',
        h('textarea', { required: true, maxlength: 1000, rows: 3, value: plan?.success_criteria ?? '' }),
        '끝났는지 남이 봐도 알 수 있는 문장으로 적어 주세요. 예: "발표 자료 10쪽을 완성해 저장했다"'),
      durationField('예상 시간', plan?.estimated_minutes),
      plan && field('reason', '수정 이유', h('textarea', { required: true, maxlength: 500, rows: 2 }),
        '무엇 때문에 계획을 바꾸는지 적어 주세요. 이력에 남습니다.'),
    ], plan ? '새 판으로 저장' : '계획 저장', async (values) => {
      const body = {
        title: values.title,
        start_date: values.start_date,
        end_date: values.end_date,
        priority: Number(values.priority),
        success_criteria: values.success_criteria,
        estimated_minutes: totalMinutes(values),
        ...(plan ? { reason: values.reason, base_revision_no: plan.current_revision_no } : { idempotency_key: key, source_review_id: source?.id ?? null }),
      };
      const saved = plan ? await api('PUT', `/plans/${id}`, body) : await api('POST', '/plans', body);
      location.hash = `#/plans/${saved.plan.id}`;
    }),
  ];
}

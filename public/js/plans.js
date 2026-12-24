import { api } from './api.js';
import { h } from './dom.js';
import { dateTime, minutes, period, PRIORITIES } from './format.js';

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
      h('a', { class: 'button primary', href: '#/plans/new' }, '새 계획')),
    plans.length
      ? h('ul', { class: 'cards' }, plans.map((plan) => h('li', {},
        h('a', { class: 'card', href: `#/plans/${plan.id}` },
          h('strong', {}, plan.title),
          h('span', {}, `${period(plan)} · 우선순위 ${PRIORITIES[plan.priority]} · 예상 ${minutes(plan.estimated_minutes)}`)))))
      : h('p', { class: 'empty' }, '아직 계획이 없습니다. 「새 계획」을 눌러 첫 계획을 세워 보세요.'),
  ];
}

export async function planDetail(id) {
  const { plan, revisions } = await api('GET', `/plans/${id}`);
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
    valueList(plan),
    h('div', { class: 'actions' },
      h('a', { class: 'button primary', href: `#/plans/${id}/edit` }, '계획 수정'),
      h('button', { type: 'button', class: 'button danger', onclick: remove }, '삭제')),
    message,
    history(revisions),
  ];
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

export async function planForm(id) {
  const plan = id ? (await api('GET', `/plans/${id}`)).plan : null;
  // Made once per form, so pressing save twice sends the same key.
  const key = crypto.randomUUID();
  const field = (name, label, control, hint) => {
    control.id = `field-${name}`;
    control.name = name;
    if (hint) control.setAttribute('aria-describedby', `hint-${name}`);
    return h('div', { class: 'field' }, h('label', { for: control.id }, label), control,
      hint && h('p', { class: 'hint', id: `hint-${name}` }, hint));
  };
  const input = {
    title: h('input', { type: 'text', required: true, maxlength: 200, value: plan?.title ?? '' }),
    start_date: h('input', { type: 'date', required: true, min: '2000-01-01', max: '2099-12-31', value: plan?.start_date ?? '' }),
    end_date: h('input', { type: 'date', required: true, min: '2000-01-01', max: '2099-12-31', value: plan?.end_date ?? '' }),
    priority: h('select', {}, [3, 2, 1].map((p) => h('option', { value: String(p) }, PRIORITIES[p]))),
    success_criteria: h('textarea', { required: true, maxlength: 1000, rows: 3, value: plan?.success_criteria ?? '' }),
    hours: h('input', { type: 'number', min: 0, max: 1666, step: 1, inputmode: 'numeric', value: plan ? String(Math.floor(plan.estimated_minutes / 60)) : '' }),
    minutes: h('input', { type: 'number', min: 0, max: 59, step: 1, inputmode: 'numeric', value: plan ? String(plan.estimated_minutes % 60) : '' }),
    reason: h('textarea', { required: true, maxlength: 500, rows: 2 }),
  };
  input.priority.value = String(plan?.priority ?? 2);
  const message = h('p', { class: 'error', role: 'alert' });
  const save = h('button', { type: 'submit', class: 'button primary' }, plan ? '새 판으로 저장' : '계획 저장');

  const submit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    message.textContent = '';
    const body = {
      title: input.title.value,
      start_date: input.start_date.value,
      end_date: input.end_date.value,
      priority: Number(input.priority.value),
      success_criteria: input.success_criteria.value,
      estimated_minutes: Number(input.hours.value) * 60 + Number(input.minutes.value),
      ...(plan ? { reason: input.reason.value, base_revision_no: plan.current_revision_no } : { idempotency_key: key }),
    };
    try {
      const saved = plan ? await api('PUT', `/plans/${id}`, body) : await api('POST', '/plans', body);
      location.hash = `#/plans/${saved.plan.id}`;
    } catch (error) {
      message.textContent = error.message;
      save.disabled = false;
      input[error.field === 'estimated_minutes' ? 'hours' : error.field]?.focus();
    }
  };

  return [
    h('p', {}, h('a', { href: plan ? `#/plans/${id}` : '#/' }, plan ? '← 계획으로 돌아가기' : '← 계획 목록')),
    h('h1', {}, plan ? '계획 수정' : '새 계획'),
    plan
      ? h('p', { class: 'meta' }, `저장하면 ${plan.current_revision_no + 1}판이 생기고, 최초 계획은 그대로 남습니다.`)
      : h('p', { class: 'meta' }, '기능을 시험하려면 제목을 "[시험]"으로 시작해 주세요.'),
    h('form', { onsubmit: submit },
      field('title', '제목', input.title),
      h('div', { class: 'pair' }, field('start_date', '시작일', input.start_date), field('end_date', '종료일', input.end_date)),
      field('priority', '우선순위', input.priority),
      field('success_criteria', '성공 기준', input.success_criteria,
        '끝났는지 남이 봐도 알 수 있는 문장으로 적어 주세요. 예: "발표 자료 10쪽을 완성해 저장했다"'),
      h('fieldset', {}, h('legend', {}, '예상 시간'),
        h('div', { class: 'pair' }, field('hours', '시간', input.hours), field('minutes', '분', input.minutes))),
      plan && field('reason', '수정 이유', input.reason, '무엇 때문에 계획을 바꾸는지 적어 주세요. 이력에 남습니다.'),
      message,
      save),
  ];
}

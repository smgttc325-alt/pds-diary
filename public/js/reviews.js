import { api } from './api.js';
import { h } from './dom.js';
import { dateInput, field, savingForm } from './form.js';
import { dateTime, difference, minutes, period, PRIORITIES, timeRange } from './format.js';
import { planForm } from './plans.js';

const count = (total) => `${total}건`;

// The seven values: name in the address, label, how to show it, what it counts.
const METRICS = [
  ['planned', '계획 수', count, '이 계획에 속한 할 일 중 삭제하지 않은 것을 셉니다.'],
  ['completed', '완료 수', count, '삭제하지 않은 할 일 중 지금 완료 상태인 것을 셉니다.'],
  ['overdue', '지연 수', count, '완료하지 않았고 마감일이 서울 날짜로 오늘보다 앞선 할 일을 셉니다. 마감일이 오늘이거나 없으면 세지 않습니다.'],
  ['blocked', '막힘 수', count, '막힘 사유를 하나 이상 적은 할 일을 셉니다. 사유가 여러 건이어도 할 일 1건입니다.'],
  ['estimated', '예상 시간', minutes, '삭제하지 않은 할 일의 예상 시간을 더한 값입니다.'],
  ['actual', '실제 시간', minutes, '삭제하지 않은 할 일의 실행 기록에서 실제 소요 시간을 더한 값입니다.'],
  ['difference', '차이', difference, '실제 시간에서 예상 시간을 뺀 값입니다.'],
];

export async function reviewList(query = '') {
  const params = new URLSearchParams(query);
  const message = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {
    class: 'filters period',
    onsubmit: (event) => {
      event.preventDefault();
      const chosen = new URLSearchParams([...new FormData(form)].filter(([, value]) => value));
      location.hash = `#/reviews${String(chosen) && `?${chosen}`}`;
    },
  },
  h('label', {}, '이 날부터', dateInput(params.get('from'), { name: 'from' })),
  h('label', {}, '이 날까지', dateInput(params.get('to'), { name: 'to' })),
  h('div', { class: 'checks' }, h('button', { type: 'submit', class: 'button' }, '이 기간의 회고 보기'), h('a', { href: '#/reviews' }, '전체 기간')));
  let plans = null;
  try {
    ({ plans } = await api('GET', `/reviews${query}`));
  } catch (error) {
    message.textContent = error.message;
  }
  return [
    h('p', {}, h('a', { href: '#/' }, '← 계획 목록')),
    h('h1', {}, '기간별 회고'),
    h('p', { class: 'meta' }, '고른 기간과 하루라도 겹치는 계획을 보여 줍니다. 숫자는 계획마다 따로 셉니다.'),
    form,
    message,
    plans && (plans.length
      ? h('ul', { class: 'cards' }, plans.map((plan) => h('li', {},
        h('a', { class: 'card', href: `#/plans/${plan.id}/review` },
          h('strong', {}, plan.title),
          h('span', {}, period(plan)),
          h('span', {}, METRICS.slice(0, 4).map(([name, label, show]) => `${label} ${show(plan.totals[name])}`).join(' · ')),
          h('span', {}, METRICS.slice(4).map(([name, label, show]) => `${label} ${show(plan.totals[name])}`).join(' · '))))))
      : h('p', { class: 'empty' }, '이 기간에 걸친 계획이 없습니다.')),
  ].filter(Boolean);
}

export async function planReview(planId) {
  const load = () => api('GET', `/plans/${planId}/review`);
  const first = await load();
  const page = h('div', {});
  const draw = ({ plan, today, totals, reviews }) => {
    const open = totals.planned - totals.completed;
    page.replaceChildren(
      h('p', { class: 'meta' }, `${period(plan)} · 오늘 ${today} (서울)`),
      h('ul', { class: 'totals' }, METRICS.map(([name, label, show]) => h('li', {},
        h('a', { class: 'card', href: `#/plans/${planId}/review/${name}` },
          h('span', {}, label), h('strong', {}, show(totals[name])))))),
      h('p', { class: 'meta' }, '값을 누르면 그 값을 만든 기록으로 이동합니다. 계획 수는 이 계획에 넣은 할 일의 수입니다.'),
      h('p', { class: 'meta' }, `참고: 계획에 적은 예상 시간은 ${minutes(plan.estimated_minutes)}입니다. 위의 예상 시간은 할 일의 합계입니다.`),
      ...(open > 0 ? [h('p', { class: 'meta' }, `아직 완료하지 않은 할 일이 ${open}건 있어, 지금의 차이는 중간 값입니다.`)] : []),
      improvementSection(planId, reviews, async () => draw(await load())),
    );
  };
  draw(first);
  return [
    h('p', {}, h('a', { href: `#/plans/${planId}` }, '← 계획으로 돌아가기')),
    h('h1', {}, `회고: ${first.plan.title}`),
    page,
  ];
}

function improvementSection(planId, reviews, reload) {
  const [latest, ...older] = reviews;
  const form = savingForm([
    field('improvement', '개선점 한 줄', h('input', { type: 'text', required: true, maxlength: 300 }),
      '위의 숫자와 근거를 보고, 다음 계획에서 다르게 할 일을 한 가지만 적어 주세요.'),
  ], '개선점 저장', async ({ improvement }) => {
    await api('POST', `/plans/${planId}/reviews`, { improvement });
    await reload();
  });
  return h('section', {},
    h('h2', {}, '다음 계획에 반영할 개선점'),
    latest
      ? [improvementItem(latest),
        h('div', { class: 'actions' },
          h('a', { class: 'button primary', href: `#/plans/${planId}/review/next/${latest.id}` }, '이 개선점으로 다음 계획 만들기')),
        h('details', {}, h('summary', {}, '개선점을 다시 정하기'), form)]
      : form,
    older.length > 0 && h('details', {}, h('summary', {}, `이전에 적은 개선점 ${older.length}건`), older.map(improvementItem)));
}

const improvementItem = (review) => h('div', { class: 'improvement' },
  h('p', {}, h('b', {}, review.improvement)),
  h('p', { class: 'meta' }, `회고 번호 ${review.id} · 저장 ${dateTime(review.created_at)}`),
  ...review.next_plans.map((plan) => h('p', {}, '반영한 계획: ', h('a', { href: `#/plans/${plan.id}` }, plan.title))));

// The records behind one value. The heading repeats the value; the line above the list is added up from the list itself.
export async function evidence(planId, name) {
  const metric = METRICS.find(([key]) => key === name);
  if (!metric) throw new Error('없는 화면입니다.');
  const [, label, show, meaning] = metric;
  const { plan, today, value, todos, executions } = await api('GET', `/plans/${planId}/review/${name}`);
  const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
  const summary = {
    estimated: () => `할 일 ${count(todos.length)}의 예상 시간 합계 ${minutes(total(todos, 'estimated_minutes'))}`,
    actual: () => `실행 기록 ${count(executions.length)}의 실제 소요 시간 합계 ${minutes(total(executions, 'actual_minutes'))}`,
    difference: () => `실제 합계 ${total(todos, 'actual_minutes')}분 − 예상 합계 ${total(todos, 'estimated_minutes')}분`,
  }[name] ?? (() => `할 일 ${count(todos.length)}`);
  const lines = {
    completed: (todo) => `${dateTime(todo.completed_at)}에 완료 · 완료 기록 번호 ${todo.completion_id}`,
    overdue: (todo) => `마감 ${todo.due_date} · 오늘 ${today}`,
    estimated: (todo) => `예상 ${minutes(todo.estimated_minutes)}`,
  }[name] ?? ((todo) => `${todo.due_date ? `마감 ${todo.due_date}` : '마감일 없음'} · 우선순위 ${PRIORITIES[todo.priority]}`);
  const todoCard = (todo) => h('li', { class: 'card' },
    h('div', { class: 'title' }, h('a', { href: `#/todos/${todo.id}` }, todo.title),
      h('span', { class: todo.done ? 'badge done' : 'badge' }, todo.done ? '완료' : '진행 중')),
    h('p', { class: 'meta' }, lines(todo)),
    ...(name === 'blocked' ? executions.filter((execution) => execution.todo_id === todo.id).map((execution) => (
      h('p', { class: 'reason' }, h('b', {}, `${timeRange(execution.started_at, execution.ended_at)} 막힘 사유: `), execution.blocker_reason))) : []),
    h('p', { class: 'meta' }, `할 일 번호 ${todo.id}`));
  const executionCard = (execution) => h('li', { class: 'card' },
    h('strong', {}, timeRange(execution.started_at, execution.ended_at)),
    h('p', { class: 'meta' }, `실제 ${minutes(execution.actual_minutes)} · 실행 기록 번호 ${execution.id}`),
    h('p', { class: 'reason' }, '할 일: ', h('a', { href: `#/todos/${execution.todo_id}` }, execution.todo_title)));
  const rows = name === 'actual' ? executions : todos;
  const list = name === 'difference' ? differenceTable(todos, total)
    : h('ul', { class: 'cards' }, rows.map(name === 'actual' ? executionCard : todoCard));
  return [
    h('p', {}, h('a', { href: `#/plans/${planId}/review` }, '← 회고로 돌아가기')),
    h('h1', {}, `${label} ${show(value)}`),
    h('p', { class: 'meta' }, `계획: ${plan.title} · ${period(plan)}`),
    h('p', { class: 'meta' }, meaning),
    h('p', { role: 'status' }, h('b', {}, `아래 기록: ${summary()}`)),
    rows.length ? list : h('p', { class: 'empty' }, '이 값에 들어간 기록이 없습니다.'),
  ];
}

const differenceTable = (todos, total) => h('div', { class: 'card' }, h('table', {},
  h('thead', {}, h('tr', {}, ['할 일', '예상', '실제', '차이'].map((name) => h('th', { scope: 'col' }, name)))),
  h('tbody', {}, todos.map((todo) => h('tr', {},
    h('th', { scope: 'row' }, h('a', { href: `#/todos/${todo.id}` }, todo.title)),
    ...minuteCells(todo.estimated_minutes, todo.actual_minutes)))),
  h('tfoot', {}, h('tr', {}, h('th', { scope: 'row' }, '합계'),
    ...minuteCells(total(todos, 'estimated_minutes'), total(todos, 'actual_minutes'))))));

const minuteCells = (estimated, actual) => {
  const gap = actual - estimated;
  return [`${estimated}분`, `${actual}분`, `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${Math.abs(gap)}분`].map((text) => h('td', { class: 'number' }, text));
};

// A new plan that carries one improvement of this review.
export async function nextPlanForm(planId, reviewId) {
  const { plan, totals, reviews } = await api('GET', `/plans/${planId}/review`);
  const review = reviews.find(({ id }) => id === Number(reviewId));
  if (!review) throw new Error('개선점을 찾을 수 없습니다. 회고 화면에서 다시 시작해 주세요.');
  return planForm(null, {
    id: review.id,
    back: `#/plans/${planId}/review`,
    box: h('div', { class: 'improvement' },
      h('p', {}, '지난 회고에서 가져온 개선점: ', h('b', {}, review.improvement)),
      h('p', { class: 'meta' }, `지난 계획: ${plan.title} · ${period(plan)} · 예상 ${minutes(plan.estimated_minutes)}`),
      h('p', { class: 'meta' }, `지난 결과: ${METRICS.map(([name, label, show]) => `${label} ${show(totals[name])}`).join(' · ')}`),
      h('p', { class: 'meta' }, '이 개선점에 맞게 아래 값을 정해 주세요. 저장하면 새 계획에 개선점이 함께 보입니다.')),
  });
}

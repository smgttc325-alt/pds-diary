import { api } from './api.js';
import { h } from './dom.js';
import { actionButton, dateTimeInput, durationField, field, savingForm, totalMinutes } from './form.js';
import { dateTime, minutes, timeRange } from './format.js';
import { todoItem } from './todos.js';

const minutesBetween = (start, end) => Math.floor((Date.parse(end) - Date.parse(start)) / 60_000);

// One todo with the work recorded for it and its completion history.
export async function todoRecords(todoId) {
  const load = () => api('GET', `/todos/${todoId}/records`);
  const first = await load();
  const { plan } = await api('GET', `/plans/${first.todo.plan_id}`);
  const back = `#/plans/${plan.id}`;
  const page = h('div', {});
  const draw = ({ todo, executions, completions }) => {
    const history = h('div', {}, completionList(completions));
    const card = todoItem(todo, {
      recordsLink: false,
      onDelete: () => { location.hash = back; },
      onChange: async () => history.replaceChildren(...completionList((await load()).completions)),
    });
    page.replaceChildren(
      h('ul', { class: 'cards' }, card),
      h('section', { class: 'todos' },
        h('div', { class: 'heading' }, h('h2', {}, '실행 기록'),
          h('a', { class: 'button primary', href: `#/todos/${todoId}/executions/new` }, '실행 기록 추가')),
        executionList(todo, executions, async () => draw(await load()))),
      h('section', { class: 'todos' }, h('h2', {}, '완료 기록'), history),
    );
  };
  draw(first);
  return [
    h('p', {}, h('a', { href: back }, '← 계획으로 돌아가기')),
    h('h1', {}, '할 일의 기록'),
    h('p', { class: 'meta' }, `계획: ${plan.title}`),
    page,
  ];
}

function executionList(todo, executions, reload) {
  if (!executions.length) {
    return [h('p', { class: 'empty' }, '아직 실행 기록이 없습니다. 일을 마친 직후 「실행 기록 추가」를 눌러 적어 주세요.')];
  }
  return [
    h('p', { class: 'meta', role: 'status' },
      h('b', {}, `실행 기록 ${executions.length}건`),
      ` · 실제 ${minutes(todo.actual_minutes)} · 예상 ${minutes(todo.estimated_minutes)}`),
    h('ul', { class: 'cards' }, executions.map((execution) => executionItem(execution, reload))),
  ];
}

function executionItem(execution, reload) {
  const message = h('p', { class: 'error', role: 'alert' });
  const range = timeRange(execution.started_at, execution.ended_at);
  const remove = async () => {
    if (!confirm(`${range} 실행 기록을 삭제할까요? 시간 합계에서 빠집니다. 고치려면 삭제한 뒤 다시 적어 주세요.`)) return;
    await api('DELETE', `/executions/${execution.id}`);
    await reload();
  };
  return h('li', { class: 'card' },
    h('div', { class: 'title' }, h('strong', {}, range),
      execution.blocker_reason && h('span', { class: 'badge warn' }, '막힘')),
    h('p', { class: 'meta' },
      `실제 ${minutes(execution.actual_minutes)} · 시작부터 종료까지 ${minutes(minutesBetween(execution.started_at, execution.ended_at))}`),
    execution.blocker_reason && h('p', { class: 'reason' }, h('b', {}, '막힘 사유: '), execution.blocker_reason),
    h('p', { class: 'meta' }, `실행 기록 번호 ${execution.id} · 할 일 번호 ${execution.todo_id} · 저장 ${dateTime(execution.created_at)}`),
    h('div', { class: 'actions' }, h('div', { class: 'end' }, actionButton('삭제', 'danger', message, remove))),
    message);
}

function completionList(completions) {
  if (!completions.length) return [h('p', { class: 'empty' }, '아직 완료한 기록이 없습니다.')];
  const active = completions.filter((completion) => !completion.reopened_at).length;
  return [
    h('p', { class: 'meta', role: 'status' }, h('b', {}, `완료 기록 ${active}건`),
      completions.length > active && ` · 취소한 기록 ${completions.length - active}건`),
    h('ul', { class: 'cards' }, completions.map((completion) => h('li', { class: 'card' },
      h('strong', {}, `${dateTime(completion.completed_at)}에 완료`),
      completion.reopened_at && h('span', {}, `${dateTime(completion.reopened_at)}에 취소함`),
      h('p', { class: 'meta' }, `완료 기록 번호 ${completion.id}`)))),
  ];
}

export async function executionForm(todoId) {
  const { todo } = await api('GET', `/todos/${todoId}`);
  // Made once per form, so pressing save twice sends the same key.
  const key = crypto.randomUUID();
  const back = `#/todos/${todoId}`;
  const started = dateTimeInput();
  const ended = dateTimeInput();
  const span = h('p', { class: 'hint', role: 'status' });
  const duration = durationField('실제 소요 시간');
  const setNow = () => {
    ended.value = dateTime(new Date()).replace(' ', 'T');
    ended.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const form = savingForm([
    h('div', { class: 'pair' }, field('started_at', '시작 시각', started), field('ended_at', '종료 시각', ended)),
    h('p', {}, h('button', { type: 'button', class: 'button', onclick: setNow }, '종료 시각을 지금으로')),
    duration,
    span,
    field('blocker_reason', '막힘 사유', h('textarea', { maxlength: 500, rows: 3 }),
      '막힌 일이 없었으면 비워 두세요. 누구나 볼 수 있으니 다른 사람의 이름이나 서버 주소는 적지 마세요.'),
  ], '실행 기록 저장', async (values) => {
    await api('POST', `/todos/${todoId}/executions`, {
      // The inputs carry no time zone: they are always Seoul time.
      started_at: `${values.started_at}:00+09:00`,
      ended_at: `${values.ended_at}:00+09:00`,
      actual_minutes: totalMinutes(values),
      blocker_reason: values.blocker_reason,
      idempotency_key: key,
    });
    location.hash = back;
  });

  // Fills the time spent from start to end until the person writes their own number.
  let edited = false;
  form.addEventListener('input', ({ target }) => {
    if (target.name === 'hours' || target.name === 'minutes') edited = true;
    const total = minutesBetween(`${started.value}:00+09:00`, `${ended.value}:00+09:00`);
    span.textContent = total >= 1 ? `시작부터 종료까지 ${minutes(total)}입니다. 쉰 시간이 있으면 빼서 고쳐 주세요.` : '';
    if (edited || !(total >= 1)) return;
    form.elements.hours.value = String(Math.floor(total / 60));
    form.elements.minutes.value = String(total % 60);
  });
  return [
    h('p', {}, h('a', { href: back }, '← 할 일의 기록으로')),
    h('h1', {}, '실행 기록 추가'),
    h('p', { class: 'meta' }, `할 일: ${todo.title}`),
    h('p', { class: 'meta' }, '실제로 일한 시각을 서울 시간으로 적어 주세요. 저장해도 계획과 할 일의 값은 바뀌지 않습니다.'),
    form,
  ];
}

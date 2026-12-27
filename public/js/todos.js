import { api } from './api.js';
import { h } from './dom.js';
import { actionButton, dateInput, durationField, field, priorityField, savingForm, totalMinutes } from './form.js';
import { dateTime, minutes, PRIORITIES } from './format.js';

const SORTS = [['due', '마감일 빠른 순'], ['priority', '우선순위 높은 순'], ['created', '등록 순']];
const STATUSES = [['', '전체'], ['open', '진행 중'], ['done', '완료']];

const options = (list) => list.map(([value, label]) => h('option', { value }, label));

// The todos of one plan: search, filters, order and list. The address keeps the conditions.
export async function todoSection(planId, query = '') {
  const results = h('div', { class: 'results', tabindex: '-1' });
  const tagSelect = h('select', {});
  const control = (name, label, element) => h('label', {}, label, Object.assign(element, { name }));
  const check = (name, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, value: '1' }), label);
  const form = h('form', { class: 'filters', role: 'search', 'aria-label': '할 일 검색' },
    control('q', '검색 (제목, 태그)', h('input', { type: 'search', maxlength: 200 })),
    control('status', '상태', h('select', {}, options(STATUSES))),
    control('priority', '우선순위', h('select', {}, options([['', '전체'], ...[3, 2, 1].map((p) => [String(p), PRIORITIES[p]])]))),
    control('tag', '태그', tagSelect),
    control('sort', '정렬', h('select', {}, options(SORTS))),
    h('div', { class: 'checks' }, check('overdue', '지연만'), check('blocked', '막힘만'),
      h('button', { type: 'button', class: 'button', onclick: () => { fill(new URLSearchParams()); refresh(); } }, '조건 지우기')));

  const fillTags = (tags, chosen) => {
    const all = chosen && !tags.includes(chosen) ? [...tags, chosen] : tags;
    tagSelect.replaceChildren(...options([['', '전체'], ...all.map((tag) => [tag, tag])]));
    tagSelect.value = chosen;
  };
  const fill = (params) => {
    fillTags([], params.get('tag') ?? '');
    for (const name of ['q', 'status', 'priority']) form.elements[name].value = params.get(name) ?? '';
    for (const name of ['overdue', 'blocked']) form.elements[name].checked = params.get(name) === '1';
    form.elements.sort.value = params.get('sort') ?? 'due';
  };
  const conditions = () => {
    const params = new URLSearchParams(new FormData(form));
    if (params.get('sort') === 'due') params.delete('sort');
    for (const [name, value] of [...params]) if (!value.trim()) params.delete(name);
    return String(params) && `?${params}`;
  };

  let latest = 0;
  const load = async (search) => {
    const turn = ++latest;
    results.setAttribute('aria-busy', 'true');
    let content;
    try {
      const data = await api('GET', `/plans/${planId}/todos${search}`);
      if (turn !== latest) return;
      fillTags(data.tags, tagSelect.value);
      content = todoList(data, refresh);
    } catch (error) {
      content = [h('p', { class: 'error', role: 'alert' }, error.message)];
    }
    // A slower answer to an older search is dropped.
    if (turn !== latest) return;
    results.replaceChildren(...content);
    results.removeAttribute('aria-busy');
  };
  const refresh = async () => {
    clearTimeout(typing);
    // The person may have left this screen, or be leaving it, while the timer was running.
    if (!form.isConnected || location.hash.split('?')[0] !== `#/plans/${planId}`) return;
    const search = conditions();
    history.replaceState(null, '', `#/plans/${planId}${search}`);
    await load(search);
  };
  let typing;
  form.addEventListener('input', (event) => {
    clearTimeout(typing);
    typing = setTimeout(refresh, event.target.name === 'q' ? 300 : 0);
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); refresh(); });

  fill(new URLSearchParams(query));
  await load(query);
  return h('section', { class: 'todos' },
    h('div', { class: 'heading' }, h('h2', {}, '할 일'),
      h('a', { class: 'button primary', href: `#/plans/${planId}/todos/new` }, '할 일 추가')),
    form, results);
}

function todoList({ total, todos, sort }, refresh) {
  if (!total) return [h('p', { class: 'empty' }, '아직 할 일이 없습니다. 「할 일 추가」를 눌러 첫 할 일을 넣어 보세요.')];
  return [
    h('p', { class: 'meta', role: 'status' },
      h('b', {}, todos.length === total ? `할 일 ${total}건` : `할 일 ${total}건 중 ${todos.length}건`),
      ` · 정렬: ${sort.label}`),
    todos.length
      ? h('ul', { class: 'cards' }, todos.map((todo) => todoItem(todo, { onDelete: refresh })))
      : h('p', { class: 'empty' }, '조건에 맞는 할 일이 없습니다.'),
  ];
}

// onDelete runs after the todo is deleted, onChange after it is completed or undone.
export function todoItem(first, { onDelete, onChange, recordsLink = true }) {
  const item = h('li', { class: 'card', tabindex: '-1' });
  const draw = (todo) => {
    // Made when the button is drawn, so pressing it twice sends the same key.
    const key = crypto.randomUUID();
    const message = h('p', { class: 'error', role: 'alert' });
    const button = (label, style, action) => actionButton(label, style, message, action);
    // Redraws this todo where it is. If it left the list at once, a second click would hit the next todo.
    const send = (path, body) => async () => {
      draw((await api('POST', `/todos/${todo.id}/${path}`, body)).todo);
      item.focus({ preventScroll: true });
      // Whatever now lies under the pointer ignores the second click of a double click.
      const actions = item.querySelector('.actions');
      actions.inert = true;
      setTimeout(() => { actions.inert = false; }, 500);
      await onChange?.();
    };
    const remove = async () => {
      if (!confirm(`"${todo.title}" 할 일을 삭제할까요? 목록과 회고에서 빠집니다.`)) return;
      await api('DELETE', `/todos/${todo.id}`);
      const list = item.closest('.results');
      await onDelete();
      list?.focus({ preventScroll: true });
    };
    item.replaceChildren(
      h('div', { class: 'title' }, h('strong', {}, todo.title),
        h('span', { class: todo.done ? 'badge done' : 'badge' }, todo.done ? '완료' : '진행 중'),
        todo.overdue && h('span', { class: 'badge warn' }, '지연'),
        todo.blocked && h('span', { class: 'badge warn' }, '막힘')),
      h('p', { class: 'meta' },
        `${todo.due_date ? `마감 ${todo.due_date}` : '마감일 없음'} · 우선순위 ${PRIORITIES[todo.priority]} · 예상 ${minutes(todo.estimated_minutes)}`),
      ...(todo.tags.length ? [h('ul', { class: 'tags', 'aria-label': '태그' }, todo.tags.map((tag) => h('li', {}, tag)))] : []),
      ...(todo.execution_count ? [h('p', { class: 'meta' }, `실행 기록 ${todo.execution_count}건 · 실제 ${minutes(todo.actual_minutes)}`)] : []),
      h('p', { class: 'meta' }, `할 일 번호 ${todo.id} · 등록 ${dateTime(todo.created_at)}`),
      // 완료 and 완료 취소 sit at opposite ends, so a double click cannot press both.
      h('div', { class: 'actions' },
        todo.done
          ? h('span', { class: 'state' }, `${dateTime(todo.completed_at)}에 완료`)
          : button('완료', 'primary', send('complete', { idempotency_key: key })),
        recordsLink && h('a', { class: 'button', href: `#/todos/${todo.id}` }, '실행 기록'),
        h('div', { class: 'end' },
          todo.done && button('완료 취소', '', send('reopen', { completion_id: todo.completion_id })),
          h('a', { class: 'button', href: `#/todos/${todo.id}/edit` }, '수정'),
          button('삭제', 'danger', remove))),
      message,
    );
  };
  draw(first);
  return item;
}

export async function todoForm({ planId, todoId }) {
  const todo = todoId ? (await api('GET', `/todos/${todoId}`)).todo : null;
  const { plan } = await api('GET', `/plans/${todo?.plan_id ?? planId}`);
  // Made once per form, so pressing save twice sends the same key.
  const key = crypto.randomUUID();
  const back = `#/plans/${plan.id}`;
  return [
    h('p', {}, h('a', { href: back }, '← 계획으로 돌아가기')),
    h('h1', {}, todo ? '할 일 수정' : '할 일 추가'),
    h('p', { class: 'meta' }, `계획: ${plan.title}`),
    savingForm([
      field('title', '제목', h('input', { type: 'text', required: true, maxlength: 200, value: todo?.title ?? '' })),
      field('due_date', '마감일', dateInput(todo?.due_date), '정하지 않았으면 비워 두세요. 마감일이 없는 할 일은 지연으로 세지 않습니다.'),
      priorityField(todo?.priority),
      durationField('예상 시간', todo?.estimated_minutes),
      field('tags', '태그', h('input', { type: 'text', value: todo?.tags.join(', ') ?? '' }), '쉼표로 나눠 적어 주세요. 10개까지 붙일 수 있습니다. 예: 웹, 복습'),
    ], todo ? '수정 저장' : '할 일 저장', async (values) => {
      const body = {
        title: values.title,
        due_date: values.due_date || null,
        priority: Number(values.priority),
        estimated_minutes: totalMinutes(values),
        tags: values.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      };
      if (todo) await api('PUT', `/todos/${todo.id}`, body);
      else await api('POST', `/plans/${plan.id}/todos`, { ...body, idempotency_key: key });
      location.hash = back;
    }),
  ];
}

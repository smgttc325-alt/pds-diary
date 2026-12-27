import { h } from './dom.js';
import { planDetail, planForm, planList } from './plans.js';
import { executionForm, todoRecords } from './records.js';
import { evidence, nextPlanForm, planReview, reviewList } from './reviews.js';
import { todoForm } from './todos.js';

const view = document.getElementById('view');
const routes = [
  [/^#?\/?$/, planList],
  [/^#\/plans\/new$/, () => planForm()],
  [/^#\/plans\/(\d+)(\?.*)?$/, planDetail],
  [/^#\/plans\/(\d+)\/edit$/, (id) => planForm(id)],
  [/^#\/plans\/(\d+)\/todos\/new$/, (planId) => todoForm({ planId })],
  [/^#\/reviews(\?.*)?$/, reviewList],
  [/^#\/plans\/(\d+)\/review$/, planReview],
  [/^#\/plans\/(\d+)\/review\/([a-z]+)$/, evidence],
  [/^#\/plans\/(\d+)\/review\/next\/(\d+)$/, nextPlanForm],
  [/^#\/todos\/(\d+)$/, todoRecords],
  [/^#\/todos\/(\d+)\/executions\/new$/, executionForm],
  [/^#\/todos\/(\d+)\/edit$/, (todoId) => todoForm({ todoId })],
];

let latest = 0;

async function show() {
  const turn = ++latest;
  view.setAttribute('aria-busy', 'true');
  let content;
  try {
    const route = routes.find(([pattern]) => pattern.test(location.hash));
    if (!route) throw new Error('없는 화면입니다.');
    content = await route[1](...(route[0].exec(location.hash)?.slice(1) ?? []));
  } catch (error) {
    content = [
      h('p', { class: 'error', role: 'alert' }, error.message),
      h('button', { type: 'button', class: 'button', onclick: show }, '다시 시도'), ' ',
      h('a', { href: '#/' }, '계획 목록으로'),
    ];
  }
  // A slower answer for a screen the person has already left is dropped.
  if (turn !== latest) return;
  view.replaceChildren(...content);
  view.removeAttribute('aria-busy');
  scrollTo(0, 0);
}

addEventListener('hashchange', show);
show();

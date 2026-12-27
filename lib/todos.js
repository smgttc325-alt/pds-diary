import { getPool, transaction } from './db.js';
import { UserError } from './http.js';
import * as check from './validate.js';

// The one definition of "today": the calendar date in Seoul.
export const TODAY = "(now() AT TIME ZONE 'Asia/Seoul')::date";

// Todos that count: not deleted, in a plan that is not deleted. c is the completion that has not been undone.
export const FROM = `FROM todos t
  JOIN plans p ON p.id = t.plan_id AND p.deleted_at IS NULL
  LEFT JOIN completions c ON c.todo_id = t.id AND c.reopened_at IS NULL
  WHERE t.deleted_at IS NULL`;
export const DONE = '(c.id IS NOT NULL)';
export const OVERDUE = `(c.id IS NULL AND t.due_date IS NOT NULL AND t.due_date < ${TODAY})`;
// The records of work that count: not marked as deleted.
export const RECORDED = 'e.deleted_at IS NULL';
export const WITH_REASON = 'e.blocker_reason IS NOT NULL';
export const RECORDS = `FROM executions e WHERE e.todo_id = t.id AND ${RECORDED}`;
export const BLOCKED = `EXISTS (SELECT 1 ${RECORDS} AND ${WITH_REASON})`;

export const COLUMNS = `t.id, t.plan_id, t.title, t.due_date, t.priority, t.estimated_minutes,
  ARRAY(SELECT g.tag FROM todo_tags g WHERE g.todo_id = t.id ORDER BY g.tag COLLATE "C") AS tags,
  ${DONE} AS done, c.id AS completion_id, c.completed_at,
  ${OVERDUE} AS overdue, ${BLOCKED} AS blocked,
  (SELECT count(*)::int ${RECORDS}) AS execution_count,
  (SELECT coalesce(sum(e.actual_minutes), 0)::int ${RECORDS}) AS actual_minutes, t.created_at, t.updated_at`;

// The text on the screen and the ORDER BY come from the same parts, so they cannot differ.
const DUE = { label: '마감일 빠른 순', sql: 't.due_date ASC NULLS LAST' };
const PRIORITY = { label: '우선순위 높은 순', sql: 't.priority DESC' };
const CREATED = { label: '등록 순', sql: 't.created_at ASC, t.id ASC' };
const SORTS = new Map([
  ['due', [DUE, PRIORITY, CREATED]],
  ['priority', [PRIORITY, DUE, CREATED]],
  ['created', [CREATED]],
]);
export const orderBy = (sort) => SORTS.get(sort).map((part) => part.sql).join(', ');

const notFound = () => new UserError(404, '할 일을 찾을 수 없습니다. 삭제되었을 수 있습니다.');
const planNotFound = () => new UserError(404, '계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.');

function todoValues(body) {
  return {
    title: check.text(body, 'title', '제목', 200),
    due_date: body.due_date === null ? null : check.date(body, 'due_date', '마감일'),
    priority: check.priority(body),
    estimated_minutes: check.integer(body, 'estimated_minutes', '예상 시간(분)', 1, 100000),
    tags: check.tags(body),
  };
}

export async function readTodo(client, id) {
  const { rows } = await client.query(`SELECT ${COLUMNS} ${FROM} AND t.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

async function addTags(client, id, tags) {
  await client.query('INSERT INTO todo_tags (todo_id, tag) SELECT $1, unnest($2::text[])', [id, tags]);
}

// Turns the address parameters into SQL conditions. Unknown values are refused, never ignored.
function listOptions(params) {
  const conditions = [];
  const values = [];
  const add = (make, value) => { values.push(value); conditions.push(make(`$${values.length + 1}`)); };
  const choice = (name, allowed) => {
    const value = params.get(name);
    if (!value) return null;
    if (!allowed.includes(value)) throw new UserError(400, '검색 조건이 올바르지 않습니다. 조건을 지우고 다시 시도해 주세요.');
    return value;
  };

  const q = check.query(params, 'q', '검색어', 200);
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    add((p) => `(t.title ILIKE ${p} OR EXISTS (SELECT 1 FROM todo_tags g WHERE g.todo_id = t.id AND g.tag ILIKE ${p}))`, pattern);
  }
  const tag = check.query(params, 'tag', '태그', 30);
  if (tag) add((p) => `EXISTS (SELECT 1 FROM todo_tags g WHERE g.todo_id = t.id AND g.tag = ${p})`, tag);
  const priority = choice('priority', ['1', '2', '3']);
  if (priority) add((p) => `t.priority = ${p}`, Number(priority));
  const status = choice('status', ['open', 'done']);
  if (status) conditions.push(status === 'done' ? DONE : `NOT ${DONE}`);
  if (choice('overdue', ['1'])) conditions.push(OVERDUE);
  if (choice('blocked', ['1'])) conditions.push(BLOCKED);
  const sort = choice('sort', [...SORTS.keys()]) ?? 'due';
  return { where: conditions.map((c) => ` AND ${c}`).join(''), values, sort };
}

export async function listTodos(planId, params) {
  const { where, values, sort } = listOptions(params);
  const plan = await getPool().query(
    `SELECT (SELECT count(*)::int FROM todos t WHERE t.plan_id = p.id AND t.deleted_at IS NULL) AS total,
       ARRAY(SELECT g.tag FROM todo_tags g JOIN todos t ON t.id = g.todo_id
         WHERE t.plan_id = p.id AND t.deleted_at IS NULL GROUP BY g.tag ORDER BY g.tag COLLATE "C") AS tags
     FROM plans p WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [planId],
  );
  if (!plan.rows[0]) throw planNotFound();
  const { rows } = await getPool().query(
    `SELECT ${COLUMNS} ${FROM} AND t.plan_id = $1${where} ORDER BY ${orderBy(sort)}`,
    [planId, ...values],
  );
  return { ...plan.rows[0], sort: { value: sort, label: SORTS.get(sort).map((part) => part.label).join(' → ') }, todos: rows };
}

export async function getTodo(id) {
  return { todo: await readTodo(getPool(), id) };
}

export async function createTodo(planId, body) {
  const { tags, ...values } = todoValues(body);
  const key = check.idempotencyKey(body);
  return transaction(async (client) => {
    const plan = await client.query('SELECT id FROM plans WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [planId]);
    if (!plan.rows[0]) throw planNotFound();
    const { rows } = await client.query(
      `INSERT INTO todos (plan_id, title, due_date, priority, estimated_minutes, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
      [planId, values.title, values.due_date, values.priority, values.estimated_minutes, key],
    );
    if (rows[0]) {
      await addTags(client, rows[0].id, tags);
      return { todo: await readTodo(client, rows[0].id), created: true };
    }
    // The same form was sent twice: answer with the todo that is already there.
    const saved = await client.query('SELECT id FROM todos WHERE idempotency_key = $1', [key]);
    return { todo: await readTodo(client, saved.rows[0].id), created: false };
  });
}

export async function updateTodo(id, body) {
  const { tags, ...values } = todoValues(body);
  return transaction(async (client) => {
    await readTodo(client, id);
    const { rowCount } = await client.query(
      `UPDATE todos SET title = $2, due_date = $3, priority = $4, estimated_minutes = $5, updated_at = now()
       WHERE id = $1 AND deleted_at IS NULL`,
      [id, values.title, values.due_date, values.priority, values.estimated_minutes],
    );
    if (!rowCount) throw notFound();
    await client.query('DELETE FROM todo_tags WHERE todo_id = $1', [id]);
    await addTags(client, id, tags);
    return { todo: await readTodo(client, id) };
  });
}

// Marks the todo as deleted. Its row and records stay in the database.
export async function deleteTodo(id) {
  await readTodo(getPool(), id);
  const { rowCount } = await getPool().query(
    'UPDATE todos SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
    [id],
  );
  if (!rowCount) throw notFound();
  return { deleted: true };
}

// Completing and undoing are separate, so a double click can never complete and undo.
export async function completeTodo(id, body) {
  const key = check.idempotencyKey(body);
  return transaction(async (client) => {
    await readTodo(client, id);
    // A repeated request hits the key; a second click elsewhere hits the one-active-completion index.
    await client.query(
      `INSERT INTO completions (todo_id, idempotency_key)
       SELECT id, $2 FROM todos WHERE id = $1 AND deleted_at IS NULL FOR SHARE
       ON CONFLICT DO NOTHING`,
      [id, key],
    );
    return { todo: await readTodo(client, id) };
  });
}

// Undoes one named completion, so a late repeat cannot undo a newer one.
export async function reopenTodo(id, body) {
  const completionId = check.integer(body, 'completion_id', '완료 기록 번호', 1, 2_147_483_647);
  await readTodo(getPool(), id);
  await getPool().query(
    'UPDATE completions SET reopened_at = now() WHERE id = $1 AND todo_id = $2 AND reopened_at IS NULL',
    [completionId, id],
  );
  return { todo: await readTodo(getPool(), id) };
}

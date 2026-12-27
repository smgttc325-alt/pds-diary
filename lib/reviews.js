import { transaction } from './db.js';
import { UserError } from './http.js';
import {
  BLOCKED, COLUMNS, DONE, FROM, orderBy, OVERDUE, RECORDED, RECORDS, TODAY, WITH_REASON,
} from './todos.js';
import * as check from './validate.js';

// One entry per value of the review: how it is counted, and which records made it.
// The count and the list use the same condition, so a value always equals its list.
const sum = (sql) => `coalesce(sum(${sql}), 0)::int`;
const ACTUAL = `(SELECT sum(e.actual_minutes) ${RECORDS})`;
const METRICS = new Map([
  ['planned', { value: 'count(*)::int', todos: 'true' }],
  ['completed', { value: `count(*) FILTER (WHERE ${DONE})::int`, todos: DONE }],
  ['overdue', { value: `count(*) FILTER (WHERE ${OVERDUE})::int`, todos: OVERDUE }],
  ['blocked', { value: `count(*) FILTER (WHERE ${BLOCKED})::int`, todos: BLOCKED, executions: WITH_REASON }],
  ['estimated', { value: sum('t.estimated_minutes'), todos: 'true' }],
  ['actual', { value: sum(ACTUAL), executions: 'true' }],
  ['difference', { value: `(${sum(ACTUAL)} - ${sum('t.estimated_minutes')})`, todos: 'true' }],
]);
const NAMES = [...METRICS.keys()];

// Nothing is stored: the values are counted from the records each time they are read.
async function readTotals(client, condition, values) {
  const { rows } = await client.query(
    `SELECT plan.id, plan.title, plan.start_date, plan.end_date, plan.estimated_minutes, ${TODAY} AS today, counted.*
     FROM plans plan CROSS JOIN LATERAL (
       SELECT ${NAMES.map((name) => `${METRICS.get(name).value} AS ${name}`).join(', ')}
       ${FROM} AND t.plan_id = plan.id
     ) counted
     WHERE plan.deleted_at IS NULL AND ${condition} ORDER BY plan.start_date DESC, plan.id DESC`,
    values,
  );
  return rows.map(({ id, title, start_date, end_date, estimated_minutes, today, ...totals }) => (
    { plan: { id, title, start_date, end_date, estimated_minutes }, today, totals }));
}

async function readPlanTotals(client, planId) {
  const [found] = await readTotals(client, 'plan.id = $1', [planId]);
  if (!found) throw new UserError(404, '계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.');
  return found;
}

// All reads of one answer see the same moment, so a value and its list cannot differ.
const snapshot = (read) => transaction(async (client) => {
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  return read(client);
});

export function getReview(planId) {
  return snapshot(async (client) => {
    const found = await readPlanTotals(client, planId);
    const { rows } = await client.query(
      `SELECT r.id, r.improvement, r.created_at,
         coalesce((SELECT json_agg(json_build_object('id', n.id, 'title', n.title) ORDER BY n.id)
           FROM plans n WHERE n.source_review_id = r.id AND n.deleted_at IS NULL), '[]') AS next_plans
       FROM reviews r WHERE r.plan_id = $1 ORDER BY r.id DESC`,
      [planId],
    );
    return { ...found, reviews: rows };
  });
}

export function getEvidence(planId, name) {
  const metric = METRICS.get(name);
  if (!metric) throw new UserError(404, '없는 집계 값입니다.');
  return snapshot(async (client) => {
    const { plan, today, totals } = await readPlanTotals(client, planId);
    const todos = metric.todos ? (await client.query(
      `SELECT ${COLUMNS} ${FROM} AND t.plan_id = $1 AND ${metric.todos} ORDER BY ${orderBy('due')}`, [planId])).rows : [];
    const executions = metric.executions ? (await client.query(
      `SELECT e.id, e.todo_id, t.title AS todo_title, e.started_at, e.ended_at, e.actual_minutes, e.blocker_reason
       FROM (SELECT t.id, t.title ${FROM} AND t.plan_id = $1) t
       JOIN executions e ON e.todo_id = t.id AND ${RECORDED} AND ${metric.executions}
       ORDER BY e.started_at, e.id`, [planId])).rows : [];
    return { plan, today, metric: name, value: totals[name], todos, executions };
  });
}

// The period only picks which plans to show: every plan that overlaps it.
export function listReviews(params) {
  const read = (name, label) => (params.get(name) ? check.date({ [name]: params.get(name) }, name, label) : null);
  const [from, to] = [read('from', '시작일'), read('to', '종료일')];
  if (from && to && to < from) throw new UserError(400, '종료일: 시작일과 같거나 뒤여야 합니다.', 'to');
  return snapshot(async (client) => ({
    plans: (await readTotals(
      client,
      '($1::date IS NULL OR plan.end_date >= $1) AND ($2::date IS NULL OR plan.start_date <= $2)',
      [from, to],
    )).map(({ plan, totals }) => ({ ...plan, totals })),
  }));
}

export async function createReview(planId, body) {
  const improvement = check.text(body, 'improvement', '개선점', 300);
  return transaction(async (client) => {
    // Locking the plan makes two saves at once wait for each other.
    const plan = await client.query('SELECT id FROM plans WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [planId]);
    if (!plan.rows[0]) throw new UserError(404, '계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.');
    const latest = await client.query(
      'SELECT id, improvement, created_at FROM reviews WHERE plan_id = $1 ORDER BY id DESC LIMIT 1', [planId]);
    // The same line sent twice: answer with the one that is already there.
    if (latest.rows[0]?.improvement === improvement) return { review: latest.rows[0], created: false };
    const { rows } = await client.query(
      'INSERT INTO reviews (plan_id, improvement) VALUES ($1, $2) RETURNING id, improvement, created_at', [planId, improvement]);
    return { review: rows[0], created: true };
  });
}

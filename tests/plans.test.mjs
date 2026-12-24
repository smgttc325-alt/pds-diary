import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api, close, db, uuid } from './setup.mjs';
import { compareSchema, readSchema } from '../lib/schema.js';

after(close);

const input = (extra) => ({
  title: '[시험] 계획', start_date: '2026-12-24', end_date: '2026-12-26', priority: 3,
  success_criteria: '요약 5개가 저장되어 있다', estimated_minutes: 300, idempotency_key: uuid(), ...extra,
});
const VALUES = ['title', 'start_date', 'end_date', 'priority', 'success_criteria', 'estimated_minutes'];
const pick = (row) => Object.fromEntries(VALUES.map((v) => [v, row[v]]));
const create = async (extra) => (await api('POST', '/api/plans', input(extra))).body.plan;

test('C04-C07: every plan value comes back as entered', async () => {
  const sent = input();
  const { status, body } = await api('POST', '/api/plans', sent);
  assert.equal(status, 201);
  const read = (await api('GET', `/api/plans/${body.plan.id}`)).body;
  assert.deepEqual(pick(read.plan), pick(sent));
  assert.match(read.plan.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+09:00$/);
  assert.ok(Math.abs(Date.parse(read.plan.created_at) - Date.now()) < 60_000);
});

test('C08: editing keeps the id and the first plan', async () => {
  const first = await create();
  const before = (await api('GET', `/api/plans/${first.id}`)).body.revisions[0];
  const change = input({ title: '[시험] 고친 계획', end_date: '2026-12-28', estimated_minutes: 450, reason: '하루가 더 필요하다', base_revision_no: 1 });
  const saved = await api('PUT', `/api/plans/${first.id}`, change);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.plan.id, first.id);
  const { plan, revisions } = (await api('GET', `/api/plans/${first.id}`)).body;
  assert.deepEqual(revisions.map((r) => r.revision_no), [1, 2]);
  assert.deepEqual(revisions[0], before);
  assert.deepEqual(pick(revisions[0]), pick(first));
  assert.deepEqual(pick(revisions[1]), pick(plan));
  assert.equal(revisions[1].reason, '하루가 더 필요하다');
});

test('C08: the database itself refuses to change or delete a revision', async () => {
  const { id } = await create();
  await assert.rejects(db.query("UPDATE plan_revisions SET title = 'x' WHERE plan_id = $1", [id]), /append-only/);
  await assert.rejects(db.query('DELETE FROM plan_revisions WHERE plan_id = $1', [id]), /append-only/);
});

test('sending the same new plan twice at once saves one plan', async () => {
  const sent = input();
  const answers = await Promise.all([api('POST', '/api/plans', sent), api('POST', '/api/plans', sent)]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 201]);
  assert.equal(answers[0].body.plan.id, answers[1].body.plan.id);
  const { rows } = await db.query('SELECT count(*)::int AS n FROM plan_revisions WHERE plan_id = $1', [answers[0].body.plan.id]);
  assert.equal(rows[0].n, 1);
});

test('two edits of the same revision at once: one is saved, one is told to reload', async () => {
  const { id } = await create();
  const edit = (title) => api('PUT', `/api/plans/${id}`, input({ title, reason: '시험', base_revision_no: 1 }));
  const answers = await Promise.all([edit('[시험] A'), edit('[시험] B')]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.equal((await api('GET', `/api/plans/${id}`)).body.revisions.length, 2);
});

test('wrong values are refused with the field name and nothing is saved', async () => {
  const count = async () => (await db.query('SELECT count(*)::int AS n FROM plans')).rows[0].n;
  const before = await count();
  const cases = [
    [{ title: '   ' }, 'title'], [{ title: 'a'.repeat(201) }, 'title'], [{ title: 'a\0b' }, 'title'],
    [{ start_date: '2026-02-30' }, 'start_date'], [{ start_date: '' }, 'start_date'],
    [{ end_date: '2026-12-23' }, 'end_date'], [{ priority: 4 }, 'priority'], [{ priority: '3' }, 'priority'],
    [{ success_criteria: '' }, 'success_criteria'],
    [{ estimated_minutes: 0 }, 'estimated_minutes'], [{ estimated_minutes: 1.5 }, 'estimated_minutes'],
    [{ idempotency_key: 'x' }, undefined],
  ];
  for (const [extra, field] of cases) {
    const { status, body } = await api('POST', '/api/plans', input(extra));
    assert.equal(status, 400, JSON.stringify(extra));
    assert.equal(body.field, field);
  }
  assert.equal(await count(), before);
});

test('an edit needs a reason and a changed value', async () => {
  const plan = await create();
  const edit = (extra) => api('PUT', `/api/plans/${plan.id}`, { ...pick(plan), base_revision_no: 1, ...extra });
  assert.equal((await edit({ title: '[시험] 새 제목' })).body.field, 'reason');
  assert.equal((await edit({ reason: '이유' })).status, 400);
  assert.equal((await api('GET', `/api/plans/${plan.id}`)).body.revisions.length, 1);
});

test('a deleted plan leaves the list but stays in the database', async () => {
  const { id } = await create();
  assert.equal((await api('DELETE', `/api/plans/${id}`)).status, 200);
  assert.equal((await api('GET', `/api/plans/${id}`)).status, 404);
  assert.equal((await api('DELETE', `/api/plans/${id}`)).status, 404);
  assert.ok(!(await api('GET', '/api/plans')).body.plans.some((p) => p.id === id));
  const { rows } = await db.query('SELECT deleted_at FROM plans WHERE id = $1', [id]);
  assert.ok(rows[0].deleted_at);
});

test('script text is stored and returned unchanged', async () => {
  const title = '<script>alert(1)</script>';
  assert.equal((await create({ title })).title, title);
});

test('the contract file matches the real database', async () => {
  const contract = JSON.parse(await readFile(new URL('../contracts/pds-schema-v2.json', import.meta.url), 'utf8'));
  const client = await db.connect();
  try {
    assert.deepEqual(compareSchema(contract, await readSchema(client)), []);
    contract.tables.completions.indexes = {};
    assert.equal(compareSchema(contract, await readSchema(client)).length, 1);
  } finally {
    client.release();
  }
});

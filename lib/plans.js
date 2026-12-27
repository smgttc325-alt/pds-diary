import { getPool, transaction } from './db.js';
import { UserError } from './http.js';
import * as check from './validate.js';

const VALUES = ['title', 'start_date', 'end_date', 'priority', 'success_criteria', 'estimated_minutes'];
const COLUMNS = `id, ${VALUES.join(', ')}, current_revision_no, source_review_id, created_at, updated_at`;
const notFound = () => new UserError(404, '계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.');

function planValues(body) {
  const values = {
    title: check.text(body, 'title', '제목', 200),
    start_date: check.date(body, 'start_date', '시작일'),
    end_date: check.date(body, 'end_date', '종료일'),
    priority: check.priority(body),
    success_criteria: check.text(body, 'success_criteria', '성공 기준', 1000),
    estimated_minutes: check.integer(body, 'estimated_minutes', '예상 시간(분)', 1, 100000),
  };
  if (values.end_date < values.start_date) {
    throw new UserError(400, '종료일: 시작일과 같거나 뒤여야 합니다.', 'end_date');
  }
  return values;
}

// Copies the current values of the plan into its history as one revision.
async function addRevision(client, plan, reason) {
  await client.query(
    `INSERT INTO plan_revisions (plan_id, revision_no, ${VALUES.join(', ')}, source_review_id, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [plan.id, plan.current_revision_no, ...VALUES.map((v) => plan[v]), plan.source_review_id, reason, plan.updated_at],
  );
}

export async function listPlans() {
  const { rows } = await getPool().query(
    `SELECT ${COLUMNS} FROM plans WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC`,
  );
  return { plans: rows };
}

export async function getPlan(id) {
  const plan = await getPool().query(`SELECT ${COLUMNS} FROM plans WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!plan.rows[0]) throw notFound();
  const revisions = await getPool().query(
    `SELECT revision_no, ${VALUES.join(', ')}, source_review_id, reason, created_at
     FROM plan_revisions WHERE plan_id = $1 ORDER BY revision_no`,
    [id],
  );
  // The improvement this plan was made from, with the plan whose review it belongs to.
  const source = await getPool().query(
    `SELECT r.id, r.improvement, p.id AS plan_id, p.title AS plan_title, p.deleted_at IS NOT NULL AS plan_deleted
     FROM reviews r JOIN plans p ON p.id = r.plan_id WHERE r.id = $1`,
    [plan.rows[0].source_review_id],
  );
  return { plan: plan.rows[0], revisions: revisions.rows, source_review: source.rows[0] ?? null };
}

export async function createPlan(body) {
  const values = planValues(body);
  const key = check.idempotencyKey(body);
  const source = body.source_review_id === undefined || body.source_review_id === null
    ? null : check.integer(body, 'source_review_id', '회고 번호', 1, 2_147_483_647);
  return transaction(async (client) => {
    if (source) {
      const review = await client.query(
        'SELECT r.id FROM reviews r JOIN plans p ON p.id = r.plan_id WHERE r.id = $1 AND p.deleted_at IS NULL',
        [source],
      );
      if (!review.rows[0]) throw new UserError(400, '개선점을 찾을 수 없습니다. 회고 화면에서 다시 시작해 주세요.', 'source_review_id');
    }
    const { rows } = await client.query(
      `INSERT INTO plans (${VALUES.join(', ')}, source_review_id, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [...VALUES.map((v) => values[v]), source, key],
    );
    if (rows[0]) {
      await addRevision(client, rows[0], null);
      return { plan: rows[0], created: true };
    }
    // The same form was sent twice: answer with the plan that is already there.
    const saved = await client.query(`SELECT ${COLUMNS} FROM plans WHERE idempotency_key = $1`, [key]);
    return { plan: saved.rows[0], created: false };
  });
}

export async function updatePlan(id, body) {
  const values = planValues(body);
  const reason = check.text(body, 'reason', '수정 이유', 500);
  const base = check.integer(body, 'base_revision_no', '판 번호', 1, 1_000_000);
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT ${COLUMNS} FROM plans WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].current_revision_no !== base) {
      throw new UserError(409, '그 사이에 계획이 수정되었습니다. 새로고침해서 최신 내용을 확인해 주세요.');
    }
    if (VALUES.every((v) => rows[0][v] === values[v])) {
      throw new UserError(400, '바뀐 값이 없습니다. 고칠 값을 바꾼 뒤 저장해 주세요.');
    }
    const updated = await client.query(
      `UPDATE plans SET ${VALUES.map((v, i) => `${v} = $${i + 2}`).join(', ')},
         current_revision_no = current_revision_no + 1, updated_at = now()
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, ...VALUES.map((v) => values[v])],
    );
    await addRevision(client, updated.rows[0], reason);
    return { plan: updated.rows[0] };
  });
}

// Marks the plan as deleted. Its row and history stay in the database.
export async function deletePlan(id) {
  const { rowCount } = await getPool().query(
    'UPDATE plans SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
    [id],
  );
  if (!rowCount) throw notFound();
  return { deleted: true };
}

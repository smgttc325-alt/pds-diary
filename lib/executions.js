import { getPool, transaction } from './db.js';
import { UserError } from './http.js';
import { readTodo } from './todos.js';
import * as check from './validate.js';

const COLUMNS = 'id, todo_id, started_at, ended_at, actual_minutes, blocker_reason, created_at';
const MINUTE = 60_000;

function executionValues(body) {
  const started = check.timestamp(body, 'started_at', '시작 시각');
  const ended = check.timestamp(body, 'ended_at', '종료 시각');
  const span = Math.floor((Date.parse(ended) - Date.parse(started)) / MINUTE);
  if (span < 1) throw new UserError(400, '종료 시각: 시작 시각보다 뒤여야 합니다.', 'ended_at');
  // Records are for work already done. Two minutes allow for a clock that is slightly ahead.
  if (Date.parse(ended) > Date.now() + 2 * MINUTE) {
    throw new UserError(400, '종료 시각: 아직 오지 않은 시각입니다. 일을 마친 뒤에 적어 주세요.', 'ended_at');
  }
  const actual = check.integer(body, 'actual_minutes', '실제 소요 시간(분)', 1, 100000);
  if (actual > span) {
    throw new UserError(400, `실제 소요 시간: 시작부터 종료까지인 ${span}분보다 길 수 없습니다.`, 'actual_minutes');
  }
  return [started, ended, actual, check.optionalText(body, 'blocker_reason', '막힘 사유', 500)];
}

// Everything recorded about one todo: the work done and every completion, undone ones included.
export async function getRecords(todoId) {
  const todo = await readTodo(getPool(), todoId);
  const executions = await getPool().query(
    `SELECT ${COLUMNS} FROM executions WHERE todo_id = $1 AND deleted_at IS NULL ORDER BY started_at, id`,
    [todoId],
  );
  const completions = await getPool().query(
    'SELECT id, completed_at, reopened_at FROM completions WHERE todo_id = $1 ORDER BY completed_at, id',
    [todoId],
  );
  return { todo, executions: executions.rows, completions: completions.rows };
}

// Only adds one row to executions. The plan and the todo are read, never written.
export async function createExecution(todoId, body) {
  const values = executionValues(body);
  const key = check.idempotencyKey(body);
  return transaction(async (client) => {
    await readTodo(client, todoId);
    const { rows } = await client.query(
      `INSERT INTO executions (todo_id, started_at, ended_at, actual_minutes, blocker_reason, idempotency_key)
       SELECT id, $2::timestamptz, $3::timestamptz, $4::int, $5::text, $6::uuid
       FROM todos WHERE id = $1 AND deleted_at IS NULL FOR SHARE
       ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
      [todoId, ...values, key],
    );
    if (rows[0]) return { execution: rows[0], created: true };
    // The same form was sent twice: answer with the record that is already there.
    const saved = await client.query(
      `SELECT ${COLUMNS} FROM executions WHERE idempotency_key = $1 AND todo_id = $2`,
      [key, todoId],
    );
    if (!saved.rows[0]) throw new UserError(409, '저장하지 못했습니다. 화면을 새로고침한 뒤 다시 저장해 주세요.');
    return { execution: saved.rows[0], created: false };
  });
}

// A wrong record is marked as deleted and written again, never edited.
export async function deleteExecution(id) {
  const { rowCount } = await getPool().query(
    `UPDATE executions e SET deleted_at = now()
     FROM todos t JOIN plans p ON p.id = t.plan_id
     WHERE e.id = $1 AND e.deleted_at IS NULL
       AND t.id = e.todo_id AND t.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [id],
  );
  if (!rowCount) throw new UserError(404, '실행 기록을 찾을 수 없습니다. 삭제되었을 수 있습니다.');
  return { deleted: true };
}

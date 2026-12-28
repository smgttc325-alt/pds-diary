import { snapshot } from './db.js';

const FORMAT = { schema: 'pds-schema', schema_version: 2 };

// Every table and the columns that identify a row, in the order in which rows can be put back.
const TABLES = new Map([
  ['plans', ['id']],
  ['reviews', ['id']],
  ['plan_revisions', ['id']],
  ['todos', ['id']],
  ['todo_tags', ['todo_id', 'tag']],
  ['executions', ['id']],
  ['completions', ['id']],
]);

// All rows of all tables at one moment: also the history, undone completions and rows marked as deleted.
export async function readExport(client) {
  const { rows: [{ now }] } = await client.query('SELECT now() AS now');
  const tables = {};
  for (const [name, key] of TABLES) {
    const order = key.map((column) => (column === 'tag' ? 'tag COLLATE "C"' : column)).join(', ');
    tables[name] = (await client.query(`SELECT * FROM ${name} ORDER BY ${order}`)).rows;
  }
  return {
    ...FORMAT,
    exported_at: now,
    timezone: 'Asia/Seoul',
    date_format: '날짜는 서울 달력의 YYYY-MM-DD, 시각은 +09:00이 붙은 서울 시각',
    duration_unit: '분 (정수). 이름이 _minutes로 끝나는 값',
    note: 'deleted_at이 있는 행은 삭제 표시한 것이고, reopened_at이 있는 완료는 취소한 것이다',
    tables,
  };
}

export const exportAll = () => snapshot(readExport);

// Puts a backup into a database that has all tables and no rows. Either everything is restored or nothing.
export async function restore(client, file) {
  const known = file?.schema === FORMAT.schema && file.schema_version === FORMAT.schema_version;
  if (!known || [...TABLES.keys()].some((name) => !Array.isArray(file.tables?.[name]))) {
    throw new Error('이 앱의 백업 파일이 아니거나 스키마 버전이 다릅니다.');
  }
  await client.query('BEGIN');
  try {
    for (const name of TABLES.keys()) {
      const { rows } = await client.query(`SELECT EXISTS (SELECT 1 FROM ${name}) AS filled`);
      if (rows[0].filled) throw new Error('되살릴 데이터베이스가 비어 있지 않습니다.');
    }
    for (const name of TABLES.keys()) {
      // Plans and reviews point at each other, so the link from a plan is filled in last.
      const rows = name === 'plans' ? file.tables.plans.map((plan) => ({ ...plan, source_review_id: null })) : file.tables[name];
      await client.query(`INSERT INTO ${name} SELECT * FROM json_populate_recordset(NULL::${name}, $1::json)`, [JSON.stringify(rows)]);
    }
    for (const plan of file.tables.plans) {
      if (plan.source_review_id) await client.query('UPDATE plans SET source_review_id = $2 WHERE id = $1', [plan.id, plan.source_review_id]);
    }
    for (const [name, [key]] of TABLES) {
      if (key === 'id') {
        await client.query(`SELECT setval(pg_get_serial_sequence('${name}', 'id'), max(id)) FROM ${name} HAVING max(id) IS NOT NULL`);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

// Every difference between two exports, by table and row.
export function compareExports(before, after) {
  const result = { changed: [], missing: [], added: [] };
  for (const [table, columns] of TABLES) {
    const keyed = (file) => new Map(file.tables[table].map((row) => [columns.map((column) => row[column]).join(' '), row]));
    const [old, current] = [keyed(before), keyed(after)];
    for (const [key, row] of old) {
      const now = current.get(key);
      if (!now) { result.missing.push({ table, key }); continue; }
      for (const field of new Set([...Object.keys(row), ...Object.keys(now)])) {
        if (row[field] !== now[field]) result.changed.push({ table, key, field, before: row[field], after: now[field] });
      }
    }
    for (const key of current.keys()) if (!old.has(key)) result.added.push({ table, key });
  }
  return result;
}

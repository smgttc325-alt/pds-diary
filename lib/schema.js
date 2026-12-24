// Reads the real structure of the database in the same shape as contracts/pds-schema-v2.json.
export async function readSchema(client) {
  const tables = {};
  const get = (name) => (tables[name] ??= { columns: {}, constraints: {}, indexes: {}, triggers: {} });
  const columns = await client.query(`
    SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`);
  for (const r of columns.rows) get(r.relname).columns[r.attname] = { type: r.type, nullable: r.nullable };
  const constraints = await client.query(`
    SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
    WHERE c.relnamespace = 'public'::regnamespace AND k.contype IN ('p', 'f', 'u', 'c')
    ORDER BY c.relname, k.contype DESC, k.conname`);
  for (const r of constraints.rows) get(r.relname).constraints[r.conname] = r.definition;
  const indexes = await client.query(`
    SELECT tablename, indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' ORDER BY tablename, indexname`);
  for (const r of indexes.rows) {
    const table = get(r.tablename);
    if (!(r.indexname in table.constraints)) table.indexes[r.indexname] = r.indexdef;
  }
  const triggers = await client.query(`
    SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS definition
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal`);
  for (const r of triggers.rows) get(r.relname).triggers[r.tgname] = r.definition;
  delete tables.schema_migrations; // bookkeeping of the migration tool, not diary data
  return tables;
}

// Returns a list of differences between the contract file and the real structure.
export function compareSchema(contract, actual) {
  const problems = [];
  const both = (a, b) => new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const name of both(contract.tables, actual)) {
    const want = contract.tables[name];
    const have = actual[name];
    if (!want || !have) { problems.push(`table ${name}: only in ${want ? 'contract' : 'database'}`); continue; }
    for (const col of both(want.columns, have.columns)) {
      const a = want.columns[col];
      const b = have.columns[col];
      if (!a || !b || a.type !== b.type || a.nullable !== b.nullable) problems.push(`column ${name}.${col}`);
    }
    for (const kind of ['constraints', 'indexes', 'triggers']) {
      for (const key of both(want[kind], have[kind])) {
        if (want[kind]?.[key] !== have[kind]?.[key]) problems.push(`${kind} ${name}.${key}`);
      }
    }
  }
  return problems;
}

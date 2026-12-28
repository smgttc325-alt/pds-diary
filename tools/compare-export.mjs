// node tools/compare-export.mjs <before> <after> [plan id]
// Each side is an exported file or the address of the app. With a plan id, only that plan and its records are compared.
import { readFile } from 'node:fs/promises';
import { compareExports } from '../lib/export.js';

const [from, to, planId] = process.argv.slice(2);
if (!to) { console.error('usage: node tools/compare-export.mjs <file or https://...> <file or https://...> [plan id]'); process.exit(1); }

async function load(source) {
  if (!/^https?:/.test(source)) return JSON.parse(await readFile(source, 'utf8'));
  const response = await fetch(`${source.replace(/\/$/, '')}/api/export`);
  if (!response.ok) throw new Error(`export failed: ${response.status}`);
  return response.json();
}

function onlyPlan(file, id) {
  if (!id) return file;
  const { tables } = file;
  const todos = new Set(tables.todos.filter((row) => row.plan_id === id).map((row) => row.id));
  const keep = (name) => tables[name].filter((row) => (
    name === 'plans' ? row.id === id : 'plan_id' in row ? row.plan_id === id : todos.has(row.todo_id)));
  return { ...file, tables: Object.fromEntries(Object.keys(tables).map((name) => [name, keep(name)])) };
}

const [before, after] = (await Promise.all([load(from), load(to)])).map((file) => onlyPlan(file, Number(planId) || null));
const { changed, missing, added } = compareExports(before, after);
console.log(`비교한 시각: ${before.exported_at} → ${after.exported_at}`);
for (const [name, rows] of Object.entries(before.tables)) {
  console.log(`  ${name}: ${rows.length}건, 비교한 값 ${rows.reduce((total, row) => total + Object.keys(row).length, 0)}개`);
}
console.log(`바뀐 값 ${changed.length}개, 없어진 행 ${missing.length}건, 새로 생긴 행 ${added.length}건`);
for (const c of changed) console.log(`  바뀜: ${c.table} ${c.key} ${c.field}: ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}`);
for (const m of missing) console.log(`  없어짐: ${m.table} ${m.key}`);
for (const a of added) console.log(`  새로 생김: ${a.table} ${a.key}`);
if (changed.length || missing.length) process.exitCode = 1;

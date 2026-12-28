#!/usr/bin/env node
/**
 * The books of the warehouse on the film stand's database: what `prisma db push` cannot make.
 *
 *   DATABASE_URL=… node scripts/help-video/warehouse-film-db.mjs [<folder with prisma/migrations>]
 *
 * `db push` builds tables from the schema, without the triggers, checks and functions that post a document. Everything the
 * warehouse migrations add is dropped here and made again by the migrations themselves, in their order. What to drop is
 * read from their own text, so a new card's migration needs no line here. Local stands only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const url = process.env.DATABASE_URL || "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("DATABASE_URL must be a local database");
const folder = path.join(process.argv[2] || ".", "prisma/migrations");
const FIRST = "20270302090000_erp_legal_entities";
const names = readdirSync(folder).filter((one) => one >= FIRST && /^\d{14}_erp_/.test(one) && existsSync(path.join(folder, one, "migration.sql"))).sort();
if (names[0] !== FIRST) throw new Error(`the first migration of the books is not in ${folder}`);
const texts = names.map((one) => readFileSync(path.join(folder, one, "migration.sql"), "utf8"));
const plain = texts.join("\n").replace(/--[^\n]*/g, "");
const NAME = String.raw`"?(\w+)"?`;
const all = (pattern) => [...plain.matchAll(new RegExp(pattern, "gi"))].map((found) => found.slice(1));

const tables = new Set(all(`CREATE TABLE (?:IF NOT EXISTS )?${NAME}`).map(([one]) => one));
const drops = [`DROP TABLE IF EXISTS ${[...tables].map((one) => `"${one}"`).join(", ")} CASCADE;`];
for (const [index, table] of all(`CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?${NAME}\\s+ON\\s+${NAME}`)) if (!tables.has(table)) drops.push(`DROP INDEX IF EXISTS "${index}" CASCADE;`);
for (const [statement] of all(`(ALTER TABLE (?:ONLY )?[^;]*;)`)) {
  const table = statement.match(new RegExp(`^ALTER TABLE (?:ONLY )?(?:IF EXISTS )?${NAME}`, "i"))?.[1];
  // A loop over tables names them by a variable (`ALTER TABLE %I ENABLE ROW LEVEL SECURITY`): nothing to drop, unless it adds a column.
  if (!table && !/ADD COLUMN/i.test(statement)) continue;
  if (!table) throw new Error(`which table gets a column is not in the text: ${statement.slice(0, 120)}`);
  if (!tables.has(table)) for (const [, column] of statement.matchAll(new RegExp(`ADD COLUMN (?:IF NOT EXISTS )?${NAME}`, "gi"))) drops.push(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "${column}" CASCADE;`);
}
const run = spawnSync("psql", [url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: `SET client_min_messages = warning;\n${drops.join("\n")}\n${texts.join("\n;\n")}\n`, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
if (run.status !== 0) throw new Error(`the migrations of the books: ${String(run.stderr).slice(0, 800)}`);
console.log(`books: ${names.length} migrations, ${tables.size} tables`);

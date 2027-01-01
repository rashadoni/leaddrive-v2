/**
 * A test's database copied from a ready one (helpers/database-template.ts) is the database `prisma db push` builds,
 * and whatever the copy may not stand in for still goes to Prisma. On a real Postgres, with a small schema.
 */
import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { throughTemplates } from "./helpers/database-template"

const admin = process.env.DATABASE_TEMPLATE_TEST_DATABASE_URL
if (!admin && process.env.DATABASE_TEMPLATE_DB_GATE === "required") throw new Error("DATABASE_TEMPLATE_TEST_DATABASE_URL is required")

// With the copies switched on, the `spawnSync` below would copy too, and a copy would be compared with a copy.
if (admin && process.env.TEST_DATABASE_TEMPLATES === "1") throw new Error("run this file with TEST_DATABASE_TEMPLATES=0")

const CLI = path.join(process.cwd(), "node_modules/prisma/build/index.js")
const mark = randomBytes(4).toString("hex")
const made: string[] = []
const at = (database: string) => {
  const url = new URL(admin!)
  url.pathname = `/${database}`
  return url.toString()
}
const query = (database: string, script: string) => {
  const result = spawnSync("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", at(database), "-c", script], { encoding: "utf8" })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}
const fresh = (name: string) => {
  const database = `tpl_${mark}_${name}`
  query("postgres", `CREATE DATABASE "${database}"`)
  made.push(database)
  return database
}
/** Everything the catalog says about the tables: columns, defaults, constraints, indexes, enum values. */
const shape = (database: string) => query(database, `
  SELECT table_name || '.' || column_name || ' ' || udt_name || ' ' || is_nullable || ' ' || coalesce(column_default, '-') FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL SELECT conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT enumlabel FROM pg_enum ORDER BY 1`)

describe.skipIf(!admin)("a test's database as a copy of a ready one", () => {
  const schema = path.join(mkdtempSync(path.join(tmpdir(), "database-template-")), "schema.prisma")
  if (admin) {
    writeFileSync(schema, `// ${mark}
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
enum Kind {
  A
  B
}
model Shop {
  id    String @id @default(cuid())
  name  String @unique
  kind  Kind   @default(A)
  sales Sale[]
}
model Sale {
  id     Int     @id @default(autoincrement())
  shopId String
  total  Decimal @db.Decimal(12, 2)
  shop   Shop    @relation(fields: [shopId], references: [id], onDelete: Cascade)
  @@index([shopId, total])
}
`)
  }
  let prismaRuns = 0
  const counting = ((command: string, args: string[], options: object) => {
    if (args[0] === CLI) prismaRuns += 1
    return spawnSync(command, args, options)
  }) as typeof spawnSync
  const spawn = throughTemplates(counting)
  const push = (run: typeof spawnSync, database: string) =>
    run(process.execPath, [CLI, "db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: at(database) } })
  const execute = (database: string, input: string) =>
    spawn(process.execPath, [CLI, "db", "execute", "--url", at(database), "--stdin"], { encoding: "utf8", input })

  afterAll(() => {
    if (!admin) return
    for (const database of made) query("postgres", `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
    const templates = query("postgres", "SELECT datname FROM pg_database WHERE datname LIKE 'ld\\_template\\_%'").split("\n").filter(Boolean)
    for (const template of templates.filter((name) => query(name, `SELECT to_regclass('public."Shop"') IS NOT NULL`) === "t")) query("postgres", `DROP DATABASE "${template}" WITH (FORCE)`)
  })

  it("builds the schema once and gives every database exactly what db push gives", () => {
    const [plain, first, second] = ["plain", "first", "second"].map(fresh)
    expect(push(spawnSync, plain).status).toBe(0)
    expect(push(spawn, first).status).toBe(0)
    expect(push(spawn, second).status).toBe(0)
    expect(prismaRuns).toBe(1)
    expect(shape(plain)).toContain("Shop.kind Kind NO")
    expect(shape(first)).toBe(shape(plain))
    expect(shape(second)).toBe(shape(plain))
    // Two copies, not one database under two names.
    query(first, `INSERT INTO "Shop" (id, name) VALUES ('1', 'x')`)
    expect(query(second, `SELECT count(*) FROM "Shop"`)).toBe("0")
  }, 120_000)

  it("never replaces a database somebody already put something in", () => {
    const before = prismaRuns
    const [table, grant] = ["table", "grant"].map(fresh)
    query(table, "CREATE TABLE kept (id int); INSERT INTO kept VALUES (7)")
    query(grant, "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC")
    expect(push(spawn, table).status).toBe(0)
    expect(push(spawn, grant).status).toBe(0)
    expect(prismaRuns).toBe(before + 2)
    expect(query(grant, "SELECT count(*) FROM pg_default_acl")).toBe("1")
  }, 120_000)

  it("runs a script whole or not at all, and a failing one fails with Prisma's own words", () => {
    const database = fresh("script")
    const before = prismaRuns
    expect(execute(database, "CREATE TABLE t (id int); INSERT INTO t VALUES (1);").status).toBe(0)
    expect(prismaRuns).toBe(before)
    const refused = execute(database, "INSERT INTO t VALUES (2); INSERT INTO missing VALUES (1);")
    expect(refused.status).not.toBe(0)
    expect(String(refused.stderr)).toMatch(/Error/)
    expect(prismaRuns).toBe(before + 1)
    expect(query(database, "SELECT string_agg(id::text, ',') FROM t")).toBe("1")
    // A script with its own transaction is Prisma's from the start.
    expect(execute(database, "BEGIN;\nINSERT INTO t VALUES (3);\nCOMMIT;").status).toBe(0)
    expect(prismaRuns).toBe(before + 2)
  }, 120_000)
})

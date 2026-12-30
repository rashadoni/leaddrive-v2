/**
 * A scratch database for the gates of «Təchizat»: the schema by `db push`, the CHECKs, partial indexes, triggers and functions of
 * the module's own migrations on top, and two companies with a person of each role.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

/** Every migration of the module, oldest first: a new one is added here and is then in every gate. */
export const PROCUREMENT_MIGRATIONS = ["20261222090000_procurement_core", "20261223090000_procurement_product_costs", "20270506090000_procurement_supplier_inquiries", "20270507090000_procurement_order_links", "20270508090000_procurement_budgets", "20270509090000_procurement_tenders", "20270510090000_procurement_supplier_card", "20270511090000_procurement_auctions", "20270512090000_info_requests_and_contracts_from_modules"]

/** Named before anything of the app is imported: the client reads DATABASE_URL once. */
export function scratchDatabase(prefix: string): { admin: string; name: string; url: string } | null {
  const admin = process.env.PROCUREMENT_TEST_DATABASE_URL
  if (!admin) {
    if (process.env.PROCUREMENT_DB_GATE === "required") throw new Error("PROCUREMENT_TEST_DATABASE_URL is required by the procurement database gate")
    return null
  }
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const name = `${prefix}_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  return { admin, name, url: url.toString() }
}

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const execute = (url: string, sql: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, sql)

/** What `db push` does not make of a migration: CHECKs, partial unique indexes, functions and triggers. */
export function beyondTheSchema(sql: string): string[] {
  const flat = sql.replace(/^--.*$/gm, "")
  return [
    ...(flat.match(/ALTER TABLE "[a-z_]+" ADD CONSTRAINT "[a-z_]+_check"[^;]+;/g) ?? []),
    ...(flat.match(/CREATE UNIQUE INDEX [^;]+ WHERE [^;]+;/g) ?? []),
    ...(flat.match(/CREATE (?:OR REPLACE )?FUNCTION [\s\S]+?\$\$;/g) ?? []),
    ...(flat.match(/CREATE TRIGGER [^;]+;/g) ?? []),
  ]
}

export function buildDatabase(scratch: { admin: string; name: string; url: string }) {
  execute(scratch.admin, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
  execute(scratch.admin, `CREATE DATABASE "${scratch.name}"`)
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "procurement-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  prismaCli(["db", "push", "--schema", file, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch.url })
  const extra = PROCUREMENT_MIGRATIONS.flatMap((name) => beyondTheSchema(readFileSync(path.join(ROOT, `prisma/migrations/${name}/migration.sql`), "utf8")))
  // A check that a later migration takes back is not put on.
  const all = PROCUREMENT_MIGRATIONS.map((name) => readFileSync(path.join(ROOT, `prisma/migrations/${name}/migration.sql`), "utf8")).join("\n")
  const gone = [...all.matchAll(/DROP CONSTRAINT "([a-z_]+)"/g)].map((match) => match[1])
  const standing = extra.filter((statement) => !gone.some((name) => statement.includes(`"${name}"`)))
  if (extra.length < 10) throw new Error("the migrations of the module gave no checks")
  execute(scratch.url, standing.join("\n"))
}
export const dropDatabase = (scratch: { admin: string; name: string }) => execute(scratch.admin, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)

export const BUYER = "org-buyer"
export const OTHER = "org-other"
export const ROLES = ["admin", "manager", "procurement", "finance", "sales", "viewer"] as const
export const personId = (role: string, org = BUYER) => `${role}-${org}`

export async function seedCompanies(prisma: typeof import("@/lib/prisma").prisma, bypass: typeof import("@/lib/rls-context").runWithRlsBypass, modules: Record<string, boolean> = {}) {
  for (const id of [BUYER, OTHER]) {
    await bypass(() => prisma.organization.create({ data: { id, name: id === BUYER ? "Buyer MMC" : "Other MMC", slug: id, modules: { crm: true, sales: true, procurement: true, settings: true, ...modules }, settings: { timezone: "Asia/Baku" } } }))
    for (const role of ROLES) await bypass(() => prisma.user.create({ data: { id: personId(role, id), organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } }))
  }
}

export const sessionOf = (role: string, org = BUYER) => ({ user: { id: personId(role, org), organizationId: org, role, email: `${role}@${org}.example`, name: role } })
export function call(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url.startsWith("http") ? url : `http://localhost:3000${url}`, { method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
}
export const answer = async (res: Response) => ({ status: res.status, body: await res.json().catch(() => null) })

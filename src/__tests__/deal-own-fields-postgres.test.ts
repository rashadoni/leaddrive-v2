/**
 * The organisation's own fields of a deal on a real Postgres, connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy and the CHECK of the migration — the real
 * routes; only the browser session and the outside world (notifications, webhooks, workflows) are
 * stood in (owner 2026-12-05: «это саас… чтоб и дистрибьютор мог под себя подстроить и владелец
 * другого бизнеса также»; «изменяемые и неизменяемые поля также взял?»).
 *
 *  - Fields are defined by an administrator; a salesperson is refused there, yet reads the fields
 *    of a deal through the deals route — they are the one who fills them in.
 *  - A new deal starts with each field's default. A deal sent with own fields is refused while a
 *    required one is empty, and nothing is created; a deal sent without them is not asked.
 *  - A value is stored as the field's type: a number as a number, a day as a day, a choice as one
 *    of the options. A wrong value, an unknown field and a cleared required field are refused by
 *    name and nothing moves.
 *  - A field marked «меняет только администратор» is refused to everyone else by name — and a form
 *    that sends it back untouched is not an attempt to change it.
 *  - Two saves of different fields at once keep both: the merge is in the database.
 *  - A role the block is hidden from learns neither the fields nor the values, and its write of
 *    them is dropped like any other field it may not write.
 *  - Another organisation has none of this: not the fields, not the deal.
 *  - «Several values» (owner 2026-12-15: «не могу выбрать ещё один продукт»): a «list» becomes it in
 *    Settings and keeps every stored value; the deal holds the chosen options in their order; a filter
 *    finds a deal by any value it holds, a group counts it under each; it goes back to one choice only
 *    while no deal holds two, and into or out of it from another type not at all.
 *  - The edit window takes a note and a close date off a deal.
 *
 * Set DEAL_OWN_FIELDS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55512:5432 postgres:16
 *   DEAL_OWN_FIELDS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55512/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Deal own
 * fields database gate»), where `DEAL_OWN_FIELDS_DB_GATE=required` turns a missing URL into a
 * failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DEAL_OWN_FIELDS_TEST_DATABASE_URL
if (!adminUrl && process.env.DEAL_OWN_FIELDS_DB_GATE === "required") {
  throw new Error("DEAL_OWN_FIELDS_TEST_DATABASE_URL is required by the deal own fields database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.DEAL_OWN_FIELDS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `deal_own_fields_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "deal-own-fields-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
vi.mock("@/lib/slack", () => ({ sendSlackNotification: vi.fn(async () => {}), formatDealNotification: vi.fn(() => "") }))

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270121090000_deal_own_fields"
const RLS_TABLES = ["deals", "custom_fields", "field_permissions", "audit_logs"]

const ORG = "org-own"
const OTHER = "org-own-other"
const ADMIN = "user-own-admin"
const SALES = "user-own-sales"
const MANAGER = "user-own-manager" // the role the block is hidden from
const OTHER_ADMIN = "user-own-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "deal-own-fields-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}
function statements(migration: string): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  return text
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean)
}

;(scratch ? describe : describe.skip)("a deal's own fields on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let definitions!: typeof import("@/app/api/v1/custom-fields/route")
  let definition!: typeof import("@/app/api/v1/custom-fields/[id]/route")
  let ownFields!: typeof import("@/app/api/v1/deals/own-fields/route")
  let deals!: typeof import("@/app/api/v1/deals/route")
  let deal!: typeof import("@/app/api/v1/deals/[id]/route")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const define = (payload: Record<string, unknown>) => call(definitions.POST(req("/api/v1/custom-fields", "POST", payload)))
  const redefine = (id: string, payload: Record<string, unknown>) =>
    call(definition.PUT(req(`/api/v1/custom-fields/${id}`, "PUT", payload), { params: Promise.resolve({ id }) }))
  const readFields = () => call(ownFields.GET(req("/api/v1/deals/own-fields", "GET")))
  const createDeal = (payload: Record<string, unknown>) => call(deals.POST(req("/api/v1/deals", "POST", payload)))
  const patchDeal = (id: string, payload: Record<string, unknown>) =>
    call(deal.PATCH(req(`/api/v1/deals/${id}`, "PATCH", payload), { params: Promise.resolve({ id }) }))
  const getDeal = (id: string) => call(deal.GET(req(`/api/v1/deals/${id}`, "GET"), { params: Promise.resolve({ id }) }))
  const stored = async (id: string): Promise<{ customFields: Record<string, unknown>; updatedAt: Date }> =>
    bypass(() => prisma.deal.findUniqueOrThrow({ where: { id }, select: { customFields: true, updatedAt: true } }))
  const dealCount = (orgId = ORG): Promise<number> => bypass(() => prisma.deal.count({ where: { organizationId: orgId } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-own-fields-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const checks = statements(MIGRATION).filter((s) => /ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
    expect(checks).toHaveLength(1)
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    definitions = await import("@/app/api/v1/custom-fields/route")
    definition = await import("@/app/api/v1/custom-fields/[id]/route")
    ownFields = await import("@/app/api/v1/deals/own-fields/route")
    deals = await import("@/app/api/v1/deals/route")
    deal = await import("@/app/api/v1/deals/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@own.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@own.test", name: "Satış", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@own.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      // The block is hidden from managers (Field permissions → «Свои поля»); written before a manager's first read.
      await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "deal", fieldName: "customFields", access: "hidden" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  const fieldIds: Record<string, string> = {}
  let first = ""

  it("fields are an administrator's to define; a level is one of three", async () => {
    as(SALES, "sales")
    const refused = await define({ entityType: "deal", fieldName: "project_type", fieldLabel: "Тип проекта", fieldType: "text" })
    expect(refused.status).toBe(403)
    expect(await bypass(() => prisma.customField.count())).toBe(0)

    as(ADMIN, "admin")
    const fields: Array<Record<string, unknown>> = [
      { fieldName: "project_type", fieldLabel: "Тип проекта", fieldType: "select", options: ["Внедрение", "Поддержка"], isRequired: true, isRecommended: true },
      { fieldName: "delivery_day", fieldLabel: "Срок поставки", fieldType: "date", isRecommended: true },
      { fieldName: "erp_code", fieldLabel: "Код в учётной системе", fieldType: "text", adminOnly: true },
      { fieldName: "units", fieldLabel: "Количество мест", fieldType: "number", defaultValue: "1" },
      { fieldName: "has_tender", fieldLabel: "Тендер", fieldType: "boolean" },
      { fieldName: "retired", fieldLabel: "Старое поле", fieldType: "text", isActive: false },
    ]
    for (const [index, field] of fields.entries()) {
      const made = await define({ entityType: "deal", ...field })
      expect(made.status, String(field.fieldName)).toBe(201)
      fieldIds[String(field.fieldName)] = made.body.data.id
      await bypass(() => prisma.customField.update({ where: { id: made.body.data.id }, data: { sortOrder: index } }))
    }
    // Both levels sent at once: required wins, and the pair is never stored.
    expect(await bypass(() => prisma.customField.findUniqueOrThrow({ where: { id: fieldIds.project_type } })))
      .toMatchObject({ isRequired: true, isRecommended: false, adminOnly: false })
    expect(await bypass(() => prisma.customField.findUniqueOrThrow({ where: { id: fieldIds.erp_code } })))
      .toMatchObject({ isRequired: false, isRecommended: false, adminOnly: true })

    // Turning one level on turns the other off, whichever the caller sent.
    expect((await redefine(fieldIds.delivery_day, { isRequired: true })).body.data).toMatchObject({ isRequired: true, isRecommended: false })
    expect((await redefine(fieldIds.delivery_day, { isRecommended: true })).body.data).toMatchObject({ isRequired: false, isRecommended: true })

    // The database itself refuses the pair.
    expect(() => sql(scratch!.adminDb, `UPDATE "custom_fields" SET "isRequired" = true, "isRecommended" = true WHERE "id" = '${fieldIds.units}'`)).toThrow()
    expect(await bypass(() => prisma.customField.findUniqueOrThrow({ where: { id: fieldIds.units } }))).toMatchObject({ isRequired: false, isRecommended: false })
  })

  it("everyone who reads deals reads the fields — and what they may do with them", async () => {
    as(SALES, "sales")
    const sales = await readFields()
    expect(sales.status).toBe(200)
    expect(sales.body.data.fields.map((f: { fieldName: string }) => f.fieldName)).toEqual(["project_type", "delivery_day", "erp_code", "units", "has_tender"])
    expect(sales.body.data).toMatchObject({ editable: true, mayChangeLocked: false, mayDefine: false })
    expect(sales.body.data.fields[0]).toMatchObject({ fieldLabel: "Тип проекта", isRequired: true, isRecommended: false, options: ["Внедрение", "Поддержка"] })
    expect(sales.body.data.fields[2]).toMatchObject({ fieldName: "erp_code", adminOnly: true })

    as(ADMIN, "admin")
    expect((await readFields()).body.data).toMatchObject({ editable: true, mayChangeLocked: true, mayDefine: true })
  })

  it("a new deal starts with the defaults; sent with own fields, it needs the required ones", async () => {
    as(SALES, "sales")
    // Without own fields — a converted lead, an import, an integration: not asked about them.
    const plain = await createDeal({ name: "Поставка без формы" })
    expect(plain.status).toBe(201)
    expect((await stored(plain.body.data.id)).customFields).toEqual({ units: 1 })

    // With own fields — the form: the required one is missing, and no deal is made.
    const before = await dealCount()
    const missing = await createDeal({ name: "Склад в Сумгаите", customFields: { units: "4" } })
    expect(missing.status).toBe(400)
    expect(missing.body.ownField).toEqual({ code: "REQUIRED_FIELD", field: "project_type", label: "Тип проекта" })
    expect(await dealCount()).toBe(before)

    const made = await createDeal({
      name: "Склад в Сумгаите",
      customFields: { project_type: "Внедрение", units: "4", delivery_day: "2027-03-12", has_tender: true },
    })
    expect(made.status).toBe(201)
    first = made.body.data.id
    expect((await stored(first)).customFields).toEqual({ project_type: "Внедрение", units: 4, delivery_day: "2027-03-12", has_tender: true })
    expect((await getDeal(first)).body.data.customFields).toEqual({ project_type: "Внедрение", units: 4, delivery_day: "2027-03-12", has_tender: true })
  })

  it("a value is stored as the field's type; a wrong one is refused by name and nothing moves", async () => {
    as(SALES, "sales")
    const was = await stored(first)

    const comma = await patchDeal(first, { customFields: { units: "12,5" } })
    expect(comma.status).toBe(200)
    const after = await stored(first)
    expect(after.customFields.units).toBe(12.5)
    // A save of own fields alone is a change to the deal: its version moves.
    expect(after.updatedAt.getTime()).toBeGreaterThan(was.updatedAt.getTime())

    const refusals: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ units: "много" }, { code: "INVALID_VALUE", field: "units", reason: "NOT_A_NUMBER" }],
      [{ delivery_day: "2027-02-30" }, { code: "INVALID_VALUE", field: "delivery_day", reason: "NOT_A_DATE" }],
      [{ project_type: "Аренда" }, { code: "INVALID_VALUE", field: "project_type", reason: "NOT_AN_OPTION" }],
      [{ has_tender: "возможно" }, { code: "INVALID_VALUE", field: "has_tender", reason: "NOT_A_BOOLEAN" }],
      [{ budget_line: "A-1" }, { code: "UNKNOWN_FIELD", field: "budget_line" }],
      [{ retired: "x" }, { code: "UNKNOWN_FIELD", field: "retired" }],
      [{ project_type: "" }, { code: "REQUIRED_FIELD", field: "project_type" }],
      // One bad value refuses the whole save: the good one next to it is not written.
      [{ has_tender: false, units: "много" }, { code: "INVALID_VALUE", field: "units" }],
    ]
    for (const [patch, problem] of refusals) {
      const res = await patchDeal(first, { customFields: patch })
      expect(res.status, JSON.stringify(patch)).toBe(400)
      expect(res.body.ownField, JSON.stringify(patch)).toMatchObject(problem)
    }
    expect((await stored(first)).customFields).toEqual(after.customFields)

    // Clearing a field that is not required removes it; the rest stays.
    expect((await patchDeal(first, { customFields: { delivery_day: null, has_tender: "" } })).status).toBe(200)
    expect((await stored(first)).customFields).toEqual({ project_type: "Внедрение", units: 12.5 })

    // What changed is in the journal, field by field.
    await vi.waitFor(async () => {
      const rows: Array<{ oldValue: unknown; newValue: unknown }> = await bypass(() => prisma.auditLog.findMany({
        where: { organizationId: ORG, entityType: "deal", entityId: first, action: "update" },
        orderBy: { createdAt: "asc" },
      }))
      expect(rows.map((row) => row.newValue)).toContainEqual({ customFields: { units: 12.5 } })
      expect(rows.map((row) => row.oldValue)).toContainEqual({ customFields: { delivery_day: "2027-03-12", has_tender: true } })
    }, { timeout: 5_000 })
  })

  it("a locked field is the administrator's: refused to everyone else by name, kept when sent back untouched", async () => {
    as(SALES, "sales")
    const refused = await patchDeal(first, { customFields: { erp_code: "ERP-0042", units: 3 } })
    expect(refused.status).toBe(403)
    expect(refused.body.ownField).toEqual({ code: "FIELD_LOCKED", field: "erp_code", label: "Код в учётной системе" })
    expect((await stored(first)).customFields).toEqual({ project_type: "Внедрение", units: 12.5 })

    as(ADMIN, "admin")
    expect((await patchDeal(first, { customFields: { erp_code: "ERP-0042" } })).status).toBe(200)
    expect((await stored(first)).customFields.erp_code).toBe("ERP-0042")

    // The salesperson's form sends every field back; the locked one is as it was.
    as(SALES, "sales")
    const form = await patchDeal(first, { name: "Склад в Сумгаите — 2 очередь", customFields: { project_type: "Поддержка", erp_code: "ERP-0042", units: 3 } })
    expect(form.status).toBe(200)
    expect((await stored(first)).customFields).toEqual({ project_type: "Поддержка", units: 3, erp_code: "ERP-0042" })
    // …and clearing it is a change like any other.
    expect((await patchDeal(first, { customFields: { erp_code: null } })).status).toBe(403)
    expect((await stored(first)).customFields.erp_code).toBe("ERP-0042")

    // A new deal: a locked field is not the salesperson's to set either.
    const before = await dealCount()
    const made = await createDeal({ name: "С кодом", customFields: { project_type: "Внедрение", erp_code: "ERP-1" } })
    expect(made.status).toBe(403)
    expect(made.body.ownField).toMatchObject({ code: "FIELD_LOCKED", field: "erp_code" })
    expect(await dealCount()).toBe(before)
  })

  it("two saves of different fields at once keep both", async () => {
    as(SALES, "sales")
    for (let round = 0; round < 4; round++) {
      await patchDeal(first, { customFields: { units: null, has_tender: null, delivery_day: null } })
      const results = await Promise.all([
        patchDeal(first, { customFields: { units: round + 10 } }),
        patchDeal(first, { customFields: { has_tender: true } }),
        patchDeal(first, { customFields: { delivery_day: "2027-04-01" } }),
      ])
      expect(results.map((r) => r.status)).toEqual([200, 200, 200])
      expect((await stored(first)).customFields).toEqual({
        project_type: "Поддержка", erp_code: "ERP-0042", units: round + 10, has_tender: true, delivery_day: "2027-04-01",
      })
    }
  })

  it("a role the block is hidden from learns neither the fields nor the values, and does not write them", async () => {
    as(MANAGER, "manager")
    const fields = await readFields()
    expect(fields.status).toBe(200)
    expect(fields.body.data.fields).toEqual([])
    expect((await getDeal(first)).body.data).not.toHaveProperty("customFields")
    const list = await call(deals.GET(req("/api/v1/deals?view=list", "GET")))
    expect(list.body.data.deals.length).toBeGreaterThan(0)
    for (const row of list.body.data.deals) expect(row).not.toHaveProperty("customFields")

    // REST drops a field the role may not write; the deal's own name is still saved.
    const was = (await stored(first)).customFields
    const res = await patchDeal(first, { name: "Склад в Сумгаите — менеджер", customFields: { units: 99 } })
    expect(res.status).toBe(200)
    expect((await stored(first)).customFields).toEqual(was)

    // The salesperson's list carries the values — the columns are made of them.
    as(SALES, "sales")
    const mine = await call(deals.GET(req("/api/v1/deals?view=list", "GET")))
    expect(mine.body.data.deals.find((row: { id: string }) => row.id === first).customFields).toEqual(was)
  })

  it("the list names a deal's owner — a person of this organisation, and nobody else", async () => {
    as(ADMIN, "admin")
    expect((await patchDeal(first, { assignedTo: SALES })).status).toBe(200)
    const rows = async (): Promise<Array<{ id: string; assignedTo: string | null; assignedToName?: string }>> =>
      (await call(deals.GET(req("/api/v1/deals?view=list", "GET")))).body.data.deals
    const listed = await rows()
    expect(listed.find((row) => row.id === first)).toMatchObject({ assignedTo: SALES, assignedToName: "Satış" })
    // A deal nobody owns has no name to show.
    for (const row of listed.filter((r) => !r.assignedTo)) expect(row).not.toHaveProperty("assignedToName")

    // An id that is not a person of this organisation is never given a name from another one.
    await bypass(() => prisma.deal.update({ where: { id: first }, data: { assignedTo: OTHER_ADMIN } }))
    expect((await rows()).find((row) => row.id === first)).not.toHaveProperty("assignedToName")
    await bypass(() => prisma.deal.update({ where: { id: first }, data: { assignedTo: null } }))
  })

  it("another organisation has none of it", async () => {
    as(OTHER_ADMIN, "admin", OTHER)
    expect((await readFields()).body.data.fields).toEqual([])
    expect((await patchDeal(first, { customFields: { units: 1 } })).status).toBe(404)
    expect((await getDeal(first)).status).toBe(404)
    // The first organisation's field is not a field here.
    const made = await createDeal({ name: "Özgə sövdələşmə", customFields: { project_type: "Внедрение" } })
    expect(made.status).toBe(400)
    expect(made.body.ownField).toEqual({ code: "UNKNOWN_FIELD", field: "project_type" })
    expect(await dealCount(OTHER)).toBe(0)
    expect((await redefine(fieldIds.units, { fieldLabel: "Özgə" })).status).toBe(404)
  })

  it("nobody types the name integrations read: the server spells it from the label, the next free one of that object", async () => {
    as(ADMIN, "admin")
    const first = await define({ entityType: "deal", fieldLabel: "Çatdırılma tarixi", fieldType: "date" })
    // The same words again: that name is taken in deals, so this one gets «_2».
    const second = await define({ entityType: "deal", fieldLabel: "Çatdırılma tarixi", fieldType: "date" })
    expect([first.body.data.fieldName, second.body.data.fieldName]).toEqual(["chatdirilma_tarixi", "chatdirilma_tarixi_2"])
    // Another object has its own names.
    expect((await define({ entityType: "contact", fieldLabel: "Çatdırılma tarixi", fieldType: "date" })).body.data.fieldName).toBe("chatdirilma_tarixi")
    // An API client may still name it; a name that is taken is a refusal, not a 500.
    const taken = await define({ entityType: "deal", fieldName: "chatdirilma_tarixi", fieldLabel: "Başqa", fieldType: "text" })
    expect(taken.status).toBe(409)
    expect(taken.body.code).toBe("FIELD_NAME_TAKEN")
  })

  // Read as the administrator, who sees every deal: what is asked here is the filter, not the record rules.
  const list = async (params: Record<string, string>) => {
    as(ADMIN, "admin")
    return call(deals.GET(req(`/api/v1/deals?${new URLSearchParams({ view: "list", ...params })}`, "GET")))
  }
  const idsWith = async (column: string, values: string[]): Promise<string[]> =>
    (await list({ cf: JSON.stringify({ [column]: { values } }) })).body.data.deals.map((row: { id: string }) => row.id)

  // The values are written by the administrator, who may change every deal: the record rules are another test's.
  it("a «list» becomes «several values» and keeps every stored value", async () => {
    as(SALES, "sales")
    expect((await stored(first)).customFields.project_type).toBe("Поддержка")
    // Only an administrator changes a field's type.
    expect((await redefine(fieldIds.project_type, { fieldType: "multiselect" })).status).toBe(403)

    as(ADMIN, "admin")
    const turned = await redefine(fieldIds.project_type, { fieldType: "multiselect", options: ["Внедрение", "Поддержка", "Обучение"] })
    expect(turned.status).toBe(200)
    expect(turned.body.data).toMatchObject({ fieldType: "multiselect" })
    // Nothing is rewritten: the stored text reads as one chosen value.
    expect((await stored(first)).customFields.project_type).toBe("Поддержка")
    expect(await idsWith("own:project_type", ["Поддержка"])).toContain(first)

    // The form sends it back as it reads it: not a change.
    as(ADMIN, "admin")
    const was = await stored(first)
    expect((await patchDeal(first, { customFields: { project_type: ["Поддержка"] } })).status).toBe(200)
    expect((await stored(first)).updatedAt.getTime()).toBe(was.updatedAt.getTime())

    // A second product: stored in the field's order, whatever order it was ticked in.
    expect((await patchDeal(first, { customFields: { project_type: ["Поддержка", "Внедрение"] } })).status).toBe(200)
    expect((await stored(first)).customFields.project_type).toEqual(["Внедрение", "Поддержка"])
    expect((await getDeal(first)).body.data.customFields.project_type).toEqual(["Внедрение", "Поддержка"])
  })

  it("a deal of several values is found by any of them and stands in the group of each", async () => {
    as(ADMIN, "admin")
    const one = await createDeal({ name: "Только обучение", customFields: { project_type: ["Обучение"] } })
    expect(one.status).toBe(201)
    expect((await stored(one.body.data.id)).customFields.project_type).toEqual(["Обучение"])

    expect(await idsWith("own:project_type", ["Внедрение"])).toEqual([first])
    expect((await idsWith("own:project_type", ["Обучение", "Поддержка"])).sort()).toEqual([first, one.body.data.id].sort())
    // «Not set» finds the deal made without the form, not the ones that hold a value.
    const empty = await idsWith("own:project_type", [""])
    expect(empty).not.toContain(first)
    expect(empty).not.toContain(one.body.data.id)
    expect(empty.length).toBeGreaterThan(0)

    const grouped = await list({ groupBy: "own:project_type" })
    expect(grouped.status).toBe(200)
    const counts = Object.fromEntries(grouped.body.data.groups.map((group: { key: string; count: number }) => [group.key, group.count]))
    expect(counts).toMatchObject({ "Внедрение": 1, "Поддержка": 1, "Обучение": 1 })
    // In the order of the field's options, «not set» last.
    expect(grouped.body.data.groups.map((group: { key: string }) => group.key).slice(0, 3)).toEqual(["Внедрение", "Поддержка", "Обучение"])
    expect(grouped.body.data.groups.at(-1).key).toBe("")
    // One group's deals are the list with that group as a filter.
    const inGroup = await list({ inGroup: "own:project_type", groupKey: "Поддержка" })
    expect(inGroup.body.data.deals.map((row: { id: string }) => row.id)).toEqual([first])
  })

  it("a value of several is refused by name like any other, and a required one cannot be emptied", async () => {
    as(ADMIN, "admin")
    const was = (await stored(first)).customFields
    const refusals: Array<[unknown, Record<string, unknown>]> = [
      [["Внедрение", "Аренда"], { code: "INVALID_VALUE", field: "project_type", reason: "NOT_AN_OPTION" }],
      [[1, 2], { code: "INVALID_VALUE", field: "project_type", reason: "NOT_AN_OPTION" }],
      [[], { code: "REQUIRED_FIELD", field: "project_type" }],
    ]
    for (const [value, problem] of refusals) {
      const res = await patchDeal(first, { customFields: { project_type: value } })
      expect(res.status, JSON.stringify(value)).toBe(400)
      expect(res.body.ownField, JSON.stringify(value)).toMatchObject(problem)
    }
    expect((await stored(first)).customFields).toEqual(was)
  })

  it("back to one choice only while no deal holds two; never into or out of another type", async () => {
    as(ADMIN, "admin")
    const held = await redefine(fieldIds.project_type, { fieldType: "select" })
    expect(held.status).toBe(409)
    expect(held.body).toMatchObject({ code: "SEVERAL_VALUES_HELD", count: 1 })
    expect(await bypass(() => prisma.customField.findUniqueOrThrow({ where: { id: fieldIds.project_type } }))).toMatchObject({ fieldType: "multiselect" })

    // Into or out of «several» from anything but a one-choice list would leave values it cannot read.
    expect((await redefine(fieldIds.project_type, { fieldType: "text" })).body.code).toBe("TYPE_CHANGE_NOT_ALLOWED")
    expect((await redefine(fieldIds.units, { fieldType: "multiselect" })).body.code).toBe("TYPE_CHANGE_NOT_ALLOWED")
    // Tasks keep their fields elsewhere: no «several values» there.
    const task = await define({ entityType: "task", fieldLabel: "Brendlər", fieldType: "multiselect", options: ["A", "B"] })
    expect(task.status).toBe(400)
    expect(task.body.code).toBe("MULTI_NOT_FOR_ENTITY")

    // One value left: it may go back, and the one-item value reads as the choice.
    as(ADMIN, "admin")
    expect((await patchDeal(first, { customFields: { project_type: ["Поддержка"] } })).status).toBe(200)
    as(ADMIN, "admin")
    expect((await redefine(fieldIds.project_type, { fieldType: "select" })).status).toBe(200)
    expect(await idsWith("own:project_type", ["Поддержка"])).toContain(first)
    as(ADMIN, "admin")
    const was = await stored(first)
    expect((await patchDeal(first, { customFields: { project_type: "Поддержка" } })).status).toBe(200)
    expect((await stored(first)).updatedAt.getTime()).toBe(was.updatedAt.getTime())
  })

  it("the edit window takes a note and a close date off a deal", async () => {
    as(ADMIN, "admin")
    expect((await patchDeal(first, { notes: "Позвонить после тендера", expectedClose: "2027-05-01" })).status).toBe(200)
    expect((await getDeal(first)).body.data).toMatchObject({ notes: "Позвонить после тендера" })
    expect((await patchDeal(first, { notes: "", expectedClose: null })).status).toBe(200)
    const after = await bypass(() => prisma.deal.findUniqueOrThrow({ where: { id: first }, select: { notes: true, expectedClose: true } }))
    expect(after).toEqual({ notes: null, expectedClose: null })
  })
})

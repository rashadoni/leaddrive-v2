/**
 * «Сделать копию» сделки and «Зачем это поле» on a real Postgres, connected as an application role
 * without BYPASSRLS, the tables under the standard tenant policy — the real routes; only the browser
 * session and the outside world (notifications, webhooks, workflows) are stood in (owner 2026-12-06,
 * from the Dynamics 365 review; mock «Сделка: четыре мелочи» — «Давай»).
 *
 *  - A copy is a new deal: the same company, contact, amount, currency, pipeline, tags, own fields
 *    and product lines; the pipeline's first open stage, the person who pressed as the owner, its
 *    own code. The source keeps everything it had, its lines included.
 *  - A field the person may not write is not copied — the amount, and with it the lines it is the
 *    sum of; a locked own field goes over only for an administrator.
 *  - A required own field the source left empty refuses the copy by name; nothing is made.
 *  - Another organisation's deal cannot be copied.
 *  - «Зачем это поле» is stored by the settings route, refused over 300 characters, and handed to
 *    the deal form by the own-fields route.
 *
 * Shares the database gate of src/__tests__/deal-code-name-postgres.test.ts: set
 * DEAL_CODE_NAME_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55513:5432 postgres:16
 *   DEAL_CODE_NAME_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55513/postgres
 * Without it the suite is skipped; CI runs it in `static-checks` and in the deploy («Deal code and
 * name database gate»), where `DEAL_CODE_NAME_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DEAL_CODE_NAME_TEST_DATABASE_URL
if (!adminUrl && process.env.DEAL_CODE_NAME_DB_GATE === "required") {
  throw new Error("DEAL_CODE_NAME_TEST_DATABASE_URL is required by the deal code and name database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.DEAL_CODE_NAME_TEST_DATABASE_URL
  if (!admin) return null
  const name = `deal_copy_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "deal-copy-fixture-only"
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
const MIGRATION = "20270125090000_custom_field_description"
const RLS_TABLES = [
  "deals", "deal_line_items", "companies", "contacts", "custom_fields", "field_permissions", "audit_logs",
  "pipelines", "pipeline_stages",
]

const ORG = "org-copy"
const OTHER = "org-copy-other"
const ADMIN = "user-copy-admin"
const SALES = "user-copy-sales"
const MANAGER = "user-copy-manager"
const OTHER_ADMIN = "user-copy-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "deal-copy-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("a deal's copy and an own field's «why» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let copy!: typeof import("@/app/api/v1/deals/[id]/copy/route")
  let deals!: typeof import("@/app/api/v1/deals/route")
  let naming!: typeof import("@/app/api/v1/deals/naming/route")
  let fields!: typeof import("@/app/api/v1/custom-fields/route")
  let field!: typeof import("@/app/api/v1/custom-fields/[id]/route")
  let ownFields!: typeof import("@/app/api/v1/deals/own-fields/route")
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
  const copyDeal = (id: string) => call(copy.POST(req(`/api/v1/deals/${id}/copy`, "POST"), { params: Promise.resolve({ id }) }))
  const dealCount = async (orgId = ORG): Promise<number> => bypass(() => prisma.deal.count({ where: { organizationId: orgId } }))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dealRow = async (id: string): Promise<any> => bypass(() => prisma.deal.findUniqueOrThrow({
    where: { id },
    include: { lineItems: { orderBy: { sortOrder: "asc" } } },
  }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-copy-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    copy = await import("@/app/api/v1/deals/[id]/copy/route")
    deals = await import("@/app/api/v1/deals/route")
    naming = await import("@/app/api/v1/deals/naming/route")
    fields = await import("@/app/api/v1/custom-fields/route")
    field = await import("@/app/api/v1/custom-fields/[id]/route")
    ownFields = await import("@/app/api/v1/deals/own-fields/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@copy.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@copy.test", name: "Leyla", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@copy.test", name: "Murad", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      await prisma.company.create({ data: { id: "co-akkord", organizationId: ORG, name: "Akkord MMC" } })
      await prisma.contact.create({ data: { id: "ct-aynur", organizationId: ORG, fullName: "Aynur Həsənova", companyId: "co-akkord" } })
      await prisma.pipeline.create({ data: { id: "pl-sales", organizationId: ORG, name: "Satış", isDefault: true } })
      const stages = [
        { name: "LEAD", displayName: "Lid", sortOrder: 2, probability: 10 },
        // Sorted first although made second: the copy starts at the pipeline's order, not the table's.
        { name: "INTAKE", displayName: "Qəbul", sortOrder: 1, probability: 5 },
        { name: "PROPOSAL", displayName: "Təklif", sortOrder: 3, probability: 50 },
        { name: "WON", displayName: "Qazanıldı", sortOrder: 4, probability: 100, isWon: true },
        { name: "LOST", displayName: "Uduzdu", sortOrder: 5, probability: 0, isLost: true },
      ]
      for (const stage of stages) await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId: "pl-sales", ...stage } })
      await prisma.customField.create({
        data: { organizationId: ORG, entityType: "deal", fieldName: "partner", fieldLabel: "Партнёр", fieldType: "text" },
      })
      await prisma.customField.create({
        data: { organizationId: ORG, entityType: "deal", fieldName: "margin", fieldLabel: "Маржа, %", fieldType: "number", adminOnly: true },
      })
      await prisma.deal.create({ data: { id: "deal-foreign", organizationId: OTHER, name: "Foreign deal" } })
    })

    // Codes on: a copy shows it is a deal of its own by its own number.
    as(ADMIN, "admin")
    const rule = await call(naming.PUT(req("/api/v1/deals/naming", "PUT", {
      code: { enabled: true, prefix: "AK", digits: 5 },
      name: { enabled: false, parts: ["company"], separator: " — " },
    })))
    expect(rule.status).toBe(200)
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration is what the schema says", () => {
    const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    expect(text).toMatch(/ALTER TABLE "custom_fields" ADD COLUMN "description" TEXT;/)
    expect(text).toMatch(/char_length\("description"\) <= 300/)
  })

  let source = ""

  it("a copy is a new deal at the first open stage, the presser's, with the source's money, lines and fields", async () => {
    as(ADMIN, "admin")
    const made = await call(deals.POST(req("/api/v1/deals", "POST", {
      name: "Akkord — bulud xidməti",
      companyId: "co-akkord",
      contactId: "ct-aynur",
      pipelineId: "pl-sales",
      stage: "PROPOSAL",
      valueAmount: 18400,
      currency: "AZN",
      expectedClose: "2026-12-20",
      tags: ["bulud", "2026"],
      customFields: { partner: "Smart Solutions", margin: 18 },
    })))
    expect(made.status).toBe(201)
    source = made.body.data.id
    await bypass(async () => {
      await prisma.dealLineItem.create({ data: { organizationId: ORG, dealId: source, name: "Abunə", quantity: 12, unitPrice: 1200, discountPct: 0, sortOrder: 0 } })
      await prisma.dealLineItem.create({ data: { organizationId: ORG, dealId: source, name: "Quraşdırma", quantity: 1, unitPrice: 4000, discountPct: 0, sortOrder: 1 } })
      await prisma.deal.update({ where: { id: source }, data: { assignedTo: SALES } })
    })
    const before = await dealRow(source)

    as(ADMIN, "admin")
    const copied = await copyDeal(source)
    expect(copied.status).toBe(201)
    expect(copied.body.data).toMatchObject({ name: "Akkord — bulud xidməti", lines: 2 })
    expect(copied.body.data.code).toMatch(/^AK-\d{5}$/)
    expect(copied.body.data.code).not.toBe(before.code)

    const copyRow = await dealRow(copied.body.data.id)
    expect(copyRow).toMatchObject({
      organizationId: ORG,
      companyId: "co-akkord",
      contactId: "ct-aynur",
      pipelineId: "pl-sales",
      stage: "INTAKE",
      probability: 5,
      currency: "AZN",
      tags: ["bulud", "2026"],
      assignedTo: ADMIN,
      expectedClose: null,
      customFields: { partner: "Smart Solutions", margin: 18 },
    })
    expect(Number(copyRow.valueAmount)).toBe(18400)
    expect(copyRow.lineItems.map((line: { name: string; quantity: unknown; unitPrice: unknown }) => [line.name, Number(line.quantity), Number(line.unitPrice)]))
      .toEqual([["Abunə", 12, 1200], ["Quraşdırma", 1, 4000]])

    // The source is as it was.
    const after = await dealRow(source)
    expect(after).toMatchObject({ stage: "PROPOSAL", assignedTo: SALES, code: before.code })
    expect(after.lineItems).toHaveLength(2)
    // The copy is in the journal as a new deal. The journal row is a deal-created effect written after
    // the answer (crm-commands/deal/effects, not awaited), so it is waited for, not read at once: read
    // at once it was there on some runs and not on others (PR #1957, 2026-12-07).
    await vi.waitFor(async () => {
      const journal = await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG, entityId: copied.body.data.id, action: "create" } }))
      expect(journal).toHaveLength(1)
    }, { timeout: 5_000, interval: 50 })
  })

  it("a locked own field goes over only for an administrator", async () => {
    as(SALES, "sales")
    const copied = await copyDeal(source)
    expect(copied.status).toBe(201)
    const copyRow = await dealRow(copied.body.data.id)
    expect(copyRow.customFields).toEqual({ partner: "Smart Solutions" })
    expect(copyRow.assignedTo).toBe(SALES)
  })

  it("a field the person may not write is not copied: no amount, and no lines it is the sum of", async () => {
    // A manager here sees the amount but does not set it. The manager's permissions are read for the
    // first time below, so the process cache of field permissions holds nothing older.
    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "deal", fieldName: "valueAmount", access: "visible" } }))
    as(MANAGER, "manager")
    const copied = await copyDeal(source)
    expect(copied.status).toBe(201)
    expect(copied.body.data.lines).toBe(0)
    const copyRow = await dealRow(copied.body.data.id)
    expect(Number(copyRow.valueAmount)).toBe(0)
    expect(copyRow.lineItems).toHaveLength(0)
    expect(copyRow.companyId).toBe("co-akkord")
  })

  it("a required own field the source left empty refuses the copy by name, and nothing is made", async () => {
    await bypass(() => prisma.customField.create({
      data: { organizationId: ORG, entityType: "deal", fieldName: "region", fieldLabel: "Регион", fieldType: "text", isRequired: true },
    }))
    as(ADMIN, "admin")
    const count = await dealCount()
    const refused = await copyDeal(source)
    expect(refused.status).toBe(400)
    expect(refused.body.ownField).toMatchObject({ code: "REQUIRED_FIELD", field: "region" })
    expect(await dealCount()).toBe(count)
    await bypass(() => prisma.customField.updateMany({ where: { organizationId: ORG, fieldName: "region" }, data: { isActive: false } }))
  })

  it("another organisation's deal cannot be copied", async () => {
    as(ADMIN, "admin")
    const count = await dealCount(OTHER)
    const refused = await copyDeal("deal-foreign")
    expect(refused.status).toBe(404)
    expect(await dealCount(OTHER)).toBe(count)
  })

  it("«Зачем это поле» is stored, refused over 300 characters, and handed to the deal form", async () => {
    as(ADMIN, "admin")
    const made = await call(fields.POST(req("/api/v1/custom-fields", "POST", {
      entityType: "deal", fieldName: "forecast_margin", fieldLabel: "Прогнозируемая маржа", fieldType: "number",
      isRecommended: true, description: "  Без маржи сделка не попадёт в отчёт по прибыли.  ",
    })))
    expect(made.status).toBe(201)
    expect(made.body.data.description).toBe("Без маржи сделка не попадёт в отчёт по прибыли.")

    const tooLong = await call(fields.POST(req("/api/v1/custom-fields", "POST", {
      entityType: "deal", fieldName: "too_long", fieldLabel: "Слишком", fieldType: "text", description: "я".repeat(301),
    })))
    expect(tooLong.status).toBe(400)
    expect(await bypass(() => prisma.customField.count({ where: { organizationId: ORG, fieldName: "too_long" } }))).toBe(0)

    as(SALES, "sales")
    const read = await call(ownFields.GET(req("/api/v1/deals/own-fields", "GET")))
    expect(read.body.data.fields.find((def: { fieldName: string }) => def.fieldName === "forecast_margin"))
      .toMatchObject({ description: "Без маржи сделка не попадёт в отчёт по прибыли.", isRecommended: true })

    // An empty sentence is none; a save without the key leaves it as it is.
    as(ADMIN, "admin")
    const id = made.body.data.id
    const kept = await call(field.PUT(req(`/api/v1/custom-fields/${id}`, "PUT", { fieldLabel: "Маржа (прогноз)" }), { params: Promise.resolve({ id }) }))
    expect(kept.status).toBe(200)
    expect(kept.body.data.description).toBe("Без маржи сделка не попадёт в отчёт по прибыли.")
    const cleared = await call(field.PUT(req(`/api/v1/custom-fields/${id}`, "PUT", { description: "   " }), { params: Promise.resolve({ id }) }))
    expect(cleared.body.data.description).toBeNull()
  })
})

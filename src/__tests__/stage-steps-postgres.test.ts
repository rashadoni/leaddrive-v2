/**
 * «Шаги этапа» on a real Postgres, connected as an application role without BYPASSRLS, the tables
 * under the standard tenant policy — the real routes; only the browser session and the outside world
 * are stood in (owner 2026-12-07, mock «Шаги этапа и группировка» — «Давай»).
 *
 *  - The shape is held by the database itself: no more than eight steps, ticks are an object.
 *  - Only whoever edits Settings writes a stage's steps; a field a step waits for must exist; an
 *    edit keeps each step's id, so a deal's tick stays with its step.
 *  - A step of the deal's current stage is ticked by whoever edits deals; two ticks at once both
 *    stay; a field step is not ticked by hand; a step of another stage is refused; a tick is not an
 *    edit of the deal (`updatedAt` stays).
 *  - The deal page reads the steps with the pipeline and the ticks with the deal.
 *  - Another organisation neither writes the steps nor ticks them.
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
  const name = `stage_steps_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "stage-steps-fixture-only"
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
vi.mock("@/lib/api-auth", async () => {
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    // the role's own permissions, as the real gate reads them
    requireAuth: vi.fn(async (_req: unknown, module?: string, action?: "read" | "write") => {
      if (!browser.current) return unauthorized()
      if (module && action && !checkPermission(browser.current.role as Parameters<typeof checkPermission>[0], module, action)) {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
      }
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270128090000_pipeline_stage_steps"
const RLS_TABLES = [
  "deals", "deal_line_items", "companies", "contacts", "custom_fields", "field_permissions", "audit_logs",
  "pipelines", "pipeline_stages",
]

const ORG = "org-steps"
const OTHER = "org-steps-other"
const ADMIN = "user-steps-admin"
const SALES = "user-steps-sales"
const MANAGER = "user-steps-manager"
const SUPPORT = "user-steps-support"
const OTHER_ADMIN = "user-steps-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "stage-steps-schema-")), "schema.prisma")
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


;(scratch ? describe : describe.skip)("a pipeline stage's steps on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let steps!: typeof import("@/app/api/v1/pipeline-stages/[id]/steps/route")
  let ticks!: typeof import("@/app/api/v1/deals/[id]/stage-steps/route")
  let dealRoute!: typeof import("@/app/api/v1/deals/[id]/route")
  let pipelineRoute!: typeof import("@/app/api/v1/pipelines/[id]/route")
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
  const putSteps = (stageId: string, list: unknown[]) =>
    call(steps.PUT(req(`/api/v1/pipeline-stages/${stageId}/steps`, "PUT", { steps: list }), { params: Promise.resolve({ id: stageId }) }))
  const tick = (dealId: string, stepId: string, done: boolean) =>
    call(ticks.POST(req(`/api/v1/deals/${dealId}/stage-steps`, "POST", { stepId, done }), { params: Promise.resolve({ id: dealId }) }))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stageRow = async (id: string): Promise<any> => bypass(() => prisma.pipelineStage.findUniqueOrThrow({ where: { id } }))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dealRow = async (id: string): Promise<any> => bypass(() => prisma.deal.findUniqueOrThrow({ where: { id } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'stage-steps-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration's own checks, as written: `db push` knows the columns, not the constraints.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    const checks = migration.split(";").map((part) => part.trim()).filter((part) => /ADD CONSTRAINT/.test(part))
    expect(checks).toHaveLength(2)
    sql(scratch!.adminDb, checks.map((part) => `${part.replace(/^--.*$/gm, "").trim()};`).join("\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    steps = await import("@/app/api/v1/pipeline-stages/[id]/steps/route")
    ticks = await import("@/app/api/v1/deals/[id]/stage-steps/route")
    dealRoute = await import("@/app/api/v1/deals/[id]/route")
    pipelineRoute = await import("@/app/api/v1/pipelines/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@steps.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@steps.test", name: "Leyla", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@steps.test", name: "Murad", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: SUPPORT, organizationId: ORG, email: "support@steps.test", name: "Nigar", passwordHash: "x", role: "support" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      await prisma.pipeline.create({ data: { id: "pl-sales", organizationId: ORG, name: "Satış", isDefault: true } })
      await prisma.pipelineStage.create({ data: { id: "st-qual", organizationId: ORG, pipelineId: "pl-sales", name: "QUALIFIED", displayName: "Kvalifikasiya", sortOrder: 1 } })
      await prisma.pipelineStage.create({ data: { id: "st-nego", organizationId: ORG, pipelineId: "pl-sales", name: "NEGOTIATION", displayName: "Danışıqlar", sortOrder: 2 } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "delivery", fieldLabel: "Срок поставки", fieldType: "date" } })
      await prisma.deal.create({ data: { id: "deal-azersun", organizationId: ORG, name: "Azersun — avadanlıq", pipelineId: "pl-sales", stage: "NEGOTIATION", valueAmount: 24000 } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the database holds the shape: at most eight steps, ticks an object", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `step${i}aaaa`, text: `Step ${i}`, field: null }))
    await expect(bypass(() => prisma.pipelineStage.update({ where: { id: "st-qual" }, data: { steps: nine } }))).rejects.toThrow(/pipeline_stages_steps_shape_check/)
    await expect(bypass(() => prisma.deal.update({ where: { id: "deal-azersun" }, data: { stageStepTicks: ["x"] } }))).rejects.toThrow(/deals_stage_step_ticks_shape_check/)
    expect((await stageRow("st-qual")).steps).toEqual([])
    expect((await dealRow("deal-azersun")).stageStepTicks).toEqual({})
  })

  let ids: string[] = []

  it("only whoever edits Settings writes a stage's steps, each field one the deal has", async () => {
    const list = [
      { text: "Позвонить ЛПР и подтвердить бюджет", field: null },
      { text: "Отправить клиенту КП ссылкой" },
      { text: "Указать дату закрытия", field: "expectedClose" },
      { text: "Указать срок поставки", field: "own:delivery" },
    ]
    for (const [user, role] of [[SALES, "sales"], [MANAGER, "manager"]] as const) {
      as(user, role)
      expect((await putSteps("st-nego", list)).status).toBe(403)
    }
    expect((await stageRow("st-nego")).steps).toEqual([])

    as(ADMIN, "admin")
    const unknown = await putSteps("st-nego", [...list, { text: "Указать регион", field: "own:region" }])
    expect(unknown.status).toBe(400)
    expect(unknown.body.stepsProblem).toEqual({ code: "UNKNOWN_FIELD", index: 4, field: "own:region" })
    const many = await putSteps("st-nego", Array.from({ length: 9 }, (_, i) => ({ text: `Addım ${i + 1}` })))
    expect(many.body.stepsProblem).toEqual({ code: "TOO_MANY", max: 8 })
    expect((await stageRow("st-nego")).steps).toEqual([])

    const saved = await putSteps("st-nego", list)
    expect(saved.status).toBe(200)
    expect(saved.body.data.steps.map((s: { text: string; field: string | null }) => [s.text, s.field])).toEqual([
      ["Позвонить ЛПР и подтвердить бюджет", null],
      ["Отправить клиенту КП ссылкой", null],
      ["Указать дату закрытия", "expectedClose"],
      ["Указать срок поставки", "own:delivery"],
    ])
    ids = saved.body.data.steps.map((s: { id: string }) => s.id)
    expect(new Set(ids).size).toBe(4)
    expect((await stageRow("st-nego")).steps).toEqual(saved.body.data.steps)
  })

  it("a deal's step of its stage is ticked by whoever edits deals; two at once both stay; it is not an edit", async () => {
    const before = await dealRow("deal-azersun")
    as(SUPPORT, "support")
    expect((await tick("deal-azersun", ids[0], true)).status).toBe(403)

    as(SALES, "sales")
    const [a, b] = await Promise.all([tick("deal-azersun", ids[0], true), tick("deal-azersun", ids[1], true)])
    expect([a.status, b.status]).toEqual([200, 200])
    const after = await dealRow("deal-azersun")
    expect(Object.keys(after.stageStepTicks).sort()).toEqual([ids[0], ids[1]].sort())
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime())

    const byField = await tick("deal-azersun", ids[2], true)
    expect(byField).toMatchObject({ status: 409, body: { code: "STEP_BY_FIELD" } })
    const elsewhere = await tick("deal-azersun", "notonthisstage1", true)
    expect(elsewhere).toMatchObject({ status: 409, body: { code: "STEP_NOT_ON_STAGE" } })

    const untick = await tick("deal-azersun", ids[1], false)
    expect(untick.status).toBe(200)
    expect(Object.keys(untick.body.data.ticks)).toEqual([ids[0]])
    expect(Object.keys((await dealRow("deal-azersun")).stageStepTicks)).toEqual([ids[0]])
  })

  it("an edit of the steps keeps their ids, so a tick stays with its step", async () => {
    as(ADMIN, "admin")
    const current = (await stageRow("st-nego")).steps as { id: string; text: string; field: string | null }[]
    const edited = await putSteps("st-nego", [
      { ...current[0], text: "Позвонить ЛПР" },
      current[3],
      current[2],
    ])
    expect(edited.status).toBe(200)
    expect(edited.body.data.steps.map((s: { id: string }) => s.id)).toEqual([ids[0], ids[3], ids[2]])
    expect(edited.body.data.steps[0].text).toBe("Позвонить ЛПР")
  })

  it("the deal page reads the steps with the pipeline and the ticks with the deal", async () => {
    as(SALES, "sales")
    const pipeline = await call(pipelineRoute.GET(req("/api/v1/pipelines/pl-sales", "GET"), { params: Promise.resolve({ id: "pl-sales" }) }))
    const stage = pipeline.body.data.stages.find((s: { name: string }) => s.name === "NEGOTIATION")
    expect(stage.steps.map((s: { id: string }) => s.id)).toEqual([ids[0], ids[3], ids[2]])
    const deal = await call(dealRoute.GET(req("/api/v1/deals/deal-azersun", "GET"), { params: Promise.resolve({ id: "deal-azersun" }) }))
    expect(deal.status).toBe(200)
    expect(Object.keys(deal.body.data.stageStepTicks)).toEqual([ids[0]])
  })

  it("another organisation neither writes the steps nor ticks them", async () => {
    as(OTHER_ADMIN, "admin", OTHER)
    expect((await putSteps("st-nego", [])).status).toBe(404)
    expect((await tick("deal-azersun", ids[0], false)).status).toBe(404)
    expect((await stageRow("st-nego")).steps).toHaveLength(3)
    expect(Object.keys((await dealRow("deal-azersun")).stageStepTicks)).toEqual([ids[0]])
  })
})

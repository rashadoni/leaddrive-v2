/**
 * Production to a customer's order on a real Postgres (docs/module-plans/manufacturing.md), the
 * application connected as a role without BYPASSRLS, the new tables under the migration's own
 * checks and policies. The real routes run under the real requireAuth; only the browser session and
 * the outside world (webhooks, the browser push) are stood in.
 *
 *  - A recipe has versions: the next one needs a reason and a difference, two editors cannot
 *    overwrite each other, and an order keeps the version it was made with.
 *  - A seller makes an order from a deal's line and never sees a cost; a worker sees their own
 *    stages without prices; nobody finishes another person's stage.
 *  - The status follows the stages. Two people pressing «started» at once start it once.
 *  - What is missing goes to purchasing as one request; a cancelled request makes it missing again.
 *  - «Problem» stops the order in front of the foreman, in the bell they really read.
 *  - Another organization sees and changes nothing; an organization without the module — neither.
 *
 * Set MANUFACTURING_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55577:5432 postgres:16
 *   MANUFACTURING_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55577/postgres
 * Without it the suite is skipped; CI runs it in `static-checks` and in the deploy («Manufacturing
 * database gate»), where MANUFACTURING_DB_GATE=required turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MANUFACTURING_TEST_DATABASE_URL
if (!adminUrl && process.env.MANUFACTURING_DB_GATE === "required") {
  throw new Error("MANUFACTURING_TEST_DATABASE_URL is required by the manufacturing database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.MANUFACTURING_TEST_DATABASE_URL
  if (!admin) return null
  const name = `manufacturing_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "manufacturing-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
const pushes = vi.hoisted(() => ({ sent: [] as { userId: string | null; title: string; url?: string }[] }))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (_orgId: string, userId: string | null, payload: { title: string; url?: string }) => {
    pushes.sent.push({ userId, title: payload.title, url: payload.url })
    return { sent: 1, removed: 0 }
  }),
}))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const API = "http://localhost:3000/api/v1/manufacturing"
const ORG = "org-workshop"
const OTHER = "org-workshop-other"
const PLAIN = "org-without-module"
/** Tables of the neighbours this suite writes to, under the standard policy as on production. */
const RLS_TABLES = ["deals", "deal_line_items", "products", "product_costs", "purchase_requests", "purchase_request_items", "purchase_orders", "purchase_order_items", "audit_logs", "companies"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "manufacturing-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const PEOPLE: [string, string, string[]][] = [
  // id, role, modules hidden in the person's card
  ["admin", "admin", []],
  ["rauf", "manager", []],
  ["leyla", "sales", []],
  ["elvin", "viewer", ["crm", "sales"]],
  ["nigar", "viewer", []],
  ["buyer", "procurement", []],
  // The module is not given to them.
  ["sevda", "viewer", ["manufacturing"]],
]

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const recipe = (over: { mdf?: number; people?: [string | null, string | null] } = {}) => ({
  materials: [
    { name: "MDF lövhə 18 mm", quantity: over.mdf ?? 3, unit: "vərəq", wastePct: 5, unitCost: 62 },
    { name: "Lak", quantity: 1.2, unit: "kq", wastePct: 0, unitCost: 11 },
  ],
  stages: [
    { name: "Kəsim", minutes: 90, assigneeId: over.people ? over.people[0] : `elvin-${ORG}` },
    { name: "Yığma", minutes: 180, assigneeId: over.people ? over.people[1] : `nigar-${ORG}` },
  ],
})

;(scratch ? describe : describe.skip)("production to a customer's order on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  const routes = {
    specs: null as unknown as typeof import("@/app/api/v1/manufacturing/specs/route"),
    spec: null as unknown as typeof import("@/app/api/v1/manufacturing/specs/[id]/route"),
    versions: null as unknown as typeof import("@/app/api/v1/manufacturing/specs/[id]/versions/route"),
    drawing: null as unknown as typeof import("@/app/api/v1/manufacturing/specs/[id]/drawing/route"),
    drawings: null as unknown as typeof import("@/app/api/v1/manufacturing/drawings/[file]/route"),
    people: null as unknown as typeof import("@/app/api/v1/manufacturing/people/route"),
    settings: null as unknown as typeof import("@/app/api/v1/manufacturing/settings/route"),
    materials: null as unknown as typeof import("@/app/api/v1/manufacturing/materials/route"),
    orders: null as unknown as typeof import("@/app/api/v1/manufacturing/orders/route"),
    order: null as unknown as typeof import("@/app/api/v1/manufacturing/orders/[id]/route"),
    actions: null as unknown as typeof import("@/app/api/v1/manufacturing/orders/[id]/actions/route"),
    material: null as unknown as typeof import("@/app/api/v1/manufacturing/orders/[id]/materials/[materialId]/route"),
    stage: null as unknown as typeof import("@/app/api/v1/manufacturing/orders/[id]/stages/[stageId]/route"),
    myWork: null as unknown as typeof import("@/app/api/v1/manufacturing/my-work/route"),
    deal: null as unknown as typeof import("@/app/api/v1/manufacturing/deals/[id]/route"),
    reports: null as unknown as typeof import("@/app/api/v1/manufacturing/reports/route"),
    exported: null as unknown as typeof import("@/app/api/v1/manufacturing/reports/export/route"),
    bell: null as unknown as typeof import("@/app/api/v1/notifications/route"),
  }
  let createdDb = false
  let createdRole = false
  let runtime = ""
  let logs = ""
  let specId = ""
  let dealId = ""
  let lineId = ""

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (person: string, orgId = ORG) => {
    const [, role, hiddenModules] = PEOPLE.find(([id]) => id === person)!
    session.current = { user: { id: `${person}-${orgId}`, organizationId: orgId, role, hiddenModules, email: `${person}@${orgId}.example`, name: person } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`${API}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any; text: string }> => {
    const answer = await res
    const text = await answer.text()
    return { status: answer.status, body: JSON.parse(text), text }
  }
  const makeOrder = async (over: Record<string, unknown> = {}) => {
    as("rauf")
    const made = await call(routes.orders.POST(req("/orders", "POST", { specId, quantity: 2, dueDate: inDays(7), masterId: `rauf-${ORG}`, ...over })))
    expect(made.status, made.text).toBe(201)
    return made.body.data.id as string
  }
  const readOrder = async (id: string, person = "rauf") => {
    as(person)
    const read = await call(routes.order.GET(req(`/orders/${id}`), ctx({ id })))
    expect(read.status, read.text).toBe(200)
    return read.body.data
  }
  const onStage = (person: string, orderId: string, stageId: string, body: unknown) => {
    as(person)
    return call(routes.stage.PATCH(req(`/orders/${orderId}/stages/${stageId}`, "PATCH", body), ctx({ id: orderId, stageId })))
  }
  const act = (person: string, id: string, body: unknown) => {
    as(person)
    return call(routes.actions.POST(req(`/orders/${id}/actions`, "POST", body), ctx({ id })))
  }
  /** What the person's bell really shows. */
  const bellOf = async (person: string) => {
    as(person)
    const read = await call(routes.bell.GET(new NextRequest("http://localhost:3000/api/v1/notifications")))
    const rows = (Array.isArray(read.body.data) ? read.body.data : read.body.data.notifications) as { title: string; message: string; url?: string | null }[]
    return rows
  }

  beforeAll(async () => {
    // The runtime guard refuses /tmp, as it should in production.
    runtime = mkdtempSync(path.join(homedir(), ".manufacturing-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".manufacturing-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'manufacturing-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration's own checks and policies, which `db push` does not know.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270210090000_production_orders/migration.sql"), "utf8")
    const own = migration.slice(migration.indexOf("-- Closed vocabularies"))
    expect(own.match(/CREATE POLICY/g)).toHaveLength(6)
    sql(scratch!.adminDb, `${own}\n${RLS_TABLES.map(tenantPolicy).join("\n")}`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    routes.specs = await import("@/app/api/v1/manufacturing/specs/route")
    routes.spec = await import("@/app/api/v1/manufacturing/specs/[id]/route")
    routes.versions = await import("@/app/api/v1/manufacturing/specs/[id]/versions/route")
    routes.drawing = await import("@/app/api/v1/manufacturing/specs/[id]/drawing/route")
    routes.drawings = await import("@/app/api/v1/manufacturing/drawings/[file]/route")
    routes.people = await import("@/app/api/v1/manufacturing/people/route")
    routes.settings = await import("@/app/api/v1/manufacturing/settings/route")
    routes.materials = await import("@/app/api/v1/manufacturing/materials/route")
    routes.orders = await import("@/app/api/v1/manufacturing/orders/route")
    routes.order = await import("@/app/api/v1/manufacturing/orders/[id]/route")
    routes.actions = await import("@/app/api/v1/manufacturing/orders/[id]/actions/route")
    routes.material = await import("@/app/api/v1/manufacturing/orders/[id]/materials/[materialId]/route")
    routes.stage = await import("@/app/api/v1/manufacturing/orders/[id]/stages/[stageId]/route")
    routes.myWork = await import("@/app/api/v1/manufacturing/my-work/route")
    routes.deal = await import("@/app/api/v1/manufacturing/deals/[id]/route")
    routes.reports = await import("@/app/api/v1/manufacturing/reports/route")
    routes.exported = await import("@/app/api/v1/manufacturing/reports/export/route")
    routes.bell = await import("@/app/api/v1/notifications/route")

    const modules = { crm: true, sales: true, boards: true, procurement: true, settings: true }
    await bypass(async () => {
      for (const id of [ORG, OTHER, PLAIN]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, settings: { invoice: { defaultCurrency: "AZN" } }, modules: { ...modules, ...(id === PLAIN ? {} : { manufacturing: true }) } } })
        for (const [person, role, hiddenModules] of PEOPLE) {
          await prisma.user.create({ data: { id: `${person}-${id}`, organizationId: id, email: `${person}@${id}.example`, name: person, passwordHash: "x", role, hiddenModules } })
        }
      }
      await prisma.company.create({ data: { id: "co-otel", organizationId: ORG, name: "Nümunə Otel" } })
      const deal = await prisma.deal.create({
        data: {
          organizationId: ORG, name: "Nümunə Otel — lobbi mebeli", stage: "won", valueAmount: 2200, currency: "AZN", assignedTo: `leyla-${ORG}`, companyId: "co-otel",
          lineItems: { create: [
            { organizationId: ORG, name: "Resepşn masası", quantity: 2, unitPrice: 1000, discountPct: 11, sortOrder: 0 },
            { organizationId: ORG, name: "Çatdırılma", quantity: 1, unitPrice: 420, sortOrder: 1 },
          ] },
        },
        include: { lineItems: { orderBy: { sortOrder: "asc" } } },
      })
      dealId = deal.id
      lineId = deal.lineItems[0].id
    })
    as("rauf")
    const rate = await call(routes.settings.PUT(req("/settings", "PUT", { hourlyRate: 9 })))
    expect(rate.status, rate.text).toBe(200)
    const spec = await call(routes.specs.POST(req("/specs", "POST", { name: "Resepşn masası", unit: "ədəd", recipe: recipe() })))
    expect(spec.status, spec.text).toBe(201)
    specId = spec.body.data.id
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const folder of [runtime, logs]) if (folder) rmSync(folder, { recursive: true, force: true })
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("keeps the versions of a recipe: a reason, a difference, and no blind overwrite", async () => {
    as("rauf")
    const save = (body: unknown) => call(routes.versions.POST(req(`/specs/${specId}/versions`, "POST", body), ctx({ id: specId })))
    expect((await save({ basedOn: 1, reason: " ", recipe: recipe({ mdf: 4 }) })).status).toBe(400)
    expect((await save({ basedOn: 1, reason: "eyni", recipe: recipe() })).body.code).toBe("NO_CHANGE")
    expect((await save({ basedOn: 1, reason: "boş", recipe: { materials: [], stages: [] } })).status).toBe(400)
    const order = await makeOrder()

    // Two people saving what they opened as version 1: one version 2, the other is told.
    as("rauf")
    const both = await Promise.all([
      save({ basedOn: 1, reason: "Arxa divar əlavə olundu", recipe: recipe({ mdf: 4 }) }),
      save({ basedOn: 1, reason: "Başqa səbəb", recipe: recipe({ mdf: 5 }) }),
    ])
    expect(both.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(both.find((answer) => answer.status === 409)!.body.code).toBe("STALE")

    const read = (await call(routes.spec.GET(req(`/specs/${specId}`), ctx({ id: specId })))).body.data
    expect(read.spec.version).toBe(2)
    expect(read.spec.versions.map((version: { version: number }) => version.version)).toEqual([2, 1])
    // The order in the workshop still needs 3 sheets a piece.
    const kept = (await readOrder(order)).order
    expect(kept.specVersion).toBe(1)
    expect(kept.materials[0]).toMatchObject({ name: "MDF lövhə 18 mm", quantity: 6, needed: 6.3 })

    // Back to the first recipe for the cases below.
    expect((await save({ basedOn: 2, reason: "Əvvəlki kimi", recipe: recipe() })).status).toBe(201)
  })

  it("counts the plan: materials with waste, work at the rate, profit at the deal's price", async () => {
    as("leyla")
    const made = await call(routes.orders.POST(req("/orders", "POST", { specId, quantity: 2, dueDate: inDays(7), masterId: `rauf-${ORG}`, dealId, dealLineItemId: lineId })))
    expect(made.status, made.text).toBe(201)
    const { order } = await readOrder(made.body.data.id)
    expect(order).toMatchObject({ customerName: "Nümunə Otel", deal: { name: "Nümunə Otel — lobbi mebeli" } })
    // 6 sheets + 5 % = 6.3 × 62 = 390.60; 2.4 kg × 11 = 26.40. Work: (90 + 180) × 2 = 540 min = 9 h × 9.
    expect(order.cost.plan).toEqual({ materials: 417, unpriced: 0, minutes: 540, work: 81, total: 498 })
    // 2 × 1000 − 11 %.
    expect(order.cost.revenue).toBe(1780)
    expect(order.cost.profit).toEqual({ amount: 1282, pct: 72 })

    // The seller and the worker read the same order without a single figure of it.
    for (const person of ["leyla", "elvin"]) {
      const seen = await readOrder(made.body.data.id, person)
      expect(seen.order.cost).toBeNull()
      expect(seen.order.materials.map((material: { unitCost: number | null }) => material.unitCost)).toEqual([null, null])
      expect(seen.may.manage).toBe(false)
    }
    as("leyla")
    const tab = await call(routes.deal.GET(req(`/deals/${dealId}`), ctx({ id: dealId })))
    // Everywhere but in the random ids: «cmy2ww3yx00023qvycosttaac» is a deal line, not a cost (2026-12-25).
    expect(JSON.stringify(JSON.parse(tab.text), (key, value) => (/^id$|Id$/.test(key) ? undefined : value))).not.toMatch(/cost|profit|unitPrice/i)
    expect(tab.body.data.lines.map((line: { specId: string | null }) => line.specId)).toEqual([specId, null])
    expect(tab.body.data.orders).toHaveLength(1)
    expect(tab.body.data.orders[0]).toMatchObject({ dealLineItemId: lineId, quantity: 2, status: "planned", stage: "Kəsim", done: 0, stages: 2 })
  })

  it("the hourly rate is in the organization's currency and adds nothing to prices in another one", async () => {
    as("rauf")
    const euro = await call(routes.specs.POST(req("/specs", "POST", { name: "İtalyan kreslosu", currency: "EUR", recipe: recipe() })))
    const id = euro.body.data.id
    expect((await call(routes.spec.GET(req(`/specs/${id}`), ctx({ id })))).body.data).toMatchObject({ hourlyRate: null, spec: { currency: "EUR" } })
    const made = await call(routes.orders.POST(req("/orders", "POST", { specId: id, quantity: 1, dueDate: inDays(3), dealId, dealLineItemId: lineId })))
    expect(made.status, made.text).toBe(201)
    // 900 manats of the deal and 81 manats of work are not euros: unknown, not a wrong sum.
    const { cost } = (await readOrder(made.body.data.id)).order
    expect(cost).toMatchObject({ currency: "EUR", hourlyRate: null, revenue: null, profit: null })
    expect(cost.plan.total).toBeNull()
    const cancelled = await call(routes.actions.POST(req(`/orders/${made.body.data.id}/actions`, "POST", { action: "cancel", reason: "sınaq" }), ctx({ id: made.body.data.id })))
    expect(cancelled.status, cancelled.text).toBe(200)
  })

  it("the seller makes orders only from a deal; a worker and a stranger to the module make none", async () => {
    const body = { specId, quantity: 1, dueDate: inDays(3) }
    as("leyla")
    expect((await call(routes.orders.POST(req("/orders", "POST", body)))).status).toBe(403)
    as("elvin")
    expect((await call(routes.orders.POST(req("/orders", "POST", { ...body, dealId })))).status).toBe(403)
    as("sevda")
    expect((await call(routes.orders.GET(req("/orders")))).status).toBe(403)
    as("rauf", PLAIN)
    expect((await call(routes.orders.GET(req("/orders")))).status).toBe(403)
    as("rauf")
    expect((await call(routes.orders.POST(req("/orders", "POST", { ...body, dueDate: inDays(-2) })))).body.code).toBe("DUE_IN_PAST")
    expect((await call(routes.orders.POST(req("/orders", "POST", { ...body, masterId: `sevda-${ORG}` })))).body.code).toBe("PERSON_NOT_HERE")
    expect((await call(routes.orders.POST(req("/orders", "POST", { ...body, dealId, dealLineItemId: "someone-elses" })))).body.code).toBe("FOREIGN_LINE")
    const people = (await call(routes.people.GET(req("/people")))).body.data.people as { id: string }[]
    expect(people.map((person) => person.id)).not.toContain(`sevda-${ORG}`)
    expect(people.map((person) => person.id)).toContain(`elvin-${ORG}`)
  })

  it("the order goes by its stages, each finished by the person it is given to", async () => {
    const id = await makeOrder()
    const [cut, build] = (await readOrder(id)).order.stages as { id: string }[]
    // Not their stage, and not their turn.
    expect((await onStage("nigar", id, cut.id, { action: "start" })).body.code).toBe("NOT_YOUR_STAGE")
    expect((await onStage("nigar", id, build.id, { action: "start" })).body.code).toBe("PREVIOUS_NOT_DONE")
    expect((await onStage("elvin", id, cut.id, { action: "assign", assigneeId: null })).status).toBe(403)

    as("elvin")
    const twice = await Promise.all([0, 1].map(() => call(routes.stage.PATCH(req("", "PATCH", { action: "start" }), ctx({ id, stageId: cut.id })))))
    expect(twice.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect((await readOrder(id)).order.status).toBe("in_work")

    // Started yesterday: the clock has a night in it, so the worker is asked.
    await bypass(() => prisma.productionOrderStage.update({ where: { id: cut.id }, data: { startedAt: new Date(Date.now() - 20 * 3_600_000) } }))
    expect((await onStage("elvin", id, cut.id, { action: "finish" })).body.code).toBe("MINUTES_REQUIRED")
    expect((await onStage("elvin", id, cut.id, { action: "finish", minutes: 200 })).status).toBe(200)
    expect((await bellOf("nigar"))[0].title).toBe("Növbə sizdədir: Yığma")
    expect(pushes.sent.at(-1)).toMatchObject({ userId: `nigar-${ORG}`, url: "/manufacturing/my-work" })

    // The foreman takes the finished stage back while nothing has started after it.
    expect((await onStage("rauf", id, cut.id, { action: "reopen" })).status).toBe(200)
    expect((await onStage("nigar", id, build.id, { action: "start" })).body.code).toBe("PREVIOUS_NOT_DONE")
    expect((await onStage("elvin", id, cut.id, { action: "finish", minutes: 210 })).status).toBe(200)
    expect((await onStage("nigar", id, build.id, { action: "start" })).status).toBe(200)
    expect((await onStage("rauf", id, cut.id, { action: "reopen" })).body.code).toBe("NEXT_STARTED")

    expect((await act("rauf", id, { action: "deliver" })).body.code).toBe("NOT_READY")
    expect((await onStage("nigar", id, build.id, { action: "finish" })).status).toBe(200)
    const ready = (await readOrder(id)).order
    expect(ready).toMatchObject({ status: "ready", next: { kind: "deliver" } })
    expect(ready.actualMinutes).toBe(210)
    expect(ready.cost.actualWork).toBe(31.5)
    expect((await bellOf("rauf"))[0].title).toMatch(/^Sifariş İS-\d{4} hazırdır$/)

    expect((await act("elvin", id, { action: "deliver" })).status).toBe(403)
    expect((await act("rauf", id, { action: "deliver" })).status).toBe(200)
    expect((await onStage("nigar", id, build.id, { action: "start" })).body.code).toBe("CLOSED")
    expect((await act("rauf", id, { action: "undo_deliver" })).status).toBe(200)
    expect((await readOrder(id)).order.status).toBe("ready")
  })

  it("the worker's phone: their own stages, no price, no customer", async () => {
    const id = await makeOrder({ note: "Hündürlük 1100 mm", customerName: "Gizli Müştəri" })
    as("elvin")
    const mine = await call(routes.myWork.GET(req("/my-work")))
    const job = mine.body.data.jobs.find((row: { orderId: string }) => row.orderId === id)
    expect(job).toMatchObject({ stage: "Kəsim", quantity: 2, plannedMinutes: 180, canStart: true, waitsFor: null, note: "Hündürlük 1100 mm" })
    expect(mine.text).not.toMatch(/Gizli|cost|price/i)
    expect(mine.body.data.jobs.every((row: { stage: string }) => row.stage === "Kəsim")).toBe(true)
    as("nigar")
    const next = (await call(routes.myWork.GET(req("/my-work")))).body.data.jobs.find((row: { orderId: string }) => row.orderId === id)
    expect(next).toMatchObject({ stage: "Yığma", canStart: false, waitsFor: "Kəsim" })
  })

  it("«problem» stands first in front of the foreman until it is solved", async () => {
    const id = await makeOrder()
    const [cut] = (await readOrder(id)).order.stages as { id: string }[]
    expect((await onStage("elvin", id, cut.id, { action: "problem", problem: "rain" })).status).toBe(400)
    expect((await onStage("elvin", id, cut.id, { action: "problem", problem: "broken_machine", note: "Mişar dayandı" })).status).toBe(200)
    expect((await readOrder(id)).order.next).toEqual({ kind: "problem", stageId: cut.id })
    const [notice] = await bellOf("rauf")
    expect(notice.title).toMatch(/dəzgah xarabdır$/)
    expect(notice.message).toBe("elvin · Kəsim. Mişar dayandı")
    expect((await act("elvin", id, { action: "resolve" })).status).toBe(403)
    expect((await act("rauf", id, { action: "resolve" })).status).toBe(200)
    expect((await readOrder(id)).order.problem).toBeNull()
  })

  it("what is missing goes to purchasing once, and comes back when the request dies", async () => {
    const id = await makeOrder()
    const before = (await readOrder(id)).order
    expect(before.next).toEqual({ kind: "buy", count: 2 })
    as("rauf")
    const [mdf, lacquer] = before.materials as { id: string }[]
    expect((await call(routes.material.PATCH(req("", "PATCH", { state: "have" }), ctx({ id, materialId: lacquer.id })))).status).toBe(200)

    const sent = await Promise.all([act("rauf", id, { action: "ask_materials" }), act("rauf", id, { action: "ask_materials" })])
    expect(sent.map((answer) => answer.status).sort()).toEqual([201, 409])
    const requestId = sent.find((answer) => answer.status === 201)!.body.data.request.id
    const row = await bypass(() => prisma.purchaseRequest.findUniqueOrThrow({ where: { id: requestId }, include: { items: true } }))
    expect(row).toMatchObject({ status: "submitted", requestedById: `rauf-${ORG}` })
    // Waste included: that much has to be bought.
    expect(row.items.map((item: { name: string; quantity: unknown }) => [item.name, Number(item.quantity)])).toEqual([["MDF lövhə 18 mm", 6.3]])
    expect((await bellOf("buyer"))[0].title).toMatch(/^Satınalma sorğusu PR-/)
    const asked = (await readOrder(id)).order
    expect(asked.materials[0]).toMatchObject({ state: "asked", request: { id: requestId, arrived: false } })
    // Work may begin while the rest is on its way.
    expect(asked.next).toMatchObject({ kind: "start", onTheWay: 1 })

    await bypass(() => prisma.purchaseRequest.update({ where: { id: requestId }, data: { status: "cancelled" } }))
    expect((await readOrder(id)).order.next).toEqual({ kind: "buy", count: 1 })
    expect((await act("rauf", id, { action: "ask_materials" })).status).toBe(201)
    as("rauf")
    expect((await call(routes.material.PATCH(req("", "PATCH", { state: "have" }), ctx({ id, materialId: mdf.id })))).status).toBe(200)
    expect((await readOrder(id)).order.next.kind).toBe("start")
  })

  it("numbers are the organization's own and never repeat", async () => {
    as("rauf")
    const made = await Promise.all(Array.from({ length: 6 }, () => call(routes.orders.POST(req("/orders", "POST", { specId, quantity: 1, dueDate: inDays(5) })))))
    const numbers = made.map((answer) => answer.body.data.number as string)
    expect(new Set(numbers).size).toBe(6)
    as("rauf", OTHER)
    const spec = await call(routes.specs.POST(req("/specs", "POST", { name: "Stol", recipe: recipe({ people: [null, null] }) })))
    const first = await call(routes.orders.POST(req("/orders", "POST", { specId: spec.body.data.id, quantity: 1, dueDate: inDays(5) })))
    expect(first.body.data.number).toBe("İS-0001")
  })

  it("another organization reads and changes nothing here", async () => {
    const id = await makeOrder()
    const { order } = await readOrder(id)
    as("rauf", OTHER)
    expect((await call(routes.spec.GET(req(`/specs/${specId}`), ctx({ id: specId })))).status).toBe(404)
    expect((await call(routes.order.GET(req(`/orders/${id}`), ctx({ id })))).status).toBe(404)
    expect((await call(routes.order.PATCH(req("", "PATCH", { note: "x" }), ctx({ id })))).status).toBe(404)
    expect((await call(routes.actions.POST(req("", "POST", { action: "cancel", reason: "x" }), ctx({ id })))).status).toBe(404)
    expect((await call(routes.stage.PATCH(req("", "PATCH", { action: "start" }), ctx({ id, stageId: order.stages[0].id })))).status).toBe(404)
    expect((await call(routes.deal.GET(req(`/deals/${dealId}`), ctx({ id: dealId })))).status).toBe(404)
    const list = (await call(routes.orders.GET(req("/orders")))).body.data.orders as { name: string }[]
    expect(list.every((row) => row.name === "Stol")).toBe(true)
    // The policy itself, not only the routes' own `where`.
    const seen = await rls.runWithTenant(OTHER, async () => prisma.productionOrder.count({ where: { id } }))
    expect(seen).toBe(0)
  })

  it("a drawing is sealed on disk, served to its own workshop, kept while an order names it", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
    const upload = async (bytes: Buffer, type: string) => {
      const form = new FormData()
      form.set("file", new File([new Uint8Array(bytes)], "cizgi.png", { type }))
      return call(routes.drawing.PUT(new NextRequest(`${API}/specs/${specId}/drawing`, { method: "PUT", body: form }), ctx({ id: specId })))
    }
    as("rauf")
    expect((await upload(Buffer.from("<svg onload=alert(1)>"), "image/png")).body.code).toBe("FILE_TYPE")
    const put = await upload(png, "image/png")
    expect(put.status, put.text).toBe(200)
    const file = (put.body.data.drawing.url as string).split("/").at(-1)!
    const onDisk = path.join(runtime, "uploads", "production-drawings", file)
    expect(readFileSync(onDisk).subarray(0, 4).toString()).toBe("LDFE")
    const open = () => routes.drawings.GET(req(`/drawings/${file}`), ctx({ file }))
    as("elvin")
    const served = await open()
    expect(served.headers.get("content-type")).toBe("image/png")
    expect(Buffer.from(await served.arrayBuffer()).equals(png)).toBe(true)
    as("rauf", OTHER)
    expect((await open()).status).toBe(404)

    const id = await makeOrder()
    as("rauf")
    expect((await call(routes.drawing.DELETE(req("", "DELETE"), ctx({ id: specId })))).status).toBe(200)
    expect((await readOrder(id)).order.drawing.url).toContain(file)
    expect(existsSync(onDisk)).toBe(true)
  })

  it("a late order is told about once, and once more after its date is moved", async () => {
    const { runProductionOverdueJob } = await import("@/lib/manufacturing/overdue-job")
    const id = await makeOrder()
    const dueTo = (days: number) => bypass(() => prisma.productionOrder.update({ where: { id }, data: { dueDate: new Date(`${inDays(days)}T00:00:00.000Z`) } }))
    const late = async () => (await bellOf("rauf")).filter((row) => row.title.endsWith("gecikir")).length
    // Every order of the cases above is due later; only this one is late.
    await dueTo(-3)
    await runProductionOverdueJob()
    await runProductionOverdueJob()
    expect(await late()).toBe(1)
    expect((await readOrder(id)).order.daysLate).toBeGreaterThanOrEqual(2)
    as("rauf")
    expect((await call(routes.order.PATCH(req("", "PATCH", { dueDate: inDays(4) }), ctx({ id })))).status).toBe(200)
    expect((await readOrder(id)).order.daysLate).toBe(0)
    await dueTo(-2)
    await runProductionOverdueJob()
    expect(await late()).toBe(2)
  })

  it("the report: on time, planned against actual, and money only for those who see costs", async () => {
    // An order's id is random and may hold any digits, so the money is looked for everywhere but there.
    const withoutIds = (data: unknown) => JSON.stringify(data, (key, value) => (key === "id" ? undefined : value))
    as("rauf")
    const report = (await call(routes.reports.GET(req(`/reports?from=${inDays(-30)}&to=${inDays(30)}`)))).body.data
    expect(report.totals.orders).toBe(await bypass(() => prisma.productionOrder.count({ where: { organizationId: ORG, status: { not: "cancelled" } } })))
    expect(report.totals.lateNow).toBe(1)
    expect(report.stages[0]).toMatchObject({ name: "Kəsim", planned: 180, actual: 210, count: 1 })
    expect(report.money).toEqual([{ currency: "AZN", revenue: 1780, cost: 498, profit: 1282, orders: 1 }])
    expect(withoutIds(report)).toMatch(/1780/)
    as("elvin")
    const plain = await call(routes.reports.GET(req(`/reports?from=${inDays(-30)}&to=${inDays(30)}`)))
    expect(plain.body.data.money).toBeNull()
    expect(withoutIds(plain.body.data)).not.toMatch(/1780|1282|498/)
    expect((await routes.exported.GET(req("/reports/export"))).status).toBe(403)
    as("rauf")
    const file = await routes.exported.GET(req(`/reports/export?lang=ru&from=${inDays(-30)}&to=${inDays(30)}`))
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString()).toBe("PK")
  })

  it("the database refuses what no screen offers", async () => {
    const id = await makeOrder()
    const write = (data: Record<string, unknown>) => bypass(() => prisma.productionOrder.update({ where: { id }, data }))
    await expect(write({ status: "almost" })).rejects.toThrow(/production_orders_status_check/)
    await expect(write({ problem: "rain" })).rejects.toThrow(/production_orders_problem_check/)
    await expect(write({ quantity: 0 })).rejects.toThrow(/production_orders_amounts_check/)
    const stage = (await readOrder(id)).order.stages[0].id
    await expect(bypass(() => prisma.productionOrderStage.update({ where: { id: stage }, data: { status: "done" } }))).rejects.toThrow(/production_order_stages_facts_check/)
  })
})

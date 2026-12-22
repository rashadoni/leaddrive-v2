/**
 * «Сценарии продаж», steps 2–3, on a real Postgres connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy — the real routes and the real deal command;
 * only the browser session and the outside world (push, webhooks, workflows) are stood in (owner
 * 2026-12-08, mockup «Ssenari kartda, sövdələşmədə və menyuda» — «Давай, делай»).
 *
 *  - «Начать сценарий» on a deal starts it for the deal's contact, in the deal owner's queue, and the
 *    enrollment remembers the deal; a deal without a contact is refused by name.
 *  - A sequence set to start on a stage starts when the deal moves there — once; one set to start on a
 *    quote starts when the deal's quote is sent to the client; the deal's owner is told.
 *  - Closing the deal stops it.
 *  - The person's card reads the sequence with every step's day; the menu's number counts the owner's
 *    touches due today; another organization sees nothing of it.
 *  - «Что сейчас с клиентом?» (owner 2026-12-13): the deal offers the four ready plans without a sequence in the
 *    company; starting one makes it the company's — once, for two presses together too — and nothing starts by
 *    itself unless asked; each press leaves its mark, the person who made it takes it back, nobody else does.
 *  - The 9 o'clock line goes once a day to each person with touches due, only in the morning hours of
 *    the organization's day.
 *
 * Shares the database gate of src/__tests__/deal-code-name-postgres.test.ts: set
 * DEAL_CODE_NAME_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55514:5432 postgres:16
 *   DEAL_CODE_NAME_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55514/postgres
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
  const name = `seq_deal_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "seq-deal-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

// The bell is the real table: the notification module is stood in only for its push and mail.
const told = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(async (input: Record<string, unknown>) => {
    told.rows.push(input)
    const { prisma } = await import("@/lib/prisma")
    return prisma.notification.create({
      data: {
        organizationId: input.organizationId as string,
        userId: (input.userId as string) ?? "",
        type: (input.type as string) ?? "info",
        title: input.title as string,
        message: input.message as string,
        entityType: (input.entityType as string) ?? null,
        entityId: (input.entityId as string) ?? null,
      },
    })
  }),
}))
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
    getOrgModuleContext: vi.fn(async () => ({ plan: "enterprise", addons: [], modules: {} })),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270202090000_sequence_deal_start"
const RLS_TABLES = [
  "deals", "contacts", "leads", "companies", "sales_sequences", "sequence_steps", "sequence_enrollments",
  "pipelines", "pipeline_stages", "activities", "quotes", "quote_events", "audit_logs",
]

const ORG = "org-seq"
const OTHER = "org-seq-other"
const ADMIN = "user-seq-admin"
const SALES = "user-seq-sales"
const OTHER_ADMIN = "user-seq-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "seq-deal-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("a sales sequence on a person's card and started from a deal, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let enroll!: typeof import("@/app/api/v1/sequences/[id]/enroll/route")
  let forDeal!: typeof import("@/app/api/v1/sequences/for-deal/route")
  let forEntity!: typeof import("@/app/api/v1/sequences/for-entity/route")
  let count!: typeof import("@/app/api/v1/sequences/touches/count/route")
  let complete!: typeof import("@/app/api/v1/sequences/enrollments/[enrollmentId]/complete-step/route")
  let undo!: typeof import("@/app/api/v1/sequences/enrollments/[enrollmentId]/undo/route")
  let enrollment!: typeof import("@/app/api/v1/sequences/[id]/enrollments/[enrollmentId]/route")
  let dealRoute!: typeof import("@/app/api/v1/deals/[id]/route")
  let sequences!: typeof import("@/app/api/v1/sequences/route")
  let quotes!: typeof import("@/lib/cpq/client-link")
  let digest!: typeof import("@/lib/sequence-touch-digest")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method = "GET", payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const enrollments = async (where: Record<string, unknown> = {}): Promise<any[]> =>
    bypass(() => prisma.sequenceEnrollment.findMany({ where: { organizationId: ORG, ...where }, orderBy: { createdAt: "asc" } }))
  const makeSequence = async (body: Record<string, unknown>) => {
    as(ADMIN, "admin")
    const made = await call(sequences.POST(req("/api/v1/sequences", "POST", body)))
    expect(made.status).toBe(201)
    return made.body.data.id as string
  }
  const steps = [
    { stepOrder: 1, type: "call", delayDays: 0, subject: null, body: null },
    { stepOrder: 2, type: "email", delayDays: 1, subject: "Təklif", body: "Salam, {{first_name}}!" },
  ]

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'seq-deal-fixture-only' NOSUPERUSER NOBYPASSRLS`)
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
    enroll = await import("@/app/api/v1/sequences/[id]/enroll/route")
    forDeal = await import("@/app/api/v1/sequences/for-deal/route")
    forEntity = await import("@/app/api/v1/sequences/for-entity/route")
    count = await import("@/app/api/v1/sequences/touches/count/route")
    complete = await import("@/app/api/v1/sequences/enrollments/[enrollmentId]/complete-step/route")
    undo = await import("@/app/api/v1/sequences/enrollments/[enrollmentId]/undo/route")
    enrollment = await import("@/app/api/v1/sequences/[id]/enrollments/[enrollmentId]/route")
    dealRoute = await import("@/app/api/v1/deals/[id]/route")
    sequences = await import("@/app/api/v1/sequences/route")
    quotes = await import("@/lib/cpq/client-link")
    digest = await import("@/lib/sequence-touch-digest")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true }, settings: { language: "az", timezone: "Asia/Baku" } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@seq.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@seq.test", name: "Leyla", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      await prisma.contact.create({ data: { id: "ct-elvin", organizationId: ORG, fullName: "Elvin Quliyev", email: "elvin@numune.az" } })
      await prisma.contact.create({ data: { id: "ct-nigar", organizationId: ORG, fullName: "Nigar Səfərova" } })
      await prisma.contact.create({ data: { id: "ct-foreign", organizationId: OTHER, fullName: "Foreign person" } })
      await prisma.pipeline.create({ data: { id: "pl", organizationId: ORG, name: "Satış", isDefault: true } })
      const stages = [
        { name: "LEAD", displayName: "Yeni", sortOrder: 1, probability: 10 },
        { name: "PROPOSAL", displayName: "Təklif göndərildi", sortOrder: 2, probability: 50 },
        { name: "WON", displayName: "Qazanıldı", sortOrder: 3, probability: 100, isWon: true },
        { name: "LOST", displayName: "Uduzdu", sortOrder: 4, probability: 0, isLost: true },
      ]
      for (const stage of stages) await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId: "pl", ...stage } })
      await prisma.deal.create({ data: { id: "deal-elvin", organizationId: ORG, name: "Nümunə — CRM", pipelineId: "pl", stage: "LEAD", contactId: "ct-elvin", assignedTo: SALES } })
      await prisma.deal.create({ data: { id: "deal-nocontact", organizationId: ORG, name: "Kontaktsız", pipelineId: "pl", stage: "LEAD", assignedTo: SALES } })
      await prisma.deal.create({ data: { id: "deal-nigar", organizationId: ORG, name: "Nigar — təklif", pipelineId: "pl", stage: "LEAD", contactId: "ct-nigar", assignedTo: SALES } })
    })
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
    expect(text).toMatch(/ALTER TABLE "sales_sequences" ADD COLUMN "autoStartStage" TEXT;/)
    expect(text).toMatch(/ALTER TABLE "sales_sequences" ADD COLUMN "autoStartOnQuote" BOOLEAN NOT NULL DEFAULT false;/)
    expect(text).toMatch(/ALTER TABLE "sequence_enrollments" ADD COLUMN "dealId" TEXT;/)
    const plan = readFileSync(path.join(ROOT, "prisma/migrations/20270213090000_contact_plan_from_deal/migration.sql"), "utf8")
    expect(plan).toMatch(/ALTER TABLE "sales_sequences" ADD COLUMN "templateKey" TEXT;/)
    expect(plan).toMatch(/CREATE UNIQUE INDEX "sales_sequences_organizationId_templateKey_key" ON "sales_sequences"\("organizationId", "templateKey"\);/)
    expect(plan).toMatch(/ALTER TABLE "sequence_enrollments" ADD COLUMN "stepLog" JSONB NOT NULL DEFAULT '\[\]';/)
  })

  let byHand = ""

  it("«Начать сценарий» on a deal: its contact, in the deal owner's queue, the deal remembered", async () => {
    byHand = await makeSequence({ name: "Əl ilə", steps })

    as(ADMIN, "admin")
    const none = await call(enroll.POST(req(`/api/v1/sequences/${byHand}/enroll`, "POST", { dealId: "deal-nocontact" }), { params: Promise.resolve({ id: byHand }) }))
    expect(none).toMatchObject({ status: 422, body: { code: "DEAL_HAS_NO_CONTACT" } })

    const started = await call(enroll.POST(req(`/api/v1/sequences/${byHand}/enroll`, "POST", { dealId: "deal-elvin" }), { params: Promise.resolve({ id: byHand }) }))
    expect(started.status).toBe(201)
    const [row] = await enrollments({ sequenceId: byHand })
    expect(row).toMatchObject({ entityType: "contact", entityId: "ct-elvin", ownerId: SALES, dealId: "deal-elvin", enrolledBy: ADMIN, status: "active", currentStep: 0 })

    const again = await call(enroll.POST(req(`/api/v1/sequences/${byHand}/enroll`, "POST", { dealId: "deal-elvin" }), { params: Promise.resolve({ id: byHand }) }))
    expect(again.status).toBe(409)

    // Another organization cannot start one on this deal.
    as(OTHER_ADMIN, "admin", OTHER)
    const foreign = await call(enroll.POST(req(`/api/v1/sequences/${byHand}/enroll`, "POST", { dealId: "deal-elvin" }), { params: Promise.resolve({ id: byHand }) }))
    expect(foreign.status).toBe(404)
  })

  it("the deal page and the contact's card read it with every step's day; the menu counts the owner's touches", async () => {
    as(SALES, "sales")
    // The touch became due when the case before this one started the plan, and «late» is «due before today» on the
    // routes' own clock: read afresh, it was a late touch whenever midnight in Baku fell between the two cases. The
    // clock is held at the moment the touch became due (the JS clock only).
    vi.useFakeTimers({ toFake: ["Date"], now: (await enrollments({ sequenceId: byHand }))[0].nextStepAt })
    try {
      await dueTouchAsThePagesReadIt()
    } finally {
      vi.useRealTimers()
    }
  })

  async function dueTouchAsThePagesReadIt() {
    const deal = await call(forDeal.GET(req("/api/v1/sequences/for-deal?dealId=deal-elvin&tzOffset=-240")))
    expect(deal.status).toBe(200)
    expect(deal.body.data.contact).toMatchObject({ id: "ct-elvin", name: "Elvin Quliyev" })
    expect(deal.body.data.owner).toMatchObject({ id: SALES, name: "Leyla" })
    expect(deal.body.data.sequences).toHaveLength(1)
    expect(deal.body.data.sequences[0]).toMatchObject({ sequenceName: "Əl ilə", dealId: "deal-elvin", ownerName: "Leyla", dueNow: true, overdue: false })
    expect(deal.body.data.sequences[0].steps.map((s: { state: string }) => s.state)).toEqual(["current", "next"])

    const card = await call(forEntity.GET(req("/api/v1/sequences/for-entity?entityType=contact&entityId=ct-elvin&tzOffset=-240")))
    expect(card.body.data.entity).toMatchObject({ name: "Elvin Quliyev", email: "elvin@numune.az" })
    expect(card.body.data.sequences[0].steps[1].plannedAt).not.toBeNull()

    const mine = await call(count.GET(req("/api/v1/sequences/touches/count?tzOffset=-240")))
    expect(mine.body.data).toEqual({ due: 1, overdue: 0 })
    as(ADMIN, "admin")
    expect((await call(count.GET(req("/api/v1/sequences/touches/count?tzOffset=-240")))).body.data).toEqual({ due: 0, overdue: 0 })

    // Closed from the card with the queue's route: the next step is planned, nothing is due today.
    as(SALES, "sales")
    const [row] = await enrollments({ sequenceId: byHand })
    const done = await call(complete.POST(req(`/api/v1/sequences/enrollments/${row.id}/complete-step`, "POST", { outcome: "done" }), { params: Promise.resolve({ enrollmentId: row.id }) }))
    expect(done.status).toBe(200)
    expect((await call(count.GET(req("/api/v1/sequences/touches/count?tzOffset=-240")))).body.data).toEqual({ due: 0, overdue: 0 })

    // Another organization sees neither the person nor the deal.
    as(OTHER_ADMIN, "admin", OTHER)
    expect((await call(forEntity.GET(req("/api/v1/sequences/for-entity?entityType=contact&entityId=ct-elvin")))).status).toBe(404)
    expect((await call(forDeal.GET(req("/api/v1/sequences/for-deal?dealId=deal-elvin")))).status).toBe(404)
  }

  it("a sequence set to start on a stage starts when the deal moves there — once — and the owner is told", async () => {
    const onStage = await makeSequence({ name: "Təklif mərhələsi", autoStartStage: "PROPOSAL", steps })
    told.rows = []

    as(ADMIN, "admin")
    const moved = await call(dealRoute.PUT(req("/api/v1/deals/deal-nigar", "PUT", { stage: "PROPOSAL" }), { params: Promise.resolve({ id: "deal-nigar" }) }))
    expect(moved.status).toBe(200)
    const rows = await enrollments({ sequenceId: onStage })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entityType: "contact", entityId: "ct-nigar", ownerId: SALES, dealId: "deal-nigar" })
    const notice = told.rows.find((row) => row.entityType === "deal" && row.entityId === "deal-nigar")
    expect(notice).toMatchObject({ userId: SALES, kind: "sequence.autoStarted" })
    expect(String(notice!.title)).toContain("Nigar Səfərova")
    // A default stage is named as the deal's track names it in the organization's language.
    expect(String(notice!.message)).toContain("«Təklif»")

    // Back and forth to the same stage does not start a second one.
    await call(dealRoute.PUT(req("/api/v1/deals/deal-nigar", "PUT", { stage: "LEAD" }), { params: Promise.resolve({ id: "deal-nigar" }) }))
    await call(dealRoute.PUT(req("/api/v1/deals/deal-nigar", "PUT", { stage: "PROPOSAL" }), { params: Promise.resolve({ id: "deal-nigar" }) }))
    expect(await enrollments({ sequenceId: onStage })).toHaveLength(1)

    // The deal page says which sequences start there by themselves: the stage's code and the organization's name for it.
    as(SALES, "sales")
    const page = await call(forDeal.GET(req("/api/v1/sequences/for-deal?dealId=deal-nigar")))
    expect(page.body.data.autoStarts).toContainEqual({ name: "Təklif mərhələsi", stage: "PROPOSAL", stageName: "Təklif göndərildi", quote: false })
  })

  it("closing the deal stops the sequence of its contact", async () => {
    as(ADMIN, "admin")
    const won = await call(dealRoute.PUT(req("/api/v1/deals/deal-nigar", "PUT", { stage: "WON" }), { params: Promise.resolve({ id: "deal-nigar" }) }))
    expect(won.status).toBe(200)
    // The stop runs after the answer (sequence-auto-exit); wait for it.
    let live = 1
    for (let i = 0; i < 40 && live > 0; i++) {
      live = (await enrollments({ entityId: "ct-nigar", status: "active" })).length
      if (live > 0) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(live).toBe(0)
    const [stopped] = await enrollments({ entityId: "ct-nigar" })
    expect(stopped).toMatchObject({ status: "stopped", exitReason: "deal_closed" })
  })

  it("a sequence set to start on a quote starts when the deal's quote is sent to the client", async () => {
    const onQuote = await makeSequence({ name: "Təklifdən sonra", autoStartOnQuote: true, steps })
    await bypass(async () => {
      await prisma.deal.create({ data: { id: "deal-quote", organizationId: ORG, name: "KP", pipelineId: "pl", stage: "LEAD", contactId: "ct-elvin", assignedTo: ADMIN } })
      // Elvin's earlier sequence ended: this one is not refused for another being active.
      await prisma.sequenceEnrollment.updateMany({ where: { entityId: "ct-elvin" }, data: { status: "completed", nextStepAt: null } })
      await prisma.quote.create({
        data: {
          id: "quote-1", organizationId: ORG, quoteNumber: "KP-2026-001", dealId: "deal-quote", status: "draft",
          validUntil: new Date(Date.now() + 30 * 86_400_000), createdBy: ADMIN,
          lineItems: { create: [{ productName: "CRM", unitPrice: 100, quantity: 1, lineTotal: 100 }] },
        },
      })
    })
    told.rows = []
    const sent = await rls.runWithTenant(ORG, () => quotes.sendQuoteToClient({ orgId: ORG, userId: ADMIN, quoteId: "quote-1", channel: "link" }))
    expect(sent.ok).toBe(true)
    const rows = await enrollments({ sequenceId: onQuote })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entityId: "ct-elvin", ownerId: ADMIN, dealId: "deal-quote" })
    expect(told.rows.find((row) => row.kind === "sequence.autoStarted")).toMatchObject({ userId: ADMIN, entityId: "deal-quote" })
  })

  describe("a company without sequences: the ready plans on the deal", () => {
    const NEW = "org-seq-new"
    const BOSS = "user-new-admin"
    const SELLER = "user-new-sales"
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = async (dealId: string, locale = "az"): Promise<any> => (await call(forDeal.GET(req(`/api/v1/sequences/for-deal?dealId=${dealId}&tzOffset=-240&locale=${locale}`)))).body.data
    const start = (body: Record<string, unknown>) => call(forDeal.POST(req("/api/v1/sequences/for-deal", "POST", { locale: "az", ...body })))
    const press = (id: string, outcome: string) => call(complete.POST(req(`/api/v1/sequences/enrollments/${id}/complete-step`, "POST", { outcome }), { params: Promise.resolve({ enrollmentId: id }) }))
    const back = (id: string) => call(undo.POST(req(`/api/v1/sequences/enrollments/${id}/undo`, "POST", {}), { params: Promise.resolve({ enrollmentId: id }) }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const companySequences = (): Promise<any[]> => bypass(() => prisma.salesSequence.findMany({ where: { organizationId: NEW }, include: { steps: true } }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const timeline = (contactId: string): Promise<any[]> => bypass(() => prisma.activity.findMany({ where: { organizationId: NEW, contactId } }))

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.organization.create({ data: { id: NEW, name: "Yeni şirkət", slug: NEW, modules: { crm: true }, settings: { language: "ru", timezone: "Asia/Baku" } } })
        await prisma.user.create({ data: { id: BOSS, organizationId: NEW, email: "boss@new.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
        await prisma.user.create({ data: { id: SELLER, organizationId: NEW, email: "seller@new.test", name: "Aysel", passwordHash: "x", role: "sales" } })
        await prisma.pipeline.create({ data: { id: "pl-new", organizationId: NEW, name: "Satış", isDefault: true } })
        for (const n of [1, 2, 3]) {
          await prisma.contact.create({ data: { id: `ct-new-${n}`, organizationId: NEW, fullName: `Kontakt ${n}` } })
          await prisma.deal.create({ data: { id: `deal-new-${n}`, organizationId: NEW, name: `Sövdə ${n}`, pipelineId: "pl-new", stage: n === 2 ? "PROPOSAL" : "LEAD", contactId: `ct-new-${n}`, assignedTo: SELLER } })
        }
        await prisma.deal.create({ data: { id: "deal-new-empty", organizationId: NEW, name: "Kontaktsız", pipelineId: "pl-new", stage: "LEAD", assignedTo: SELLER } })
      })
    })

    it("offers four plans in the language of the screen — not the company's — the one for the stage first", async () => {
      as(BOSS, "admin", NEW)
      const fresh = await view("deal-new-1")
      expect(fresh.plans.map((p: { key: string }) => p.key)).toEqual(["website-lead", "after-quote", "cold-contact", "win-back"])
      expect(fresh.plans[0]).toMatchObject({ fits: true, sequenceId: null, workdaysOnly: true, autoStartOnQuote: false })
      expect(fresh.plans[0].steps[0].body).toMatch(/[əışçöğü]/i)
      expect((await view("deal-new-1", "ru")).plans[0].steps[0].subject).toBe("Позвонить по заявке")
      expect(fresh.timeZone).toBe("Asia/Baku")
      expect((await view("deal-new-2")).plans[0]).toMatchObject({ key: "after-quote", fits: true })
      // Reading creates nothing.
      expect(await companySequences()).toHaveLength(0)
    })

    it("starting one makes it the company's sequence once; nothing starts by itself unless asked", async () => {
      as(BOSS, "admin", NEW)
      expect(await start({ dealId: "deal-new-empty", planKey: "after-quote" })).toMatchObject({ status: 422, body: { code: "DEAL_HAS_NO_CONTACT" } })
      expect((await start({ dealId: "deal-new-1" })).status).toBe(400)
      expect(await companySequences()).toHaveLength(0)

      const both = await Promise.all([start({ dealId: "deal-new-1", planKey: "after-quote" }), start({ dealId: "deal-new-2", planKey: "after-quote" })])
      expect(both.map((r) => r.status)).toEqual([201, 201])
      const made = await companySequences()
      expect(made).toHaveLength(1)
      expect(made[0]).toMatchObject({ templateKey: "after-quote", autoStartOnQuote: false, autoEnrollSources: [], workdaysOnly: true, isActive: true, createdBy: BOSS })
      expect(made[0].steps.length).toBeGreaterThan(1)
      // Saved in the words the person read on the screen, in a company whose own language is another.
      expect(made[0].name).toBe("Kommersiya təklifindən sonra")
      const rows = await bypass(() => prisma.sequenceEnrollment.findMany({ where: { organizationId: NEW } }))
      expect(rows.map((r: { ownerId: string }) => r.ownerId)).toEqual([SELLER, SELLER])

      expect(await start({ dealId: "deal-new-1", planKey: "after-quote" })).toMatchObject({ status: 409, body: { code: "ALREADY_IN_PLAN" } })
      // Where the company allows a person one sequence at a time, the refusal names the one they are in.
      const settings = (over: Record<string, unknown>) => bypass(() => prisma.organization.update({ where: { id: NEW }, data: { settings: { language: "ru", timezone: "Asia/Baku", ...over } } }))
      await settings({ sequenceSingleActiveEnrollment: true })
      expect(await start({ dealId: "deal-new-1", planKey: "win-back" })).toMatchObject({ status: 409, body: { code: "IN_ANOTHER_SEQUENCE", name: made[0].name } })
      await settings({})

      // The company's own words stand on the next deal; switching the plan off takes it out of the choice.
      await bypass(() => prisma.sequenceStep.updateMany({ where: { sequenceId: made[0].id, stepOrder: 1 }, data: { body: "Öz sözümüz" } }))
      expect((await view("deal-new-3")).plans.find((p: { key: string }) => p.key === "after-quote")).toMatchObject({ sequenceId: made[0].id, steps: expect.arrayContaining([expect.objectContaining({ body: "Öz sözümüz" })]) })
      await start({ dealId: "deal-new-3", planKey: "after-quote", autoStartOnQuote: true })
      expect((await companySequences()).find((s) => s.templateKey === "after-quote")!.autoStartOnQuote).toBe(true)
      await bypass(() => prisma.salesSequence.update({ where: { id: made[0].id }, data: { isActive: false } }))
      expect((await view("deal-new-3")).plans.map((p: { key: string }) => p.key)).not.toContain("after-quote")
      expect(await start({ dealId: "deal-new-3", planKey: "after-quote" })).toMatchObject({ status: 409, body: { code: "PLAN_SWITCHED_OFF" } })
      await bypass(() => prisma.salesSequence.update({ where: { id: made[0].id }, data: { isActive: true } }))

      // Another organization's deal is not there.
      as(OTHER_ADMIN, "admin", OTHER)
      expect((await start({ dealId: "deal-new-3", planKey: "win-back" })).status).toBe(404)
      expect(await bypass(() => prisma.salesSequence.count({ where: { organizationId: OTHER } }))).toBe(0)
    })

    it("a press leaves how the step ended; whoever made it takes it back, with its row on the timeline", async () => {
      as(SELLER, "sales", NEW)
      const before = (await view("deal-new-1")).sequences[0]
      const id = before.enrollmentId as string
      expect(before).toMatchObject({ canUndo: false, currentStep: 0 })
      expect((await back(id)).status).toBe(409)

      expect((await press(id, "no_answer")).status).toBe(200)
      const after = (await view("deal-new-1")).sequences[0]
      expect(after).toMatchObject({ currentStep: 1, canUndo: true })
      expect(after.steps[0]).toMatchObject({ state: "done", result: "no_answer" })
      expect(await timeline("ct-new-1")).toHaveLength(1)

      as(BOSS, "admin", NEW)
      expect((await view("deal-new-1")).sequences[0].canUndo).toBe(false)
      expect((await back(id)).status).toBe(409)
      as(OTHER_ADMIN, "admin", OTHER)
      expect((await back(id)).status).toBe(404)

      as(SELLER, "sales", NEW)
      const two = await Promise.all([back(id), back(id)])
      expect(two.map((r) => r.status).sort()).toEqual([200, 409])
      const returned = (await view("deal-new-1")).sequences[0]
      expect(returned).toMatchObject({ currentStep: 0, status: "active", nextStepAt: before.nextStepAt, canUndo: false })
      expect(await timeline("ct-new-1")).toHaveLength(0)
    })

    it("«Договорились» and «Клиент ответил» end the plan, and both can be taken back", async () => {
      as(SELLER, "sales", NEW)
      const seq = (await view("deal-new-1")).sequences[0]
      const id = seq.enrollmentId as string
      expect((await press(id, "agreed")).status).toBe(200)
      let ended = (await view("deal-new-1")).sequences[0]
      expect(ended).toMatchObject({ status: "stopped", exitReason: "agreed", canUndo: true })
      expect(ended.endedAt).not.toBeNull()
      expect(ended.steps.map((s: { state: string }) => s.state)).toEqual(["done", ...Array(seq.steps.length - 1).fill("off")])
      expect((await back(id)).status).toBe(200)

      const patch = (body: Record<string, unknown>) => call(enrollment.PATCH(req("/x", "PATCH", body), { params: Promise.resolve({ id: seq.sequenceId, enrollmentId: id }) }))
      expect((await patch({ status: "stopped", reason: "replied" })).status).toBe(200)
      let row = await bypass(() => prisma.sequenceEnrollment.findUnique({ where: { id } }))
      expect(row).toMatchObject({ status: "stopped", exitReason: "replied" })
      expect(row.repliedAt).not.toBeNull()
      expect((await back(id)).status).toBe(200)
      row = await bypass(() => prisma.sequenceEnrollment.findUnique({ where: { id } }))
      expect(row).toMatchObject({ status: "active", repliedAt: null, exitReason: null, currentStep: 0 })

      // The CRM itself stopped it after the press — the deal was closed: taking the press back must not restart it.
      await press(id, "done")
      await bypass(() => prisma.sequenceEnrollment.update({ where: { id }, data: { status: "stopped", exitReason: "deal_closed", nextStepAt: null } }))
      expect((await view("deal-new-1")).sequences[0].canUndo).toBe(false)
      expect((await back(id)).status).toBe(409)
      await bypass(() => prisma.sequenceEnrollment.update({ where: { id }, data: { status: "active", exitReason: null, nextStepAt: new Date() } }))
      expect((await back(id)).status).toBe(200)

      // Too late: eleven minutes after the press it stays.
      await press(id, "done")
      await bypass(async () => {
        const now = await prisma.sequenceEnrollment.findUnique({ where: { id } })
        const log = (now!.stepLog as Array<Record<string, unknown>>).map((e) => ({ ...e, at: new Date(Date.now() - 11 * 60_000).toISOString() }))
        await prisma.sequenceEnrollment.update({ where: { id }, data: { stepLog: log as never } })
      })
      ended = (await view("deal-new-1")).sequences[0]
      expect(ended.canUndo).toBe(false)
      expect((await back(id)).status).toBe(409)
    })
  })

  it("the 9 o'clock line: once a day to each person with touches due, only in the morning of the organization", async () => {
    await bypass(async () => {
      await prisma.notification.deleteMany({ where: { organizationId: ORG } })
      // Only this test's touches: the earlier ones were started at the real «now», this one runs at a fixed day.
      await prisma.sequenceEnrollment.updateMany({ where: { organizationId: ORG }, data: { status: "completed", nextStepAt: null } })
      // Two of Leyla's touches due: one late since yesterday, one today.
      const seq = await prisma.salesSequence.create({
        data: { organizationId: ORG, name: "Səhər", steps: { create: [{ organizationId: ORG, stepOrder: 1, type: "call", delayDays: 0 }] } },
      })
      await prisma.sequenceEnrollment.create({ data: { organizationId: ORG, sequenceId: seq.id, entityType: "contact", entityId: "ct-elvin", ownerId: SALES, status: "active", nextStepAt: new Date("2026-12-07T08:00:00.000Z") } })
      await prisma.sequenceEnrollment.create({ data: { organizationId: ORG, sequenceId: seq.id, entityType: "contact", entityId: "ct-nigar", ownerId: SALES, status: "active", nextStepAt: new Date("2026-12-08T10:00:00.000Z") } })
    })
    // 08:30 in Baku: too early. 09:30: said. 10:30: not again.
    const early = await bypass(() => digest.sendSequenceTouchDigests(new Date("2026-12-08T04:30:00.000Z")))
    expect(early.told).toBe(0)
    await bypass(() => digest.sendSequenceTouchDigests(new Date("2026-12-08T05:30:00.000Z")))
    await bypass(() => digest.sendSequenceTouchDigests(new Date("2026-12-08T06:30:00.000Z")))
    const rows = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityType: "sequence_touches" } }))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: SALES, entityId: "2026-12-08", type: "warning" })
    expect(rows[0].title).toBe("Bu gün 2 toxunuş")
    expect(rows[0].message).toMatch(/^1-i gecikib\. Birincisi: /)
  })
})

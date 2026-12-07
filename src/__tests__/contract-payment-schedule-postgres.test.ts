/**
 * «Протокол и оплаты» on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the standard tenant policy and the CHECKs of the migration — the real routes and the
 * real finance job; only the browser session, the bell and the clock are stood in (owner 2026-12-02,
 * mock «Договор после подписи», «Давай»).
 *
 *  - A draft protocol is saved in sections with a 50/30/20 schedule and a monthly day; a schedule that
 *    does not add up to 100 % is refused and changes nothing.
 *  - Nothing is invoiced before the protocol is signed. Then a share is a DRAFT invoice for exactly its
 *    part of the one-time services; two presses at once make one invoice (the contract's row lock).
 *  - The event share's press records that the event happened; the act share waits for a signed
 *    acceptance act; a cancelled invoice frees its share.
 *  - «Выставить счёт» no longer bills the one-time part in full: it takes only the monthly lines.
 *  - The finance job makes the monthly invoice once a month on the protocol's day, as a draft, and
 *    tells the contract's author in the bell; two passes at once make one.
 *  - Another organization's protocol is not there.
 *  - An organization without Finance gets neither a share's invoice nor a monthly one (audit 2026-12-03,
 *    «договоры без других модулей»): an invoice is that module's.
 *
 * Parties and sums are invented. Set CONTRACT_SCHEDULE_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_SCHEDULE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract payment
 * schedule database gate»), where `CONTRACT_SCHEDULE_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_SCHEDULE_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_SCHEDULE_DB_GATE === "required") {
  throw new Error("CONTRACT_SCHEDULE_TEST_DATABASE_URL is required by the contract payment schedule database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_SCHEDULE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_schedule_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-schedule-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const outbox = vi.hoisted(() => ({
  bell: [] as Array<{ userId: string; entityId?: string; kind?: string; title?: string; message?: string }>,
}))
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(async (n: { userId: string }) => { outbox.bell.push(n); return { id: `n-${outbox.bell.length}` } }),
}))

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
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))
// The ERP push is best-effort and leaves the process; nothing here is configured for it.
vi.mock("@/lib/integrations/erp/provider", () => ({ pushInvoiceToErp: vi.fn(async () => ({ skipped: true })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270111090000_contract_payment_schedule"
const RLS_TABLES = ["contracts", "invoices", "contract_documents", "contract_document_lines", "contract_payment_stages", "audit_logs"]

const ORG = "org-schedule"
const OTHER = "org-schedule-other"
const ADMIN = "user-schedule-admin"
const AUTHOR = "user-schedule-author"
const CONTRACT = "ctr-schedule-main"
const RACE = "ctr-schedule-race"
const DRAFT_CONTRACT = "ctr-schedule-draft"
const FOREIGN = "ctr-schedule-foreign"
const FOREIGN_PROTOCOL = "pp-schedule-foreign"
const FOREIGN_STAGE = "st-schedule-foreign"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
/** A statement that must be refused by the database. */
const refused = (url: string, statement: string) => {
  expect(() => sql(url, statement)).toThrow(/check constraint|violates/i)
}
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-schedule-schema-")), "schema.prisma")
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
/**
 * The migration's CHECKs on top of `db push`: the ALTERs as they are, and the new table's own CHECKs
 * (written inside its CREATE TABLE) as ALTERs of the table `db push` made.
 */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const alters = text.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter((s) => /^ALTER TABLE[\s\S]*ADD CONSTRAINT[\s\S]*\bCHECK\b/.test(s))
  const inline = [...text.matchAll(/CONSTRAINT "(contract_payment_stages_\w+_check)" (CHECK \(.*\)),?\s*$/gm)].map(
    ([, name, check]) => `ALTER TABLE "contract_payment_stages" ADD CONSTRAINT "${name}" ${check}`,
  )
  return [...alters, ...inline]
}

;(scratch ? describe : describe.skip)("«Протокол и оплаты» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/contracts/[id]/documents/route")
  let document!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
  let stageInvoice!: typeof import("@/app/api/v1/contracts/[id]/documents/[docId]/stages/[stageId]/invoice/route")
  let createInvoice!: typeof import("@/app/api/v1/contracts/[id]/create-invoice/route")
  let invoiceRoute!: typeof import("@/app/api/v1/invoices/[id]/route")
  let billing!: typeof import("@/lib/clm/contract-billing")
  let runDeadlineJob!: typeof import("@/lib/cron/finance-deadline-job").runFinanceDeadlineJob
  let createdDb = false
  let createdRole = false
  let protocolId = ""
  let stageIds: string[] = []

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // The exported prisma is untyped (CLAUDE.md, «Память тайпчека»), so are the rows it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const put = (payload: Record<string, unknown>) =>
    call(document.PUT(req(`/api/v1/contracts/${CONTRACT}/documents/${protocolId}`, "PUT", payload), { params: Promise.resolve({ id: CONTRACT, docId: protocolId }) }))
  const read = () =>
    call(document.GET(req(`/api/v1/contracts/${CONTRACT}/documents/${protocolId}`, "GET"), { params: Promise.resolve({ id: CONTRACT, docId: protocolId }) }))
  const press = (stageId: string, contractId = CONTRACT, docId = protocolId) =>
    call(stageInvoice.POST(req(`/api/v1/contracts/${contractId}/documents/${docId}/stages/${stageId}/invoice`, "POST"), { params: Promise.resolve({ id: contractId, docId, stageId }) }))
  const invoicesOf = (contractId: string) =>
    bypass(() => prisma.invoice.findMany({
      where: { contractId },
      orderBy: { createdAt: "asc" },
      select: { id: true, title: true, status: true, subtotal: true, taxAmount: true, totalAmount: true, paymentTerms: true, paymentTermsDays: true, issueDate: true, dueDate: true, items: { select: { name: true, description: true } } },
    }))
  const clock = (iso: string) => vi.setSystemTime(new Date(iso))
  const runJob = async () => {
    const run = await runDeadlineJob()
    expect(run).toMatchObject({ status: "completed" })
    return (run as unknown as { value: { monthlyContractInvoices: number; failedOrganizations: number } }).value
  }

  // the organization's modules: invoices belong to Finance
  const WITH_FINANCE = { crm: true, contracts: true, finance: true }
  const WITHOUT_FINANCE = { crm: true, contracts: true, finance: false }

  const LINES = [
    { name: "Sistemin quraşdırılması", unit: "xidmət", quantity: 1, unitPrice: 4800, section: "one_time" },
    { name: "İnteqrasiya", unit: "xidmət", quantity: 1, unitPrice: 2200, section: "one_time" },
    { name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: "monthly" },
  ]
  const STAGES = [
    { percent: 50, trigger: "signed", eventText: null },
    { percent: 30, trigger: "event", eventText: "İnteqrasiya başa çatdıqda" },
    { percent: 20, trigger: "act", eventText: null },
  ]

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-schedule-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    const checks = migrationChecks()
    expect(checks).toHaveLength(7) // section, billing day, payment days, billed month; percent, trigger, event
    sql(scratch!.adminDb, checks.join(";\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    // Nothing may leave the process: no organisation here set up Telegram or e-mail.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-12-02T09:00:00Z")

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/contracts/[id]/documents/route")
    document = await import("@/app/api/v1/contracts/[id]/documents/[docId]/route")
    stageInvoice = await import("@/app/api/v1/contracts/[id]/documents/[docId]/stages/[stageId]/invoice/route")
    createInvoice = await import("@/app/api/v1/contracts/[id]/create-invoice/route")
    invoiceRoute = await import("@/app/api/v1/invoices/[id]/route")
    billing = await import("@/lib/clm/contract-billing")
    runDeadlineJob = (await import("@/lib/cron/finance-deadline-job")).runFinanceDeadlineJob

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: WITH_FINANCE } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@schedule.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: AUTHOR, organizationId: ORG, email: "author@schedule.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.company.create({ data: { id: "co-schedule", organizationId: ORG, name: "Xəzər Logistika MMC" } })
      for (const [id, org, status, number] of [
        [CONTRACT, ORG, "active", "XS/2026-0042"],
        [RACE, ORG, "active", "XS/2026-0043"],
        [DRAFT_CONTRACT, ORG, "draft", "XS/2026-0044"],
        [FOREIGN, OTHER, "active", "X-1"],
      ] as const) {
        await prisma.contract.create({
          data: { id, organizationId: org, contractNumber: number, title: "Xidmət müqaviləsi", status, currency: "AZN", companyId: org === ORG ? "co-schedule" : undefined, createdBy: org === ORG ? AUTHOR : undefined, startDate: new Date("2026-10-03"), endDate: new Date("2029-10-03") },
        })
      }
      // Two contracts with a signed protocol billed monthly on the 1st: one for the race, one not in force.
      for (const id of [RACE, DRAFT_CONTRACT]) {
        await prisma.contractDocument.create({
          data: {
            id: `pp-${id}`, organizationId: ORG, contractId: id, kind: "price_protocol", number: 1, status: "signed", signedAt: new Date("2026-11-01"),
            documentDate: new Date("2026-11-01"), validFrom: new Date("2026-11-01"), currency: "AZN", vatRate: 0.18, billingDay: 1, paymentDays: 10,
            subtotal: 500, vatAmount: 90, totalAmount: 590,
            lines: { create: [{ organizationId: ORG, position: 0, name: "Hostinq", unit: "ay", quantity: 1, unitPrice: 500, amount: 500, section: "monthly" }] },
          },
        })
      }
      await prisma.contractDocument.create({
        data: {
          id: FOREIGN_PROTOCOL, organizationId: OTHER, contractId: FOREIGN, kind: "price_protocol", number: 1, status: "signed", signedAt: new Date("2026-11-01"),
          documentDate: new Date("2026-11-01"), currency: "AZN", vatRate: 0, subtotal: 100, vatAmount: 0, totalAmount: 100,
          lines: { create: [{ organizationId: OTHER, position: 0, name: "Özgə", quantity: 1, unitPrice: 100, amount: 100, section: "one_time" }] },
          paymentStages: { create: [{ id: FOREIGN_STAGE, organizationId: OTHER, contractId: FOREIGN, position: 0, percent: 100, trigger: "signed" }] },
        },
      })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration's CHECKs refuse a schedule the screens would never send", () => {
    const db = scratch!.adminDb
    const stage = (values: string) =>
      `INSERT INTO "contract_payment_stages" ("id","organizationId","contractId","documentId","position","percent","trigger","eventText","updatedAt") VALUES (${values}, now())`
    refused(db, stage(`'x1','${OTHER}','${FOREIGN}','${FOREIGN_PROTOCOL}',1,0,'signed',NULL`))
    refused(db, stage(`'x2','${OTHER}','${FOREIGN}','${FOREIGN_PROTOCOL}',1,100.5,'signed',NULL`))
    refused(db, stage(`'x3','${OTHER}','${FOREIGN}','${FOREIGN_PROTOCOL}',1,50,'later',NULL`))
    refused(db, stage(`'x4','${OTHER}','${FOREIGN}','${FOREIGN_PROTOCOL}',1,50,'event','  '`))
    refused(db, `UPDATE "contract_documents" SET "billingDay" = 29 WHERE id = '${FOREIGN_PROTOCOL}'`)
    refused(db, `UPDATE "contract_documents" SET "paymentDays" = 91 WHERE id = '${FOREIGN_PROTOCOL}'`)
    refused(db, `UPDATE "contract_documents" SET "billedMonth" = '2026-13' WHERE id = '${FOREIGN_PROTOCOL}'`)
    refused(db, `UPDATE "contract_document_lines" SET "section" = 'weekly' WHERE "organizationId" = '${OTHER}'`)
  })

  it("a draft protocol is saved in sections with its schedule; a schedule that does not add up changes nothing", async () => {
    as(AUTHOR, "manager")
    const made = await call(documents.POST(req(`/api/v1/contracts/${CONTRACT}/documents`, "POST", { kind: "price_protocol", source: "empty" }), { params: Promise.resolve({ id: CONTRACT }) }))
    expect(made.status).toBe(201)
    protocolId = made.body.data.id

    const saved = await put({ validFrom: "2026-12-01", vatRate: 0.18, lines: LINES, stages: STAGES, billingDay: 5, paymentDays: 10 })
    expect(saved.status).toBe(200)
    const stored = await bypass(() => prisma.contractPaymentStage.findMany({ where: { documentId: protocolId }, orderBy: { position: "asc" } }))
    expect(stored.map((s: { position: number; percent: unknown; trigger: string; eventText: string | null }) => [s.position, Number(s.percent), s.trigger, s.eventText])).toEqual([
      [0, 50, "signed", null], [1, 30, "event", "İnteqrasiya başa çatdıqda"], [2, 20, "act", null],
    ])
    stageIds = stored.map((s: { id: string }) => s.id)

    expect(await put({ stages: [{ percent: 50, trigger: "signed" }, { percent: 30, trigger: "act" }] })).toMatchObject({ status: 400, body: { code: "STAGES_SUM" } })
    expect(await put({ lines: LINES.filter((l) => l.section === "monthly") })).toMatchObject({ status: 400, body: { code: "NO_ONE_TIME_LINES" } })
    expect(await bypass(() => prisma.contractPaymentStage.count({ where: { documentId: protocolId } }))).toBe(3)
    expect(await bypass(() => prisma.contractDocumentLine.count({ where: { documentId: protocolId } }))).toBe(3)

    const view = (await read()).body.data.schedule
    expect(view).toMatchObject({ billingDay: 5, paymentDays: 10, billedMonth: null, canInvoice: true })
    expect(view.sections.one_time.totalAmount).toBe(8260)
    expect(view.sections.monthly.totalAmount).toBe(1144.6)
    expect(view.stages.map((s: { state: string; amount: { totalAmount: number } }) => [s.state, s.amount.totalAmount])).toEqual([
      ["needs_signature", 4130], ["needs_signature", 2478], ["needs_signature", 1652],
    ])
  })

  it("nothing is invoiced before signing; then the advance is a draft for its share, and two presses at once make one invoice", async () => {
    as(AUTHOR, "manager")
    expect(await press(stageIds[0])).toMatchObject({ status: 409, body: { code: "PROTOCOL_NOT_SIGNED" } })
    expect(await invoicesOf(CONTRACT)).toHaveLength(0)

    await bypass(() => prisma.contractDocument.update({ where: { id: protocolId }, data: { status: "signed", signedAt: new Date() } }))
    const both = await Promise.all([press(stageIds[0]), press(stageIds[0])])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(both.find((r) => r.status === 409)?.body.code).toBe("STAGE_INVOICED")

    const [advance] = await invoicesOf(CONTRACT)
    expect(await invoicesOf(CONTRACT)).toHaveLength(1)
    expect(advance).toMatchObject({ title: "Xidmət müqaviləsi — 50 %", status: "draft", paymentTerms: "custom", paymentTermsDays: 10 })
    expect([Number(advance.subtotal), Number(advance.taxAmount), Number(advance.totalAmount)]).toEqual([3500, 630, 4130])
    expect(advance.items).toEqual([{ name: "XS/2026-0042: 50 %", description: "Sistemin quraşdırılması; İnteqrasiya" }])
    expect((advance.dueDate.getTime() - advance.issueDate.getTime()) / 86_400_000).toBe(10)

    const stages = (await read()).body.data.schedule.stages
    expect(stages[0]).toMatchObject({ state: "invoiced", invoice: { id: advance.id, status: "draft" } })
  })

  it("the event share's press says the event happened; the act share waits for a signed act; a cancelled invoice frees its share", async () => {
    as(AUTHOR, "manager")
    expect(await press(stageIds[2])).toMatchObject({ status: 409, body: { code: "NEEDS_ACT" } })

    expect((await press(stageIds[1])).status).toBe(201)
    const event = await bypass(() => prisma.contractPaymentStage.findUniqueOrThrow({ where: { id: stageIds[1] } }))
    expect(event.eventBy).toBe(AUTHOR)
    expect(event.eventAt).not.toBeNull()

    await bypass(() => prisma.contractDocument.create({
      data: { organizationId: ORG, contractId: CONTRACT, kind: "acceptance_act", number: 1, status: "signed", signedAt: new Date(), documentDate: new Date(), currency: "AZN", vatRate: 0.18, subtotal: 0, vatAmount: 0, totalAmount: 0 },
    }))
    expect((await press(stageIds[2])).status).toBe(201)
    const three = await invoicesOf(CONTRACT)
    expect(three.map((i: { totalAmount: unknown }) => Number(i.totalAmount))).toEqual([4130, 2478, 1652])
    expect(three.reduce((sum: number, i: { totalAmount: unknown }) => sum + Number(i.totalAmount), 0)).toBe(8260) // the one-time part, to the cent

    await bypass(() => prisma.invoice.update({ where: { id: three[0].id }, data: { status: "cancelled" } }))
    expect((await read()).body.data.schedule.stages[0].state).toBe("ready")
    expect((await press(stageIds[0])).status).toBe(201)
    expect(await invoicesOf(CONTRACT)).toHaveLength(4)
  })

  const pressInvoice = (contractId = CONTRACT) =>
    call(createInvoice.POST(req(`/api/v1/contracts/${contractId}/create-invoice`, "POST"), { params: Promise.resolve({ id: contractId }) }))
  const billedMonth = async (id = protocolId) => (await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id }, select: { billedMonth: true } }))).billedMonth
  const monthlyOf = async (contractId: string) => (await invoicesOf(contractId)).filter((i: { title: string }) => /— \d{2}\.\d{4}$/.test(i.title))

  it("«Выставить счёт» no longer bills the one-time part: it takes only the monthly lines — and the month, as the job does", async () => {
    as(AUTHOR, "manager")
    const res = await pressInvoice()
    expect(res.status).toBe(201)
    const general = (await invoicesOf(CONTRACT)).at(-1)
    expect(general.items.map((i: { name: string }) => i.name)).toEqual(["Texniki dəstək"])
    expect(Number(general.totalAmount)).toBe(1144.6)
    expect(await billedMonth()).toBe("2026-12")

    // December is invoiced: a second press makes nothing, and neither does the job on the protocol's day
    const before = (await invoicesOf(CONTRACT)).length
    expect(await pressInvoice()).toMatchObject({ status: 409, body: { code: "MONTH_ALREADY_INVOICED" } })
    clock("2026-12-05T03:00:00Z")
    await bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date()))
    expect(await monthlyOf(CONTRACT)).toHaveLength(0)
    expect((await invoicesOf(CONTRACT)).length).toBe(before)
    clock("2026-12-02T09:00:00Z")

    // two presses at once in a month nobody invoiced: one invoice
    await bypass(() => prisma.invoice.delete({ where: { id: general.id } }))
    await bypass(() => prisma.contractDocument.update({ where: { id: protocolId }, data: { billedMonth: null } }))
    const both = await Promise.all([pressInvoice(), pressInvoice()])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(both.find((r) => r.status === 409)?.body.code).toBe("MONTH_ALREADY_INVOICED")
    expect((await invoicesOf(CONTRACT)).length).toBe(before)

    // What follows is the job's own December: the month is given back by hand, the draft removed.
    await bypass(() => prisma.invoice.delete({ where: { id: both.find((r) => r.status === 201)!.body.data.id } }))
    await bypass(() => prisma.contractDocument.update({ where: { id: protocolId }, data: { billedMonth: null } }))
  })

  it("the finance job makes the monthly invoice once a month on the protocol's day — a draft — and tells the author", async () => {
    outbox.bell.length = 0
    const monthly = async () => (await invoicesOf(CONTRACT)).filter((i: { title: string }) => /— \d{2}\.\d{4}$/.test(i.title))

    clock("2026-12-04T09:00:00Z")
    await runJob()
    expect(await monthly()).toHaveLength(0)

    clock("2026-12-05T03:00:00Z")
    await runJob()
    const [december] = await monthly()
    expect(await monthly()).toHaveLength(1)
    expect(december).toMatchObject({ title: "Xidmət müqaviləsi — 12.2026", status: "draft" })
    expect(Number(december.totalAmount)).toBe(1144.6)
    expect(december.items.map((i: { name: string }) => i.name)).toEqual(["Texniki dəstək"])
    const protocol = await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id: protocolId }, select: { billedMonth: true } }))
    expect(protocol.billedMonth).toBe("2026-12")
    const told = outbox.bell.filter((n) => n.kind === "contract.monthly_invoice" && n.entityId === december.id)
    expect(told.map((n) => n.userId)).toEqual([AUTHOR])

    clock("2026-12-20T03:00:00Z")
    await runJob()
    expect(await monthly()).toHaveLength(1)

    clock("2027-01-05T03:00:00Z")
    await runJob()
    expect((await monthly()).map((i: { title: string }) => i.title)).toEqual(["Xidmət müqaviləsi — 12.2026", "Xidmət müqaviləsi — 01.2027"])

    // A contract that is not in force is not billed, whatever its protocol says.
    expect(await invoicesOf(DRAFT_CONTRACT)).toHaveLength(0)
  })

  it("two passes at once make one monthly invoice", async () => {
    clock("2027-02-01T03:00:00Z")
    await bypass(() => prisma.contractDocument.update({ where: { id: `pp-${RACE}` }, data: { billedMonth: "2027-01" } }))
    const before = (await invoicesOf(RACE)).length
    const made = await Promise.all([
      bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date())),
      bypass(() => billing.issueMonthlyContractInvoices(ORG, new Date())),
    ])
    const after = await invoicesOf(RACE)
    expect(after.length - before).toBe(1)
    expect(after.at(-1)).toMatchObject({ title: "Xidmət müqaviləsi — 02.2027", status: "draft" })
    expect(made.reduce((a: number, b: number) => a + b, 0)).toBe(1)
  })

  it("an organization without Finance gets neither a share's invoice nor a monthly one", async () => {
    const monthly = async () => (await invoicesOf(CONTRACT)).filter((i: { title: string }) => /— \d{2}\.\d{4}$/.test(i.title))
    const before = (await invoicesOf(CONTRACT)).length
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: WITHOUT_FINANCE } }))
    try {
      as(AUTHOR, "manager")
      const refused = await press(stageIds[0])
      expect(refused.status).toBe(403)
      expect(refused.body.code).toBe("FINANCE_MODULE_OFF")

      // nor are the contract's invoices shown, or an act made from one: the right to invoices is every role's,
      // the module is not
      const chain = await call(documents.GET(req(`/api/v1/contracts/${CONTRACT}/documents`, "GET"), { params: Promise.resolve({ id: CONTRACT }) }))
      expect(chain.status).toBe(200)
      expect(chain.body.data).toMatchObject({ invoices: null, money: null })
      const someInvoice = (await invoicesOf(CONTRACT))[0]
      const acts = () => bypass(() => prisma.contractDocument.count({ where: { contractId: CONTRACT, kind: "acceptance_act" } }))
      const actsBefore = await acts()
      const act = await call(documents.POST(req(`/api/v1/contracts/${CONTRACT}/documents`, "POST", { kind: "acceptance_act", invoiceId: someInvoice.id }), { params: Promise.resolve({ id: CONTRACT }) }))
      expect(act).toMatchObject({ status: 403, body: { code: "INVOICES_READ_DENIED" } })
      expect(await acts()).toBe(actsBefore)

      // February's day has come, and the protocol's month is still January: nothing is made
      clock("2027-02-05T03:00:00Z")
      expect((await runJob()).monthlyContractInvoices).toBe(0)
      expect((await invoicesOf(CONTRACT)).length).toBe(before)
    } finally {
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: WITH_FINANCE } }))
    }
    // the module back on, the next pass makes February's
    const made = await runJob()
    expect(made.monthlyContractInvoices).toBeGreaterThanOrEqual(1)
    expect((await monthly()).map((i: { title: string }) => i.title)).toContain("Xidmət müqaviləsi — 02.2027")
  })

  it("another organization's share is not there", async () => {
    as(AUTHOR, "manager")
    expect((await press(FOREIGN_STAGE, FOREIGN, FOREIGN_PROTOCOL)).status).toBe(404)
    expect((await press(FOREIGN_STAGE, CONTRACT, protocolId)).status).toBe(404)
    expect(await bypass(() => prisma.invoice.count({ where: { organizationId: OTHER } }))).toBe(0)
  })

  /** A contract in force with one signed protocol, as the fixtures above make them. */
  const contractWithProtocol = (
    id: string,
    contract: Record<string, unknown>,
    protocol: Record<string, unknown>,
    lines: Array<{ name: string; unitPrice: number; section: "one_time" | "monthly" }>,
  ) =>
    bypass(async () => {
      await prisma.contract.create({
        data: { id, organizationId: ORG, contractNumber: id, title: "Abunə müqaviləsi", status: "active", currency: "AZN", companyId: "co-schedule", createdBy: AUTHOR, startDate: new Date("2026-06-01"), ...contract },
      })
      await prisma.contractDocument.create({
        data: {
          id: `pp-${id}`, organizationId: ORG, contractId: id, kind: "price_protocol", number: 1, status: "signed", signedAt: new Date("2026-06-01"),
          documentDate: new Date("2026-06-01"), validFrom: new Date("2026-06-01"), currency: "AZN", vatRate: 0, paymentDays: 10,
          subtotal: 0, vatAmount: 0, totalAmount: 0, ...protocol,
          lines: { create: lines.map((line, position) => ({ organizationId: ORG, position, name: line.name, unit: "ay", quantity: 1, unitPrice: line.unitPrice, amount: line.unitPrice, section: line.section })) },
        },
      })
    })

  it("a protocol billed monthly with no schedule: the press takes the month with its lines, the job does not add them again, and a later press leaves them out", async () => {
    const MIXED = "ctr-schedule-mixed"
    await contractWithProtocol(MIXED, {}, { billingDay: 10 }, [
      { name: "Quraşdırma", unitPrice: 1000, section: "one_time" },
      { name: "Abunə", unitPrice: 200, section: "monthly" },
    ])
    const names = (invoice: { items: Array<{ name: string }> }) => invoice.items.map((i) => i.name)
    as(AUTHOR, "manager")

    clock("2027-02-06T09:00:00Z")
    expect((await pressInvoice(MIXED)).status).toBe(201)
    expect(names((await invoicesOf(MIXED)).at(-1))).toEqual(["Quraşdırma", "Abunə"])
    expect(await billedMonth(`pp-${MIXED}`)).toBe("2027-02")

    // the protocol's day: February is already invoiced
    clock("2027-02-10T03:00:00Z")
    await runJob()
    expect(await monthlyOf(MIXED)).toHaveLength(0)
    expect(await invoicesOf(MIXED)).toHaveLength(1)

    // a second press this month: what is not the job's, without the month's lines
    expect((await pressInvoice(MIXED)).status).toBe(201)
    expect(names((await invoicesOf(MIXED)).at(-1))).toEqual(["Quraşdırma"])

    // March is the job's — once
    clock("2027-03-10T03:00:00Z")
    await runJob()
    const march = await monthlyOf(MIXED)
    expect(march.map((i: { title: string }) => i.title)).toEqual(["Abunə müqaviləsi — 03.2027"])
    expect(names(march[0])).toEqual(["Abunə"])
  })

  it("nothing is invoiced for a month before the contract starts", async () => {
    const FUTURE = "ctr-schedule-future"
    // signed in March to start on 1 May; its protocol's prices hold from the day it was made
    await contractWithProtocol(FUTURE, { startDate: new Date("2027-05-01") }, { billingDay: 1, validFrom: new Date("2027-03-15"), signedAt: new Date("2027-03-15"), documentDate: new Date("2027-03-15") }, [
      { name: "Abunə", unitPrice: 300, section: "monthly" },
    ])
    clock("2027-04-01T03:00:00Z")
    await runJob()
    clock("2027-04-30T21:00:00Z")
    await runJob()
    expect(await invoicesOf(FUTURE)).toHaveLength(0)
    expect(await billedMonth(`pp-${FUTURE}`)).toBeNull()

    clock("2027-05-01T03:00:00Z")
    await runJob()
    expect((await monthlyOf(FUTURE)).map((i: { title: string }) => i.title)).toEqual(["Abunə müqaviləsi — 05.2027"])
  })

  it("a contract that renews by itself keeps its monthly invoice: the protocol that ran to its last day runs on with it", async () => {
    const AUTO = "ctr-schedule-auto"
    await contractWithProtocol(
      AUTO,
      { endDate: new Date("2027-05-31"), valueAmount: 6000, autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 },
      { billingDay: 1, validTo: new Date("2027-05-31"), billedMonth: "2027-05" },
      [{ name: "Abunə", unitPrice: 500, section: "monthly" }],
    )
    await bypass(async () => {
      // a draft whose last day a person set, and a cancelled protocol of the first term: neither follows the contract
      await prisma.contractDocument.create({
        data: { id: "pp-auto-own-day", organizationId: ORG, contractId: AUTO, kind: "price_protocol", number: 2, status: "draft", documentDate: new Date("2027-05-01"), validFrom: new Date("2027-05-01"), validTo: new Date("2027-08-31"), currency: "AZN", vatRate: 0, subtotal: 0, vatAmount: 0, totalAmount: 0 },
      })
      await prisma.contractDocument.create({
        data: { id: "pp-auto-cancelled", organizationId: ORG, contractId: AUTO, kind: "price_protocol", number: 3, status: "cancelled", documentDate: new Date("2026-06-01"), validFrom: new Date("2026-06-01"), validTo: new Date("2027-05-31"), currency: "AZN", vatRate: 0, subtotal: 0, vatAmount: 0, totalAmount: 0 },
      })
    })
    const lastDay = async (id: string) => (await bypass(() => prisma.contractDocument.findUniqueOrThrow({ where: { id }, select: { validTo: true } }))).validTo?.toISOString().slice(0, 10) ?? null

    // its last day: nothing moves
    clock("2027-05-31T21:00:00Z")
    await runJob()
    expect(await lastDay(`pp-${AUTO}`)).toBe("2027-05-31")

    // the day after: the next term — and June's invoice in the same run
    clock("2027-06-01T00:05:00Z")
    await runJob()
    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: AUTO }, select: { status: true, endDate: true, autoRenewCount: true } }))
    expect(contract).toMatchObject({ status: "active", autoRenewCount: 1 })
    expect(contract.endDate.toISOString().slice(0, 10)).toBe("2028-05-31")
    expect(await lastDay(`pp-${AUTO}`)).toBe("2028-05-31")
    expect(await lastDay("pp-auto-own-day")).toBe("2027-08-31")
    expect(await lastDay("pp-auto-cancelled")).toBe("2027-05-31")
    expect((await monthlyOf(AUTO)).map((i: { title: string }) => i.title)).toEqual(["Abunə müqaviləsi — 06.2027"])

    // and the month after, as before the renewal
    clock("2027-07-01T03:00:00Z")
    await runJob()
    expect((await monthlyOf(AUTO)).map((i: { title: string }) => i.title)).toEqual(["Abunə müqaviləsi — 06.2027", "Abunə müqaviləsi — 07.2027"])
  })

  it("two presses at once make one act for an invoice", async () => {
    as(AUTHOR, "manager")
    const invoice = (await invoicesOf(RACE)).at(-1)
    const makeAct = () =>
      call(documents.POST(req(`/api/v1/contracts/${RACE}/documents`, "POST", { kind: "acceptance_act", invoiceId: invoice.id }), { params: Promise.resolve({ id: RACE }) }))
    const both = await Promise.all([makeAct(), makeAct()])
    expect(both.map((r) => r.status).sort()).toEqual([200, 201])
    // the second press is answered with the first one's act
    expect(both.find((r) => r.status === 200)?.body).toMatchObject({ existing: true, data: { id: both.find((r) => r.status === 201)?.body.data.id } })
    expect(await bypass(() => prisma.contractDocument.count({ where: { contractId: RACE, kind: "acceptance_act", invoiceId: invoice.id } }))).toBe(1)
  })

  it("one organization's failure does not stop the job for the others, and the job says how many failed", async () => {
    const BROKEN = "org-schedule-broken"
    await contractWithProtocol("ctr-schedule-after", {}, { billingDay: 1 }, [{ name: "Abunə", unitPrice: 100, section: "monthly" }])
    await bypass(async () => {
      await prisma.organization.create({ data: { id: BROKEN, name: "Tenant broken", slug: BROKEN, modules: WITH_FINANCE } })
      // a contract past its last day: the expiry pass will write to it — and that write fails
      await prisma.contract.create({ data: { id: "ctr-schedule-broken", organizationId: BROKEN, contractNumber: "B-1", title: "Sınıq", status: "active", currency: "AZN", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31") } })
    })
    sql(scratch!.adminDb, `CREATE FUNCTION fail_broken_org() RETURNS trigger AS $fn$ BEGIN IF NEW."organizationId" = '${BROKEN}' THEN RAISE EXCEPTION 'this organization''s row does not write'; END IF; RETURN NEW; END $fn$ LANGUAGE plpgsql;
CREATE TRIGGER fail_broken_org BEFORE UPDATE ON "contracts" FOR EACH ROW EXECUTE FUNCTION fail_broken_org()`)
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      clock("2027-08-01T03:00:00Z")
      const run = await runJob()
      expect(run).toMatchObject({ failedOrganizations: 1 })
      // whichever organization came first, the healthy one got its passes: August is invoiced
      expect((await monthlyOf("ctr-schedule-after")).map((i: { title: string }) => i.title)).toContain("Abunə müqaviləsi — 08.2027")
      expect((await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: "ctr-schedule-broken" }, select: { status: true } }))).status).toBe("active")
      expect(errors.mock.calls.some((args) => String(args[0]).includes(BROKEN))).toBe(true)
    } finally {
      errors.mockRestore()
      sql(scratch!.adminDb, `DROP TRIGGER fail_broken_org ON "contracts"; DROP FUNCTION fail_broken_org()`)
    }
  })

  // ─── Finishing the 2026-12-05 audit (owner 2026-12-07) ──────────────────────

  const monthsOf = async (contractId: string) =>
    (await bypass(() => prisma.invoice.findMany({ where: { contractId, billingMonth: { not: null } }, orderBy: { billingMonth: "asc" }, select: { id: true, title: true, status: true, billingMonth: true } }))) as Array<{ id: string; title: string; status: string; billingMonth: string }>

  it("the months the job missed are invoiced after — oldest first, each a draft for its own month — and only once", async () => {
    const LATE = "ctr-schedule-late"
    // in force from 1 July, its prices signed only on 20 September: July and August were never invoiced
    await contractWithProtocol(LATE, { startDate: new Date("2027-07-01") }, { billingDay: 5, validFrom: new Date("2027-07-01"), signedAt: new Date("2027-09-20"), documentDate: new Date("2027-09-20") }, [
      { name: "Abunə", unitPrice: 400, section: "monthly" },
    ])
    clock("2027-09-20T09:00:00Z")
    await runJob()
    const made = await monthsOf(LATE)
    expect(made.map((i) => [i.billingMonth, i.title, i.status])).toEqual([
      ["2027-07", "Abunə müqaviləsi — 07.2027", "draft"],
      ["2027-08", "Abunə müqaviləsi — 08.2027", "draft"],
      ["2027-09", "Abunə müqaviləsi — 09.2027", "draft"],
    ])
    expect(await billedMonth(`pp-${LATE}`)).toBe("2027-09")
    await runJob()
    expect(await monthsOf(LATE)).toHaveLength(3)
  })

  it("a deleted or cancelled monthly draft gives its month back to «Выставить счёт» — and the job does not make it again", async () => {
    const LATE = "ctr-schedule-late"
    const septemberDrafts = async () => (await monthsOf(LATE)).filter((i) => i.billingMonth === "2027-09" && i.status === "draft")
    as(AUTHOR, "manager")
    clock("2027-09-21T09:00:00Z")
    // the month is taken while its draft counts
    expect(await pressInvoice(LATE)).toMatchObject({ status: 409, body: { code: "MONTH_ALREADY_INVOICED" } })

    // the job's September deleted through the invoice's own route: the month is given back — to the press only
    const jobs = (await septemberDrafts())[0]
    as(ADMIN, "admin")
    const gone = await call(invoiceRoute.DELETE(req(`/api/v1/invoices/${jobs.id}`, "DELETE"), { params: Promise.resolve({ id: jobs.id }) }))
    expect(gone.status).toBe(200)
    const released = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: LATE }, select: { releasedBillingMonths: true } }))
    expect(released.releasedBillingMonths).toEqual(["2027-09"])
    await runJob()
    expect(await septemberDrafts()).toHaveLength(0)
    as(AUTHOR, "manager")
    const pressed = await pressInvoice(LATE)
    expect(pressed.status).toBe(201)
    expect((await septemberDrafts()).map((i) => i.id)).toEqual([pressed.body.data.id])
    expect(await pressInvoice(LATE)).toMatchObject({ status: 409, body: { code: "MONTH_ALREADY_INVOICED" } })

    // cancelled: the same — the press may make September again, the job leaves it to the person
    await bypass(() => prisma.invoice.update({ where: { id: pressed.body.data.id }, data: { status: "cancelled" } }))
    await runJob()
    expect(await septemberDrafts()).toHaveLength(0)
    const again = await pressInvoice(LATE)
    expect(again.status).toBe(201)
    expect((await septemberDrafts()).map((i) => i.id)).toEqual([again.body.data.id])
    expect(await pressInvoice(LATE)).toMatchObject({ status: 409, body: { code: "MONTH_ALREADY_INVOICED" } })
  })

  it("a contract renewed before its end is invoiced to its own last day, and its renewal from the renewal's start", async () => {
    const OLD = "ctr-schedule-renewed"
    const NEW = "ctr-schedule-renewal"
    await contractWithProtocol(OLD, { status: "renewed", startDate: new Date("2027-01-01"), endDate: new Date("2027-12-31") }, { billingDay: 1, validFrom: new Date("2027-01-01"), validTo: new Date("2027-12-31"), billedMonth: "2027-09" }, [
      { name: "Abunə", unitPrice: 500, section: "monthly" },
    ])
    await contractWithProtocol(NEW, { status: "active", startDate: new Date("2028-01-01"), endDate: new Date("2028-12-31"), renewalSourceContractId: OLD }, { billingDay: 1, validFrom: new Date("2028-01-01"), validTo: new Date("2028-12-31"), signedAt: new Date("2027-09-25") }, [
      { name: "Abunə", unitPrice: 550, section: "monthly" },
    ])
    clock("2027-10-01T03:00:00Z")
    await runJob()
    expect((await monthsOf(OLD)).map((i) => i.billingMonth)).toEqual(["2027-10"])
    expect(await monthsOf(NEW)).toHaveLength(0)

    // the job was not run in November and December: the old term's months come in January, the new term's January with them
    clock("2028-01-01T03:00:00Z")
    await runJob()
    expect((await monthsOf(OLD)).map((i) => i.billingMonth)).toEqual(["2027-10", "2027-11", "2027-12"])
    expect((await monthsOf(NEW)).map((i) => i.billingMonth)).toEqual(["2028-01"])
  })
})

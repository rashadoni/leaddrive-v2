/**
 * Fund rules and recurring invoices on a real Postgres (owner 2026-12-15, «Да, начни»; «Выбор в шаблоне»): the real
 * routes and runs, the application connected as a role without BYPASSRLS, the fund's ledger under the real guards of
 * migration 20260901100000_fund_event_source_pilot (the event, the balance and the projection must agree at COMMIT),
 * and this stage's own migration. Only the browser session and the mail server are stood in.
 *
 *  - A rule takes its share of each customer payment in the fund's currency, once, however many runs meet it; a
 *    payment deleted takes the share back — as much as the fund still holds. A month is paid in once.
 *  - A recurring invoice is made on each day that came, as a draft dated that day; the one of today sends itself when
 *    the schedule says so; a missed day never does. One invoice a day, whoever runs it at once.
 *
 * Set FINANCE_OPEN_ITEMS_TEST_DATABASE_URL to an admin connection. CI runs it in «Finance open items database gate».
 */
import { fundRuleBody } from "@/lib/finance/fund-rule-request"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") {
  throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `fund_rules_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "fund-rules-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
// The mail server: what was handed to it is what the customer would get.
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string }> }))
vi.mock("@/lib/secure-smtp", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSecureSmtpTransport: () => ({ sendMail: async (letter: { to: string; subject: string }) => { mail.sent.push({ to: letter.to, subject: letter.subject }) } }),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-funds"
const OTHER = "org-funds-other"
const RLS_TABLES = ["invoices", "invoice_payments", "funds", "fund_transactions", "fund_rules", "recurring_invoices", "companies", "notifications"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "fund-rules-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** The fund ledger's guards as the pilot migration writes them: its functions and triggers, not a copy. */
function fundGuards(): string {
  const pilot = readFileSync(path.join(ROOT, "prisma/migrations/20260901100000_fund_event_source_pilot/migration.sql"), "utf8")
  const from = pilot.indexOf("CREATE OR REPLACE FUNCTION fund_balance_projections_coherence_fn()")
  const to = pilot.indexOf("-- This row commits atomically")
  const foundation = readFileSync(path.join(ROOT, "prisma/migrations/20260901090000_event_platform_foundation/migration.sql"), "utf8")
  const truncate = foundation.slice(
    foundation.indexOf("CREATE OR REPLACE FUNCTION event_platform_reject_truncate_fn()"),
    foundation.indexOf("CREATE TRIGGER event_platform_cutover_gates_reject_truncate_trigger"),
  )
  if (from < 0 || to < 0 || !truncate) throw new Error("the fund guards were not found in their migrations")
  // public.gen_random_uuid(): pgcrypto, as the production database has it. The event tables take their ids from the
  // database, as their migrations made them; the schema's @default(uuid()) is the client's, which db push does not write.
  const ids = ["fund_balance_projections", "domain_events", "event_aggregate_heads", "event_outbox"]
    .map((table) => `ALTER TABLE "${table}" ALTER COLUMN "id" SET DEFAULT public.gen_random_uuid();`).join("\n")
  return `CREATE EXTENSION IF NOT EXISTS pgcrypto;\n${ids}\n${truncate}\n${pilot.slice(from, to)}`
}

;(scratch ? describe : describe.skip)("fund rules and recurring invoices on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let rulesRoute!: typeof import("@/app/api/finance/funds/[id]/rules/route")
  let fundsRoute!: typeof import("@/app/api/finance/funds/route")
  let txRoute!: typeof import("@/app/api/finance/funds/[id]/transactions/route")
  let payRoute!: typeof import("@/app/api/v1/invoices/[id]/payments/route")
  let unpayRoute!: typeof import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
  let recurringRoute!: typeof import("@/app/api/v1/recurring-invoices/route")
  let recurringOne!: typeof import("@/app/api/v1/recurring-invoices/[id]/route")
  let generateRoute!: typeof import("@/app/api/v1/recurring-invoices/generate/route")
  let fundRules!: typeof import("@/lib/finance/fund-rules")
  let recurring!: typeof import("@/lib/invoices/recurring-issue")
  let job!: typeof import("@/lib/cron/finance-deadline-job")
  let createdDb = false
  let createdRole = false

  const as = (role: string, organizationId = ORG) => {
    session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${url}`, {
    method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  const read = async (answer: Response | Promise<Response>): Promise<{ status: number; data: Json; code?: string }> => {
    const response = await answer
    const body = await response.json()
    return { status: response.status, data: body.data, code: body.code }
  }
  // The client is typed loosely here (the exported prisma is `any`), so the scopes answer loosely too.
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const inOrg = (fn: () => Promise<unknown>): Promise<any> => rls.runWithTenant(ORG, fn) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const balance = async (fundId: string) => inOrg(async () => {
    const [fund, projection] = await Promise.all([
      prisma.fund.findUnique({ where: { id: fundId }, select: { currentBalance: true } }),
      prisma.fundBalanceProjection.findFirst({ where: { fundId, status: "active" }, select: { balance: true } }),
    ])
    // The projection the screen may read is the same figure — the commit check made sure of it.
    expect(String(projection!.balance)).toBe(String(fund!.currentBalance))
    return Number(fund!.currentBalance)
  })
  const ledger = (fundId: string) => bypass(() => prisma.fundTransaction.findMany({
    where: { fundId }, orderBy: { createdAt: "asc" }, select: { type: true, amount: true, relatedType: true, relatedId: true, description: true },
  }))
  const pay = async (invoiceId: string, amount: number, currency = "AZN") => {
    as("admin")
    const answer = await read(payRoute.POST(req(`/api/v1/invoices/${invoiceId}/payments`, "POST", { amount, currency }), p({ id: invoiceId })))
    expect(answer.status).toBe(201)
    return answer.data.id as string
  }
  const run = (now = new Date()) => inOrg(() => fundRules.runFundRules(ORG, now))
  /** The run right after a payment is in the background: let it end before the test runs its own. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'fund-rules-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // As production has it before this stage's migration, then the migration itself.
    sql(scratch!.adminDb, `ALTER TABLE "fund_rules" DROP COLUMN "activeSince"; DROP INDEX "invoices_recurring_run_key"; ALTER TABLE "invoices" DROP COLUMN "recurringRunAt";`)
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270222090000_fund_rules_recurring_invoices/migration.sql"), "utf8"))
    sql(scratch!.adminDb, fundGuards())
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    rulesRoute = await import("@/app/api/finance/funds/[id]/rules/route")
    fundsRoute = await import("@/app/api/finance/funds/route")
    txRoute = await import("@/app/api/finance/funds/[id]/transactions/route")
    payRoute = await import("@/app/api/v1/invoices/[id]/payments/route")
    unpayRoute = await import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
    recurringRoute = await import("@/app/api/v1/recurring-invoices/route")
    recurringOne = await import("@/app/api/v1/recurring-invoices/[id]/route")
    generateRoute = await import("@/app/api/v1/recurring-invoices/generate/route")
    fundRules = await import("@/lib/finance/fund-rules")
    recurring = await import("@/lib/invoices/recurring-issue")
    job = await import("@/lib/cron/finance-deadline-job")
    await bypass(async () => {
      const smtp = { smtp: { host: "smtp.example.test", user: "billing@example.test", fromEmail: "billing@example.test" } }
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, modules: { crm: false, finance: true }, settings: { language: "ru", timezone: "Asia/Baku", ...smtp } } })
      await prisma.organization.create({ data: { id: OTHER, name: OTHER, slug: OTHER, modules: { crm: false, finance: true }, settings: { language: "ru" } } })
      await prisma.user.create({ data: { id: `admin-${ORG}`, organizationId: ORG, email: "admin@example.com", name: "Aysel", passwordHash: "not-a-password", role: "admin", isActive: true } })

      await prisma.invoice.createMany({ data: ["A", "B", "C", "D", "E"].map((letter) => ({
        id: `inv-${letter}`, organizationId: ORG, invoiceNumber: `INV-${letter}`, title: "Xidmət", status: "sent", totalAmount: 1000, balanceDue: 1000, currency: "AZN", issueDate: new Date("2026-12-01"),
      })) })
      await prisma.invoice.create({ data: { id: "inv-USD", organizationId: ORG, invoiceNumber: "INV-USD", title: "Service", status: "sent", totalAmount: 1000, balanceDue: 1000, currency: "USD", issueDate: new Date("2026-12-01") } })
    })
    // As the organization: the fund projection's policy knows only app.org_id — the same reason the rules move funds so.
    await inOrg(async () => {
      await prisma.fund.create({ data: { id: "fund-tax", organizationId: ORG, name: "Vergi", currency: "AZN" } })
      await prisma.fund.create({ data: { id: "fund-rent", organizationId: ORG, name: "İcarə", currency: "AZN" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => { as("admin"); mail.sent = [] })

  describe("a fund's rules", () => {
    let percentRule = ""

    it("writes only a rule that can run", async () => {
      const add = (body: Json) => read(rulesRoute.POST(req("/api/finance/funds/fund-tax/rules", "POST", body), p({ id: "fund-tax" })))
      expect(await add({ name: "Vergi", triggerType: "revenue_percentage", percentage: 10 })).toMatchObject({ status: 400, code: "PERCENT_INVALID" })
      expect(await add({ name: "Vergi", triggerType: "invoice_paid" })).toMatchObject({ status: 400, code: "KIND_UNKNOWN" })
      expect(await add({ name: " ", triggerType: "fixed_monthly", fixedAmount: 5 })).toMatchObject({ status: 400, code: "NAME_REQUIRED" })
      as("viewer")
      expect((await add({ name: "Vergi", triggerType: "revenue_percentage", percentage: 0.1 })).status).toBe(403)
      as("admin")
      // A payment recorded before the rule is not counted: the rule counts from the moment it is on.
      await pay("inv-A", 200)
      // Exactly what «Add rule» on the screen sends: until 2026-12-15 it carried the fund's id and was refused.
      const created = await add(fundRuleBody({ fundId: "fund-tax", name: "Vergi 10%", triggerType: "revenue_percentage", percentage: 0.1 }))
      expect(created.status).toBe(201)
      percentRule = created.data.id
      await settle()
      expect(await run()).toEqual({ deposits: 0, takenBack: 0 })
    })

    it("takes its share of a customer payment in the fund's currency, once, with the event and the projection in step", async () => {
      await pay("inv-B", 1234.56)
      await pay("inv-USD", 500, "USD")
      await settle()
      await run()
      await Promise.all([run(), run()])
      expect(await balance("fund-tax")).toBe(123.46)
      const rows = await ledger("fund-tax")
      expect(rows.map((row: Json) => [row.type, String(row.amount), row.relatedType])).toEqual([["auto_allocation", "123.46", "rule_payment"]])
      expect(rows[0].description).toBe("Vergi 10%: 10% от оплаты счёта INV-B")
      const events = await bypass(() => prisma.domainEvent.count({ where: { aggregateId: "fund-tax", eventType: "finance.fund-transaction-recorded.v1" } }))
      expect(events).toBe(1)
    })

    it("says on the rule what it has put in", async () => {
      const shown = await read(rulesRoute.GET(req("/api/finance/funds/fund-tax/rules"), p({ id: "fund-tax" })))
      expect(shown.data).toEqual([expect.objectContaining({ id: percentRule, runs: true, legacy: false, startsOn: null, deposits: expect.objectContaining({ count: 1, total: 123.46 }) })])
    })

    it("gives the share back when the payment is deleted — as much as the fund still holds", async () => {
      const second = await pay("inv-C", 1000)
      await settle()
      await run()
      expect(await balance("fund-tax")).toBe(223.46)
      // Somebody spends 150 from the fund by hand: the screen's own route, the same ledger.
      const spent = await read(txRoute.POST(req("/api/finance/funds/fund-tax/transactions", "POST", { type: "withdrawal", amount: 150 }, { "idempotency-key": "aaaaaaaaaaaa" }), p({ id: "fund-tax" })))
      expect(spent.status).toBe(201)
      expect(await balance("fund-tax")).toBe(73.46)

      expect((await read(unpayRoute.DELETE(req(`/api/v1/invoices/inv-C/payments/${second}`, "DELETE"), p({ id: "inv-C", paymentId: second })))).status).toBe(200)
      await settle()
      await run()
      await run()
      expect(await balance("fund-tax")).toBe(0)
      const back = (await ledger("fund-tax")).filter((row: Json) => row.relatedType === "rule_reversal")
      expect(back.map((row: Json) => [row.type, String(row.amount), row.description])).toEqual([
        ["withdrawal", "73.46", "Vergi 10%: оплата удалена, возвращено 73.46 из 100.00 — остальное из фонда уже потрачено"],
      ])
    })

    it("pays a monthly sum on each 1st once, from the first 1st after it was turned on", async () => {
      const created = await read(rulesRoute.POST(req("/api/finance/funds/fund-rent/rules", "POST", { name: "İcarə", triggerType: "fixed_monthly", fixedAmount: 500 }), p({ id: "fund-rent" })))
      expect(created.status).toBe(201)
      await bypass(() => prisma.fundRule.update({ where: { id: created.data.id }, data: { activeSince: new Date("2026-11-10T09:00:00Z") } }))
      const shown = await read(rulesRoute.GET(req("/api/finance/funds/fund-rent/rules"), p({ id: "fund-rent" })))
      expect(shown.data[0]).toMatchObject({ startsOn: "2026-12-01", deposits: null })
      await run(new Date("2027-01-02T08:00:00Z"))
      await run(new Date("2027-01-02T09:00:00Z"))
      expect(await balance("fund-rent")).toBe(1000)
      expect((await ledger("fund-rent")).map((row: Json) => row.description)).toEqual(["İcarə: декабрь 2026", "İcarə: январь 2027"])
    })

    it("turned off counts nothing, turned on counts from then", async () => {
      const off = await read(rulesRoute.PUT(req("/api/finance/funds/fund-tax/rules", "PUT", { id: percentRule, isActive: false }), p({ id: "fund-tax" })))
      expect(off.status).toBe(200)
      await pay("inv-D", 300)
      await settle()
      await run()
      expect(await balance("fund-tax")).toBe(0)
      expect((await read(rulesRoute.PUT(req("/api/finance/funds/fund-tax/rules", "PUT", { id: percentRule, isActive: true }), p({ id: "fund-tax" })))).status).toBe(200)
      await run()
      expect(await balance("fund-tax")).toBe(0)
      await pay("inv-E", 400)
      await settle()
      await run()
      expect(await balance("fund-tax")).toBe(40)
    })

    it("a fund opened without a currency is in the company's own, so its rules count the company's payments", async () => {
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "ru", timezone: "Asia/Baku", smtp: { host: "smtp.example.test", user: "billing@example.test", fromEmail: "billing@example.test" }, invoice: { defaultCurrency: "AZN" } } } }))
      const opened = await read(fundsRoute.POST(req("/api/finance/funds", "POST", { name: "Ehtiyat" }, { "idempotency-key": "fund-open-0001" })))
      expect(opened.status).toBe(201)
      const fund = await inOrg(() => prisma.fund.findFirst({ where: { organizationId: ORG, name: "Ehtiyat" }, select: { currency: true } }))
      expect(fund?.currency).toBe("AZN")
      const named = await read(fundsRoute.POST(req("/api/finance/funds", "POST", { name: "Dollar", currency: "USD" }, { "idempotency-key": "fund-open-0002" })))
      expect(named.status).toBe(201)
      expect((await inOrg(() => prisma.fund.findFirst({ where: { organizationId: ORG, name: "Dollar" }, select: { currency: true } })))?.currency).toBe("USD")
    })

    it("another organization neither sees nor runs them", async () => {
      as("admin", OTHER)
      expect((await read(rulesRoute.GET(req("/api/finance/funds/fund-tax/rules"), p({ id: "fund-tax" })))).status).toBe(404)
      expect(await rls.runWithTenant(OTHER, () => fundRules.runFundRules(OTHER))).toEqual({ deposits: 0, takenBack: 0 })
    })
  })

  describe("recurring invoices", () => {
    const template = (id: string, over: Json = {}) => bypass(() => prisma.recurringInvoice.create({ data: {
      id, organizationId: ORG, title: "IT xidmətləri", titleTemplate: "IT xidmətləri — {month} {year}", frequency: "monthly", intervalCount: 1,
      startDate: new Date("2026-10-31"), nextRunDate: new Date("2026-10-31"), currency: "AZN", paymentTerms: "net_15",
      createdBy: `admin-${ORG}`, items: { create: [{ name: "Dəstək", quantity: 1, unitPrice: 300, discount: 0, sortOrder: 0 }] }, ...over,
    } }))
    const invoicesOf = (recurringInvoiceId: string) => bypass(() => prisma.invoice.findMany({
      where: { recurringInvoiceId }, orderBy: { recurringRunAt: "asc" },
      select: { id: true, invoiceNumber: true, title: true, status: true, issueDate: true, dueDate: true, recurringRunAt: true, totalAmount: true, recipientEmail: true },
    }))
    const day = (at: Date | null) => at?.toISOString().slice(0, 10)

    it("makes each day that came as a draft dated that day, once — whoever runs it at once", async () => {
      await template("rec-drafts")
      const now = new Date("2026-12-15T10:00:00Z")
      await Promise.all([inOrg(() => recurring.issueRecurringInvoices(ORG, now)), inOrg(() => recurring.issueRecurringInvoices(ORG, now))])
      const made = await invoicesOf("rec-drafts")
      expect(made.map((invoice: Json) => [day(invoice.issueDate), day(invoice.dueDate), invoice.title, invoice.status, String(invoice.totalAmount)])).toEqual([
        ["2026-10-31", "2026-11-15", "IT xidmətləri — октябрь 2026", "draft", "300"],
        ["2026-11-30", "2026-12-15", "IT xidmətləri — ноябрь 2026", "draft", "300"],
      ])
      const rec = await bypass(() => prisma.recurringInvoice.findUnique({ where: { id: "rec-drafts" } }))
      expect([day(rec!.nextRunDate), rec!.totalGenerated, rec!.isActive]).toEqual(["2026-12-31", 2, true])
      expect(await inOrg(() => recurring.issueRecurringInvoices(ORG, now))).toEqual([])
      const told = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityType: "invoice", entityId: { in: made.map((invoice: Json) => invoice.id) } }, select: { userId: true, title: true, message: true } }))
      expect(told).toEqual([{ userId: `admin-${ORG}`, title: "Регулярный счёт готов", message: `«IT xidmətləri»: черновики ${made.map((invoice: Json) => invoice.invoiceNumber).join(", ")} — проверьте и отправьте клиенту` }])
      expect(mail.sent).toEqual([])
    })

    it("sends today's invoice itself when the schedule says so; a missed day stays a draft", async () => {
      await template("rec-send", { autoSend: true, recipientEmail: "client@example.test", startDate: new Date("2026-11-15"), nextRunDate: new Date("2026-11-15") })
      await inOrg(() => recurring.issueRecurringInvoices(ORG, new Date("2026-12-15T10:00:00Z")))
      const made = await invoicesOf("rec-send")
      expect(made.map((invoice: Json) => [day(invoice.recurringRunAt), invoice.status])).toEqual([["2026-11-15", "draft"], ["2026-12-15", "sent"]])
      expect(mail.sent).toEqual([{ to: "client@example.test", subject: expect.stringContaining(made[1].invoiceNumber) }])
    })

    it("says why it did not send, and keeps the draft", async () => {
      await bypass(() => prisma.recurringInvoice.create({ data: {
        id: "rec-nomail", organizationId: OTHER, title: "Abunə", frequency: "monthly", intervalCount: 1, startDate: new Date("2026-12-15"), nextRunDate: new Date("2026-12-15"),
        currency: "AZN", autoSend: true, recipientEmail: "client@example.test", items: { create: [{ name: "Abunə", quantity: 1, unitPrice: 50, discount: 0, sortOrder: 0 }] },
      } }))
      await bypass(() => prisma.user.create({ data: { id: `admin-${OTHER}`, organizationId: OTHER, email: "boss@example.com", name: "Boss", passwordHash: "not-a-password", role: "admin", isActive: true } }))
      const issued = await rls.runWithTenant(OTHER, () => recurring.issueRecurringInvoices(OTHER, new Date("2026-12-15T10:00:00Z")))
      expect(issued.map((invoice: Json) => [invoice.status, invoice.problem])).toEqual([["send_failed", "smtp"]])
      const told = await bypass(() => prisma.notification.findFirst({ where: { organizationId: OTHER }, select: { title: true, message: true } }))
      expect(told).toEqual({ title: "Регулярный счёт не отправлен", message: expect.stringContaining("не настроена почта для счетов. Он остался черновиком.") })
      expect(mail.sent).toEqual([])
    })

    it("stops after its last invoice", async () => {
      await template("rec-once", { maxOccurrences: 1 })
      await inOrg(() => recurring.issueRecurringInvoices(ORG, new Date("2026-12-15T10:00:00Z")))
      expect((await invoicesOf("rec-once")).map((invoice: Json) => day(invoice.recurringRunAt))).toEqual(["2026-10-31"])
      expect(await bypass(() => prisma.recurringInvoice.findUnique({ where: { id: "rec-once" }, select: { isActive: true, nextRunDate: true } }))).toEqual({ isActive: false, nextRunDate: null })
    })

    it("refuses sending by itself without a customer e-mail, and a schedule turned back on owes nothing for its pause", async () => {
      const refused = await read(recurringRoute.POST(req("/api/v1/recurring-invoices", "POST", { title: "X", startDate: "2027-01-01", autoSend: true, items: [] })))
      expect(refused).toMatchObject({ status: 400, code: "AUTO_SEND_NEEDS_EMAIL" })
      await template("rec-paused", { isActive: false, startDate: new Date("2026-01-31"), nextRunDate: new Date("2026-02-28") })
      expect((await read(recurringOne.PUT(req("/api/v1/recurring-invoices/rec-paused", "PUT", { isActive: true }), p({ id: "rec-paused" })))).status).toBe(200)
      const resumed = await bypass(() => prisma.recurringInvoice.findUnique({ where: { id: "rec-paused" }, select: { nextRunDate: true } }))
      expect(resumed!.nextRunDate!.getTime()).toBeGreaterThanOrEqual(new Date(new Date().toISOString().slice(0, 10)).getTime() - 86_400_000)
    })

    it("«Make now» and the finance job run the same", async () => {
      await template("rec-button", { startDate: new Date("2026-12-01"), nextRunDate: new Date("2026-12-01") })
      const pressed = await read(generateRoute.POST(req("/api/v1/recurring-invoices/generate", "POST")))
      expect(pressed.data.report.filter((row: Json) => row.invoiceNumber).length).toBeGreaterThan(0)
      expect((await invoicesOf("rec-button")).length).toBeGreaterThan(0)

      await template("rec-job", { startDate: new Date("2026-12-01"), nextRunDate: new Date("2026-12-01") })
      const summary = await job.runFinanceDeadlineJob(new Date("2026-12-15T10:00:00Z"))
      expect(summary.status).toBe("completed")
      expect((await invoicesOf("rec-job")).map((invoice: Json) => day(invoice.recurringRunAt))).toEqual(["2026-12-01"])
    })

    // Prod, 2026-12-15: the first run of the job refused all 59 of one organization's schedules — the next number was
    // built from the first by text order («INV-2026-abc», «INV-2026-0042»), and it was taken.
    it("numbers its invoices after the highest number, however other numbers are written", async () => {
      const prefix = `INV-${new Date().getFullYear()}-`
      await bypass(() => prisma.invoice.createMany({ data: ["abc", "0042", "00090", "9"].map((rest) => ({
        id: `inv-odd-${rest}`, organizationId: ORG, invoiceNumber: `${prefix}${rest}`, title: "Old", status: "paid", totalAmount: 1, balanceDue: 0, currency: "AZN", issueDate: new Date("2026-06-01"),
      })) }))
      await template("rec-numbers", { startDate: new Date("2026-10-31"), nextRunDate: new Date("2026-10-31") })
      const summary = await job.runFinanceDeadlineJob(new Date("2026-12-15T10:00:00Z"))
      expect(summary.status).toBe("completed")
      expect((await invoicesOf("rec-numbers")).map((invoice: Json) => invoice.invoiceNumber)).toEqual([`${prefix}00091`, `${prefix}00092`])
    })
  })
})

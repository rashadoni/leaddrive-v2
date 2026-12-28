/**
 * «Pul proqnozu» (owner 2026-12-27, docs/mockups/owner-money) on a real Postgres under the tenant policy: it begins with
 * the bank's balance; an invoice, a schedule, a contract's months, a supplier's bill and «Hər ay» stand in it once each,
 * on the day the money moves; a debt late beyond the customer's habit is not counted; salaries and taxes are read from the
 * bank's own lines; and another organization sees none of it.
 *
 * Real handlers, RLS wrappers and database; only the session is a stand-in.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection; without it the suite is skipped. CI runs it in the gate
 * «Finance open items database gate» of pr-checks and of the deploy, where a missing URL is a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `cash_forecast_${process.pid}`
  const role = `cash_forecast_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "cash-forecast-fixture-only"
  process.env.DATABASE_URL = own.toString()
  return { name, role, adminDb: adminDb.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string }[], refuse: false }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail: async (letter: { to: string; subject: string; html: string }) => { mail.sent.push(letter); return { success: !mail.refuse } } }))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => {} }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const ORG = "org-forecast"
const OTHER = "org-forecast-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const TABLES = ["bills", "bill_payments", "payment_orders", "payment_registry_entries", "companies", "bank_accounts", "bank_statements", "e_qaime_invoices", "invoices", "invoice_payments", "recurring_invoices", "contracts", "contract_documents", "contract_document_lines", "monthly_bills", "notifications"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "cash-forecast-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("«Pul proqnozu» on a real Postgres", () => {
  type Facts = import("@/lib/finance/forecast/weeks").ForecastFacts
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let GET!: (request: NextRequest, context: unknown) => Promise<Response>
  let PUT!: typeof GET
  let created = false
  let role = false

  // Every reader takes the clock itself: the suite stands at noon in Baku on a Wednesday in the middle of a month.
  const TODAY = "2027-03-10"
  const at = (day: string) => new Date(`${day}T00:00:00.000Z`)
  const as = (who: "admin" | "manager" | "viewer" | "sales", organizationId = ORG) => { session.current = { user: { id: `${who}-${organizationId}`, organizationId, role: who, email: `${who}@example.az`, name: who } } }
  const ask = async (query = "") => GET(new NextRequest(`http://localhost:3000/api/finance/forecast${query}`), {})
  const read = async (query = ""): Promise<Facts> => { const response = await ask(query); expect(response.status).toBe(200); return (await response.json()).data }
  const lines = (facts: Facts, source: string) => facts.items.filter((item) => item.source === source).map((item) => [item.on, item.amount])
  const invoice = (id: string, over: Record<string, unknown> = {}) => {
    const total = Number(over.totalAmount ?? 1000)
    return bypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id.toUpperCase(), companyId: "c-nur", title: id, status: "sent", totalAmount: total, balanceDue: total, currency: "AZN", issueDate: at("2027-02-20"), dueDate: at("2027-03-20"), ...over } }))
  }
  const statement = (id: string, account: string, balance: number, on: string) => bypass(() => prisma.bankStatement.create({ data: { id, organizationId: ORG, bankAccountId: account, fileName: "f", fileKey: id, format: "mt940", currency: "AZN", periodTo: at(on), closingBalance: balance, lineCount: 0, addedCount: 0 } }))
  const registry = (on: string, amount: number, category: string, direction = "outgoing") => bypass(() => prisma.paymentRegistryEntry.create({ data: { organizationId: ORG, direction, amount, currency: "AZN", counterpartyName: "X", sourceType: "bank_line", sourceId: `${on}${amount}${category}`, category, paymentDate: at(on) } }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T08:00:00.000Z`) })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'cash-forecast-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    role = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    created = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, TABLES.map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    ;({ GET, PUT } = (await import("@/app/api/finance/forecast/route")) as unknown as { GET: typeof GET; PUT: typeof PUT })
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: key, slug: key, modules: { crm: true, finance: true }, settings: { language: "az", invoice: { defaultCurrency: "AZN" } } } })
        for (const who of ["admin", "manager", "viewer", "sales"]) await prisma.user.create({ data: { id: `${who}-${key}`, organizationId: key, email: `${who}@${key}.az`, name: who, role: who, passwordHash: "x" } })
      }
      await prisma.company.create({ data: { id: "c-nur", organizationId: ORG, name: "«Nur» MMC" } })
      await prisma.bankAccount.createMany({ data: [{ id: "acc", organizationId: ORG, accountName: "Əsas", bankName: "Bank", currency: "AZN" }, { id: "acc-2", organizationId: ORG, accountName: "İkinci", bankName: "Bank", currency: "AZN" }] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (created) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (role) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    as("manager")
    await bypass(async () => {
      await prisma.bankStatement.deleteMany({})
      await prisma.paymentRegistryEntry.deleteMany({})
      await prisma.invoice.deleteMany({})
      await prisma.recurringInvoice.deleteMany({})
      await prisma.contract.deleteMany({})
      await prisma.bill.deleteMany({})
      await prisma.monthlyBill.deleteMany({})
      await prisma.paymentOrder.deleteMany({})
    })
  })

  it("begins with the bank and says which account it knows nothing of; another organization has none of it", async () => {
    expect((await read()).cash).toBeNull()
    await statement("s1", "acc", 14650, "2027-03-08")
    await invoice("i1")
    const facts = await read()
    expect(facts).toMatchObject({ today: TODAY, currency: "AZN", cash: 14650, on: "2027-03-08", unknown: ["İkinci"] })
    expect(lines(facts, "invoice")).toEqual([["2027-03-20", 1000]])
    as("manager", OTHER)
    expect(await read()).toMatchObject({ cash: null, items: [], debts: [] })
  })

  it("an invoice comes on its day plus the customer's habit; one late beyond it is a debt, not a plan", async () => {
    for (const [id, paid] of [["p1", "2027-01-18"], ["p2", "2027-01-18"], ["p3", "2027-01-20"]]) {
      await invoice(id, { status: "paid", balanceDue: 0, dueDate: at("2027-01-10"), payments: { create: { organizationId: ORG, amount: 1000, paymentDate: at(paid) } } })
    }
    await invoice("ahead")
    await invoice("within", { dueDate: at("2027-03-04"), status: "overdue", totalAmount: 300 })
    await invoice("late", { dueDate: at("2027-02-20"), status: "overdue", totalAmount: 6400 })
    await invoice("draft", { status: "draft" })
    const facts = await read()
    expect(lines(facts, "invoice")).toEqual([["2027-03-12", 300], ["2027-03-28", 1000]])
    expect(facts.items.find((item) => item.id === "invoice:ahead")?.habit).toBe(8)
    expect(facts.debts).toEqual([{ id: "late", who: "«Nur» MMC", number: "LATE", amount: 6400, days: 18, href: "/invoices/late" }])
  })

  it("a schedule and a contract go on from the first day no invoice was made for", async () => {
    await bypass(async () => {
      await prisma.recurringInvoice.create({ data: { organizationId: ORG, title: "Server", companyId: "c-nur", frequency: "monthly", startDate: at("2027-01-15"), nextRunDate: at("2027-04-15"), paymentTerms: "net15", taxRate: 0.18, includeVat: true, items: { create: { name: "Server", quantity: 2, unitPrice: 100 } } } })
      await prisma.contract.create({ data: { id: "k1", organizationId: ORG, contractNumber: "2027-041", title: "Xidmət", type: "service_agreement", status: "active", companyId: "c-nur", startDate: at("2027-01-01"), endDate: at("2027-05-31"), documents: { create: {
        organizationId: ORG, kind: "price_protocol", number: 1, status: "signed", documentDate: at("2027-01-01"), validFrom: at("2027-01-01"), signedAt: at("2027-01-01"), billingDay: 5, billedMonth: "2027-03", paymentDays: 10, currency: "AZN", vatRate: 0.18, monthlyDiscountPct: 10,
        lines: { create: [{ organizationId: ORG, position: 0, name: "Dəstək", quantity: 1, unitPrice: 1000, section: "monthly" }, { organizationId: ORG, position: 1, name: "Quraşdırma", quantity: 1, unitPrice: 9000, section: "one_time" }] },
      } } } })
    })
    // The month already invoiced stands as its own draft.
    await invoice("march", { status: "draft", contractId: "k1", billingMonth: "2027-03", dueDate: at("2027-03-15"), totalAmount: 1062 })
    const facts = await read()
    expect(lines(facts, "invoice")).toEqual([["2027-03-15", 1062]])
    expect(lines(facts, "contract")).toEqual([["2027-04-15", 1062], ["2027-05-15", 1062]])
    expect(lines(facts, "recurring")).toEqual([["2027-04-30", 236], ["2027-05-30", 236]])
  })

  it("what «Biz ödəyirik» owes goes on its day, the late today; «Hər ay» follows its bill, and what was refused is not owed", async () => {
    const bill = (id: string, over: Record<string, unknown>) => bypass(() => prisma.bill.create({ data: { id, organizationId: ORG, billNumber: id, vendorName: "«Mərkəz Plaza»", title: id, status: "pending", totalAmount: 100, balanceDue: 100, currency: "AZN", issueDate: at("2027-02-01"), ...over } }))
    await bypass(() => prisma.monthlyBill.create({ data: { id: "rent", organizationId: ORG, vendorName: "«Mərkəz Plaza»", title: "Kirayə", amount: 2400, currency: "AZN", dayOfMonth: 31, nextOn: at("2027-03-31") } }))
    await bill("old", { dueDate: at("2027-02-01"), totalAmount: 1480, balanceDue: 1480 })
    await bill("next", { dueDate: at("2027-03-17") })
    await bill("noday", { totalAmount: 55, balanceDue: 55 })
    await bill("refused", { dueDate: at("2027-03-12"), refusedAt: new Date(), refusalReason: "Büdcədə yoxdur" })
    await bill("usd", { dueDate: at("2027-03-12"), currency: "USD" })
    const facts = await read()
    expect(lines(facts, "bill")).toEqual([[TODAY, -1480], ["2027-03-17", -100]])
    expect(lines(facts, "monthly")).toEqual([["2027-03-31", -2400], ["2027-04-30", -2400], ["2027-05-31", -2400]])
    expect(facts.undated).toEqual({ count: 1, amount: 55 })
    expect(facts.currencies).toEqual(["AZN", "USD"])
    expect(lines(await read("?currency=usd"), "bill")).toEqual([["2027-03-12", -100]])
  })

  it("salaries and taxes come from the bank's lines, less what an order already pays; the usual rest is «expected»", async () => {
    for (const month of ["2026-12", "2027-01", "2027-02"]) {
      await registry(`${month}-05`, 8200, "bank:salary")
      await registry(`${month}-20`, 1980, "bank:tax")
      await registry(`${month}-10`, 900, "bank:expense")
      await registry(`${month}-12`, 5000, "bank:transfer")
      await registry(`${month}-15`, 9000, "bank:income", "incoming")
    }
    await registry("2027-03-05", 8200, "bank:salary")
    await bypass(() => prisma.paymentOrder.create({ data: { organizationId: ORG, orderNumber: "PO-1", counterpartyName: "Vergi", amount: 1980, currency: "AZN", purpose: "Vergi", status: "approved" } }))
    const facts = await read()
    // March's salary is paid; the tax of March is the order on its way.
    expect(lines(facts, "salary")).toEqual([["2027-04-05", -8200], ["2027-05-05", -8200], ["2027-06-05", -8200]])
    expect(lines(facts, "tax")).toEqual([["2027-04-20", -1980], ["2027-05-20", -1980]])
    expect(lines(facts, "order")).toEqual([[TODAY, -1980]])
    // 27 000 in 90 days — 2 100 a week, this week five days of it; a transfer between own accounts is no money.
    expect(lines(facts, "sales").slice(0, 2)).toEqual([["2027-03-14", 1500], ["2027-03-21", 2100]])
    expect(lines(facts, "spending")[1]).toEqual(["2027-03-21", -210])
    expect(facts.items.filter((item) => item.source === "sales").every((item) => item.basis === "expected")).toBe(true)
  })

  it("the reserve is changed by whoever writes in Finance; sales do not open the page at all", async () => {
    const put = (reserve: unknown) => PUT(new NextRequest("http://localhost:3000/api/finance/forecast", { method: "PUT", body: JSON.stringify({ reserve }), headers: { "content-type": "application/json" } }), {})
    expect([(await put(3000)).status, (await put(-1)).status]).toEqual([200, 400])
    expect((await read()).reserve).toBe(3000)
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } })) as { settings: Record<string, unknown> }
    expect(stored.settings).toMatchObject({ language: "az", cashForecast: { reserve: 3000 } })
    as("viewer")
    expect([(await ask()).status, (await put(1)).status]).toEqual([200, 403])
    as("sales")
    expect((await ask()).status).toBe(403)
  })

  it("Monday's letter: off until switched on, once a week to each, only to those who may open Finance", async () => {
    const letter = await import("@/app/api/finance/forecast/letter/route") as unknown as Record<"GET" | "PUT" | "POST", typeof GET>
    const { runMoneyLetters } = await import("@/lib/finance/forecast/letter-run")
    const go = (method: "GET" | "PUT" | "POST", body?: unknown) => letter[method](new NextRequest("http://localhost:3000/api/finance/forecast/letter?lang=az", { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), {})
    const pass = (day: string, hour: number) => bypass(() => runMoneyLetters(new Date(`${day}T${String(hour - 4).padStart(2, "0")}:30:00.000Z`)))
    mail.sent.length = 0
    await statement("s1", "acc", 500, "2027-03-08")
    await invoice("late", { dueDate: at("2027-02-20"), status: "overdue", totalAmount: 6400 })
    await bypass(() => prisma.bill.create({ data: { id: "b", organizationId: ORG, billNumber: "b", vendorName: "«Texno»", title: "b", status: "pending", totalAmount: 900, balanceDue: 900, currency: "AZN", issueDate: at("2027-03-01"), dueDate: at("2027-03-17") } }))
    const page = (await (await go("GET")).json()).data
    expect(page.settings.enabled).toBe(false)
    expect(page.people.map((person: { id: string }) => person.id).sort()).toEqual([`admin-${ORG}`, `manager-${ORG}`, `viewer-${ORG}`])
    expect(page.preview).toContain("400\u00a0₼ çatmayacaq")
    expect(page.preview).toContain("«Nur» MMC")
    expect((await pass("2027-03-15", 9)).told).toBe(0)
    expect((await go("PUT", { enabled: true, people: [`sales-${ORG}`] })).status).toBe(400)
    expect((await go("PUT", { enabled: true, people: [`manager-${ORG}`] })).status).toBe(200)
    // Tuesday, and Monday before eight: nothing.
    expect([(await pass("2027-03-16", 9)).told, (await pass("2027-03-15", 7)).told]).toEqual([0, 0])
    const both = await Promise.all([pass("2027-03-15", 8), pass("2027-03-15", 8)])
    expect(both.reduce((sum, run) => sum + run.told, 0)).toBe(1)
    expect((await pass("2027-03-15", 9)).told).toBe(0)
    expect(mail.sent.map((one) => one.to)).toEqual([`manager@${ORG}.az`])
    mail.refuse = true
    expect(await pass("2027-03-22", 8)).toMatchObject({ told: 1, mailFailed: 1 })
    expect((await pass("2027-03-22", 9)).told).toBe(0)
    mail.refuse = false
    mail.sent.length = 0
    expect((await go("POST")).status).toBe(200)
    expect(mail.sent.map((one) => one.to)).toEqual([`manager@${ORG}.az`])
    const { GET: bell } = await import("@/app/api/v1/notifications/route") as unknown as { GET: typeof GET }
    const rows = (await (await bell(new NextRequest("http://localhost:3000/api/v1/notifications"), {})).json()).data.notifications as { title: string; url: string }[]
    expect(rows.map((row) => [row.title, row.url])).toEqual([["Həftəlik pul hesabatı", "/finance/forecast"], ["Həftəlik pul hesabatı", "/finance/forecast"]])
    as("viewer")
    expect([(await go("GET")).status, (await go("PUT", { enabled: false })).status, (await go("POST")).status]).toEqual([200, 403, 403])
  })
})

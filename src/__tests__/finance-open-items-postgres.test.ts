/**
 * «İcmal» and «Debitor (A/R)» / «Kreditor (A/P)» name the same debt, on a real
 * Postgres (src/lib/finance/open-items.ts).
 *
 * Found on production 2026-10-26: the overview said 608,777 ₼ over 49 overdue
 * invoices, «Debitor» 585,777 ₼ over 48. The difference was one invoice marked
 * «paid» through its status — which leaves `balanceDue` as it was — counted
 * as debt by the overview and not by «Debitor». The overview also counted only
 * invoices issued in the picked year, so last year's unpaid ones would have
 * left it, overdue alert included, on the first of January.
 *
 * The second half (owner 2026-12-14) is the money of the overview: by the day it moved and not by the day of the
 * invoice, the forecast beside it and never in its place, one currency at a time, and no «cash balance» — read off the
 * screen's route and off the Excel file after the real routes recorded the payments.
 *
 * The real handlers run with the real RLS wrappers and Prisma over a scratch
 * database built from schema.prisma; only the session cookie is a stand-in.
 *
 * Set FINANCE_OPEN_ITEMS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55502:5432 postgres:16
 *   FINANCE_OPEN_ITEMS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55502/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy («Finance open items database gate»), where
 * FINANCE_OPEN_ITEMS_DB_GATE=required turns a missing URL into a failure.
 */
import { invoicePaymentBody } from "@/lib/invoices/payment-request"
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
  const name = `finance_open_items_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  return { name, url: url.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
// Who is told of a payment is finance-notices-postgres.test.ts.
vi.mock("@/lib/finance/telegram-notify", async (importOriginal) => ({
  ...(await importOriginal<object>()), notifyBillPaymentRecorded: vi.fn(), notifyPaymentOrderExecuted: vi.fn(),
}))

const ROOT = process.cwd()
const ORG = "org-open-items"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "finance-open-items-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const get = (url: string) => new NextRequest(`http://localhost:3000${url}`)
const DAY = 86_400_000

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("the overview and the A/R and A/P tabs count the same debt, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let overview!: typeof import("@/app/api/finance/dashboard/route").GET
  let receivables!: typeof import("@/app/api/finance/receivables/route").GET
  let payables!: typeof import("@/app/api/finance/payables/stats/route").GET
  const thisYear = new Date().getUTCFullYear()

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    overview = (await import("@/app/api/finance/dashboard/route")).GET
    receivables = (await import("@/app/api/finance/receivables/route")).GET
    payables = (await import("@/app/api/finance/payables/stats/route")).GET

    const now = Date.now()
    const issuedThisYear = new Date(Date.UTC(thisYear, 0, 2))
    const invoice = (id: string, status: string, total: number, balance: number, issueDate: Date, dueDate: Date) => ({
      id, organizationId: ORG, invoiceNumber: id, title: id, status,
      totalAmount: total, paidAmount: total - balance, balanceDue: balance, issueDate, dueDate,
    })
    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Open items", slug: "open-items", modules: { crm: true, finance: true } } })
      await prisma.invoice.createMany({
        data: [
          invoice("INV-OVERDUE", "sent", 1000, 1000, issuedThisYear, new Date(now - 40 * DAY)),
          invoice("INV-PART", "partially_paid", 500, 200, issuedThisYear, new Date(now + 20 * DAY)),
          // Marked «paid» through the status field: the balance stayed, nothing was paid in the system.
          { ...invoice("INV-PAID-BY-STATUS", "paid", 23000, 23000, issuedThisYear, new Date(now - 60 * DAY)), paidAmount: 0 },
          invoice("INV-LAST-YEAR", "overdue", 700, 700, new Date(Date.UTC(thisYear - 1, 5, 1)), new Date(Date.UTC(thisYear - 1, 6, 1))),
          invoice("INV-DRAFT", "draft", 999, 999, issuedThisYear, new Date(now - 10 * DAY)),
        ],
      })
      await prisma.bill.createMany({
        data: [
          { id: "BILL-OVERDUE", organizationId: ORG, billNumber: "B-1", vendorName: "Landlord", title: "Rent", status: "pending", totalAmount: 300, balanceDue: 300, issueDate: issuedThisYear, dueDate: new Date(now - 5 * DAY) },
          { id: "BILL-PAID-BY-STATUS", organizationId: ORG, billNumber: "B-2", vendorName: "ISP", title: "Internet", status: "paid", totalAmount: 50, balanceDue: 50, issueDate: issuedThisYear, dueDate: new Date(now - 5 * DAY) },
        ],
      })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  beforeEach(() => {
    session.current = { user: { id: "user-manager", organizationId: ORG, role: "manager", email: "m@example.com", name: "Manager" } }
  })

  it("names the same receivable on «İcmal» and on «Debitor», last year's unpaid invoice included", async () => {
    const dash = await (await overview(get(`/api/finance/dashboard?year=${thisYear}`))).json()
    const ar = await (await receivables(get("/api/finance/receivables"))).json()

    // Open: 1000 overdue + 200 not yet due + 700 from last year, overdue. Not the
    // «paid» invoice whatever its balance says, not the draft.
    expect(ar.data.total).toBe(1900)
    expect([ar.data.overdueTotal, ar.data.overdueCount]).toEqual([1700, 2])
    expect(dash.data.kpis.arTotal).toEqual({ amount: 1900, overdueAmount: 1700, overdueCount: 2 })
    const alert = dash.data.alerts.find((a: { id: string }) => a.id === "ar-overdue")
    expect(alert.params.count).toBe(2)
    expect(dash.data.arAging.reduce((s: number, b: { amount: number }) => s + b.amount, 0)).toBe(1900)
  })

  it("names the same payable on «İcmal» and on «Kreditor»", async () => {
    const dash = await (await overview(get(`/api/finance/dashboard?year=${thisYear}`))).json()
    const ap = await (await payables(get("/api/finance/payables/stats"))).json()

    expect([ap.data.total, ap.data.overdueTotal, ap.data.overdueCount]).toEqual([300, 300, 1])
    expect(dash.data.kpis.apTotal).toEqual({ amount: 300, overdueAmount: 300, overdueCount: 1 })
  })

  it("counts an invoice marked «paid» as collected revenue, so it is neither lost nor counted twice", async () => {
    const dash = await (await overview(get(`/api/finance/dashboard?year=${thisYear}`))).json()
    // 300 collected on the partly paid invoice + 23000 marked paid; the open
    // ones and last year's are not this year's revenue.
    expect(dash.data.kpis.received.fact).toBe(23300)
    expect(dash.data.kpis.paid.fact).toBe(50)
    // Nobody recorded when any of it came: the screen says so.
    expect(dash.data.undated).toEqual({ received: { amount: 23300, count: 2 }, paid: { amount: 50, count: 1 } })
  })

  describe("the money, by the day it moved", () => {
    const MONEY = "org-money"
    // A year that is over, so that every day below has come whenever this runs. An order is carried out today.
    const YEAR = thisYear - 1
    type Figures = {
      currency: string; currencies: string[]
      kpis: Record<"received" | "paid" | "net", { fact: number; plan?: number | null }> & { arTotal: { amount: number }; apTotal: { amount: number; overdueCount: number } }
      undated: { received: { amount: number; count: number }; paid: { amount: number; count: number } }
      trend: Array<{ month: number; received: number; paid: number; net: number; plan: number | null }>
      expenseBreakdown: Array<{ category: string; amount: number }>
      alerts: Array<{ id: string }>
    }
    const on = (month: number, day: number, year = YEAR) => new Date(Date.UTC(year, month - 1, day))
    const day = (month: number, date: number) => on(month, date).toISOString().slice(0, 10)
    const post = (url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const overviewOf = async (query = "", year = YEAR): Promise<Figures> => (await (await overview(get(`/api/finance/dashboard?year=${year}${query}`))).json()).data
    const monthOf = (figures: Figures, month: number) => figures.trend.find((row) => row.month === month)!
    /** Today in Baku, the organization's day, as a due date is kept. */
    const bakuToday = () => new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date())}T00:00:00.000Z`)
    // «Carried out today» and «due today» are the routes' own clock, and the cases read it again a while later. With the
    // month taken when the file was loaded and the day when the fixture was written, a run that midnight in Baku — or the
    // first of a month — fell into was red: the bill due «today» was a day late, the orders stood in a month the case did
    // not ask for. So the clock the routes read is held at one moment for this group, and the cases ask for its month.
    // The JS clock only: the database keeps its own, and nothing here compares the two.
    const held = { year: 0, month: 0 }

    beforeAll(async () => {
      const moment = new Date()
      vi.useFakeTimers({ toFake: ["Date"], now: moment })
      held.year = moment.getUTCFullYear()
      held.month = moment.getUTCMonth() + 1
      const payInvoice = (await import("@/app/api/v1/invoices/[id]/payments/route")).POST
      const payBill = (await import("@/app/api/finance/payables/[id]/payments/route")).POST
      const execute = (await import("@/app/api/finance/payment-orders/[id]/execute/route")).POST
      const deleteBill = (await import("@/app/api/finance/payables/[id]/route")).DELETE
      session.current = { user: { id: "user-admin", organizationId: MONEY, role: "admin", email: "a@example.com", name: "Admin" } }

      const invoice = (id: string, total: number, issueDate: Date, rest: object = {}) => ({
        id, organizationId: MONEY, invoiceNumber: id, title: id, status: "sent", totalAmount: total, balanceDue: total, issueDate, currency: "AZN", ...rest,
      })
      const bill = (id: string, total: number, rest: object = {}) => ({
        id, organizationId: MONEY, billNumber: id, vendorName: "Landlord", title: id, status: "pending", totalAmount: total, balanceDue: total, issueDate: on(1, 10), currency: "AZN", ...rest,
      })
      const order = (id: string, amount: number, billId: string | null) => ({
        id, organizationId: MONEY, orderNumber: id, counterpartyName: "Tax office", amount, currency: "AZN", purpose: id, status: "approved", billId,
      })
      await bypass(async () => {
        await prisma.organization.create({ data: { id: MONEY, name: "Money", slug: "money", modules: { crm: true, finance: true }, settings: { invoice: { defaultCurrency: "AZN" } } } })
        await prisma.invoice.createMany({ data: [
          invoice("M-FEB", 1000, on(2, 3)),
          invoice("M-USD", 500, on(2, 4), { currency: "USD" }),
          invoice("M-BY-HAND", 300, on(1, 15), { status: "paid" }),
          invoice("M-GIVEN-BACK", 900, on(3, 1)),
          invoice("M-LAST-YEAR", 250, on(11, 1, YEAR - 1)),
          invoice("M-OWED-USD", 80, on(2, 5), { currency: "USD", dueDate: on(2, 20, YEAR - 1) }),
        ] })
        await prisma.bill.createMany({ data: [
          bill("M-RENT", 200, { category: "rent" }),
          bill("M-HOSTING", 100, { currency: "USD", category: "software" }),
          bill("M-BY-ORDER", 40, { category: "rent" }),
          bill("M-DELETED", 55),
          bill("M-DUE-TODAY", 10, { dueDate: bakuToday() }),
        ] })
        await prisma.paymentOrder.createMany({ data: [order("PO-TAX", 70, null), order("PO-BILL", 40, "M-BY-ORDER"), order("PO-DELETED", 55, "M-DELETED")] })
        // A fund, and no cash anywhere: the overview used to call it «covered at 0%».
        await prisma.fund.create({ data: { organizationId: MONEY, name: "Taxes", currentBalance: 30000 } })
        const department = await prisma.budgetDepartment.create({ data: { organizationId: MONEY, key: "sales", label: "Sales" } })
        await prisma.salesForecast.create({ data: { organizationId: MONEY, departmentId: department.id, year: YEAR, month: 2, amount: 5000 } })
      })

      const ok = async (response: Response) => { if (response.status >= 300) throw new Error(`${response.status} ${await response.text()}`) }
      const received = async (id: string, amount: number, paymentDate: string) => ok(await payInvoice(post(`/api/v1/invoices/${id}/payments`, { amount, paymentDate }), params(id)))
      await received("M-FEB", 600, day(3, 10))
      await received("M-FEB", 400, day(4, 5))
      await received("M-USD", 500, day(3, 1))
      await received("M-GIVEN-BACK", 900, day(3, 2))
      await received("M-LAST-YEAR", 250, day(1, 9))
      await bypass(() => prisma.invoice.update({ where: { id: "M-GIVEN-BACK" }, data: { status: "refunded" } }))
      // As the «Pay» button of the payables tab sends it: without a currency.
      await ok(await payBill(post("/api/finance/payables/M-RENT/payments", { amount: 200, paymentDate: day(5, 6) }), params("M-RENT")))
      await ok(await payBill(post("/api/finance/payables/M-HOSTING/payments", { amount: 100, paymentDate: day(5, 7) }), params("M-HOSTING")))
      for (const id of ["PO-TAX", "PO-BILL", "PO-DELETED"]) await ok(await execute(post(`/api/finance/payment-orders/${id}/execute`, {}), params(id)))
      await ok(await deleteBill(new NextRequest("http://localhost:3000/api/finance/payables/M-DELETED", { method: "DELETE" }), params("M-DELETED")))
    }, 120_000)

    afterAll(() => {
      vi.useRealTimers()
    })

    beforeEach(() => {
      session.current = { user: { id: "user-manager", organizationId: MONEY, role: "manager", email: "m@example.com", name: "Manager" } }
    })

    it("stands in the month it came, whatever the month of the invoice", async () => {
      const figures = await overviewOf()

      expect([figures.currency, figures.currencies]).toEqual(["AZN", ["AZN", "USD"]])
      expect([monthOf(figures, 3).received, monthOf(figures, 4).received]).toEqual([600, 400])
      // January: the year before's invoice paid then, and one marked «paid» with nobody saying when.
      expect(monthOf(figures, 1).received).toBe(550)
      expect(figures.undated.received).toEqual({ amount: 300, count: 1 })
      // The refunded 900 went back.
      expect(figures.kpis.received.fact).toBe(600 + 400 + 250 + 300)
    })

    it("a month with nothing received shows nothing received, and the plan beside it", async () => {
      const figures = await overviewOf()
      expect(monthOf(figures, 2)).toMatchObject({ received: 0, paid: 0, net: 0, plan: 5000 })
      expect(monthOf(figures, 3).plan).toBeNull()
      expect(figures.kpis.received.plan).toBe(5000)
    })

    it("every payment order carried out is money out, once", async () => {
      const past = await overviewOf()
      expect([past.kpis.paid.fact, monthOf(past, 5).paid, past.expenseBreakdown.map((row) => [row.category, row.amount])]).toEqual([200, 200, [["rent", 200]]])
      expect(past.kpis.net.fact).toBe(1550 - 200)

      // 70 of tax without a bill; 40 through an order for a bill; 55 for a bill deleted since.
      const now = await overviewOf("", held.year)
      expect([now.kpis.paid.fact, monthOf(now, held.month).paid]).toEqual([70 + 40 + 55, 70 + 40 + 55])
      expect(Object.fromEntries(now.expenseBreakdown.map((row) => [row.category, row.amount]))).toEqual({ rent: 40, "Tax office": 125 })
    })

    it("dollars are figures of their own, a bill in dollars paid without naming the currency among them", async () => {
      const figures = await overviewOf("&currency=USD")
      expect(figures.currency).toBe("USD")
      expect([figures.kpis.received.fact, figures.kpis.paid.fact, figures.kpis.arTotal.amount]).toEqual([500, 100, 80])
      // The plan is in manats.
      expect(figures.kpis.received.plan).toBeNull()
      const payment = await bypass(() => prisma.billPayment.findFirst({ where: { billId: "M-HOSTING" }, select: { currency: true } }))
      expect(payment).toEqual({ currency: "USD" })

      const ar = (await (await receivables(get("/api/finance/receivables?currency=USD"))).json()).data
      expect([ar.currency, ar.total, ar.overdueTotal]).toEqual(["USD", 80, 80])
      const ap = (await (await payables(get("/api/finance/payables/stats"))).json()).data
      expect([ap.currencies, ap.total]).toEqual([["AZN"], 10])
      const { GET: registry } = await import("@/app/api/finance/registry/route")
      expect((await (await registry(get("/api/finance/registry"))).json()).stats.byCurrency.map((row: { currency: string; outgoing: number }) => [row.currency, row.outgoing]))
        .toEqual([["AZN", 365], ["USD", 100]])
    })

    it("a bill due today is in time, on every screen and in its status", async () => {
      const figures = await overviewOf()
      const ap = (await (await payables(get("/api/finance/payables/stats"))).json()).data
      expect([figures.kpis.apTotal, ap.overdueCount, ap.aging[0]]).toEqual([
        { amount: 10, overdueAmount: 0, overdueCount: 0 }, 0, { label: "Current", amount: 10, count: 1 },
      ])
      expect(await bypass(() => prisma.bill.findUnique({ where: { id: "M-DUE-TODAY" }, select: { status: true } }))).toEqual({ status: "pending" })
    })

    it("names no cash balance, and warns of no fund for want of it", async () => {
      const figures = await overviewOf()
      expect(figures.kpis).not.toHaveProperty("cashBalance")
      // What is late is said in its own currency, whichever one is shown.
      expect(figures.alerts.map((alert) => alert.id)).toEqual(["ar-overdue"])
      expect(JSON.stringify(figures.alerts)).toContain("80 $")
    })

    it("the Excel file says what the screen says, a row a currency", async () => {
      const { GET: excel } = await import("@/app/api/finance/dashboard/export/route")
      const { default: ExcelJS } = await import("exceljs")
      const book = new ExcelJS.Workbook()
      await book.xlsx.load(await (await excel(get(`/api/finance/dashboard/export?year=${YEAR}`))).arrayBuffer())
      const rows = (sheet: string) => {
        const found: unknown[][] = []
        book.getWorksheet(sheet)!.eachRow((row, n) => { if (n > 1) found.push((row.values as unknown[]).slice(1)) })
        return found
      }
      const kpi = rows("KPI Summary")
      const actual = (metric: string, currency: string) => kpi.find((row) => row[0] === metric && row[1] === currency)?.[3]
      expect([actual("Received", "AZN"), actual("Received", "USD"), actual("Paid out", "AZN"), actual("Paid out", "USD")]).toEqual([1550, 500, 200, 100])
      expect(kpi.some((row) => String(row[0]).includes("Cash"))).toBe(false)
      const february = rows("Money by Month").find((row) => String(row[0]).startsWith("Feb") && row[1] === "AZN")!
      expect([february[2], february[3]]).toEqual([0, 5000])
      // Only what is still owed: a paid invoice used to stand on this sheet with its old balance.
      expect(rows("AR Outstanding").map((row) => [row[0], row[1]])).toEqual([["M-OWED-USD", "USD"]])
    })

    it("«Record payment» on an invoice's page records what it sends — the way of paying with it", async () => {
      const pay = (await import("@/app/api/v1/invoices/[id]/payments/route")).POST
      await bypass(() => prisma.invoice.create({ data: { id: "M-CASH", organizationId: MONEY, invoiceNumber: "M-CASH", title: "Kassa", status: "sent", totalAmount: 60, balanceDue: 60, issueDate: on(2, 6), currency: "AZN" } }))
      // Exactly the page's body: until 2026-12-15 it said `method`, and the strict route refused every payment.
      const body = invoicePaymentBody({ amount: "60", method: "cash", paymentDate: day(2, 10), reference: "", notes: "" })
      const answer = await pay(post("/api/v1/invoices/M-CASH/payments", body), params("M-CASH"))
      expect(answer.status).toBeLessThan(300)
      const stored = await bypass(() => prisma.invoicePayment.findFirst({ where: { invoiceId: "M-CASH" }, select: { amount: true, paymentMethod: true } }))
      expect({ amount: Number(stored?.amount), method: stored?.paymentMethod }).toEqual({ amount: 60, method: "cash" })
    })

    it("the registry says who paid and for what: the invoice's company, the document by its number", async () => {
      const { GET: registry } = await import("@/app/api/finance/registry/route")
      await bypass(async () => {
        await prisma.company.create({ data: { id: "M-CLIENT", organizationId: MONEY, name: "Bakı Logistika MMC" } })
        await prisma.invoice.create({ data: { id: "M-NAMED", organizationId: MONEY, invoiceNumber: "M-NAMED", title: "Logistika", status: "sent", totalAmount: 120, balanceDue: 120, issueDate: on(2, 6), currency: "AZN", companyId: "M-CLIENT" } })
        // A row as written before 2026-12-15: «Unknown» for an invoice that named no recipient.
        await prisma.paymentRegistryEntry.updateMany({ where: { organizationId: MONEY, invoiceId: "M-FEB" }, data: { counterpartyName: "Unknown" } })
      })
      const pay = (await import("@/app/api/v1/invoices/[id]/payments/route")).POST
      expect((await pay(post("/api/v1/invoices/M-NAMED/payments", { amount: 120, paymentDate: day(2, 9) }), params("M-NAMED"))).status).toBeLessThan(300)
      const stored = await bypass(() => prisma.paymentRegistryEntry.findFirst({ where: { organizationId: MONEY, invoiceId: "M-NAMED" }, select: { counterpartyName: true } }))
      expect(stored).toEqual({ counterpartyName: "Bakı Logistika MMC" })

      const rows: Array<{ invoiceId: string | null; billId: string | null; sourceType: string; counterpartyName: string; about: { kind: string; number: string } | null }> =
        (await (await registry(get("/api/finance/registry?limit=100"))).json()).data
      expect(rows.find((row) => row.invoiceId === "M-NAMED")).toMatchObject({ counterpartyName: "Bakı Logistika MMC", about: { kind: "invoice", number: "M-NAMED" } })
      expect(rows.find((row) => row.invoiceId === "M-FEB")).toMatchObject({ counterpartyName: "—", about: { kind: "invoice", number: "M-FEB" } })
      expect(rows.find((row) => row.billId === "M-RENT" && row.sourceType === "bill_payment")).toMatchObject({ about: { kind: "bill", number: "M-RENT" } })
      expect(rows.find((row) => row.sourceType === "payment_order" && row.billId === null)).toMatchObject({ about: { kind: "order", number: "PO-TAX" } })
    })

  })
})

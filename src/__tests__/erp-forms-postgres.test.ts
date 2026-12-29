/**
 * «Баланс и прибыль за год» on a real Postgres (ERP card 047o; rules D-16.1–D-16.8): the lines of the official forms from the entries of documents, both sides of the balance equal, the year
 * before the books typed by a person, the capital put in by an «Операция», the steps before the report is ready, the sheet and the file.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { balanceTotals, natureRows, netOf, unevenBy, usualMonth, type FormsView } from "@/lib/erp/forms"
import type { MonthProgress } from "@/lib/erp/month-close-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_forms_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "erp-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const WAREHOUSE = "http://localhost:3000/api/v1/warehouse"
const ORG = "erp-forms-tenant"
const OTHER = "erp-forms-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/** An account number with the check sum a bank gives it. */
function iban(bank: string, account: string): string {
  const digits = `${bank}${account.padStart(20, "0")}AZ00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  let left = 0
  for (const digit of digits) left = (left * 10 + Number(digit)) % 97
  return `AZ${String(98 - left).padStart(2, "0")}${bank}${account.padStart(20, "0")}`
}

describe.skipIf(!databaseUrl)("the balance sheet and the profit report in the official form, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let profit!: typeof import("@/app/api/v1/accounting/profit/route")
  let forms!: typeof import("@/app/api/v1/accounting/reports/forms/route")
  let paper!: typeof import("@/app/api/v1/accounting/reports/forms/paper/route")
  let file!: typeof import("@/app/api/v1/accounting/reports/forms/export/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (who: string, orgId = ORG, role = who === "admin" ? "admin" : "sales") => {
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: await answer.json() }
  }
  const good = <T>(answer: { status: number; body: { data: T } }): T => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const code = (answer: { status: number; body: { code?: string } }) => [answer.status, answer.body.code]

  const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
  let count = 0
  /** Every case has books of its own: a firm, a warehouse, a supplier, a carrier and a buyer. */
  const firm = async () => {
    const n = ++count, entity = `firm-${n}`, warehouse = `main-${n}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: warehouse, code: `00-${String(n).padStart(6, "0")}`, name: `Anbar ${n}` } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: `F${n}`, name: `Firma ${n}`, prefix: `${String.fromCharCode(65 + (n % 26))}${n % 10}`, voen: String(1300000000 + n) } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      for (const [id, name] of [["party", "Tedarikçi"], ["carrier", "Daşıyıcı"], ["buyer", "Alıcı"]]) await prisma.company.create({ data: { organizationId: ORG, id: `${id}-${n}`, name: `${name} ${n}` } })
    })
    const x = { n, entity, warehouse, party: `party-${n}`, carrier: `carrier-${n}`, buyer: `buyer-${n}` }
    const agree = async (kind: string, counterpartyId: string) => good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId, number: `K-${++count}` })))).contract.id
    const bank = good<{ account: { id: string } }>(await call(accounts.POST(req(`${ACCOUNTING}/bank-accounts`, "POST", { legalEntityId: entity, bankName: `Bank ${n}`, accountNumber: iban("AIIB", String(n + 8000)), currency: "AZN" })))).account.id
    return { ...x, contract: await agree("supplier", x.party), haul: await agree("supplier", x.carrier), sales: await agree("customer", x.buyer), bank }
  }
  type Firm = Awaited<ReturnType<typeof firm>>
  const item = async (name: string, erpKind = "goods") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 0, currency: "AZN" } }))
    return id
  }
  const moment = (day: string) => (day.includes("T") ? day : `${day}T10:00:00`)
  const bring = async (x: Firm, lines: { itemId: string; quantity: string; price: string }[], day: string, more: object = {}) => good<{ document: { id: string; updatedAt: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.party, contractId: x.contract, priceMode: "in_sum", date: moment(day), post: true, lines: lines.map((line) => ({ vatRate: "none", ...line })), ...more,
  }), ctx({ kind: "receipt" })))).document.id
  const sell = async (x: Firm, itemId: string, quantity: string, day: string, price = "200", vatRate = "none") => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.buyer, contractId: x.sales, priceMode: "in_sum", date: moment(day), post: true, lines: [{ itemId, quantity, price, vatRate }],
  }), ctx({ kind: "sale" })))).document.id
  /** «Операция» by hand: Дт, Кт, the sum and the article of the expense. */
  const byHand = async (x: Firm, day: string, debit: string, credit: string, amount: string, article = "") => good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", {
    legalEntityId: x.entity, date: moment(day), content: "Xərc", lines: [{ debit, credit, amount, debitAbout: article ? [{ kind: "costItems", id: article, text: "" }] : [], creditAbout: [] }],
  })))).operation.id
  const say = (x: Firm, body: object) => call(profit.POST(req(`${ACCOUNTING}/profit`, "POST", { legalEntityId: x.entity, ...body })))
  const begin = async (x: Firm, month: string, more: object = {}) => good(await say(x, { action: "begin", month, rate: "20", retained: "342", ...more }))
  const article = async (name: string) => { const id = `article-${++count}`; await rls.runWithRlsBypass(() => prisma.erpCostItem.create({ data: { organizationId: ORG, id, name: `${name} ${count}` } })); return id }
  const FORMS = `${ACCOUNTING}/reports/forms`
  const at = (x: Firm, month: string) => `organization=${x.entity}&month=${month}`
  const view = async (x: Firm, month: string) => good<{ view: FormsView }>(await call(forms.GET(req(`${FORMS}?${at(x, month)}`)))).view
  const write = (x: Firm, body: object) => call(forms.POST(req(FORMS, "POST", { legalEntityId: x.entity, ...body })))
  /** The lines that have something. */
  const said = (sums: Readonly<Record<string, string>> | null) => sums && Object.fromEntries(Object.entries(sums).filter(([, sum]) => Number(sum) !== 0))
  const close = async (x: Firm, of: string) => { for (let turn = 0; turn < 60; turn += 1) if (good<MonthProgress>(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "close", legalEntityId: x.entity, month: of })))).closed) return }

  beforeAll(async () => {
    runtime = mkdtempSync(path.join(homedir(), ".erp-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".erp-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(databaseUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'erp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    schemaFolder = mkdtempSync(path.join(tmpdir(), "erp-schema-"))
    const schema = path.join(schemaFolder, "schema.prisma")
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((one) => !/Unsupported\("vector/.test(one)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb, DIRECT_URL: scratch!.adminDb })
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `DROP TABLE ${ERP_BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${erpMigrations()}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    accounts = await import("@/app/api/v1/accounting/bank-accounts/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    profit = await import("@/app/api/v1/accounting/profit/route")
    forms = await import("@/app/api/v1/accounting/reports/forms/route")
    paper = await import("@/app/api/v1/accounting/reports/forms/paper/route")
    file = await import("@/app/api/v1/accounting/reports/forms/export/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "accountant", "sales"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date("2024-01-01T00:00:00Z"), updatedById: `admin-${ORG}` } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => { as("admin") })

  it("u4-D-16.1 u4-D-16.2 u4-D-16.3 u4-D-16.6 u4-D-16.7: every balance finds its line, both sides are equal before the closing and after it, and the expenses by nature are the same expenses", async () => {
    const x = await firm(), chair = await item("Stul"), wages = await article("Əmək haqqı"), rent = await article("İcarə")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2026-10-05")
    await sell(x, chair, "6", "2026-10-10")
    await sell(x, chair, "1", "2026-10-11", "236", "18")
    await byHand(x, "2026-10-31", "721.04", "533.01", "150", wages)
    await byHand(x, "2026-10-31", "721.04", "112.01.3", "30", rent)
    await byHand(x, "2026-10-20", "731.10", "531.01", "50")
    await byHand(x, "2026-10-21", "531.01", "611.10", "20")
    await begin(x, "2026-10")
    const open = await view(x, "2026-10")
    // 20 chairs less 7 — 1 300; the wear lowers its own line; the VAT inside the sale is nobody's income, and it is owed to the budget.
    expect(said(open.balance.now)).toEqual({ "11": "-30.00", "20": "1300.00", "21": "1436.00", "34": "490.00", "53": "2180.00", "54": "36.00" })
    expect([unevenBy(open.balance.now!), balanceTotals(open.balance.now!)]).toEqual(["0.00", { assets: "2706.00", own: "490.00", debts: "2216.00", sources: "2706.00" }])
    expect(said(open.profit.now)).toEqual({ "60": "1400.00", "61": "20.00", "70": "-700.00", "72": "-180.00", "73": "-50.00" })
    // What has not been carried away yet stands with the capital as the result of the year; a line is told by its accounts.
    expect(open.parts.balance["34"].map((one) => [one.account, one.sum])).toEqual([["result", "490.00"]])
    expect(open.parts.balance["53"].map((one) => [one.account, one.sum])).toEqual([["531", "2030.00"], ["533", "150.00"]])
    expect(open.parts.profit["70"]).toEqual([{ account: "701", name: "Satışın maya dəyəri üzrə xərclər", sum: "-700.00" }])
    expect([open.begins, open.closing, open.steps, open.waiting, open.stray]).toEqual(["2026-10", "open", ["month", "before", "earlier", "details"], 0, []])
    // The part of the year before the books is said: only then the expenses of the whole year are told by nature.
    good(await write(x, { action: "earlier", month: "2026-10", profit: {}, nature: {} }))
    const known = await view(x, "2026-10")
    expect(said(known.nature.now)).toEqual({ materials: "700.00", staff: "150.00", wear: "30.00", other: "50.00" })
    expect(natureRows(known.nature).find((row) => row.key === "expenses")!.now).toBe("930.00")

    // The closing carries the profit to 801 and counts the tax: 490 less 98. The year has earned the same, now after the tax.
    await close(x, "2026-10")
    const closed = await view(x, "2026-10")
    expect([closed.closing, closed.steps]).toEqual(["done", ["before", "details"]])
    expect([said(closed.profit.now), netOf(closed.profit.now!)]).toEqual([{ "60": "1400.00", "61": "20.00", "70": "-700.00", "72": "-180.00", "73": "-50.00", "90": "-98.00" }, "392.00"])
    expect([closed.balance.now!["34"], closed.balance.now!["52"], unevenBy(closed.balance.now!)]).toEqual(["392.00", "98.00", "0.00"])
    // A tax paid too much is ours, and a buyer who has paid too much is owed to: neither lowers the other side.
    const money = (kind: "bank_in" | "bank_out", body: object) => call(payments.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: x.entity, bankAccountId: x.bank, post: true, ...body }), ctx({ kind })))
    good(await money("bank_out", { date: moment("2026-11-05"), operation: "tax", amount: "500", costAccount: "521.04.1", lines: [{ amount: "500" }] }))
    good(await money("bank_in", { date: moment("2026-11-06"), operation: "customer_payment", counterpartyId: x.buyer, lines: [{ amount: "2000", contractId: x.sales, vatRate: "none", vatKind: "exempt", repay: "auto" }] }))
    const later = await view(x, "2026-11")
    expect([later.balance.now!["21"], later.balance.now!["22"], later.balance.now!["24"], later.balance.now!["52"], unevenBy(later.balance.now!), later.closing]).toEqual(["0.00", "1500.00", "402.00", "0.00", "0.00", "open"])
    expect(Number(later.balance.now!["54"])).toBeGreaterThanOrEqual(564)
  })

  it("u4-D-16.2 u4-D-16.4: the year before is taken from the books when they have it, and what a closing carries of it is no turnover of this one", async () => {
    const x = await firm(), chair = await item("Stul")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2025-01-05")
    await sell(x, chair, "5", "2025-12-10")
    await sell(x, chair, "10", "2026-01-15")
    await begin(x, "2026-02")
    await close(x, "2026-02")
    const seen = await view(x, "2026-02")
    // February carried December of 2025 straight to 342: the sales of 2026 are 2 000 all the same.
    expect([said(seen.profit.now), said(seen.balance.before), unevenBy(seen.balance.before!)]).toEqual([{ "60": "2000.00", "70": "-1000.00", "90": "-200.00" }, { "20": "1500.00", "21": "1000.00", "34": "500.00", "53": "2000.00" }, "0.00"])
    // Two months stand beside the same two months; the whole year beside the whole.
    expect([said(seen.profit.before), said((await view(x, "2026-12")).profit.before)]).toEqual([{}, { "60": "1000.00", "70": "-500.00" }])
    expect([seen.own, seen.steps]).toEqual([{ balance: true, profit: true, thisYear: true }, ["details"]])
    expect(code(await write(x, { action: "before", month: "2026-02", balance: {} }))).toEqual([409, "FORM_OWN"])
    expect(code(await write(x, { action: "earlier", month: "2026-02", profit: {} }))).toEqual([409, "FORM_OWN"])
  })

  it("u4-D-16.4 u4-D-16.5 u4-D-16.6: the years before the books are typed, a balance that does not agree is refused, and the capital is written once", async () => {
    const x = await firm(), chair = await item("Stul")
    // The books begin with the balances of 30 June: goods for 5 000 and nothing owed.
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/opening`, "POST", { comment: "", legalEntityId: x.entity, date: "2026-06-30T23:59:59", post: true, lines: [{ itemId: chair, warehouseId: x.warehouse, quantity: "50", cost: "5000" }] }), ctx({ kind: "opening" }))))
    await sell(x, chair, "10", "2026-07-10")
    const open = await view(x, "2026-12")
    expect([open.capital, open.steps, unevenBy(open.balance.now!)]).toEqual([{ sum: "5000.00", day: "2026-06-30" }, ["month", "capital", "before", "earlier", "details"], "5000.00"])

    const key = "capital-key-1"
    expect(code(await write(x, { action: "capital", month: "2026-12", sum: "4999.00", nominal: "1000", key }))).toEqual([409, "FORM_MOVED"])
    good(await write(x, { action: "capital", month: "2026-12", sum: "5000.00", nominal: "1000", key }))
    const put = await view(x, "2026-12")
    expect([put.capital, put.balance.now!["30"], put.balance.now!["34"], unevenBy(put.balance.now!), put.steps]).toEqual([null, "1000.00", "5000.00", "0.00", ["month", "before", "earlier", "details"]])
    expect(code(await write(x, { action: "capital", month: "2026-12", sum: "5000.00", nominal: "1000", key: "capital-key-2" }))).toEqual([409, "FORM_MOVED"])

    // Last year: by how much its sides differ is said, and nothing of it is kept.
    const refused = await write(x, { action: "before", month: "2026-12", balance: { "20": "3000", "30": "1000", "34": "1500" }, profit: { "60": "9000" } })
    expect([refused.status, refused.body]).toMatchObject([400, { code: "FORM_UNEVEN", by: "500.00" }])
    expect((await view(x, "2026-12")).typed.before).toBeNull()
    good(await write(x, { action: "before", month: "2026-12", balance: { "20": "3000", "30": "1000", "34": "2000" }, profit: { "60": "9000", "70": "6000", "90": "600" } }))
    good(await write(x, { action: "earlier", month: "2026-12", profit: { "60": "4000", "70": "3000", "72": "500" }, nature: { materials: "3000", staff: "500" } }))
    const whole = await view(x, "2026-12")
    // An expense is written as it is spoken of and taken off the profit; half a year typed and half a year of the books are one year.
    expect([said(whole.profit.now), said(whole.profit.before), netOf(whole.profit.before!)]).toEqual([{ "60": "6000.00", "70": "-4000.00", "72": "-500.00" }, { "60": "9000.00", "70": "-6000.00", "90": "-600.00" }, "2400.00"])
    expect([said(whole.balance.before), said(whole.nature.now), whole.nature.before, whole.steps]).toEqual([{ "20": "3000.00", "30": "1000.00", "34": "2000.00" }, { materials: "4000.00", staff: "500.00" }, null, ["month", "details"]])
    // Beside a part of the year the whole of the last one says nothing.
    expect((await view(x, "2026-11")).profit.before).toBeNull()

    good(await write(x, { action: "details", activity: "Mebel ticarəti", ownership: "Xüsusi", email: "" }))
    await rls.runWithRlsBypass(() => prisma.erpLegalEntity.update({ where: { organizationId_id: { organizationId: ORG, id: x.entity } }, data: { address: "Bakı" } }))
    expect((await view(x, "2026-12")).head).toMatchObject({ activity: "Mebel ticarəti", ownership: "Xüsusi", address: "Bakı", director: "" })
  })

  it("u4-D-16.8: the sheet is a PDF, the file has both reports, and neither is for a person who does not see what things cost or for another organization", async () => {
    const x = await firm(), chair = await item("Stul")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2026-10-05")
    await sell(x, chair, "6", "2026-10-10")
    for (const form of ["balance", "profit"]) {
      const sheet = await paper.GET(req(`${FORMS}/paper?${at(x, "2026-12")}&form=${form}`))
      const bytes = Buffer.from(await sheet.arrayBuffer())
      expect([sheet.status, sheet.headers.get("content-type"), bytes.subarray(0, 5).toString(), bytes.length > 20_000]).toEqual([200, "application/pdf", "%PDF-", true])
    }
    const book = await file.GET(req(`${FORMS}/export?${at(x, "2026-12")}`))
    expect(book.status).toBe(200)
    const { default: ExcelJS } = await import("exceljs")
    const read = new ExcelJS.Workbook()
    await read.xlsx.load(await book.arrayBuffer())
    expect(read.worksheets).toHaveLength(3)
    const cells = read.worksheets.map((sheet) => { const all: unknown[][] = []; sheet.eachRow((row) => all.push((row.values as unknown[]).slice(1))); return all })
    expect(cells[0].find((row) => row[0] === "20")).toEqual(["20", "Ehtiyatlar", 1400, ""])
    expect(cells[1].find((row) => row[0] === "60")!.slice(0, 3)).toEqual(["60", "Əsas əməliyyat gəlirləri", 1200])
    as("storekeeper")
    expect([(await forms.GET(req(`${FORMS}?${at(x, "2026-12")}`))).status, (await paper.GET(req(`${FORMS}/paper?${at(x, "2026-12")}`))).status, (await file.GET(req(`${FORMS}/export?${at(x, "2026-12")}`))).status, (await write(x, { action: "details", activity: "a", ownership: "b", email: "" })).status]).toEqual([403, 403, 403, 403])
    as("admin", OTHER)
    expect([(await forms.GET(req(`${FORMS}?${at(x, "2026-12")}`))).status, (await write(x, { action: "details", activity: "a", ownership: "b", email: "" })).status]).toEqual([404, 404])
    as("admin")
    expect(code(await call(forms.GET(req(`${FORMS}?${at(x, "2096-01")}`))))).toEqual([400, "INVALID"])
    expect([usualMonth("2027-02-10"), usualMonth("2026-12-29"), usualMonth("2027-05-01")]).toEqual(["2026-12", "2026-12", "2027-05"])
  })
})

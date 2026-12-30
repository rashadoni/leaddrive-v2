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
import { balanceRows, balanceTotals, natureRows, netOf, profitByNatureRows, profitRows, unevenBy, usualMonth, type FormRow, type FormsView } from "@/lib/erp/forms"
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
  type Side = { party?: string; contract?: string; employee?: string }
  const about = ({ party, contract, employee }: Side = {}) => [...(party ? [{ kind: "counterparties", id: party, text: "" }] : []), ...(contract ? [{ kind: "contracts", id: contract, text: "" }] : []), ...(employee ? [{ kind: "employees", id: employee, text: "" }] : [])]
  /** «Операция» of many entries: Дт, Кт, the sum and whom each side is with. */
  const post = async (x: Firm, date: string, lines: [string, string, number | string, Side?, Side?][]) => good<{ operation: { id: string; updatedAt: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", {
    legalEntityId: x.entity, date: moment(date), content: "Yazılış", lines: lines.map(([debit, credit, amount, from, to]) => ({ debit, credit, amount: String(amount), debitAbout: about(from), creditAbout: about(to) })),
  })))).operation
  const pick = (rows: readonly FormRow[], side: "now" | "before") => Object.fromEntries(rows.filter((row) => Number(row[side]) !== 0 && row[side] !== null).map((row) => [row.key, Number(row[side])]))
  const written = () => rls.runWithTenant(ORG, async () => [await prisma.erpPosting.count(), await prisma.erpDocument.count(), await prisma.accEntry.count(), await prisma.erpFormFigure.count()])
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
    expect(said(known.nature.now)).toEqual({ materials: "700.00", staff: "150.00", wear: "30.00" })
    expect(natureRows(known.nature).find((row) => row.key === "expenses")!.now).toBe("880.00")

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
    expect(read.worksheets).toHaveLength(4)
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

  /** A made-up trading company from its first entries: the balances of 31 December 2024 and everything that happened in two years. Not one figure of the reports is written here. */
  const trader = async () => {
    const x = await firm()
    await post(x, "2024-12-31T23:59:59", [
      ["111.03", "000", 26000], ["205.01", "000", 30000], ["211.01", "000", 10000], ["223.01", "000", 3000], ["243.01", "000", 3000],
      ["000", "401.01", 16000], ["000", "501.01", 4000], ["000", "521.04.1", 3000], ["000", "531.01", 15000], ["000", "543.01", 3000], ["000", "301.09", 20000], ["000", "343", 11000],
    ])
    await post(x, "2025-06-30", [
      ["211.01", "601.01.1", 250000], ["223.01", "611.10", 3000], ["205.01", "531.01", 155000], ["701.01", "205.01", 150000], ["721.04", "533.01", 36000], ["721.04", "522.02", 6000], ["721.04", "112.01.3", 6000],
      ["711.05", "531.01", 25000], ["731.10", "223.01", 3000], ["751.01", "223.01", 2000], ["223.01", "211.01", 248000], ["531.01", "223.01", 175000], ["533.01", "223.01", 36000], ["521.04.1", "223.01", 3000], ["522.02", "223.01", 6000],
      ["401.01", "501.01", 4000], ["501.01", "223.01", 4000],
    ])
    await post(x, "2025-12-31T23:59:59", [["901", "521.04.1", 5000]])
    await post(x, "2026-01-01T00:00:00", [["211.01", "601.01.1", 100000]])
    await post(x, "2026-12-31T23:59:58", [
      ["211.01", "601.01.1", 200000], ["223.01", "611.10", 5000], ["205.01", "531.01", 190000], ["701.01", "205.01", 180000], ["721.04", "533.01", 43000], ["721.04", "522.02", 7000], ["721.04", "112.01.3", 8000], ["111.03", "531.01", 13000],
      ["711.05", "531.01", 30000], ["731.10", "223.01", 4000], ["751.01", "223.01", 3000], ["901", "521.04.1", 6000], ["223.01", "211.01", 294000], ["531.01", "223.01", 228000], ["533.01", "223.01", 43000], ["522.02", "223.01", 7000], ["521.04.1", "223.01", 4000],
      ["243.01", "223.01", 2000], ["401.01", "501.01", 5000], ["223.01", "401.01", 3000], ["501.01", "223.01", 4000],
    ])
    return x
  }
  const BALANCE = {
    now: { "11": 25000, t1: 25000, "20": 45000, "21": 18000, "22": 32000, "24": 5000, t2: 100000, tA: 125000, "30": 20000, "34": 55000, t3: 75000, "40": 10000, t4: 10000, "50": 5000, "52": 7000, "53": 25000, "54": 3000, t5: 40000, tL: 50000, tP: 125000 },
    before: { "11": 20000, t1: 20000, "20": 35000, "21": 12000, "22": 25000, "24": 3000, t2: 75000, tA: 95000, "30": 20000, "34": 31000, t3: 51000, "40": 12000, t4: 12000, "50": 4000, "52": 5000, "53": 20000, "54": 3000, t5: 32000, tL: 44000, tP: 95000 },
  }
  const NATURE = {
    now: { "60": 300000, "61": 5000, materials: -180000, staff: -50000, wear: -8000, other: -30000, "73": -4000, operating: 33000, "63": -3000, beforeTax: 30000, "90": -6000, net: 24000, owners: 24000, comprehensive: 24000, ownersAll: 24000 },
    before: { "60": 250000, "61": 3000, materials: -150000, staff: -42000, wear: -6000, other: -25000, "73": -3000, operating: 27000, "63": -2000, beforeTax: 25000, "90": -5000, net: 20000, owners: 20000, comprehensive: 20000, ownersAll: 20000 },
  }

  it("u4-D-16.1 u4-D-16.2 u4-D-16.3 u4-D-16.7 u4-D-16.8: the example of the accountant, line by line for both years, from entries to the screen, the PDF and the Excel", async () => {
    const x = await trader()
    const seen = await view(x, "2026-12")
    expect(pick(balanceRows(seen.balance), "now")).toEqual(BALANCE.now)
    expect(pick(balanceRows(seen.balance), "before")).toEqual(BALANCE.before)
    expect([unevenBy(seen.balance.now!), unevenBy(seen.balance.before!)]).toEqual(["0.00", "0.00"])
    expect(pick(profitByNatureRows(seen.profit, seen.nature), "now")).toEqual(NATURE.now)
    expect(pick(profitByNatureRows(seen.profit, seen.nature), "before")).toEqual(NATURE.before)
    // The two ways of showing the expenses have one net profit; «Sair əməliyyat xərcləri» are in neither twice.
    for (const [side, spent, net] of [["now", 268000, 24000], ["before", 223000, 20000]] as const) {
      const byFunction = pick(profitRows(seen.profit), side)
      expect([byFunction.net, -(byFunction["70"] + byFunction["71"] + byFunction["72"]), pick(natureRows(seen.nature), side).expenses]).toEqual([net, spent, spent])
    }

    // Looked at again, printed and exported: the same answer, and nothing new in the books.
    const books = await written()
    expect(await view(x, "2026-12")).toEqual(seen)
    const file_ = await file.GET(req(`${FORMS}/export?${at(x, "2026-12")}`))
    const { default: ExcelJS } = await import("exceljs")
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await file_.arrayBuffer())
    const cells = book.worksheets.map((sheet) => { const all: unknown[][] = []; sheet.eachRow((row) => all.push((row.values as unknown[]).slice(1))); return all })
    const same = (sheet: unknown[][], rows: readonly FormRow[]) => expect(sheet.slice(1, rows.length + 1).map((row) => [row[2], row[3]])).toEqual(rows.map((row) => [row.now === null ? "" : Number(row.now), row.before === null ? "" : Number(row.before)]))
    same(cells[0], balanceRows(seen.balance)); same(cells[1], profitRows(seen.profit)); same(cells[2], natureRows(seen.nature)); same(cells[3], profitByNatureRows(seen.profit, seen.nature))
    Object.assign(globalThis, { DOMMatrix: globalThis.DOMMatrix ?? class {}, Path2D: globalThis.Path2D ?? class {} })
    const pdfjs = await import(/* @vite-ignore */ path.resolve("public/vendor/pdfjs/pdf.min.mjs"))
    pdfjs.GlobalWorkerOptions.workerSrc = path.resolve("public/vendor/pdfjs/pdf.worker.min.mjs")
    const said_ = async (form: string) => {
      const sheet = await paper.GET(req(`${FORMS}/paper?${at(x, "2026-12")}&${form}`))
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(await sheet.arrayBuffer()), isEvalSupported: false }).promise
      let all = ""
      for (let page = 1; page <= pdf.numPages; page += 1) all += (await (await pdf.getPage(page)).getTextContent()).items.map((one: { str: string }) => one.str).join("|").replace(/\u00a0/g, " ")
      return all
    }
    const [balance, natural] = [await said_("form=balance"), await said_("form=profit&by=nature")]
    expect(balance.split("125 000,00")).toHaveLength(3)
    expect(balance.split("95 000,00")).toHaveLength(3)
    for (const figure of ["(180 000,00)", "(150 000,00)", "(30 000,00)", "(4 000,00)", "33 000,00", "27 000,00", "24 000,00", "20 000,00"]) expect(natural, figure).toContain(figure)
    // The month is not closed and the head is empty: the sheet says it is not final.
    expect([balance, natural].every((sheet) => sheet.includes("İLKİN VARİANT"))).toBe(true)
    expect(await written()).toEqual(books)
  })

  it("u4-D-16.3: line 34 is the same whether none, a part or the whole of the profit is on 341; a loss and a dividend lower it, and a closing leaves the report of its year alone", async () => {
    const x = await trader(), before = await view(x, "2025-12")
    const stand = async () => { const seen = await view(x, "2026-12"); return [seen.balance.now!["34"], unevenBy(seen.balance.now!), netOf(seen.profit.now!), seen.profit.now!["60"], seen.nature.now!.materials] }
    const right = ["55000.00", "0.00", "24000.00", "300000.00", "180000.00"]
    expect(await stand()).toEqual(right)
    await post(x, "2026-12-31T23:59:59", [["801", "341", 10000]])
    expect(await stand()).toEqual(right)
    await post(x, "2026-12-31T23:59:59", [["801", "341", 14000], ["601.01.1", "801", 300000], ["801", "701.01", 180000], ["801", "721.04", 58000], ["801", "711.05", 30000], ["611.10", "801", 5000], ["801", "731.10", 4000], ["801", "751.01", 3000], ["801", "901", 6000]])
    expect(await stand()).toEqual(right)
    await post(x, "2027-01-01T00:00:00", [["341", "343", 24000]])
    expect(await stand()).toEqual(right)
    // The closing of 2026 has changed nothing in the report of 2025.
    const after = await view(x, "2025-12")
    expect([after.balance.now, after.profit.now, after.nature.now]).toEqual([before.balance.now, before.profit.now, before.nature.now])

    const loss = await firm()
    await post(loss, "2025-12-31T23:59:59", [["223.01", "000", 51000], ["000", "301.09", 20000], ["000", "343", 31000]])
    await post(loss, "2026-05-10", [["721.04", "223.01", 4000], ["343", "534", 2000], ["534", "223.01", 500], ["343", "342", 700], ["342", "343", 700]])
    const seen = await view(loss, "2026-12")
    expect([seen.balance.now!["34"], seen.balance.now!["53"], netOf(seen.profit.now!), said(seen.profit.now), unevenBy(seen.balance.now!)]).toEqual(["25000.00", "1500.00", "-4000.00", { "72": "-4000.00" }, "0.00"])
    await post(loss, "2026-12-31", [["801", "721.04", 4000], ["341", "801", 4000]])
    expect([(await view(loss, "2026-12")).balance.now!["34"], netOf((await view(loss, "2026-12")).profit.now!)]).toEqual(["25000.00", "-4000.00"])
  })

  it("u4-D-16.1: one buyer's advance does not pay another's debt, nor one contract another; what nobody is named for goes against the debt", async () => {
    const x = await firm(), other = `other-${x.n}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: other, name: `Alıcı B ${x.n}` } }))
    await post(x, "2026-10-05", [["211.01", "601.01.1", 5000, { party: x.buyer, contract: x.sales }]])
    await post(x, "2026-10-06", [["223.01", "211.01", 2000, {}, { party: other }]])
    const two = await view(x, "2026-12")
    expect([two.balance.now!["21"], two.balance.now!["54"], unevenBy(two.balance.now!)]).toEqual(["5000.00", "2000.00", "0.00"])
    expect([two.parts.balance["21"], two.parts.balance["54"]].map((parts) => parts.map((one) => [one.account, one.sum]))).toEqual([[["211", "5000.00"]], [["211", "2000.00"]]])
    // The same buyer pays by a line that names no contract, then by one that names nobody: both close what is owed.
    await post(x, "2026-10-07", [["223.01", "211.01", 1000, {}, { party: x.buyer }], ["223.01", "211.01", 500]])
    const less = await view(x, "2026-12")
    expect([less.balance.now!["21"], less.balance.now!["54"]]).toEqual(["3500.00", "2000.00"])
    await rls.runWithTenant(ORG, () => prisma.erpPerson.createMany({ data: ["Əli", "Vəli"].map((name) => ({ organizationId: ORG, id: `${name}-${x.n}`, name: `${name} ${x.n}` })) }))
    // Money with one employee and what is owed to another; a supplier paid too much beside one who waits.
    await post(x, "2026-10-08", [["244.01", "223.01", 300, { employee: `Əli-${x.n}` }], ["721.05", "244.01", 120, {}, { employee: `Vəli-${x.n}` }], ["531.01", "223.01", 400, { party: x.party }], ["205.01", "531.01", 900, {}, { party: x.carrier }]])
    const all = await view(x, "2026-12")
    expect([all.balance.now!["24"], all.balance.now!["53"], all.balance.now!["54"], unevenBy(all.balance.now!)]).toEqual(["700.00", "900.00", "2120.00", "0.00"])
  })

  it("u4-D-16.1: what a supplier holds above his bills is an advance until a person says it is asked back; then it is his debt, from that month on, and the total stays", async () => {
    const x = await firm()
    await post(x, "2026-10-08", [["531.01", "223.01", 400, { party: x.party }], ["205.01", "531.01", 900, {}, { party: x.carrier }]])
    const told = async (month: string) => { const { balance: { now }, prepaid } = await view(x, month); return [now!["21"], now!["24"], now!["53"], balanceTotals(now!).assets, prepaid.map((one) => [one.counterpartyId, one.sum, one.refund])] }
    const [advance, refund] = [["0.00", "400.00", "900.00", "900.00", [[x.party, "400.00", false]]], ["400.00", "0.00", "900.00", "900.00", [[x.party, "400.00", true]]]]
    expect(await told("2026-11")).toEqual(advance)
    const { contractId } = (await view(x, "2026-11")).prepaid[0], say = (month: string, back: boolean, counterpartyId = x.party) => write(x, { action: "refund", month, counterpartyId, contractId, back })
    good(await say("2026-11", true))
    expect([await told("2026-10"), await told("2026-11"), await told("2026-12")]).toEqual([advance, refund, refund])
    // Said again, it changes nothing; taken back from December, November keeps what was said of it.
    good(await say("2026-12", true)); good(await say("2026-12", false))
    expect([await told("2026-11"), await told("2026-12")]).toEqual([refund, advance])
    good(await say("2026-10", true)); expect([await told("2026-10"), await told("2026-12")]).toEqual([refund, refund])
    // Of whom nothing is held nothing is said; who only looks says nothing.
    expect(code(await say("2026-12", true, x.carrier))).toEqual([409, "FORM_MOVED"])
  })

  it("u4-D-16.1 u4-D-16.2: the VAT is not set off by the report, a sale without its VAT is counted once, and VAT that is not given back is in the goods", async () => {
    const x = await firm(), lines = async () => { const now = (await view(x, "2026-12")).balance.now!; return [now["24"], now["52"], now["54"]] }
    await post(x, "2026-10-05", [["241.03", "223.01", 3000], ["223.01", "521.02", 5000]])
    expect(await lines()).toEqual(["3000.00", "5000.00", "0.00"])
    await post(x, "2026-10-31", [["521.02", "241.03", 3000]])
    expect(await lines()).toEqual(["0.00", "2000.00", "0.00"])
    const [withVat, without] = [await firm(), await firm()], chair = await item("Stul")
    await bring(withVat, [{ itemId: chair, quantity: "1", price: "10" }], "2026-10-01")
    await sell(withVat, chair, "1", "2026-10-05", "11800", "18")
    await post(without, "2026-10-05", [["211.01", "601.01.1", 10000], ["211.01", "521.02", 1800]])
    const [a, b] = [await view(withVat, "2026-12"), await view(without, "2026-12")]
    expect([a.profit.now!["60"], b.profit.now!["60"], a.profit.now!["70"], a.balance.now!["21"]]).toEqual(["10000.00", "10000.00", "-10.00", "11800.00"])
    // Its VAT waits with the other debts until the money comes: a third of the sale is paid, and a third of the VAT is owed to the budget.
    expect([a.balance.now!["54"], a.balance.now!["52"], unevenBy(a.balance.now!)]).toEqual(["1800.00", "0.00", "0.00"])
    good(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_in`, "POST", { legalEntityId: withVat.entity, bankAccountId: withVat.bank, post: true, date: moment("2026-11-06"), operation: "customer_payment", counterpartyId: withVat.buyer, vatDue: true, lines: [{ amount: "3933.33", contractId: withVat.sales, vatRate: "18", vatKind: "vat18", repay: "auto" }] }), ctx({ kind: "bank_in" }))))
    const paid = (await view(withVat, "2026-12")).balance.now!
    expect([paid["54"], paid["52"], paid["21"], paid["22"], unevenBy(paid)]).toEqual(["1200.00", "600.00", "7866.67", "3933.33", "0.00"])

    const z = await firm()
    await bring(z, [{ itemId: chair, quantity: "1", price: "1000" }], "2026-10-05", { priceMode: "on_top", vatInCost: true, lines: [{ itemId: chair, quantity: "1", price: "1000", vatRate: "18" }] })
    const kept = await view(z, "2026-12")
    expect([kept.balance.now!["20"], kept.balance.now!["24"], said(kept.profit.now)]).toEqual(["1180.00", "0.00", {}])
  })

  it("u4-D-16.2: an expense that does not lower the tax stays in the report; rates and a bank's fee are not among the interest", async () => {
    const x = await firm()
    await post(x, "2026-10-05", [["223.01", "601.01.1", 100000], ["721.04", "223.01", 65000], ["731.04", "223.01", 5000]])
    await begin(x, "2026-10")
    good(await say(x, { action: "note", month: "2026-10", notDeducted: "5000", losses: "0" }))
    await close(x, "2026-10")
    const seen = await view(x, "2026-10"), rows = pick(profitRows(seen.profit), "now")
    expect([rows.beforeTax, rows["90"], rows.net, rows["73"]]).toEqual([30000, -7000, 23000, -5000])

    const y = await firm()
    await post(y, "2026-10-05", [["223.01", "611.08", 70], ["731.08", "223.01", 30], ["731.10", "223.01", 15], ["751.01", "223.01", 200], ["223.01", "631.01", 50]])
    expect(said((await view(y, "2026-12")).profit.now)).toEqual({ "61": "70.00", "73": "-45.00", "63": "-150.00" })
  })

  it("u4-D-16.4: the half of a year before the books is added once, and until it is told it is unknown, not nothing", async () => {
    const x = await firm()
    // The money of 30 June has the sales of the first half in it already.
    await post(x, "2026-06-30T23:59:59", [["223.01", "000", 50000], ["000", "301.09", 10000], ["000", "343", 40000]])
    await post(x, "2026-07-01T00:00:00", [["223.01", "601.01.1", 180000]])
    const early = await view(x, "2026-12")
    expect([early.steps.includes("earlier"), early.steps.includes("before"), early.nature.now, early.balance.before, early.profit.before]).toEqual([true, true, null, null, null])
    const sheet = await file.GET(req(`${FORMS}/export?${at(x, "2026-12")}`))
    const { default: ExcelJS } = await import("exceljs")
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await sheet.arrayBuffer())
    expect([book.worksheets[0].getRow(4).getCell(3).value, book.worksheets[0].getRow(4).getCell(4).value ?? ""]).toEqual([0, ""])
    good(await write(x, { action: "earlier", month: "2026-12", profit: { "60": "120000" } }))
    const whole = await view(x, "2026-12")
    expect([whole.profit.now!["60"], whole.balance.now!["22"], whole.balance.now!["34"], unevenBy(whole.balance.now!)]).toEqual(["300000.00", "230000.00", "220000.00", "0.00"])
  })

  it("u4-D-16.5 u4-D-16.6: a manat left on 000 after the capital is named as a mistake, with its account, and 343 is not touched", async () => {
    const x = await firm()
    await post(x, "2025-12-31T23:59:59", [["223.01", "000", 1000], ["000", "301.09", 1000]])
    expect((await view(x, "2026-12")).steps).not.toContain("helper")
    for (const [day, amount, left] of [["2026-02-01", "1.00", "-1.00"], ["2026-02-02", "0.01", "-1.01"]] as const) {
      await post(x, day, [["223.01", "000", amount]])
      const seen = await view(x, "2026-12")
      expect([seen.steps.includes("helper"), seen.steps.includes("capital"), seen.helper, seen.capital, unevenBy(seen.balance.now!), seen.balance.now!["34"]]).toEqual([true, false, left, null, left.slice(1), "0.00"])
    }
    expect(code(await write(x, { action: "capital", month: "2026-12", sum: "1.01", nominal: "0", key: "capital-key-3" }))).toEqual([409, "FORM_MOVED"])
  })

  it("u4-D-16.1 u4-D-16.2: the last second of a year and the first of the next, two companies on one account, a document taken back, and no books at all", async () => {
    const [x, y] = [await firm(), await firm()]
    await post(x, "2025-12-31T23:59:59", [["223.01", "601.01.1", 10]])
    await post(x, "2026-01-01T00:00:00", [["223.01", "601.01.1", 0.01]])
    await post(y, "2026-01-01T00:00:00", [["223.01", "601.01.1", 777]])
    const seen = await view(x, "2026-12")
    // The year before is in the books by its last second only: its profit is still asked of a person.
    expect([seen.profit.now!["60"], seen.profit.before, seen.balance.before!["22"], seen.balance.now!["22"]]).toEqual(["0.01", null, "10.00", "10.01"])
    expect((await view(x, "2025-12")).profit.now!["60"]).toBe("10.00")
    expect((await view(y, "2026-12")).profit.now!["60"]).toBe("777.00")
    // A sale taken back with a storno leaves nothing, and the next reading knows it at once.
    const chair = await item("Stul"), z = await firm()
    await bring(z, [{ itemId: chair, quantity: "2", price: "100" }], "2026-10-01")
    const id = await sell(z, chair, "1", "2026-10-02")
    expect((await view(z, "2026-12")).profit.now!["60"]).toBe("200.00")
    const unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    const [row] = await rls.runWithTenant(ORG, () => prisma.erpDocument.findMany({ where: { id }, select: { updatedAt: true } }))
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${id}/unpost`, "POST", { updatedAt: row.updatedAt.toISOString() }), ctx({ kind: "sale", id }))))
    const after = await view(z, "2026-12")
    expect([said(after.profit.now), after.balance.now!["20"], after.balance.now!["21"]]).toEqual([{}, "200.00", "0.00"])
    const empty = await view(await firm(), "2026-12")
    expect([empty.begins, empty.steps, said(empty.balance.now), said(empty.profit.now)]).toEqual([null, [], {}, {}])
  })
})

/**
 * «Прибыль и налог на прибыль» on a real Postgres (ERP card 047l; rules D-15.1–D-15.8): the closing carries income and expense to 801, counts the tax from January, gives back what a loss
 * has made too much, and in December carries the year away — every entry as the program's own operations make it (note 41).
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
import type { ProfitView } from "@/lib/erp/profit-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { SettingsState } from "@/lib/erp/settings-menu"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_profit_${process.pid}_${Date.now()}`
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
const ORG = "erp-profit-tenant"
const OTHER = "erp-profit-other"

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

describe.skipIf(!databaseUrl)("the profit of a month, its tax and the closing of a year, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let profit!: typeof import("@/app/api/v1/accounting/profit/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let express!: typeof import("@/lib/erp/express-check-store")
  let entries!: typeof import("@/lib/erp/entries-store")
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
  const rows = async <T,>(query: (db: Prisma) => Promise<T>) => rls.runWithTenant(ORG, () => query(prisma))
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
  const sell = async (x: Firm, itemId: string, quantity: string, day: string, price = "200") => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.buyer, contractId: x.sales, priceMode: "in_sum", date: moment(day), post: true, lines: [{ itemId, quantity, price, vatRate: "none" }],
  }), ctx({ kind: "sale" })))).document.id
  /** «Операция» by hand: Дт, Кт, the sum and the article of the expense. */
  const byHand = async (x: Firm, day: string, debit: string, credit: string, amount: string, article = "") => good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", {
    legalEntityId: x.entity, date: moment(day), content: "Xərc", lines: [{ debit, credit, amount, debitAbout: article ? [{ kind: "costItems", id: article, text: "" }] : [], creditAbout: [] }],
  })))).operation.id
  const say = (x: Firm, body: object) => call(profit.POST(req(`${ACCOUNTING}/profit`, "POST", { legalEntityId: x.entity, ...body })))
  const begin = async (x: Firm, month: string, more: object = {}) => good(await say(x, { action: "begin", month, rate: "20", retained: "342", ...more }))
  const view = async (x: Firm, month: string) => good<{ view: ProfitView }>(await call(profit.GET(req(`${ACCOUNTING}/profit?organization=${x.entity}&month=${month}`)))).view
  const article = async (name: string) => { const id = `article-${++count}`; await rls.runWithRlsBypass(() => prisma.erpCostItem.create({ data: { organizationId: ORG, id, name: `${name} ${count}` } })); return id }
  /** What a paper wrote: Дт, Кт and the sum. */
  const wrote = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => `${one.debit.code} ${one.credit.code} ${one.amount}`).sort()
  /** The balance of an account at the end of a day. */
  const balance = async (x: Firm, code: string, day: string) => {
    const [row] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE WHEN l."debit" = ${code} THEN l."amount" ELSE 0 END) - SUM(CASE WHEN l."credit" = ${code} THEN l."amount" ELSE 0 END), 0)::text AS "sum" FROM acc_ledger(${ORG}, '0001-01-01'::date, ${day}::date) l WHERE l."legalEntityId" = ${x.entity}`)) as { sum: string }[]
    return Number(row.sum).toFixed(2)
  }
  const close = async (x: Firm, of: string) => { for (let turn = 0; turn < 60; turn += 1) if (good<MonthProgress>(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "close", legalEntityId: x.entity, month: of })))).closed) return }
  const operationOf = async (x: Firm, of: string) => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${x.entity}&month=${of}`)))).month.operations.find((one) => one.operation === "profit")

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
    operations = await import("@/app/api/v1/accounting/operations/route")
    express = await import("@/lib/erp/express-check-store")
    entries = await import("@/lib/erp/entries-store")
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

  it("u4-D-15.1: until the chief accountant says from which month, a closing carries nothing and the month is closed as before", async () => {
    const x = await firm(), chair = await item("Stul")
    await bring(x, [{ itemId: chair, quantity: "10", price: "100" }], "2026-10-05")
    await sell(x, chair, "6", "2026-10-10")
    await close(x, "2026-10")
    expect([await operationOf(x, "2026-10"), await balance(x, "601.01.1", "2026-10-31"), await balance(x, "701.01", "2026-10-31")]).toEqual([undefined, "-1200.00", "600.00"])
    // What was earned is told all the same; the tax is not.
    const seen = await view(x, "2026-10")
    expect([seen.settings, seen.tax, seen.ladder.sold, seen.ladder.cost, seen.ladder.profit]).toEqual([null, null, "1200.00", "600.00", "600.00"])
    // The first offered is this year's first month with books, by the company's day; the months before it stay to be chosen (the books begin in October 2026).
    const year = new Date(Date.now() + 4 * 3_600_000).getUTCFullYear()
    expect([seen.mayBeginFrom[0], seen.mayBeginFrom.includes("2026-10")]).toEqual([year === 2026 ? "2026-10" : `${year}-01`, true])
    // A month before the books, one that has not come and a second beginning are refused; so is another person than the chief accountant.
    expect(code(await say(x, { action: "begin", month: "2026-09", rate: "20", retained: "342" }))).toEqual([400, "PROFIT_MONTH"])
    expect(code(await say(x, { action: "begin", month: "2096-01", rate: "20", retained: "342" }))).toEqual([400, "PROFIT_MONTH"])
    expect(code(await say(x, { action: "note", month: "2026-10", notDeducted: "1", losses: "0" }))).toEqual([409, "PROFIT_NOT_COUNTED"])
    as("accountant")
    expect((await say(x, { action: "begin", month: "2026-10", rate: "20", retained: "342" })).status).toBe(403)
    as("storekeeper")
    expect((await call(profit.GET(req(`${ACCOUNTING}/profit?organization=${x.entity}`)))).status).toBe(403)
    as("admin", OTHER)
    expect((await call(profit.GET(req(`${ACCOUNTING}/profit?organization=${x.entity}`)))).status).toBe(404)
    as("admin")
    await begin(x, "2026-10")
    expect(code(await say(x, { action: "begin", month: "2026-10", rate: "20", retained: "342" }))).toEqual([409, "PROFIT_COUNTED"])
    // The month was closed without it: now it waits for the one operation, and the closing carries out that one alone.
    expect((await operationOf(x, "2026-10"))?.state).toBe("none")
    await close(x, "2026-10")
    expect((await operationOf(x, "2026-10"))?.state).toBe("done")
  })

  it("u4-D-15.2 u4-D-15.3 u4-D-15.6: a month with a profit, a month with a loss and December: 801, the tax from January, the year carried away", async () => {
    const x = await firm(), chair = await item("Stul"), wages = await article("Əmək haqqı"), rent = await article("İcarə")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2026-10-05")
    await sell(x, chair, "6", "2026-10-10")
    await byHand(x, "2026-10-31", "721.04", "533.01", "150", wages)
    await byHand(x, "2026-10-31", "721.04", "533.01", "50", rent)
    await byHand(x, "2026-10-20", "731.10", "531.01", "50")
    await byHand(x, "2026-10-21", "531.01", "611.10", "20")
    await begin(x, "2026-10")
    await close(x, "2026-10")
    const october = (await operationOf(x, "2026-10"))!
    // An income leaves its account by the debit, an expense by the credit: the office article by article, the rest by one line an account. 1 200 − 600 − 200 − 50 + 20 = 370, a fifth of it — 74.
    expect(await wrote(october.document!.id)).toEqual(["601.01.1 801 1200.00", "611.10 801 20.00", "801 701.01 600.00", "801 721.04 150.00", "801 721.04 50.00", "801 731.10 50.00", "801 901 74.00", "901 521.04.1 74.00"])
    expect([await balance(x, "601.01.1", "2026-10-31"), await balance(x, "721.04", "2026-10-31"), await balance(x, "801", "2026-10-31"), await balance(x, "901", "2026-10-31"), await balance(x, "521.04.1", "2026-10-31")]).toEqual(["0.00", "0.00", "-296.00", "0.00", "-74.00"])
    const told = (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId: october.document!.id }))).map((one) => [one.kind, ...[one.debit, one.credit].flatMap((side) => side.about.map((value) => value.text.replace(/ \d+$/, "")))].join(" · "))
    expect(told).toEqual([
      "result.close · Satışlardan mənfəət (zərər)", "result.close · Digər gəlirlərin və xərclərin saldosu", "result.close · Satışlardan mənfəət (zərər)", "result.close · Satışlardan mənfəət (zərər) · Əmək haqqı",
      "result.close · Satışlardan mənfəət (zərər) · İcarə", "result.close · Digər gəlirlərin və xərclərin saldosu", "result.tax · Mənfəət vergisi və oxşar ödəmələr", "result.tax",
    ])

    // November lost more than October earned: nothing is owed for the year, and what October counted is taken back by a storno.
    await byHand(x, "2026-11-30", "721.04", "533.01", "500", rent)
    await close(x, "2026-11")
    expect(await wrote((await operationOf(x, "2026-11"))!.document!.id)).toEqual(["801 721.04 500.00", "801 901 -74.00", "901 521.04.1 -74.00"])
    expect(await balance(x, "521.04.1", "2026-11-30")).toBe("0.00")

    // December: 370 − 500 + 14 × (200 − 100) = 1 270, the tax 254; what is left of the year goes to 342, and 801 begins January with nothing.
    await sell(x, chair, "14", "2026-12-10")
    await close(x, "2026-12")
    expect(await wrote((await operationOf(x, "2026-12"))!.document!.id)).toEqual(["601.01.1 801 2800.00", "801 342 1016.00", "801 701.01 1400.00", "801 901 254.00", "901 521.04.1 254.00"])
    expect([await balance(x, "801", "2026-12-31"), await balance(x, "342", "2026-12-31"), await balance(x, "521.04.1", "2026-12-31")]).toEqual(["0.00", "-1016.00", "-254.00"])
    // The screen says the same: the ladder of the month, the year month by month, the tax and what is left of it.
    const seen = await view(x, "2026-12")
    expect([seen.ladder.profit, seen.sinceJanuary.profit, seen.year.slice(-3).map((one) => [one.month, one.profit, one.tax, one.closed])]).toEqual(["1400.00", "1270.00", [["2026-10", "370.00", "74.00", true], ["2026-11", "-500.00", "-74.00", true], ["2026-12", "1400.00", "254.00", true]]])
    expect(seen.tax).toMatchObject({ month: "254.00", counted: "254.00", paid: "0.00", left: "254.00", of: { base: "1270.00", tax: "254.00" } })
    expect(seen.operation?.state).toBe("done")
    // Paid from the bank, it is owed no longer.
    good(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", { legalEntityId: x.entity, date: moment("2026-12-28"), operation: "tax", bankAccountId: x.bank, amount: "254", costAccount: "521.04.1", lines: [{ amount: "254" }], post: true }), ctx({ kind: "bank_out" }))))
    expect((await view(x, "2026-12")).tax).toMatchObject({ counted: "254.00", paid: "254.00", left: "0.00" })
    // «Экспресс-проверка» asks whether 711, 712 and 721 are closed: they are, and no entry of the closing is an odd pair of accounts.
    const checked = await rls.runWithTenant(ORG, () => express.askBooks(ORG, { id: x.entity, name: "" }, "2026-12", [], "2026-12-31T12:00:00"))
    expect(checked.filter((one) => ["toClose", "pairs"].includes(one.key)).map((one) => one.state)).toEqual(["fine", "fine"])
  })

  it("u4-D-15.7: what came later asks for its month and for every tax after it, and one press puts all of them right", async () => {
    const x = await firm(), chair = await item("Stul"), rent = await article("İcarə")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2026-10-05")
    await sell(x, chair, "10", "2026-10-10")
    await byHand(x, "2026-11-30", "721.04", "533.01", "300", rent)
    await begin(x, "2026-10")
    await close(x, "2026-12")
    const states = async () => [(await operationOf(x, "2026-10"))?.state, (await operationOf(x, "2026-11"))?.state, (await operationOf(x, "2026-12"))?.state]
    expect(await states()).toEqual(["done", "done", "done"])
    expect(await balance(x, "342", "2026-12-31")).toBe("-560.00")
    // An expense of October written in January: October asks at once. The tax of November is counted from January too, and stands; only once October is right does December have another year to carry.
    await byHand(x, "2026-10-31", "721.04", "533.01", "100", rent)
    expect((await states())[0]).toBe("repeat")
    await close(x, "2026-12")
    expect(await states()).toEqual(["done", "done", "done"])
    expect([await balance(x, "342", "2026-12-31"), await balance(x, "521.04.1", "2026-12-31"), await balance(x, "801", "2026-12-31")]).toEqual(["-480.00", "-120.00", "0.00"])
    // Pressed again, it writes nothing anew.
    const before = await rows((db) => db.erpPosting.count({ where: { organizationId: ORG } }))
    await close(x, "2026-12")
    expect(await rows((db) => db.erpPosting.count({ where: { organizationId: ORG } }))).toBe(before)
    // The operation taken back takes its entries along, and a month alone is not counted before the ones it stands on.
    good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "cancel", legalEntityId: x.entity, month: "2026-10", operation: "profit" }))))
    expect([await balance(x, "601.01.1", "2026-10-31"), await balance(x, "801", "2026-10-31"), (await states())[0]]).toEqual(["-2000.00", "0.00", "none"])
    expect(code(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "run", legalEntityId: x.entity, month: "2026-11", operation: "profit" }))))).toEqual([409, "MONTH_ORDER"])
    for (const month of ["2026-10", "2026-11", "2026-12"]) good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "run", legalEntityId: x.entity, month, operation: "profit" }))))
    expect([await states(), await balance(x, "342", "2026-12-31")]).toEqual([["done", "done", "done"], "-480.00"])
  })

  it("u4-D-15.4 u4-D-15.5: what does not lower the tax, the losses of earlier years, the year before the books and the rate change the tax alone", async () => {
    const x = await firm(), chair = await item("Stul")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2026-10-05")
    await sell(x, chair, "10", "2026-10-10")
    // Nine months in the program before: 5 000 earned, 1 000 of tax counted there.
    await begin(x, "2026-10", { earlierProfit: "5000", earlierTax: "1000" })
    await close(x, "2026-10")
    expect(await balance(x, "521.04.1", "2026-10-31")).toBe("-200.00")
    good(await say(x, { action: "note", month: "2026-10", notDeducted: "300", losses: "100" }))
    expect((await operationOf(x, "2026-10"))?.state).toBe("repeat")
    await close(x, "2026-10")
    const seen = await view(x, "2026-10")
    expect(seen.tax).toMatchObject({ month: "240.00", left: "240.00", of: { profit: "1000.00", earlier: "5000.00", notDeducted: "300.00", losses: "100.00", base: "6200.00", rate: "20.00", tax: "1240.00" } })
    expect([seen.ladder.profit, await balance(x, "801", "2026-10-31")]).toEqual(["1000.00", "-760.00"])
    // Another rate of the year counts it whole anew: 6 200 at 5 % is less than the program before has counted, and the difference is a storno.
    good(await say(x, { action: "change", month: "2026-10", rate: "5", retained: "343" }))
    await close(x, "2026-12")
    expect([await balance(x, "521.04.1", "2026-10-31"), await balance(x, "343", "2026-12-31"), await balance(x, "342", "2026-12-31")]).toEqual(["690.00", "-1690.00", "0.00"])
    // As the rules of accounts have it (32.2, 32.5): the year is gathered on 341 and goes to 343; nothing is left on the way.
    const year = await wrote((await operationOf(x, "2026-12"))!.document!.id)
    expect([year.filter((one) => /34[1-3]/.test(one)), await balance(x, "341", "2026-12-31")]).toEqual([["341 343 1690.00", "801 341 1690.00"], "0.00"])
    // While its months are closed, the counting is not stopped; with none of them it is.
    expect(code(await say(x, { action: "stop" }))).toEqual([409, "PROFIT_MONTHS_CLOSED"])
    for (const month of ["2026-12", "2026-11", "2026-10"]) good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "cancel_month", legalEntityId: x.entity, month }))))
    good(await say(x, { action: "stop" }))
    expect([(await view(x, "2026-10")).settings, await balance(x, "521.04.1", "2026-12-31"), await balance(x, "801", "2026-12-31")]).toEqual([null, "0.00", "0.00"])
  })

  it("u4-D-15.8: a year nobody closed here goes past the tax of this one, and a day closed for changes keeps its months", async () => {
    const x = await firm(), chair = await item("Stul")
    await bring(x, [{ itemId: chair, quantity: "20", price: "100" }], "2025-11-05")
    await sell(x, chair, "5", "2025-12-10")
    await sell(x, chair, "10", "2026-01-15")
    await begin(x, "2026-02")
    await close(x, "2026-02")
    // February carries January with itself — it is of the same year — and December of the year before straight to 342: that tax was counted elsewhere.
    expect(await wrote((await operationOf(x, "2026-02"))!.document!.id)).toEqual(["342 701.01 500.00", "601.01.1 342 1000.00", "601.01.1 801 2000.00", "801 701.01 1000.00", "801 901 200.00", "901 521.04.1 200.00"])
    expect([await operationOf(x, "2026-01"), (await view(x, "2026-02")).year.slice(0, 2).map((one) => [one.month, one.profit, one.tax])]).toEqual([undefined, [["2026-01", "1000.00", null], ["2026-02", "0.00", "200.00"]]])
    // The base holds what the closing may write: an entry to an account that is no result does not get in under its name.
    await expect(rls.runWithRlsBypass(() => prisma.$executeRaw`UPDATE "acc_entries" SET "amount" = 1 WHERE "organizationId" = ${ORG} AND NOT "manual"`)).rejects.toThrow()
  })

  it("«Настройки» say how the books are set: of the organization that is asked for, and of this company alone", async () => {
    const settings = await import("@/app/api/v1/accounting/settings/route")
    const read = async (query = "") => good<{ state: SettingsState }>(await call(settings.GET(req(`${ACCOUNTING}/settings${query}`)))).state
    const x = await firm(), plain = `plain-${x.n}`
    await bring(x, [{ itemId: await item("Stul"), quantity: "1", price: "100" }], "2026-10-05")
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: plain, shortName: "Plain", name: `Boş ${x.n}`, prefix: "PL", voen: "" } })
      await prisma.erpTaxSetting.create({ data: { organizationId: ORG, legalEntityId: plain, page: "vat", validFrom: new Date("2020-01-01T00:00:00Z"), vatExempt: true, advanceInvoices: "always" } })
    })
    // The ban's own trigger reads the books, and they answer nobody without a company.
    await rls.runWithTenant(ORG, async () => {
      await prisma.erpChangeBan.create({ data: { organizationId: ORG, legalEntityId: x.entity, scope: "all", until: new Date("2019-12-31T00:00:00Z") } })
      // One person's own date does not close the books of the others.
      await prisma.erpChangeBan.create({ data: { organizationId: ORG, legalEntityId: x.entity, scope: "user", userId: "someone", until: new Date("2020-06-30T00:00:00Z") } })
    })
    const before = await read(`?organization=${x.entity}`)
    expect(before).toMatchObject({
      policy: { vatSplit: true }, taxes: { vatPayer: true, profitRate: null }, money: { banks: 1 }, ban: { until: "2019-12-31" }, opening: { on: null, entered: false, live: false }, directories: true,
      organizations: { name: `Firma ${x.n}`, withoutVoen: 1 },
    })
    expect(before.chart.accounts > 200).toBe(true)
    await begin(x, "2026-10")
    expect((await read(`?organization=${x.entity}`)).taxes).toEqual({ vatPayer: true, profitRate: "20" })
    expect(await read(`?organization=${plain}`)).toMatchObject({ policy: { vatSplit: false }, taxes: { vatPayer: false, profitRate: null }, money: { banks: 0 }, ban: { until: null }, directories: false, organizations: { name: `Boş ${x.n}` } })
    // Another company reads its own: nothing is set there yet.
    as("admin", OTHER)
    expect(await read(`?organization=${x.entity}`)).toMatchObject({ organizations: { count: 0, name: "", withoutVoen: 0 }, money: { banks: 0 }, ban: { until: null }, directories: false })
  })
})

/**
 * «Валюта» on a real Postgres (ERP card 047j; rules D-13.1–D-13.9): euros are bought, goods come from abroad under a contract in euros, the debt and the account stand in
 * euros and in manats, a new rate makes its difference before a payment and at the end of a month — and every book says the same as the program's own entries do (note 40).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { CurrencyBoard, CurrencyPaymentCard, CurrencyPlace } from "@/lib/erp/currency"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { OpeningLine, OpeningSection } from "@/lib/erp/opening-balances"
import type { OpeningCard, OpeningChoice } from "@/lib/erp/opening-balances-store"
import type { DebtRow } from "@/lib/erp/opening-debts"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_currency_${process.pid}_${Date.now()}`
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
const ORG = "erp-currency-tenant"
const OTHER = "erp-currency-other"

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

/** What the Central Bank published, by the day it did; it rests on the days between. */
const BULLETINS: Record<string, { USD: string; EUR: string; RUB: string }> = {
  "2026-10-30": { USD: "1.7", EUR: "1.88", RUB: "2.1" }, "2026-11-02": { USD: "1.7", EUR: "1.9", RUB: "2.12" }, "2026-11-20": { USD: "1.7", EUR: "2", RUB: "2.15" }, "2026-11-30": { USD: "1.7", EUR: "1.95", RUB: "2.2" }, "2026-12-01": { USD: "1.7", EUR: "2", RUB: "2.2" },
}
const asked: string[] = []
let silent = false
const bank = async (address: RequestInfo | URL) => {
  const url = String(address), [, d, m, y] = /www\.cbar\.az\/currencies\/(\d{2})\.(\d{2})\.(\d{4})\.xml$/.exec(url) ?? []
  if (!y || silent) throw new TypeError("fetch failed")
  asked.push(`${y}-${m}-${d}`)
  // From December on there is a bulletin every day, with the same rates: what is asked of today has one whenever the test runs.
  const day = `${y}-${m}-${d}`, last = Object.keys(BULLETINS).filter((one) => one <= day).sort().at(-1)!, own = last === "2026-12-01" ? day : last, rates = BULLETINS[last]
  const one = (code: string, nominal: number, value: string) => `<Valute Code="${code}"><Nominal>${nominal}</Nominal><Name>${nominal} ${code}</Name><Value>${value}</Value></Valute>`
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><ValCurs Date="${own.split("-").reverse().join(".")}" Name="AZN məzənnələri"><ValType Type="Xarici valyutalar">${one("USD", 1, rates.USD)}${one("EUR", 1, rates.EUR)}${one("RUB", 100, rates.RUB)}${one("XAU", 1, "7000")}</ValType></ValCurs>`)
}

describe.skipIf(!databaseUrl)("foreign currency in the books, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let contract!: typeof import("@/app/api/v1/warehouse/contracts/[id]/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let board!: typeof import("@/app/api/v1/accounting/currency/route")
  let rates!: typeof import("@/app/api/v1/accounting/currency/rates/route")
  let open!: typeof import("@/app/api/v1/accounting/currency/open/route")
  let currencyPayments!: typeof import("@/app/api/v1/accounting/currency/payments/route")
  let currencyPayment!: typeof import("@/app/api/v1/accounting/currency/payments/[id]/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let state!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let entries!: typeof import("@/lib/erp/entries-store")
  let opening!: typeof import("@/app/api/v1/accounting/opening/route")
  let section!: typeof import("@/app/api/v1/accounting/opening/[section]/route")
  let openingFile!: typeof import("@/app/api/v1/accounting/opening/file/route")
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
  const MONEY = `${ACCOUNTING}/currency`
  let count = 0
  const rows = async <T,>(query: (db: Prisma) => Promise<T>) => rls.runWithTenant(ORG, () => query(prisma))
  const account = async (entity: string, currency: string) => {
    const n = ++count
    return good<{ account: { id: string; currency: string } }>(await call(accounts.POST(req(`${ACCOUNTING}/bank-accounts`, "POST", { legalEntityId: entity, bankName: `Bank ${n}`, accountNumber: iban("AIIB", String(n + 7000)), currency })))).account.id
  }
  const agree = (x: { entity: string; party: string }, currency: string, more: object = {}) => call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: x.entity, counterpartyId: x.party, number: `K-${++count}`, currency, ...more })))
  /** Every case has books of its own: a firm with an account in manats and one in euros, a supplier abroad with a contract in euros. */
  const firm = async () => {
    const n = ++count, entity = `firm-${n}`, warehouse = `main-${n}`, party = `party-${n}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: warehouse, code: `00-${String(n).padStart(6, "0")}`, name: `Anbar ${n}` } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: `F${n}`, name: `Firma ${n}`, prefix: `${String.fromCharCode(65 + (n % 26))}${n % 10}`, voen: String(1200000000 + n) } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.company.create({ data: { organizationId: ORG, id: party, name: `Kaffee GmbH ${n}` } })
    })
    const x = { entity, warehouse, party }
    return { ...x, contract: good<{ contract: { id: string } }>(await agree(x, "EUR")).contract.id, manats: await account(entity, "AZN"), euros: await account(entity, "EUR") }
  }
  type Firm = Awaited<ReturnType<typeof firm>>
  const item = async (name: string, erpKind = "goods") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 0, currency: "AZN" } }))
    return id
  }
  const bring = (x: Firm, lines: { itemId: string; quantity: string; price: string }[], day: string, more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.party, contractId: x.contract, date: `${day}T10:00:00`, post: true, lines, ...more,
  }), ctx({ kind: "receipt" })))
  interface Receipt { id: string; currency: string; rate: string; rateByHand: boolean; currencyTotal: string | null; totals: { total: string; vat: string }; lines: { amount: string; vatRate: string; currencyPrice?: string; currencyAmount?: string }[]; updatedAt: string }
  const brought = async (answer: ReturnType<typeof bring>) => good<{ document: Receipt }>(await answer).document
  const pay = (x: Firm, day: string, more: object) => call(currencyPayments.POST(req(`${MONEY}/payments`, "POST", { legalEntityId: x.entity, date: `${day}T12:00:00`, post: true, ...more })))
  const paid = async (answer: ReturnType<typeof pay>) => good<{ payment: CurrencyPaymentCard }>(await answer).payment
  const buyEuros = (x: Firm, day: string, amount: string, manats: string, more: object = {}) => pay(x, day, { operation: "currency_buy", bankAccountId: x.manats, otherBankAccountId: x.euros, amount, manats, ...more })
  const paySupplier = (x: Firm, day: string, amount: string, more: object = {}) => pay(x, day, { operation: "supplier_payment", bankAccountId: x.euros, counterpartyId: x.party, amount, lines: [{ contractId: x.contract, amount, repay: "auto" }], ...more })
  const press = (id: string, action: string) => call(state.POST(req(`${ACCOUNTING}/payments/bank_out/${id}/state`, "POST", { action }), ctx({ kind: "bank_out", id })))
  const look = async (x: Firm) => good<CurrencyBoard>(await call(board.GET(req(`${MONEY}?organization=${x.entity}`))))
  /** What a paper wrote: Дт, Кт and the sum. */
  const wrote = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => `${one.debit.code} ${one.credit.code} ${one.amount}`).sort()
  /** The balance of an account at the end of a day. */
  const balance = async (x: Firm, code: string, day: string) => {
    const [row] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE WHEN l."debit" = ${code} THEN l."amount" ELSE 0 END) - SUM(CASE WHEN l."credit" = ${code} THEN l."amount" ELSE 0 END), 0)::text AS "sum" FROM acc_ledger(${ORG}, '0001-01-01'::date, ${day}::date) l WHERE l."legalEntityId" = ${x.entity}`)) as { sum: string }[]
    return Number(row.sum).toFixed(2)
  }
  /** What is on the account and what is owed, in currency and in manats. */
  const held = async (x: Firm) => {
    const [money] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "currencyAmount" ELSE -"currencyAmount" END), 0)::numeric(18,2)::text AS "own", COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0)::numeric(18,2)::text AS "sum" FROM "erp_cash_entries" WHERE "organizationId" = ${ORG} AND "bankAccountId" = ${x.euros}`)) as { own: string; sum: string }[]
    const [debt] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "currencyAmount" ELSE -"currencyAmount" END), 0)::numeric(18,2)::text AS "own", COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END), 0)::numeric(18,2)::text AS "sum" FROM "erp_settlements" WHERE "organizationId" = ${ORG} AND "legalEntityId" = ${x.entity} AND "currency" = 'EUR'`)) as { own: string; sum: string }[]
    return { money: [money.own, money.sum], debt: [debt.own, debt.sum] }
  }
  const rateOf = async (currency: string, day: string) => good<{ rate: { rate: string; day: string; source: string } | null }>(await call(rates.GET(req(`${MONEY}/rates?currency=${currency}&day=${day}`)))).rate
  const writeRate = (currency: string, day: string, rate: string | null) => call(rates.PUT(req(`${MONEY}/rates`, "PUT", { currency, day, rate })))
  const operationOf = async (x: Firm, of: string) => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${x.entity}&month=${of}`)))).month.operations.find((one) => one.operation === "rates")
  const close = async (x: Firm, of: string) => { for (let turn = 0; turn < 40; turn += 1) if (good<MonthProgress>(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "close", legalEntityId: x.entity, month: of })))).closed) return }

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
    contract = await import("@/app/api/v1/warehouse/contracts/[id]/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    accounts = await import("@/app/api/v1/accounting/bank-accounts/route")
    board = await import("@/app/api/v1/accounting/currency/route")
    rates = await import("@/app/api/v1/accounting/currency/rates/route")
    open = await import("@/app/api/v1/accounting/currency/open/route")
    currencyPayments = await import("@/app/api/v1/accounting/currency/payments/route")
    currencyPayment = await import("@/app/api/v1/accounting/currency/payments/[id]/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    state = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    entries = await import("@/lib/erp/entries-store")
    opening = await import("@/app/api/v1/accounting/opening/route")
    section = await import("@/app/api/v1/accounting/opening/[section]/route")
    openingFile = await import("@/app/api/v1/accounting/opening/file/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "accountant"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date("2024-01-01T00:00:00Z"), updatedById: `admin-${ORG}` } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => { as("admin"); silent = false; vi.stubGlobal("fetch", bank) })

  it("u4-D-13.1: the rate of a day comes from the bulletin of the Central Bank, once, and a day off has the one before it", async () => {
    asked.length = 0
    expect(await rateOf("EUR", "2026-11-02")).toEqual({ rate: "1.900000", day: "2026-11-02", source: "bank" })
    // A hundred roubles cost 2,12: one costs 0,0212.
    expect(await rateOf("RUB", "2026-11-02")).toEqual({ rate: "0.021200", day: "2026-11-02", source: "bank" })
    expect(asked).toEqual(["2026-11-02"])
    expect((await rateOf("EUR", "2026-11-08"))?.rate).toBe("1.900000")
    // The bank is silent: the last rate that is kept stands, and where there is none a person is asked.
    silent = true
    expect(await rateOf("EUR", "2026-11-09")).toEqual({ rate: "1.900000", day: "2026-11-08", source: "bank" })
    expect(await rateOf("EUR", "2025-03-03")).toBeNull()
    const x = await firm()
    expect(await buyEuros(x, "2025-03-03", "100", "190")).toMatchObject({ status: 409, body: { code: "RATE_NEEDED", currency: "EUR", day: "2025-03-03" } })
    expect((await paid(buyEuros(x, "2025-03-03", "100", "190", { rate: "1.89" }))).rate).toBe("1.890000")
    expect(code(await call(rates.GET(req(`${MONEY}/rates?currency=XXX&day=2026-11-02`))))).toEqual([400, "INVALID"])
  })

  it("u4-D-13.2: a rate written by hand stands above the bank's until it is taken away; a written document keeps the rate it has", async () => {
    const x = await firm(), coffee = await item("Qəhvə")
    good(await writeRate("EUR", "2026-11-04", "1.8"))
    const card = await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-11-04"))
    expect([card.rate, card.rateByHand, card.totals.total]).toEqual(["1.800000", false, "1800.00"])
    good(await writeRate("EUR", "2026-11-04", null))
    expect((await rateOf("EUR", "2026-11-04"))).toMatchObject({ rate: "1.900000", source: "bank" })
    expect(await balance(x, "531.21", "2026-11-30")).toBe("-1800.00")
    // Written again, it takes the rate of its day; with a rate of its own it keeps that one.
    const again = (more: object, updatedAt: string) => call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${card.id}`, "PATCH", { comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.party, contractId: x.contract, date: "2026-11-04T10:00:00", lines: [{ itemId: coffee, quantity: "10", price: "100" }], updatedAt, ...more }), ctx({ kind: "receipt", id: card.id })))
    const second = good<{ document: Receipt }>(await again({}, card.updatedAt)).document
    expect([second.rate, second.totals.total]).toEqual(["1.900000", "1900.00"])
    const third = good<{ document: Receipt }>(await again({ rate: "1.95" }, second.updatedAt)).document
    const fourth = good<{ document: Receipt }>(await again({ comment: "x" }, third.updatedAt)).document
    expect([fourth.rate, fourth.rateByHand, await balance(x, "531.21", "2026-11-30")]).toEqual(["1.950000", true, "-1950.00"])
    as("storekeeper")
    expect((await writeRate("EUR", "2026-11-04", "1")).status).toBe(403)
  })

  it("u4-D-13.3: under a contract in euros a receipt is typed in euros; the goods stand in manats by the rate of its day, the debt in both, and there is no VAT", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), tea = await item("Çay")
    const card = await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "123.45" }, { itemId: tea, quantity: "7", price: "31.11" }], "2026-11-05", { lines: [{ itemId: coffee, quantity: "10", price: "123.45", vatRate: "18" }, { itemId: tea, quantity: "7", price: "31.11" }] }))
    expect(card).toMatchObject({ currency: "EUR", rate: "1.900000", currencyTotal: "1452.27", totals: { total: "2759.31", vat: "0.00" } })
    expect(card.lines.map((one) => [one.currencyPrice, one.currencyAmount, one.amount, one.vatRate])).toEqual([["123.45", "1234.50", "2345.55", "none"], ["31.11", "217.77", "413.76", "none"]])
    expect(await wrote(card.id)).toEqual(["205.01 531.21 2345.55", "205.01 531.21 413.76"])
    expect((await held(x)).debt).toEqual(["1452.27", "2759.31"])
    expect((await rows((db) => db.whValueBalance.findMany({ where: { organizationId: ORG, layerId: card.id }, orderBy: { amount: "desc" } }))).map((row: { amount: unknown }) => String(row.amount))).toEqual(["2345.55", "413.76"])
    // The currency of a contract with a document on it stays; a sale and «Без договора» are in manats.
    const kept = await rows((db) => db.erpContract.findFirst({ where: { organizationId: ORG, id: x.contract } })) as { number: string; updatedAt: Date }
    expect(code(await call(contract.PATCH(req(`${WAREHOUSE}/contracts/${x.contract}`, "PATCH", { number: kept.number, currency: "USD", updatedAt: kept.updatedAt.toISOString() }), ctx({ id: x.contract }))))).toEqual([409, "CONTRACT_CURRENCY_USED"])
    expect(await agree(x, "EUR", { kind: "customer" })).toMatchObject({ status: 400, body: { code: "CONTRACT_FIELD", field: "currency" } })
    expect(await agree(x, "EUR", { without: true, number: "" })).toMatchObject({ status: 400, body: { code: "CONTRACT_FIELD", field: "currency" } })
    expect(await agree(x, "XYZ")).toMatchObject({ status: 400, body: { code: "CONTRACT_FIELD", problem: "unknown" } })
  })

  it("u4-D-13.4: before a payment the account and the invoice come to the rate of the day: dearer money is an income, a dearer debt an expense", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), tea = await item("Çay")
    await paid(buyEuros(x, "2026-11-02", "5000", "9500"))
    await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "123.45" }, { itemId: tea, quantity: "7", price: "31.11" }], "2026-11-05"))
    const card = await paid(paySupplier(x, "2026-11-20", "1452.27"))
    // The rate went from 1,90 to 2,00: 5 000 euros are worth 500 more, the debt of 1 452,27 is 145,23 dearer.
    expect(await wrote(card.id)).toEqual(["223.21 611.08 500.00", "531.21 223.21 2904.54", "731.08 531.21 145.23"])
    expect(card).toMatchObject({ state: "posted", rate: "2.000000", currency: "EUR", currencyAmount: "1452.27", amount: "2904.54", difference: { gain: "500.00", loss: "145.23" }, repaid: [{ debtKind: "debt", currencyAmount: "1452.27", amount: "2904.54", own: false }] })
    expect(await held(x)).toEqual({ money: ["3547.73", "7095.46"], debt: ["0.00", "0.00"] })
    // «ДтКт» says the euros beside the manats; a difference of rates has none, and stands on the same supplier and invoice.
    const said = await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/movements-store")).readMovements(ORG, card.id))
    expect(said.entries.map((one) => [one.kind, one.currency ?? null])).toEqual([["rate.moneyUp", null], ["rate.debtUp", null], ["payment.supplier", { code: "EUR", amount: "1452.27" }]])
    expect(said.entries[1].credit.about.map((one) => one.text)).toEqual(said.entries[2].debit.about.map((one) => one.text))
    expect(said.entries[1].credit.about[0].text).toContain("Kaffee GmbH")
    const journal = await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/money-journal-store")).readMoneyJournal(ORG, "bank", { legalEntityId: x.entity, bankAccountId: x.euros }))
    expect(journal.rows.map((row) => [row.operation, row.currency, row.currencyAmount, row.amount])).toEqual([["supplier_payment", "EUR", "1452.27", "2904.54"], ["currency_buy", "EUR", "5000.00", "9500.00"]])
    // The books of money beside the entries: nothing differs, and nothing waits to be written anew.
    const books = await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/month-checks-store")).readBookCheck(ORG, { id: x.entity, name: "" }, { from: "2026-11-01", to: "2026-11-30" }))
    expect(books.filter((row) => row.differsAtEnd)).toEqual([])
    expect((await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/debts-store")).readDebts(ORG, "supplier", x.entity))).uncounted).toBe(0)
    expect([await balance(x, "531.21", "2026-11-20"), await balance(x, "223.21", "2026-11-20")]).toEqual(["0.00", "7095.46"])
  })

  it("u4-D-13.5: euros pay what is owed in euros — the oldest first, what is over is an advance the next receipt takes; manats do not", async () => {
    const x = await firm(), coffee = await item("Qəhvə")
    await paid(buyEuros(x, "2026-11-02", "3000", "5700"))
    const first = await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-11-03"))
    const second = await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "50" }], "2026-11-04"))
    // The second is named: the first waits.
    const one = await paid(paySupplier(x, "2026-11-05", "500", { lines: [{ contractId: x.contract, amount: "500", repay: "document", settlementDocumentId: second.id }] }))
    expect(one.repaid.map((row) => row.documentId)).toEqual([second.id])
    const two = await paid(paySupplier(x, "2026-11-20", "1200"))
    expect(two.repaid.map((row) => [row.documentId === first.id, row.debtKind, row.currencyAmount, row.amount])).toEqual([[true, "debt", "1000.00", "2000.00"], [false, "advance", "200.00", "400.00"]])
    expect(await wrote(two.id)).toEqual(["223.21 611.08 250.00", "243.21 223.21 400.00", "531.21 223.21 2000.00", "731.08 531.21 100.00"])
    const place = good<CurrencyPlace>(await call(open.GET(req(`${MONEY}/open?organization=${x.entity}`))))
    expect(place.suppliers.map((supplier) => [supplier.id, supplier.debts.map((debt) => [debt.debtKind, debt.currencyAmount])])).toEqual([[x.party, [["advance", "200.00"]]]])
    expect(place.accounts.map((row) => [row.currency, row.balance]).sort()).toEqual([["AZN", "-5700.00"], ["EUR", "1300.00"]])
    // The next receipt comes at 2,00 (the first of December): the advance is worth what it was, and is taken.
    const third = await brought(bring(x, [{ itemId: coffee, quantity: "1", price: "300" }], "2026-12-01"))
    expect(await wrote(third.id)).toEqual(["205.01 531.21 600.00", "531.21 243.21 400.00"])
    expect((await held(x)).debt).toEqual(["100.00", "200.00"])
    // Manats and another currency do not pay it.
    const manats = { legalEntityId: x.entity, date: "2026-12-02T12:00:00", operation: "supplier_payment", counterpartyId: x.party, amount: "10", bankAccountId: x.manats, purpose: "", post: true, lines: [{ contractId: x.contract, amount: "10", vatRate: "none", vatKind: "exempt", repay: "auto" }] }
    expect(code(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", manats), ctx({ kind: "bank_out" }))))).toEqual([409, "CONTRACT_CURRENCY"])
    expect(code(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", { ...manats, bankAccountId: x.euros }), ctx({ kind: "bank_out" }))))[0]).toBe(409)
    expect(code(await paySupplier(x, "2026-12-02", "10", { bankAccountId: x.manats }))).toEqual([409, "BANK_ACCOUNT_CURRENCY"])
    const dollars = await account(x.entity, "USD")
    expect(code(await paySupplier(x, "2026-12-02", "10", { bankAccountId: dollars }))).toEqual([409, "CONTRACT_CURRENCY"])
    expect(await paySupplier(x, "2026-12-02", "10", { lines: [{ contractId: x.contract, amount: "9", repay: "auto" }] })).toMatchObject({ status: 400, body: { code: "PAYMENT_FIELD", field: "amount", problem: "differs" } })
  })

  it("u4-D-13.6: euros bought stand on the account by the Central Bank's rate, and what the bank took above it is an expense", async () => {
    const x = await firm(), card = await paid(buyEuros(x, "2026-11-02", "5000", "9550"))
    expect(await wrote(card.id)).toEqual(["222.02 223.01 9550.00", "223.21 222.02 9500.00", "731.10 222.02 50.00"])
    expect((await held(x)).money).toEqual(["5000.00", "9500.00"])
    expect([await balance(x, "222.02", "2026-11-02"), await balance(x, "223.01", "2026-11-02")]).toEqual(["0.00", "-9550.00"])
    // Bought cheaper than the rate: an income. The money that was there comes to the new rate first.
    const cheaper = await paid(buyEuros(x, "2026-11-20", "1000", "1990"))
    expect(await wrote(cheaper.id)).toEqual(["222.02 223.01 1990.00", "222.02 611.10 10.00", "223.21 222.02 2000.00", "223.21 611.08 500.00"])
    expect((await held(x)).money).toEqual(["6000.00", "12000.00"])
    // Bought only with manats, into an account in currency.
    expect(code(await pay(x, "2026-11-20", { operation: "currency_buy", bankAccountId: x.euros, otherBankAccountId: x.manats, amount: "1", manats: "2" }))).toEqual([409, "BANK_ACCOUNT_CURRENCY"])
    expect(await pay(x, "2026-11-20", { operation: "currency_buy", bankAccountId: x.manats, otherBankAccountId: x.euros, amount: "1" })).toMatchObject({ status: 400, body: { field: "manats", problem: "required" } })
  })

  it("u4-D-13.7: euros sold, moved to another account and taken by the bank leave by the rate of the day; an emptied account is empty in manats too", async () => {
    const x = await firm(), other = await account(x.entity, "EUR")
    await paid(buyEuros(x, "2026-11-02", "1000", "1900"))
    const sold = await paid(pay(x, "2026-11-20", { operation: "currency_sell", bankAccountId: x.euros, otherBankAccountId: x.manats, amount: "300", manats: "594" }))
    expect(await wrote(sold.id)).toEqual(["222.22 223.21 600.00", "223.01 222.22 594.00", "223.21 611.08 100.00", "731.10 222.22 6.00"])
    const fee = await paid(pay(x, "2026-11-21", { operation: "bank_fee", bankAccountId: x.euros, amount: "0.33" }))
    expect(await wrote(fee.id)).toEqual(["731.10 223.21 0.66"])
    const moved = await paid(pay(x, "2026-11-30", { operation: "own_transfer", bankAccountId: x.euros, otherBankAccountId: other, amount: "699.67" }))
    // 699,67 at 2,00 is 1 399,34; at 1,95 — 1 364,36.
    expect(await wrote(moved.id)).toEqual(["223.21 223.21 1364.36", "731.08 223.21 34.98"])
    expect((await held(x)).money).toEqual(["0.00", "0.00"])
    expect(await balance(x, "223.21", "2026-11-30")).toBe("1364.36")
    expect(code(await pay(x, "2026-11-30", { operation: "own_transfer", bankAccountId: x.euros, otherBankAccountId: x.manats, amount: "1" }))).toEqual([409, "BANK_ACCOUNT_CURRENCY"])
  })

  it("u4-D-13.8: at the end of a month everything in currency comes to the rate of its last day; a later document asks for it again", async () => {
    const x = await firm(), coffee = await item("Qəhvə")
    await paid(buyEuros(x, "2026-11-02", "1000", "1900"))
    await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "50" }], "2026-11-03"))
    expect((await operationOf(x, "2026-10"))).toBeUndefined()
    expect((await operationOf(x, "2026-11"))?.state).toBe("none")
    await close(x, "2026-11")
    const done = await operationOf(x, "2026-11")
    expect(done?.state).toBe("done")
    // 1,90 → 1,95: the money 50 dearer, the debt 25.
    expect(await wrote(done!.document!.id)).toEqual(["223.21 611.08 50.00", "731.08 531.21 25.00"])
    expect(await held(x)).toEqual({ money: ["1000.00", "1950.00"], debt: ["500.00", "975.00"] })
    // In December the difference counts from the end of November.
    const card = await paid(paySupplier(x, "2026-12-01", "500"))
    expect(await wrote(card.id)).toEqual(["223.21 611.08 50.00", "531.21 223.21 1000.00", "731.08 531.21 25.00"])
    expect((await operationOf(x, "2026-11"))?.state).toBe("done")
    // Something in euros entered in November later: the month asks to be counted anew, and says the difference of what there is now.
    await paid(buyEuros(x, "2026-11-10", "100", "190"))
    expect(await operationOf(x, "2026-11")).toMatchObject({ state: "repeat", changedFrom: "2026-11-10" })
    await close(x, "2026-11")
    expect(await wrote(done!.document!.id)).toEqual(["223.21 611.08 55.00", "731.08 531.21 25.00"])
    // Another rate of the last day asks for it too; the operation taken back takes its entries with it.
    good(await writeRate("EUR", "2026-11-30", "1.9"))
    expect((await operationOf(x, "2026-11"))?.state).toBe("repeat")
    good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "cancel", legalEntityId: x.entity, month: "2026-11", operation: "rates" }))))
    expect([await wrote(done!.document!.id), (await operationOf(x, "2026-11"))?.state]).toEqual([[], "none"])
    good(await writeRate("EUR", "2026-11-30", null))
    // Carried out by itself, as each operation of the list is.
    good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "run", legalEntityId: x.entity, month: "2026-11", operation: "rates" }))))
    expect([(await wrote(done!.document!.id)).length, (await operationOf(x, "2026-11"))?.state]).toEqual([2, "done"])
  })

  it("u4-D-13.8: several months closed in one press are all closed: the difference of one is no news to the next", async () => {
    const x = await firm()
    for (const [day, rate] of [["2026-10-02", "1.9"], ["2026-10-31", "1.92"]]) good(await writeRate("EUR", day, rate))
    await paid(buyEuros(x, "2026-10-02", "1000", "1900"))
    await close(x, "2026-11")
    expect([(await operationOf(x, "2026-10"))?.state, (await operationOf(x, "2026-11"))?.state]).toEqual(["done", "done"])
  })

  it("u4-D-13.9: the page says what there is, what is owed and what the rate did; a payment is corrected, taken back and reversed as every document is", async () => {
    const x = await firm(), coffee = await item("Qəhvə")
    const today = (await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/organization-clock")).organizationNow(ORG))).slice(0, 10), first = `${today.slice(0, 7)}-01`
    const early = { date: `${first}T08:00:00`, rate: "1.9" }
    await paid(buyEuros(x, first, "1000", "1900", early))
    const receipt = await brought(bring(x, [{ itemId: coffee, quantity: "10", price: "50" }], first, { ...early, date: `${first}T09:00:00` }))
    const card = await paid(paySupplier(x, first, "200", { key: "press-of-currency-1" }))
    expect((await paid(paySupplier(x, first, "200", { key: "press-of-currency-1" }))).id).toBe(card.id)
    const page = await look(x)
    expect(page.rates.map((one) => [one.currency, one.rate]).slice(0, 2)).toEqual([["EUR", "2.000000"], ["USD", "1.700000"]])
    expect(page.money).toEqual([expect.objectContaining({ bankAccountId: x.euros, currency: "EUR", currencyAmount: "800.00", amount: "1600.00", today: "1600.00" })])
    expect(page.debts).toEqual([expect.objectContaining({ documentId: receipt.id, currencyAmount: "300.00", amount: "600.00", today: "600.00", debtKind: "debt" })])
    expect(page.month).toEqual({ gain: "100.00", loss: "50.00", exchange: "0.00" })
    expect(page.moves.map((one) => one.operation)).toEqual(["supplier_payment", "currency_buy"])
    expect(page.manatAccounts.map((one) => one.id)).toEqual([x.manats])
    // Corrected in place, by whoever opened it last.
    const change = (body: object) => call(currencyPayment.PATCH(req(`${MONEY}/payments/${card.id}`, "PATCH", { legalEntityId: x.entity, date: card.date, operation: "supplier_payment", bankAccountId: x.euros, counterpartyId: x.party, amount: "500", lines: [{ contractId: x.contract, amount: "500", repay: "auto" }], ...body }), ctx({ id: card.id })))
    const changed = good<{ payment: CurrencyPaymentCard }>(await change({ updatedAt: card.updatedAt })).payment
    expect([changed.currencyAmount, changed.amount, (await held(x)).debt]).toEqual(["500.00", "1000.00", ["0.00", "0.00"]])
    expect(code(await change({ updatedAt: card.updatedAt }))).toEqual([409, "DOCUMENT_STALE"])
    // Taken back, everything stands as before it — the difference too.
    good(await press(card.id, "unpost"))
    expect([await held(x), await wrote(card.id)]).toEqual([{ money: ["1000.00", "1900.00"], debt: ["500.00", "950.00"] }, []])
    good(await press(card.id, "post"))
    expect(await held(x)).toEqual({ money: ["500.00", "1000.00"], debt: ["0.00", "0.00"] })
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: x.entity, reversedId: card.id, date: `${first}T20:00:00`, lines: [] }))))
    expect(await held(x)).toEqual({ money: ["1000.00", "1900.00"], debt: ["500.00", "950.00"] })
    // Who keeps the warehouse sees no money; the accountant pays; another company has none of it.
    as("storekeeper")
    expect((await call(board.GET(req(MONEY)))).status).toBe(403)
    as("accountant")
    expect((await look(x)).mayWrite).toBe(true)
    as("admin", OTHER)
    expect((await call(currencyPayment.GET(req(`${MONEY}/payments/${card.id}`), ctx({ id: card.id })))).status).toBe(404)
    expect(good<CurrencyBoard>(await call(board.GET(req(MONEY)))).money).toEqual([])
  })

  // «Остатки на начало в валюте» (ERP card 047q): the evening of 31 October, when a euro was 1,88 and a dollar 1,70.
  const EVE = "2026-10-31"
  const setDay = async (x: Firm, day = EVE) => good(await call(opening.PUT(req(`${ACCOUNTING}/opening`, "PUT", { legalEntityId: x.entity, openingOn: day }))))
  const began = async () => { const x = await firm(); await setDay(x); return x }
  const readOf = async (x: Firm, of: OpeningSection) => good<{ document: OpeningCard; choice: OpeningChoice }>(await call(section.GET(req(`${ACCOUNTING}/opening/${of}?organization=${x.entity}`), ctx({ section: of }))))
  const enter = async (x: Firm, of: OpeningSection, lines: Partial<OpeningLine>[]) => call(section.PUT(req(`${ACCOUNTING}/opening/${of}`, "PUT", { legalEntityId: x.entity, post: true, lines, updatedAt: (await readOf(x, of)).document.updatedAt }), ctx({ section: of })))
  const entered = async (x: Firm, of: OpeningSection, lines: Partial<OpeningLine>[]) => good<{ document: OpeningCard }>(await enter(x, of, lines)).document
  const owed = (x: Firm, currencyAmount: string, amount: string, more: Partial<OpeningLine> = {}): Partial<OpeningLine> => ({ debtKind: "debt", counterpartyId: x.party, vatKind: "exempt", currency: "EUR", currencyAmount, amount, ...more })
  const refused = ({ status, body }: { status: number; body: { code: string; line?: number; field?: string } }) => [status, body.code, body.line, body.field]

  it("u4-D-13.10: money of an account in euros is entered in euros and in manats; the account says the currency, whatever a row says", async () => {
    const x = await began()
    const { choice } = await readOf(x, "money")
    expect(choice.bankAccounts.map((one) => [one.id, one.currency])).toEqual([[x.manats, ""], [x.euros, "EUR"]])
    expect(choice.bankAccountCodes).toEqual({ [x.manats]: "223.01", [x.euros]: "223.21" })
    expect(refused(await enter(x, "money", [{ place: "bank", bankAccountId: x.euros, amount: "1880" }]))).toEqual([400, "OPENING_ROW", 1, "currencyAmount"])
    expect(refused(await enter(x, "money", [{ place: "bank", bankAccountId: x.euros, currencyAmount: "1000", amount: "" }]))).toEqual([400, "OPENING_ROW", 1, "amount"])
    const card = await entered(x, "money", [{ place: "bank", bankAccountId: x.manats, amount: "500", currency: "USD", currencyAmount: "3" }, { place: "bank", bankAccountId: x.euros, currencyAmount: "1000", amount: "1880" }, { place: "cash", amount: "20", currency: "EUR", currencyAmount: "10" }])
    expect(card.lines.map((one) => [one.currency, one.currencyAmount, one.amount])).toEqual([["", "0.00", "500.00"], ["EUR", "1000.00", "1880.00"], ["", "0.00", "20.00"]])
    expect(card.total).toBe("2400.00")
    expect(await wrote(card.id!)).toEqual(["221.01 000 20.00", "223.01 000 500.00", "223.21 000 1880.00"])
    expect((await held(x)).money).toEqual(["1000.00", "1880.00"])
    const page = await look(x)
    expect(page.money).toEqual([expect.objectContaining({ bankAccountId: x.euros, currencyAmount: "1000.00", amount: "1880.00" })])
    // Written again as it stands, it moves nothing.
    await entered(x, "money", card.lines.map(({ counterpartyName: _a, contractName: _b, cardNumber: _c, used: _d, ...line }) => line))
    expect((await held(x)).money).toEqual(["1000.00", "1880.00"])
  })

  it("u4-D-13.11: a debt and an advance in euros stand under a contract in euros and are paid in euros; there is no VAT in them", async () => {
    const x = await began(), coffee = await item("Qəhvə")
    const card = await entered(x, "suppliers", [owed(x, "500", "940", { paperNumber: "GT-207", paperDate: "2026-10-04", includesVat: true, vatKind: "vat18", vatWaits: true }), owed(x, "200", "376", { debtKind: "advance" }), { debtKind: "debt", counterpartyId: x.party, vatKind: "exempt", amount: "118" }])
    expect(card.lines.map((one) => [one.contractId === x.contract, one.currency, one.currencyAmount, one.vatKind, one.includesVat, one.vatWaits])).toEqual([[true, "EUR", "500.00", "exempt", false, false], [true, "EUR", "200.00", "exempt", false, false], [false, "", "0.00", "exempt", false, false]])
    expect(await wrote(card.id!)).toEqual(["000 531.01 118.00", "000 531.21 940.00", "243.21 000 376.00"])
    expect((await readOf(x, "vat")).document.lines).toEqual([])
    // The advance goes to the first goods from there, and the rest of both invoices is paid in euros: the invoice of before the books is known by its own number.
    await paid(buyEuros(x, "2026-11-02", "2000", "3800"))
    await brought(bring(x, [{ itemId: coffee, quantity: "1", price: "300" }], "2026-11-03"))
    expect((await look(x)).debts.map((one) => [one.number, one.currencyAmount, one.debtKind])).toEqual([["GT-207", "500.00", "debt"], [expect.stringMatching(/-\d{6}$/), "100.00", "debt"]])
    const payment = await paid(paySupplier(x, "2026-11-20", "600"))
    expect(payment.repaid.map((one) => [one.number.endsWith("GT-207"), one.currencyAmount, one.amount])).toEqual([[true, "500.00", "1000.00"], [false, "100.00", "200.00"]])
    expect((await held(x)).debt).toEqual(["0.00", "0.00"])
    // What is being paid is not taken away.
    expect(refused(await enter(x, "suppliers", []))).toEqual([409, "OPENING_ROW_USED", undefined, undefined])
  })

  it("u4-D-13.11: without a contract in the currency one is made by itself; of two a person chooses, and a contract of another currency does not do", async () => {
    const x = await began()
    const first = await entered(x, "suppliers", [owed(x, "100", "170", { currency: "USD" }), owed(x, "50", "85", { currency: "USD" })])
    expect([first.lines[0].contractName, first.lines[0].contractId === first.lines[1].contractId]).toEqual(["Müqavilə, USD", true])
    expect(refused(await enter(x, "suppliers", [owed(x, "100", "170", { currency: "USD", contractId: x.contract })])).slice(0, 2)).toEqual([409, "CONTRACT_CURRENCY"])
    good(await agree(x, "EUR"))
    expect(refused(await enter(x, "suppliers", [owed(x, "100", "188")]))).toEqual([400, "OPENING_ROW", 1, "contractId"])
    expect((await entered(x, "suppliers", [owed(x, "100", "188", { contractId: x.contract })])).total).toBe("188.00")
  })

  it("u4-D-13.12: manats of the previous program are taken as they are, and the closing of the first month writes what they differ by", async () => {
    const x = await began()
    // By the rate it would be 940,00 and 1 880,00.
    const money = await entered(x, "money", [{ place: "bank", bankAccountId: x.euros, currencyAmount: "1000", amount: "1900" }])
    const debts = await entered(x, "suppliers", [owed(x, "500", "935.5"), owed(x, "200", "380", { debtKind: "advance" })])
    expect([await wrote(money.id!), await wrote(debts.id!)]).toEqual([["223.21 000 1900.00"], ["000 531.21 935.50", "243.21 000 380.00"]])
    await close(x, "2026-11")
    const rate = await operationOf(x, "2026-11")
    expect(rate?.state).toBe("done")
    // On 30 November a euro is 1,95: 1 000 are 1 950, a debt of 500 is 975, an advance of 200 is 390.
    expect(await held(x)).toEqual({ money: ["1000.00", "1950.00"], debt: ["300.00", "585.00"] })
    expect([await balance(x, "223.21", "2026-11-30"), await balance(x, "531.21", "2026-11-30"), await balance(x, "243.21", "2026-11-30")]).toEqual(["1950.00", "-975.00", "390.00"])
    expect([await balance(x, "611.08", "2026-11-30"), await balance(x, "731.08", "2026-11-30")]).toEqual(["-60.00", "39.50"])
    // The balances changed after the closing: the month asks to be closed again.
    await entered(x, "money", [{ place: "bank", bankAccountId: x.euros, currencyAmount: "1000", amount: "1880" }])
    expect((await operationOf(x, "2026-11"))?.state).not.toBe("done")
  })

  it("u4-D-13.13: another day brings the manats that stood by the rate to the new one and leaves the written ones; buyers and the cash desk know manats alone", async () => {
    // A case above wrote a rate of that evening by hand.
    good(await writeRate("EUR", EVE, null))
    const x = await began()
    await entered(x, "suppliers", [owed(x, "500", "940"), owed(x, "100", "190")])
    await setDay(x, "2026-11-30")
    expect((await readOf(x, "suppliers")).document.lines.map((one) => one.amount)).toEqual(["975.00", "190.00"])
    expect((await held(x)).debt).toEqual(["600.00", "1165.00"])
    expect(refused(await enter(x, "customers", [owed(x, "100", "188")]))).toEqual([409, "OPENING_MANATS_ONLY", 1, undefined])
    expect((await enter(x, "suppliers", [owed(x, "100", "188", { currency: "XXX" })])).status).toBe(400)
  })

  it("u4-D-13.13: the table of debts takes a currency by its code or its sign; without manats they are counted by the rate, and a buyer has none", async () => {
    const x = await began(), name = (await rows((db) => db.company.findFirst({ where: { id: x.party } })) as { name: string }).name
    const send = async (of: string, lines: string[][]) => {
      const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("x")
      sheet.addRow(["Kontragent", "Borc və ya avans", "Sənədin nömrəsi", "Qalıq", "ƏDV 18% daxildir", "Valyuta", "Məbləğ (valyuta)"])
      for (const line of lines) sheet.addRow(line)
      const form = new FormData()
      form.set("file", new File([new Uint8Array(await book.xlsx.writeBuffer())], "debts.xlsx"))
      form.set("section", of)
      return good<{ lines: DebtRow[]; bad: { row: number; problems: { column: string; problem: string }[] }[] }>(await call(openingFile.POST(new NextRequest(`${ACCOUNTING}/opening/file`, { method: "POST", body: form }))))
    }
    const table = [[name, "borc", "GT-1", "", "bəli", "eur", "1 200,50"], [name, "avans", "", "170", "", "$", "100"], [name, "borc", "7", "118", "bəli", "AZN", ""], [name, "borc", "8", "", "", "EUR", ""], [name, "borc", "9", "10", "", "dinar", "5"], [name, "borc", "10", "", "", "", ""]]
    const read = await send("suppliers", table)
    expect(read.lines.map((one) => [one.debtKind, one.currency, one.currencyAmount, one.amount, one.includesVat])).toEqual([["debt", "EUR", "1200.50", "", false], ["advance", "USD", "100.00", "170.00", false], ["debt", "", "", "118.00", true]])
    expect(read.bad.map((one) => [one.row, one.problems[0].column, one.problems[0].problem])).toEqual([[5, "Məbləğ (valyuta)", "required"], [6, "Valyuta", "unknownCurrency"], [7, "Qalıq", "required"]])
    expect((await send("customers", table.slice(0, 1))).bad[0].problems).toEqual([{ column: "Valyuta", problem: "buyerInManats" }])
  })
})

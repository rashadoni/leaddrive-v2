/**
 * What is looked at before a month is closed, on a real Postgres (ERP card 045; rules D-5.10–D-5.11, D-5.13, D-4.3, E-09): each check names its own number, almost
 * all of them only warn, a document without an account and the books beside the entries make the state of the month. Written and read by the real routes; the
 * application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { MonthCheck, MoneyPlace } from "@/lib/erp/month-checks"
import type { NamedBookRow } from "@/lib/erp/month-checks-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { ReturnCard } from "@/lib/erp/returns-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_mck_${process.pid}_${Date.now()}`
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
const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
const ORG = "erp-mck-tenant"
const OTHER = "erp-mck-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_month_balances",
  "erp_month_runs", "erp_month_operations",
  "erp_vat_decisions", "erp_trial_steps", "erp_opening_checks",
  "erp_payment_lines", "erp_vat_offset_lines", "erp_opening_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
  "acc_entries", "erp_operation_lines", "wh_value_balances", "wh_value_entries", "erp_supplier_items", "erp_vat_events", "erp_settlements", "erp_facts", "erp_contracts",
  "erp_account_rules", "erp_eqaime_entries", "erp_posting_receipts", "wh_balances", "wh_stock_moves", "erp_postings",
  "erp_document_lines", "erp_documents", "erp_document_counters", "erp_accounting_parameters",
  "erp_posting_settings", "erp_cost_items", "erp_other_income_expenses", "erp_warehouse_responsibles", "erp_warehouses",
  "erp_counterparty_folders", "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders",
  "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts",
]
const MIGRATIONS = [
  "20270302090000_erp_legal_entities", "20270303090000_erp_accounts", "20270304090000_erp_accounting_settings", "20270305090000_erp_nomenclature",
  "20270306090000_erp_nomenclature_item_links", "20270308090000_erp_warehouses_counterparties", "20270310090000_erp_document_frame",
  "20270311090000_erp_receipt_posting", "20270314090000_erp_sale_posting", "20270315090000_erp_stock_in_out",
  "20270316090000_erp_transfer_stocktaking", "20270317090000_erp_eqaime_marks", "20270321090000_erp_access_and_account_rules",
  "20270323090000_erp_contracts_debt_facts", "20270324090000_erp_receipt_from_eqaime", "20270325090000_erp_cost_of_goods",
  "20270326090000_erp_document_entries", "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close", "20270412090000_erp_month_balances",
]

describe.skipIf(!databaseUrl)("the checks before a month is closed, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let moneyRoute!: typeof import("@/app/api/v1/accounting/month/money/route")
  let booksRoute!: typeof import("@/app/api/v1/accounting/reports/books/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let offsets!: typeof import("@/app/api/v1/accounting/vat/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let returned!: typeof import("@/app/api/v1/warehouse/returns/[kind]/route")
  let numbers!: typeof import("@/app/api/v1/warehouse/eqaime/numbers/[id]/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  /** An administrator by the role, or a person with one of the profiles. */
  const as = (who: string, orgId = ORG) => {
    const role = who === "admin" ? "admin" : "sales"
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const good = <T>(answer: { status: number; body: { data: T } }): T => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let nth = 0
  /** An organization whose goods have a cost from the first month. */
  const firm = async () => {
    const id = `firm-${++nth}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${nth} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date("2025-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    return id
  }
  type Card = DocumentCard & { cost: { total: string } | null; updatedAt: string }
  const at = (day: string) => (day.includes("T") ? day : `${day}T12:00:00`)
  const document = async (kind: string, entity: string, day: string, quantity: string, more: Record<string, unknown> = {}, line: object = {}) => good<{ document: Card }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), post: true, lines: [{ itemId: "goods", quantity, ...line }], ...more,
  }), ctx({ kind })))).document
  /** Goods come by «Оприходование» at a price and leave by «Списание» at what they cost: neither needs a counterparty. */
  const bring = (entity: string, day: string, quantity: string, price: string) => document("surplus", entity, day, quantity, {}, { price })
  const take = (entity: string, day: string, quantity: string) => document("writeoff", entity, day, quantity)
  /** A buyer or a supplier with one contract. */
  const party = async (entity: string, kind: "supplier" | "customer", name: string) => {
    const id = `party-${++nth}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } }))
    return { id, contract: good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId: id, number: "1" })))).contract.id }
  }
  type Party = Awaited<ReturnType<typeof party>>
  /** An invoice of goods with 18 % on top. */
  const invoice = (kind: "receipt" | "sale", entity: string, with_: Party, day: string, quantity: string, price: string, itemId = "goods") =>
    document(kind, entity, day, quantity, { priceMode: "on_top", counterpartyId: with_.id, contractId: with_.contract }, { itemId, price, vatRate: "18" })
  const bank = (entity: string, id = `kb-${entity}`) => rls.runWithRlsBypass(() => prisma.bankAccount.create({ data: { organizationId: ORG, id, legalEntityId: entity, accountKind: "settlement", accountName: "kb", bankName: "Kapital Bank", accountNumber: `AZ00${id}`, currency: "AZN" } }))
  const pay = async (kind: "bank_in" | "bank_out" | "cash_in", entity: string, with_: Party, day: string, amount: string, more: object = {}) => good<{ payment: PaymentCard }>(await call(payments.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
    legalEntityId: entity, ...(kind === "cash_in" ? {} : { bankAccountId: `kb-${entity}` }), operation: kind === "bank_out" ? "supplier_payment" : "customer_payment", date: `${day}T12:00:00`, counterpartyId: with_.id, post: true,
    lines: [{ amount, contractId: with_.contract, vatRate: "18", vatKind: "vat18", repay: "auto" }], ...more,
  }), ctx({ kind })))).payment

  const page = async (entity: string, month?: string) => good<{ month: MonthClose; mayClose: boolean }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${entity}${month ? `&month=${month}` : ""}`))))
  const month = async (entity: string, of: string) => (await page(entity, of)).month
  const ask = (body: object) => call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", body)))
  /** «Выполнить закрытие месяца», asked for until it is done, as the screen does. */
  const carry = async (body: object): Promise<{ closed: string[]; turns: number }> => {
    for (let turns = 1; ; turns += 1) {
      const { closed } = good<MonthProgress>(await ask(body))
      if (closed) return { closed, turns }
      expect(turns).toBeLessThan(12)
    }
  }
  const close = (entity: string, of: string) => carry({ action: "close", legalEntityId: entity, month: of })
  const states = (close: MonthClose) => close.operations.map((one) => [one.operation, one.state])
  const code = ({ status, body }: { status: number; body: { code?: string } }) => [status, body?.code]
  const money = async (entity: string, of: string) => good<{ places: MoneyPlace[]; mayWrite: boolean }>(await call(moneyRoute.GET(req(`${ACCOUNTING}/month/money?organization=${entity}&month=${of}`))))
  const say = (entity: string, of: string, amount: string | null, bankAccountId = `kb-${entity}`) => call(moneyRoute.PUT(req(`${ACCOUNTING}/month/money`, "PUT", { legalEntityId: entity, month: of, bankAccountId, amount })))
  const books = async (entity: string, from: string, to: string) => good<{ rows: NamedBookRow[]; notReflected: number }>(await call(booksRoute.GET(req(`${ACCOUNTING}/reports/books?organization=${entity}&from=${from}&to=${to}`))))
  const check = (close: MonthClose, key: MonthCheck["key"]) => close.checks!.find((one) => one.key === key)!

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
    sql(scratch!.adminDb, `DROP TABLE ${BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${MIGRATIONS.map((one) => readFileSync(`prisma/migrations/${one}/migration.sql`, "utf8")).join("\n")}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries", "erp_trial_steps" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    moneyRoute = await import("@/app/api/v1/accounting/month/money/route")
    booksRoute = await import("@/app/api/v1/accounting/reports/books/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    offsets = await import("@/app/api/v1/accounting/vat/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    returned = await import("@/app/api/v1/warehouse/returns/[kind]/route")
    numbers = await import("@/app/api/v1/warehouse/eqaime/numbers/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "LD Mal", unit: "ədəd", erpKind: "goods", price: 10 } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      // The goods have a cost from the first month of the books, so their balance has an entry.
      await prisma.erpPostingSettings.upsert({ where: { organizationId: ORG }, create: { organizationId: ORG, costFrom: new Date("2025-12-01T00:00:00Z") }, update: { costFrom: new Date("2025-12-01T00:00:00Z") } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
  })

  it("u4-D-5.10, u4-D-5.10.1, u4-D-5.10.2, u4-D-5.10.3: what is not posted, what is below zero and what waits for its e-qaimə are counted and named; none of them holds the month", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bring(entity, "2026-01-05", "5", "100")
    for (const day of ["2026-01-07", "2026-01-09", "2026-02-02"]) await document("surplus", entity, day, "1", { post: false }, { price: "10" })
    const sold = await invoice("sale", entity, buyer, "2026-01-12", "5", "150")
    await rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: ORG }, data: { allowNegativeStock: true } }))
    await take(entity, "2026-01-20", "3")
    await rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: ORG }, data: { allowNegativeStock: false } }))
    const open = await month(entity, "2026-01")
    expect([check(open, "drafts").count, check(open, "drafts").documents.map((one) => [one.kind, one.date.slice(0, 10)])]).toEqual([2, [["surplus", "2026-01-07"], ["surplus", "2026-01-09"]]])
    expect([check(open, "negative").state, check(open, "negative").names]).toEqual(["look", ["LD Mal"]])
    expect(check(open, "eqaime")).toMatchObject({ state: "look", count: 1, day: "2026-01-12", documents: [{ id: sold.id, number: sold.number, counterpartyName: "LD Alıcı MMC" }] })
    // Below zero by the end of a day of January, and still in February, though nothing moved in it.
    expect(check(await month(entity, "2026-02"), "negative").count).toBe(1)
    expect((await close(entity, "2026-01")).closed).toEqual(["2026-01"])
    expect((await month(entity, "2026-01")).state).toBe("done")
  })

  it("u4-D-5.10.6: while a document has no account the month is not «Выполнено»; the account set, it is, and nothing is closed again", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    const odd = `odd-${++nth}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id: odd, name: "LD Fincan", unit: "ədəd", erpKind: "goods", price: 10 } }))
    const bought = await invoice("receipt", entity, supplier, "2026-01-12", "5", "100", odd)
    await close(entity, "2026-01")
    expect((await month(entity, "2026-01")).state).toBe("done")
    // A kind of goods that has no account of its own.
    await rls.runWithRlsBypass(() => prisma.product.update({ where: { id: odd }, data: { erpKind: "services" } }))
    const waits = await month(entity, "2026-01")
    expect([waits.state, waits.toClose, states(waits)]).toEqual(["failed", [], [["repost", "done"], ["cost_adjustment", "done"]]])
    expect(check(waits, "accounts")).toMatchObject({ state: "stops", count: 1, documents: [{ id: bought.id, kind: "receipt" }] })
    // The row of months says so too, whichever of them is opened.
    expect((await month(entity, "2026-02")).months.find((one) => one.month === "2026-01")!.state).toBe("failed")
    // The entry that is missing is what the two books differ by: the goods by their cost, and the supplier by the same sum.
    expect(check(waits, "books")).toMatchObject({ state: "error", count: 2, sum: "1000.00" })
    await rls.runWithRlsBypass(() => prisma.product.update({ where: { id: odd }, data: { erpKind: "goods" } }))
    const settled = await month(entity, "2026-01")
    expect([settled.state, check(settled, "accounts").state, check(settled, "books")]).toEqual(["done", "fine", expect.objectContaining({ state: "fine", count: 0, sum: null })])
  })

  it("u4-D-5.10.4, u4-D-5.10.5: bank and cash have the four figures of the month; what the statement says is written, compared and explained, and changes nothing", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bank(entity)
    await bring(entity, "2026-01-05", "10", "100")
    await invoice("sale", entity, buyer, "2026-01-10", "10", "200")
    await pay("bank_in", entity, buyer, "2026-01-15", "1000")
    await pay("bank_in", entity, buyer, "2026-02-03", "500", { bankConfirmed: true })
    await pay("cash_in", entity, buyer, "2026-02-04", "200")
    const { places } = await money(entity, "2026-02")
    expect(places.map((one) => [one.name, one.opening, one.came, one.went, one.closing, one.said, one.unconfirmed])).toEqual([["Kapital Bank", "1000.00", "500.00", "0.00", "1500.00", null, 0], ["", "0.00", "200.00", "0.00", "200.00", null, 0]])
    expect([(await money(entity, "2026-01")).places[0].unconfirmed, check(await month(entity, "2026-02"), "money")]).toEqual([1, expect.objectContaining({ state: "look", count: 2, sum: null })])
    good(await say(entity, "2026-02", "1620"))
    good(await say(entity, "2026-02", "200", ""))
    expect(check(await month(entity, "2026-02"), "money")).toMatchObject({ state: "look", count: 1, sum: "120.00" })
    // The statement is loaded: it offers the balance of the last day, and names the line that is not in the books.
    await rls.runWithRlsBypass(async () => {
      const statement = await prisma.bankStatement.create({ data: { organizationId: ORG, bankAccountId: `kb-${entity}`, fileName: "x", fileKey: "x", format: "mt940", currency: "AZN", periodFrom: new Date("2026-02-01T00:00:00Z"), periodTo: new Date("2026-03-02T00:00:00Z"), openingBalance: "1000", closingBalance: "1700", lineCount: 2, addedCount: 2 } })
      for (const [day, amount] of [["2026-02-27", "120"], ["2026-03-02", "80"]]) await prisma.bankStatementLine.create({ data: { organizationId: ORG, bankAccountId: `kb-${entity}`, statementId: statement.id, lineKey: day, bookedAt: new Date(`${day}T00:00:00Z`), direction: "in", amount, currency: "AZN" } })
    })
    const [now] = (await money(entity, "2026-02")).places
    expect([now.offered, now.said, now.saidBy, now.waiting]).toEqual(["1620.00", "1620.00", "chief", { count: 1, sum: "120.00" }])
    const before = await rows(`SELECT COUNT(*)::int AS n FROM erp_postings WHERE "organizationId" = $1`, ORG)
    good(await say(entity, "2026-02", "1500"))
    expect([check(await month(entity, "2026-02"), "money").state, await rows(`SELECT COUNT(*)::int AS n FROM erp_postings WHERE "organizationId" = $1`, ORG)]).toEqual(["fine", before])
    good(await say(entity, "2026-02", null))
    expect((await money(entity, "2026-02")).places[0].said).toBeNull()
    expect([code(await say(entity, "2026-02", "1", "kb-nobody")), code(await say(entity, "2099-01", "1"))]).toEqual([[404, "BANK_ACCOUNT_NOT_FOUND"], [409, "MONTH_AHEAD"]])
  })

  it("u4-D-5.10.7, u4-D-5.10.8, u4-D-4.3#045: by each account and object the books stand beside the entries in three lines; what was written by hand stands apart and is no difference", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC"), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bank(entity)
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await invoice("sale", entity, buyer, "2026-02-10", "4", "200")
    await pay("bank_in", entity, buyer, "2026-02-15", "1000")
    await pay("bank_out", entity, supplier, "2026-02-16", "300")
    const { rows: all } = await books(entity, "2026-02-01", "2026-02-28")
    const said = (row: NamedBookRow) => [row.section, row.accounts.join(), row.name, row.book.opening, row.book.came, row.book.went, row.book.closing]
    expect(all.map(said)).toEqual([
      ["money", "223.01", expect.stringContaining("Kapital Bank"), "0.00", "1000.00", "300.00", "700.00"], ["goods", "205.01", "LD Mal", "1000.00", "0.00", "400.00", "600.00"],
      ["suppliers", "531.01", "LD Təchizatçı MMC", "1180.00", "0.00", "300.00", "880.00"], ["customers", "211.01", "LD Alıcı MMC", "0.00", "944.00", "944.00", "0.00"], ["customers", "543.01", "LD Alıcı MMC", "0.00", "56.00", "0.00", "56.00"],
    ])
    for (const row of all) expect([row.entries, row.difference.closing, row.differsAtEnd, row.differsInPeriod, row.manual]).toEqual([row.book, "0.00", false, false, null])
    // An entry by hand on the supplier's account: the debt of the invoice is as it was.
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: "2026-02-20T10:00:00", comment: "", lines: [{ debit: "531.01", debitAbout: [{ kind: "counterparties", id: supplier.id, text: "" }], credit: "611.10", creditAbout: [], amount: "50", content: "Düzəliş" }] }))))
    const [hand] = (await books(entity, "2026-02-01", "2026-02-28")).rows.filter((row) => row.section === "suppliers")
    expect([hand.book.closing, hand.entries.closing, hand.manual, hand.differsAtEnd]).toEqual(["880.00", "880.00", { opening: "0.00", came: "0.00", went: "50.00", closing: "-50.00" }, false])
    expect(check(await month(entity, "2026-02"), "books").state).toBe("fine")
    expect(code(await call(booksRoute.GET(req(`${ACCOUNTING}/reports/books?organization=${entity}&from=2026-02-28&to=2026-02-01`))))).toEqual([400, "INVALID"])
  })

  it("u4-D-5.11: the VAT of the month is a document of its own and no operation of the closing: until it is posted the check says how much waits", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    await bank(entity)
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await pay("bank_out", entity, supplier, "2026-01-16", "1180")
    const open = await month(entity, "2026-01")
    expect([open.operations.map((one) => one.operation), check(open, "vat")]).toEqual([["repost", "cost_adjustment"], expect.objectContaining({ state: "look", count: 1, sum: "180.00" })])
    const { rows: lines } = good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=2026-01-31`))))
    good(await call(offsets.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: entity, month: "2026-01", balancesOn: "2026-01-31", comment: "", post: true, lines: lines.map(({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })) }))))
    expect(check(await month(entity, "2026-01"), "vat")).toMatchObject({ state: "fine", sum: "180.00" })
  })

  it("u3-E-09#045: a return the other side has not confirmed is named with the last day it can; it holds nothing, and confirmed it is fine", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bring(entity, "2026-01-05", "10", "100")
    const sold = await invoice("sale", entity, buyer, "2026-01-10", "10", "200")
    // Nothing went back: there is nothing to say of it.
    expect((await month(entity, "2026-01")).checks!.some((one) => one.key === "returns")).toBe(false)
    const back = async (day: string, quantity: string, more: object = {}) => good<{ document: ReturnCard }>(await call(returned.POST(req(`${WAREHOUSE}/returns/customer_return`, "POST", { sourceId: sold.id, date: `${day}T12:00:00`, post: true, lines: [{ lineNo: 1, quantity }], ...more }), ctx({ kind: "customer_return" })))).document
    const confirm = async (card: ReturnCard, confirmedOn: string) => good(await call(numbers.PATCH(req(`${WAREHOUSE}/eqaime/numbers/${card.id}`, "PATCH", { confirmedOn, updatedAt: card.updatedAt }), ctx({ id: card.id }))))
    const early = await back("2026-01-20", "2")
    // Its e-qaimə was issued in February: it has that month to be confirmed.
    const late = await back("2026-01-31", "1", { incomingNumber: "MT260212345678", incomingDate: "2026-02-02" })
    const open = check(await month(entity, "2026-01"), "returns")
    expect(open).toMatchObject({ state: "look", count: 2, day: "2026-01-31", documents: [{ id: early.id, kind: "customer_return", number: early.number, counterpartyName: "LD Alıcı MMC" }, { id: late.id }] })
    expect([(await close(entity, "2026-01")).closed, (await month(entity, "2026-01")).state]).toEqual([["2026-01"], "done"])
    await confirm(early, "2026-01-25")
    expect(check(await month(entity, "2026-01"), "returns")).toMatchObject({ state: "look", count: 1, day: "2026-02-28", documents: [{ id: late.id }] })
    await confirm(late, "2026-02-03")
    const after = await month(entity, "2026-01")
    expect([check(after, "returns"), after.state]).toEqual([expect.objectContaining({ state: "fine", count: 0, day: null, documents: [] }), "done"])
  })

  it("u4-D-5.13: one person closes the month of an organization at a time, and the other is told who", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "100", "10")
    for (let day = 6; day < 32; day += 1) await take(entity, `2026-01-${String(day).padStart(2, "0")}`, "1")
    await bring(entity, "2026-01-02", "5", "20")
    expect(good<MonthProgress>(await ask({ action: "close", legalEntityId: entity, month: "2026-01" })).closed).toBeNull()
    as("admin")
    expect(await ask({ action: "close", legalEntityId: entity, month: "2026-01" })).toMatchObject({ status: 409, body: { code: "MONTH_BUSY", by: "chief" } })
    // Another organization is closed meanwhile.
    expect((await close(await firm(), "2026-01")).closed).toEqual(["2026-01"])
  })

  it("who may: the accountant writes what the statement says, the storekeeper sees nothing, another company finds nothing; before the books there is nothing to check", async () => {
    as("chief")
    const entity = await firm()
    await bank(entity)
    await bring(entity, "2026-02-05", "10", "100")
    expect([(await month(entity, "2026-01")).checks, (await month(entity, "2026-02")).checks!.map((one) => one.key)]).toEqual([null, ["drafts", "negative", "eqaime", "money", "accounts", "books"]])
    as("accountant")
    expect([(await money(entity, "2026-02")).mayWrite, (await say(entity, "2026-02", "0")).status]).toEqual([true, 200])
    as("storekeeper")
    expect([(await call(moneyRoute.GET(req(`${ACCOUNTING}/month/money?organization=${entity}&month=2026-02`)))).status, (await say(entity, "2026-02", "1")).status, (await call(booksRoute.GET(req(`${ACCOUNTING}/reports/books?organization=${entity}&from=2026-02-01&to=2026-02-28`)))).status]).toEqual([403, 403, 403])
    as("admin", OTHER)
    expect([(await call(moneyRoute.GET(req(`${ACCOUNTING}/month/money?organization=${entity}&month=2026-02`)))).status, (await say(entity, "2026-02", "1")).status]).toEqual([404, 404])
  })
})

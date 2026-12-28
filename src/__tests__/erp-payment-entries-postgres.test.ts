/**
 * What a payment writes to the accounts, on a real Postgres (ERP card 033; rules D-13–D-18, D-16a, S-01b, D-20–D-25a, D-36): the payment
 * is posted by the real routes, and its entries are read as «ДтКт» reads them — from the facts and the rules of accounts of their
 * day. The sums are the program's own examples. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { contentWord } from "@/lib/erp/entry-analytics"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { Effect } from "@/lib/erp/operations-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { NotReflected } from "@/lib/erp/reflection-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_pent_${process.pid}_${Date.now()}`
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
const ORG = "erp-pent-tenant"
const OTHER = "erp-pent-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]



interface Doc { id: string; number: string; date: string; updatedAt: string; contractId: string }
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null; debtAccount?: string }

describe.skipIf(!databaseUrl)("the entries of the documents of money on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let state!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let reversible!: typeof import("@/app/api/v1/accounting/operations/reversible/route")
  let missing!: typeof import("@/app/api/v1/accounting/not-reflected/route")
  let summary!: typeof import("@/app/api/v1/accounting/summary/route")
  let affected!: typeof import("@/app/api/v1/accounting/account-rules/affected/route")
  let ledger!: typeof import("@/lib/erp/entries-store")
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


  let count = 0
  const party = async (name = "Tərəfdaş") => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `${name} ${count}` } }))
    return id
  }
  const contract = async (kind: "supplier" | "customer" | "other", counterpartyId: string, more: object = {}) =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId, number: `${++count}`, ...more })))).contract.id
  /** A posted receipt or sale for a sum with VAT 18 % inside: 1 180,00 is 1 000,00 of goods and 180,00 of VAT. */
  const invoice = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, total: string, date: string, legalEntityId = "ld") => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId, warehouseId: "main", priceMode: "in_sum", counterpartyId, contractId, date, post: true, lines: [{ itemId: "goods", quantity: "1", price: total, vatRate: "18" }],
  }), ctx({ kind })))).document

  const send = (kind: MoneyKind | string, body: object) => call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb" } : {}), ...body }), ctx({ kind })))
  const paid = async (kind: MoneyKind, body: object) => good<{ payment: PaymentCard }>(await send(kind, { post: true, ...body })).payment
  const line = (amount: string, contractId: string | null, more: Partial<Line> = {}): Line => ({ amount, contractId, vatRate: "18", vatKind: "vat18", ...more })
  const press = (card: PaymentCard, action: string, key?: string) => call(state.POST(req(`${ACCOUNTING}/payments/${card.kind}/${card.id}/state`, "POST", { action, ...(key ? { key } : {}) }), ctx({ kind: card.kind, id: card.id })))
  const money = async () => Object.fromEntries((await rows<{ place: string; amount: string }>(`SELECT "bankAccountId" AS place, amount::text FROM erp_cash_balances WHERE "legalEntityId" = 'ld'`)).map((row) => [row.place || "cash", row.amount]))
  const refusal = async (answer: Promise<{ status: number; body: { code: string; field?: string } }>) => { const { status, body } = await answer; return [status, body.code, body.field] }
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const wrote = (told: Movements) => told.entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** The entries of a document: the two accounts and the sum. */
  const entries = async (id: string) => wrote(await moves(id))
  /** What stands under an account: a document by its id, the others by name. */
  const under = (side: Movements["entries"][number]["debit"]) => Object.fromEntries(side.about.map((value) => [value.kind, value.document?.id ?? value.text]))
  const nameOf = async (id: string) => (await rows<{ name: string }>(`SELECT name FROM companies WHERE id = $1`, id))[0].name
  const OUR_BANK = "AZ00kb, Kapital Bank"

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
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    state = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    reversible = await import("@/app/api/v1/accounting/operations/reversible/route")
    missing = await import("@/app/api/v1/accounting/not-reflected/route")
    summary = await import("@/app/api/v1/accounting/summary/route")
    affected = await import("@/app/api/v1/accounting/account-rules/affected/route")
    ledger = await import("@/lib/erp/entries-store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "plain", shortName: "LD PLAIN", name: "LD PLAIN MMC", prefix: "LP", voen: "1234567891" } })
      // The policy names accounts of the chart, which the program lays when the books are first opened.
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      // «Выделение НДС из дохода»: on at one organization and off at the other.
      for (const [legalEntityId, on] of [["ld", true], ["plain", false]] as const) await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId, validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: on, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.bankAccount.create({ data: { organizationId: ORG, id: "pb", legalEntityId: "plain", accountKind: "settlement", accountName: "pb", bankName: "ABB", accountNumber: "AZ00pb", currency: "AZN" } })
      for (const [id, accountKind, currency] of [["kb", "settlement", "AZN"], ["vat", "vat_deposit", "AZN"], ["usd", "settlement", "USD"]]) await prisma.bankAccount.create({ data: { organizationId: ORG, id, legalEntityId: "ld", accountKind, accountName: id, bankName: "Kapital Bank", accountNumber: `AZ00${id}`, currency } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    // Goods to sell from: the sales below take one each.
    as("admin")
    const first = await party("Anbar"), deal = await contract("supplier", first)
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: first, contractId: deal, date: "2026-01-05T10:00:00", post: true, lines: [{ itemId: "goods", quantity: "1000", price: "1", vatRate: "none" }] }), ctx({ kind: "receipt" }))))
    const theirs = await contract("supplier", first, { legalEntityId: "plain" })
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "plain", warehouseId: "main", counterpartyId: first, contractId: theirs, date: "2026-01-05T10:00:00", post: true, lines: [{ itemId: "goods", quantity: "1000", price: "1", vatRate: "none" }] }), ctx({ kind: "receipt" }))))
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

  it("u3-D-13: paying a supplier from the bank is one entry of the whole sum, with the invoice under it from the start", async () => {
    as("accountant")
    const supplier = await party("Kofe İdxal"), deal = await contract("supplier", supplier)
    const bought = await invoice("receipt", supplier, deal, "11800", "2026-02-02T10:00:00")
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("11800", deal)] })
    const told = await moves(card.id)
    expect(wrote(told)).toEqual([["531.01", "223.01", "11800.00"]])
    expect(told.entries[0]).toMatchObject({ kind: "payment.supplier", date: "2026-02-10T10:00:00" })
    expect(under(told.entries[0].debit)).toEqual({ counterparties: await nameOf(supplier), contracts: expect.any(String), settlementDocuments: bought.id })
    expect(under(told.entries[0].credit)).toEqual({ bankAccounts: OUR_BANK, cashFlowItems: "Tədarükçülərə (podratçılara) ödəniş" })
    // Two invoices of one payment are two entries, each under its own.
    const [second, third] = [await invoice("receipt", supplier, deal, "4720", "2026-02-11T10:00:00"), await invoice("receipt", supplier, deal, "1180", "2026-02-12T10:00:00")]
    const both = await moves((await paid("bank_out", { operation: "supplier_payment", date: "2026-02-13T10:00:00", counterpartyId: supplier, lines: [line("5000", deal)] })).id)
    expect(both.entries.map((entry) => [entry.debit.code, entry.amount, under(entry.debit).settlementDocuments]).sort()).toEqual([["531.01", "280.00", third.id], ["531.01", "4720.00", second.id]])
    // A draft has none, and what the payment names itself goes before the rules.
    const named = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-14T10:00:00", counterpartyId: supplier, moneyAccount: "224.04.1", lines: [line("100", deal, { debtAccount: "431.01" })] })
    expect(await entries(named.id)).toEqual([["431.01", "224.04.1", "100.00"]])
    await press(named, "unpost")
    expect((await call(movements.GET(req(`${ACCOUNTING}/movements?document=${named.id}`)))).body.code).toBe("DOCUMENT_NOT_POSTED")
  })

  it("u3-D-14: «Не погашать» is an advance on 243.01 under the payment itself, with no entry of VAT; by itself a payment goes to the old invoices", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await invoice("receipt", supplier, deal, "5900", "2026-02-02T10:00:00")
    const ahead = await moves((await paid("bank_out", { operation: "supplier_payment", date: "2026-02-05T10:00:00", counterpartyId: supplier, lines: [line("5900", deal, { repay: "none" })] })).id)
    expect([wrote(ahead), under(ahead.entries[0].debit).settlementDocuments]).toEqual([[["243.01", "223.01", "5900.00"]], ahead.document.id])
    const plain = await moves((await paid("bank_out", { operation: "supplier_payment", date: "2026-02-06T10:00:00", counterpartyId: supplier, lines: [line("5900", deal)] })).id)
    expect([wrote(plain), under(plain.entries[0].debit).settlementDocuments]).toEqual([[["531.01", "223.01", "5900.00"]], bought.id])
  })

  it("u3-D-15: the same from the cash desk stands on 221.01", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    await invoice("receipt", supplier, deal, "590", "2026-02-02T10:00:00")
    const told = await moves((await paid("cash_out", { operation: "supplier_payment", date: "2026-02-07T10:00:00", counterpartyId: supplier, lines: [line("700", deal)] })).id)
    expect(wrote(told)).toEqual([["531.01", "221.01", "590.00"], ["243.01", "221.01", "110.00"]])
    expect(under(told.entries[0].credit)).toEqual({ cashFlowItems: "Tədarükçülərə (podratçılara) ödəniş" })
  })

  it("u3-D-16: money from a buyer to the bank is one entry of the whole sum, under the sale it pays", async () => {
    as("accountant")
    const buyer = await party("Mağaza Şərq"), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "23600", "2026-02-03T10:00:00")
    const told = await moves((await paid("bank_in", { operation: "customer_payment", date: "2026-02-16T10:00:00", counterpartyId: buyer, lines: [line("23600", deal)] })).id)
    expect(wrote(told)).toEqual([["223.01", "211.01", "23600.00"]])
    expect([under(told.entries[0].credit), under(told.entries[0].debit)]).toEqual([{ counterparties: await nameOf(buyer), contracts: expect.any(String), settlementDocuments: sold.id }, { bankAccounts: OUR_BANK, cashFlowItems: "Alıcılardan ödəniş" }])
  })

  it("u3-D-16a: the VAT goes to the budget with the money only by the tick, which nothing sets by itself", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "23600", "2026-02-03T10:00:00")
    const body = { operation: "customer_payment", date: "2026-02-16T10:00:00", counterpartyId: buyer, lines: [line("23600", deal)] }
    const quiet = await paid("bank_in", body)
    expect([quiet.vatDue, await entries(quiet.id)]).toEqual([false, [["223.01", "211.01", "23600.00"]]])
    good(await press(quiet, "unpost"))
    const told = await moves((await paid("bank_in", { ...body, vatDue: true })).id)
    expect(wrote(told)).toEqual([["223.01", "211.01", "23600.00"], ["217.АВ", "521.02", "3600.00"]])
    expect([told.entries[1].date, under(told.entries[1].debit)]).toEqual(["2026-02-16T10:00:00", { counterparties: await nameOf(buyer), issuedInvoices: sold.id }])
    // More than one invoice and the rest ahead: each part by its own sum, together the VAT of the payment.
    const other = await party(), theirs = await contract("customer", other)
    await invoice("sale", other, theirs, "187.06", "2026-01-25T10:00:00"); await invoice("sale", other, theirs, "1680", "2026-02-05T10:00:00")
    const parts = await entries((await paid("bank_in", { ...body, counterpartyId: other, vatDue: true, lines: [line("1000", theirs)] })).id)
    expect(parts.map((one) => one.join(" ")).sort()).toEqual(["217.АВ 521.02 124.01", "217.АВ 521.02 28.53", "223.01 211.01 187.06", "223.01 211.01 812.94"])
  })

  it("u3-S-01b: with no VAT split off the tick gives no entry, and an advance too stands on 211.01 with no document under it", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer, { legalEntityId: "plain" })
    await invoice("sale", buyer, deal, "1180", "2026-02-03T10:00:00", "plain")
    const ofPlain = (more: object, repay = "auto") => paid("bank_in", { legalEntityId: "plain", bankAccountId: "pb", operation: "customer_payment", date: "2026-02-16T10:00:00", counterpartyId: buyer, lines: [line("1180", deal, { repay })], ...more })
    for (const repay of ["auto", "none"]) {
      const told = await moves((await ofPlain({ vatDue: true }, repay)).id)
      expect([wrote(told), under(told.entries[0].credit)], repay).toEqual([[["223.01", "211.01", "1180.00"]], { counterparties: await nameOf(buyer), contracts: expect.any(String) }])
    }
    // Without the tick an advance is an advance there as well.
    expect(await entries((await ofPlain({}, "none")).id)).toEqual([["223.01", "543.01", "1180.00"]])
  })

  it("u3-D-17: an advance of a buyer stands on 543.01 under the payment, and its VAT goes to the budget by the tick", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const body = { operation: "customer_payment", date: "2026-02-04T10:00:00", counterpartyId: buyer, lines: [line("11800", deal, { repay: "none" })] }
    const quiet = await moves((await paid("bank_in", body)).id)
    expect([wrote(quiet), under(quiet.entries[0].credit).settlementDocuments]).toEqual([[["223.01", "543.01", "11800.00"]], quiet.document.id])
    const told = await moves((await paid("bank_in", { ...body, vatDue: true })).id)
    expect([wrote(told), under(told.entries[1].debit)]).toEqual([[["223.01", "543.01", "11800.00"], ["217.АВ", "521.02", "1800.00"]], { counterparties: await nameOf(buyer), issuedInvoices: told.document.id }])
  })

  it("u3-D-18: the cash desk charges the VAT by itself, with the same day", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    await invoice("sale", buyer, deal, "2360", "2026-02-03T10:00:00")
    const came = await paid("cash_in", { operation: "customer_payment", date: "2026-02-08T10:00:00", counterpartyId: buyer, lines: [line("2360", deal)] })
    expect([came.vatDue, await entries(came.id)]).toEqual([false, [["221.01", "211.01", "2360.00"], ["217.АВ", "521.02", "360.00"]]])
    expect(await entries((await paid("cash_in", { operation: "customer_payment", date: "2026-02-08T11:00:00", counterpartyId: buyer, lines: [line("118", deal)] })).id)).toEqual([["221.01", "543.01", "118.00"], ["217.АВ", "521.02", "18.00"]])
    // At the rate 0 % there is nothing to charge.
    expect(await entries((await paid("cash_in", { operation: "customer_payment", date: "2026-02-08T12:00:00", counterpartyId: buyer, lines: [line("100", deal, { vatRate: "0", vatKind: "vat0" })] })).id)).toEqual([["221.01", "543.01", "100.00"]])
  })

  it("u3-D-20: a tax goes off the account the accountant named; the ticks of VAT change neither side", async () => {
    as("accountant")
    const told = await moves((await paid("bank_out", { operation: "tax", amount: "1800", costAccount: "521.10", date: "2026-02-20T10:00:00" })).id)
    expect([wrote(told), under(told.entries[0].credit)]).toEqual([[["521.10", "223.01", "1800.00"]], { bankAccounts: OUR_BANK, cashFlowItems: "Digər vergilər və rüsumlar" }])
    expect(await entries((await paid("bank_out", { operation: "tax", amount: "1800", costAccount: "521.02", date: "2026-02-20T11:00:00", vatPayment: true, vatFromDeposit: true })).id)).toEqual([["521.02", "223.01", "1800.00"]])
  })

  it("u3-D-21: a transfer to our other account is one straight entry; the account it comes to is named by hand", async () => {
    as("accountant")
    const told = await moves((await paid("bank_out", { operation: "own_transfer", otherBankAccountId: "vat", amount: "2000", costAccount: "224.04.1", date: "2026-02-21T10:00:00" })).id)
    expect(wrote(told)).toEqual([["224.04.1", "223.01", "2000.00"]])
    expect([under(told.entries[0].debit), under(told.entries[0].credit)]).toEqual([{ bankAccounts: "AZ00vat, Kapital Bank", cashFlowItems: "Pul vəsaitlərinin daxili hərəkəti" }, { bankAccounts: OUR_BANK, cashFlowItems: "Pul vəsaitlərinin daxili hərəkəti" }])
    // Left to the rules it is the settlement account on both sides, whatever the kind of the place.
    expect(await entries((await paid("bank_out", { operation: "own_transfer", otherBankAccountId: "vat", amount: "10", date: "2026-02-21T11:00:00" })).id)).toEqual([["223.01", "223.01", "10.00"]])
    const twin = await moves((await paid("bank_in", { bankAccountId: "vat", otherBankAccountId: "kb", operation: "from_own_account", amount: "2000", date: "2026-02-21T10:00:00" })).id)
    expect([twin.entries, twin.twin]).toEqual([[], true])
  })

  it("u3-D-22: cash brought to the bank is written by the cash desk, and the bank's own document writes nothing", async () => {
    as("accountant")
    expect(await entries((await paid("cash_out", { operation: "to_bank", otherBankAccountId: "kb", amount: "500", date: "2026-02-22T10:00:00" })).id)).toEqual([["223.01", "221.01", "500.00"]])
    const twin = await moves((await paid("bank_in", { operation: "cash_deposit", amount: "500", date: "2026-02-22T10:00:00" })).id)
    expect([twin.entries, twin.twin]).toEqual([[], true])
  })

  it("u3-D-23: cash taken from the bank is written by the order of the cash desk, with the article of our own moves on both sides", async () => {
    as("accountant")
    const told = await moves((await paid("cash_in", { operation: "from_bank", otherBankAccountId: "kb", amount: "200", date: "2026-02-23T10:00:00" })).id)
    expect(told.entries).toHaveLength(1)
    expect([told.entries[0].debit.code, told.entries[0].amount, under(told.entries[0].debit), under(told.entries[0].credit).cashFlowItems]).toEqual(["221.01", "200.00", { cashFlowItems: "Pul vəsaitlərinin daxili hərəkəti" }, "Pul vəsaitlərinin daxili hərəkəti"])
    const { content } = JSON.parse(readFileSync("messages/ru.json", "utf8")).erpWork.entries
    expect(content[contentWord(told.entries[0].kind, told.document.kind)]).toBe("Получение наличных в банке")
  })

  it("u3-D-23a: «Переводы в пути» is off — the order credits the bank itself, and «Снятие наличных» is posted and says why it wrote nothing", async () => {
    as("accountant")
    expect(await entries((await paid("cash_in", { operation: "from_bank", otherBankAccountId: "kb", amount: "300", date: "2026-02-23T12:00:00" })).id)).toEqual([["221.01", "223.01", "300.00"]])
    const bank = await paid("bank_out", { operation: "cash_withdrawal", amount: "300", date: "2026-02-23T12:00:00" })
    const told = await moves(bank.id)
    expect([bank.state, told.entries, told.twin]).toEqual(["posted", [], true])
  })

  it("u3-D-24: a fee of the bank is an expense on 731.10", async () => {
    as("accountant")
    const bank = await party("Kapital Bank")
    const told = await moves((await paid("bank_out", { operation: "bank_fee", counterpartyId: bank, amount: "35", costAccount: "731.10", date: "2026-02-24T10:00:00" })).id)
    expect([wrote(told), under(told.entries[0].credit).cashFlowItems]).toEqual([[["731.10", "223.01", "35.00"]], "Bank xidmətləri xərcləri"])
  })

  it("u3-D-25a: the other expenses and income stand between the money and the account that was named; «Прочие расчеты» — on the account of settlements", async () => {
    as("accountant")
    expect(await entries((await paid("bank_out", { operation: "other_out", amount: "30", costAccount: "731.09", date: "2026-02-25T10:00:00" })).id)).toEqual([["731.09", "223.01", "30.00"]])
    const came = await moves((await paid("bank_in", { operation: "other_in", amount: "50", costAccount: "611.09", date: "2026-02-25T11:00:00" })).id)
    expect([wrote(came), under(came.entries[0].debit).cashFlowItems]).toEqual([[["223.01", "611.09", "50.00"]], "Digər gəlirlər"])
    expect(await entries((await paid("cash_out", { operation: "other_out", amount: "10", costAccount: "731.09", date: "2026-02-25T12:00:00" })).id)).toEqual([["731.09", "221.01", "10.00"]])
    expect(await refusal(send("bank_out", { operation: "other_out", amount: "30", post: true }))).toEqual([400, "PAYMENT_FIELD", "costAccount"])
    const someone = await party(), deal = await contract("other", someone)
    const told = await moves((await paid("bank_out", { operation: "other_settlement", counterpartyId: someone, date: "2026-02-25T13:00:00", lines: [line("100", deal, { vatRate: "none", vatKind: "exempt" })] })).id)
    expect([wrote(told), under(told.entries[0].debit).counterparties]).toEqual([[["531.01", "223.01", "100.00"]], await nameOf(someone)])
  })

  it("u3-D-36: the cash desk and the deposit account go below zero without a word, and the books show it", async () => {
    as("accountant")
    const before = await money()
    const sum = String(Math.ceil(Number(before.cash)) + 11800)
    const card = await paid("cash_out", { operation: "other_out", amount: sum, costAccount: "731.09", date: "2026-02-26T10:00:00" })
    expect([card.state, Number((await money()).cash) < 0]).toEqual(["posted", true])
    await paid("bank_out", { bankAccountId: "vat", operation: "tax", amount: "5000", costAccount: "521.02", moneyAccount: "224.04.1", date: "2026-02-26T11:00:00" })
    expect(Number((await money()).vat)).toBeLessThan(0)
    const [deposit] = (await rls.runWithTenant(ORG, () => ledger.readAccountSums(ORG, { start: "2026-01-01", to: "2026-12-31", legalEntityId: "ld" }))).filter((one) => one.code === "224.04.1")
    expect(Number(deposit.debit) - Number(deposit.credit)).toBeLessThan(0)
  })

  it("the accounts of money and the book of money say the same after everything above", async () => {
    as("accountant")
    const sums = await rls.runWithTenant(ORG, () => ledger.readAccountSums(ORG, { start: "2026-01-01", to: "2026-12-31", legalEntityId: "ld" }))
    const left = (code: string) => { const one = sums.find((row) => row.code === code); return one ? Number(one.debit) - Number(one.credit) : 0 }
    const book = await money()
    expect(left("221.01")).toBeCloseTo(Number(book.cash), 2)
    expect(left("223.01") + left("224.04.1")).toBeCloseTo(Number(book.kb) + Number(book.vat), 2)
    // The panel of the accountant shows the same two figures, and nothing waits for an account.
    const { summary: panel } = good<{ summary: { money: { bank: string; cash: string }; waiting: number } }>(await call(summary.GET(req(`${ACCOUNTING}/summary?organization=ld`))))
    expect([Number(panel.money.cash), Number(panel.money.bank)]).toEqual([Number(book.cash), expect.closeTo(Number(book.kb) + Number(book.vat), 2)])
    expect((await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).body.data as NotReflected).toMatchObject({ count: 0 })
  })

  it("a storno takes a payment back out of the money, the debt and the accounts; the payment stays in its day", async () => {
    as("chief")
    const supplier = await party(), deal = await contract("supplier", supplier)
    await invoice("receipt", supplier, deal, "600", "2026-03-02T10:00:00")
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-03-05T10:00:00", counterpartyId: supplier, lines: [line("600", deal)] })
    const before = await money()
    const shown = good<{ document: { sum: string; kind: string }; effect: Effect }>(await call(reversible.GET(req(`${ACCOUNTING}/operations/reversible?document=${card.id}`))))
    expect([shown.document, shown.effect]).toMatchObject([{ kind: "bank_out", sum: "600.00" }, { goods: [], money: [{ account: "Kapital Bank", amount: "-600.00" }], debts: [{ side: "supplier", amount: "-600.00" }] }])
    const back = good<{ operation: { id: string; worth: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: "ld", date: "2026-04-01T10:00:00", content: "", comment: "", reversedId: card.id, lines: [] })))).operation
    expect([back.worth, await entries(back.id), await entries(card.id)]).toEqual(["-600.00", [["531.01", "223.01", "-600.00"]], [["531.01", "223.01", "600.00"]]])
    expect(Number((await money()).kb) - Number(before.kb)).toBe(600)
    const [debt] = await rows<{ left: string }>(`SELECT SUM(amount)::text AS left FROM erp_settlements WHERE "counterpartyId" = $1 AND "debtKind" = 'debt'`, supplier)
    expect(debt.left).toBe("600.00")
  })

  it("another account of our bank changes the payments that left it to the rules, and leaves alone the ones that named their own", async () => {
    as("chief")
    const asked = async (groupKey: string, accountCode: string) => good<{ count: number; documents: { kind: string }[] }>(await call(affected.GET(req(`${ACCOUNTING}/account-rules/affected?${new URLSearchParams({ role: "money", groupKey, accountCode, validFrom: "2026-02-01" })}`))))
    const [{ count: ruled }] = await rows<{ count: number }>(`SELECT COUNT(DISTINCT "documentId")::int AS count FROM (SELECT "documentId", SUM(amount) FROM erp_facts WHERE ("placeId" = 'cash' AND "placeAccount" = '' OR "otherPlaceId" = 'cash' AND account = '') GROUP BY 1 HAVING SUM(amount) <> 0) one`)
    expect([ruled > 0, (await asked("cash", "221.02")).count, (await asked("cash", "221.01")).count]).toEqual([true, ruled, 0])
  })

  it("the database refuses a posting whose entries say another sum than the money that went", async () => {
    const bad = (sum: string) => rls.runWithTenant(ORG, () => prisma.$transaction(async (tx: { $executeRawUnsafe: (text: string) => Promise<number> }) => {
      const [{ id }] = await rows<{ id: string }>(`SELECT id FROM erp_documents WHERE kind = 'bank_out' AND operation = 'bank_fee' LIMIT 1`)
      await tx.$executeRawUnsafe(`INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'bad-${sum}', '${id}', 90, 'regular', true, '2026-02-24')`)
      await tx.$executeRawUnsafe(`INSERT INTO erp_cash_entries ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "bankAccountId", date, direction, amount) VALUES ('${ORG}', 'bad-${sum}', 1, '${id}', 'ld', 'kb', '2026-02-24', 'out', 35)`)
      await tx.$executeRawUnsafe(`INSERT INTO erp_facts ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", kind, date, "itemId", amount, "placeId", account) VALUES ('${ORG}', 'bad-${sum}', 1, '${id}', 'ld', 'payment.expense', '2026-02-24', '', ${sum}, 'kb', '731.10')`)
    }))
    await expect(bad("34")).rejects.toThrow(/does not agree|money_agrees/)
  })
})

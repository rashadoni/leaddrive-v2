/**
 * «Сумма НДС» of a payment on a real Postgres (ERP card 034; rules D-26–D-26g, D-28a, D-28b, D-29, K-02, S-04–S-07, P-02): the three numbers
 * the program keeps of one payment — with the counterparty, for the offset, in the budget — on its own examples, the odd ones too.
 * Written and read by the real routes. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { NEW_VAT, taxWriteSchema } from "@/lib/erp/accounting-settings"
import { paymentsOf } from "@/lib/erp/documents"
import { vatOfInvoices } from "@/lib/erp/money-books"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import { vatInside } from "@/lib/erp/payments"
import type { PaymentCard, PaymentPlace } from "@/lib/erp/payments-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_pvat_${process.pid}_${Date.now()}`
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
const ORG = "erp-pvat-tenant"
const OTHER = "erp-pvat-other"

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
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null }

describe.skipIf(!databaseUrl)("the VAT of the payments on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/accounting/payments/new/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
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
  /** An invoice of our own lines: cost and the rate of each; 10 000,00 at 18 % is 11 800,00 with its VAT. */
  const lined = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, date: string, lines: readonly (readonly [string, string])[], legalEntityId = "ld") => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId, warehouseId: "main", priceMode: "on_top", counterpartyId, contractId, date, post: true, lines: lines.map(([price, vatRate]) => ({ itemId: "goods", quantity: "1", price, vatRate })),
  }), ctx({ kind })))).document
  /** What stands on the documents by the book of VAT: [document, event, without VAT, VAT]. */
  const book = async (documentId: string) => (await rows<{ on: string; event: string; amount: string; vat: string }>(
    `SELECT "settlementDocumentId" AS on, event, SUM(amount)::text AS amount, SUM(vat)::text AS vat FROM erp_vat_events WHERE "documentId" = $1 GROUP BY 1, 2 HAVING SUM(amount) <> 0 OR SUM(vat) <> 0 ORDER BY 2, 1`.replace("AS on,", 'AS "on",'), documentId)).map((row) => [row.on, row.event, row.amount, row.vat])
  const basis = async (invoice: string) => good<PaymentPlace>(await call(fresh.GET(req(`${ACCOUNTING}/payments/new?invoice=${invoice}`)))).based!
  const byDocument = (invoice: string) => ({ repay: "document", settlementDocumentId: invoice })
  const budget = async (id: string) => (await entries(id)).filter((one) => one[1] === "521.02").map((one) => one[2])
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const wrote = (told: Movements) => told.entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** The entries of a document: the two accounts and the sum. */
  const entries = async (id: string) => wrote(await moves(id))
  /** What stands under an account: a document by its id, the others by name. */
  const under = (side: Movements["entries"][number]["debit"]) => Object.fromEntries(side.about.map((value) => [value.kind, value.document?.id ?? value.text]))
  const nameOf = async (id: string) => (await rows<{ name: string }>(`SELECT name FROM companies WHERE id = $1`, id))[0].name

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
    fresh = await import("@/app/api/v1/accounting/payments/new/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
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

  it("u3-D-26: the program offers the VAT of a sum — by its rate, to the kopeck; one rate and a sum with VAT give one number everywhere", async () => {
    as("accountant")
    expect([["5900.00", "18"], ["4720.00", "18"], ["17700.00", "18"], ["50000.00", "none"], ["500.00", "0"]].map(([sum, rate]) => vatInside(sum, rate as "18"))).toEqual(["900.00", "720.00", "2700.00", "0.00", "0.00"])
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["10000", "18"]])
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("5900", deal, byDocument(bought.id))] })
    expect([card.lines[0].vatAmount, await entries(card.id), await book(card.id)]).toEqual(["900.00", [["531.01", "223.01", "5900.00"]], [[bought.id, "paid", "5000.00", "900.00"], [bought.id, "settled", "5000.00", "900.00"]]])
  })

  it("u3-D-26a: the VAT is corrected by hand without a question; the settlements take it, the offset does not", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["10000", "18"]])
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("6800", deal, { ...byDocument(bought.id), vatAmount: "1800" })] })
    expect([card.lines[0].vatAmount, await book(card.id)]).toEqual(["1800.00", [[bought.id, "paid", "5762.71", "1037.29"], [bought.id, "settled", "5000.00", "1800.00"]]])
  })

  it("u3-D-26v: cost paid «Без НДС» and VAT by another payment — the numbers of one payment part, as in the program", async () => {
    as("accountant")
    // A purchase of 10 000,00 + 1 800,00: the debt closes, and of the VAT only 274,58 finds its invoice.
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-08T10:00:00", [["10000", "18"]])
    const cost = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-09T10:00:00", counterpartyId: supplier, lines: [line("10000", deal, { ...byDocument(bought.id), vatRate: "none" })] })
    const tax = await paid("bank_out", { operation: "supplier_payment", date: "2026-03-06T10:00:00", counterpartyId: supplier, lines: [line("1800", deal, byDocument(bought.id))] })
    expect(await book(cost.id)).toEqual([[bought.id, "paid", "10000.00", "0.00"], [bought.id, "settled", "10000.00", "0.00"]])
    expect((await book(tax.id)).map((one) => one.join(" ")).sort()).toEqual([`${bought.id} paid 1525.42 274.58`, `${bought.id} settled 0.00 274.58`, `${tax.id} settled 1525.42 0.00`].sort())
    expect(await entries(tax.id)).toEqual([["531.01", "223.01", "1800.00"]])
    // A sale of 20 000,00 + 3 600,00 paid the same way: 3 600,00 and 549,15 to the budget, 549,15 more than the sale had.
    const buyer = await party(), sales = await contract("customer", buyer)
    const sold = await lined("sale", buyer, sales, "2026-02-08T10:00:00", [["20000", "18"]])
    const first = await paid("bank_in", { operation: "customer_payment", date: "2026-02-16T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("20000", sales, { ...byDocument(sold.id), vatRate: "none" })] })
    const second = await paid("bank_in", { operation: "customer_payment", date: "2026-03-11T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("3600", sales, byDocument(sold.id))] })
    expect([first.lines[0].vatAmount, await budget(first.id), await budget(second.id)]).toEqual(["0.00", ["3600.00"], ["549.15"]])
    expect(first.vat).toEqual({ due: "3600.00", left: "0.00" })
  })

  it("u3-D-26b: an invoice of two rates opens with a line for each, and the kind of payment is said for each", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await lined("sale", buyer, deal, "2026-02-04T10:00:00", [["2000", "18"], ["500", "0"]])
    const offered = await basis(sold.id)
    expect([offered.total, offered.lines.map((one) => [one.amount, one.vatRate, one.vatAmount])]).toEqual(["2860.00", [["2360.00", "18", "360.00"], ["500.00", "0", "0.00"]]])
    const lines = (kinds: (string | null)[]) => offered.lines.map((one, index) => ({ amount: one.amount, contractId: one.contractId, vatRate: one.vatRate, vatKind: kinds[index], ...byDocument(sold.id) }))
    const body = { operation: "customer_payment", date: "2026-02-10T10:00:00", counterpartyId: buyer, vatDue: true }
    expect((await send("bank_in", { ...body, post: true, lines: lines(["vat18", null]) })).body).toMatchObject({ code: "PAYMENT_FIELD", field: "vatKind", line: 2 })
    const card = await paid("bank_in", { ...body, lines: lines(["vat18", "vat0"]) })
    // Each rate is an entry of its own, though both sides say the same.
    expect((await entries(card.id)).map((one) => one.join(" ")).sort()).toEqual(["217.АВ 521.02 360.00", "223.01 211.01 2360.00", "223.01 211.01 500.00"])
  })

  it("u3-D-26g: a part of an invoice of two rates — the lines are corrected by hand, the VAT of each by its own sum; one line takes one rate", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await lined("sale", buyer, deal, "2026-02-04T10:00:00", [["1000", "18"], ["500", "0"]])
    expect((await basis(sold.id)).lines.map((one) => [one.amount, one.vatRate, one.vatAmount])).toEqual([["1180.00", "18", "180.00"], ["500.00", "0", "0.00"]])
    const card = await paid("bank_in", { operation: "customer_payment", date: "2026-02-10T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("590", deal, byDocument(sold.id)), line("100", deal, { ...byDocument(sold.id), vatRate: "0", vatKind: "vat0" })] })
    expect([card.lines.map((one) => one.vatAmount), await budget(card.id)]).toEqual([["90.00", "0.00"], ["90.00"]])
    const single = await paid("bank_in", { operation: "customer_payment", date: "2026-02-11T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("990", deal, byDocument(sold.id))] })
    expect(await budget(single.id)).toEqual(["151.02"])
  })

  it("u3-D-28b: a payment made from an invoice offers the whole of it, whatever was paid before", async () => {
    as("accountant")
    const supplier = await party("Kofe İdxal"), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["10000", "18"]])
    await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("4720", deal, byDocument(bought.id))] })
    expect(await basis(bought.id)).toMatchObject({ documentId: bought.id, kind: "receipt", legalEntityId: "ld", counterpartyId: supplier, counterpartyName: await nameOf(supplier), total: "11800.00", lines: [{ contractId: deal, amount: "11800.00", vatRate: "18", vatAmount: "1800.00" }] })
    expect((await call(fresh.GET(req(`${ACCOUNTING}/payments/new?invoice=nowhere`)))).status).toBe(404)
  })

  it("u2-B-405#034: a receipt and a sale lead to their payment", () => {
    expect([paymentsOf("receipt", "r1"), paymentsOf("sale", "s1")[0], paymentsOf("transfer", "t1")]).toEqual([[{ kind: "bank_out", href: "/accounting/bank/out/new?operation=supplier_payment&invoice=r1" }], { kind: "bank_in", href: "/accounting/bank/in/new?operation=customer_payment&invoice=s1" }, []])
  })

  it("u3-D-28a: a payment larger than the debt is two parts; the kopeck of rounding stays with the advance", async () => {
    as("accountant")
    for (const [debt, sum, vat, parts] of [["1180", "1500", "228.81", ["180.00", "48.81"]], ["49.86", "1000", "152.54", ["7.61", "144.93"]]] as const) {
      const buyer = await party(), deal = await contract("customer", buyer)
      const sold = await invoice("sale", buyer, deal, debt, "2026-02-04T10:00:00")
      const card = await paid("bank_in", { operation: "customer_payment", date: "2026-02-10T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line(sum, deal, byDocument(sold.id))] })
      expect([card.lines[0].vatAmount, (await budget(card.id)).sort((a, b) => Number(b) - Number(a))], sum).toEqual([vat, [...parts].sort((a, b) => Number(b) - Number(a))])
      const told = (await moves(card.id)).entries
      expect([told.find((one) => under(one.debit).issuedInvoices === sold.id)?.amount, told.find((one) => under(one.debit).issuedInvoices === card.id)?.amount]).toEqual([...parts])
    }
    // A supplier: two entries and none of VAT; the offset gets the part that closed the invoice.
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-04T10:00:00", [["500", "18"]])
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("1000", deal, byDocument(bought.id))] })
    expect(await entries(card.id)).toEqual([["531.01", "223.01", "590.00"], ["243.01", "223.01", "410.00"]])
    expect((await book(card.id)).filter((one) => one[1] === "paid")).toEqual([[bought.id, "paid", "500.00", "90.00"]])
  })

  it("u3-D-29: «Автоматически» pays the old invoices from the earliest; the VAT goes by the sum of each; with no debts it is an advance", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    expect(await entries((await paid("bank_in", { operation: "customer_payment", date: "2026-01-20T10:00:00", counterpartyId: buyer, lines: [line("590", deal)] })).id)).toEqual([["223.01", "543.01", "590.00"]])
    const other = await party(), theirs = await contract("customer", other)
    const [first, second] = [await invoice("sale", other, theirs, "187.06", "2026-01-25T10:00:00"), await lined("sale", other, theirs, "2026-02-05T10:00:00", [["1000", "18"], ["500", "0"]])]
    const card = await paid("bank_in", { operation: "customer_payment", date: "2026-02-10T10:00:00", counterpartyId: other, vatDue: true, lines: [line("1000", theirs)] })
    const told = (await moves(card.id)).entries.map((one) => [one.debit.code, one.credit.code, one.amount, under(one.debit).issuedInvoices ?? under(one.credit).settlementDocuments].join(" "))
    expect(told.sort()).toEqual([`217.АВ 521.02 124.01 ${second.id}`, `217.АВ 521.02 28.53 ${first.id}`, `223.01 211.01 187.06 ${first.id}`, `223.01 211.01 812.94 ${second.id}`])
  })

  it("u3-K-02: each payment counts its VAT by its own sum, and the kopeck that is left stays on 217.АВ", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "1635.98", "2026-02-04T10:00:00")
    const sent: (string | null)[] = []
    let last!: PaymentCard
    for (const [index, sum] of ["500", "500", "635.98"].entries()) {
      last = await paid("bank_in", { operation: "customer_payment", date: `2026-02-1${index}T10:00:00`, counterpartyId: buyer, vatDue: true, lines: [line(sum, deal, byDocument(sold.id))] })
      sent.push(...await budget(last.id))
    }
    expect([sent, last.vat]).toEqual([["76.27", "76.27", "97.01"], { due: "97.01", left: "0.01" }])
  })

  it("u3-K-01#034: the VAT of a payment is its sum × 18 / 118 to the kopeck", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const card = await paid("bank_in", { operation: "customer_payment", date: "2026-01-22T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("60174.98", deal)] })
    expect([card.lines[0].vatAmount, await budget(card.id)]).toEqual(["9179.23", ["9179.23"]])
  })

  it("u3-S-04: the debt to the budget is made by the payment, on its own day, by its own sum — two payments make it in two days", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await lined("sale", buyer, deal, "2026-02-03T10:00:00", [["20000", "18"]])
    const pay = (sum: string, date: string) => paid("bank_in", { operation: "customer_payment", date, counterpartyId: buyer, vatDue: true, lines: [line(sum, deal, byDocument(sold.id))] })
    const [first, second] = [await pay("5900", "2026-02-15T10:00:00"), await pay("17700", "2026-03-12T10:00:00")]
    const of = async (card: PaymentCard) => (await moves(card.id)).entries.filter((one) => one.kind === "vat.due").map((one) => [one.amount, one.date, under(one.debit).issuedInvoices])
    expect([await of(first), await of(second)]).toEqual([[["900.00", "2026-02-15T10:00:00", sold.id]], [["2700.00", "2026-03-12T10:00:00", sold.id]]])
    // The accountant sees the day of the payment how much went and how much still waits.
    expect([first.vat, second.vat]).toEqual([{ due: "900.00", left: "2700.00" }, { due: "2700.00", left: "0.00" }])
    expect(await book(second.id)).toEqual([[sold.id, "paid", "15000.00", "2700.00"], [sold.id, "recognized", "15000.00", "2700.00"]])
  })

  it("u3-S-04a: the tick is off in every new receipt from a buyer, made from a sale too, and without it nothing goes to the budget", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await lined("sale", buyer, deal, "2026-02-03T10:00:00", [["1000", "18"]])
    const offered = await basis(sold.id)
    const card = await paid("bank_in", { operation: "customer_payment", date: "2026-02-15T10:00:00", counterpartyId: buyer, lines: [line(offered.lines[0].amount, deal, byDocument(sold.id))] })
    expect([card.vatDue, await entries(card.id), card.vat]).toEqual([false, [["223.01", "211.01", "1180.00"]], { due: "0.00", left: "180.00" }])
  })

  it("u3-S-05: the cash desk charges it by itself", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await lined("sale", buyer, deal, "2026-02-03T10:00:00", [["2000", "18"]])
    const card = await paid("cash_in", { operation: "customer_payment", date: "2026-02-15T10:00:00", counterpartyId: buyer, lines: [line("2360", deal, byDocument(sold.id))] })
    expect([await entries(card.id), await book(card.id)]).toEqual([[["221.01", "211.01", "2360.00"], ["217.АВ", "521.02", "360.00"]], [[sold.id, "paid", "2000.00", "360.00"], [sold.id, "recognized", "2000.00", "360.00"]]])
  })

  it("u3-S-06: the VAT of an advance is made by the money, under the payment; the rest paid later makes only its own", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const ahead = await paid("bank_in", { operation: "customer_payment", date: "2026-02-04T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("11800", deal, { repay: "none" })] })
    expect([await entries(ahead.id), await book(ahead.id)]).toEqual([[["223.01", "543.01", "11800.00"], ["217.АВ", "521.02", "1800.00"]], [[ahead.id, "paid", "10000.00", "1800.00"], [ahead.id, "recognized", "10000.00", "1800.00"]]])
    const sold = await lined("sale", buyer, deal, "2026-02-16T10:00:00", [["20000", "18"]])
    const rest = await paid("bank_in", { operation: "customer_payment", date: "2026-02-20T10:00:00", counterpartyId: buyer, vatDue: true, lines: [line("11800", deal, byDocument(sold.id))] })
    expect(await budget(rest.id)).toEqual(["1800.00"])
  })

  it("u3-S-07: how the papers of an advance are registered is shown as the program has it, and nothing else is taken", () => {
    expect(NEW_VAT.advanceInvoices).toBe("always")
    const written = { page: "vat", validFrom: "2026-01", seen: "2026-01-01T00:00:00.000Z", isNew: true, vatExempt: false }
    expect([taxWriteSchema.safeParse({ ...written, advanceInvoices: "always" }).success, taxWriteSchema.safeParse({ ...written, advanceInvoices: "never" }).success]).toEqual([true, false])
  })

  it("u3-P-02#034: «оплачено» of a supplier's invoice is written by the bank, and not by the cash desk", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const [bank, cash] = [await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["1000", "18"]]), await lined("receipt", supplier, deal, "2026-02-03T10:00:00", [["1000", "18"]])]
    await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("590", deal, byDocument(bank.id))] })
    const order = await paid("cash_out", { operation: "supplier_payment", date: "2026-02-10T11:00:00", counterpartyId: supplier, lines: [line("590", deal, byDocument(cash.id))] })
    const four = await rls.runWithTenant(ORG, () => prisma.$transaction((tx: unknown) => vatOfInvoices(tx, ORG, [bank.id, cash.id])))
    expect([four.get(bank.id), four.get(cash.id)]).toEqual([{ charged: "1000.00", chargedVat: "180.00", paid: "500.00", paidVat: "90.00" }, { charged: "1000.00", chargedVat: "180.00", paid: "0.00", paidVat: "0.00" }])
    expect(await book(order.id)).toEqual([[cash.id, "settled", "500.00", "90.00"]])
  })

  it("u4-D-2.3#034: the tabs of a payment — the debt goes down, the offset is of the bank alone", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["10000", "18"]])
    const pay = (kind: MoneyKind) => paid(kind, { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("5900", deal, byDocument(bought.id))] })
    const bank = await moves((await pay("bank_out")).id)
    expect([bank.owed.map((one) => [one.out, one.document.id, one.net, one.vat]), bank.vatOffsets.map((one) => [one.out, one.document.id, one.charged, one.paid, one.paidVat]), bank.due]).toEqual([[[true, bought.id, "5000.00", "900.00"]], [[true, bought.id, "0.00", "5000.00", "900.00"]], []])
    const cash = await moves((await pay("cash_out")).id)
    expect([cash.owed.length, cash.vatOffsets]).toEqual([1, []])
    const buyer = await party(), sales = await contract("customer", buyer)
    const sold = await lined("sale", buyer, sales, "2026-02-03T10:00:00", [["10000", "18"]])
    const came = await moves((await paid("bank_in", { operation: "customer_payment", date: "2026-02-15T10:00:00", counterpartyId: buyer, lines: [line("11800", sales, byDocument(sold.id))] })).id)
    expect([came.due.map((one) => [one.out, one.document.id, one.net, one.vat, one.byRate]), came.saleSettlements.map((one) => [one.charged, one.chargedVat]), came.saleVat]).toEqual([[[true, sold.id, "10000.00", "1800.00", [{ rate: "18", net: "10000.00" }]]], [["10000.00", "1800.00"]], []])
  })

  it("u3-S-01a#034: with no VAT split off a payment and an advance are one entry, and the budget gets nothing from them", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer, { legalEntityId: "plain" })
    const sold = await lined("sale", buyer, deal, "2026-02-03T10:00:00", [["20000", "18"]], "plain")
    const pay = (kind: MoneyKind, sum: string, more: object) => paid(kind, { legalEntityId: "plain", ...(kind === "bank_in" ? { bankAccountId: "pb" } : {}), operation: "customer_payment", date: "2026-02-15T10:00:00", counterpartyId: buyer, lines: [line(sum, deal, byDocument(sold.id))], ...more })
    expect(await entries((await pay("bank_in", "11800", { vatDue: true })).id)).toEqual([["223.01", "211.01", "11800.00"]])
    expect(await entries((await pay("cash_in", "11800", {})).id)).toEqual([["221.01", "211.01", "11800.00"]])
  })

  it("u1-A-22#034: the block of the policy decides whether the money sends the VAT to the budget", async () => {
    as("accountant")
    const place = async (organization: string) => good<PaymentPlace>(await call(fresh.GET(req(`${ACCOUNTING}/payments/new?organization=${organization}&day=2026-02-01`)))).split
    expect([await place("ld"), await place("plain")]).toEqual([true, false])
  })

  it("u1-A-22b#034: split off by the wholesale tick, the cash desk sends it by itself and the bank only by the tick of the payment", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const body = { operation: "customer_payment", date: "2026-02-15T10:00:00", counterpartyId: buyer, lines: [line("118", deal)] }
    expect([await budget((await paid("cash_in", body)).id), await budget((await paid("bank_in", body)).id), await budget((await paid("bank_in", { ...body, vatDue: true })).id)]).toEqual([["18.00"], [], ["18.00"]])
  })

  it("a payment posted before its VAT was written gets it by the button of «Договоры и долги», and only once", async () => {
    as("chief")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await lined("receipt", supplier, deal, "2026-02-02T10:00:00", [["1000", "18"]])
    const card = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T10:00:00", counterpartyId: supplier, lines: [line("1180", deal, byDocument(bought.id))] })
    // As it stood before this card: the same posting without a word of VAT.
    sql(scratch!.adminDb, `SET app.rls_bypass = 'on'; ALTER TABLE erp_vat_events DISABLE TRIGGER USER; DELETE FROM erp_vat_events WHERE "documentId" = '${card.id}'; ALTER TABLE erp_vat_events ENABLE TRIGGER USER;`)
    expect(await book(card.id)).toEqual([])
    const counted = () => call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST", {})))
    expect(good<{ done: number; left: number }>(await counted())).toEqual({ done: 1, left: 0 })
    expect([await book(card.id), await entries(card.id)]).toEqual([[[bought.id, "paid", "1000.00", "180.00"], [bought.id, "settled", "1000.00", "180.00"]], [["531.01", "223.01", "1180.00"]]])
    expect(good<{ done: number }>(await counted()).done).toBe(0)
  })
})

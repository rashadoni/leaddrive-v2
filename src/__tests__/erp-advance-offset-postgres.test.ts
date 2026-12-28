/**
 * The advance an invoice takes, and money given back, on a real Postgres (ERP card 035; rules R-02–R-04, C-01, C-03, C-06, C-06a, D-1.10, D-1.10a,
 * D-19, D-19a, B-415): written, posted and read by the real routes, on the program's own examples — the odd ones too. The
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
import { paymentsOf } from "@/lib/erp/documents"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import { advanceInvoiceVat } from "@/lib/erp/advance-offset"
import type { AdvanceInvoices } from "@/lib/erp/advance-invoices-store"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { PaymentCard } from "@/lib/erp/payments-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_advo_${process.pid}_${Date.now()}`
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
const ORG = "erp-advo-tenant"
const OTHER = "erp-advo-other"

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
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null; advanceAccount?: string | null }

describe.skipIf(!databaseUrl)("the advance an invoice takes on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let ahead!: typeof import("@/app/api/v1/warehouse/documents/[kind]/advances/route")
  let papers!: typeof import("@/app/api/v1/accounting/advance-invoices/route")
  let paper!: typeof import("@/app/api/v1/accounting/advance-invoices/[id]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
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
  const send = (kind: MoneyKind | string, body: object) => call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb" } : {}), ...body }), ctx({ kind })))
  const paid = async (kind: MoneyKind, body: object) => good<{ payment: PaymentCard }>(await send(kind, { post: true, ...body })).payment
  const line = (amount: string, contractId: string | null, more: Partial<Line> = {}): Line => ({ amount, contractId, vatRate: "18", vatKind: "vat18", ...more })
  /** An invoice of our own lines: cost and the rate of each; 10 000,00 at 18 % is 11 800,00 with its VAT. */
  const lined = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, date: string, lines: readonly (readonly [string, string])[], legalEntityId = "ld") => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId, warehouseId: "main", priceMode: "on_top", counterpartyId, contractId, date, post: true, lines: lines.map(([price, vatRate]) => ({ itemId: "goods", quantity: "1", price, vatRate })),
  }), ctx({ kind })))).document
  /** An invoice at its price without VAT; `more` — how it takes the advance. */
  const sold = async (counterpartyId: string, contractId: string, date: string, price: string, more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
    comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "on_top", counterpartyId, contractId, date, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more,
  }), ctx({ kind: "sale" })))
  const card = async (kind: string, id: string) => good<{ document: DocumentCard }>(await call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))).document
  /** The invoice written again with another price; posted, it stays posted (rule D-1.10). */
  const reprice = async (kind: "sale" | "receipt", id: string, price: string, more: object = {}) => {
    const stood = await card(kind, id)
    return good<{ document: DocumentCard }>(await call(document.PATCH(req(`${WAREHOUSE}/documents/${kind}/${id}`, "PATCH", { comment: "", legalEntityId: stood.legalEntityId, warehouseId: "main", priceMode: "on_top", counterpartyId: stood.counterpartyId, contractId: stood.contractId, date: stood.date, updatedAt: stood.updatedAt, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more }), ctx({ kind, id })))).document
  }
  /** What is owed on a document and what is left of an advance on it. */
  const left = async (documentId: string) => Object.fromEntries((await rows<{ kind: string; sum: string }>(`SELECT "debtKind" AS kind, SUM(amount)::text AS sum FROM erp_settlements WHERE "settlementDocumentId" = $1 GROUP BY 1`, documentId)).map((row) => [row.kind, row.sum]))
  const advance = (counterpartyId: string, contractId: string, sum: string, date: string, more: object = {}) => paid("bank_in", { operation: "customer_payment", date, counterpartyId, vatDue: true, lines: [line(sum, contractId, { repay: "none" })], ...more })
  /** What stands on the documents by the book of VAT: [document, event, without VAT, VAT]. */
  const book = async (documentId: string) => (await rows<{ on: string; event: string; amount: string; vat: string }>(
    `SELECT "settlementDocumentId" AS on, event, SUM(amount)::text AS amount, SUM(vat)::text AS vat FROM erp_vat_events WHERE "documentId" = $1 GROUP BY 1, 2 HAVING SUM(amount) <> 0 OR SUM(vat) <> 0 ORDER BY 2, 1`.replace("AS on,", 'AS "on",'), documentId)).map((row) => [row.on, row.event, row.amount, row.vat])
  const byDocument = (invoice: string) => ({ repay: "document", settlementDocumentId: invoice })
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const wrote = (told: Movements) => told.entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** The entries of a document: the two accounts and the sum. */
  const entries = async (id: string) => wrote(await moves(id))
  /** What stands under an account: a document by its id, the others by name. */
  const under = (side: Movements["entries"][number]["debit"]) => Object.fromEntries(side.about.map((value) => [value.kind, value.document?.id ?? value.text]))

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
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    ahead = await import("@/app/api/v1/warehouse/documents/[kind]/advances/route")
    papers = await import("@/app/api/v1/accounting/advance-invoices/route")
    paper = await import("@/app/api/v1/accounting/advance-invoices/[id]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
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

  const sorted = (told: (string | null)[][]) => told.map((one) => one.join(" ")).sort()

  it("u3-R-03: a sale takes the advance the moment it is posted, and the VAT of that advance with it; taken back, the advance is whole again", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const ahead = await advance(buyer, deal, "11800", "2026-02-04T12:00:00")
    const sale = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-16T12:00:00", "20000")).document
    const told = await moves(sale.id)
    expect(told.entries.map((one) => [one.kind, one.debit.code, one.credit.code, one.amount])).toEqual([
      ["advance.customer", "543.01", "211.01", "11800.00"], ["sale.revenue", "211.01", "601.01.1", "20000.00"], ["sale.vat", "211.01", "217.АВ", "1800.00"], ["advance.vat", "211.01", "217.АВ", "1800.00"],
    ])
    const [taken, , own, back] = told.entries
    expect([under(taken.debit).settlementDocuments, under(taken.credit).settlementDocuments, under(own.credit).issuedInvoices, under(back.credit).issuedInvoices, under(back.debit).settlementDocuments]).toEqual([ahead.id, sale.id, sale.id, ahead.id, sale.id])
    expect([await left(sale.id), await left(ahead.id), sale.advances.map((one) => [one.document.number, one.amount, one.vat])]).toEqual([{ debt: "11800.00" }, { advance: "0.00" }, [[ahead.number, "11800.00", "1800.00"]]])
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${sale.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: sale.id }))))
    expect([await left(sale.id), await left(ahead.id)]).toEqual([{ debt: "0.00" }, { advance: "11800.00" }])
    // A purchase: the same with a supplier, and nothing of VAT besides its own.
    const supplier = await party(), bought = await contract("supplier", supplier)
    const out = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-04T12:00:00", counterpartyId: supplier, lines: [line("1180", bought, { repay: "none" })] })
    const receipt = await lined("receipt", supplier, bought, "2026-02-16T12:00:00", [["1000", "18"]])
    expect(sorted(await entries(receipt.id))).toEqual(["205.01 531.01 1000.00", "241.03 531.01 180.00", "531.01 243.01 1180.00"])
    // Closed by the advance as it is posted, it opens no debt at all.
    expect([await left(receipt.id), await left(out.id)]).toEqual([{}, { advance: "0.00" }])
    // A report by the documents of settlement names the invoice on one side and the payment on the other.
    const { readSums } = await import("@/lib/erp/entries-store")
    const sums = await rls.runWithTenant(ORG, () => readSums(ORG, { legalEntityId: "ld", start: "2026-02-01", to: "2026-02-28" }))
    const offset = sums.find((sum) => sum.debit.code === "531.01" && sum.credit.code === "243.01" && under(sum.credit).settlementDocuments === out.id)
    expect([offset?.amount, offset && under(offset.debit).settlementDocuments]).toEqual(["1180.00", receipt.id])
  })

  it("u3-R-03a: an invoice of an earlier day takes an advance a later one has taken; the VAT of the advance goes whole even where it is more than the invoice has", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const ahead = await advance(buyer, deal, "11800", "2026-02-04T12:00:00")
    const later = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-16T12:00:00", "20000")).document
    const before = await entries(later.id)
    const earlier = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-05T12:00:00", "20000")).document
    expect([await entries(earlier.id), await entries(later.id), await left(ahead.id)]).toEqual([before, before, { advance: "-11800.00" }])
    // The program was told not to take it there, and the small invoice of the next day takes the same advance once more.
    await reprice("sale", earlier.id, "20000", { advanceMode: "none" })
    const small = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-06T12:00:00", "2000")).document
    expect([sorted(await entries(small.id)), await left(small.id)]).toEqual([["211.01 217.АВ 1800.00", "211.01 601.01.1 2000.00", "543.01 211.01 2360.00"], { debt: "1440.00" }])
    // «Расчёты по НДС» find an old overpayment where there is no advance: cost paid apart, then «3 600,00» at 18 %.
    const other = await party(), theirs = await contract("customer", other)
    const first = await lined("sale", other, theirs, "2026-02-05T12:00:00", [["20000", "18"]])
    await paid("bank_in", { operation: "customer_payment", date: "2026-02-17T12:00:00", counterpartyId: other, lines: [line("20000", theirs, { ...byDocument(first.id), vatRate: "none" })] })
    const odd = await paid("bank_in", { operation: "customer_payment", date: "2026-03-11T12:00:00", counterpartyId: other, lines: [line("3600", theirs, byDocument(first.id))] })
    const next = await lined("sale", other, theirs, "2026-06-01T12:00:00", [["20000", "18"]])
    expect([(await book(next.id)).map((one) => one.join(" ")).sort(), (await entries(next.id)).length]).toEqual([[`${next.id} charged 16949.15 3600.00`, `${odd.id} charged 3050.85 0.00`].sort(), 2])
  })

  it("u3-R-04: of several advances the earliest goes first; the VAT of each goes whole and once, the rest of it stays on the invoice", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const first = await advance(buyer, deal, "320", "2026-01-12T12:00:00")
    const small = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-01-20T12:00:00", "42.25")).document
    // All the VAT of the advance, 48,81, though the invoice has 7,61: its debt is what stands on 211.01.
    expect([sorted(await entries(small.id)), await left(small.id), await left(first.id)]).toEqual([["211.01 217.АВ 48.81", "211.01 601.01.1 42.25", "543.01 211.01 49.86"], { debt: "41.20" }, { advance: "270.14" }])
    const second = await paid("bank_in", { operation: "customer_payment", date: "2026-01-22T12:00:00", counterpartyId: buyer, vatDue: true, lines: [line("1000", deal, byDocument(small.id))] })
    expect(sorted(await entries(second.id))).toEqual(["217.АВ 521.02 146.26", "217.АВ 521.02 6.28", "223.01 211.01 41.20", "223.01 543.01 958.80"])
    const sale = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-01-25T12:00:00", "1200")).document
    const told = (await moves(sale.id)).entries
    expect(told.map((one) => [one.debit.code, one.credit.code, one.amount])).toEqual([["543.01", "211.01", "270.14"], ["543.01", "211.01", "958.80"], ["211.01", "601.01.1", "1200.00"], ["211.01", "217.АВ", "69.74"], ["211.01", "217.АВ", "146.26"]])
    expect(told.slice(0, 2).map((one) => under(one.debit).settlementDocuments)).toEqual([first.id, second.id])
    // «По документу»: the accountant names the second one and how much of it.
    const chosen = await reprice("sale", sale.id, "1200", { advanceMode: "document", advances: [{ documentId: second.id, amount: "500" }] })
    expect([chosen.advanceMode, chosen.advances.map((one) => [one.documentId, one.amount, one.vat]), await left(sale.id)]).toEqual(["document", [[second.id, "500.00", "146.26"]], { debt: "916.00" }])
  })

  it("u3-R-02: «Расчёты» of a receipt and a sale — by itself, by the documents, not at all; what may be taken is told for the day of the invoice", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const one = await advance(buyer, deal, "1180", "2026-02-04T12:00:00")
    await advance(buyer, deal, "590", "2026-02-20T12:00:00")
    const may = async (date: string) => good<{ advances: { left: string; document: { id: string } }[] }>(await call(ahead.GET(req(`${WAREHOUSE}/documents/sale/advances?organization=ld&counterparty=${buyer}&contract=${deal}&date=${date}`), ctx({ kind: "sale" })))).advances
    expect([(await may("2026-02-10T12:00:00")).map((row) => [row.document.id, row.left]), (await may("2026-02-21T12:00:00")).length, (await may("2026-01-10T12:00:00")).length]).toEqual([[[one.id, "1180.00"]], 2, 0])
    const plain = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-10T12:00:00", "500")).document
    expect([plain.advanceMode, plain.advances.map((row) => row.amount)]).toEqual(["auto", ["590.00"]])
    expect((await sold(buyer, deal, "2026-02-11T12:00:00", "5000", { advanceMode: "document", advances: [{ documentId: one.id, amount: "1180" }] })).body).toMatchObject({ code: "ADVANCE_TOO_MUCH" })
    expect((await sold(buyer, deal, "2026-02-11T12:00:00", "5000", { advanceMode: "document", advances: [{ documentId: plain.id, amount: "10" }] })).body).toMatchObject({ code: "ADVANCE_NOT_FOUND" })
    // Left out, the way stays as it was said.
    const none = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-12T12:00:00", "100", { advanceMode: "none" })).document
    expect([(await reprice("sale", none.id, "200")).advanceMode, await left(none.id)]).toEqual(["none", { debt: "236.00" }])
    // The other organization of the CRM knows nothing of it.
    as("admin", OTHER)
    expect((await call(ahead.GET(req(`${WAREHOUSE}/documents/sale/advances?organization=ld&counterparty=${buyer}&contract=${deal}`), ctx({ kind: "sale" })))).body.data).toEqual({ advances: [] })
  })

  it("u3-R-02a: «Не зачитывать» — the usual entries, the debt written the other way, and its payment on the payment itself", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    await advance(buyer, deal, "11800", "2026-02-04T12:00:00")
    const sale = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-02-05T12:00:00", "20000", { advanceMode: "none" })).document
    const told = await moves(sale.id)
    expect(told.entries.map((one) => [one.debit.code, one.credit.code, one.amount])).toEqual([["211.01", "601.01.1", "20000.00"], ["211.01", "217.АВ", "3600.00"]])
    expect([told.due.map((one) => [one.out, one.document.id, one.net, one.vat]), told.saleSettlements.map((one) => [one.out, one.document.id, one.charged, one.chargedVat])]).toEqual([[[true, sale.id, "20000.00", "3600.00"]], [[undefined, sale.id, "20000.00", "3600.00"]]])
    const cash = await paid("cash_in", { operation: "customer_payment", date: "2026-02-09T12:00:00", counterpartyId: buyer, lines: [line("2360", deal, byDocument(sale.id))] })
    const paidOff = await moves(cash.id)
    expect([paidOff.due, paidOff.owed.map((one) => [one.out, one.document.id, one.net, one.vat]), paidOff.saleSettlements.map((one) => [one.document.id, one.charged, one.chargedVat])]).toEqual([[], [[true, cash.id, "2000.00", "360.00"]], [[sale.id, "2000.00", "360.00"]]])
  })

  it("u3-S-01#035: with the VAT split off the credit of 217.АВ is divided; with none split off the sale takes the advance and leaves the VAT alone", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer, { legalEntityId: "plain" })
    await paid("bank_in", { legalEntityId: "plain", bankAccountId: "pb", operation: "customer_payment", date: "2026-02-04T12:00:00", counterpartyId: buyer, lines: [line("11800", deal, { repay: "none" })] })
    const sale = await lined("sale", buyer, deal, "2026-02-16T12:00:00", [["20000", "18"]], "plain")
    expect([sorted(await entries(sale.id)), await left(sale.id)]).toEqual([["211.01 521.02 3600.00", "211.01 601.01.1 23600.00", "543.01 211.01 11800.00"], { debt: "11800.00" }])
    // An advance whose VAT never went to the budget brings none back: the invoice keeps the whole of its own.
    const other = await party(), theirs = await contract("customer", other)
    await advance(other, theirs, "11800", "2026-02-04T12:00:00", { vatDue: false })
    expect(sorted(await entries(good<{ document: DocumentCard }>(await sold(other, theirs, "2026-02-16T12:00:00", "20000")).document.id))).toEqual(["211.01 217.АВ 3600.00", "211.01 601.01.1 20000.00", "543.01 211.01 11800.00"])
  })

  it("u3-S-03#035: the sum and its VAT by the documents of settlement — the part an advance closed on it, the rest on the invoice; the register of sales whole", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const ahead = await advance(buyer, deal, "60174.98", "2026-01-22T12:00:00")
    const sale = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-01-31T12:00:00", "170216.50")).document
    const told = await moves(sale.id)
    expect(told.saleSettlements.map((one) => [one.document.id, one.charged, one.chargedVat]).sort()).toEqual([[ahead.id, "50995.75", "9179.23"], [sale.id, "119220.75", "21459.74"]].sort())
    expect([told.due.map((one) => [one.net, one.vat]), told.saleVat.map((one) => one.vat)]).toEqual([[["170216.50", "30638.97"]], ["30638.97"]])
  })

  it("u4-D-1.10#035: a paid invoice is corrected in place — its entries are new, the payment stands as it was, and what is left shows in the settlements", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const receipt = await lined("receipt", supplier, deal, "2026-02-02T12:00:00", [["10000", "18"]])
    const payment = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-10T12:00:00", counterpartyId: supplier, lines: [line("11800", deal, byDocument(receipt.id))] })
    const [was, books] = [await entries(payment.id), await book(payment.id)]
    const now = await reprice("receipt", receipt.id, "11000")
    expect([now.state, sorted(await entries(receipt.id)), await entries(payment.id), await book(payment.id), await left(receipt.id)]).toEqual(["posted", ["205.01 531.01 11000.00", "241.03 531.01 1980.00"], was, books, { debt: "1180.00" }])
    // Corrected below what was paid: the book keeps it, and nothing refuses.
    await reprice("receipt", receipt.id, "9000")
    expect(await left(receipt.id)).toEqual({ debt: "-1180.00" })
  })

  it("u4-D-1.10a: neither the correction of a paid sale nor its unposting asks or warns; the payment is not touched", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sale = await lined("sale", buyer, deal, "2026-02-02T12:00:00", [["1000", "18"]])
    const payment = await paid("bank_in", { operation: "customer_payment", date: "2026-02-10T12:00:00", counterpartyId: buyer, vatDue: true, lines: [line("1180", deal, byDocument(sale.id))] })
    const was = await entries(payment.id)
    const now = await reprice("sale", sale.id, "1250")
    expect([now.state, sorted(await entries(sale.id))]).toEqual(["posted", ["211.01 217.АВ 225.00", "211.01 601.01.1 1250.00"]])
    const gone = await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${sale.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: sale.id })))
    expect([gone.status, good<{ document: DocumentCard }>(gone).document.state, await entries(payment.id), await left(sale.id)]).toEqual([200, "draft", was, { debt: "-1180.00" }])
  })

  it("u3-S-06a: an advance given back takes its VAT out of the budget by every advance it touches, even one whose VAT never went there", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const first = await advance(buyer, deal, "590", "2026-02-04T12:00:00", { vatDue: false }), second = await advance(buyer, deal, "1180", "2026-02-05T12:00:00")
    const back = await paid("bank_out", { operation: "customer_refund", date: "2026-02-10T12:00:00", counterpartyId: buyer, lines: [line("1180", deal)] })
    const told = (await moves(back.id)).entries
    expect(told.map((one) => [one.kind, one.debit.code, one.credit.code, one.amount, under(one.debit).settlementDocuments ?? under(one.credit).issuedInvoices])).toEqual([
      ["payment.customerAdvance", "543.01", "223.01", "590.00", first.id], ["payment.customerAdvance", "543.01", "223.01", "590.00", second.id], ["vat.back", "521.02", "217.АВ", "90.00", first.id], ["vat.back", "521.02", "217.АВ", "90.00", second.id],
    ])
    expect([await left(first.id), await left(second.id)]).toEqual([{ advance: "0.00" }, { advance: "590.00" }])
    // The tick changes nothing here.
    const ticked = await paid("bank_out", { operation: "customer_refund", date: "2026-02-11T12:00:00", counterpartyId: buyer, vatDue: true, lines: [line("590", deal)] })
    expect(await entries(ticked.id)).toEqual([["543.01", "223.01", "590.00"], ["521.02", "217.АВ", "90.00"]])
  })

  it("u3-D-19#035: money back to a buyer and from a supplier — two entries and one, with the articles of their own", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const ahead = await advance(buyer, deal, "11800", "2026-02-04T12:00:00")
    const back = await paid("bank_out", { operation: "customer_refund", date: "2026-02-10T12:00:00", counterpartyId: buyer, lines: [line("11800", deal, byDocument(ahead.id))] })
    expect([await entries(back.id), (await moves(back.id)).entries.every((one) => one.debit.code !== "543.01" || under(one.debit).settlementDocuments === ahead.id)]).toEqual([[["543.01", "223.01", "11800.00"], ["521.02", "217.АВ", "1800.00"]], true])
    const supplier = await party(), bought = await contract("supplier", supplier)
    const out = await paid("bank_out", { operation: "supplier_payment", date: "2026-02-04T12:00:00", counterpartyId: supplier, lines: [line("5900", bought, { repay: "none" })] })
    // «Счёт авансов» 177.02.1 — a claim — is named by the document (the return of goods puts it by itself, card 040).
    const came = await paid("bank_in", { operation: "supplier_refund", date: "2026-02-10T12:00:00", counterpartyId: supplier, lines: [line("5900", bought, { ...byDocument(out.id), advanceAccount: "177.02.1" })] })
    expect(await entries(came.id)).toEqual([["223.01", "177.02.1", "5900.00"]])
  })

  it("u3-D-19a#035: the sum given back is compared with nothing: what is over opens the debt on the payment itself", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const came = await paid("bank_in", { operation: "supplier_refund", date: "2026-02-10T12:00:00", counterpartyId: supplier, lines: [line("5900", deal)] })
    const [only, ...more] = (await moves(came.id)).entries
    expect([only.debit.code, only.credit.code, only.amount, under(only.credit).settlementDocuments, more.length, await left(came.id)]).toEqual(["223.01", "531.01", "5900.00", came.id, 0, { debt: "5900.00" }])
  })

  it("u3-S-06b: «Счета-фактуры на аванс» — every advance of the period by the sum it came with, 18/136 of it charged once more, a document for each and once", async () => {
    expect(["320.00", "958.80", "950.14", "590.00"].map((sum) => advanceInvoiceVat(sum, "18"))).toEqual(["42.35", "126.90", "125.75", "78.09"])
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const first = await advance(buyer, deal, "950.14", "2026-04-03T10:00:00"), second = await advance(buyer, deal, "590", "2026-04-10T10:00:00", { vatDue: false })
    const month = async () => good<AdvanceInvoices & { mayWrite: boolean }>(await call(papers.GET(req(`${ACCOUNTING}/advance-invoices?organization=ld&from=2026-04-01&to=2026-04-30`))))
    expect((await month()).rows.map((row) => [row.payment.id, row.amount, row.vat, row.charged, row.document])).toEqual([[first.id, "950.14", "125.75", true, null], [second.id, "590.00", "78.09", false, null]])
    const press = () => call(papers.POST(req(`${ACCOUNTING}/advance-invoices`, "POST", { organization: "ld", from: "2026-04-01", to: "2026-04-30" })))
    // Two presses at once make one document of each.
    const both = await Promise.all([press(), press()])
    expect(both.map((one) => good<{ made: number }>(one).made).reduce((a, b) => a + b, 0)).toBe(2)
    const [one] = (await month()).rows
    const told = (await moves(one.document!.id)).entries
    expect(told.map((row) => [row.debit.code, row.credit.code, row.amount, row.date, under(row.debit).issuedInvoices])).toEqual([["217.АВ", "521.02", "125.75", "2026-04-03T23:59:59", first.id]])
    // The invoice that takes the advance takes off both: the VAT of the payment and the one of its document. In the program's own example the
    // first is 144.93 — what was left of a payment that had paid an invoice too (rule D-28a); of an advance alone it is 144.94.
    const sale = good<{ document: DocumentCard }>(await sold(buyer, deal, "2026-05-02T10:00:00", "5000")).document
    expect((await moves(sale.id)).entries.filter((row) => row.kind === "advance.vat").map((row) => [row.amount, under(row.credit).issuedInvoices])).toEqual([["270.69", first.id], ["78.09", second.id]])
    // Taken by an invoice, the advances are offered all the same, by the sums they came with.
    expect((await month()).rows.map((row) => [row.amount, row.vat])).toEqual([["950.14", "125.75"], ["590.00", "78.09"]])
    // Taken back it leaves nothing and may be made again.
    good(await call(paper.DELETE(req(`${ACCOUNTING}/advance-invoices/${one.document!.id}`, "DELETE"), ctx({ id: one.document!.id }))))
    expect([(await month()).rows[0].document, (await rows<{ sum: string }>(`SELECT COALESCE(SUM(amount), 0)::text AS sum FROM erp_facts WHERE "documentId" = $1`, one.document!.id))[0].sum, good<{ made: number }>(await press()).made]).toEqual([null, "0.00", 1])
    as("viewer")
    expect((await press()).status).toBe(403)
  })

  it("u2-B-415#035: a sale leads to its money, by the bank and by the cash desk", () => {
    expect(paymentsOf("sale", "s1").map((one) => one.href)).toEqual(["/accounting/bank/in/new?operation=customer_payment&invoice=s1", "/accounting/cash/in/new?operation=customer_payment&invoice=s1"])
  })
})

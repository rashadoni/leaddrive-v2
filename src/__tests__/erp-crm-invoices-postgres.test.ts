/**
 * An invoice of the CRM paid by a payment of the books, and a supplier's service, on a real Postgres (ERP card 036; rules CH-04, CH-04a, CH-05,
 * CH-07a, CH-08, CH-09, A-46b): written, posted and read by the real routes of the books and of the CRM. The application connects as a role
 * without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { InvoiceBasis, InvoiceWork } from "@/lib/erp/crm-invoice-store"
import type { DocumentCard, NewDocument } from "@/lib/erp/documents-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { PaymentCard } from "@/lib/erp/payments-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_crmi_${process.pid}_${Date.now()}`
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
const ORG = "erp-crmi-tenant"
const INVOICES = "http://localhost:3000/api/v1/invoices"
const OTHER = "erp-crmi-other"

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

describe.skipIf(!databaseUrl)("a CRM invoice in the books on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let bills!: typeof import("@/app/api/v1/warehouse/bills/route")
  let start!: typeof import("@/app/api/v1/accounting/payments/new/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let press!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let accounts!: typeof import("@/app/api/v1/accounting/document-accounts/route")
  let books!: typeof import("@/app/api/v1/accounting/crm-invoices/[id]/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let invoice!: typeof import("@/app/api/v1/invoices/[id]/route")
  let crmPayments!: typeof import("@/app/api/v1/invoices/[id]/payments/route")
  let crmPayment!: typeof import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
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
  const contract = async (kind: "supplier" | "customer", counterpartyId: string, legalEntityId = "ld") =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId, counterpartyId, number: `${++count}` })))).contract.id
  /** An invoice of the CRM as it stands in its table: the lines at their prices without VAT, the VAT of the whole beside them. */
  const invoiced = async (companyId: string | null, lines: readonly { productId: string; quantity: number; unitPrice: number }[], more: { subtotal?: number; tax?: number; currency?: string } = {}) => {
    const id = `invoice-${++count}`, subtotal = more.subtotal ?? lines.reduce((sum, one) => sum + one.quantity * one.unitPrice, 0), tax = more.tax ?? Math.round(subtotal * 18) / 100, total = Math.round((subtotal + tax) * 100) / 100
    await rls.runWithRlsBypass(() => prisma.invoice.create({ data: {
      id, organizationId: ORG, invoiceNumber: `INV-${count}`, title: "Hesab", status: "sent", currency: more.currency ?? "AZN", companyId, includeVat: true, taxRate: 0.18, subtotal, taxAmount: tax, totalAmount: total, balanceDue: total, issueDate: new Date("2026-02-01T00:00:00Z"),
      items: { create: lines.map((one, index) => ({ productId: one.productId, name: one.productId, quantity: one.quantity, unitPrice: one.unitPrice, total: one.quantity * one.unitPrice, sortOrder: index })) },
    } }))
    return id
  }
  const crm = async (id: string) => {
    const row = (await rls.runWithTenant(ORG, () => prisma.invoice.findFirst({ where: { id }, include: { payments: true } }))) as unknown as { status: string; paidAmount: unknown; balanceDue: unknown; payments: { id: string; amount: unknown; erpDocumentId: string | null }[] }
    return { status: row.status, paid: Number(row.paidAmount), due: Number(row.balanceDue), payments: row.payments.map((one) => [Number(one.amount), one.erpDocumentId]) }
  }
  const basis = async (invoiceId: string, paymentId = "") => (await call(start.GET(req(`${ACCOUNTING}/payments/new?crmInvoice=${invoiceId}${paymentId ? `&crmPayment=${paymentId}` : ""}`), undefined as never)))
  const crmBasis = async (invoiceId: string, paymentId = "") => good<{ crm: InvoiceBasis }>(await basis(invoiceId, paymentId)).crm
  /** Money that came by an invoice, written as its form sends it. */
  const pay = (kind: MoneyKind, invoiceId: string, counterpartyId: string, amount: string, more: { vatAmount?: string; contractId?: string | null; post?: boolean; date?: string; takesPaymentId?: string; repay?: string } = {}) => {
    const { vatAmount, contractId = null, post = true, date = "2026-02-10T12:00:00", repay = "auto", ...rest } = more
    return call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
      legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb", vatDue: true } : {}), operation: "customer_payment", date, counterpartyId, invoiceId, post,
      lines: [{ amount, contractId, vatRate: "18", vatKind: "vat18", repay, ...(vatAmount ? { vatAmount } : {}) }], ...rest,
    }), ctx({ kind })))
  }
  const paid = async (...asked: Parameters<typeof pay>) => good<{ payment: PaymentCard }>(await pay(...asked)).payment
  const state = (kind: MoneyKind, id: string, action: string) => call(press.POST(req(`${ACCOUNTING}/payments/${kind}/${id}/state`, "POST", { action }), ctx({ kind, id })))
  /** «Создать на основании» of the invoice: the sale its form opens, with the lines asked. */
  const opened = async (invoiceId: string) => good<{ document: NewDocument }>(await call(fresh.GET(req(`${WAREHOUSE}/documents/sale/new?invoice=${invoiceId}`), ctx({ kind: "sale" })))).document
  const sell = async (invoiceId: string, contractId: string, date: string, only?: readonly string[]) => {
    const form = await opened(invoiceId)
    return call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
      comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: form.priceMode, counterpartyId: form.counterpartyId, contractId, invoiceId, date, post: true,
      lines: form.lines.filter((line) => !only || only.includes(line.itemId)).map(({ itemId, quantity, price, vatRate }) => ({ itemId, quantity, price, vatRate })),
    }), ctx({ kind: "sale" })))
  }
  const work = async (invoiceId: string) => good<{ work: InvoiceWork; mayPay: boolean; maySell: boolean }>(await call(books.GET(req(`${ACCOUNTING}/crm-invoices/${invoiceId}`), ctx({ id: invoiceId }))))
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string) => (await moves(id)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  const left = async (documentId: string) => Object.fromEntries((await rows<{ kind: string; sum: string }>(`SELECT "debtKind" AS kind, SUM(amount)::text AS sum FROM erp_settlements WHERE "settlementDocumentId" = $1 GROUP BY 1`, documentId)).map((row) => [row.kind, row.sum]))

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
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    bills = await import("@/app/api/v1/warehouse/bills/route")
    start = await import("@/app/api/v1/accounting/payments/new/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    press = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    accounts = await import("@/app/api/v1/accounting/document-accounts/route")
    books = await import("@/app/api/v1/accounting/crm-invoices/[id]/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    invoice = await import("@/app/api/v1/invoices/[id]/route")
    crmPayments = await import("@/app/api/v1/invoices/[id]/payments/route")
    crmPayment = await import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      for (const [id, prefix] of [["ld", "LD"], ["bare", "LB"]]) await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `${id} TEST MMC`, prefix, voen: "1234567891" } })
      for (const id of ["cup", "tea"]) await prisma.product.create({ data: { organizationId: ORG, id, name: id, unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "rent", name: "Ofis icarəsi", unit: "ay", erpKind: "services", price: 0 } })
      // The policy names accounts of the chart, which the program lays when the books are first opened.
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "ld", validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.01", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "ld", validFrom: new Date("2026-06-01T00:00:00Z"), costAccount: "721", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.bankAccount.create({ data: { organizationId: ORG, id: "kb", legalEntityId: "ld", accountKind: "settlement", accountName: "kb", bankName: "Kapital Bank", accountNumber: "AZ00kb", currency: "AZN" } })
    })
    // Goods to sell from.
    as("admin")
    const first = await party("Anbar"), deal = await contract("supplier", first)
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: first, contractId: deal, date: "2026-01-05T10:00:00", post: true, lines: ["cup", "tea"].map((itemId) => ({ itemId, quantity: "1000", price: "1", vatRate: "none" })) }), ctx({ kind: "receipt" }))))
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

  /** 200,00 with 30,50 of VAT inside: the program's own example. */
  const example = (buyer: string) => invoiced(buyer, [{ productId: "cup", quantity: 2, unitPrice: 42.375 }, { productId: "tea", quantity: 4, unitPrice: 21.1875 }], { subtotal: 169.5, tax: 30.5 })

  it("u3-CH-04, u3-CH-01#036: money is received by the invoice; before the goods leave it stands on 543.01, and the same document gives the VAT to the budget", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer), id = await example(buyer)
    expect(await crmBasis(id)).toMatchObject({ invoice: { id, total: "200.00", counterpartyId: buyer }, paid: "0.00", left: "200.00", line: { amount: "200.00", vatRate: "18", vatAmount: "30.50" }, takes: null })
    const money = await paid("bank_in", id, buyer, "80", { contractId: deal })
    expect([money.invoice?.id, money.counterpartyId, money.amount]).toEqual([id, buyer, "80.00"])
    expect(await entries(money.id)).toEqual(expect.arrayContaining([["223.01", "543.01", "80.00"], ["217.АВ", "521.02", "12.20"]]))
    expect(await left(money.id)).toEqual({ advance: "80.00" })
    // The invoice of another buyer, of another currency, or of a person who is not a company is not paid by a document of the books.
    const other = await party()
    expect((await pay("bank_in", id, other, "10")).body).toMatchObject({ code: "INVOICE_OTHER_PARTY" })
    expect((await basis(await invoiced(buyer, [{ productId: "cup", quantity: 1, unitPrice: 10 }], { currency: "USD" }))).body).toMatchObject({ code: "INVOICE_CURRENCY" })
    expect((await basis(await invoiced(null, [{ productId: "cup", quantity: 1, unitPrice: 10 }]))).body).toMatchObject({ code: "INVOICE_WITHOUT_COMPANY" })
    // Another organization sees neither the invoice nor its money.
    as("admin", OTHER)
    expect((await basis(id)).status).toBe(404)
    expect((await call(books.GET(req(`${ACCOUNTING}/crm-invoices/${id}`), ctx({ id })))).status).toBe(404)
    // Who does not keep the money does not receive it by an invoice either.
    as("storekeeper")
    expect([403, 404]).toContain((await pay("bank_in", id, buyer, "10")).status)
  })

  it("u3-CH-04a, u3-CH-03#036: the state of the invoice follows its payments by itself; the next payment offers what is left of the sum and of its VAT", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer), id = await example(buyer)
    expect(await crm(id)).toMatchObject({ status: "sent", paid: 0, due: 200 })
    // Written and not posted, it changes nothing.
    const first = await paid("bank_in", id, buyer, "80", { contractId: deal, post: false })
    expect(await crm(id)).toMatchObject({ status: "sent", payments: [] })
    good(await state("bank_in", first.id, "post"))
    expect(await crm(id)).toMatchObject({ status: "partially_paid", paid: 80, due: 120, payments: [[80, first.id]] })
    expect((await crmBasis(id)).line).toEqual({ amount: "120.00", vatRate: "18", vatAmount: "18.30" })
    const second = await paid("cash_in", id, buyer, "120", { contractId: deal, vatAmount: "18.30", date: "2026-02-11T12:00:00" })
    expect(await crm(id)).toMatchObject({ status: "paid", paid: 200, due: 0 })
    expect(second.lines[0]).toMatchObject({ amount: "120.00", vatAmount: "18.30" })
    // Taken back in the books, it is taken back in the CRM: by «Отменить проведение» and by the mark.
    good(await state("cash_in", second.id, "unpost"))
    expect(await crm(id)).toMatchObject({ status: "partially_paid", paid: 80, due: 120 })
    good(await state("bank_in", first.id, "mark"))
    expect(await crm(id)).toMatchObject({ paid: 0, due: 200, payments: [] })
    // Two people at once: the invoice has both payments and the right rest.
    await Promise.all(["50", "70"].map((sum) => paid("bank_in", id, buyer, sum, { contractId: deal })))
    expect(await crm(id)).toMatchObject({ status: "partially_paid", paid: 120, due: 80 })
  })

  it("u3-CH-04a: the payment closes the oldest invoice of the contract, not the one it was made from; a storno takes it off the invoice", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer)
    const older = await invoiced(buyer, [{ productId: "cup", quantity: 1, unitPrice: 100 }]), newer = await invoiced(buyer, [{ productId: "tea", quantity: 1, unitPrice: 200 }])
    const one = good<{ document: DocumentCard }>(await sell(older, deal, "2026-02-03T12:00:00")).document, two = good<{ document: DocumentCard }>(await sell(newer, deal, "2026-02-04T12:00:00")).document
    const money = await paid("bank_in", newer, buyer, "118", { contractId: deal })
    expect([await left(one.id), await left(two.id)]).toEqual([{ debt: "0.00" }, { debt: "236.00" }])
    expect([(await crm(newer)).status, (await crm(older)).status]).toEqual(["partially_paid", "sent"])
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: "ld", date: "2026-02-20T12:00:00", reversedId: money.id }))))
    expect(await crm(newer)).toMatchObject({ paid: 0, payments: [] })
  })

  it("u3-CH-05: the state is changed by hand only while no sale names the invoice; then the CRM neither pays it nor takes its payment off", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer), id = await example(buyer)
    const put = (body: object) => call(invoice.PUT(req(`${INVOICES}/${id}`, "PUT", body), ctx({ id })))
    const crmPay = (amount: number) => call(crmPayments.POST(req(`${INVOICES}/${id}/payments`, "POST", { amount, paymentDate: "2026-02-10" }), ctx({ id })))
    expect((await put({ status: "draft" })).status).toBe(200)
    expect((await put({ status: "sent" })).status).toBe(200)
    expect((await work(id)).work).toMatchObject({ inBooks: false, total: "200.00", paid: "0.00", left: "200.00", leftVat: "30.50", waits: { lines: 2, quantity: "6.000", unit: "ədəd" } })
    const sale = good<{ document: DocumentCard }>(await sell(id, deal, "2026-02-12T12:00:00")).document
    expect(await put({ status: "paid" })).toMatchObject({ status: 409, body: { code: "INVOICE_IN_BOOKS", saleId: sale.id } })
    // The rest of the invoice is edited as before.
    expect((await put({ title: "Hesab, dekabr" })).status).toBe(200)
    expect(await crmPay(10)).toMatchObject({ status: 409, body: { code: "INVOICE_IN_BOOKS" } })
    const money = await paid("bank_in", id, buyer, "50", { contractId: deal })
    const [held] = (await rows<{ id: string }>(`SELECT id FROM invoice_payments WHERE "erpDocumentId" = $1`, money.id))
    expect(await call(crmPayment.DELETE(req(`${INVOICES}/${id}/payments/${held.id}`, "DELETE"), ctx({ id, paymentId: held.id })))).toMatchObject({ status: 409, body: { code: "PAYMENT_IN_BOOKS", document: { id: money.id, number: money.number } } })
    // The sale is taken back: the state is a person's again, and a payment of the books is still the books' own.
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${sale.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: sale.id }))))
    expect((await put({ status: "sent" })).status).toBe(200)
    expect((await call(crmPayment.DELETE(req(`${INVOICES}/${id}/payments/${held.id}`, "DELETE"), ctx({ id, paymentId: held.id })))).status).toBe(409)
  })

  it("u3-CH-07a: the second sale by an invoice takes only the lines that did not leave yet", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer)
    const id = await invoiced(buyer, [{ productId: "cup", quantity: 2, unitPrice: 50 }, { productId: "tea", quantity: 4, unitPrice: 25 }])
    const lines = async () => (await opened(id)).lines.map((line) => [line.itemId, Number(line.quantity), Number(line.price)])
    expect(await lines()).toEqual([["cup", 2, 50], ["tea", 4, 25]])
    const first = good<{ document: DocumentCard }>(await sell(id, deal, "2026-02-05T12:00:00", ["cup"])).document
    expect([await lines(), first.invoice?.id]).toEqual([[["tea", 4, 25]], id])
    expect((await work(id)).work).toMatchObject({ shipped: "118.00", waits: { lines: 1, quantity: "4.000" }, sales: [{ id: first.id }] })
    // The first sale opened again does not count itself as shipped by somebody else.
    good(await sell(id, deal, "2026-02-06T12:00:00"))
    expect([await lines(), (await work(id)).work.waits.lines]).toEqual([[], 0])
    // Taken back, its lines wait again.
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${first.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: first.id }))))
    expect(await lines()).toEqual([["cup", 2, 50]])
  })

  it("u3-CH-08#036: money the CRM took before the first sale comes into the books as an advance first; until then the sale is not posted", async () => {
    as("admin")
    const buyer = await party(), deal = await contract("customer", buyer), id = await example(buyer)
    expect((await call(crmPayments.POST(req(`${INVOICES}/${id}/payments`, "POST", { amount: 59, paymentDate: "2026-02-02", paymentMethod: "bank_transfer" }), ctx({ id })))).status).toBe(201)
    const [old] = await rows<{ id: string }>(`SELECT id FROM invoice_payments WHERE "invoiceId" = $1`, id)
    const refused = await sell(id, deal, "2026-02-12T12:00:00")
    expect(refused).toMatchObject({ status: 409, body: { code: "INVOICE_PAYMENTS_WAIT", invoiceId: id, paymentId: old.id } })
    expect((await work(id)).work.payments).toEqual([expect.objectContaining({ id: old.id, amount: "59.00", document: null })])
    // Its document has the sum and the day of the payment that is there, and makes no second one.
    expect(await crmBasis(id, old.id)).toMatchObject({ takes: { id: old.id, amount: "59.00", date: "2026-02-02" }, line: { amount: "59.00", vatRate: "18", vatAmount: "9.00" } })
    expect((await pay("bank_in", id, buyer, "60", { contractId: deal, takesPaymentId: old.id })).body).toMatchObject({ code: "CRM_PAYMENT_DIFFERS" })
    const taken = await paid("bank_in", id, buyer, "59", { contractId: deal, takesPaymentId: old.id, date: "2026-02-02T12:00:00", repay: "none" })
    expect(await crm(id)).toMatchObject({ paid: 59, payments: [[59, taken.id]] })
    expect(await entries(taken.id)).toEqual(expect.arrayContaining([["223.01", "543.01", "59.00"]]))
    expect((await pay("bank_in", id, buyer, "59", { takesPaymentId: old.id })).body).toMatchObject({ code: "CRM_PAYMENT_TAKEN" })
    const sale = good<{ document: DocumentCard }>(await sell(id, deal, "2026-02-12T12:00:00")).document
    expect([sale.advances.map((one) => one.amount), await left(taken.id)]).toEqual([["59.00"], { advance: "0.00" }])
    // Let go again, the payment of the CRM stays where it was.
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${sale.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: sale.id }))))
    good(await state("bank_in", taken.id, "unpost"))
    expect(await crm(id)).toMatchObject({ paid: 59, payments: [[59, null]] })
  })

  // «Поступление: услуги (акт)»

  const served = (counterpartyId: string, contractId: string, date: string, more: object = {}, line: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: "ld", operation: "services", priceMode: "on_top", counterpartyId, contractId, date, post: true, lines: [{ itemId: "rent", quantity: "1", price: "2000", vatRate: "18", ...line }], ...more,
  }), ctx({ kind: "receipt" })))
  const billed = async (vendorId: string, total = 2360, more: object = {}) => {
    const id = `bill-${++count}`
    await rls.runWithRlsBypass(() => prisma.bill.create({ data: { id, organizationId: ORG, billNumber: `İC-${count}`, vendorName: "İcarəçi", vendorId, title: "Ofis icarəsi", status: "pending", totalAmount: total, balanceDue: total, issueDate: new Date("2026-02-01T00:00:00Z"), dueDate: new Date("2026-02-28T00:00:00Z"), ...more } }))
    return id
  }
  const waiting = async () => good<{ bills: { id: string }[] }>(await call(bills.GET(req(`${WAREHOUSE}/bills`), undefined as never))).bills.map((one) => one.id)

  it("u3-CH-09, u3-P-01#036: a supplier's bill becomes «Поступление» of services: a cost and its VAT on 241.04 against 531.01, and nothing on the warehouse", async () => {
    as("admin")
    const supplier = await party(), deal = await contract("supplier", supplier), bill = await billed(supplier)
    const draft = await billed(supplier, 100, { status: "draft" }), dollars = await billed(supplier, 100, { currency: "USD" })
    expect([(await waiting()).includes(bill), (await waiting()).includes(draft), (await waiting()).includes(dollars)]).toEqual([true, false, false])
    const form = good<{ document: NewDocument }>(await call(fresh.GET(req(`${WAREHOUSE}/documents/receipt/new?operation=services&bill=${bill}`), ctx({ kind: "receipt" })))).document
    expect(form).toMatchObject({ operation: "services", counterpartyId: supplier, bill: { id: bill, total: "2360.00", dueDate: "2026-02-28" }, incomingNumber: "" })
    const act = good<{ document: DocumentCard }>(await served(supplier, deal, "2026-02-15T12:00:00", { billId: bill, dueDate: "2026-02-28" })).document
    expect(act).toMatchObject({ operation: "services", bill: { id: bill }, dueDate: "2026-02-28", totals: { total: "2360.00", vat: "360.00" } })
    expect((await entries(act.id)).sort()).toEqual([["241.04", "531.01", "360.00"], ["721.01", "531.01", "2000.00"]].sort())
    expect([await left(act.id), (await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM wh_stock_moves WHERE "documentId" = $1`, act.id))[0].n]).toEqual([{ debt: "2360.00" }, 0])
    // One bill — one document; the mark gives it back.
    expect((await waiting()).includes(bill)).toBe(false)
    expect((await served(supplier, deal, "2026-02-16T12:00:00", { billId: bill })).body).toMatchObject({ code: "BILL_TAKEN" })
    const twin = await billed(supplier)
    const both = await Promise.all([1, 2].map(() => served(supplier, deal, "2026-02-16T12:00:00", { billId: twin })))
    expect(both.map((one) => one.status).sort()).toEqual([201, 409])
    // The VAT of a service waits to be settled as the VAT of goods does.
    const [vat] = await rows<{ event: string; amount: string; vat: string }>(`SELECT event, SUM(amount)::text AS amount, SUM(vat)::text AS vat FROM erp_vat_events WHERE "documentId" = $1 GROUP BY 1`, act.id)
    expect(vat).toEqual({ event: "charged", amount: "2000.00", vat: "360.00" })
    // Written again with another sum, it stays one document with one version of its entries.
    const card = good<{ document: DocumentCard }>(await call(document.GET(req(`${WAREHOUSE}/documents/receipt/${act.id}`), ctx({ kind: "receipt", id: act.id })))).document
    good(await call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${act.id}`, "PATCH", { comment: "", legalEntityId: "ld", operation: "services", priceMode: "on_top", counterpartyId: supplier, contractId: deal, date: card.date, updatedAt: card.updatedAt, lines: [{ itemId: "rent", quantity: "1", price: "1000", vatRate: "none", costAccount: "711.01" }] }), ctx({ kind: "receipt", id: act.id }))))
    expect(await entries(act.id)).toEqual([["711.01", "531.01", "1000.00"]])
    // Goods are not a service, and a service does not lie on a warehouse.
    expect((await served(supplier, deal, "2026-02-17T12:00:00", {}, { itemId: "cup" })).status).toBeGreaterThanOrEqual(400)
  })

  it("u1-A-46b, u1-A-46a#036: a new line of a service and a new requisition take the main cost account of the policy on their day; a person's own stays", async () => {
    as("admin")
    const usual = async (costs: string, organization: string, day: string) => good<{ costs: { usual: { account: string; itemId: string }; items: { id: string; name: string }[] } }>(await call(accounts.GET(req(`${ACCOUNTING}/document-accounts?organization=${organization}&day=${day}&costs=${costs}`), undefined as never))).costs
    const service = await usual("services", "ld", "2026-02-15")
    expect([service.usual.account, service.items.find((one) => one.id === service.usual.itemId)?.name]).toEqual(["721.01", "Digər xərclər"])
    // The policy names a group from June: the group stands, as the program puts it.
    expect((await usual("services", "ld", "2026-06-10")).usual.account).toBe("721")
    expect((await usual("services", "bare", "2026-02-15")).usual.account).toBe("")
    expect([(await usual("1", "ld", "2026-02-15")).usual.account, (await usual("1", "bare", "2026-02-15")).usual.account]).toEqual(["721.01", "721.05"])
    const spent = good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/requisition`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", date: "2026-02-15T12:00:00", post: true, lines: [{ itemId: "cup", quantity: "1" }] }), ctx({ kind: "requisition" })))).document
    expect(spent.costAccount).toBe("721.01")
    // A line nobody touched is written with them, and its VAT stands on 241.04.
    const lessor = await party(), rent = await contract("supplier", lessor), plain = good<{ document: DocumentCard }>(await served(lessor, rent, "2026-02-15T12:00:00")).document
    expect([plain.lines[0].costAccount, (await entries(plain.id)).sort()]).toEqual(["721.01", [["241.04", "531.01", "360.00"], ["721.01", "531.01", "2000.00"]]])
    // Without a policy no account is guessed: the debt is there, and the cost waits for a person on «Чего не хватает для учёта».
    const supplier = await party(), deal = await contract("supplier", supplier, "bare")
    const waits = good<{ document: DocumentCard }>(await served(supplier, deal, "2026-02-15T12:00:00", { legalEntityId: "bare" })).document
    expect([waits.lines[0].costAccount, await left(waits.id), (await entries(waits.id)).filter(([, , sum]) => sum === "2000.00").map(([debit]) => debit)]).toEqual(["", { debt: "2360.00" }, expect.not.arrayContaining(["721.05", "721.01"])])
    expect(good<{ document: DocumentCard }>(await served(supplier, deal, "2026-02-15T12:00:00", { legalEntityId: "bare" }, { costAccount: "731.09" })).document.lines[0].costAccount).toBe("731.09")
  })
})

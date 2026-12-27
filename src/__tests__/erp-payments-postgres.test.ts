/**
 * The four documents of money on a real Postgres (ERP card 032; rules D-04–D-08, D-10–D-12, D-25, D-27, D-28, D-34, D-34a, D-35, D-37): a
 * payment is written, posted, corrected and taken back by the real routes; it divides itself between the invoices of its contract as
 * the program does, moves the money of our places, and what the books say is read from the books. The application connects
 * as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { MONEY_OPERATIONS, type MoneyJournal, type MoneyKind, type MoneyOperation } from "@/lib/erp/money-documents"
import { offeredOperations } from "@/lib/erp/payments"
import type { OpenSums, OwedParty, PaymentCard, PaymentPlace } from "@/lib/erp/payments-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_pay_${process.pid}_${Date.now()}`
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
const ORG = "erp-pay-tenant"
const OTHER = "erp-pay-other"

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
interface Open extends OpenSums { contracts: { id: string; without: boolean; kind: string }[] }
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null }

describe.skipIf(!databaseUrl)("the four documents of money on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let journals!: typeof import("@/app/api/v1/accounting/money/[journal]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let one!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
  let state!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let opened!: typeof import("@/app/api/v1/accounting/payments/open/route")
  let parties!: typeof import("@/app/api/v1/accounting/payments/parties/route")
  let fresh!: typeof import("@/app/api/v1/accounting/payments/new/route")
  let onTheWay!: typeof import("@/app/api/v1/accounting/payments/contract/route")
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
  const invoice = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, total: string, date: string) => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "in_sum", counterpartyId, contractId, date, post: true, lines: [{ itemId: "goods", quantity: "1", price: total, vatRate: "18" }],
  }), ctx({ kind })))).document

  const send = (kind: MoneyKind | string, body: object) => call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb" } : {}), ...body }), ctx({ kind })))
  const paid = async (kind: MoneyKind, body: object) => good<{ payment: PaymentCard }>(await send(kind, { post: true, ...body })).payment
  const line = (amount: string, contractId: string | null, more: Partial<Line> = {}): Line => ({ amount, contractId, vatRate: "18", vatKind: "vat18", ...more })
  const read = async (kind: MoneyKind, id: string) => good<{ payment: PaymentCard }>(await call(one.GET(req(`${ACCOUNTING}/payments/${kind}/${id}`), ctx({ kind, id })))).payment
  const correct = (card: PaymentCard, body: object) => call(one.PATCH(req(`${ACCOUNTING}/payments/${card.kind}/${card.id}`, "PATCH", { legalEntityId: "ld", operation: card.operation, date: card.date, bankAccountId: card.bankAccountId, counterpartyId: card.counterpartyId, updatedAt: card.updatedAt, ...body }), ctx({ kind: card.kind, id: card.id })))
  const press = (card: PaymentCard, action: string, key?: string) => call(state.POST(req(`${ACCOUNTING}/payments/${card.kind}/${card.id}/state`, "POST", { action, ...(key ? { key } : {}) }), ctx({ kind: card.kind, id: card.id })))
  const open = async (side: "supplier" | "customer" | "other", counterparty: string, more: Record<string, string> = {}) => good<Open>(await call(opened.GET(req(`${ACCOUNTING}/payments/open?${new URLSearchParams({ side, organization: "ld", counterparty, ...more })}`))))
  const lefts = (rows: OpenSums["debts"]) => rows.map((row) => [row.documentId, row.left])
  /** What the payment did to the debts, by the book itself. */
  const settled = (id: string) => rows<{ document: string; kind: string; amount: string }>(`SELECT "settlementDocumentId" AS document, "debtKind" AS kind, SUM(amount)::text AS amount FROM erp_settlements WHERE "documentId" = $1 GROUP BY 1, 2 HAVING SUM(amount) <> 0 ORDER BY 2 DESC, 1`, id)
  const money = async () => Object.fromEntries((await rows<{ place: string; amount: string }>(`SELECT "bankAccountId" AS place, amount::text FROM erp_cash_balances WHERE "legalEntityId" = 'ld'`)).map((row) => [row.place || "cash", row.amount]))
  const refusal = async (answer: Promise<{ status: number; body: { code: string; field?: string; problem?: string; line?: number } }>) => { const { status, body } = await answer; return [status, body.code, body.field, ...(body.line ? [body.line] : [])] }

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
    journals = await import("@/app/api/v1/accounting/money/[journal]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    one = await import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
    state = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    opened = await import("@/app/api/v1/accounting/payments/open/route")
    parties = await import("@/app/api/v1/accounting/payments/parties/route")
    fresh = await import("@/app/api/v1/accounting/payments/new/route")
    onTheWay = await import("@/app/api/v1/accounting/payments/contract/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      for (const [id, accountKind, currency] of [["kb", "settlement", "AZN"], ["vat", "vat_deposit", "AZN"], ["usd", "settlement", "USD"]]) await prisma.bankAccount.create({ data: { organizationId: ORG, id, legalEntityId: "ld", accountKind, accountName: id, bankName: "Kapital Bank", accountNumber: `AZ00${id}`, currency } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    // Goods to sell from: the sales below take one each.
    as("admin")
    const first = await party("Anbar"), deal = await contract("supplier", first)
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: first, contractId: deal, date: "2026-01-05T10:00:00", post: true, lines: [{ itemId: "goods", quantity: "1000", price: "1", vatRate: "none" }] }), ctx({ kind: "receipt" }))))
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

  it("u3-D-10: the kinds of «Списание с расчетного счета» — a transfer to our other account is there when there is one; a kind of another document is refused", async () => {
    expect(MONEY_OPERATIONS.bank_out).toEqual(["supplier_payment", "customer_refund", "tax", "other_settlement", "own_transfer", "cash_withdrawal", "bank_fee", "other_out"])
    expect([offeredOperations("bank_out", 1).includes("own_transfer"), offeredOperations("bank_out", 2).includes("own_transfer"), offeredOperations("bank_in", 1).includes("from_own_account")]).toEqual([false, true, false])
    as("accountant")
    expect(await refusal(send("bank_out", { operation: "customer_payment" }))).toEqual([400, "INVALID", "operation"])
    expect((await send("bank_elsewhere", { operation: "tax" })).status).toBe(404)
    // Money between our own places is one document: both of them move, and nothing is owed to anybody.
    const before = await money()
    const moved = await paid("bank_out", { operation: "own_transfer", otherBankAccountId: "vat", amount: "2000", date: "2026-03-02T10:00:00" })
    expect([moved.amount, moved.counterpartyId, moved.lines, moved.cashFlowItemId]).toEqual(["2000.00", null, [], "supplied:own_transfer"])
    const after = await money()
    expect([Number(after.kb) - Number(before.kb ?? 0), Number(after.vat) - Number(before.vat ?? 0)]).toEqual([-2000, 2000])
    expect(await refusal(send("bank_out", { operation: "own_transfer", otherBankAccountId: "kb", amount: "1", post: true }))).toEqual([400, "PAYMENT_FIELD", "otherBankAccountId"])
    // The books are kept in manats.
    expect(await refusal(send("bank_out", { operation: "own_transfer", otherBankAccountId: "usd", amount: "1", post: true }))).toEqual([409, "BANK_ACCOUNT_CURRENCY", "otherBankAccountId"])
  })

  it("u3-D-11: the kinds of the other three; the twin of a document that moves the money moves none itself", async () => {
    expect([MONEY_OPERATIONS.bank_in, MONEY_OPERATIONS.cash_out, MONEY_OPERATIONS.cash_in]).toEqual([
      ["customer_payment", "supplier_refund", "other_settlement", "from_own_account", "cash_deposit", "other_in"], ["supplier_payment", "customer_refund", "to_bank", "other_out"], ["customer_payment", "from_bank"],
    ])
    as("accountant")
    const before = await money()
    // Cash from the bank: the order of the cash desk moves both places, the bank's own document is posted and writes nothing.
    const order = await paid("cash_in", { operation: "from_bank", otherBankAccountId: "kb", amount: "200", date: "2026-03-03T10:00:00" })
    const twin = await paid("bank_out", { operation: "cash_withdrawal", amount: "200", date: "2026-03-03T10:00:00" })
    expect([order.state, twin.state]).toEqual(["posted", "posted"])
    const after = await money()
    expect([Number(after.kb) - Number(before.kb), Number(after.cash) - Number(before.cash ?? 0)]).toEqual([-200, 200])
    // The bank's journal shows both, so that the money of the day adds up.
    const { rows: seen } = good<MoneyJournal>(await call(journals.GET(req(`${ACCOUNTING}/money/bank?day=2026-03-03`), ctx({ journal: "bank" }))))
    expect(seen.map((row) => row.id).sort()).toEqual([order.id, twin.id].sort())
    const back = await paid("cash_out", { operation: "to_bank", otherBankAccountId: "kb", amount: "50", date: "2026-03-03T12:00:00" })
    expect([back.otherBankAccountId, Number((await money()).cash) - Number(after.cash)]).toEqual(["kb", -50])
  })

  it("u3-D-12: the kinds are called in Azerbaijani as the program calls them", () => {
    const az = JSON.parse(readFileSync("messages/az.json", "utf8")).erpWork
    const named = (kind: MoneyKind) => MONEY_OPERATIONS[kind].map((operation: MoneyOperation) => (kind.startsWith("cash") && az.money.operationsOfCash[operation]) || az.money.operations[operation])
    expect(named("bank_in")).toEqual(["Alıcıdan ödəniş", "Satıcıdan qaytarılan", "Kontraqentlərlə digər hesablaşmalar", "Digər hesabdan köçürmə", "Nağd ödəmə", "Digər mədaxil"])
    expect(named("bank_out")).toEqual(["Tədarükçüyə ödəniş", "Alıcıya qaytarmaq", "Verginin ödənişi", "Kontraqentlərlə digər hesablaşmalar", "Təşkilatın digər hesabına köçürmə", "Nağd pulun çıxarılması", "Bankın komissiyası", "Digər silinmələr"])
    expect(named("cash_in")).toEqual(["Alıcıdan ödəniş", "Bankdan nağd pulun alınması"])
    expect(named("cash_out")).toEqual(["Tədarükçüyə ödəniş", "Alıcıya qaytarılma", "Banka nağd pulun verilməsi", "Vasitəli xərc"])
    expect(az.payment.documents).toEqual({ bank_in: "Hesablaşma hesabına daxilolma", bank_out: "Hesablaşma hesabından xaricolma", cash_in: "Nağd pulların daxil olması", cash_out: "Nağd pulların verilməsi" })
  })

  it("u3-D-04: every field of «Списание с расчетного счета» is kept, the payment is posted and corrected in place", async () => {
    as("accountant")
    const supplier = await party("Kofe İdxal"), deal = await contract("supplier", supplier)
    const bought = await invoice("receipt", supplier, deal, "1180", "2026-04-02T10:00:00")
    const body = {
      operation: "supplier_payment", date: "2026-04-10T12:30:00", paperNumber: "318", paperDate: "2026-04-10", counterpartyId: supplier, purpose: "Müqavilə üzrə mala görə", comment: "qeyd", bankConfirmed: true, vatFromDeposit: true, vatPayment: true, vatDue: true, moneyAccount: "223.01",
      lines: [line("1180", deal, { repay: "document", settlementDocumentId: bought.id })],
    }
    const draft = good<{ payment: PaymentCard }>(await send("bank_out", body)).payment
    expect(draft).toMatchObject({ ...body, number: expect.stringMatching(/^LD00-\d{6}$/), state: "draft", amount: "1180.00", counterpartyName: expect.stringContaining("Kofe İdxal"), legalEntityName: "LD TEST MMC", authorName: "accountant", cashFlowItemId: "supplied:supplier_payment", repaid: [], lines: [{ contractId: deal, amount: "1180.00", vatRate: "18", vatKind: "vat18", vatAmount: "180.00", repay: "document", settlementDocumentId: bought.id, settlementDocument: { number: bought.number } }] } as object)
    // A draft does nothing; posted, it pays the invoice and moves the money — the VAT off the deposit account (card 040a) — and so does its correction.
    const before = await money()
    const went = async () => { const now = await money(); return ["kb", "vat"].map((place) => (Number(now[place] ?? 0) - Number(before[place] ?? 0)).toFixed(2)) }
    expect(await settled(draft.id)).toEqual([])
    const posted = good<{ payment: PaymentCard }>(await press(draft, "post")).payment
    expect([posted.state, await settled(draft.id), await went()]).toEqual(["posted", [{ document: bought.id, kind: "debt", amount: "-1180.00" }], ["-1000.00", "-180.00"]])
    const lesser = good<{ payment: PaymentCard }>(await correct(posted, { vatFromDeposit: true, lines: [line("680", deal, { repay: "document", settlementDocumentId: bought.id })] })).payment
    expect([lesser.state, lesser.amount, lesser.repaid.map((row) => [row.documentId, row.amount]), await went()]).toEqual(["posted", "680.00", [[bought.id, "-680.00"]], ["-576.27", "-103.73"]])
    expect((await correct(posted, { lines: [line("1", deal)] })).body.code).toBe("DOCUMENT_STALE")
    // «Разбить платеж»: two contracts in one payment, the sum of it is the sum of the lines.
    const second = await contract("supplier", supplier)
    const divided = await paid("bank_out", { operation: "supplier_payment", date: "2026-04-11T09:00:00", counterpartyId: supplier, lines: [line("500", deal), line("100", second, { vatRate: "none", vatKind: "exempt" })] })
    expect([divided.amount, divided.lines.map((row) => [row.contractId, row.amount, row.vatAmount]), await settled(divided.id)]).toEqual(["600.00", [[deal, "500.00", "76.27"], [second, "100.00", "0.00"]], [{ document: bought.id, kind: "debt", amount: "-500.00" }, { document: divided.id, kind: "advance", amount: "100.00" }]])
    // Taken back it leaves nothing behind; marked, it is not posted again until the mark is taken off.
    const undone = good<{ payment: PaymentCard }>(await press(divided, "unpost")).payment
    expect([undone.state, await settled(divided.id)]).toEqual(["draft", []])
    const marked = good<{ payment: PaymentCard }>(await press(undone, "mark")).payment
    expect([marked.state, marked.commands, (await press(marked, "post")).body.code]).toEqual(["marked", ["unmark"], "DOCUMENT_MARKED"])
  })

  it("u3-D-05: «Поступление на расчетный счет» — the payer's sum closes the sale, the rest stands on the payment as an advance", async () => {
    as("accountant")
    const buyer = await party("Mağaza Şərq"), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "23600", "2026-04-10T10:00:00")
    const card = await paid("bank_in", { operation: "customer_payment", date: "2026-04-25T15:20:00", paperNumber: "77", paperDate: "2026-04-25", counterpartyId: buyer, purpose: "Satış üzrə", lines: [line("25 000,00", deal)] })
    expect(card).toMatchObject({ number: expect.stringMatching(/^LD00-\d{6}$/), amount: "25000.00", counterpartyId: buyer, bankAccountId: "kb", paperNumber: "77", cashFlowItemId: "supplied:customer_payment", lines: [{ vatAmount: "3813.56", repay: "auto", debtAccount: null, advanceAccount: null }] })
    expect(await settled(card.id)).toEqual([{ document: sold.id, kind: "debt", amount: "-23600.00" }, { document: card.id, kind: "advance", amount: "1400.00" }])
    expect(card.repaid.map((row) => [row.own, row.debtKind, row.amount])).toEqual(expect.arrayContaining([[false, "debt", "-23600.00"], [true, "advance", "1400.00"]]))
    const now = await open("customer", buyer)
    expect([now.debts, lefts(now.advances)]).toEqual([[], [[card.id, "1400.00"]]])
  })

  it("u3-D-06: the ticks about VAT of a receipt are kept as they were set, and none of them sets itself", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const plain = await paid("bank_in", { operation: "customer_payment", date: "2026-05-01T10:00:00", counterpartyId: buyer, lines: [line("118", deal)] })
    expect([plain.vatDue, plain.vatPayment, plain.bankConfirmed]).toEqual([false, false, false])
    const ticked = good<{ payment: PaymentCard }>(await correct(plain, { lines: [line("118", deal)], vatDue: true })).payment
    expect([ticked.vatDue, ticked.vatPayment, (await read("bank_in", plain.id)).vatDue]).toEqual([true, false, true])
    // The form is told our accounts and what the rules put on this day; «Bank hesabı» is asked for when there are two.
    const place = good<PaymentPlace>(await call(fresh.GET(req(`${ACCOUNTING}/payments/new?organization=ld&day=2026-05-01`))))
    expect([place.accounts.map((row) => row.id).sort(), place.rules.money.kb, place.rules.money.cash, place.rules.settlements]).toEqual([["kb", "usd", "vat"], "223.01", "221.01", { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" }])
    expect(place.chart.some((row) => row.code === "521.02") && !place.chart.some((row) => row.code === "521")).toBe(true)
  })

  it("u3-D-07: the two documents of the cash desk — a number, a counterparty, the sum and what it pays; the money is of the cash desk", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "2360", "2026-05-05T10:00:00")
    const before = await money()
    const came = await paid("cash_in", { operation: "customer_payment", date: "2026-05-06T10:00:00", counterpartyId: buyer, comment: "kassa", lines: [line("2360", deal)] })
    expect([came.number.startsWith("LD00-"), came.bankAccountId, came.comment, await settled(came.id)]).toEqual([true, null, "kassa", [{ document: sold.id, kind: "debt", amount: "-2360.00" }]])
    const supplier = await party(), bought = await contract("supplier", supplier)
    const went = await paid("cash_out", { operation: "supplier_payment", date: "2026-05-06T11:00:00", counterpartyId: supplier, lines: [line("590", bought)] })
    expect([await settled(went.id), Number((await money()).cash) - Number(before.cash ?? 0), (await money()).kb]).toEqual([[{ document: went.id, kind: "advance", amount: "590.00" }], 1770, before.kb])
  })

  it("u3-D-08: a cash order keeps what is printed on it; the ticks of a bank document are not of the cash desk", async () => {
    as("accountant")
    const orderWords = { person: "Əliyev Rəşad", basis: "Satış üzrə", attached: "qaimə" }
    const spent = await paid("cash_out", { operation: "other_out", amount: "10", costAccount: "731.09", date: "2026-05-07T10:00:00", orderWords, vatDue: true, vatPayment: true, vatFromDeposit: true, bankConfirmed: true, bankAccountId: "kb" })
    expect(spent).toMatchObject({ orderWords, vatDue: false, vatPayment: false, vatFromDeposit: false, bankConfirmed: false, bankAccountId: null, costAccount: "731.09", amount: "10.00" })
    const bank = await paid("bank_out", { operation: "other_out", amount: "30", costAccount: "731.09", date: "2026-05-07T11:00:00", orderWords })
    expect(bank.orderWords).toEqual({ person: "", basis: "", attached: "" })
  })

  it("u3-D-25: «Прочие расчеты» take a contract of their own kind and nothing else; the other expense and income need the account, not the counterparty", async () => {
    as("accountant")
    const someone = await party(), asSupplier = await contract("supplier", someone)
    const other = (contractId: string | null) => send("bank_out", { operation: "other_settlement", post: true, date: "2026-05-10T10:00:00", counterpartyId: someone, lines: [line("100", contractId, { vatRate: "none", vatKind: "exempt" })] })
    expect(await refusal(other(null))).toEqual([400, "PAYMENT_FIELD", "contractId", 1])
    expect((await other(asSupplier)).body.code).toBe("CONTRACT_NOT_FOUND")
    // «Без договора» of this kind is not offered and not taken.
    const without = good<{ contract: { id: string } }>(await call(onTheWay.POST(req(`${ACCOUNTING}/payments/contract`, "POST", { kind: "other", legalEntityId: "ld", counterpartyId: someone, without: true })))).contract.id
    expect(await refusal(other(without))).toEqual([404, "CONTRACT_NOT_FOUND", "contractId", 1])
    const loan = good<{ contract: { id: string } }>(await call(onTheWay.POST(req(`${ACCOUNTING}/payments/contract`, "POST", { kind: "other", legalEntityId: "ld", counterpartyId: someone, number: "B-1" })))).contract.id
    const gave = good<{ payment: PaymentCard }>(await other(loan)).payment
    // The sum stands on the payment itself, on the side of the suppliers' account.
    expect(await rows(`SELECT side, "contractId" AS contract, amount::text FROM erp_settlements WHERE "documentId" = $1`, gave.id)).toEqual([{ side: "supplier", contract: loan, amount: "-100.00" }])
    expect(await refusal(send("bank_out", { operation: "other_out", post: true, amount: "30" }))).toEqual([400, "PAYMENT_FIELD", "costAccount"])
    expect(await refusal(send("bank_in", { operation: "other_in", post: true, costAccount: "611.09" }))).toEqual([400, "PAYMENT_FIELD", "amount"])
    const income = await paid("bank_in", { operation: "other_in", amount: "50", costAccount: "611.09", date: "2026-05-10T12:00:00" })
    expect([income.counterpartyId, income.costAccount, await settled(income.id)]).toEqual([null, "611.09", []])
    // A group of the chart is not an account; a bank's fee needs the bank.
    expect((await send("bank_out", { operation: "other_out", post: true, amount: "30", costAccount: "731" })).body.code).toBe("ACCOUNT_NOT_IN_LIST")
    expect(await refusal(send("bank_out", { operation: "bank_fee", post: true, amount: "35", costAccount: "731.10" }))).toEqual([400, "PAYMENT_FIELD", "counterpartyId"])
  })

  it("u3-D-27: «Вид оплаты» is empty and needed — a draft waits for it, a payment is not posted without it; there is no 20 %", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const body = { operation: "supplier_payment", date: "2026-05-12T10:00:00", counterpartyId: supplier, lines: [line("100", deal, { vatKind: null })] }
    expect(await refusal(send("bank_out", { ...body, post: true }))).toEqual([400, "PAYMENT_FIELD", "vatKind", 1])
    const draft = good<{ payment: PaymentCard }>(await send("bank_out", body)).payment
    expect([draft.lines[0].vatKind, (await press(draft, "post")).body]).toEqual([null, expect.objectContaining({ code: "PAYMENT_FIELD", field: "vatKind", line: 1 })])
    expect((await send("bank_out", { ...body, lines: [line("100", deal, { vatKind: "vat20" })] })).status).toBe(400)
    // «Без НДС» with «Сумма с НДС 18 %» is taken as it is: the kind moves nothing.
    const mixed = good<{ payment: PaymentCard }>(await correct(draft, { post: true, lines: [line("100", deal, { vatRate: "none", vatKind: "vat18" })] })).payment
    expect([mixed.state, mixed.lines[0].vatAmount, mixed.lines[0].vatKind]).toEqual(["posted", "0.00", "vat18"])
  })

  it("u3-D-28: by itself — the oldest invoice of the contract first; by a document — that one; not at all — an advance. Two at once do not take one invoice", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier), another = await contract("supplier", supplier)
    const elder = await invoice("receipt", supplier, deal, "590", "2026-06-02T10:00:00"), newer = await invoice("receipt", supplier, deal, "1180", "2026-06-16T10:00:00"), foreign = await invoice("receipt", supplier, another, "236", "2026-06-01T10:00:00")
    const pay = (amount: string, more: Partial<Line> = {}, date = "2026-06-20T10:00:00") => paid("bank_out", { operation: "supplier_payment", date, counterpartyId: supplier, lines: [line(amount, deal, more)] })
    // The debts of the other contract are not touched, though they are older.
    const first = await pay("1000")
    expect(await settled(first.id)).toEqual(expect.arrayContaining([{ document: elder.id, kind: "debt", amount: "-590.00" }, { document: newer.id, kind: "debt", amount: "-410.00" }]))
    const whole = await open("supplier", supplier)
    expect(lefts(whole.debts)).toEqual([[foreign.id, "236.00"], [newer.id, "770.00"]])
    expect(whole.debts[1].document).toMatchObject({ kind: "receipt", number: newer.number, dueDate: "2026-06-16" })
    const none = await pay("50", { repay: "none" })
    expect(await settled(none.id)).toEqual([{ document: none.id, kind: "advance", amount: "50.00" }])
    const named = await pay("100", { repay: "document", settlementDocumentId: newer.id })
    expect(await settled(named.id)).toEqual([{ document: newer.id, kind: "debt", amount: "-100.00" }])
    // An invoice of a later day is not a debt of this day yet: what is paid before it is an advance.
    const early = await pay("30", {}, "2026-06-10T10:00:00")
    expect(await settled(early.id)).toEqual([{ document: early.id, kind: "advance", amount: "30.00" }])
    // A document of somebody else is refused.
    expect(await refusal(send("bank_out", { operation: "supplier_payment", post: true, counterpartyId: supplier, lines: [line("1", deal, { repay: "document", settlementDocumentId: "nobody" })] }))).toEqual([404, "SETTLEMENT_DOCUMENT_NOT_FOUND", "settlementDocumentId", 1])
    const [a, b] = await Promise.all([pay("670"), pay("670")])
    const took = (await rows<{ sum: string }>(`SELECT COALESCE(SUM(amount), 0)::text AS sum FROM erp_settlements WHERE "settlementDocumentId" = $1`, newer.id))[0].sum
    expect([took, (await settled(a.id)).concat(await settled(b.id)).map((row) => [row.kind, row.amount]).sort()]).toEqual(["0.00", [["advance", "670.00"], ["debt", "-670.00"]].sort()])
    // One press is one document, however many times it is sent.
    const key = "press-once-please"
    const twice = await Promise.all([1, 2].map(() => send("bank_out", { operation: "supplier_payment", post: true, key, counterpartyId: supplier, lines: [line("5", deal)] })))
    expect(new Set(twice.map((answer) => answer.body.data.payment.id)).size).toBe(1)
  })

  it("u3-D-34: money a supplier sends back is «Возврат от поставщика» under the contract with the supplier; there is no kind for a payment the bank returned", async () => {
    as("accountant")
    expect(Object.values(MONEY_OPERATIONS).flat().filter((operation) => /return|bounce/.test(operation))).toEqual([])
    const supplier = await party(), deal = await contract("supplier", supplier)
    const advance = await paid("bank_out", { operation: "supplier_payment", date: "2026-07-01T10:00:00", counterpartyId: supplier, lines: [line("1000", deal)] })
    const back = await paid("bank_in", { operation: "supplier_refund", date: "2026-07-05T10:00:00", counterpartyId: supplier, lines: [line("400", deal)] })
    expect([back.cashFlowItemId, await settled(back.id), lefts((await open("supplier", supplier)).advances)]).toEqual(["supplied:supplier_refund", [{ document: advance.id, kind: "advance", amount: "-400.00" }], [[advance.id, "600.00"]]])
  })

  it("u3-D-34a: 1 000,00 paid for an invoice of 590,00 and 100,00 returned — the advance is 310,00; with no advance the debt of the invoice opens again", async () => {
    as("accountant")
    const supplier = await party(), deal = await contract("supplier", supplier)
    const bought = await invoice("receipt", supplier, deal, "590", "2026-07-10T10:00:00")
    const before = await paid("bank_out", { operation: "supplier_payment", date: "2026-07-11T10:00:00", counterpartyId: supplier, lines: [line("1000", deal)] })
    const back = await paid("bank_in", { operation: "supplier_refund", date: "2026-07-12T10:00:00", counterpartyId: supplier, lines: [line("100", deal)] })
    expect([await settled(back.id), lefts((await open("supplier", supplier)).advances)]).toEqual([[{ document: before.id, kind: "advance", amount: "-100.00" }], [[before.id, "310.00"]]])
    const more = await paid("bank_in", { operation: "supplier_refund", date: "2026-07-13T10:00:00", counterpartyId: supplier, lines: [line("400", deal)] })
    expect(await settled(more.id)).toEqual([{ document: bought.id, kind: "debt", amount: "90.00" }, { document: before.id, kind: "advance", amount: "-310.00" }])
    expect(lefts((await open("supplier", supplier)).debts)).toEqual([[bought.id, "90.00"]])
    // The buyer's side is the same: his advance goes back first.
    const buyer = await party(), sale = await contract("customer", buyer)
    const gave = await paid("bank_in", { operation: "customer_payment", date: "2026-07-14T10:00:00", counterpartyId: buyer, lines: [line("118", sale)] })
    const returned = await paid("bank_out", { operation: "customer_refund", date: "2026-07-15T10:00:00", counterpartyId: buyer, lines: [line("118", sale)] })
    expect([await settled(returned.id), (await open("customer", buyer)).advances]).toEqual([[{ document: gave.id, kind: "advance", amount: "-118.00" }], []])
  })

  it("u3-D-35: what is left on the account is not checked — it goes below zero and nothing is refused", async () => {
    as("accountant")
    const before = Number((await money()).kb)
    await paid("bank_out", { operation: "tax", amount: "999999.99", costAccount: "521.10", date: "2026-08-01T10:00:00" })
    expect(Number((await money()).kb)).toBeCloseTo(before - 999999.99, 2)
    expect(Number((await money()).kb)).toBeLessThan(0)
  })

  it("u3-D-37: the statement is written by hand, and a payment says that the bank confirmed it", async () => {
    as("accountant")
    const card = await paid("bank_out", { operation: "tax", amount: "10", costAccount: "521.02", date: "2026-08-02T10:00:00", bankConfirmed: true })
    expect((await read("bank_out", card.id)).bankConfirmed).toBe(true)
    // Whom we owe is asked for by the nearest day; anyone of the companies is found by a word.
    const owed = async (query: string) => good<{ parties: OwedParty[]; total: string; owed: number }>(await call(parties.GET(req(`${ACCOUNTING}/payments/parties?${query}`))))
    const { parties: list, owed: count } = await owed("side=supplier")
    expect(count).toBe(list.length)
    expect(list.every((row) => Number(row.debt) > 0) && [...list].sort((a, b) => ((a.due ?? "") < (b.due ?? "") ? -1 : 1)).map((row) => row.due).join()).toBe(list.map((row) => row.due).join())
    expect((await owed(`side=supplier&search=${encodeURIComponent("kofe idxal")}`)).parties[0].name).toContain("Kofe İdxal")
    // Who may not pay does not pay, who may not see sums does not see them, and another company sees nothing of this one.
    as("viewer")
    expect((await send("bank_out", { operation: "tax", amount: "1", costAccount: "521.02" })).status).toBe(403)
    expect((await read("bank_out", card.id)).amount).toBe("10.00")
    as("storekeeper")
    expect([(await call(one.GET(req(`${ACCOUNTING}/payments/bank_out/${card.id}`), ctx({ kind: "bank_out", id: card.id })))).status, (await call(parties.GET(req(`${ACCOUNTING}/payments/parties?side=supplier`)))).status]).toEqual([403, 403])
    as("admin", OTHER)
    expect((await call(one.GET(req(`${ACCOUNTING}/payments/bank_out/${card.id}`), ctx({ kind: "bank_out", id: card.id })))).status).toBe(404)
    expect((await press(card, "unpost")).status).toBe(404)
  })
})

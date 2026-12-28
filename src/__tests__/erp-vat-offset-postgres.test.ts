/**
 * «Взаимозачет НДС» and the VAT of a month on a real Postgres (ERP card 039; rules P-03–P-12, I-01, I-06, I-07, I-07a, A-68, D-1.10, D-2.3): filled, posted,
 * changed and taken back by the real routes, on the program's own example of April and May. Every case has an organization
 * of its own. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { AdjustmentCard } from "@/lib/erp/adjustments-store"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { LedgerReportData } from "@/lib/erp/ledger-reports-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { VatMonth } from "@/lib/erp/vat-month-store"
import { netOfTaken, type OffsetLine } from "@/lib/erp/vat-offset"
import type { OffsetCard, OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_vatm_${process.pid}_${Date.now()}`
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
const ORG = "erp-vatm-tenant"
const OTHER = "erp-vatm-other"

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

describe.skipIf(!databaseUrl)("the VAT of a month, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpostDocument!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let payment!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
  let pressMoney!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let adjust!: typeof import("@/app/api/v1/accounting/adjustments/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let reports!: typeof import("@/app/api/v1/accounting/reports/[report]/route")
  let vat!: typeof import("@/app/api/v1/accounting/vat/route")
  let one!: typeof import("@/app/api/v1/accounting/vat/[id]/route")
  let press!: typeof import("@/app/api/v1/accounting/vat/[id]/state/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let found!: typeof import("@/app/api/v1/accounting/vat/invoices/route")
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
  /** An organization of the case's own: its numbers and its months begin from nothing. `split` — «Выделение НДС из дохода». */
  const firm = async (split = true) => {
    const id = `firm-${++count}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${count} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: split, vatRetail: true, vatAccount: "217.АВ" } })
      for (const [kind, accountKind] of [["kb", "settlement"], ["vat", "vat_deposit"]]) await prisma.bankAccount.create({ data: { organizationId: ORG, id: `${kind}-${id}`, legalEntityId: id, accountKind, accountName: kind, bankName: "Bank", accountNumber: `AZ00${kind}${id}`, currency: "AZN" } })
    })
    return id
  }
  const deal = async (entity: string, kind: "supplier" | "customer", name = "LD Təchizatçı MMC") => {
    const party = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: party, name } }))
    const contract = good<{ contract: { id: string; name: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId: party, number: `${++count}` })))).contract
    return { entity, party, contract: contract.id, contractName: contract.name }
  }
  type Deal = Awaited<ReturnType<typeof deal>>
  /** 10 000,00 at 18 % is 11 800,00 with its VAT. */
  const invoiceBody = (of: Deal, date: string, price: string, more: object = {}) => ({ comment: "", legalEntityId: of.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: of.party, contractId: of.contract, date: `${date}T10:00:00`, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more })
  const invoice = async (kind: "receipt" | "sale", of: Deal, date: string, price: string, more: object = {}) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", invoiceBody(of, date, price, more)), ctx({ kind })))).document
  const lineOf = (of: Deal, amount: string, more: { vatRate?: string; vatAmount?: string; invoice?: string } = {}) => {
    const vatRate = more.vatRate ?? "18"
    return { amount, contractId: of.contract, vatRate, vatKind: vatRate === "18" ? "vat18" : "exempt", ...(more.vatAmount ? { vatAmount: more.vatAmount } : {}), ...(more.invoice ? { repay: "document", settlementDocumentId: more.invoice } : { repay: "none" }) }
  }
  const moneyBody = (kind: MoneyKind, of: Deal, date: string, line: object, more: object = {}) => ({ legalEntityId: of.entity, ...(kind.startsWith("bank") ? { bankAccountId: `kb-${of.entity}` } : {}), operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date: `${date}T12:00:00`, counterpartyId: of.party, post: true, lines: [line], ...more })
  const paid = async (kind: MoneyKind, of: Deal, date: string, line: object, more: object = {}) => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", moneyBody(kind, of, date, line, more)), ctx({ kind })))).payment
  /** A supplier's invoice of 10 000,00 and the money for it. */
  const bought = async (of: Deal, date: string, price: string, payments: readonly [string, string, { vatRate?: string; vatAmount?: string }?][] = [], more: object = {}) => {
    const paper = await invoice("receipt", of, date, price, more)
    for (const [day, amount, line] of payments) await paid("bank_out", of, day, lineOf(of, amount, { ...line, invoice: paper.id }))
    return paper
  }

  const fill = async (entity: string, on: string) => good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=${on}`)))).rows
  const month = async (entity: string, of: string) => good<{ month: VatMonth }>(await call(vat.GET(req(`${ACCOUNTING}/vat?organization=${entity}&month=${of}`)))).month
  const line = ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }: OffsetLine): OffsetLine => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })
  const send = (entity: string, of: string, lines: readonly OffsetLine[], more: object = {}) => call(vat.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: entity, month: of, lines: lines.map(line), post: true, ...more })))
  const offset = async (...asked: Parameters<typeof send>) => good<{ document: OffsetCard }>(await send(...asked)).document
  const change = (card: OffsetCard, lines: readonly OffsetLine[], more: object = {}) => call(one.PATCH(req(`${ACCOUNTING}/vat/${card.id}`, "PATCH", { legalEntityId: card.legalEntityId, month: card.month, lines: lines.map(line), updatedAt: card.updatedAt, ...more }), ctx({ id: card.id })))
  const act = (id: string, action: string) => call(press.POST(req(`${ACCOUNTING}/vat/${id}/state`, "POST", { action }), ctx({ id })))
  const read = async (id: string) => good<{ document: OffsetCard }>(await call(one.GET(req(`${ACCOUNTING}/vat/${id}`), ctx({ id })))).document
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string) => (await moves(id)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** The five figures of each line, in the order of the columns. */
  const five = (lines: readonly OffsetLine[]) => lines.map((row) => [row.charged, row.chargedVat, row.paid, row.paidVat, row.amount])
  const sums = (lines: readonly OffsetLine[]) => lines.map((row) => row.amount)
  /** The program's own example: five invoices of 10 000,00 + 1 800,00 in April, each paid its own way, and one of January nobody paid. */
  const april = async () => {
    const entity = await firm(), of = await deal(entity, "supplier")
    await bought(of, "2026-01-05", "10000")
    const p1 = await bought(of, "2026-04-02", "10000", [["2026-04-06", "11800"]])
    const p2 = await bought(of, "2026-04-03", "10000", [["2026-04-07", "4720"]])
    const p3 = await bought(of, "2026-04-08", "10000", [["2026-04-09", "10000", { vatRate: "none" }]])
    const p4 = await bought(of, "2026-04-10", "10000", [["2026-04-13", "6800", { vatAmount: "1800" }]])
    const p8 = await bought(of, "2026-04-14", "10000", [["2026-04-15", "10000", { vatRate: "none" }]])
    await paid("bank_out", of, "2026-04-15", lineOf(of, "1800", { invoice: p8.id }), { bankAccountId: `vat-${entity}` })
    return { entity, of, p1, p2, p3, p4, p8 }
  }
  const APRIL = [["10000.00", "1800.00", "10000.00", "1800.00", "1800.00"], ["10000.00", "1800.00", "4000.00", "720.00", "720.00"], ["10000.00", "1800.00", "5762.71", "1037.29", "1037.29"], ["10000.00", "1800.00", "11525.42", "274.58", "274.58"]]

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
    unpostDocument = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    payment = await import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
    pressMoney = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    adjust = await import("@/app/api/v1/accounting/adjustments/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    reports = await import("@/app/api/v1/accounting/reports/[report]/route")
    vat = await import("@/app/api/v1/accounting/vat/route")
    one = await import("@/app/api/v1/accounting/vat/[id]/route")
    press = await import("@/app/api/v1/accounting/vat/[id]/state/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    found = await import("@/app/api/v1/accounting/vat/invoices/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "parts", name: "Ehtiyat hissəsi", unit: "ədəd", erpKind: "materials", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "repair", name: "Təmir", unit: "ədəd", erpKind: "services", price: 10 } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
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

  it("u3-P-03: «Взаимозачет НДС» is one of an organization a month and stands on its last day; the program holds a second one back", async () => {
    as("accountant")
    const { entity } = await april()
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"), { comment: "aprel" })
    expect([card.date, card.balancesOn, card.state, card.amount, card.comment, card.commands]).toEqual(["2026-04-30T12:00:00", "2026-04-30", "posted", "3831.87", "aprel", ["write", "post", "unpost", "mark"]])
    const second = await send(entity, "2026-04", [])
    expect([second.status, second.body.code, second.body.documentId]).toEqual([409, "VAT_OFFSET_EXISTS", card.id])
    // Another organization has the same month for itself, and February ends on its own day.
    const next = await firm()
    expect((await offset(next, "2026-02", [])).date).toBe("2026-02-28T12:00:00")
    // Two presses at once make one document.
    const both = await Promise.all([send(next, "2026-04", []), send(next, "2026-04", [])])
    expect(both.map((one) => one.status).sort()).toEqual([201, 409])
    // The same press repeated gives the same document.
    const key = "press-of-one-month"
    const [first, again] = [await offset(next, "2026-05", [], { key }), await offset(next, "2026-05", [], { key })]
    expect(again.id).toBe(first.id)
    // A marked one frees the month, and does not come back over another.
    good(await act(card.id, "mark"))
    expect(await rows(`SELECT 1 FROM erp_vat_events WHERE "documentId" = $1 GROUP BY "documentId" HAVING SUM(vat) <> 0`, card.id)).toEqual([])
    const instead = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    expect([instead.amount, (await act(card.id, "unmark")).body.code]).toEqual(["3831.87", "VAT_OFFSET_EXISTS"])
    // The base holds the day and the month by itself.
    for (const statement of [`UPDATE erp_documents SET date = '2026-04-15T12:00:00' WHERE id = '${instead.id}'`, `UPDATE erp_documents SET state = 'draft' WHERE id = '${card.id}'`]) await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(statement))).rejects.toThrow()
  })

  it("u1-A-68#039: its number is eleven digits without the prefix, counted by itself", async () => {
    as("accountant")
    const { entity } = await april()
    expect([(await offset(entity, "2026-04", [])).number, (await offset(entity, "2026-05", [])).number]).toEqual(["00000000001", "00000000002"])
    expect((await invoice("receipt", await deal(entity, "supplier"), "2026-05-05", "1")).number).toMatch(/^L300-\d{6}$/)
  })

  it("u3-P-04: «Заполнить» takes the paid VAT that is not taken yet — April 3 831,87, May 2 117,29, and nothing without new money", async () => {
    as("accountant")
    const { entity, of, p1, p2, p3, p4, p8 } = await april()
    const first = await fill(entity, "2026-04-30")
    expect([five(first), first.map((one) => one.settlementDocumentId)]).toEqual([APRIL, [p1.id, p2.id, p4.id, p8.id]])
    // On an earlier «Дата остатков» there is what was paid by then.
    expect(sums(await fill(entity, "2026-04-07"))).toEqual(["1800.00", "720.00"])
    await offset(entity, "2026-04", first)
    for (const on of ["2026-05-31", "2026-06-30"]) expect(await fill(entity, on)).toEqual([])
    for (const [paper, day, amount] of [[p2, "2026-05-05", "7080"], [p3, "2026-05-06", "1800"], [p4, "2026-05-07", "5000"]] as const) await paid("bank_out", of, day, lineOf(of, amount, { invoice: paper.id }))
    const may = await fill(entity, "2026-05-31")
    expect(five(may)).toEqual([["6000.00", "1080.00", "6000.00", "1080.00", "1080.00"], ["10000.00", "1800.00", "11525.42", "274.58", "274.58"], ["4237.28", "762.71", "4237.28", "762.71", "762.71"]])
    expect((await offset(entity, "2026-05", may)).amount).toBe("2117.29")
    expect(await fill(entity, "2026-06-30")).toEqual([])
  })

  it("u3-P-05: Дт 521.02 Кт 241.03 by goods and Кт 241.04 by services, an entry an invoice, on the last day of the month", async () => {
    as("accountant")
    const entity = await firm(), goods = await deal(entity, "supplier", "Mal MMC"), repair = await deal(entity, "supplier", "Təmir MMC")
    const paper = await bought(goods, "2026-04-02", "10000", [["2026-04-06", "11800"]])
    const service = await bought(repair, "2026-04-03", "500", [["2026-04-07", "590"]], { operation: "services", warehouseId: null, lines: [{ itemId: "repair", quantity: "1", price: "500", vatRate: "18", costAccount: "721.05" }] })
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const told = await moves(card.id)
    expect(told.entries.map((one) => [one.kind, one.date, one.debit.code, one.credit.code, one.amount])).toEqual([["vat.offset", "2026-04-30T12:00:00", "521.02", "241.03", "1800.00"], ["vat.offset", "2026-04-30T12:00:00", "521.02", "241.04", "90.00"]])
    // Under the account of the VAT — whose it is and by which invoice.
    expect(told.entries.map((one) => one.credit.about.map((value) => value.document?.id ?? value.text))).toEqual([["Mal MMC", paper.id], ["Təmir MMC", service.id]])
    // Another account of the goods' VAT moves the entry with the invoice's own: neither is kept.
    as("chief")
    good(await call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { role: "inputVat", legalEntityId: entity, groupKey: "goods", validFrom: "2026-04-01", accountCode: "241.01" }))))
    expect(await entries(card.id)).toEqual([["521.02", "241.01", "1800.00"], ["521.02", "241.04", "90.00"]])
    // Taken back, it has no entries, and its VAT waits again.
    good(await act(card.id, "unpost"))
    expect(sums(await fill(entity, "2026-04-30"))).toEqual(["1800.00", "90.00"])
  })
  it("u4-D-2.3#039: «Взаимозачеты НДС» of the offset — «Расход» by each invoice, one pair of figures off what was charged and off what was paid", async () => {
    as("accountant")
    const { entity, of } = await april()
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const told = await moves(card.id)
    expect(told.vatOffsets.map((one) => [one.out, one.party, one.contract, one.charged, one.chargedVat, one.paid, one.paidVat])).toEqual([["10000.00", "1800.00"], ["4000.00", "720.00"], ["5762.72", "1037.29"], ["1525.44", "274.58"]].map(([net, tax]) => [true, "LD Təchizatçı MMC", of.contractName, net, tax, net, tax]))
    expect([told.owed, told.due, told.saleVat]).toEqual([[], [], []])
  })

  it("u3-P-06: the account it was paid from says nothing — the deposit account of the VAT is a bank too, and «Без НДС» gives none", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    const plain = await bought(of, "2026-04-02", "10000", [["2026-04-06", "11800"]])
    const apart = await bought(of, "2026-04-03", "10000", [["2026-04-07", "10000", { vatRate: "none" }]])
    expect((await fill(entity, "2026-04-30")).map((one) => one.settlementDocumentId)).toEqual([plain.id])
    await paid("bank_out", of, "2026-04-08", lineOf(of, "1800", { invoice: apart.id }), { bankAccountId: `vat-${entity}`, vatPayment: true })
    expect(five(await fill(entity, "2026-04-30"))[1]).toEqual(["10000.00", "1800.00", "11525.42", "274.58", "274.58"])
  })

  it("u3-P-06a: an invoice paid from the cash desk is left out; the bank's and the one an advance closed are taken", async () => {
    as("accountant")
    const entity = await firm(), bank = await deal(entity, "supplier"), ahead = await deal(entity, "supplier"), cash = await deal(entity, "supplier"), cashAhead = await deal(entity, "supplier")
    const one = await bought(bank, "2026-04-02", "1000", [["2026-04-06", "1180"]])
    await paid("bank_out", ahead, "2026-04-01", lineOf(ahead, "1180"))
    const two = await bought(ahead, "2026-04-03", "1000")
    const three = await bought(cash, "2026-04-04", "1000")
    const spent = await paid("cash_out", cash, "2026-04-05", lineOf(cash, "1180", { invoice: three.id }))
    // Money that went ahead from the cash desk is the cash desk's money all the same.
    await paid("cash_out", cashAhead, "2026-04-01", lineOf(cashAhead, "590"))
    await bought(cashAhead, "2026-04-06", "500")
    const list = await fill(entity, "2026-04-30")
    expect([five(list), list.map((one) => [one.settlementDocumentId, one.byAdvance])]).toEqual([[["1000.00", "180.00", "1000.00", "180.00", "180.00"], ["1000.00", "180.00", "1000.00", "180.00", "180.00"]], [[one.id, false], [two.id, true]]])
    expect(await entries(spent.id)).toEqual([["531.01", "221.01", "1180.00"]])
    const told = await month(entity, "2026-04")
    expect([told.lost.total, told.lost.count, told.waits.count]).toEqual(["270.00", 2, 0])
  })

  it("u3-P-07: the table is the person's — lines are changed, dropped and added; «Заполнить» of a posted document leaves only the new payment", async () => {
    as("accountant")
    const { entity, of, p1, p3 } = await april()
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    // Its own write-offs are counted: without new money the table is empty.
    expect(await fill(entity, "2026-04-30")).toEqual([])
    const late = await bought(of, "2026-04-20", "10000", [["2026-04-27", "11800"]])
    const fresh = await fill(entity, "2026-04-30")
    expect([fresh.map((one) => one.settlementDocumentId), sums(fresh), (await read(card.id)).amount]).toEqual([[late.id], ["1800.00"], "3831.87"])
    // Written so, the document has the new payment alone: the 3 831,87 leave the entries.
    const written = good<{ document: OffsetCard }>(await change(card, fresh)).document
    expect([written.state, written.amount, await entries(card.id)]).toEqual(["posted", "1800.00", [["521.02", "241.03", "1800.00"]]])
    // One line dropped, one changed, one added by hand — an invoice the register does not offer; the sums are taken as they are written.
    const mine = [{ ...fresh[0], amount: "1000.00" }, { settlementDocumentId: p1.id, charged: "0.00", chargedVat: "0.00", paid: "0.00", paidVat: "0.00", amount: "1037.29" }, { settlementDocumentId: p3.id, charged: "", chargedVat: "", paid: "", paidVat: "", amount: "274,58" }]
    const byHand = good<{ document: OffsetCard }>(await change(written, mine)).document
    expect([sums(byHand.lines), byHand.lines[1].incomingNumber]).toEqual([["1000.00", "1037.29", "274.58"], ""])
    // The register loses the VAT and the VAT × 100 / 18; a kopeck may stay there.
    expect(["1037.29", "274.58", "1800.00"].map(netOfTaken)).toEqual(["5762.72", "1525.44", "10000.00"])
    expect(await rows(`SELECT SUM(amount)::text AS net, SUM(vat)::text AS vat FROM erp_vat_events WHERE "documentId" = $1 AND "settlementDocumentId" = $2`, card.id, p1.id)).toEqual([{ net: "5762.72", vat: "1037.29" }])
    // What a person can add: the invoices whose VAT is not taken, by the name or the number.
    const picks = good<{ rows: OffsetRow[] }>(await call(found.GET(req(`${ACCOUNTING}/vat/invoices?organization=${entity}&on=2026-04-30&q=${encodeURIComponent("təchizatçı")}`)))).rows
    expect(picks.map((one) => one.settlementDocumentId)).toContain(p3.id)
    // An invoice twice, one that is not there, and a table somebody has written since are not taken.
    const wrong = async (lines: object[], more: object = {}) => { const { status, body } = await change(byHand, lines as OffsetLine[], more); return [status, body.code, body.line] }
    expect(await wrong([mine[0], mine[0]])).toEqual([409, "VAT_OFFSET_TWICE", 2])
    expect(await wrong([{ ...mine[0], settlementDocumentId: "nobody" }])).toEqual([404, "SETTLEMENT_DOCUMENT_NOT_FOUND", 1])
    expect(await wrong([{ ...mine[0], amount: "-5" }])).toEqual([400, "INVALID", undefined])
    expect(await wrong(mine, { updatedAt: card.updatedAt })).toEqual([409, "DOCUMENT_STALE", undefined])
  })

  it("u3-P-08: 267,25 of an invoice on two accounts is 178,17 and 89,08 — by their VAT, the last takes the rest", async () => {
    as("chief")
    const entity = await firm(), of = await deal(entity, "supplier")
    good(await call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { role: "inputVat", legalEntityId: entity, groupKey: "materials", validFrom: "2026-01-01", accountCode: "241.04" }))))
    const paper = await bought(of, "2026-04-02", "0", [], { lines: [{ itemId: "goods", quantity: "1", price: "1000", vatRate: "18" }, { itemId: "parts", quantity: "1", price: "500", vatRate: "18" }] })
    await paid("bank_out", of, "2026-04-06", lineOf(of, "1752", { invoice: paper.id }))
    const list = await fill(entity, "2026-04-30")
    expect(five(list)).toEqual([["1500.00", "270.00", "1484.75", "267.25", "267.25"]])
    const card = await offset(entity, "2026-04", list)
    expect(await entries(card.id)).toEqual([["521.02", "241.03", "178.17"], ["521.02", "241.04", "89.08"]])
    expect((await month(entity, "2026-04")).written.map((one) => [one.account, one.amount])).toEqual([["241.03", "178.17"], ["241.04", "89.08"]])
  })

  it("u3-P-09: an invoice without the number and the day of its e-qaimə is taken all the same", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    await bought(of, "2026-04-02", "1000", [["2026-04-06", "1180"]])
    await bought(of, "2026-04-03", "1000", [["2026-04-06", "1180"]], { incomingNumber: "MT261104000001", incomingDate: "2026-04-03" })
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    expect(card.lines.map((one) => [one.incomingNumber, one.incomingDate, one.amount])).toEqual([["", "", "180.00"], ["MT261104000001", "2026-04-03", "180.00"]])
    expect(await entries(card.id)).toEqual([["521.02", "241.03", "180.00"], ["521.02", "241.03", "180.00"]])
  })

  it("u3-P-10: only the paid VAT goes to the offset — 1 619,97 of the 1 635,98 charged", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    await bought(of, "2026-04-02", "9088.80", [["2026-04-06", "10619.82"]])
    expect(five(await fill(entity, "2026-04-30"))).toEqual([["9088.80", "1635.98", "8999.85", "1619.97", "1619.97"]])
  })

  it("u3-P-11: the lines are suppliers' invoices; an advance is never one of them", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier"), other = await deal(entity, "supplier")
    const ahead = await paid("bank_out", of, "2026-04-01", lineOf(of, "5900"))
    const paper = await bought(other, "2026-04-02", "1000", [["2026-04-06", "1180"]])
    const list = await fill(entity, "2026-04-30")
    expect(list.map((one) => [one.document.kind, one.document.id])).toEqual([["receipt", paper.id]])
    const byHand = await send(entity, "2026-04", [{ ...list[0], settlementDocumentId: ahead.id }])
    expect([byHand.status, byHand.body.code]).toEqual([404, "SETTLEMENT_DOCUMENT_NOT_FOUND"])
  })

  it("u3-P-12: an advance has no VAT of its own; the invoice that takes it is paid by it, and is taken", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    const ahead = await paid("bank_out", of, "2026-04-01", lineOf(of, "1180"))
    expect(await entries(ahead.id)).toEqual([["243.01", "223.01", "1180.00"]])
    expect(await fill(entity, "2026-04-30")).toEqual([])
    const paper = await bought(of, "2026-04-10", "1000")
    expect((await entries(paper.id)).sort()).toEqual([["205.01", "531.01", "1000.00"], ["241.03", "531.01", "180.00"], ["531.01", "243.01", "1180.00"]])
    expect(five(await fill(entity, "2026-04-30"))).toEqual([["1000.00", "180.00", "1000.00", "180.00", "180.00"]])
    // Money «Без НДС» that went ahead brings no VAT, a part of an invoice brings its part, and a correction of debts closes one as the invoice does.
    const bare = await deal(entity, "supplier"), half = await deal(entity, "supplier"), later = await deal(entity, "supplier")
    await paid("bank_out", bare, "2026-04-01", lineOf(bare, "1180", { vatRate: "none" }))
    await bought(bare, "2026-04-11", "1000")
    await paid("bank_out", half, "2026-04-01", lineOf(half, "590"))
    await bought(half, "2026-04-12", "1000")
    const open = await bought(later, "2026-04-13", "1000", [], { advanceMode: "none" })
    const money = await paid("bank_out", later, "2026-04-14", lineOf(later, "590"))
    good<{ adjustment: AdjustmentCard }>(await call(adjust.POST(req(`${ACCOUNTING}/adjustments`, "POST", { legalEntityId: entity, date: "2026-04-15T12:00:00", operation: "supplier_advances", counterpartyId: later.party, post: true, lines: [["taken", money.id], ["closed", open.id]].map(([part, id]) => ({ part, contractId: later.contract, settlementDocumentId: id, amount: "590.00" })) }))))
    expect(five(await fill(entity, "2026-04-30")).slice(1)).toEqual([["1000.00", "180.00", "500.00", "90.00", "90.00"], ["1000.00", "180.00", "500.00", "90.00", "90.00"]])
    // An invoice posted before this card did not say it was paid: «Пересчитать» of the debts says it for it.
    sql(scratch!.adminDb, `SET session_replication_role = replica; DELETE FROM erp_vat_events WHERE "documentId" = '${paper.id}' AND event = 'paid';`)
    expect(sums(await fill(entity, "2026-04-30"))).toEqual(["90.00", "90.00"])
    expect(good<{ done: number; left: number }>(await call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST"))))).toEqual({ done: 1, left: 0 })
    expect(sums(await fill(entity, "2026-04-30"))).toEqual(["180.00", "90.00", "90.00"])
  })

  it("u3-I-01: what a month owes is read off the accounts — charged, given back, taken off, paid, to pay, and what waits", async () => {
    as("accountant")
    const entity = await firm(), supplier = await deal(entity, "supplier"), buyer = await deal(entity, "customer")
    await bought(supplier, "2026-02-01", "1", [], { lines: [{ itemId: "goods", quantity: "100", price: "1", vatRate: "none" }] })
    // March: 1 800,00 are charged and nobody pays them; they stand over into April.
    await invoice("sale", buyer, "2026-03-05", "10000").then((sold) => paid("bank_in", buyer, "2026-03-10", lineOf(buyer, "11800", { invoice: sold.id }), { vatDue: true }))
    const sold = await invoice("sale", buyer, "2026-04-05", "20000")
    await paid("bank_in", buyer, "2026-04-10", lineOf(buyer, "11800", { invoice: sold.id }), { vatDue: true })
    const ahead = await paid("bank_in", buyer, "2026-04-11", lineOf(buyer, "1180"), { vatDue: true })
    await paid("bank_out", buyer, "2026-04-12", lineOf(buyer, "1180", { invoice: ahead.id }), { operation: "customer_refund" })
    await bought(supplier, "2026-04-02", "5000", [["2026-04-06", "5900"]])
    await bought(supplier, "2026-04-03", "1000")
    await paid("bank_out", supplier, "2026-04-20", {}, { operation: "tax", counterpartyId: null, lines: [], amount: "1000", costAccount: "521.02" })
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const told = await month(entity, "2026-04")
    expect(told.figures).toEqual({ opening: "1800.00", charged: "1980.00", returned: "180.00", taken: "900.00", paid: "1000.00", closing: "1700.00" })
    // 10 000,00 of the sale are not paid yet, and 1 000,00 of a purchase.
    expect([told.buyers, told.waits.total, told.waits.invoices.map((one) => [one.vat, one.debt])]).toEqual(["1800.00", "180.00", [["180.00", "1180.00"]]])
    // The accountant's reports have the same: the balance of 521.02 and its turnovers by the other account.
    const report = async (kind: string, account: string) => good<{ report: LedgerReportData }>(await call(reports.GET(req(`${ACCOUNTING}/reports/${kind}?${new URLSearchParams({ from: "2026-04-01", to: "2026-04-30", organization: entity, settings: JSON.stringify({ account }) })}`), ctx({ report: kind })))).report
    expect((await report("card", "521.02")).card!.money).toEqual({ opening: "-1800.00", debit: "2080.00", credit: "1980.00", closing: "-1700.00" })
    expect((await report("card", "241.03")).card!.money).toMatchObject({ debit: "1080.00", credit: "900.00", closing: "180.00" })
    // Not split off, the VAT is charged the day of the sale: Дт 211.01 Кт 521.02.
    const plain = await firm(false), theirs = await deal(plain, "customer"), from = await deal(plain, "supplier")
    await bought(from, "2026-02-01", "1", [], { lines: [{ itemId: "goods", quantity: "100", price: "1", vatRate: "none" }] })
    await invoice("sale", theirs, "2026-04-05", "1000")
    const other = await month(plain, "2026-04")
    expect([other.figures.charged, other.figures.closing, other.buyers]).toEqual(["180.00", "180.00", null])
    // How the months stand: posted, waiting for its offset, nothing to take.
    good(await act(card.id, "unpost"))
    expect([(await month(entity, "2026-04")).state, (await month(entity, "2026-01")).state, told.state]).toEqual(["waits", "empty", "posted"])
  })

  it("u3-I-06: a payment entered after the offset of its month was posted passes in silence, and the next month takes it — once", async () => {
    as("accountant")
    const { entity, of } = await april()
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const late = await bought(of, "2026-04-20", "10000", [["2026-04-27", "11800"]])
    expect([(await read(card.id)).amount, (await entries(card.id)).length]).toEqual(["3831.87", 4])
    const told = await month(entity, "2026-04")
    expect(told.fill.map((one) => [one.settlementDocumentId, one.late])).toEqual([[late.id, true]])
    // Its own month takes it when the document is taken back, filled and posted anew.
    good(await act(card.id, "unpost"))
    const whole = await fill(entity, "2026-04-30")
    expect(sums(whole)).toEqual(["1800.00", "720.00", "1037.29", "274.58", "1800.00"])
    const draft = await read(card.id)
    good(await change(draft, draft.lines, { post: true }))
    // Left as it was, May has it: 10 000,00 / 1 800,00.
    const may = await fill(entity, "2026-05-31")
    expect(five(may)).toEqual([["10000.00", "1800.00", "10000.00", "1800.00", "1800.00"]])
    await offset(entity, "2026-05", may)
    // April taken back once more is not offered what May has taken: the VAT is not taken twice.
    good(await act(card.id, "unpost"))
    expect(sums(await fill(entity, "2026-04-30"))).toEqual(["1800.00", "720.00", "1037.29", "274.58"])
  })

  it("u3-I-07: a payment that is in a posted offset is taken back and changed without a question; the offset stays", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    const paper = await bought(of, "2026-04-02", "1000")
    const money = await paid("bank_out", of, "2026-04-06", lineOf(of, "1180", { invoice: paper.id }))
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const id = money.id, kind = "bank_out"
    const back = good<{ payment: PaymentCard }>(await call(pressMoney.POST(req(`${ACCOUNTING}/payments/${kind}/${id}/state`, "POST", { action: "unpost" }), ctx({ kind, id })))).payment
    expect(await entries(card.id)).toEqual([["521.02", "241.03", "180.00"]])
    good(await call(payment.PATCH(req(`${ACCOUNTING}/payments/${kind}/${id}`, "PATCH", { ...moneyBody(kind, of, "2026-04-06", lineOf(of, "590", { invoice: paper.id })), updatedAt: back.updatedAt }), ctx({ kind, id }))))
    expect(await entries(id)).toEqual([["531.01", "223.01", "590.00"]])
    good(await act(card.id, "post"))
    const stands = await read(card.id)
    expect([stands.state, stands.amount, await entries(card.id)]).toEqual(["posted", "180.00", [["521.02", "241.03", "180.00"]]])
  })

  it("u3-I-07a: when more was taken than is paid now, the next month has no line of it and no minus", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    const paper = await bought(of, "2026-04-02", "1000")
    const money = await paid("bank_out", of, "2026-04-06", lineOf(of, "590", { invoice: paper.id }))
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    expect(card.amount).toBe("90.00")
    good(await call(payment.PATCH(req(`${ACCOUNTING}/payments/bank_out/${money.id}`, "PATCH", { ...moneyBody("bank_out", of, "2026-04-06", lineOf(of, "295", { invoice: paper.id })), updatedAt: money.updatedAt }), ctx({ kind: "bank_out", id: money.id }))))
    expect(await fill(entity, "2026-05-31")).toEqual([])
    // The rest of the invoice paid in June is first the 45,00 that were taken too early.
    await paid("bank_out", of, "2026-06-06", lineOf(of, "885", { invoice: paper.id }))
    expect(five(await fill(entity, "2026-06-30"))).toEqual([["500.00", "90.00", "500.00", "90.00", "90.00"]])
  })

  it("u4-D-1.10#039: an invoice that stands in a posted offset is changed and taken back without a question; the offset does not change", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "supplier")
    const paper = await bought(of, "2026-04-02", "10000", [["2026-04-06", "11800"]])
    const card = await offset(entity, "2026-04", await fill(entity, "2026-04-30"))
    const dearer = good<{ document: DocumentCard }>(await call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${paper.id}`, "PATCH", { ...invoiceBody(of, "2026-04-02", "11000"), updatedAt: paper.updatedAt }), ctx({ kind: "receipt", id: paper.id })))).document
    expect((await entries(paper.id)).sort()).toEqual([["205.01", "531.01", "11000.00"], ["241.03", "531.01", "1980.00"]])
    expect([dearer.state, await entries(card.id), await fill(entity, "2026-05-31")]).toEqual(["posted", [["521.02", "241.03", "1800.00"]], []])
    // The 180,00 more are taken when they are paid.
    await paid("bank_out", of, "2026-05-10", lineOf(of, "1180", { invoice: paper.id }))
    expect(five(await fill(entity, "2026-05-31"))).toEqual([["1000.00", "180.00", "1000.00", "180.00", "180.00"]])
    // An invoice changed while the offset is being posted: both are written, and the books agree.
    const both = await Promise.all([act(card.id, "post"), call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${paper.id}`, "PATCH", { ...invoiceBody(of, "2026-04-02", "10000"), updatedAt: dearer.updatedAt }), ctx({ kind: "receipt", id: paper.id })))])
    expect([both.map((one) => one.status), await entries(card.id)]).toEqual([[200, 200], [["521.02", "241.03", "1800.00"]]])
    // Taken back: the offset stands as it stood, and only its own posting anew asks for the invoice.
    good(await call(unpostDocument.POST(req(`${WAREHOUSE}/documents/receipt/${paper.id}/unpost`, "POST", {}), ctx({ kind: "receipt", id: paper.id }))))
    expect(await entries(card.id)).toEqual([["521.02", "241.03", "1800.00"]])
    const again = await act(card.id, "post")
    expect([again.status, again.body.code, again.body.line, (await read(card.id)).state]).toEqual([409, "VAT_OFFSET_NO_VAT", 1, "posted"])
  })

  it("the month is of its organization and of who keeps the books", async () => {
    as("accountant")
    const { entity } = await april()
    const list = await fill(entity, "2026-04-30")
    const card = await offset(entity, "2026-04", list)
    // «Смотрит» reads and writes nothing; the storekeeper has no part in it.
    as("viewer")
    expect(good<{ month: VatMonth; mayWrite: boolean }>(await call(vat.GET(req(`${ACCOUNTING}/vat?organization=${entity}&month=2026-04`))))).toMatchObject({ mayWrite: false, month: { state: "posted" } })
    expect([(await send(entity, "2026-05", [])).status, (await act(card.id, "unpost")).status]).toEqual([403, 403])
    as("storekeeper")
    expect([(await call(vat.GET(req(`${ACCOUNTING}/vat`)))).status, (await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=2026-04-30`)))).status]).toEqual([403, 403])
    // Another tenant finds neither the document nor the invoices.
    as("admin", OTHER)
    expect([(await call(one.GET(req(`${ACCOUNTING}/vat/${card.id}`), ctx({ id: card.id })))).status, (await send(entity, "2026-05", [])).status, (await send("other-ld", "2026-04", list)).body.code]).toEqual([404, 404, "SETTLEMENT_DOCUMENT_NOT_FOUND"])
    expect(await fill(entity, "2026-04-30")).toEqual([])
    // A document opened by its address brings its own month.
    as("accountant")
    expect(good<{ month: VatMonth }>(await call(vat.GET(req(`${ACCOUNTING}/vat?document=${card.id}`)))).month).toMatchObject({ month: "2026-04", legalEntityId: entity, document: { id: card.id } })
  })
})

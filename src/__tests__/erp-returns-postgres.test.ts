/**
 * What follows an invoice, on a real Postgres (ERP card 040; rules V-01–V-01b, V-04, V-04a, B-474, B-475, E-09, and the parts of D-19, D-19a, E-04): goods a
 * buyer brings back, goods that go back to a supplier, another price — written, posted and taken back by the real routes, on the
 * program's own examples. Every case has an organization of its own. The application connects as a role without SUPERUSER and BYPASSRLS.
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
import type { ReturnKind } from "@/lib/erp/documents"
import type { MissingEqaimeList } from "@/lib/erp/eqaime-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { PaymentBasis, PaymentCard } from "@/lib/erp/payments-store"
import type { ReturnCard, ReturnGlance, ReturnSource, ReturnSourceRow } from "@/lib/erp/returns-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_back_${process.pid}_${Date.now()}`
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
const RETURNS = `${WAREHOUSE}/returns`
const ORG = "erp-back-tenant"
const OTHER = "erp-back-other"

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

describe.skipIf(!databaseUrl)("returns and corrections, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/accounting/payments/new/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let advances!: typeof import("@/app/api/v1/accounting/advance-invoices/route")
  let missing!: typeof import("@/app/api/v1/accounting/eqaime/route")
  let vat!: typeof import("@/app/api/v1/accounting/vat/route")
  let fill!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let all!: typeof import("@/app/api/v1/warehouse/returns/route")
  let make!: typeof import("@/app/api/v1/warehouse/returns/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/returns/[kind]/[id]/route")
  let state!: typeof import("@/app/api/v1/warehouse/returns/[kind]/[id]/state/route")
  let print!: typeof import("@/app/api/v1/warehouse/returns/[kind]/[id]/print/export/route")
  let sources!: typeof import("@/app/api/v1/warehouse/returns/[kind]/sources/route")
  let readSource!: typeof import("@/app/api/v1/warehouse/returns/[kind]/source/route")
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
  const deal = async (entity: string, kind: "supplier" | "customer") => {
    const party = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: party, name: kind === "supplier" ? "LD Təchizatçı MMC" : "LD Alıcı MMC" } }))
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId: party, number: `${++count}` })))).contract
    return { entity, party, contract: contract.id }
  }
  type Deal = Awaited<ReturnType<typeof deal>>
  /** Lines of [quantity, price], at 18 % over the price. */
  const invoice = async (kind: "receipt" | "sale", of: Deal, date: string, lines: [string, string][], more: object = {}) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: of.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: of.party, contractId: of.contract, date: `${date}T12:00:00`, post: true, lines: lines.map(([quantity, price]) => ({ itemId: "goods", quantity, price, vatRate: "18" })), ...more,
  }), ctx({ kind })))).document
  /** The program's own example: 80 pieces of January and 500 of April at 100,00, nobody paid them. */
  const place = async (split = true) => {
    const entity = await firm(split), supplier = await deal(entity, "supplier"), buyer = await deal(entity, "customer")
    return { entity, supplier, buyer, january: await invoice("receipt", supplier, "2026-01-05", [["80", "100"]]), april: await invoice("receipt", supplier, "2026-04-02", [["500", "100"]]) }
  }
  type Place = Awaited<ReturnType<typeof place>>
  /** 100 pieces at 200,00: 23 600,00 with the VAT. */
  const sold = (x: Place, date: string, more: object = {}) => invoice("sale", x.buyer, date, [["100", "200"]], more)
  const paid = async (kind: MoneyKind, of: Deal, date: string, amount: string, document: string | null, more: { operation?: string; vatDue?: boolean; advanceAccount?: string } = {}) => {
    const { advanceAccount, ...rest } = more
    const line = { amount, contractId: of.contract, vatRate: "18", vatKind: "vat18", ...(advanceAccount ? { advanceAccount } : {}), ...(document ? { repay: "document", settlementDocumentId: document } : { repay: "auto" }) }
    return good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: of.entity, bankAccountId: `kb-${of.entity}`, operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date: `${date}T12:00:00`, counterpartyId: of.party, lines: [line], post: true, ...rest }), ctx({ kind })))).payment
  }

  const quantities = (lines: readonly [string, string][]) => lines.map(([no, quantity]) => ({ lineNo: Number(no), quantity }))
  const post = (kind: ReturnKind, sourceId: string, date: string, body: object) => call(make.POST(req(`${RETURNS}/${kind}`, "POST", { sourceId, date: `${date}T12:00:00`, post: true, ...body }), ctx({ kind })))
  /** [the line of the invoice, how much of it]. */
  const send = (kind: ReturnKind, sourceId: string, date: string, lines: [string, string][], more: object = {}) => post(kind, sourceId, date, { lines: quantities(lines), ...more })
  const returned = async (...asked: Parameters<typeof send>) => good<{ document: ReturnCard }>(await send(...asked)).document
  /** [the line of the invoice, its new price]. */
  const sendPrice = (sourceId: string, date: string, lines: [string, string][], more: object = {}) => post("receipt_correction", sourceId, date, { lines: lines.map(([no, price]) => ({ lineNo: Number(no), price })), ...more })
  const corrected = async (...asked: Parameters<typeof sendPrice>) => good<{ document: ReturnCard }>(await sendPrice(...asked)).document
  const read = async (kind: ReturnKind, id: string) => good<{ document: ReturnCard }>(await call(document.GET(req(`${RETURNS}/${kind}/${id}`), ctx({ kind, id })))).document
  const sourceOf = async (kind: ReturnKind, id: string) => good<{ source: ReturnSource }>(await call(readSource.GET(req(`${RETURNS}/${kind}/source?id=${id}`), ctx({ kind })))).source
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string) => (await moves(id)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  const filled = async (entity: string, on: string) => good<{ rows: OffsetRow[] }>(await call(fill.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=${on}`)))).rows
  const offset = (entity: string, month: string, lines: readonly OffsetRow[]) => call(vat.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: entity, month, post: true, lines: lines.map(({ settlementDocumentId, charged, chargedVat, paid: settled, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid: settled, paidVat, amount })) })))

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
    movements = await import("@/app/api/v1/accounting/movements/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    advances = await import("@/app/api/v1/accounting/advance-invoices/route")
    missing = await import("@/app/api/v1/accounting/eqaime/route")
    vat = await import("@/app/api/v1/accounting/vat/route")
    fill = await import("@/app/api/v1/accounting/vat/fill/route")
    all = await import("@/app/api/v1/warehouse/returns/route")
    make = await import("@/app/api/v1/warehouse/returns/[kind]/route")
    document = await import("@/app/api/v1/warehouse/returns/[kind]/[id]/route")
    state = await import("@/app/api/v1/warehouse/returns/[kind]/[id]/state/route")
    print = await import("@/app/api/v1/warehouse/returns/[kind]/[id]/print/export/route")
    sources = await import("@/app/api/v1/warehouse/returns/[kind]/sources/route")
    readSource = await import("@/app/api/v1/warehouse/returns/[kind]/source/route")
    numbers = await import("@/app/api/v1/warehouse/eqaime/numbers/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date("2026-01-01T00:00:00Z"), updatedById: `admin-${ORG}` } })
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

  it("u3-V-01: «Возврат товаров от покупателя», «Возврат товаров поставщику» and «Корректировка поступления» are made from an invoice", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const [found] = good<{ invoices: ReturnSourceRow[] }>(await call(sources.GET(req(`${RETURNS}/customer_return/sources?organization=${x.entity}`), ctx({ kind: "customer_return" })))).invoices
    expect(found).toMatchObject({ id: sale.id, counterpartyName: "LD Alıcı MMC", total: "23600.00", left: "23600.00", goods: 1, returned: false })
    // The invoice says whose it is, by which contract, at what price and rate.
    const { source } = good<{ source: ReturnSource }>(await call(readSource.GET(req(`${RETURNS}/customer_return/source?id=${sale.id}`), ctx({ kind: "customer_return" }))))
    expect([source.counterpartyId, source.contractId, source.legalEntityId, source.warehouseId, source.debt, source.split]).toEqual([x.buyer.party, x.buyer.contract, x.entity, "main", "23600.00", true])
    expect(source.lines.map((one) => [one.itemName, one.quantity, one.price, one.vatRate, one.total])).toEqual([["Qəhvə", "100.000", "200.000000", "18", "23600.00"]])
    const back = await returned("customer_return", sale.id, "2026-06-08", [["1", "50"]])
    const out = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "10"]], { vatAccount: "241.03" })
    const price = await corrected(x.april.id, "2026-06-19", [["1", "90"]])
    // Each of the three counts its own numbers from one, and all of them stand in one list.
    expect([back, out, price].map((one) => [one.number.slice(-6), one.state, one.counterpartyName, one.total])).toEqual([["000001", "posted", "LD Alıcı MMC", "11800.00"], ["000001", "posted", "LD Təchizatçı MMC", "1180.00"], ["000001", "posted", "LD Təchizatçı MMC", "-5900.00"]])
    const list = good<{ documents: ReturnGlance[]; mayWrite: Record<string, boolean> }>(await call(all.GET(req(`${RETURNS}?organization=${x.entity}`))))
    expect([list.documents.map((one) => [one.kind, one.sourceNumber]), list.mayWrite]).toEqual([[["receipt_correction", x.april.number], ["supplier_return", x.january.number], ["customer_return", sale.number]], { customer_return: true, supplier_return: true, receipt_correction: true }])
    expect(good<{ documents: ReturnGlance[] }>(await call(all.GET(req(`${RETURNS}?organization=${x.entity}&kind=supplier_return`)))).documents.map((one) => one.id)).toEqual([out.id])
    // Of what is not an invoice of goods, or is not posted, nothing goes back; nor before its day.
    const refused = async (kind: ReturnKind, id: string, date: string, more: object = {}) => { const { status, body } = await send(kind, id, date, [["1", "1"]], more); return [status, body.code] }
    const draft = await invoice("sale", x.buyer, "2026-06-02", [["1", "200"]], { post: false })
    expect(await refused("customer_return", draft.id, "2026-06-08")).toEqual([409, "RETURN_SOURCE_NOT_POSTED"])
    expect(await refused("customer_return", x.january.id, "2026-06-08")).toEqual([404, "RETURN_SOURCE_NOT_FOUND"])
    expect(await refused("customer_return", sale.id, "2026-05-31")).toEqual([409, "RETURN_BEFORE_SOURCE"])
    expect(await refused("customer_return", sale.id, "2026-06-09", { lines: [] })).toEqual([400, "REQUIRED"])
  })

  it("u3-V-01a: the return of a sale nobody paid is its storno on the day of the return, batch by batch, and the debt falls", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const back = await returned("customer_return", sale.id, "2026-06-08", [["1", "50"]])
    expect(await entries(back.id)).toEqual([["701.01", "205.01", "-2000.00"], ["701.01", "205.01", "-3000.00"], ["211.01", "601.01.1", "-10000.00"], ["211.01", "241.03", "-1800.00"]])
    expect([back.paid, back.left, back.totals]).toEqual(["0.00", "0.00", { net: "10000.00", vat: "1800.00", total: "11800.00" }])
    const now = await sourceOf("customer_return", sale.id)
    expect([now.debt, now.lines[0].quantity, now.lines[0].sold, now.lines[0].total]).toEqual(["11800.00", "50.000", "100.000", "11800.00"])
    // More than is left does not go back; the rest of it — to the last kopeck.
    const more = await send("customer_return", sale.id, "2026-06-09", [["1", "51"]])
    expect([more.status, more.body.code, more.body.line, more.body.left]).toEqual([409, "RETURN_TOO_MUCH", 1, "50.000"])
    await returned("customer_return", sale.id, "2026-06-10", [["1", "50"]])
    const [none] = await rows<{ left: string; stock: string; cost: string }>(`SELECT (SELECT SUM(amount)::text FROM erp_settlements WHERE "settlementDocumentId" = $1) AS "left", (SELECT SUM(quantity)::text FROM wh_balances WHERE "legalEntityId" = $2) AS "stock", (SELECT SUM(amount)::text FROM wh_value_balances WHERE "legalEntityId" = $2) AS "cost"`, sale.id, x.entity)
    expect([Number(none.left), Number(none.stock), Number(none.cost)]).toEqual([0, 580, 58000])
  })

  it("u3-V-01a: what was paid of the sale becomes our debt to the buyer, on the return itself", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-02")
    await paid("bank_in", x.buyer, "2026-06-03", "23600", sale.id, { vatDue: true })
    const back = await returned("customer_return", sale.id, "2026-06-10", [["1", "50"]])
    expect((await entries(back.id)).sort()).toEqual([["211.01", "241.03", "-1800.00"], ["211.01", "601.01.1", "-10000.00"], ["543.01", "211.01", "-11800.00"], ["701.01", "205.01", "-2000.00"], ["701.01", "205.01", "-3000.00"]])
    expect([back.paid, back.left]).toEqual(["11800.00", "11800.00"])
    // Of a sale paid in part — only what is over the debt.
    const y = await place(), half = await sold(y, "2026-06-12")
    await paid("bank_in", y.buyer, "2026-06-13", "15000", half.id, { vatDue: true })
    const part = await returned("customer_return", half.id, "2026-06-14", [["1", "50"]])
    expect([part.paid, part.source.debt, (await entries(part.id)).find((one) => one[0] === "543.01")]).toEqual(["3200.00", "8600.00", ["543.01", "211.01", "-3200.00"]])
    // Money nobody gave back yet pays for the buyer's next goods, as any advance does.
    const next = await sold(x, "2026-06-20")
    expect([(await sourceOf("customer_return", next.id)).debt, (await read("customer_return", back.id)).left]).toEqual(["11800.00", "0.00"])
  })

  it("u3-V-01b: its VAT is taken in as a supplier's: 241.03 below zero, 217.АВ and 521.02 stand, and the offset of the month does not take it", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const back = await returned("customer_return", sale.id, "2026-06-08", [["1", "50"]])
    const moved = await moves(back.id)
    expect(moved.entries.filter((one) => one.credit.code === "241.03").map((one) => [one.amount, one.credit.about.map((about) => about.document?.number ?? about.text)])).toEqual([["-1800.00", ["LD Alıcı MMC", sale.number]]])
    expect(moved.entries.some((one) => [one.debit.code, one.credit.code].some((code) => code === "217.АВ" || code === "521.02"))).toBe(false)
    expect(moved.vatPresented.map((one) => [one.party, one.document.number, one.account, one.net, one.vat])).toEqual([["LD Alıcı MMC", sale.number, "241.03", "10000.00", "1800.00"]])
    expect([moved.vatOffsets, await filled(x.entity, "2026-06-30")]).toEqual([[], []])
    // Paid, the third analytic is the return.
    const other = await sold(x, "2026-06-11")
    await paid("bank_in", x.buyer, "2026-06-12", "23600", other.id, { vatDue: true })
    const after = await returned("customer_return", other.id, "2026-06-13", [["1", "50"]])
    const about = (await moves(after.id)).entries.find((one) => one.debit.code === "543.01")!
    expect(about.debit.about.at(-1)!.document!.id).toBe(after.id)
    // With no VAT split off the revenue goes back with it, and the VAT is taken off the cost.
    const plain = await place(false), whole = await sold(plain, "2026-06-01")
    const both = await returned("customer_return", whole.id, "2026-06-08", [["1", "50"]])
    expect((await entries(both.id)).slice(2)).toEqual([["211.01", "601.01.1", "-11800.00"], ["701.05.1", "241.03", "-1800.00"]])
  })

  it("u3-V-04: goods go back to a supplier through 177.02.1; of an invoice nobody paid the debt closes at once", async () => {
    as("chief")
    const x = await place()
    await invoice("sale", x.buyer, "2026-06-01", [["50", "200"]])
    const back = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    expect(await entries(back.id)).toEqual([["177.02.1", "205.01", "3000.00"], ["177.02.1", "205.01", "2000.00"], ["531.01", "177.02.1", "5900.00"], ["177.02.1", "241.03", "900.00"]])
    expect([back.paid, (await sourceOf("supplier_return", x.january.id)).debt]).toEqual(["0.00", "3540.00"])
    // Paid, the supplier owes us the money.
    const y = await place()
    await paid("bank_out", y.supplier, "2026-01-15", "9440", y.january.id)
    const claim = await returned("supplier_return", y.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    expect([await entries(claim.id), claim.paid, claim.left]).toEqual([[["177.02.1", "205.01", "5000.00"], ["177.02.1", "241.03", "900.00"]], "5900.00", "5900.00"])
    // The price of the return and the cost of the goods are not one sum: the difference is another income.
    const dear = await invoice("receipt", x.supplier, "2026-05-02", [["10", "130"]])
    const other = await returned("supplier_return", dear.id, "2026-06-19", [["1", "10"]], { vatAccount: "241.03" })
    expect(await entries(other.id)).toEqual([["177.02.1", "205.01", "1000.00"], ["531.01", "177.02.1", "1534.00"], ["177.02.1", "611.10", "300.00"], ["177.02.1", "241.03", "234.00"]])
  })

  it("u3-V-04: the VAT not taken yet is taken without what went back; taken before, it returns to the budget with the next offset", async () => {
    as("chief")
    const x = await place()
    await paid("bank_out", x.supplier, "2026-01-15", "9440", x.january.id)
    const before = await filled(x.entity, "2026-01-31")
    good(await offset(x.entity, "2026-01", before))
    await returned("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    const june = await filled(x.entity, "2026-06-30")
    expect(june.map((one) => [one.charged, one.chargedVat, one.amount, one.returned])).toEqual([["-5000.00", "-900.00", "-900.00", true]])
    const card = good<{ document: { id: string } }>(await offset(x.entity, "2026-06", june)).document
    expect([await entries(card.id), await filled(x.entity, "2026-06-30")]).toEqual([[["241.03", "521.02", "900.00"]], []])
    // Of an invoice whose VAT nobody took, a line below zero is refused.
    const y = await place()
    await paid("bank_out", y.supplier, "2026-01-15", "9440", y.january.id)
    await returned("supplier_return", y.january.id, "2026-01-18", [["1", "50"]], { vatAccount: "241.03" })
    expect((await filled(y.entity, "2026-01-31")).map((one) => [one.charged, one.chargedVat, one.amount])).toEqual([["3000.00", "540.00", "540.00"]])
  })

  it("u3-V-04a: «Счёт НДС» of a return to a supplier is empty and has to be filled; the sales book has the return as a sale to him", async () => {
    as("chief")
    const x = await place()
    const empty = await send("supplier_return", x.january.id, "2026-06-18", [["1", "50"]])
    expect([empty.status, empty.body.code, empty.body.field]).toEqual([400, "REQUIRED", "vatAccount"])
    // A draft is kept without it, and an account that is not in the chart is not taken.
    const draft = good<{ document: ReturnCard }>(await send("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { post: false })).document
    expect([draft.state, draft.vatAccount]).toEqual(["draft", null])
    expect((await send("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "999.99" })).body.code).toBe("ACCOUNT_NOT_IN_LIST")
    // Of a buyer's return it stands by itself.
    const sale = await sold(x, "2026-06-01")
    expect((await returned("customer_return", sale.id, "2026-06-08", [["1", "1"]])).vatAccount).toBe("241.03")
    const back = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    const { saleVat, vatOffsets } = await moves(back.id)
    expect(saleVat.map((one) => [one.party, one.itemKind, one.net, one.vat])).toEqual([["LD Təchizatçı MMC", "goods", "5000.00", "900.00"]])
    expect(vatOffsets.map((one) => [one.document.number, one.charged, one.chargedVat, one.paid])).toEqual([[x.january.number, "-5000.00", "-900.00", "0.00"]])
    // The base holds it by itself.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET "vatAccount" = NULL WHERE id = '${back.id}'`))).rejects.toThrow()
  })

  it("u2-B-474: the invoice says the settlements alone; the goods leave as every goods do — from the earliest batch", async () => {
    as("chief")
    const x = await place()
    await invoice("sale", x.buyer, "2026-06-01", [["50", "200"]])
    // Before anything is written the screen names the batches that will leave.
    const source = await sourceOf("supplier_return", x.april.id)
    expect([source.lines[0].stock, source.lines[0].batches.map((one) => [one.number, one.quantity])]).toEqual(["530.000", [[x.january.number, "30.000"], [x.april.number, "500.000"]]])
    // Of the invoice of April — and yet from the batch of January.
    const back = await returned("supplier_return", x.april.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    const lines = (await moves(back.id)).entries.filter((one) => one.credit.code === "205.01")
    expect(lines.map((one) => [one.credit.about.find((about) => about.kind === "batches")!.document!.number, one.credit.quantity, one.amount])).toEqual([[x.january.number, "30.000", "3000.00"], [x.april.number, "20.000", "2000.00"]])
    expect(back.lines.map((one) => [one.quantity, one.cost])).toEqual([["50.000", "5000.00"]])
    // Sold already, the goods are not there to go back.
    await invoice("sale", x.buyer, "2026-06-20", [["470", "200"]])
    const gone = await send("supplier_return", x.april.id, "2026-06-21", [["1", "20"]], { vatAccount: "241.03" })
    expect([gone.status, gone.body.code, gone.body.stock]).toEqual([409, "NEGATIVE_STOCK", "10.000"])
  })

  it("u2-B-475: another price goes onto the same batch without a quantity, the VAT returns to the budget and what was paid over is an advance", async () => {
    as("chief")
    const entity = await firm(), supplier = await deal(entity, "supplier")
    const paper = await invoice("receipt", supplier, "2026-01-23", [["5", "100"]])
    await paid("bank_out", supplier, "2026-01-24", "590", paper.id)
    good(await offset(entity, "2026-02", await filled(entity, "2026-02-28")))
    // Nothing changed: it is posted and writes nothing.
    const none = await corrected(paper.id, "2026-02-10", [["1", "100"]])
    expect([none.state, await entries(none.id)]).toEqual(["posted", []])
    const card = await corrected(paper.id, "2026-02-16", [["1", "80"]])
    expect(await entries(card.id)).toEqual([["243.01", "531.01", "118.00"], ["241.03", "521.02", "18.00"], ["205.01", "531.01", "-100.00"], ["241.03", "531.01", "-18.00"]])
    expect([card.total, card.paid, card.left, card.lines.map((one) => [one.before!.price, one.price, one.before!.total, one.total])]).toEqual(["-118.00", "118.00", "118.00", [["100.000000", "80.000000", "590.00", "472.00"]]])
    const goods = (await moves(card.id)).entries.find((one) => one.debit.code === "205.01")!
    expect([goods.debit.about.find((about) => about.kind === "batches")!.document!.id, goods.debit.quantity]).toEqual([paper.id, null])
    // Settlements by the correction: the next receipt takes the advance by itself.
    const next = await invoice("receipt", supplier, "2026-03-01", [["10", "100"]])
    expect((await entries(next.id))[0]).toEqual(["531.01", "243.01", "118.00"])
    // With the tick off the VAT of the budget stands; dearer goods owe the supplier more.
    const plain = await corrected(next.id, "2026-03-05", [["1", "90"]], { restoreVat: false })
    expect((await entries(plain.id)).some((one) => one[1] === "521.02")).toBe(false)
    const up = await corrected(next.id, "2026-03-06", [["1", "120"]])
    expect(await entries(up.id)).toEqual([["205.01", "531.01", "300.00"], ["241.03", "531.01", "54.00"]])
    expect((await sourceOf("receipt_correction", next.id)).lines.map((one) => [one.price, one.total])).toEqual([["120.000000", "1416.00"]])
  })

  it("u2-B-473#pre: the goods of a sale come back to the batches they left, the last of them first", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const back = await returned("customer_return", sale.id, "2026-06-08", [["1", "50"]])
    const batches = async (id: string) => (await moves(id)).entries.filter((one) => one.credit.code === "205.01").map((one) => [one.credit.about.find((about) => about.kind === "batches")!.document!.number, one.credit.quantity, one.amount])
    expect(await batches(sale.id)).toEqual([[x.january.number, "80.000", "8000.00"], [x.april.number, "20.000", "2000.00"]])
    expect(await batches(back.id)).toEqual([[x.april.number, "-20.000", "-2000.00"], [x.january.number, "-30.000", "-3000.00"]])
    expect(back.lines[0].cost).toBe("5000.00")
  })

  it("u3-E-09#040: a return keeps the day the other side confirmed its e-qaimə, and the last day it can", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const card = await returned("customer_return", sale.id, "2026-06-08", [["1", "1"]])
    expect([card.confirmedOn, card.confirmBy]).toEqual([null, "2026-06-30"])
    const number = (id: string, body: object) => call(numbers.PATCH(req(`${WAREHOUSE}/eqaime/numbers/${id}`, "PATCH", body), ctx({ id })))
    // The number and the day are written by themselves: the document stays posted, and its books do not move.
    const written = good<{ eqaime: { incomingNumber: string; confirmedOn: string } }>(await number(card.id, { incomingNumber: "MT260612345678", incomingDate: "2026-06-09", confirmedOn: "2026-06-11", updatedAt: card.updatedAt })).eqaime
    expect([written.incomingNumber, written.confirmedOn]).toEqual(["MT260612345678", "2026-06-11"])
    const now = await read("customer_return", card.id)
    expect([now.state, now.incomingNumber, now.incomingDate, now.confirmedOn, (await entries(card.id)).length]).toEqual(["posted", "MT260612345678", "2026-06-09", "2026-06-11", 3])
    expect((await number(card.id, { confirmedOn: "2026-06-12", updatedAt: card.updatedAt })).body.code).toBe("DOCUMENT_STALE")
    // A sale takes its number here too (card 047), and has no day of confirmation.
    expect(await number(sale.id, { confirmedOn: "2026-06-12" })).toMatchObject({ status: 400, body: { code: "INVALID" } })
    // A correction has the same mark.
    const price = await corrected(x.april.id, "2026-06-19", [["1", "90"]], { confirmedOn: "2026-06-20" })
    expect(price.confirmedOn).toBe("2026-06-20")
  })

  it("u3-E-04#040: a return and a correction have three days for their e-qaimə, an advance — the day the money came", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01", { incomingNumber: "MT260611111111", incomingDate: "2026-06-01" })
    const back = await returned("customer_return", sale.id, "2026-06-08", [["1", "1"]]), out = await returned("supplier_return", x.january.id, "2026-06-10", [["1", "1"]], { vatAccount: "241.03" }), price = await corrected(x.april.id, "2026-06-12", [["1", "99"]])
    const advance = await paid("bank_in", await deal(x.entity, "customer"), "2026-06-15", "1180", null)
    good(await call(advances.POST(req(`${ACCOUNTING}/advance-invoices`, "POST", { organization: x.entity, from: "2026-06-01", to: "2026-06-30" }))))
    const list = good<{ list: MissingEqaimeList }>(await call(missing.GET(req(`${ACCOUNTING}/eqaime?organization=${x.entity}`)))).list
    const due = (id: string) => list.documents.find((one) => one.id === id)?.due
    expect([due(back.id), due(out.id), due(price.id)]).toEqual(["2026-06-11", "2026-06-13", "2026-06-15"])
    expect(list.documents.filter((one) => one.kind === "advance_invoice").map((one) => [one.due, one.total])).toEqual([["2026-06-15", "1180.00"]])
    expect([list.documents.every((one) => one.late), advance.state]).toEqual([true, "posted"])
  })

  it("u3-D-19#040: money given back closes what the return opened, and the budget gets its VAT back that day", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-02")
    await paid("bank_in", x.buyer, "2026-06-03", "23600", sale.id, { vatDue: true })
    const back = await returned("customer_return", sale.id, "2026-06-10", [["1", "50"]])
    const refund = await paid("bank_out", x.buyer, "2026-06-15", "11800", back.id, { operation: "customer_refund" })
    expect(await entries(refund.id)).toEqual([["543.01", "223.01", "11800.00"], ["521.02", "217.АВ", "1800.00"]])
    expect((await moves(refund.id)).entries[0].debit.about.at(-1)!.document!.id).toBe(back.id)
    expect((await read("customer_return", back.id)).left).toBe("0.00")
    // The supplier's money closes the claim.
    await paid("bank_out", x.supplier, "2026-01-15", "9440", x.january.id)
    const claim = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    const came = await paid("bank_in", x.supplier, "2026-06-22", "5900", claim.id, { operation: "supplier_refund", advanceAccount: "177.02.1" })
    expect([await entries(came.id), (await read("supplier_return", claim.id)).left]).toEqual([[["223.01", "177.02.1", "5900.00"]], "0.00"])
  })

  it("u3-D-19a#040: made from a return the payment offers the whole of it, whatever was paid of the invoice", async () => {
    as("chief")
    const x = await place()
    await invoice("sale", x.buyer, "2026-06-01", [["50", "200"]])
    // Nobody paid the receipt: the claim is closed, and the program offers the money all the same.
    const back = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "50"]], { vatAccount: "241.03" })
    const offered = async (id: string, operation: string) => good<{ based: PaymentBasis }>(await call(fresh.GET(req(`${ACCOUNTING}/payments/new?invoice=${id}&operation=${operation}`)))).based
    const basis = await offered(back.id, "supplier_refund")
    expect([basis.kind, basis.total, basis.lines.map((one) => [one.amount, one.vatAmount, one.advanceAccount])]).toEqual(["supplier_return", "5900.00", [["5900.00", "900.00", "177.02.1"]]])
    const came = await paid("bank_in", x.supplier, "2026-06-22", "5900", back.id, { operation: "supplier_refund", advanceAccount: "177.02.1" })
    expect(await entries(came.id)).toEqual([["223.01", "531.01", "5900.00"]])
    const sale = await sold(x, "2026-06-23")
    const from = await offered((await returned("customer_return", sale.id, "2026-06-24", [["1", "50"]])).id, "customer_refund")
    expect([from.total, from.lines.map((one) => [one.amount, one.vatAmount])]).toEqual(["11800.00", [["11800.00", "1800.00"]]])
  })

  it("a return is changed, taken back, marked and reversed as every document; its sums stay the invoice's own", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const card = await returned("customer_return", sale.id, "2026-06-08", [["1", "50"]])
    const change = (lines: [string, string][], more: object = {}) => call(document.PATCH(req(`${RETURNS}/customer_return/${card.id}`, "PATCH", { sourceId: sale.id, date: "2026-06-08T12:00:00", lines: quantities(lines), post: true, updatedAt: card.updatedAt, ...more }), ctx({ kind: "customer_return", id: card.id })))
    const less = good<{ document: ReturnCard }>(await change([["1", "20"]])).document
    expect([less.number, less.total, (await entries(card.id)).map((one) => one[2])]).toEqual([card.number, "4720.00", ["-2000.00", "-4000.00", "-720.00"]])
    expect((await change([["1", "30"]])).body.code).toBe("DOCUMENT_STALE")
    const press = async (action: string) => good<{ document: ReturnCard }>(await call(state.POST(req(`${RETURNS}/customer_return/${card.id}/state`, "POST", { action }), ctx({ kind: "customer_return", id: card.id })))).document
    expect([(await press("unpost")).state, (await sourceOf("customer_return", sale.id)).debt]).toEqual(["draft", "23600.00"])
    expect([(await press("mark")).state, (await press("unmark")).state, (await press("post")).state]).toEqual(["marked", "draft", "posted"])
    // «Сторно документа» takes it back on a day of its own.
    const storno = good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: x.entity, date: "2026-06-12T12:00:00", reversedId: card.id })))).operation
    expect((await entries(storno.id)).map((one) => one[2]).sort()).toEqual(["2000.00", "4000.00", "720.00"])
    // Kopecks by parts: what is left of a line takes what is left of its sums.
    const odd = await invoice("sale", x.buyer, "2026-06-20", [["3", "33.33"]])
    for (const day of ["21", "22", "23"]) await returned("customer_return", odd.id, `2026-06-${day}`, [["1", "1"]])
    const [left] = await rows<{ left: string }>(`SELECT SUM(amount)::text AS "left" FROM erp_settlements WHERE "settlementDocumentId" = $1`, odd.id)
    expect(Number(left.left)).toBe(0)
  })

  it("two people do not return the same goods, and one press makes one document", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    const both = await Promise.all([send("customer_return", sale.id, "2026-06-08", [["1", "60"]]), send("customer_return", sale.id, "2026-06-08", [["1", "60"]])])
    expect(both.map((one) => one.status).sort()).toEqual([201, 409])
    const key = "one-press-of-a-return"
    const [first, again] = [await returned("customer_return", sale.id, "2026-06-09", [["1", "1"]], { key }), await returned("customer_return", sale.id, "2026-06-09", [["1", "1"]], { key })]
    expect(again.id).toBe(first.id)
  })

  it("who may do what: whoever sells takes goods back, a storekeeper returns them to a supplier and sees no sums, a stranger finds nothing", async () => {
    as("chief")
    const x = await place(), sale = await sold(x, "2026-06-01")
    as("storekeeper")
    const seen = await sourceOf("supplier_return", x.january.id)
    expect([seen.debt, seen.lines.map((one) => [one.quantity, one.price, one.total])]).toEqual(["0.00", [["80.000", "0", "0.00"]]])
    const back = await returned("supplier_return", x.january.id, "2026-06-18", [["1", "5"]], { vatAccount: "241.03" })
    expect([back.total, back.lines.map((one) => [one.quantity, one.total, one.cost])]).toEqual(["0.00", [["5.000", "0.00", null]]])
    expect([(await send("customer_return", sale.id, "2026-06-08", [["1", "1"]])).status, (await sendPrice(x.april.id, "2026-06-19", [["1", "1"]])).status]).toEqual([201, 403])
    as("sales")
    expect([(await send("customer_return", sale.id, "2026-06-08", [["1", "1"]])).status, (await send("supplier_return", x.january.id, "2026-06-18", [["1", "1"]], { vatAccount: "241.03" })).status]).toEqual([201, 403])
    // Written by someone who sees no sums, it has them all the same.
    as("chief")
    expect((await read("supplier_return", back.id)).total).toBe("590.00")
    as("viewer")
    expect((await send("supplier_return", x.january.id, "2026-06-18", [["1", "1"]], { vatAccount: "241.03" })).status).toBe(403)
    as("admin", OTHER)
    expect([(await call(document.GET(req(`${RETURNS}/supplier_return/${back.id}`), ctx({ kind: "supplier_return", id: back.id })))).status, (await send("customer_return", sale.id, "2026-06-08", [["1", "1"]])).status]).toEqual([404, 404])
    expect(good<{ documents: ReturnGlance[] }>(await call(all.GET(req(RETURNS)))).documents).toEqual([])
    // The paper that goes with the goods.
    as("chief")
    const paper = await print.GET(req(`${RETURNS}/supplier_return/${back.id}/print/export?lang=ru`), ctx({ kind: "supplier_return", id: back.id }))
    expect([paper.status, paper.headers.get("content-type"), Buffer.from(await paper.arrayBuffer()).subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"])
  })

  it("«Məhsul üzrə qazanc» of «Analytics»: the sale without VAT whichever way it was posted, less its batches, less what came back", async () => {
    as("admin")
    const profit = await import("@/app/api/v1/accounting/product-profit/route")
    const file = await import("@/app/api/v1/accounting/product-profit/export/route")
    const { readProductProfit } = await import("@/lib/erp/product-profit-store")
    // A year none of the cases above has: the report is the whole tenant's.
    const report = (period: "month" | "last" | "year" = "year") => rls.runWithTenant(ORG, () => readProductProfit(ORG, period, "2028-03-20"))
    for (const split of [true, false]) {
      const entity = await firm(split), supplier = await deal(entity, "supplier"), buyer = await deal(entity, "customer")
      await invoice("receipt", supplier, "2028-01-10", [["80", "100"]])
      const sale = await invoice("sale", buyer, "2028-02-10", [["10", "200"]])
      await returned("customer_return", sale.id, "2028-03-05", [["1", "4"]])
    }
    const year = await report()
    expect(year.items).toMatchObject([{ itemId: "goods", quantity: 12, revenue: 2400, cost: 1200, profit: 1200 }])
    expect([year.unknown, year.profit, year.losing]).toEqual([[], 1200, 0])
    // The sale stands in its own month, what came back — in the month it came.
    expect((await report("last")).items).toMatchObject([{ quantity: 20, revenue: 4000, cost: 2000 }])
    expect((await report("month")).items).toMatchObject([{ quantity: -8, revenue: -1600, cost: -800 }])

    const ask = (period: string) => call(profit.GET(req(`${ACCOUNTING}/product-profit?period=${period}`)))
    expect((await ask("year")).status).toBe(200)
    expect((await ask("day")).status).toBe(400)
    expect((await file.GET(req(`${ACCOUNTING}/product-profit/export?period=year&lang=az`))).headers.get("content-type")).toContain("spreadsheetml")
    for (const [who, status] of [["viewer", 200], ["sales", 403], ["storekeeper", 403]] as const) { as(who); expect([who, (await ask("year")).status]).toEqual([who, status]) }
  })
})

/**
 * «Корректировка долга», «Акт сверки расчетов» and «Выгрузка накладных» on a real Postgres (ERP card 036; rules R-05, R-06, R-06a, R-07, R-08, E-10,
 * E-11, E-11a): written, posted, printed and packed by the real routes. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { Adjustment, AdjustmentLine } from "@/lib/erp/adjustments"
import type { AdjustmentCard, AdjustmentHead, AdjustmentOpen } from "@/lib/erp/adjustments-store"
import type { PackageRow } from "@/lib/erp/eqaime-package-store"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { OpenRow, PaymentCard } from "@/lib/erp/payments-store"
import type { ActLine } from "@/lib/erp/reconciliation"
import type { ReconciliationCard, ReconciliationHead } from "@/lib/erp/reconciliation-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_adju_${process.pid}_${Date.now()}`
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
const ORG = "erp-adju-tenant"
const OTHER = "erp-adju-other"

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

describe.skipIf(!databaseUrl)("debts that close one another, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let list!: typeof import("@/app/api/v1/accounting/adjustments/route")
  let open!: typeof import("@/app/api/v1/accounting/adjustments/open/route")
  let one!: typeof import("@/app/api/v1/accounting/adjustments/[id]/route")
  let press!: typeof import("@/app/api/v1/accounting/adjustments/[id]/state/route")
  let offset!: typeof import("@/app/api/v1/accounting/adjustments/[id]/act/export/route")
  let acts!: typeof import("@/app/api/v1/accounting/reconciliations/route")
  let fill!: typeof import("@/app/api/v1/accounting/reconciliations/fill/route")
  let act!: typeof import("@/app/api/v1/accounting/reconciliations/[id]/route")
  let mark!: typeof import("@/app/api/v1/accounting/reconciliations/[id]/mark/route")
  let sheet!: typeof import("@/app/api/v1/accounting/reconciliations/[id]/sheet/export/route")
  let pack!: typeof import("@/app/api/v1/accounting/eqaime/package/route")
  let packed!: typeof import("@/app/api/v1/accounting/eqaime/package/export/route")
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
  const party = async (more: object = {}) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `Tərəfdaş ${count}`, ...more } }))
    return id
  }
  const contract = async (kind: "supplier" | "customer", counterpartyId: string) =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId, number: `${++count}` })))).contract.id
  const paid = async (kind: MoneyKind, counterpartyId: string, contractId: string, amount: string, date: string, repay = "none") => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
    legalEntityId: "ld", bankAccountId: "kb", operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date, counterpartyId, post: true, lines: [{ amount, contractId, vatRate: "18", vatKind: "vat18", repay }],
  }), ctx({ kind })))).payment
  const invoice = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, date: string, price: string, more: object = {}) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "on_top", counterpartyId, contractId, date, post: true, advanceMode: "none", lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more,
  }), ctx({ kind })))).document
  const standing = async (operation: Adjustment, counterpartyId: string, at = "2026-03-31T12:00:00") => good<AdjustmentOpen>(await call(open.GET(req(`${ACCOUNTING}/adjustments/open?operation=${operation}&organization=ld&counterparty=${counterpartyId}&at=${at}`), undefined as never)))
  const line = (part: "taken" | "closed", row: OpenRow, amount = row.left): AdjustmentLine => ({ part, contractId: row.contractId, settlementDocumentId: row.documentId, amount })
  const send = (operation: Adjustment, counterpartyId: string | null, lines: AdjustmentLine[], more: object = {}) => call(list.POST(req(`${ACCOUNTING}/adjustments`, "POST", { legalEntityId: "ld", date: "2026-03-31T12:00:00", operation, counterpartyId, lines, post: true, ...more })))
  const adjusted = async (...asked: Parameters<typeof send>) => good<{ adjustment: AdjustmentCard }>(await send(...asked)).adjustment
  const state = (id: string, action: string) => call(press.POST(req(`${ACCOUNTING}/adjustments/${id}/state`, "POST", { action }), ctx({ id })))
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string) => (await moves(id)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  const left = async (documentId: string) => Object.fromEntries((await rows<{ kind: string; sum: string }>(`SELECT "debtKind" AS kind, SUM(amount)::text AS sum FROM erp_settlements WHERE "settlementDocumentId" = $1 GROUP BY 1`, documentId)).map((row) => [row.kind, row.sum]))
  /** What a PDF says: the text of its pages, by the reader the CRM shows PDFs with. */
  const words = async (res: Promise<Response>): Promise<string> => {
    const answer = await res
    expect([answer.status, answer.headers.get("content-type")]).toEqual([200, "application/pdf"])
    const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
    const pdfjs = (await import(/* @vite-ignore */ address)) as {
      getDocument: (asked: unknown) => { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string }[] }> }> }> }
      GlobalWorkerOptions: { workerSrc: string }
    }
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("../../public/vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href
    const file = await pdfjs.getDocument({ data: new Uint8Array(await answer.arrayBuffer()) }).promise
    const pages: string[] = []
    for (let page = 1; page <= file.numPages; page++) pages.push((await (await file.getPage(page)).getTextContent()).items.map((item) => item.str ?? "").join(" "))
    return pages.join(" ").replace(/\s+/g, " ")
  }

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
    movements = await import("@/app/api/v1/accounting/movements/route")
    list = await import("@/app/api/v1/accounting/adjustments/route")
    open = await import("@/app/api/v1/accounting/adjustments/open/route")
    one = await import("@/app/api/v1/accounting/adjustments/[id]/route")
    press = await import("@/app/api/v1/accounting/adjustments/[id]/state/route")
    offset = await import("@/app/api/v1/accounting/adjustments/[id]/act/export/route")
    acts = await import("@/app/api/v1/accounting/reconciliations/route")
    fill = await import("@/app/api/v1/accounting/reconciliations/fill/route")
    act = await import("@/app/api/v1/accounting/reconciliations/[id]/route")
    mark = await import("@/app/api/v1/accounting/reconciliations/[id]/mark/route")
    sheet = await import("@/app/api/v1/accounting/reconciliations/[id]/sheet/export/route")
    pack = await import("@/app/api/v1/accounting/eqaime/package/route")
    packed = await import("@/app/api/v1/accounting/eqaime/package/export/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə & çay", unit: "ədəd", erpKind: "goods", price: 10, vatCode: "0901210000" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "uncoded", name: "Kodsuz", unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "unmeasured", name: "Vahidsiz", unit: "yeşikcik", erpKind: "goods", price: 10, vatCode: "0901210000" } })
      // The policy names accounts of the chart, which the program lays when the books are first opened.
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "ld", validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.bankAccount.create({ data: { organizationId: ORG, id: "kb", legalEntityId: "ld", accountKind: "settlement", accountName: "kb", bankName: "Kapital Bank", accountNumber: "AZ00kb", currency: "AZN" } })
    })
    // Goods to sell from.
    as("admin")
    const first = await party(), deal = await contract("supplier", first)
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: first, contractId: deal, date: "2026-01-05T10:00:00", post: true, lines: ["goods", "uncoded", "unmeasured"].map((itemId) => ({ itemId, quantity: "1000", price: "1", vatRate: "none" })) }), ctx({ kind: "receipt" }))))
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

  it("u3-R-05: «Корректировка долга» is a document of its own: listed, numbered, posted, taken back and marked, and printed as «Акт взаимозачёта»", async () => {
    as("accountant")
    const both = await party(), bought = await contract("supplier", both), sold = await contract("customer", both)
    const receipt = await invoice("receipt", both, bought, "2026-02-03T12:00:00", "1000"), sale = await invoice("sale", both, sold, "2026-02-05T12:00:00", "500")
    const found = await standing("debts", both)
    expect([found.taken.map((row) => [row.documentId, row.left]), found.closed.map((row) => [row.documentId, row.left])]).toEqual([[[receipt.id, "1180.00"]], [[sale.id, "590.00"]]])
    const draft = await adjusted("debts", both, [line("taken", found.taken[0], "590.00"), line("closed", found.closed[0])], { post: false })
    expect([draft.state, draft.number, draft.amount, await left(sale.id)]).toEqual(["draft", expect.stringMatching(/^LD/), "590.00", { debt: "590.00" }])
    expect(good<{ adjustment: AdjustmentCard }>(await state(draft.id, "post")).adjustment.state).toBe("posted")
    expect(await entries(draft.id)).toEqual([["531.01", "211.01", "590.00"]])
    expect([await left(receipt.id), await left(sale.id)]).toEqual([{ debt: "590.00" }, { debt: "0.00" }])
    const listed = good<{ documents: AdjustmentHead[]; mayWrite: boolean }>(await call(list.GET(req(`${ACCOUNTING}/adjustments`), undefined as never)))
    expect([listed.documents.find((row) => row.id === draft.id)?.operation, listed.mayWrite]).toEqual(["debts", true])
    const paper = await words(offset.GET(req(`${ACCOUNTING}/adjustments/${draft.id}/act/export`), ctx({ id: draft.id })))
    for (const said of ["Qarşılıqlı əvəzləşdirilmə aktı", "LD TEST MMC", "Tərəfdaş", "590,00", "M.Y."]) expect(paper).toContain(said)
    good(await state(draft.id, "unpost"))
    expect([await left(receipt.id), await left(sale.id)]).toEqual([{ debt: "1180.00" }, { debt: "590.00" }])
    expect(good<{ adjustment: AdjustmentCard }>(await state(draft.id, "mark")).adjustment).toMatchObject({ state: "marked", commands: ["unmark"] })
    // Another organization has none of it, and who keeps only the warehouse sees no debts.
    as("admin", OTHER)
    expect((await call(one.GET(req(`${ACCOUNTING}/adjustments/${draft.id}`), ctx({ id: draft.id })))).status).toBe(404)
    as("storekeeper")
    expect((await call(list.GET(req(`${ACCOUNTING}/adjustments`), undefined as never))).status).toBe(403)
  })

  it("u3-R-06: the document names the kind, the organization, the counterparty and the two tabs; a needed field left empty keeps it from being posted, not from being written", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer), other = await contract("customer", buyer)
    const money = await paid("bank_in", buyer, other, "1180", "2026-02-02T12:00:00"), sale = await invoice("sale", buyer, deal, "2026-02-05T12:00:00", "1000")
    const found = await standing("customer_advances", buyer)
    expect([found.taken[0], found.closed[0]]).toEqual([expect.objectContaining({ documentId: money.id, contractId: other, left: "1180.00" }), expect.objectContaining({ documentId: sale.id, contractId: deal, left: "1180.00" })])
    expect(found.accounts).toMatchObject({ customer: "211.01", advanceIn: "543.01", supplier: "531.01", advanceOut: "243.01" })
    expect(await send("customer_advances", null, [])).toMatchObject({ status: 400, body: { code: "REQUIRED" } })
    const draft = await adjusted("customer_advances", null, [], { post: false })
    expect([draft.counterpartyId, draft.lines, draft.amount]).toEqual([null, [], "0.00"])
    const full = await adjusted("customer_advances", buyer, [line("taken", found.taken[0]), line("closed", found.closed[0])], { comment: "Razılaşma üzrə" })
    expect(full.lines.map((row) => [row.part, row.contractId, row.document?.id, row.amount])).toEqual([["taken", other, money.id, "1180.00"], ["closed", deal, sale.id, "1180.00"]])
    expect(full.comment).toBe("Razılaşma üzrə")
    // More than stands there is refused, and so is a document of somebody else.
    expect((await send("customer_advances", buyer, [line("taken", found.taken[0], "10.00"), line("closed", found.closed[0], "10.00")])).body).toMatchObject({ code: "ADJUSTMENT_TOO_MUCH" })
    const stranger = await party(), theirs = await contract("customer", stranger), foreign = await invoice("sale", stranger, theirs, "2026-02-05T12:00:00", "100")
    expect((await send("writeoff", buyer, [{ part: "closed", contractId: theirs, settlementDocumentId: foreign.id, amount: "118.00" }], { costAccount: "731.09" })).status).toBeGreaterThanOrEqual(400)
    // Our advance to a supplier closes our debt to him, whatever contract each stands on.
    const supplier = await party(), one = await contract("supplier", supplier), two = await contract("supplier", supplier)
    const out = await paid("bank_out", supplier, one, "590", "2026-02-02T12:00:00"), receipt = await invoice("receipt", supplier, two, "2026-02-05T12:00:00", "1000")
    const ours = await standing("supplier_advances", supplier)
    const closed = await adjusted("supplier_advances", supplier, [line("taken", ours.taken[0]), line("closed", ours.closed[0], "590.00")])
    expect([await entries(closed.id), await left(receipt.id), await left(out.id)]).toEqual([[["531.01", "243.01", "590.00"]], { debt: "590.00" }, { advance: "0.00" }])
  })

  it("u3-R-06a: the two tabs must be equal, or nothing is written; an advance and a debt meet by 543.01 and 211.01, pair by pair", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer), other = await contract("customer", buyer)
    const first = await paid("bank_in", buyer, other, "590", "2026-02-02T12:00:00"), second = await paid("bank_in", buyer, other, "1180", "2026-02-03T12:00:00")
    const a = await invoice("sale", buyer, deal, "2026-02-05T12:00:00", "1000"), b = await invoice("sale", buyer, deal, "2026-02-06T12:00:00", "500")
    const found = await standing("customer_advances", buyer)
    const before = (await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM erp_documents WHERE kind = 'debt_adjustment'`))[0].n
    for (const post of [true, false]) expect(await send("customer_advances", buyer, [line("taken", found.taken[0]), line("closed", found.closed[0])], { post })).toMatchObject({ status: 409, body: { code: "ADJUSTMENT_DIFFERENT", taken: "590.00", closed: "1180.00", difference: "590.00" } })
    expect((await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM erp_documents WHERE kind = 'debt_adjustment'`))[0].n).toBe(before)
    const done = await adjusted("customer_advances", buyer, [...found.taken.map((row) => line("taken", row)), ...found.closed.map((row) => line("closed", row))])
    const told = (await moves(done.id)).entries
    const under = (side: Movements["entries"][number]["debit"]) => side.about.find((value) => value.kind === "settlementDocuments")?.document?.id
    expect(told.map((entry) => [entry.kind, entry.debit.code, entry.credit.code, entry.amount, under(entry.debit), under(entry.credit)])).toEqual([
      ["adjust.advance", "543.01", "211.01", "590.00", first.id, a.id], ["adjust.advance", "543.01", "211.01", "590.00", second.id, a.id], ["adjust.advance", "543.01", "211.01", "590.00", second.id, b.id],
    ])
    expect([await left(a.id), await left(b.id), await left(first.id), await left(second.id)]).toEqual([{ debt: "0.00" }, { debt: "0.00" }, { advance: "0.00" }, { advance: "0.00" }])
  })

  it("u3-R-06a: a debt is written off to the account a person names, invoice by invoice; the VAT that was charged stays", async () => {
    as("accountant")
    const buyer = await party(), deal = await contract("customer", buyer)
    const sums = [["565.31", "667.07"], ["216.46", "255.42"], ["14850.00", "17523.00"]]
    for (const [index, [price]] of sums.entries()) await invoice("sale", buyer, deal, `2026-02-0${index + 1}T12:00:00`, price)
    const found = await standing("writeoff", buyer)
    expect([found.taken, found.closed.map((row) => row.left)]).toEqual([[], sums.map(([, total]) => total)])
    const lines = found.closed.map((row) => line("closed", row))
    expect(await send("writeoff", buyer, lines)).toMatchObject({ status: 400, body: { code: "REQUIRED", field: "costAccount" } })
    const charged = async () => (await rows<{ vat: string }>(`SELECT SUM(vat)::text AS vat FROM erp_vat_events WHERE event = 'charged' AND "counterpartyId" = $1`, buyer))[0].vat
    const stood = await charged()
    const done = await adjusted("writeoff", buyer, lines, { costAccount: "731.09" })
    expect(await entries(done.id)).toEqual(sums.map(([, total]) => ["731.09", "211.01", total]))
    expect([done.costAccount, await charged(), (await standing("writeoff", buyer)).closed]).toEqual(["731.09", stood, []])
    // Two people press at once: the debt is closed once.
    const late = await invoice("sale", buyer, deal, "2026-02-10T12:00:00", "100"), again = (await standing("writeoff", buyer)).closed.map((row) => line("closed", row))
    const both = await Promise.all([1, 2].map(() => send("writeoff", buyer, again, { costAccount: "731.09" })))
    expect([both.map((answer) => answer.status).sort(), await left(late.id)]).toEqual([[201, 409], { debt: "0.00" }])
  })

  // «Акт сверки расчетов»

  const filled = async (counterpartyId: string, from: string, to: string, more = "") => good<{ opening: string; lines: ActLine[]; contracts: { id: string }[] }>(await call(fill.GET(req(`${ACCOUNTING}/reconciliations/fill?organization=ld&counterparty=${counterpartyId}&from=${from}&to=${to}${more}`), undefined as never)))

  it("u3-R-07: the act fills itself from the settlements of the period, is kept as it was signed, and is made for one contract or for one side too", async () => {
    as("accountant")
    const both = await party(), sold = await contract("customer", both), second = await contract("customer", both), bought = await contract("supplier", both)
    await invoice("sale", both, sold, "2026-01-20T12:00:00", "500")
    await invoice("sale", both, sold, "2026-02-05T12:00:00", "1000")
    await paid("bank_in", both, sold, "590", "2026-02-10T12:00:00", "auto")
    await invoice("receipt", both, bought, "2026-02-12T12:00:00", "100")
    await invoice("sale", both, second, "2026-02-15T12:00:00", "200")
    const act2 = await filled(both, "2026-02-01", "2026-02-28")
    expect([act2.opening, act2.lines.map((row) => [row.date, row.ours, row.theirs, row.debit, row.credit])]).toEqual(["590.00", [
      ["2026-02-05", "Продажа (05.02.2026)", "Приход (05.02.2026)", "1180.00", "0.00"], ["2026-02-10", "Оплата (10.02.2026)", "Оплата (10.02.2026)", "0.00", "590.00"],
      ["2026-02-12", "Приход (12.02.2026)", "Продажа (12.02.2026)", "0.00", "118.00"], ["2026-02-15", "Продажа (15.02.2026)", "Приход (15.02.2026)", "236.00", "0.00"],
    ]])
    expect((await filled(both, "2026-02-01", "2026-02-28", `&contract=${second}`)).lines.map((row) => row.debit)).toEqual(["236.00"])
    expect((await filled(both, "2026-02-01", "2026-02-28", "&side=supplier")).lines.map((row) => row.credit)).toEqual(["118.00"])
    const kept = good<{ act: ReconciliationCard }>(await call(acts.POST(req(`${ACCOUNTING}/reconciliations`, "POST", { legalEntityId: "ld", counterpartyId: both, dateFrom: "2026-02-01", dateTo: "2026-02-28", opening: act2.opening, lines: act2.lines, theirs: "1200.00" })))).act
    expect(kept.totals).toEqual({ opening: "590.00", debit: "1416.00", credit: "708.00", closing: "1298.00", difference: "98.00" })
    // A document of the period that comes later does not change what was signed.
    await invoice("sale", both, sold, "2026-02-20T12:00:00", "50")
    const read = good<{ act: ReconciliationCard }>(await call(act.GET(req(`${ACCOUNTING}/reconciliations/${kept.id}`), ctx({ id: kept.id })))).act
    expect([read.lines.length, read.totals.closing]).toEqual([4, "1298.00"])
    // It moves nothing: neither a debt nor an entry.
    expect((await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM erp_postings WHERE "documentId" = $1`, kept.id))[0].n).toBe(0)
  })

  it("u3-R-08: the counterparty and both days are needed; the sheet has our half and its mirror, the debt on the day, and stamped only by our own company", async () => {
    as("accountant")
    const buyer = await party({ voen: "9876543211", address: "Gəncə ş." }), deal = await contract("customer", buyer)
    await invoice("sale", buyer, deal, "2026-02-05T12:00:00", "1000")
    const { opening, lines } = await filled(buyer, "2026-02-01", "2026-02-28")
    const whole = { legalEntityId: "ld", counterpartyId: buyer, contractId: deal, dateFrom: "2026-02-01", dateTo: "2026-02-28", opening, lines }
    for (const field of ["counterpartyId", "dateFrom", "dateTo"]) expect((await call(acts.POST(req(`${ACCOUNTING}/reconciliations`, "POST", { ...whole, [field]: undefined })))).status, field).toBe(400)
    expect((await call(acts.POST(req(`${ACCOUNTING}/reconciliations`, "POST", { ...whole, dateFrom: "2026-03-01" })))).status).toBe(400)
    const kept = good<{ act: ReconciliationCard }>(await call(acts.POST(req(`${ACCOUNTING}/reconciliations`, "POST", { ...whole, agreed: true, comment: "Yoxlanıb" })))).act
    expect(kept).toMatchObject({ agreed: true, comment: "Yoxlanıb", contractId: deal, theirs: null, totals: { closing: "1180.00", difference: null } })
    const printed = (id: string, form: string) => words(sheet.GET(req(`${ACCOUNTING}/reconciliations/${id}/sheet/export?form=${form}`), ctx({ id })))
    const paper = await printed(kept.id, "plain")
    for (const said of ["Qarşılıqlı Üzləşmə Aktı", "Biz aşağıda imza edənlər", "Dövrün əvvəlinə qalıq", "Продажа (05.02.2026)", "Приход (05.02.2026)", "Dövr üzrə dövriyyə", "Dövrün sonuna qalıq", "28.02.2026 tarixinə LD TEST MMC xeyrinə borc 1 180,00 AZN", "Üzləşmə aktı iki nüsxədə tərtib edilib", "VÖEN: 9876543211", "M.Y."]) expect(paper).toContain(said)
    expect(await printed(kept.id, "stamped")).toContain("Qarşılıqlı Üzləşmə Aktı")
    expect(await printed(kept.id, "envelope")).toContain("Gəncə ş.")
    // Nothing owed: the phrase has no sum.
    await paid("bank_in", buyer, deal, "1180", "2026-03-02T12:00:00", "auto")
    const even = await filled(buyer, "2026-03-01", "2026-03-31")
    const second = good<{ act: ReconciliationCard }>(await call(acts.POST(req(`${ACCOUNTING}/reconciliations`, "POST", { legalEntityId: "ld", counterpartyId: buyer, dateFrom: "2026-03-01", dateTo: "2026-03-31", ...{ opening: even.opening, lines: even.lines } })))).act
    expect(await printed(second.id, "plain")).toContain("31.03.2026 tarixinə tərəflərin bir-birinə borcu yoxdur")
    expect(good<{ documents: ReconciliationHead[] }>(await call(acts.GET(req(`${ACCOUNTING}/reconciliations`), undefined as never))).documents.map((row) => row.id)).toEqual(expect.arrayContaining([kept.id, second.id]))
    expect(good<{ act: ReconciliationCard }>(await call(mark.POST(req(`${ACCOUNTING}/reconciliations/${second.id}/mark`, "POST", { marked: true }), ctx({ id: second.id })))).act.state).toBe("marked")
    as("admin", OTHER)
    expect((await call(act.GET(req(`${ACCOUNTING}/reconciliations/${kept.id}`), ctx({ id: kept.id })))).status).toBe(404)
  })

  // «Выгрузка накладных»

  const packable = async (from: string, to: string) => good<{ sales: PackageRow[]; numbered: number }>(await call(pack.GET(req(`${ACCOUNTING}/eqaime/package?organization=ld&from=${from}&to=${to}`), undefined as never)))
  const download = (ids: string[], onlyPackage = true) => packed.POST(req(`${ACCOUNTING}/eqaime/package/export`, "POST", { ids, onlyPackage }), undefined as never)

  it("u3-E-10: the posted sales of the period go into one package of XML files, with «Только пакет» or beside the files themselves", async () => {
    as("accountant")
    const buyer = await party({ voen: "9876543211" }), deal = await contract("customer", buyer)
    const one = await invoice("sale", buyer, deal, "2026-04-03T12:00:00", "100"), two = await invoice("sale", buyer, deal, "2026-04-04T12:00:00", "200")
    await invoice("sale", buyer, deal, "2026-05-04T12:00:00", "300")
    const numbered = await invoice("sale", buyer, deal, "2026-04-05T12:00:00", "400", { incomingNumber: "MT260400000001", incomingDate: "2026-04-05" })
    const april = await packable("2026-04-01", "2026-04-30")
    expect([april.sales.map((row) => [row.id, row.total, row.vat, row.gaps]), april.numbered]).toEqual([[[one.id, "118.00", "18.00", []], [two.id, "236.00", "36.00", []]], 1])
    const answer = await download([one.id, two.id])
    expect([answer.status, answer.headers.get("content-type")]).toEqual([200, "application/zip"])
    const zip = await JSZip.loadAsync(await answer.arrayBuffer())
    const files = Object.values(zip.files).filter((file) => !file.dir).map((file) => file.name).sort()
    expect(files).toEqual(["qaime_1_9876543211.xml", "qaime_2_9876543211.xml", "vhf-inf/vhf.mf"])
    const xml = await zip.file("qaime_1_9876543211.xml")!.async("string")
    for (const said of ["<qaimeKime>9876543211</qaimeKime>", "<qaimeKimden>1234567891</qaimeKimden>", "0901210000", "Qəhvə &amp; çay", "ədəd", "100.0000", "18.00", "118.00"]) expect(xml).toContain(said)
    const whole = await JSZip.loadAsync(await (await download([one.id, two.id], false)).arrayBuffer())
    expect(Object.values(whole.files).filter((file) => !file.dir).map((file) => file.name).sort()).toEqual(["paket.zip", "xml/qaime_1_9876543211.xml", "xml/qaime_2_9876543211.xml"])
    // The package changes nothing in the books: the number comes from the portal by a person.
    expect((await packable("2026-04-01", "2026-04-30")).sales).toHaveLength(2)
    expect(numbered.incomingNumber).toBe("MT260400000001")
    as("admin", OTHER)
    expect((await download([one.id])).status).toBe(404)
  })

  it("u3-E-11: a sale goes when its buyer has a VÖEN and its goods have «Код НДС»; the empty «Комментарий» keeps nothing", async () => {
    as("accountant")
    const named = await party({ voen: "9876543211" }), nameless = await party(), deal = await contract("customer", named), other = await contract("customer", nameless)
    const fine = await invoice("sale", named, deal, "2026-07-03T12:00:00", "100", { comment: "" }), blind = await invoice("sale", nameless, other, "2026-07-04T12:00:00", "100")
    const bare = await invoice("sale", named, deal, "2026-07-05T12:00:00", "100", { lines: [{ itemId: "uncoded", quantity: "1", price: "100", vatRate: "18" }] })
    const gaps = Object.fromEntries((await packable("2026-07-01", "2026-07-31")).sales.map((row) => [row.id, row.gaps.map((gap) => [gap.kind, "id" in gap ? gap.id : ""])]))
    expect(gaps).toEqual({ [fine.id]: [], [blind.id]: [["voen", nameless]], [bare.id]: [["code", "uncoded"]] })
    const refused = await download([fine.id, blind.id, bare.id])
    expect([refused.status, await refused.json()]).toEqual([409, expect.objectContaining({ code: "PACKAGE_NOT_READY", documents: expect.arrayContaining([blind.id, bare.id]) })])
    expect((await download([fine.id])).status).toBe(200)
  })

  it("u3-E-11a: the unit is one of the tax classification, and without it the sale does not go", async () => {
    as("accountant")
    const buyer = await party({ voen: "9876543211" }), deal = await contract("customer", buyer)
    const sale = await invoice("sale", buyer, deal, "2026-08-03T12:00:00", "100", { lines: [{ itemId: "unmeasured", quantity: "1", price: "100", vatRate: "18" }] })
    expect((await packable("2026-08-01", "2026-08-31")).sales[0].gaps).toEqual([{ kind: "unit", id: "unmeasured", name: "Vahidsiz" }])
    expect((await download([sale.id])).status).toBe(409)
    // The organization gives its own unit a code of the classification: the sale may go.
    await rls.runWithRlsBypass(() => prisma.erpUnit.create({ data: { organizationId: ORG, id: "box", name: "yeşikcik", fullName: "Yeşikcik", code: "812" } }))
    expect((await packable("2026-08-01", "2026-08-31")).sales[0].gaps).toEqual([])
    expect((await download([sale.id])).status).toBe(200)
  })
})

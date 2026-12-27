/**
 * The reports on debts and money, the cash book and the printed sheets on a real Postgres (ERP card 037; rules T-01–T-07, D-39–D-42, B-901, D-1.1):
 * the documents are posted by the real routes, and the reports are read from the books they left. The application connects as a role without
 * SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { CashBook } from "@/lib/erp/cash-book"
import type { MoneyFlowReport, MoneyStandingReport } from "@/lib/erp/cash-reports-store"
import { DEBT_COLUMNS, type DebtFigures } from "@/lib/erp/debt-reports"
import type { DebtAgesReport, DebtTurnoverReport, UnpaidReport } from "@/lib/erp/debt-reports-store"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { PrintedLast } from "@/lib/erp/print-forms-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_repd_${process.pid}_${Date.now()}`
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
const ORG = "erp-repd-tenant"
const OTHER = "erp-repd-other"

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

describe.skipIf(!databaseUrl)("the reports on debts and money, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let debts!: typeof import("@/app/api/v1/accounting/reports/debts/route")
  let debtsFile!: typeof import("@/app/api/v1/accounting/reports/debts/export/route")
  let moneyReport!: typeof import("@/app/api/v1/accounting/reports/money/route")
  let moneyFile!: typeof import("@/app/api/v1/accounting/reports/money/export/route")
  let unpaid!: typeof import("@/app/api/v1/accounting/reports/unpaid/route")
  let unpaidFile!: typeof import("@/app/api/v1/accounting/reports/unpaid/export/route")
  let book!: typeof import("@/app/api/v1/accounting/cash-book/route")
  let bookFile!: typeof import("@/app/api/v1/accounting/cash-book/export/route")
  let order!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/print/export/route")
  let goods!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/print/export/route")
  let forms!: typeof import("@/app/api/v1/accounting/print-forms/route")
  /** Who and what the checks speak of, by its id. */
  let is!: Record<"stock" | "nar" | "bravo" | "coffee" | "pack" | "ofNar" | "ofBravo" | "ofCoffee" | "ofPack" | "february" | "march" | "april" | "bought" | "advance" | "some" | "took" | "banked" | "gave", string>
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

  let count = 0
  const party = async (more: object = {}) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `Tərəfdaş ${count}`, ...more } }))
    return id
  }
  const contract = async (kind: "supplier" | "customer", counterpartyId: string) =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId, number: `${++count}` })))).contract.id
  const paid = async (kind: MoneyKind, body: object) => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb" } : {}), post: true, ...body }), ctx({ kind })))).payment
  const part = (amount: string, contractId: string, repay = "none") => ({ amount, contractId, vatRate: "18", vatKind: "vat18", repay })
  const invoice = async (kind: "receipt" | "sale" | "transfer", counterpartyId: string, contractId: string, date: string, price: string, more: object = {}) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "on_top", counterpartyId, contractId, date, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more,
  }), ctx({ kind })))).document
  const turnover = async (side: string, more = "") => good<{ turnover: DebtTurnoverReport }>(await call(debts.GET(req(`${ACCOUNTING}/reports/debts?report=turnover&side=${side}&from=2026-03-01&to=2026-03-31${more}`)))).turnover
  const ages = async (side: string, on: string, more = "") => good<{ ages: DebtAgesReport }>(await call(debts.GET(req(`${ACCOUNTING}/reports/debts?side=${side}&on=${on}${more}`)))).ages
  const flow = async (more = "") => good<{ flow: MoneyFlowReport; standing: MoneyStandingReport }>(await call(moneyReport.GET(req(`${ACCOUNTING}/reports/money?from=2026-03-01&to=2026-03-31${more}`))))
  const figures = (row: DebtFigures) => DEBT_COLUMNS.map((key) => row[key])
  /** The cells of the first sheet of an Excel file, row by row. */
  const cells = async (res: Promise<Response>): Promise<string[][]> => {
    const answer = await res
    expect(answer.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await answer.arrayBuffer())
    const found: string[][] = []
    workbook.worksheets[0].eachRow((row) => { found.push((Array.isArray(row.values) ? row.values : []).slice(1).map((value) => String(value ?? "").trim())) })
    return found
  }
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
    debts = await import("@/app/api/v1/accounting/reports/debts/route")
    debtsFile = await import("@/app/api/v1/accounting/reports/debts/export/route")
    moneyReport = await import("@/app/api/v1/accounting/reports/money/route")
    moneyFile = await import("@/app/api/v1/accounting/reports/money/export/route")
    unpaid = await import("@/app/api/v1/accounting/reports/unpaid/route")
    unpaidFile = await import("@/app/api/v1/accounting/reports/unpaid/export/route")
    book = await import("@/app/api/v1/accounting/cash-book/route")
    bookFile = await import("@/app/api/v1/accounting/cash-book/export/route")
    order = await import("@/app/api/v1/accounting/payments/[kind]/[id]/print/export/route")
    goods = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/print/export/route")
    forms = await import("@/app/api/v1/accounting/print-forms/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "shop", code: "00-000002", name: "Mağaza" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə & çay", unit: "ədəd", erpKind: "goods", price: 10, vatCode: "0901210000" } })
      await prisma.erpAccountingParameters.create({ data: { organizationId: ORG, customerDays: 10 } })
      for (const [role, fullName] of [["chief_accountant", "Nigar Səfərova"], ["cashier", "Aytən Məmmədova"], ["director", "Rauf Əliyev"]]) await prisma.erpLegalEntitySigner.create({ data: { organizationId: ORG, legalEntityId: "ld", role, fullName, position: "", validFrom: new Date("2026-01-01T00:00:00Z") } })
      // The policy names accounts of the chart, which the program lays when the books are first opened.
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "ld", validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.bankAccount.create({ data: { organizationId: ORG, id: "kb", legalEntityId: "ld", accountKind: "settlement", accountName: "kb", bankName: "Kapital Bank", accountNumber: "AZ00kb", currency: "AZN" } })
    })
    // March of a company: what stood before it, an advance, a sale that takes it, a part of the old invoice paid.
    as("admin")
    const stock = await party({ name: "Anbar dolduran" })
    await invoice("receipt", stock, await contract("supplier", stock), "2026-01-05T10:00:00", "1", { lines: [{ itemId: "goods", quantity: "1000", price: "1", vatRate: "none" }] })
    const [nar, bravo, coffee, pack] = [await party({ name: "Kafe Nar MMC", phone: "+994 50 555 22 33" }), await party({ name: "Market Bravo MMC" }), await party({ name: "Kofe İdxal MMC" }), await party({ name: "Qablaşdırma Plus MMC" })]
    const [ofNar, ofBravo, ofCoffee, ofPack] = [await contract("customer", nar), await contract("customer", bravo), await contract("supplier", coffee), await contract("supplier", pack)]
    const february = await invoice("sale", nar, ofNar, "2026-02-10T10:00:00", "100", { advanceMode: "none" })
    const advance = await paid("bank_in", { operation: "customer_payment", counterpartyId: nar, date: "2026-03-02T10:00:00", lines: [part("236", ofNar)] })
    const march = await invoice("sale", nar, ofNar, "2026-03-10T10:00:00", "100")
    const some = await paid("bank_in", { operation: "customer_payment", counterpartyId: nar, date: "2026-03-20T10:00:00", lines: [part("50", ofNar, "auto")] })
    const april = await invoice("sale", nar, ofNar, "2026-04-15T10:00:00", "200", { advanceMode: "none" })
    const bought = await invoice("receipt", coffee, ofCoffee, "2026-03-03T10:00:00", "1000")
    await paid("bank_out", { operation: "supplier_payment", counterpartyId: coffee, date: "2026-03-04T10:00:00", lines: [part("500", ofCoffee, "auto")] })
    await paid("bank_out", { operation: "supplier_payment", counterpartyId: coffee, date: "2026-03-25T10:00:00", lines: [part("200", ofCoffee)] })
    const took = await paid("cash_in", { operation: "customer_payment", counterpartyId: bravo, date: "2026-03-12T10:00:00", lines: [part("590", ofBravo)] })
    const banked = await paid("cash_out", { operation: "to_bank", otherBankAccountId: "kb", amount: "200", date: "2026-03-12T12:00:00" })
    const gave = await paid("cash_out", { operation: "supplier_payment", counterpartyId: pack, date: "2026-03-16T11:00:00", lines: [part("90", ofPack)] })
    is = { stock, nar, bravo, coffee, pack, ofNar, ofBravo, ofCoffee, ofPack, february: february.id, march: march.id, april: april.id, bought: bought.id, advance: advance.id, some: some.id, took: took.id, banked: banked.id, gave: gave.id }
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

  it("u3-T-01#037: what a customer owes and paid ahead stand apart, by the contract and the document", async () => {
    as("admin")
    const { parties, total, companies, contracts: names, papers } = await turnover("customer")
    // Долг, аванс — продано, оплачено — поступило, зачтено — долг, аванс.
    const nar = parties.find((one) => one.id === is.nar)!
    expect(figures(nar)).toEqual(["118.00", "0.00", "118.00", "168.00", "236.00", "118.00", "68.00", "118.00"])
    expect(figures(parties.find((one) => one.id === is.bravo)!)).toEqual(["0.00", "0.00", "0.00", "0.00", "590.00", "0.00", "0.00", "590.00"])
    expect(figures(total)).toEqual(["118.00", "0.00", "118.00", "168.00", "826.00", "118.00", "68.00", "708.00"])
    expect(nar.contracts.map((one) => one.id)).toEqual([is.ofNar])
    expect(Object.fromEntries(nar.contracts[0].documents.map((one) => [one.id, figures(one)]))).toEqual({
      [is.february]: ["118.00", "0.00", "0.00", "50.00", "0.00", "0.00", "68.00", "0.00"], [is.march]: ["0.00", "0.00", "118.00", "118.00", "0.00", "0.00", "0.00", "0.00"], [is.advance]: ["0.00", "0.00", "0.00", "0.00", "236.00", "118.00", "0.00", "118.00"],
    })
    expect([companies[is.nar], names[is.ofNar] !== "", papers[is.march].kind]).toEqual([{ name: "Kafe Nar MMC", phone: "+994 50 555 22 33" }, true, "sale"])
    // The file has the program's headings and the same figures.
    const file = await cells(debtsFile.GET(req(`${ACCOUNTING}/reports/debts/export?report=turnover&side=customer&from=2026-03-01&to=2026-03-31&depth=document`)))
    expect(file.find((row) => row[0] === "Alıcı")).toEqual(["Alıcı", expect.stringMatching(/: Borc$/), expect.stringMatching(/: Avans$/), "Satış: Satılıb", "Satış: Ödənilib", "Əvvəlcədən ödəniş: Daxil olub", "Əvvəlcədən ödəniş: Əvəzləşdirilib", expect.stringMatching(/: Borc$/), expect.stringMatching(/: Avans$/)])
    expect(file.find((row) => row[0] === "Kafe Nar MMC")!.filter(Boolean)).toEqual(["Kafe Nar MMC", "118", "118", "168", "236", "118", "68", "118"])
  })

  it("u3-T-02#037: what we owe suppliers and paid them ahead", async () => {
    as("admin")
    const { parties, total } = await turnover("supplier")
    expect(figures(parties.find((one) => one.id === is.coffee)!)).toEqual(["0.00", "0.00", "1180.00", "500.00", "200.00", "0.00", "680.00", "200.00"])
    expect(figures(parties.find((one) => one.id === is.pack)!)).toEqual(["0.00", "0.00", "0.00", "0.00", "90.00", "0.00", "0.00", "90.00"])
    expect(figures(total)).toEqual(["1000.00", "0.00", "1180.00", "500.00", "290.00", "0.00", "1680.00", "290.00"])
    const file = await cells(debtsFile.GET(req(`${ACCOUNTING}/reports/debts/export?report=turnover&side=supplier&from=2026-03-01&to=2026-03-31`)))
    expect(file.find((row) => row[0] === "Təchizatçı")!.slice(3, 7)).toEqual(["Alış: Alınıb", "Alış: Ödənilib", "Əvvəlcədən ödəniş: Avansın ödənilməsi", "Əvvəlcədən ödəniş: Avansın əvəzləşdirilməsi"])
  })

  it("u3-T-03#037: the debt by its age, what of it is late, and the days of the intervals as they are asked", async () => {
    as("admin")
    const told = await ages("customer", "2026-04-20")
    const [nar] = told.ages.parties
    // February's invoice: 69 days old, to be paid by February 20; April's is five days old and its day has not come.
    expect([nar.id, nar.total, nar.late, nar.lateDays, nar.day, nar.due]).toEqual([is.nar, "304.00", "68.00", 59, "2026-02-10", "2026-02-20"])
    expect(nar.ages).toEqual(["236.00", "0.00", "0.00", "0.00", "68.00", "0.00"])
    expect(nar.lateAges).toEqual(["0.00", "0.00", "0.00", "68.00", "0.00", "0.00"])
    expect(nar.documents.map((one) => [one.id, one.lateDays])).toEqual([[is.february, 59], [is.april, 0]])
    // What was paid ahead lowers no debt: it is told apart.
    expect([told.ages.owing, told.ages.lateParties, told.advances]).toEqual([1, 1, "708.00"])
    expect((await ages("customer", "2026-04-20", "&days=10,70")).ages.total.ages).toEqual(["236.00", "68.00", "0.00"])
    // A supplier without a term is to be paid at once.
    const owed = (await ages("supplier", "2026-03-31")).ages.parties.find((one) => one.id === is.coffee)!
    expect([owed.total, owed.late, owed.lateDays]).toEqual(["680.00", "680.00", 28])
    const file = await cells(debtsFile.GET(req(`${ACCOUNTING}/reports/debts/export?side=customer&on=2026-04-20`)))
    const headings = file.find((row) => row.includes("Ümumi borc"))!
    for (const word of ["Göndərilmə tarixi", "Gözlənilən ödəniş tarixi", "O cümlədən vaxtı keçmiş borc", "Gecikmə müddəti (gün)", ...["7 günə qədər", "8 gündən 15 günə qədər", "90 gündən çox"].map((days) => `Borcun müddəti üzrə ümumi borc: ${days}`)]) expect(headings).toContain(word)
    expect((await call(debts.GET(req(`${ACCOUNTING}/reports/debts?side=customer&days=30,10`)))).body.code).toBe("REPORT_PERIOD")
  })

  it("u3-T-04#037: the invoices customers have not paid, with who to call and how much is waited for", async () => {
    const far = (days: number) => new Date(Date.now() + days * 86_400_000)
    const make = (id: string, more: object) => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: "Hesab", status: "sent", currency: "AZN", companyId: is.nar, includeVat: true, taxRate: 0.18, subtotal: 100, taxAmount: 18, totalAmount: 118, balanceDue: 118, issueDate: far(-20), ...more } })
    await rls.runWithRlsBypass(async () => {
      await make("INV-1", { status: "partially_paid", paidAmount: 40, balanceDue: 78, dueDate: far(-3), issueDate: far(-30) })
      await make("INV-2", { dueDate: far(12), companyId: is.bravo, recipientEmail: "hesab@bravo.example" })
      await make("INV-3", { currency: "USD", dueDate: null })
      for (const [id, status] of [["INV-4", "paid"], ["INV-5", "draft"], ["INV-6", "cancelled"]]) await make(id, { status, ...(status === "paid" ? { paidAmount: 118, balanceDue: 0 } : {}) })
    })
    as("admin")
    const { unpaid: report, mayPay } = good<{ unpaid: UnpaidReport; mayPay: boolean }>(await call(unpaid.GET(req(`${ACCOUNTING}/reports/unpaid`))))
    expect(report.invoices.map((one) => [one.number, one.counterpartyName, one.phone, one.total, one.paid, one.left, one.lateDays])).toEqual([
      ["INV-1", "Kafe Nar MMC", "+994 50 555 22 33", "118.00", "40.00", "78.00", 3], ["INV-2", "Market Bravo MMC", "", "118.00", "0.00", "118.00", -12], ["INV-3", "Kafe Nar MMC", "+994 50 555 22 33", "118.00", "0.00", "118.00", null],
    ])
    expect([report.invoices[1].email, mayPay]).toEqual(["hesab@bravo.example", true])
    // Two currencies never make one sum.
    expect(report.totals.map((one) => [one.currency, one.left, one.count])).toEqual([["AZN", "196.00", 2], ["USD", "118.00", 1]])
    expect(good<{ unpaid: UnpaidReport }>(await call(unpaid.GET(req(`${ACCOUNTING}/reports/unpaid?counterparty=${is.bravo}`)))).unpaid.invoices.map((one) => one.number)).toEqual(["INV-2"])
    const file = await cells(unpaidFile.GET(req(`${ACCOUNTING}/reports/unpaid/export`)))
    expect(file.find((row) => row.includes("Hesabın məbləği"))!.slice(0, 9)).toEqual(["Tarix", "Nömrə", "Kontragent", "Ödəniş müddəti", "Telefon nömrəsi", "Elektron poçt", "Hesabın məbləği", "Ödənilib", "Gözlənilən ödəniş"])
    // The invoices are of the CRM: a profile without the sales prices does not see them here either.
    as("storekeeper")
    expect((await call(unpaid.GET(req(`${ACCOUNTING}/reports/unpaid`)))).status).toBe(403)
  })

  it("u3-T-05#037: the money on a day, in the cash desk and on each account", async () => {
    as("admin")
    const standing = async (on: string) => good<{ standing: MoneyStandingReport }>(await call(moneyReport.GET(req(`${ACCOUNTING}/reports/money?report=standing&on=${on}`)))).standing
    const end = await standing("2026-03-31")
    // In the bank: 236 + 50 came, 500 + 200 went, 200 were brought from the cash desk.
    expect([end.cashTotal, end.bankTotal, end.total]).toEqual(["300.00", "-214.00", "86.00"])
    expect(end.bank.map((one) => [one.accountId, one.name, one.amount])).toEqual([["kb", "Kapital Bank", "-214.00"]])
    const middle = await standing("2026-03-12")
    expect([middle.cashTotal, middle.bankTotal]).toEqual(["390.00", "-64.00"])
    const file = await cells(moneyFile.GET(req(`${ACCOUNTING}/reports/money/export?report=standing&on=2026-03-31`)))
    expect(file.filter((row) => ["Kassada olan pul", "Hesablaşma hesablarında olan pul", "Cəmi"].includes(row[0])).map((row) => row[1])).toEqual(["300", "-214", "86"])
  })

  it("u3-T-06#037: what stood, came and went by articles, the net flow and what is left", async () => {
    as("admin")
    const { flow: told, standing } = await flow()
    const { opening, came, went, net, closing, inside, items } = told.flow
    expect([opening, came, went, net, closing, inside]).toEqual(["0.00", "1076.00", "990.00", "86.00", "86.00", "200.00"])
    expect(items.map((one) => [one.way, told.articles[one.id].key, one.inside, one.amount])).toEqual([
      ["in", "customer_payment", false, "876.00"], ["in", "own_transfer", true, "200.00"], ["out", "supplier_payment", false, "790.00"], ["out", "own_transfer", true, "200.00"],
    ])
    expect(standing.total).toBe("86.00")
    const file = await cells(moneyFile.GET(req(`${ACCOUNTING}/reports/money/export?from=2026-03-01&to=2026-03-31`)))
    const line = (word: string) => file.find((row) => row[0] === word)?.[1]
    expect(["Dövrün əvvəlinə qalıq", "Daxilolma", "Silinmə", "Xalis pul axını", "Dövrün sonuna qalıq"].map(line)).toEqual(["0", "1076", "990", "86", "86"])
  })

  it("u3-T-07#037: a sum leads to the same report told of its row, and the row keeps its figures", async () => {
    as("admin")
    const one = await turnover("customer", `&counterparty=${is.nar}`)
    expect([one.counterpartyId, one.parties.map((party) => party.id), figures(one.total)]).toEqual([is.nar, [is.nar], ["118.00", "0.00", "118.00", "168.00", "236.00", "118.00", "68.00", "118.00"]])
    expect((await ages("customer", "2026-04-20", `&counterparty=${is.bravo}`)).ages.parties).toEqual([])
    // An article tells the documents it is made of; what stood and what is left stay of all the money.
    const whole = (await flow()).flow.flow.items.find((item) => item.way === "in" && !item.inside)!
    const { flow: told } = await flow(`&way=in&article=${encodeURIComponent(whole.id)}`)
    expect(told.flow.items.map((item) => [item.id, item.amount, item.documents])).toEqual([[whole.id, "876.00", expect.arrayContaining([{ id: is.took, amount: "590.00" }, { id: is.advance, amount: "236.00" }, { id: is.some, amount: "50.00" }])]])
    expect([told.papers[is.took].party, told.flow.closing]).toEqual(["Market Bravo MMC", "86.00"])
    // One place of money: the transfer from the cash desk is income of the account.
    const { flow: bank } = await flow("&place=kb")
    expect([bank.placeName, bank.flow.came, bank.flow.went, bank.flow.closing]).toEqual(["AZ00kb, Kapital Bank", "486.00", "700.00", "-214.00"])
    expect((await call(moneyReport.GET(req(`${ACCOUNTING}/reports/money?from=2026-03-01&to=2026-03-31&place=gone`)))).status).toBe(404)
  })

  it("u3-D-39#037: the cash book writes itself from the documents of the cash desk", async () => {
    as("admin")
    const { book: march } = good<{ book: CashBook }>(await call(book.GET(req(`${ACCOUNTING}/cash-book?from=2026-03-01&to=2026-03-31`))))
    expect(march.days.map((day) => [day.day, day.opening, day.came, day.went, day.closing])).toEqual([["2026-03-12", "0.00", "590.00", "200.00", "390.00"], ["2026-03-16", "390.00", "0.00", "90.00", "300.00"]])
    expect(march.days.flatMap((day) => day.rows.map((row) => [row.documentId, row.way, row.number, row.party, row.accounts]))).toEqual([
      [is.took, "in", "1", "Market Bravo MMC", ["543.01"]], [is.banked, "out", "1", "AZ00kb, Kapital Bank", ["223.01"]], [is.gave, "out", "2", "Qablaşdırma Plus MMC", ["243.01"]],
    ])
    expect([march.cashier, march.accountant]).toEqual(["Aytən Məmmədova", "Nigar Səfərova"])
    // The next period begins with what this one ended with, and a period without documents has no sheet.
    const { book: may } = good<{ book: CashBook }>(await call(book.GET(req(`${ACCOUNTING}/cash-book?from=2026-05-01&to=2026-05-31`))))
    expect([may.days, may.opening, may.closing]).toEqual([[], "300.00", "300.00"])
    expect((await call(bookFile.GET(req(`${ACCOUNTING}/cash-book/export?from=2026-05-01&to=2026-05-31`)))).body.code).toBe("CASH_BOOK_EMPTY")
  })

  it("u3-D-40#037: a sheet for every day, twice, with the sums as the book writes them", async () => {
    as("admin")
    const text = await words(bookFile.GET(req(`${ACCOUNTING}/cash-book/export?from=2026-03-01&to=2026-03-31&lang=az`)))
    const times = (what: string) => text.split(what).length - 1
    for (const day of ["12 mart 2026 üçün kassa", "16 mart 2026 üçün kassa"]) expect(times(day)).toBe(2)
    for (const word of ["Günün əvvəlinə qalıq", "Qəbul olunub Market Bravo MMC", "Verilib Qablaşdırma Plus MMC", "Cəmi gün ərzində", "Günün sonuna qalıq", "Kassir", "Mühasib", "bir mədaxil və bir məxaric"]) expect(text).toContain(word)
    for (const sum of ["590=00", "200=00", "390=00", "90=00", "300=00"]) expect(times(sum)).toBeGreaterThanOrEqual(2)
  })

  it("u3-D-41#037: the orders of the cash desk print from their documents", async () => {
    as("admin")
    const print = (kind: string, id: string, lang = "az") => order.GET(req(`${ACCOUNTING}/payments/${kind}/${id}/print/export?lang=${lang}`), ctx({ kind, id }))
    const into = await words(print("cash_in", is.took))
    for (const word of ["Kassa mədaxil orderi № 1, 12 mart 2026", "Kassa mədaxil orderinə qəbz", "Market Bravo MMC", "221.01", "543.01", "590=00", "Beş yüz doxsan manat 00 qəpik", "Aytən Məmmədova"]) expect(into).toContain(word)
    const out = await words(print("cash_out", is.gave))
    for (const word of ["Kassa məxaric orderi № 2, 16 mart 2026", "Qablaşdırma Plus MMC", "243.01", "90=00", "Rauf Əliyev"]) expect(out).toContain(word)
    // The bank gives its own papers: there is no sheet of a payment by the bank.
    expect((await call(print("bank_in", is.advance))).body.code).toBe("PRINT_FORM_NONE")
  })

  it("u3-D-42#037: a sheet speaks the language chosen for the paper, whatever the screen speaks", async () => {
    as("admin")
    const ru = await words(order.GET(req(`${ACCOUNTING}/payments/cash_in/${is.took}/print/export?lang=ru`), ctx({ kind: "cash_in", id: is.took })))
    for (const word of ["Приходный кассовый ордер № 1 от 12 марта 2026", "Квитанция к приходному кассовому ордеру", "Пятьсот девяносто manat 00 qəpik"]) expect(ru).toContain(word)
    expect(ru).not.toContain("Kassa mədaxil")
    expect(await words(bookFile.GET(req(`${ACCOUNTING}/cash-book/export?from=2026-03-01&to=2026-03-31&lang=ru`)))).toContain("Касса за 12 марта 2026")
    expect((await call(order.GET(req(`${ACCOUNTING}/payments/cash_in/${is.took}/print/export?lang=en`), ctx({ kind: "cash_in", id: is.took })))).status).toBe(400)
  })

  const note = (kind: string, id: string, lang = "az") => goods.GET(req(`${WAREHOUSE}/documents/${kind}/${id}/print/export?lang=${lang}`), ctx({ kind, id }))
  it("u2-B-901#037: the notes of a receipt and of a sale, with both sides, the VAT and the sum in words", async () => {
    as("admin")
    const sale = await words(note("sale", is.march, "ru"))
    for (const word of ["Расходная накладная № 2 от 10 марта 2026", "Поставщик", "LD TEST MMC", "Покупатель", "Kafe Nar MMC", "Qəhvə & çay", "Мест", "Итого", "Сумма НДС", "18,00", "Всего наименований 1, на сумму 118,00", "Сто восемнадцать manat 00 qəpik", "Отпустил", "Получил"]) expect(sale).toContain(word)
    const receipt = await words(note("receipt", is.bought))
    for (const word of ["Mədaxil qaiməsi № 2, 3 mart 2026", "Kofe İdxal MMC", "ƏDV məbləği", "180,00", "Min yüz səksən manat 00 qəpik"]) expect(receipt).toContain(word)
    // Whoever sees no sums prints the goods and the quantities.
    as("storekeeper")
    const bare = await words(note("receipt", is.bought))
    expect([bare.includes("Qəhvə & çay"), bare.includes("180,00"), bare.includes("manat")]).toEqual([true, false, false])
  })

  it("u4-D-1.1#037: «Печать» is a command of the documents that have a sheet, and of no other", async () => {
    as("admin")
    const moved = await invoice("transfer", "", "", "2026-03-30T10:00:00", "1", { counterpartyId: null, contractId: null, toWarehouseId: "shop", lines: [{ itemId: "goods", quantity: "1" }] })
    expect((await call(note("transfer", moved.id))).body.code).toBe("PRINT_FORM_NONE")
    const { forms: offered, last } = good<{ forms: string[]; last: Record<string, PrintedLast> }>(await call(forms.GET(req(`${ACCOUNTING}/print-forms`))))
    expect(offered).toEqual(["cashIn", "cashOut", "receipt", "sale"])
    expect(Object.fromEntries(Object.entries(last).map(([form, one]) => [form, one.id]))).toEqual({ cashIn: is.took, cashOut: is.gave, receipt: is.bought, sale: is.april })
  })

  it("another company sees none of it, and a profile without sums is refused", async () => {
    as("admin", OTHER)
    expect((await turnover("customer")).parties).toEqual([])
    expect((await flow()).flow.flow.items).toEqual([])
    expect((await call(order.GET(req(`${ACCOUNTING}/payments/cash_in/${is.took}/print/export`), ctx({ kind: "cash_in", id: is.took })))).status).toBe(404)
    expect((await call(note("sale", is.march))).status).toBe(404)
    as("storekeeper")
    for (const res of [debts.GET(req(`${ACCOUNTING}/reports/debts`)), moneyReport.GET(req(`${ACCOUNTING}/reports/money`)), book.GET(req(`${ACCOUNTING}/cash-book`)), debtsFile.GET(req(`${ACCOUNTING}/reports/debts/export`))]) expect((await call(res)).status).toBe(403)
  })
})

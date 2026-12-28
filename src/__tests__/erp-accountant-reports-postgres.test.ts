/**
 * The reports of the accountant and the stock reports with their sums on a real Postgres (ERP card 028; rules D-7.1–
 * D-7.11, B-802, B-804, B-806, B-807): one month of a small company counted by hand and read back by every report. The
 * application connects as a role without SUPERUSER and BYPASSRLS; the tables are made by the migrations; the real routes
 * run under the real requireAuth.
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
import { columnsOf, type ReportRow, type ReportSettings, type SavedSettings } from "@/lib/erp/ledger-reports"
import type { LedgerReportData } from "@/lib/erp/ledger-reports-store"
import type { JournalPage } from "@/lib/erp/journal-store"
import type { StockReportData } from "@/lib/erp/report-sheet"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_reports_${process.pid}_${Date.now()}`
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
const OPERATIONS = `${ACCOUNTING}/operations`
const ORG = "erp-reports-tenant"
const OTHER = "erp-reports-other"
/** A tenant of its own for the goods below zero: its stock may go there. */
const MINUS = "erp-reports-minus"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_payment_lines", "erp_vat_offset_lines", "erp_opening_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
  "erp_report_settings",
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
  "20270326090000_erp_document_entries", "20270327090000_erp_manual_operations", "20270328090000_erp_report_settings",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]

interface Doc { id: string; number: string; date: string; state: string; updatedAt: string }

describe.skipIf(!databaseUrl)("the reports of the accountant on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let start!: typeof import("@/app/api/v1/accounting/cost/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let opening!: typeof import("@/app/api/v1/accounting/reports/route")
  let reports!: typeof import("@/app/api/v1/accounting/reports/[report]/route")
  let reportFile!: typeof import("@/app/api/v1/accounting/reports/[report]/export/route")
  let saving!: typeof import("@/app/api/v1/accounting/reports/settings/route")
  let removing!: typeof import("@/app/api/v1/accounting/reports/settings/[id]/route")
  let journal!: typeof import("@/app/api/v1/accounting/entries/route")
  let stock!: typeof import("@/app/api/v1/warehouse/reports/[report]/route")
  let stockFile!: typeof import("@/app/api/v1/warehouse/reports/[report]/export/route")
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
  const at = (day: string) => `${day}T10:00:00`
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  // Documents
  const posted = async (kind: string, day: string, lines: object[], more: object = {}): Promise<Doc> => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", ...(kind === "opening" ? {} : { warehouseId: "main" }), date: at(day), lines, post: true, ...more,
  }), ctx({ kind })))).document
  const byHand = async (day: string, lines: object[], more: object = {}) => good<{ operation: { id: string; number: string } }>(await call(operations.POST(req(OPERATIONS, "POST", { legalEntityId: "ld", date: at(day), lines, ...more })))).operation
  const newItem = (id: string, name: string, organizationId = ORG) => rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId, id, name, unit: "ədəd", erpKind: "goods", price: 10 } }))
  const agreed = async (id: string, kind: "supplier" | "customer", legalEntityId = "ld") =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId, counterpartyId: id, number: "1", date: "2026-01-01" })))).contract.id
  const party = async (id: string, name: string, kind: "supplier" | "customer") => {
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } }))
    return agreed(id, kind)
  }

  // Reports
  const FEBRUARY = { from: "2026-02-01", to: "2026-02-28", organization: "ld" }
  type Asked = Partial<ReportSettings>
  const query = (settings: Asked, period: Record<string, string> = FEBRUARY) => new URLSearchParams({ ...period, settings: JSON.stringify(settings) }).toString()
  const asked = (report: string, settings: Asked = {}, period?: Record<string, string>) => call(reports.GET(req(`${ACCOUNTING}/reports/${report}?${query(settings, period)}`), ctx({ report })))
  const report = async (kind: string, settings: Asked = {}, period?: Record<string, string>) => good<{ report: LedgerReportData }>(await asked(kind, settings, period)).report
  /** The six columns of a row as numbers; an empty one — null. */
  const six = (columns: object) => Object.values(columns).map((one) => (one === "" ? null : Number(one)))
  const line = (row: ReportRow) => six(columnsOf(row.kind, row.money))
  const pieces = (row: ReportRow) => (row.pieces ? six(columnsOf(row.kind, row.pieces, 3)) : null)
  const flat = (all: readonly ReportRow[]): ReportRow[] => all.flatMap((row) => [row, ...flat(row.children)])
  const nameOf = (row: { subject: ReportRow["subject"] }) => (row.subject.type === "account" ? row.subject.code : row.subject.about?.document?.id ?? row.subject.about?.text ?? "")
  const named = (all: readonly ReportRow[]) => Object.fromEntries(flat(all).map((row) => [nameOf(row), line(row)]))
  const stockReport = async (kind: string, params: Record<string, string>) => good<{ report: StockReportData }>(await call(stock.GET(req(`${WAREHOUSE}/reports/${kind}?${new URLSearchParams(params)}`), ctx({ report: kind })))).report
  const sheetOf = async (res: Promise<Response>) => {
    const answer = await res
    expect(answer.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await answer.arrayBuffer())
    const found: unknown[][] = []
    workbook.worksheets[0].eachRow((row) => { found.push(Array.from(row.values as unknown[], (value) => value ?? "").slice(1)) })
    return found
  }

  /** The documents of the month, by what they are. */
  const made: Record<string, Doc> = {}
  let paid = { id: "", number: "" }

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
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    start = await import("@/app/api/v1/accounting/cost/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    opening = await import("@/app/api/v1/accounting/reports/route")
    reports = await import("@/app/api/v1/accounting/reports/[report]/route")
    reportFile = await import("@/app/api/v1/accounting/reports/[report]/export/route")
    saving = await import("@/app/api/v1/accounting/reports/settings/route")
    removing = await import("@/app/api/v1/accounting/reports/settings/[id]/route")
    journal = await import("@/app/api/v1/accounting/entries/route")
    stock = await import("@/app/api/v1/warehouse/reports/[report]/route")
    stockFile = await import("@/app/api/v1/warehouse/reports/[report]/export/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, MINUS]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "second" : `${id}-second`, code: "00-000002", name: "İkinci anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const [organizationId, id, prefix] of [[ORG, "ld", "LD"], [ORG, "ld2", "L2"], [OTHER, "other-firm", "OT"], [MINUS, "minus-firm", "MN"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId, id, shortName: id, name: `${prefix} TEST MMC`, prefix } })
      }
      for (const who of ["storekeeper", "sales", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    as("admin")
    good(await call(start.PUT(req(`${ACCOUNTING}/cost`, "PUT", { from: "2026-01-01" }))))
    await newItem("tea", "Çay")
    await newItem("coffee", "Qəhvə")
    await newItem("sugar", "Şəkər")
    const contract = await party("supplier", "Çay Evi MMC", "supplier")
    await party("roaster", "Qəhvə Evi MMC", "supplier")
    await party("customer", "Alıcı MMC", "customer")
    const of = (itemId: string, quantity: string, price?: string) => ({ itemId, quantity, ...(price ? { price, vatRate: "18" } : {}) })
    // January: ten teas for 1000 and 180 of VAT. All the rest is February.
    made.january = await posted("receipt", "2026-01-05", [of("tea", "10", "100")], { counterpartyId: "supplier" })
    made.coffee = await posted("receipt", "2026-02-03", [of("coffee", "5", "40")], { counterpartyId: "roaster" })
    made.moved = await posted("transfer", "2026-02-05", [of("tea", "3")], { toWarehouseId: "second" })
    made.sold = await posted("sale", "2026-02-10", [of("tea", "4", "150")], { counterpartyId: "customer" })
    paid = await byHand("2026-02-12", [{ debit: "531.01", credit: "223.01", amount: "500", debitAbout: [{ kind: "counterparties", id: "supplier" }, { kind: "contracts", id: contract }], content: "Ödəniş" }], { content: "Bank" })
    // Written for two coffees and corrected to three: the books hold a storno and a new version, the reports — one receipt.
    const first = await posted("receipt", "2026-02-15", [of("coffee", "2", "40")], { counterpartyId: "roaster" })
    made.corrected = good<{ document: Doc }>(await call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${first.id}`, "PATCH", {
      comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: "roaster", date: first.date, lines: [of("coffee", "3", "40")], post: true, updatedAt: first.updatedAt,
    }), ctx({ kind: "receipt", id: first.id })))).document
    made.lost = await posted("writeoff", "2026-02-20", [of("tea", "1")])
    // Another organization of the company, and a day after the period.
    await agreed("supplier", "supplier", "ld2")
    await posted("receipt", "2026-02-07", [of("sugar", "1", "10")], { counterpartyId: "supplier", legalEntityId: "ld2" })
    await byHand("2026-03-02", [{ debit: "731.10", credit: "223.01", amount: "20" }])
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

  /** February of LD TEST MMC, counted by hand: opening debit and credit, the turnovers, closing debit and credit. */
  const SHEET = {
    "2": [1180, null, 1493.6, 1300, 1373.6, null], "20": [1000, null, 620, 800, 820, null], "205": [1000, null, 620, 800, 820, null], "205.01": [1000, null, 620, 800, 820, null],
    "21": [null, null, 816, null, 816, null], "211": [null, null, 816, null, 816, null], "211.01": [null, null, 816, null, 816, null],
    "22": [null, null, null, 500, -500, null], "223": [null, null, null, 500, -500, null], "223.01": [null, null, null, 500, -500, null],
    "24": [180, null, 57.6, null, 237.6, null], "241": [180, null, 57.6, null, 237.6, null], "241.03": [180, null, 57.6, null, 237.6, null],
    "5": [null, 1180, 500, 485.6, null, 1165.6], "52": [null, null, null, 108, null, 108], "521": [null, null, null, 108, null, 108], "521.02": [null, null, null, 108, null, 108],
    "53": [null, 1180, 500, 377.6, null, 1057.6], "531": [null, 1180, 500, 377.6, null, 1057.6], "531.01": [null, 1180, 500, 377.6, null, 1057.6],
    "6": [null, null, null, 708, null, 708], "60": [null, null, null, 708, null, 708], "601": [null, null, null, 708, null, 708], "601.01": [null, null, null, 708, null, 708], "601.01.1": [null, null, null, 708, null, 708],
    "7": [null, null, 500, null, 500, null], "70": [null, null, 400, null, 400, null], "701": [null, null, 400, null, 400, null], "701.01": [null, null, 400, null, 400, null],
    "73": [null, null, 100, null, 100, null], "731": [null, null, 100, null, 100, null], "731.09": [null, null, 100, null, 100, null],
  }

  it("u4-D-7.1: five standard reports, each formed for whoever reads the books and for nobody else; another company sees nothing of it", async () => {
    const all: [string, Asked][] = [["balance", {}], ["account", { account: "205.01" }], ["card", { account: "205.01" }], ["analysis", { account: "205.01" }], ["subkonto", { about: "items" }]]
    for (const [who, status] of [["accountant", 200], ["chief", 200], ["viewer", 200], ["storekeeper", 403], ["sales", 403]] as const) {
      as(who)
      for (const [kind, settings] of all) expect((await asked(kind, settings)).status, `${who} ${kind}`).toBe(status)
    }
    as("accountant")
    expect((await asked("ledger")).body).toMatchObject({ code: "REPORT_UNKNOWN" })
    as("admin", OTHER)
    const everywhere = { from: "2026-01-01", to: "2026-12-31" }
    expect((await report("balance", {}, everywhere)).table!.rows).toEqual([])
    expect((await report("card", { account: "205.01" }, everywhere)).card!.rows).toEqual([])
    expect((await asked("balance", {}, FEBRUARY)).body.code).toBe("LEGAL_ENTITY_NOT_FOUND")
  })

  it("u4-D-7.2: the head asks a period, an organization and, where the report is of an account, the account; what is wrong there is refused by name", async () => {
    as("accountant")
    const opens = good<{ today: string; accounts: { code: string }[]; saved: SavedSettings[]; maySave: boolean; costFrom: string }>(await call(opening.GET(req(`${ACCOUNTING}/reports`))))
    expect([opens.today, opens.maySave, opens.costFrom]).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), true, "2026-01-01"])
    expect(opens.accounts.filter((one) => one.code.startsWith("531")).map((one) => one.code)).toContain("531.01")
    expect((await asked("balance", {}, { from: "2026-02-30", to: "2026-03-01" })).body.code).toBe("REPORT_PERIOD")
    expect((await asked("balance", {}, { from: "2026-03-01", to: "2026-02-01" })).body.code).toBe("REPORT_PERIOD")
    for (const kind of ["account", "card", "analysis"]) for (const account of ["", "999.99"]) expect((await asked(kind, { account })).body.code, `${kind} ${account}`).toBe("REPORT_ACCOUNT")
    expect((await asked("subkonto", { about: "nothing" })).body.code).toBe("REPORT_SUBKONTO")
    // Without an organization the report is of all of them.
    const [one, all] = [await report("balance"), await report("balance", {}, { from: FEBRUARY.from, to: FEBRUARY.to })]
    expect([one.organization, all.organization]).toEqual(["LD TEST MMC", ""])
    expect([named(one.table!.rows)["205.01"][2], named(all.table!.rows)["205.01"][2]]).toEqual([620, 630])
  })

  it("u4-D-7.3: «Оборотно-сальдовая ведомость» — every account and section that stood or moved, by its code; an active one stands in the debit even below zero; the debit of «Итого» is its credit", async () => {
    as("accountant")
    const { rows: all, total } = (await report("balance")).table!
    expect(named(all)).toEqual(SHEET)
    expect(all.map(nameOf)).toEqual(["2", "5", "6", "7"])
    expect(flat(all).map(nameOf)).toEqual([...flat(all).map(nameOf)].sort())
    expect(six(total.money)).toEqual([1180, 1180, 2493.6, 2493.6, 1873.6, 1873.6])
    // The next day opens with what the month closed with; the correction of the receipt shows one version.
    const march = (await report("balance", {}, { ...FEBRUARY, from: "2026-03-01", to: "2026-03-01" })).table!
    expect(Object.fromEntries(Object.entries(named(march.rows)).map(([code, [debit, credit]]) => [code, [debit, credit]]))).toEqual(Object.fromEntries(Object.entries(SHEET).map(([code, columns]) => [code, columns.slice(4)])))
    const sheet = await sheetOf(reportFile.GET(req(`${ACCOUNTING}/reports/balance/export?${query({})}`), ctx({ report: "balance" })))
    expect(sheet[0]).toEqual(["Hesab", "Dövrün əvvəlinə saldo: Debet", "Dövrün əvvəlinə saldo: Kredit", "Dövr üzrə dövriyyələr: Debet", "Dövr üzrə dövriyyələr: Kredit", "Dövrün sonuna saldo: Debet", "Dövrün sonuna saldo: Kredit"])
    expect(sheet.at(-1)).toEqual(["Cəmi", 1180, 1180, 2493.6, 2493.6, 1873.6, 1873.6])
  })

  it("u4-D-7.4: «Оборотно-сальдовая ведомость по счету» — goods in sums and quantities, the same as the books of the cost and of the warehouses; debts by the counterparty and its contract", async () => {
    as("accountant")
    const { rows: [goods], total } = (await report("account", { account: "205.01" })).table!
    expect([line(goods), pieces(goods)]).toEqual([SHEET["205.01"], [10, null, 11, 8, 13, null]])
    expect(goods.children.map((row) => [nameOf(row), line(row), pieces(row), row.unit])).toEqual([
      ["Çay", [1000, null, 300, 800, 500, null], [10, null, 3, 8, 5, null], "ədəd"], ["Qəhvə", [null, null, 320, null, 320, null], [null, null, 8, null, 8, null], "ədəd"],
    ])
    expect([six(total.money), six(total.pieces!)]).toEqual([SHEET["205.01"], [10, null, 11, 8, 13, null]])
    const [books] = await rows<{ stock: string; cost: string; amount: string }>(`SELECT (SELECT SUM(quantity) FROM wh_balances WHERE "legalEntityId" = 'ld')::text AS stock, SUM(quantity)::text AS cost, SUM(amount)::text AS amount FROM wh_value_balances WHERE "legalEntityId" = 'ld'`)
    expect([books.stock, books.cost, books.amount].map(Number)).toEqual([13, 13, 820])
    const [debts] = (await report("account", { account: "531.01" })).table!.rows
    expect(debts.pieces).toBeNull()
    expect(debts.children.map((row) => [nameOf(row), line(row), row.children.map((under) => [nameOf(under), line(under)])])).toEqual([
      ["Çay Evi MMC", [null, 1180, 500, null, null, 680], [["1, 01.01.2026", [null, 1180, 500, null, null, 680]]]],
      ["Qəhvə Evi MMC", [null, null, null, 377.6, null, 377.6], [["1, 01.01.2026", [null, null, null, 377.6, null, 377.6]]]],
    ])
    // Asked of 531 the subaccounts stand under it; a batch tells the goods apart when it is asked for.
    expect((await report("account", { account: "531" })).table!.rows[0].children.map(nameOf)).toEqual(["531.01"])
    const [batches] = (await report("account", { account: "205.01", group: ["items", "batches"] })).table!.rows
    expect(batches.children[1].children.map((row) => [nameOf(row), line(row)[4]])).toEqual([[made.coffee.id, 200], [made.corrected.id, 120]])
  })

  it("u4-D-7.5: «Карточка счета» — the opening balance, the entries of the account in their order with both sides and the balance after each; goods in quantities too", async () => {
    as("accountant")
    const { card } = await report("card", { account: "531.01" })
    expect([card!.kind, Number(card!.money.opening), card!.pieces]).toEqual(["P", -1180, null])
    expect(card!.rows.map((row) => [row.documentId, row.on, row.debit.code, row.credit.code, Number(row.amount), Number(row.balance), row.content])).toEqual([
      [made.coffee.id, "credit", "205.01", "531.01", 200, -1380, ""], [made.coffee.id, "credit", "241.03", "531.01", 36, -1416, ""], [paid.id, "debit", "531.01", "223.01", 500, -916, "Ödəniş"],
      [made.corrected.id, "credit", "205.01", "531.01", 120, -1036, ""], [made.corrected.id, "credit", "241.03", "531.01", 21.6, -1057.6, ""],
    ])
    expect(card!.rows[0].credit.about.map((one) => one.text)).toEqual(["Qəhvə Evi MMC", "1, 01.01.2026", made.coffee.number])
    expect(card!.rows[0].debit.about.map((one) => one.kind)).toEqual(["items", "batches"])
    const goods = (await report("card", { account: "205.01" })).card!
    expect([goods.kind, goods.pieces!.opening, goods.pieces!.closing, goods.unit]).toEqual(["A", "10.000", "13.000", "ədəd"])
    // A transfer is a move inside the account: both turnovers, the same balance.
    expect(goods.rows.map((row) => [row.documentId, row.on, Number(row.amount), Number(row.pieces), Number(row.balance), Number(row.balancePieces)])).toEqual([
      [made.coffee.id, "debit", 200, 5, 1200, 15], [made.moved.id, "both", 300, 3, 1200, 15], [made.sold.id, "credit", 400, 4, 800, 11], [made.corrected.id, "debit", 120, 3, 920, 14], [made.lost.id, "credit", 100, 1, 820, 13],
    ])
    expect(Number(goods.money.closing)).toBe(820)
    const sheet = await sheetOf(reportFile.GET(req(`${ACCOUNTING}/reports/card/export?${query({ account: "531.01" })}`), ctx({ report: "card" })))
    expect(sheet[0]).toEqual(["Dövr", "Sənəd", "Analitika Dt", "Analitika Kt", "Debet: Hesab", "Debet: Məbləğ", "Kredit: Hesab", "Kredit: Məbləğ", expect.anything(), "Cari saldo: Məbləğ"])
    expect(sheet[1].at(-1)).toBe(1180)
  })

  it("u4-D-7.6: «Анализ счета» — the opening balance, the accounts on the other side with what came and what went, the turnover, the closing balance; by the analytics when it is asked for", async () => {
    as("accountant")
    const [row] = (await report("analysis", { account: "205.01", group: [] })).analysis!
    const corr = (one: typeof row) => one.corr.map(({ code, debit, credit }) => [code, Number(debit), Number(credit)])
    expect([Number(row.money.opening), corr(row), Number(row.money.debit), Number(row.money.credit), Number(row.money.closing)]).toEqual([1000, [["205", 300, 300], ["531", 320, 0], ["701", 0, 400], ["731", 0, 100]], 620, 800, 820])
    const [fine] = (await report("analysis", { account: "205.01", group: [], corrBySubaccounts: true })).analysis!
    expect(fine.corr.map((one) => one.code)).toEqual(["205.01", "531.01", "701.01", "731.09"])
    const [debts] = (await report("analysis", { account: "531.01" })).analysis!
    expect(debts.children.map((one) => [nameOf(one), Number(one.money.opening), corr(one), Number(one.money.closing)])).toEqual([
      ["Çay Evi MMC", -1180, [["223", 500, 0]], -680], ["Qəhvə Evi MMC", 0, [["205", 0, 320], ["241", 0, 57.6]], -377.6],
    ])
    const sheet = await sheetOf(reportFile.GET(req(`${ACCOUNTING}/reports/analysis/export?${query({ account: "205.01", group: [] })}`), ctx({ report: "analysis" })))
    expect(sheet.map((cells) => cells[1])).toEqual(["Müxabir hesab", "İlkin saldo", expect.stringMatching(/^205/), expect.stringMatching(/^531/), expect.stringMatching(/^701/), expect.stringMatching(/^731/), "Dövriyyə", "Son saldo"])
  })

  it("u4-D-7.7: «Анализ субконто» — a value of the analytics and under it every account it was met on; what stands there without it is named too", async () => {
    as("accountant")
    const parties = (await report("subkonto", { about: "counterparties" })).table!
    const supplier = parties.rows.find((row) => nameOf(row) === "Çay Evi MMC")!
    expect(supplier.children.map((row) => [nameOf(row), line(row)])).toEqual([["241.03", [180, null, null, null, 180, null]], ["531.01", [null, 1180, 500, null, null, 680]]])
    expect(line(supplier)).toEqual([null, 1000, 500, null, null, 500])
    expect(parties.rows.find((row) => nameOf(row) === "Alıcı MMC")!.children.map(nameOf)).toContain("211.01")
    const items = (await report("subkonto", { about: "items" })).table!
    const tea = items.rows.find((row) => nameOf(row) === "Çay")!
    expect(tea.children.filter((row) => nameOf(row) === "205.01").map((row) => [line(row), pieces(row)])).toEqual([[[1000, null, 300, 800, 500, null], [10, null, 3, 8, 5, null]]])
    const contract = (await report("subkonto", { about: "contracts" })).table!.rows
    expect(contract.every((row) => row.children.length > 0)).toBe(true)
    const blank = await byHand("2026-05-04", [{ debit: "531.01", credit: "223.01", amount: "7" }])
    const may = (await report("subkonto", { about: "counterparties" }, { ...FEBRUARY, from: "2026-05-01", to: "2026-05-31" })).table!.rows
    expect([nameOf(may.at(-1)!), line(may.at(-1)!)[2], blank.id !== ""]).toEqual(["", 7, true])
  })

  it("u4-D-7.8: what a sum of «Оборотно-сальдовая ведомость» is made of is the same in «ОСВ по счету», «Карточка счета» and «Анализ счета» of that account and period", async () => {
    as("viewer")
    const sheet = flat((await report("balance")).table!.rows)
    for (const row of sheet) {
      const account = nameOf(row)
      const [sheetOf1, card, analysis] = [(await report("account", { account })).table!.rows[0], (await report("card", { account })).card!, (await report("analysis", { account })).analysis![0]]
      for (const money of [sheetOf1.money, card.money, analysis.money]) expect(money, account).toEqual(row.money)
    }
    // From a value of the sheet by the account — the card of that value alone.
    const [tea] = (await report("account", { account: "205.01" })).table!.rows[0].children
    const card = (await report("card", { account: "205.01", filters: [{ field: "items", op: "equal", values: [{ id: "tea", text: "Çay" }] }] })).card!
    expect([card.money, card.pieces]).toEqual([tea.money, tea.pieces])
    expect(card.rows.map((row) => row.documentId)).toEqual([made.moved.id, made.sold.id, made.lost.id])
  })

  it("u4-D-7.8a: a row of «Карточка счета» names its document, and the document opens", async () => {
    as("admin")
    const { card } = await report("card", { account: "531.01" })
    const [received, byBank] = [card!.rows[0], card!.rows[2]]
    expect(received.document).toEqual({ id: made.coffee.id, kind: "receipt", number: made.coffee.number, date: "2026-02-03T10:00:00" })
    const opened = good<{ document: Doc }>(await call(document.GET(req(`${WAREHOUSE}/documents/receipt/${received.document.id}`), ctx({ kind: received.document.kind, id: received.document.id })))).document
    expect(opened.number).toBe(received.document.number)
    expect([byBank.document.kind, byBank.document.id, byBank.reversal]).toEqual(["operation", paid.id, false])
  })

  it("u4-D-7.9: «Группировка», «Отбор», «Показатели» change the report; the settings are kept under a name, chosen again, replaced and taken away", async () => {
    as("accountant")
    const top = (await report("balance", { bySubaccounts: false, detail: [{ account: "531", group: ["counterparties"] }] })).table!
    expect(flat(top.rows).some((row) => nameOf(row).includes("."))).toBe(false)
    expect(flat(top.rows).find((row) => nameOf(row) === "531")!.children.map((row) => [nameOf(row), line(row)[5]])).toEqual([["Çay Evi MMC", 680], ["Qəhvə Evi MMC", 377.6]])
    const tea = { id: "tea", text: "Çay" }
    const shown = async (settings: Asked) => (await report("account", { account: "205.01", ...settings })).table!.rows.flatMap((row) => row.children.map(nameOf))
    expect(await shown({ filters: [{ field: "items", op: "equal", values: [tea] }] })).toEqual(["Çay"])
    expect(await shown({ filters: [{ field: "items", op: "notEqual", values: [tea] }] })).toEqual(["Qəhvə"])
    expect(await shown({ filters: [{ field: "items", op: "inList", values: [tea, { id: "coffee", text: "" }] }] })).toEqual(["Çay", "Qəhvə"])
    expect(await shown({ filters: [{ field: "items", op: "notInList", values: [tea, { id: "coffee", text: "" }] }] })).toEqual([])
    expect((await report("account", { account: "205.01", measures: ["amount"] })).table!.total.pieces).toBeNull()
    expect(await shown({ order: "sum", group: ["batches"] })).toEqual([made.january.id, made.coffee.id, made.corrected.id])

    const keep = (name: string, settings: Asked) => call(saving.POST(req(`${ACCOUNTING}/reports/settings`, "POST", { report: "account", name, settings })))
    const saved = async () => good<{ saved: SavedSettings[]; maySave: boolean }>(await call(opening.GET(req(`${ACCOUNTING}/reports`))))
    const first = good<{ saved: SavedSettings }>(await keep("  Çay  ", { account: "205.01", filters: [{ field: "items", op: "equal", values: [tea] }] })).saved
    expect(first).toMatchObject({ report: "account", name: "Çay", authorName: "accountant", mine: true })
    expect(await shown(first.settings)).toEqual(["Çay"])
    const again = good<{ saved: SavedSettings }>(await keep("Çay", { account: "205.01", group: ["batches"] })).saved
    expect([again.id, again.settings.group, (await saved()).saved.length]).toEqual([first.id, ["batches"], 1])
    expect([(await keep("", {})).status, (await keep("x".repeat(81), {})).status, (await call(saving.POST(req(`${ACCOUNTING}/reports/settings`, "POST", { report: "account", name: "a", settings: { colour: "red" } })))).status]).toEqual([400, 400, 400])
    as("chief")
    good(await keep("Mənim", { account: "531.01" }))
    expect((await saved()).saved.map((one) => [one.name, one.mine])).toEqual([["Mənim", true], ["Çay", false]])
    const take = (id: string) => call(removing.DELETE(req(`${ACCOUNTING}/reports/settings/${id}`, "DELETE"), ctx({ id })))
    expect((await take(first.id)).status).toBe(404)
    as("viewer")
    expect([(await keep("Baxış", {})).status, (await saved()).maySave, (await saved()).saved.length]).toEqual([403, false, 2])
    as("admin", OTHER)
    expect([(await saved()).saved, (await take(first.id)).status]).toEqual([[], 404])
    as("admin")
    expect((await take(first.id)).status).toBe(200)
    expect((await saved()).saved.map((one) => one.name)).toEqual(["Mənim"])
  })

  it("u4-D-7.11: «Журнал проводок» — the entries of every document with their number in it, both sides, the sum and the content; one version of a corrected document; «Найти…» looks through all of it", async () => {
    as("viewer")
    const read = async (params: Record<string, string> = {}) => good<JournalPage>(await call(journal.GET(req(`${ACCOUNTING}/entries?${new URLSearchParams(params)}`))))
    const page = await read()
    const of = (id: string) => page.entries.filter((entry) => entry.documentId === id).map((entry) => [entry.n, entry.debit.code, entry.credit.code, Number(entry.amount)])
    expect(of(made.sold.id)).toEqual([[1, "701.01", "205.01", 400], [2, "211.01", "601.01.1", 708], [3, "211.01", "521.02", 108]])
    expect(of(made.corrected.id)).toEqual([[1, "205.01", "531.01", 120], [2, "241.03", "531.01", 21.6]])
    expect(page.entries.find((entry) => entry.documentId === paid.id)).toMatchObject({ n: 1, kind: "manual", content: "Ödəniş", document: { kind: "operation", number: paid.number, date: "2026-02-12T10:00:00" }, legalEntityId: "ld" })
    // The newest first, every entry of the ledger once, and the organization of each by its name.
    expect(page.entries.map((entry) => entry.date)).toEqual([...page.entries.map((entry) => entry.date)].sort().reverse())
    const [ledger] = await rows<{ sum: string }>(`SELECT SUM(amount)::text AS sum FROM acc_ledger($1, '0001-01-01', '9999-12-30')`, ORG)
    expect(page.entries.reduce((sum, entry) => sum + Math.round(Number(entry.amount) * 100), 0)).toBe(Math.round(Number(ledger.sum) * 100))
    expect([page.next, page.organizations.map((one) => one.name).sort()]).toEqual([null, ["L2 TEST MMC", "LD TEST MMC"]])
    const found = async (search: string) => [...new Set((await read({ search })).entries.map((entry) => entry.documentId))]
    expect(await found("ödəniş")).toEqual([paid.id])
    expect(await found(made.coffee.number)).toContain(made.coffee.id)
    expect(await found("qehve evi 21,60")).toEqual([made.corrected.id])
    expect(await found("701.01")).toEqual([made.sold.id])
    expect(await found("yoxdur belə söz")).toEqual([])
    expect((await call(journal.GET(req(`${ACCOUNTING}/entries?to=2026-02-31`)))).status).toBe(400)
    as("storekeeper")
    expect((await call(journal.GET(req(`${ACCOUNTING}/entries`)))).status).toBe(403)
    // A long journal comes by whole days: nothing is lost between the pages.
    as("admin", OTHER)
    for (let day = 1; day <= 28; day += 1) {
      await byHand(`2026-04-${String(day).padStart(2, "0")}`, [{ debit: "731.10", credit: "223.01", amount: String(day) }], { legalEntityId: "other-firm" })
      if (day > 12) await byHand(`2026-04-${String(day).padStart(2, "0")}`, [{ debit: "731.10", credit: "223.01", amount: "0.01" }], { legalEntityId: "other-firm" })
    }
    const seen: string[] = []
    let to: string | null = "2026-12-31"
    let pages = 0
    while (to && pages < 9) { const part: JournalPage = await read({ to }); seen.push(...part.entries.map((entry) => entry.documentId)); to = part.next; pages += 1 }
    expect([seen.length, new Set(seen).size, pages]).toEqual([44, 44, 2])
  })

  it("u2-B-804: «Движение товаров» — an item in sums over all the warehouses and over each; the warehouses together are the account", async () => {
    as("accountant")
    const moved = (await stockReport("movement", FEBRUARY)).movement!
    const four = (one: { opening: string; income: string; expense: string; closing: string } | undefined) => (one ? [one.opening, one.income, one.expense, one.closing].map(Number) : null)
    expect(moved.warehouses.map((one) => one.name)).toEqual(["Əsas anbar", "İkinci anbar"])
    expect(moved.items.map((item) => [item.itemName, item.unit, four(item.all), four(item.places.main), four(item.places.second)])).toEqual([
      ["Çay", "ədəd", [1000, 300, 800, 500], [1000, 0, 800, 200], [0, 300, 0, 300]], ["Qəhvə", "ədəd", [0, 320, 0, 320], [0, 320, 0, 320], null],
    ])
    expect([four(moved.total.all), four(moved.total.places.main), four(moved.total.places.second)]).toEqual([[1000, 620, 800, 820], [1000, 320, 800, 520], [0, 300, 0, 300]])
    expect((await stockReport("movement", { ...FEBRUARY, item: "coffee" })).movement!.items.map((item) => item.itemId)).toEqual(["coffee"])
    expect((await stockReport("movement", { ...FEBRUARY, account: "205" })).movement!.items).toHaveLength(2)
    expect((await stockReport("movement", { ...FEBRUARY, account: "201" })).movement!.items).toEqual([])
    const sheet = await sheetOf(stockFile.GET(req(`${WAREHOUSE}/reports/movement/export?${new URLSearchParams(FEBRUARY)}`), ctx({ report: "movement" })))
    expect(sheet[0].slice(0, 6)).toEqual(["Nomenklatura, Vahid", "Bütün anbarlar üzrə: Başlanğıc qalıq", "Bütün anbarlar üzrə: Mədaxil", "Bütün anbarlar üzrə: Məxaric", "Bütün anbarlar üzrə: Son qalıq", "Əsas anbar: Başlanğıc qalıq"])
    // One document, one item, two warehouses: the sum is parted by the quantities and loses no kopeck.
    as("admin")
    await newItem("salt", "Duz")
    await posted("opening", "2025-12-31", [{ itemId: "salt", quantity: "1", warehouseId: "main", cost: "5" }, { itemId: "salt", quantity: "2", warehouseId: "second", cost: "5" }], { legalEntityId: "ld2" })
    const salt = (await stockReport("movement", { from: "2025-12-01", to: "2025-12-31", item: "salt" })).movement!.items[0]
    expect([four(salt.all), four(salt.places.main), four(salt.places.second)]).toEqual([[0, 10, 0, 10], [0, 3.33, 0, 3.33], [0, 6.67, 0, 6.67]])
    for (const who of ["storekeeper", "sales"]) {
      as(who)
      expect((await call(stock.GET(req(`${WAREHOUSE}/reports/movement?${new URLSearchParams(FEBRUARY)}`), ctx({ report: "movement" })))).body.code, who).toBe("SUMS_CLOSED")
    }
    as("admin", OTHER)
    expect((await call(stock.GET(req(`${WAREHOUSE}/reports/movement?from=2026-02-01&to=2026-02-28`), ctx({ report: "movement" })))).body.code).toBe("COST_NOT_KEPT")
  })

  it("u2-B-802#028: «Остатки товаров» has the sum of every item and of the warehouse, and «Итого»; who is not shown sums gets the quantities alone", async () => {
    as("chief")
    const asked = { date: "2026-02-28", organization: "ld" }
    const held = (one: StockReportData) => one.warehouses.map((warehouse) => [warehouse.warehouseName, warehouse.amount && Number(warehouse.amount), warehouse.items.map((item) => [item.itemName, Number(item.closing), item.amount && Number(item.amount)])])
    const shown = await stockReport("stock", asked)
    expect([shown.sums, held(shown)]).toEqual([true, [["Əsas anbar", 520, [["Çay", 2, 200], ["Qəhvə", 8, 320]]], ["İkinci anbar", 300, [["Çay", 3, 300]]]]])
    const sheet = await sheetOf(stockFile.GET(req(`${WAREHOUSE}/reports/stock/export?${new URLSearchParams(asked)}`), ctx({ report: "stock" })))
    expect([sheet[0], sheet.at(-1)]).toEqual([["Anbar / Nomenklatura", "Vahid", "Miqdar", "Məbləğ"], ["Cəmi", "", "", 820]])
    as("storekeeper")
    const closed = await stockReport("stock", asked)
    expect([closed.sums, held(closed)]).toEqual([false, [["Əsas anbar", undefined, [["Çay", 2, undefined], ["Qəhvə", 8, undefined]]], ["İkinci anbar", undefined, [["Çay", 3, undefined]]]]])
  })

  it("u2-B-806#028: «Контроль отрицательных остатков» says the account: goods below zero on two accounts stand in two rows; one account is asked for with its subaccounts", async () => {
    as("admin", MINUS)
    await rls.runWithTenant(MINUS, () => prisma.erpPostingSettings.create({ data: { organizationId: MINUS, allowNegativeStock: true } }))
    await newItem("rice", "Düyü", MINUS)
    const of = (kind: string, day: string, quantity: string, warehouse: string) => posted(kind, day, [{ itemId: "rice", quantity }], { legalEntityId: "minus-firm", warehouseId: `${MINUS}-${warehouse}` })
    await of("surplus", "2026-04-10", "2", "main")
    await of("writeoff", "2026-04-20", "3", "second")
    expect((await call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { role: "stock", legalEntityId: "", groupKey: "goods", validFrom: "2026-05-01", accountCode: "205.02" })))).status).toBe(201)
    await of("writeoff", "2026-05-05", "8", "main")
    const may = { from: "2026-05-01", to: "2026-05-31" }
    const below = async (more: Record<string, string> = {}) => (await stockReport("negative", { ...may, ...more })).items.map((item) => [item.itemName, item.account, item.opening, item.expense, item.closing])
    const both = [["Düyü", "205.01", "-3.000", "0.000", "-3.000"], ["Düyü", "205.02", "0.000", "8.000", "-8.000"]]
    expect(await below()).toEqual(both)
    expect([await below({ account: "205.02" }), await below({ account: "205" }), await below({ account: "201" })]).toEqual([[both[1]], both, []])
  })

  it("u2-B-807: «Сверка» — the stock of the warehouses beside the stock the cost is kept of, item by item, only what differs when asked; the totals of the books against their lines", async () => {
    as("chief")
    const checked = async (more: Record<string, string> = {}) => (await stockReport("check", { date: "2026-02-28", organization: "ld", ...more })).check!
    const all = await checked()
    expect(all.organizations.map((one) => [one.name, one.items.map((item) => [item.itemName, item.stock, item.cost, item.differs])])).toEqual([["LD TEST MMC", [["Çay", "5.000", "5.000", false], ["Qəhvə", "8.000", "8.000", false]]]])
    expect([all.compared, all.differ, all.totals, all.book, all.accounts]).toEqual([2, 0, { quantity: 0, value: 0 }, "820.00", "820.00"])
    expect((await checked({ differing: "1" })).organizations).toEqual([])
    // Goods that came before the cost was kept have a quantity and no cost: this is what differs.
    as("admin")
    await newItem("flour", "Un")
    await posted("surplus", "2025-12-20", [{ itemId: "flour", quantity: "5" }])
    expect((await checked({ differing: "1" })).organizations.map((one) => one.items.map((item) => [item.itemName, item.stock, item.cost]))).toEqual([[["Un", "5.000", "0.000"]]])
    // An entry by hand on the account of goods moves the account and not the cost.
    await byHand("2026-02-28", [{ debit: "731.09", credit: "205.01", amount: "30" }])
    expect([(await checked()).book, (await checked()).accounts]).toEqual(["820.00", "790.00"])
    // A total that says something else than its lines is found.
    sql(scratch!.adminDb, `ALTER TABLE wh_balances DISABLE TRIGGER USER; UPDATE wh_balances SET quantity = quantity + 1 WHERE "itemId" = 'tea' AND "warehouseId" = 'main'; ALTER TABLE wh_balances ENABLE TRIGGER USER;`)
    expect((await checked()).totals).toEqual({ quantity: 1, value: 0 })
    sql(scratch!.adminDb, `ALTER TABLE wh_balances DISABLE TRIGGER USER; UPDATE wh_balances SET quantity = quantity - 1 WHERE "itemId" = 'tea' AND "warehouseId" = 'main'; ALTER TABLE wh_balances ENABLE TRIGGER USER;`)
    expect((await checked()).totals).toEqual({ quantity: 0, value: 0 })
    as("storekeeper")
    expect((await call(stock.GET(req(`${WAREHOUSE}/reports/check?date=2026-02-28`), ctx({ report: "check" })))).status).toBe(403)
  })
})

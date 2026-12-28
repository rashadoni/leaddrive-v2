/**
 * The reports of the warehouse and «Наличие e-qaimə» on a real Postgres (ERP card 019): what the book says of a day and of
 * a period, the documents without a number and their term, the number given to a posted document without a new posting,
 * the two marks. The application connects as a role without SUPERUSER and BYPASSRLS; the tables are made by the
 * migrations; the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { CONTRACTS_STAND_BY_THEMSELVES } from "./helpers/erp-contracts"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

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
const ORG = "erp-reports-tenant"
const OTHER = "erp-reports-other"
/** A company that may go below zero: the setting is there, its switch is not open yet. */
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
  "20270316090000_erp_transfer_stocktaking", "20270317090000_erp_eqaime_marks", "20270321090000_erp_access_and_account_rules", "20270323090000_erp_contracts_debt_facts",
  "20270324090000_erp_receipt_from_eqaime", "20270325090000_erp_cost_of_goods", "20270326090000_erp_document_entries",
  "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]

interface Card {
  id: string; kind: string; number: string; date: string; state: string; incomingNumber: string; incomingDate: string | null; signed: boolean; originalReceived: boolean
  eqaimeEntry: { authorName: string; at: string } | null; lines: { itemId: string; quantity: string }[]; updatedAt: string
}
interface Turnover { opening: string; income: string; expense: string; closing: string }
interface Report {
  chosen: { organization: string; warehouse: string; item: string }
  warehouses: (Turnover & { warehouseName: string; items: (Turnover & { itemId: string; itemName: string; unit: string; documents: (Turnover & { kind: string; number: string; date: string; documentId: string })[] })[] })[]
  items: { itemId: string; itemName: string; unit: string; opening: string; expense: string; closing: string }[]
}

describe.skipIf(!databaseUrl)("the reports of the warehouse on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let reports!: typeof import("@/app/api/v1/warehouse/reports/[report]/route")
  let reportFile!: typeof import("@/app/api/v1/warehouse/reports/[report]/export/route")
  let eqaime!: typeof import("@/app/api/v1/accounting/eqaime/route")
  let eqaimeFile!: typeof import("@/app/api/v1/accounting/eqaime/export/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (role: string, orgId = ORG) => {
    session.current = { user: { id: `${role}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${role}@${orgId}.example`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const card = (answer: { body: { data: { document: Card } } }) => answer.body.data.document
  const write = (kind: string, body: object) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", ...body }), ctx({ kind })))
  const rewrite = (kind: string, id: string, body: object) => call(document.PATCH(req(`${WAREHOUSE}/documents/${kind}/${id}`, "PATCH", { comment: "", ...body }), ctx({ kind, id })))
  const open = (kind: string, id: string) => call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))
  const list = (kind: string) => call(documents.GET(req(`${WAREHOUSE}/documents/${kind}`), ctx({ kind })))
  const unposting = (kind: string, id: string) => call(unpost.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/unpost`, "POST", {}), ctx({ kind, id })))
  const at = (day: string) => `${day}T10:00:00`
  /** A document of the organization, posted on a day. */
  const posted = (kind: string, day: string, lines: object[], more: object = {}) =>
    write(kind, { legalEntityId: "ld", ...(kind === "opening" ? {} : { warehouseId: "main" }), date: at(day), lines, post: true, ...more })

  let items = 0
  /** A new item of its own for a case: its stock is nobody else's. */
  const newItem = async (name = "Mal", orgId = ORG) => {
    const id = `item-${++items}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: orgId, id, name: `${name} ${items}`, unit: "ədəd", erpKind: "goods", price: 10 } }))
    return id
  }
  const formed = (report: string, query: string) => call(reports.GET(req(`${WAREHOUSE}/reports/${report}${query ? `?${query}` : ""}`), ctx({ report })))
  const report = async (kind: string, query: string): Promise<Report> => {
    const answer = await formed(kind, query)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body.data.report
  }
  /** «Склад: количество» of an item in the answer. */
  const held = (one: Report, itemId: string) => one.warehouses.flatMap((warehouse) => warehouse.items.filter((item) => item.itemId === itemId).map((item) => [warehouse.warehouseName, item.closing]))
  const figures = (row: Turnover) => [row.opening, row.income, row.expense, row.closing]
  const listed = async (query = "") => {
    const answer = await call(eqaime.GET(req(`http://localhost:3000/api/v1/accounting/eqaime${query ? `?${query}` : ""}`)))
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body.data
  }
  /** Rows of the books: what a technical pair would add to. */
  const books = (id: string) => rls.runWithTenant(ORG, async () => {
    const [row] = await prisma.$queryRawUnsafe(`SELECT (SELECT count(*) FROM erp_postings WHERE "documentId" = $1)::int AS postings, (SELECT count(*) FROM wh_stock_moves WHERE "documentId" = $1)::int AS moves`, id) as { postings: number; moves: number }[]
    return row
  })
  const sheetOf = async (res: Promise<Response>) => {
    const answer = await res
    expect(answer.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await answer.arrayBuffer())
    const rows: unknown[][] = []
    workbook.worksheets[0].eachRow((row) => { rows.push((row.values as unknown[]).slice(1)) })
    return rows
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
${CONTRACTS_STAND_BY_THEMSELVES}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    reports = await import("@/app/api/v1/warehouse/reports/[report]/route")
    reportFile = await import("@/app/api/v1/warehouse/reports/[report]/export/route")
    eqaime = await import("@/app/api/v1/accounting/eqaime/route")
    eqaimeFile = await import("@/app/api/v1/accounting/eqaime/export/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, MINUS]) {
        await prisma.organization.create({ data: {
          id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" },
          modules: { crm: true, accounting: true, warehouse: true },
        } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const [orgId, firm, place] of [[ORG, "ld", "main"], [OTHER, "other-firm", "other-main"], [MINUS, "minus-firm", "minus-main"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT" } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: place, code: "00-000001", name: "Əsas anbar" } })
        await prisma.company.create({ data: { organizationId: orgId, id: `${firm}-party`, name: "Alıcı MMC" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld2", shortName: "ld2", name: "LD2 TEST MMC", prefix: "L2" } })
      await prisma.erpWarehouse.create({ data: { organizationId: MINUS, id: "minus-second", code: "00-000002", name: "İkinci anbar" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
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

  it("u2-B-802#019: «Остатки товаров» on a date — each warehouse with its items, the unit and the quantity; the day is counted whole; a corrected document counts once", async () => {
    as("admin")
    const item = await newItem("Un")
    const received = card(await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "10" }]))
    await posted("transfer", "2026-05-05", [{ itemId: item, quantity: "4" }], { toWarehouseId: "second" })
    expect(held(await report("stock", `date=2026-04-30&item=${item}`), item)).toEqual([])
    expect(held(await report("stock", `date=2026-05-01&item=${item}`), item)).toEqual([["Əsas anbar", "10.000"]])
    expect(held(await report("stock", `date=2026-05-05&item=${item}`), item)).toEqual([["Əsas anbar", "6.000"], ["İkinci anbar", "4.000"]])
    // Corrected to 12: the storno and the new line give one stock, the same as the total of the book.
    expect((await rewrite("surplus", received.id, { legalEntityId: "ld", warehouseId: "main", date: received.date, lines: [{ itemId: item, quantity: "12" }], updatedAt: received.updatedAt })).status).toBe(200)
    const now = await report("stock", `date=2026-05-31&item=${item}`)
    expect(held(now, item)).toEqual([["Əsas anbar", "8.000"], ["İkinci anbar", "4.000"]])
    const totals = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT "warehouseId", quantity::text AS q FROM wh_balances WHERE "itemId" = $1 ORDER BY "warehouseId"`, item))
    expect(totals).toEqual([{ warehouseId: "main", q: "8.000" }, { warehouseId: "second", q: "4.000" }])
    // Every warehouse and item of the company, without the choice: the figure of the item is the same.
    expect(held(await report("stock", "date=2026-05-31"), item)).toEqual(held(now, item))
    expect(now.warehouses[0].items[0]).toMatchObject({ itemName: expect.stringMatching(/^Un/), unit: "ədəd" })
    expect(held(await report("stock", `date=2026-05-31&item=${item}&warehouse=second`), item)).toEqual([["İkinci anbar", "4.000"]])
    // What has all left has no row; a document that is not posted is not in the stock.
    const gone = await newItem()
    await posted("surplus", "2026-05-01", [{ itemId: gone, quantity: "1" }])
    await posted("writeoff", "2026-05-02", [{ itemId: gone, quantity: "1" }])
    await write("surplus", { legalEntityId: "ld", warehouseId: "main", date: at("2026-05-02"), lines: [{ itemId: gone, quantity: "5" }] })
    expect((await report("stock", `date=2026-05-31&item=${gone}`)).warehouses).toEqual([])
  })

  it("u2-B-803: «Ведомость по товарам на складах» — warehouse, item, document; before the period, in, out, after; a document's row holds the stock before and after it", async () => {
    as("admin")
    const item = await newItem("Duz")
    await posted("surplus", "2026-04-20", [{ itemId: item, quantity: "5" }])
    const came = card(await posted("receipt", "2026-05-04", [{ itemId: item, quantity: "20", price: "1" }], { counterpartyId: "ld-party" }))
    const left = card(await posted("sale", "2026-05-06", [{ itemId: item, quantity: "7", price: "2" }], { counterpartyId: "ld-party" }))
    const moved = card(await posted("transfer", "2026-05-07", [{ itemId: item, quantity: "3" }], { toWarehouseId: "second" }))
    await posted("writeoff", "2026-05-12", [{ itemId: item, quantity: "1" }])
    const asked = `from=2026-05-04&to=2026-05-10&item=${item}`
    const { warehouses } = await report("turnover", `${asked}&detail=1`)
    expect(warehouses.map((one) => [one.warehouseName, ...figures(one)])).toEqual([
      ["Əsas anbar", "5.000", "20.000", "10.000", "15.000"], ["İkinci anbar", "0.000", "3.000", "0.000", "3.000"],
    ])
    const [row] = warehouses[0].items
    expect(figures(row)).toEqual(["5.000", "20.000", "10.000", "15.000"])
    expect(row.documents.map((one) => [one.kind, one.number, one.date, ...figures(one)])).toEqual([
      ["receipt", came.number, "2026-05-04T10:00:00", "5.000", "20.000", "0.000", "25.000"],
      ["sale", left.number, "2026-05-06T10:00:00", "25.000", "0.000", "7.000", "18.000"],
      ["transfer", moved.number, "2026-05-07T10:00:00", "18.000", "0.000", "3.000", "15.000"],
    ])
    expect(warehouses[1].items[0].documents.map((one) => [one.kind, ...figures(one)])).toEqual([["transfer", "0.000", "3.000", "0.000", "3.000"]])
    // Without «Детализация до регистратора» the figures are the same and no document stands under them.
    const short = (await report("turnover", asked)).warehouses
    expect(short.map(figures)).toEqual(warehouses.map(figures))
    expect(short.flatMap((one) => one.items.flatMap((two) => two.documents))).toEqual([])
    // A document whose posting was undone leaves the statement.
    expect((await unposting("sale", left.id)).status).toBe(200)
    expect((await report("turnover", `${asked}&detail=1&warehouse=main`)).warehouses[0].items[0].documents.map((one) => one.kind)).toEqual(["receipt", "transfer"])
  })

  it("u2-B-801: every report asks a period or a date and an organization, opens with the period the program opens it with, and names what was chosen", async () => {
    as("admin")
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T08:00:00Z") })
    try {
      expect((await formed("stock", "")).body.data).toEqual({ period: { from: null, to: "2026-12-23" } })
      expect((await formed("turnover", "")).body.data).toEqual({ period: { from: "2026-12-21", to: "2026-12-27" } })
      expect((await formed("negative", "")).body.data).toEqual({ period: { from: "2026-12-01", to: "2026-12-31" } })
    } finally {
      vi.useRealTimers()
    }
    const item = await newItem()
    await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "2" }])
    await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "3" }], { legalEntityId: "ld2" })
    expect(held(await report("stock", `date=2026-05-01&item=${item}`), item)).toEqual([["Əsas anbar", "5.000"]])
    const one = await report("stock", `date=2026-05-01&item=${item}&organization=ld2&warehouse=main`)
    expect(held(one, item)).toEqual([["Əsas anbar", "3.000"]])
    expect(one.chosen).toEqual({ organization: "LD2 TEST MMC", warehouse: "Əsas anbar", item: expect.stringMatching(/^Mal/) })
    for (const [kind, query] of [["stock", "date=2026-02-30"], ["turnover", "from=2026-05-10&to=2026-05-01"], ["negative", "to=2026-05-01"]]) {
      expect((await formed(kind, query)).body.code).toBe("REPORT_PERIOD")
    }
    expect((await formed("profit", "date=2026-05-01")).status).toBe(404)
    // The file is the same sheet, its figures are numbers.
    const rows = await sheetOf(reportFile.GET(req(`${WAREHOUSE}/reports/stock/export?date=2026-05-01&item=${item}`), ctx({ report: "stock" })))
    expect(rows[0]).toEqual(["Anbar / Nomenklatura", "Vahid", "Miqdar"])
    expect(rows[1][0]).toBe("Əsas anbar")
    expect(rows[2].slice(1)).toEqual(["ədəd", 5])
  })

  it("u2-B-806#019: «Контроль отрицательных остатков» — the item below zero with its opening stock, what left and what is there after; a plus on another warehouse does not hide it", async () => {
    as("admin", MINUS)
    await rls.runWithTenant(MINUS, () => prisma.erpPostingSettings.create({ data: { organizationId: MINUS, allowNegativeStock: true } }))
    const [short, enough] = [await newItem("Qənd", MINUS), await newItem("Çay", MINUS)]
    const of = (kind: string, day: string, itemId: string, quantity: string, warehouseId = "minus-main") =>
      write(kind, { legalEntityId: "minus-firm", warehouseId, date: at(day), lines: [{ itemId, quantity }], post: true })
    await of("surplus", "2026-04-10", short, "2")
    await of("surplus", "2026-04-10", short, "50", "minus-second")
    await of("surplus", "2026-05-03", short, "1")
    expect((await of("writeoff", "2026-05-05", short, "8")).status).toBe(201)
    await of("surplus", "2026-05-02", enough, "4")
    await of("writeoff", "2026-05-06", enough, "4")
    const may = await report("negative", "from=2026-05-01&to=2026-05-31")
    expect(may.items).toEqual([{ itemId: short, itemName: expect.stringMatching(/^Qənd/), unit: "ədəd", account: "205.01", opening: "2.000", expense: "8.000", closing: "-5.000" }])
    expect((await report("negative", "from=2026-04-01&to=2026-04-30")).items).toEqual([])
    expect((await report("negative", "from=2026-05-01&to=2026-05-31&warehouse=minus-second")).items).toEqual([])
    expect((await report("negative", `from=2026-05-01&to=2026-05-31&item=${enough}`)).items).toEqual([])
    const rows = await sheetOf(reportFile.GET(req(`${WAREHOUSE}/reports/negative/export?from=2026-05-01&to=2026-05-31`), ctx({ report: "negative" })))
    expect(rows[0]).toEqual(["Nomenklatura", "Hesab", "Başlanğıc qalıq", "Məxaric", "Son qalıq"])
    expect(rows[1].slice(1)).toEqual(["205.01", 2, 8, -5])
  })

  it("u3-E-06: the number of the e-qaimə is given to a posted document in the document itself: its author and time are kept, the books get no new row", async () => {
    as("admin")
    const item = await newItem()
    const body = { legalEntityId: "ld", warehouseId: "main", counterpartyId: "ld-party", date: at("2026-05-04"), lines: [{ itemId: item, quantity: "3", price: "10", vatRate: "18" }] }
    const made = card(await write("receipt", { ...body, post: true }))
    expect([made.incomingNumber, made.eqaimeEntry]).toEqual(["", null])
    const before = await books(made.id)
    const numbered = card(await rewrite("receipt", made.id, { ...body, post: true, incomingNumber: "mt 260512345678", incomingDate: "2026-05-04", updatedAt: made.updatedAt }))
    expect(numbered).toMatchObject({ number: made.number, date: made.date, state: "posted", incomingNumber: "MT260512345678", incomingDate: "2026-05-04" })
    expect(numbered.eqaimeEntry).toEqual({ authorName: "admin", at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/) })
    expect(await books(made.id)).toEqual(before)
    expect(before).toEqual({ postings: 1, moves: 1 })
    const entries = () => rls.runWithTenant(ORG, () => prisma.erpEqaimeEntry.findMany({ where: { documentId: made.id }, orderBy: { createdAt: "asc" }, select: { number: true, authorId: true } }))
    expect(await entries()).toEqual([{ number: "MT260512345678", authorId: `admin-${ORG}` }])
    // Written again as it is — nothing is added; a corrected number is one more entry, a changed quantity — a pair in the books.
    const same = card(await rewrite("receipt", made.id, { ...body, post: true, incomingNumber: "MT260512345678", incomingDate: "2026-05-04", comment: "Yoxlanılıb", updatedAt: numbered.updatedAt }))
    expect((await entries()).length).toBe(1)
    const fixed = card(await rewrite("receipt", made.id, { ...body, post: true, incomingNumber: "MT260512345679", incomingDate: "2026-05-04", updatedAt: same.updatedAt }))
    expect((await entries()).map((one: { number: string }) => one.number)).toEqual(["MT260512345678", "MT260512345679"])
    expect(await books(made.id)).toEqual(before)
    await rewrite("receipt", made.id, { ...body, lines: [{ itemId: item, quantity: "4", price: "10" }], post: true, incomingNumber: "MT260512345679", incomingDate: "2026-05-04", updatedAt: fixed.updatedAt })
    expect(await books(made.id)).toEqual({ postings: 3, moves: 3 })
    // What was entered is not rewritten or removed.
    for (const statement of [`UPDATE erp_eqaime_entries SET number = ''`, `DELETE FROM erp_eqaime_entries`]) {
      await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(statement))).rejects.toThrow()
    }
  })

  it("u3-E-03: «Наличие e-qaimə» — the posted receipts and sales without a number; a document given its number leaves the list", async () => {
    as("admin")
    const item = await newItem()
    const more = { counterpartyId: "ld-party" }
    const receipt = card(await posted("receipt", "2025-03-04", [{ itemId: item, quantity: "9", price: "10", vatRate: "18" }], more))
    const sale = card(await posted("sale", "2025-03-05", [{ itemId: item, quantity: "1", price: "15", vatRate: "18" }], more))
    const withNumber = card(await posted("sale", "2025-03-06", [{ itemId: item, quantity: "1", price: "15" }], { ...more, incomingNumber: "MT250300000001", incomingDate: "2025-03-06" }))
    const draft = card(await write("sale", { legalEntityId: "ld", warehouseId: "main", date: at("2025-03-07"), lines: [{ itemId: item, quantity: "1", price: "15" }], ...more }))
    await posted("writeoff", "2025-03-07", [{ itemId: item, quantity: "1" }])
    const asked = "from=2025-03-01&to=2025-03-31"
    const { list } = await listed(asked)
    expect(list.documents.map((one: { id: string }) => one.id)).toEqual([receipt.id, sale.id])
    expect(list.documents.map((one: { id: string }) => one.id)).not.toEqual(expect.arrayContaining([withNumber.id, draft.id]))
    expect(list.documents[0]).toMatchObject({ kind: "receipt", number: receipt.number, counterpartyName: "Alıcı MMC", legalEntityName: "LD TEST MMC", total: "106.20" })
    expect([list.count, list.more]).toEqual([2, false])
    expect((await listed(`${asked}&organization=ld2`)).list.count).toBe(0)
    expect((await call(eqaime.GET(req("http://localhost:3000/api/v1/accounting/eqaime?from=2025-03-31&to=2025-03-01")))).body.code).toBe("REPORT_PERIOD")
    const rows = await sheetOf(eqaimeFile.GET(req(`http://localhost:3000/api/v1/accounting/eqaime/export?${asked}`)))
    expect(rows[0]).toEqual(["Sənəd", "Kontragent", "Təşkilat", "Məbləğ", "Müddət"])
    expect(rows[1][3]).toBe(106.2)
    expect((await rewrite("receipt", receipt.id, {
      legalEntityId: "ld", warehouseId: "main", date: receipt.date, lines: [{ itemId: item, quantity: "9", price: "10", vatRate: "18" }], ...more,
      incomingNumber: "MT250300000002", incomingDate: "2025-03-04", post: true, updatedAt: receipt.updatedAt,
    })).status).toBe(200)
    expect((await listed(asked)).list.documents.map((one: { id: string }) => one.id)).toEqual([sale.id])
    as("admin", OTHER)
    expect((await listed()).list).toMatchObject({ documents: [], count: 0, late: 0 })
  })

  it("u3-E-04#019: the term — goods the day they leave, services within five days; what is past it is counted late, on its last day it is not", async () => {
    const { eqaimeDue, isEqaimeLate } = await import("@/lib/erp/eqaime")
    expect([eqaimeDue("goods", "2026-05-29T10:00:00"), eqaimeDue("services", "2026-05-29T10:00:00")]).toEqual(["2026-05-29", "2026-06-03"])
    expect([isEqaimeLate("2026-06-03", "2026-06-03"), isEqaimeLate("2026-06-03", "2026-06-04")]).toEqual([false, true])
    as("admin", OTHER)
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-10T08:00:00Z") })
    try {
      const item = await newItem("Mal", OTHER)
      const of = (kind: string, day: string) => write(kind, { legalEntityId: "other-firm", warehouseId: "other-main", counterpartyId: "other-firm-party", date: at(day), lines: [{ itemId: item, quantity: "1", price: "5" }], post: true })
      const late = card(await of("receipt", "2026-06-09"))
      const today = card(await of("sale", "2026-06-10"))
      const { list } = await listed()
      expect(list.documents.map((one: { id: string; due: string; late: boolean }) => [one.id, one.due, one.late])).toEqual([[late.id, "2026-06-09", true], [today.id, "2026-06-10", false]])
      expect([list.count, list.late]).toEqual([2, 1])
      // The accountant's panel says the same number (erp-steps-postgres.test.ts holds the rest of it).
      const panel = await import("@/app/api/v1/accounting/summary/route")
      expect((await call(panel.GET(req("http://localhost:3000/api/v1/accounting/summary")))).body.data.summary.eqaime).toMatchObject({ missing: 2, late: 1 })
    } finally {
      vi.useRealTimers()
    }
  })

  it("u3-E-08: «Подписан» of a sale and «Оригинал получен» of a receipt are kept with the document and touch no book; the other documents have neither", async () => {
    as("admin")
    const item = await newItem()
    const receiptBody = { legalEntityId: "ld", warehouseId: "main", counterpartyId: "ld-party", date: at("2026-05-04"), lines: [{ itemId: item, quantity: "3", price: "10" }] }
    const receipt = card(await write("receipt", { ...receiptBody, post: true, signed: true }))
    expect([receipt.signed, receipt.originalReceived]).toEqual([false, false])
    const before = await books(receipt.id)
    const marked = card(await rewrite("receipt", receipt.id, { ...receiptBody, post: true, originalReceived: true, updatedAt: receipt.updatedAt }))
    expect([marked.originalReceived, await books(receipt.id)]).toEqual([true, before])
    // A screen that does not know the mark leaves it as it is.
    expect(card(await rewrite("receipt", receipt.id, { ...receiptBody, updatedAt: marked.updatedAt })).originalReceived).toBe(true)
    const sale = card(await write("sale", { ...receiptBody, date: at("2026-05-05"), lines: [{ itemId: item, quantity: "1", price: "12" }], signed: true, originalReceived: true, post: true }))
    expect([sale.signed, sale.originalReceived]).toEqual([true, false])
    const row = (await call(documents.GET(req(`${WAREHOUSE}/documents/sale`), ctx({ kind: "sale" })))).body.data.documents.find((one: Card) => one.id === sale.id)
    expect(row.signed).toBe(true)
    expect(card(await write("writeoff", { legalEntityId: "ld", warehouseId: "main", lines: [], signed: true }))).toMatchObject({ signed: false, originalReceived: false })
  })

  it("the reports are of one company, and of those who read the warehouse or the books", async () => {
    as("admin")
    const item = await newItem()
    await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "2" }])
    as("admin", OTHER)
    expect(held(await report("stock", "date=2026-12-31"), item)).toEqual([])
    expect((await formed("stock", `date=2026-05-01&item=${item}`)).body.code).toBe("ITEM_NOT_FOUND")
    expect((await formed("stock", "date=2026-05-01&warehouse=main")).body.code).toBe("WAREHOUSE_NOT_FOUND")
    expect((await formed("stock", "date=2026-05-01&organization=ld")).body.code).toBe("LEGAL_ENTITY_NOT_FOUND")
    as("sales")
    expect((await formed("stock", "date=2026-05-01")).status).toBe(403)
    expect((await call(eqaime.GET(req("http://localhost:3000/api/v1/accounting/eqaime")))).status).toBe(403)
    as("procurement")
    expect((await formed("stock", "date=2026-05-01")).status).toBe(200)
    expect((await call(eqaime.GET(req("http://localhost:3000/api/v1/accounting/eqaime")))).status).toBe(403)
  })
})

/**
 * What the panel, the shelves and the steps of a document read, on a real Postgres (the owner's mock-up
 * docs/mockups/erp-ux): the goods there are, the week, what waits for a person, whom and what a document is usually made
 * with, and what the books let out. The documents are made by the real routes; the tables — by the migrations; the
 * application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { CONTRACTS_STAND_BY_THEMSELVES } from "./helpers/erp-contracts"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_steps_${process.pid}_${Date.now()}`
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
const ORG = "erp-steps-tenant"
const OTHER = "erp-steps-other"
/** A company that may go below zero. */
const MINUS = "erp-steps-minus"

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

/** The clock of the test stands at noon in Baku: the day of the panel and the days of the documents are one. */
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T08:00:00.000Z`)
const day = (back: number) => new Date(NOW.getTime() - back * 86_400_000).toISOString().slice(0, 10)

describe.skipIf(!databaseUrl)("the panel and the steps on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let mark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
  let shelves!: typeof import("@/app/api/v1/warehouse/documents/route")
  let summary!: typeof import("@/app/api/v1/warehouse/summary/route")
  let stock!: typeof import("@/app/api/v1/warehouse/stock/route")
  let parties!: typeof import("@/app/api/v1/warehouse/documents/[kind]/parties/route")
  let goods!: typeof import("@/app/api/v1/warehouse/documents/[kind]/goods/route")
  let stockList!: typeof import("@/app/api/v1/warehouse/stock/list/route")
  let stockItem!: typeof import("@/app/api/v1/warehouse/stock/items/[id]/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let based!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let linked!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
  let places!: typeof import("@/app/api/v1/warehouse/places/route")
  let partners!: typeof import("@/app/api/v1/warehouse/partners/route")
  let books!: typeof import("@/app/api/v1/accounting/summary/route")
  let place!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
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
  const read = async (res: Promise<Response>, status = 200): Promise<any> => {
    const answer = await res
    const body = await answer.json()
    expect(answer.status, JSON.stringify(body)).toBe(status)
    return body.data ?? body
  }
  const write = async (kind: string, back: number, lines: object[], more: object = {}): Promise<{ id: string; number: string }> =>
    (await read(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", date: `${day(back)}T10:00:00`, lines, post: true, ...more }), ctx({ kind })), 201)).document
  const shelf = (query = "") => read(shelves.GET(req(`${WAREHOUSE}/documents${query ? `?${query}` : ""}`)))
  const step = (kind: string, more: Record<string, string> = {}, orgEntity = "ld", place = "main") =>
    read(goods.GET(req(`${WAREHOUSE}/documents/${kind}/goods?${new URLSearchParams({ organization: orgEntity, warehouse: place, at: `${day(0)}T11:00:00`, ...more })}`), ctx({ kind })))
  const line = (itemId: string, quantity: string, price = "10") => ({ itemId, quantity, price, vatRate: "18" })
  const bare = (itemId: string, quantity: string) => ({ itemId, quantity })
  const written: Record<string, { id: string; number: string }> = {}

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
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
    mark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
    shelves = await import("@/app/api/v1/warehouse/documents/route")
    summary = await import("@/app/api/v1/warehouse/summary/route")
    stock = await import("@/app/api/v1/warehouse/stock/route")
    parties = await import("@/app/api/v1/warehouse/documents/[kind]/parties/route")
    goods = await import("@/app/api/v1/warehouse/documents/[kind]/goods/route")
    stockList = await import("@/app/api/v1/warehouse/stock/list/route")
    stockItem = await import("@/app/api/v1/warehouse/stock/items/[id]/route")
    one = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    based = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    linked = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
    places = await import("@/app/api/v1/warehouse/places/route")
    partners = await import("@/app/api/v1/warehouse/partners/route")
    books = await import("@/app/api/v1/accounting/summary/route")
    place = await import("@/app/api/v1/warehouse/warehouses/[id]/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, MINUS]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        for (const role of ["admin", "viewer"]) await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
      }
      for (const [orgId, firm, place, prefix] of [[ORG, "ld", "main", "LD"], [OTHER, "other-firm", "other-main", "OT"], [MINUS, "minus-firm", "minus-main", "MN"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: place, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "shop", code: "00-000002", name: "Mağaza anbarı" } })
      for (const [id, name] of [["coffee", "Kofe İdxal MMC"], ["grocer", "Ərzaq Baza MMC"], ["hotel", "Dəniz Otel MMC"]]) await prisma.company.create({ data: { organizationId: ORG, id, name } })
      await prisma.company.create({ data: { organizationId: OTHER, id: "stranger", name: "Özgə MMC" } })
      for (const [id, name, erpKind] of [["bean", "Qəhvə dənəli 1 kq", "goods"], ["tea", "Qara çay 100 q", "goods"], ["sugar", "Şəkər tozu", "goods"], ["apple", "Alma şirəsi", "goods"], ["carry", "Çatdırılma", "services"]]) {
        await prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 20, priceMode: "fixed", currency: "AZN", billingPeriod: "once" } })
      }
      await prisma.erpItemFolder.create({ data: { organizationId: ORG, id: "coffee-folder", name: "Qəhvə" } })
      await prisma.erpItemFolder.create({ data: { organizationId: ORG, id: "empty-folder", name: "Boş" } })
      await prisma.product.update({ where: { id: "bean" }, data: { folderId: "coffee-folder", sku: "QH-001" } })
      await prisma.product.create({ data: { organizationId: OTHER, id: "other-item", name: "Qəhvə özgə", unit: "ədəd", erpKind: "goods", price: 1 } })
      await prisma.product.create({ data: { organizationId: MINUS, id: "minus-item", name: "Un", unit: "kq", erpKind: "goods", price: 1 } })
      await prisma.erpPostingSettings.create({ data: { organizationId: MINUS, allowNegativeStock: true } })
    })
    as("admin")
    written.old = await write("receipt", 40, [line("sugar", "100")], { counterpartyId: "grocer", incomingNumber: "MT000000000001" })
    written.came = await write("receipt", 3, [line("bean", "50"), line("tea", "30")], { counterpartyId: "coffee", incomingNumber: "MT000000000002" })
    written.moved = await write("transfer", 2, [bare("bean", "10")], { toWarehouseId: "shop" })
    written.sold = await write("sale", 1, [line("bean", "5"), line("sugar", "2.5")], { counterpartyId: "hotel" })
    written.today = await write("sale", 0, [line("tea", "30")], { counterpartyId: "hotel", incomingNumber: "MT000000000003" })
    written.draft = await write("receipt", 0, [line("apple", "7")], { counterpartyId: "grocer", post: false })
    written.marked = await write("receipt", 0, [line("apple", "9")], { counterpartyId: "grocer", post: false })
    await read(mark.POST(req(`${WAREHOUSE}/documents/receipt/${written.marked.id}/mark`, "POST", {}), ctx({ kind: "receipt", id: written.marked.id })))
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the panel: goods by warehouse, the week by day, the e-qaimə of the month, the drafts, the latest documents", async () => {
    as("admin")
    const panel = await read(summary.GET(req(`${WAREHOUSE}/summary`)))
    expect(panel.today).toBe(day(0))
    // Bean and sugar are left; the tea has all been sold; a draft and a marked document bring nothing.
    expect(panel.items).toBe(2)
    expect(panel.negative).toBe(0)
    expect(panel.warehouses).toEqual([{ id: "main", name: "Əsas anbar", items: 2, negative: 0 }, { id: "shop", name: "Mağaza anbarı", items: 1, negative: 0 }])
    const { movesByDay, weekOf } = await import("@/lib/erp/warehouse-work")
    const moves = (place: string | null) => movesByDay(weekOf(panel.today), panel.days, place).map((one) => `${one.in}/${one.out}`)
    expect(moves(null)).toEqual(["0/0", "0/0", "0/0", "1/0", "0/0", "0/1", "0/1"])
    expect(moves("main")).toEqual(["0/0", "0/0", "0/0", "1/0", "0/1", "0/1", "0/1"])
    expect(moves("shop")).toEqual(["0/0", "0/0", "0/0", "0/0", "1/0", "0/0", "0/0"])
    // Yesterday's sale is late with its number; the receipts have theirs.
    expect(panel.eqaime).toEqual({ missing: 1, withNumber: 2, late: 1, lateNames: ["Dəniz Otel MMC"] })
    // Goods have moved here: nobody is told where to begin.
    expect(panel.start).toBeNull()
    expect([panel.drafts.count, panel.drafts.first.map((one: { id: string }) => one.id)]).toEqual([1, [written.draft.id]])
    expect(panel.recent.map((one: { id: string }) => one.id)).toEqual([written.today, written.sold, written.moved, written.came, written.old].map((one) => one.id))
    expect(panel.recent[1]).toMatchObject({ kind: "sale", counterpartyName: "Dəniz Otel MMC", items: ["Qəhvə dənəli 1 kq", "Şəkər tozu"], count: 2, total: "88.50", needsEqaime: true })
    expect(panel.recent[2]).toMatchObject({ kind: "transfer", warehouseName: "Əsas anbar", toWarehouseName: "Mağaza anbarı", total: null, needsEqaime: false })
    expect(panel.mayWrite).toBe(true)
  })

  it("the shelves: what came, what left, what waits, the drafts; a warehouse and a day narrow them", async () => {
    as("admin")
    const all = await shelf()
    expect(all.counts).toEqual({ all: 7, in: 2, out: 2, eqaime: 1, draft: 1 })
    expect(all.more).toBe(false)
    const ids = async (query: string) => (await shelf(query)).documents.map((one: { id: string }) => one.id)
    expect(await ids("shelf=eqaime")).toEqual([written.sold.id])
    expect(await ids("shelf=in&warehouse=shop")).toEqual([written.moved.id])
    expect(await ids("shelf=out&warehouse=shop")).toEqual([])
    // «Организация:» over the feed narrows the documents and the numbers of the shelves (rule A-04).
    expect((await shelf("organization=ld")).counts).toEqual(all.counts)
    expect(await shelf("organization=another")).toMatchObject({ documents: [], counts: { all: 0, in: 0, out: 0, eqaime: 0, draft: 0 } })
    expect(await ids(`day=${day(3)}`)).toEqual([written.came.id])
    // Of a day — what is posted: the draft and the marked one of today are not there.
    expect(await ids(`day=${day(0)}`)).toEqual([written.today.id])
    for (const query of ["shelf=nothing", "day=2026-02-31", "skip=-1"]) expect((await shelves.GET(req(`${WAREHOUSE}/documents?${query}`))).status, query).toBe(400)
  })

  it("an item is found by its name in any letters, with what each warehouse holds of it", async () => {
    as("admin")
    const found = await read(stock.GET(req(`${WAREHOUSE}/stock?search=${encodeURIComponent("qehve")}`)))
    expect(found.items).toEqual([{ id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", places: expect.arrayContaining([{ warehouseId: "main", quantity: "35.000" }, { warehouseId: "shop", quantity: "10.000" }]) }])
    expect((await read(stock.GET(req(`${WAREHOUSE}/stock?search=`)))).items).toEqual([])
  })

  it("the first step offers whom this kind was last made with, each once; a marked document says nothing", async () => {
    as("admin")
    const of = async (kind: string) => (await read(parties.GET(req(`${WAREHOUSE}/documents/${kind}/parties`), ctx({ kind })))).parties
    const receipts = await of("receipt")
    expect(receipts.map((one: { id: string }) => one.id)).toEqual(["grocer", "coffee"])
    expect(receipts[1].last).toEqual({ date: `${day(3)}T10:00:00`, count: 2, total: "944.00" })
    expect((await of("sale")).map((one: { name: string }) => one.name)).toEqual(["Dəniz Otel MMC"])
    expect(await of("transfer")).toEqual([])
  })

  it("the second step: the usual goods first, services never, the stock of the document's moment, the price of the document", async () => {
    as("admin")
    const usual = await step("receipt", { counterparty: "coffee" })
    expect(usual.items.map((one: { id: string }) => one.id).slice(0, 2).sort()).toEqual(["bean", "tea"])
    expect(usual.items.some((one: { id: string }) => one.id === "carry")).toBe(false)
    expect([usual.total, usual.guarded]).toEqual([4, false])
    const selling = await step("sale", { own: "sugar,tea" })
    // The buyers took coffee, sugar and tea once each: by name among equals, but what is there goes before what is not.
    expect(selling.items.map((one: { id: string }) => one.id)).toEqual(["bean", "sugar", "tea", "apple"])
    expect(selling.items[0]).toMatchObject({ price: "20.00", stock: "35.000", usual: true, vatRate: "18" })
    expect(selling.held).toEqual({ sugar: "97.500", tea: "0.000" })
    expect(selling.guarded).toBe(true)
    // Before yesterday's sale there was more.
    expect((await step("sale", { at: `${day(2)}T11:00:00`, own: "bean" })).held).toEqual({ bean: "40.000" })
    expect((await step("sale", { first: "apple" })).items[0].id).toBe("apple")
    expect((await step("sale", { search: "SEKER" })).items.map((one: { id: string }) => one.id)).toEqual(["sugar"])
    expect((await goods.GET(req(`${WAREHOUSE}/documents/sale/goods?organization=ld`), ctx({ kind: "sale" }))).status).toBe(400)
  })

  it("a company that may go below zero is not held; another company sees nothing of this one", async () => {
    as("admin", MINUS)
    expect((await step("sale", {}, "minus-firm", "minus-main")).guarded).toBe(false)
    as("admin", OTHER)
    const panel = await read(summary.GET(req(`${WAREHOUSE}/summary`)))
    expect([panel.items, panel.days, panel.recent, panel.drafts.count, panel.eqaime.late]).toEqual([0, [], [], 0, 0])
    // Its first day: the organization and one item are there, nothing has moved.
    expect(panel.start).toEqual({ organization: true, goods: 1, opening: false })
    expect((await shelf()).counts).toEqual({ all: 0, in: 0, out: 0, eqaime: 0, draft: 0 })
    expect((await read(parties.GET(req(`${WAREHOUSE}/documents/receipt/parties`), ctx({ kind: "receipt" })))).parties).toEqual([])
    expect((await read(stock.GET(req(`${WAREHOUSE}/stock?search=q%C9%99hv%C9%99`)))).items.map((one: { id: string }) => one.id)).toEqual(["other-item"])
    // The other company's place in the address opens nothing: the book is read under this company's own policy.
    const strange = await step("sale", { own: "bean" })
    expect(strange.held).toEqual({ bean: "0.000" })
    expect(strange.items.map((one: { id: string }) => one.id)).toEqual(["other-item"])
  })

  const cards = (query = "") => read(stockList.GET(req(`${WAREHOUSE}/stock/list${query ? `?${query}` : ""}`)))
  const story = (id: string, query = "") => stockItem.GET(req(`${WAREHOUSE}/stock/items/${id}${query ? `?${query}` : ""}`), ctx({ id }))
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id)

  it("the stock as cards: what there is by warehouse, what has run out, the folders that hold something", async () => {
    as("admin")
    const all = await cards()
    expect(all.items.map((row: { id: string; total: string }) => [row.id, row.total])).toEqual([["bean", "45.000"], ["sugar", "97.500"]])
    expect(all.items[0].places).toEqual(expect.arrayContaining([{ warehouseId: "main", quantity: "35.000" }, { warehouseId: "shop", quantity: "10.000" }]))
    expect(all.counts).toEqual({ there: 2, negative: 0, gone: 1 })
    expect(all.folders).toEqual([{ id: "coffee-folder", name: "Qəhvə", count: 1 }])
    expect([all.warehouses.map((row: { name: string }) => row.name), all.more, all.mayWrite]).toEqual([["Əsas anbar", "Mağaza anbarı"], false, true])
    // The tea has all been sold; it is found where what has run out stands.
    expect(ids((await cards("view=gone")).items)).toEqual(["tea"])
    expect(ids((await cards("folder=coffee-folder")).items)).toEqual(["bean"])
    expect(ids((await cards("search=seker")).items)).toEqual(["sugar"])
    expect(ids((await cards("search=qh-0")).items)).toEqual(["bean"])
    expect((await cards("warehouse=shop")).items).toEqual([{ id: "bean", name: "Qəhvə dənəli 1 kq", unit: "ədəd", total: "10.000", places: [{ warehouseId: "shop", quantity: "10.000" }] }])
    expect((await cards("organization=another")).items).toEqual([])
    for (const query of ["view=nothing", "skip=-1", "skip=1.5"]) expect((await stockList.GET(req(`${WAREHOUSE}/stock/list?${query}`))).status, query).toBe(400)
  })

  it("the story of an item: each document that moved it, once and with its sign; a transfer changes the place alone", async () => {
    as("admin")
    const { item } = await read(story("bean"))
    expect(item).toMatchObject({ name: "Qəhvə dənəli 1 kq", article: "QH-001", salePrice: "20.00", more: false })
    expect(item.moves.map((move: { documentId: string; change: string; moved: string }) => [move.documentId, move.change, move.moved])).toEqual([[written.sold.id, "-5.000", "0.000"], [written.moved.id, "0.000", "10.000"], [written.came.id, "50.000", "0.000"]])
    expect(item.moves[0]).toMatchObject({ kind: "sale", counterpartyName: "Dəniz Otel MMC", warehouseName: "Əsas anbar", date: `${day(1)}T10:00:00` })
    expect(item.moves[1]).toMatchObject({ kind: "transfer", warehouseName: "Əsas anbar", toWarehouseName: "Mağaza anbarı" })
    // In one warehouse the transfer is what it is there.
    expect((await read(story("bean", "warehouse=shop"))).item.moves.map((move: { change: string }) => move.change)).toEqual(["10.000"])
    expect((await read(story("bean", "warehouse=main"))).item.moves.map((move: { change: string }) => move.change)).toEqual(["-5.000", "-10.000", "50.000"])
    expect((await story("nobody")).status).toBe(404)
    as("admin", OTHER)
    expect((await story("bean")).status).toBe(404)
    expect((await cards()).items).toEqual([])
  })

  const placeCards = async () => read(places.GET(req(`${WAREHOUSE}/places`)))
  const partnerCards = (query = "") => read(partners.GET(req(`${WAREHOUSE}/partners${query ? `?${query}` : ""}`)))
  const booksOf = async (query = "") => (await read(books.GET(req(`http://localhost:3000/api/v1/accounting/summary${query ? `?${query}` : ""}`)))).summary

  it("the warehouses as cards: what lies there by folder, who is in charge and since when", async () => {
    as("admin")
    const { warehouse } = await read(place.GET(req(`${WAREHOUSE}/warehouses/shop`), ctx({ id: "shop" })))
    const named = await read(place.PATCH(req(`${WAREHOUSE}/warehouses/shop`, "PATCH", { responsible: "Nigar Səfərova", updatedAt: warehouse.updatedAt }), ctx({ id: "shop" })))
    expect(named.warehouse.name).toBe("Mağaza anbarı")
    const all = await placeCards()
    expect(all.places.map((one: { id: string; items: number; negative: number }) => [one.id, one.items, one.negative])).toEqual([["main", 2, 0], ["shop", 1, 0]])
    expect(all.places[0].folders).toEqual(expect.arrayContaining([{ id: "coffee-folder", name: "Qəhvə", count: 1 }, { id: "", name: "", count: 1 }]))
    // The first person of a warehouse is in charge from its beginning, as in the program: there is no day to say.
    expect(all.places[1]).toMatchObject({ responsible: "Nigar Səfərova", since: null, folders: [{ id: "coffee-folder", name: "Qəhvə", count: 1 }], counted: null, counting: null })
    expect([all.mainId, all.mayWrite]).toEqual([null, true])
    as("admin", OTHER)
    expect((await placeCards()).places.map((one: { id: string; items: number }) => [one.id, one.items])).toEqual([["other-main", 0]])
  })

  it("the companies as cards: who sells to us, who buys from us, the last time with each; the search looks through all", async () => {
    as("admin")
    const dealt = await partnerCards()
    expect(dealt.counts).toEqual({ dealt: 3, suppliers: 2, buyers: 1, all: 3 })
    expect(ids(dealt.partners)).toEqual(["hotel", "coffee", "grocer"])
    expect(dealt.partners[0]).toMatchObject({ sells: false, buys: true, last: { kind: "sale", id: written.today.id, count: 1, items: ["Qara çay 100 q"], total: "354.00" } })
    expect(dealt.partners[1]).toMatchObject({ sells: true, buys: false, last: { kind: "receipt", id: written.came.id, count: 2, date: `${day(3)}T10:00:00` } })
    // A draft and a marked document are not a time with the company.
    expect(dealt.partners[2].last.id).toBe(written.old.id)
    expect(ids((await partnerCards("view=suppliers")).partners)).toEqual(["coffee", "grocer"])
    expect(ids((await partnerCards("search=erzaq")).partners)).toEqual(["grocer"])
    for (const query of ["view=nothing", "skip=-1"]) expect((await partners.GET(req(`${WAREHOUSE}/partners?${query}`))).status, query).toBe(400)
    as("admin", OTHER)
    const strange = await partnerCards("view=all")
    expect([strange.counts, ids(strange.partners), strange.partners[0].last]).toEqual([{ dealt: 0, suppliers: 0, buyers: 0, all: 1 }, ["stranger"], null])
  })

  it("the accountant's panel: the numbers that wait, the month so far with VAT, the rules; one organization narrows it", async () => {
    as("admin")
    const said = await booksOf()
    expect(said.eqaime).toEqual({ missing: 1, late: 1, withNumber: 2 })
    // The days of the documents go back from today: near the first of a month some of them are of the month before.
    const month = (back: number) => day(back).slice(0, 7) === day(0).slice(0, 7)
    const sum = (...amounts: [number, number][]) => amounts.reduce((all, [back, amount]) => all + (month(back) ? amount : 0), 0).toFixed(2)
    expect(said.month).toEqual({ bought: sum([40, 1180], [3, 944]), sold: sum([1, 88.5], [0, 354]), vat: sum([1, 13.5], [0, 54]), documents: [40, 3, 1, 0].filter(month).length })
    // The very first opening of the panel already counts the supplied chart.
    expect(said.rules.accounts).toBeGreaterThan(200)
    // The organization of the test has no VÖEN: that rule is not said yet, and there is no opening stock.
    expect(said.rules).toMatchObject({ organization: { count: 1, name: "ld", ready: false }, valuation: "fifo", vatPayer: true, opening: false })
    expect(await booksOf("organization=ld")).toEqual(said)
    expect(await booksOf("organization=another")).toMatchObject({ eqaime: { missing: 0, late: 0, withNumber: 0 }, month: { bought: "0.00", sold: "0.00", documents: 0 } })
    as("admin", OTHER)
    expect((await booksOf()).month.documents).toBe(0)
  })

  it("who only reads gets the panel without the right to write", async () => {
    as("viewer")
    expect((await placeCards()).mayWrite).toBe(false)
    expect((await partnerCards()).mayWrite).toBe(false)
    expect((await cards()).mayWrite).toBe(false)
    expect((await read(summary.GET(req(`${WAREHOUSE}/summary`)))).mayWrite).toBe(false)
    expect((await shelf()).mayWrite).toBe(false)
  })

  // The last: they change what the others count.
  it("a count begun with nothing in it is kept as it goes, posted it moves nothing, and its shortage is written off once", async () => {
    as("admin")
    const at = (id: string, method = "GET", body?: unknown) => one[method as "GET" | "PATCH"](req(`${WAREHOUSE}/documents/stocktaking/${id}`, method, body), ctx({ kind: "stocktaking", id }))
    const head = { legalEntityId: "ld", warehouseId: "shop", date: `${day(0)}T11:30:00`, comment: "", responsible: "Nigar" }
    const begun = (await read(documents.POST(req(`${WAREHOUSE}/documents/stocktaking`, "POST", { ...head, lines: [] }), ctx({ kind: "stocktaking" })), 201)).document
    expect([begun.state, begun.lines]).toEqual(["draft", []])
    const kept = (await read(at(begun.id, "PATCH", { ...head, lines: [{ itemId: "bean", quantity: "8", accounted: "10.000" }], updatedAt: begun.updatedAt }))).document
    expect([kept.state, kept.lines[0].quantity, kept.lines[0].accounted]).toEqual(["draft", "8.000", "10.000"])
    // Another tab that still holds the first version does not wipe what was counted since.
    expect((await at(begun.id, "PATCH", { ...head, lines: [], updatedAt: begun.updatedAt })).status).toBe(409)
    const posted = (await read(at(begun.id, "PATCH", { ...head, lines: [{ itemId: "bean", quantity: "8", accounted: "10.000" }], updatedAt: kept.updatedAt, post: true, key: "count-press-1" }))).document
    expect(posted.state).toBe("posted")
    expect((await cards("warehouse=shop")).items[0].total).toBe("10.000")
    const off = (await read(based.POST(req(`${WAREHOUSE}/documents/stocktaking/${begun.id}/based-on`, "POST", { kind: "writeoff" }), ctx({ kind: "stocktaking", id: begun.id })), 201)).document
    expect([off.kind, off.warehouseId, off.lines.map((row: { itemId: string; quantity: string }) => [row.itemId, row.quantity]), off.stocktaking.id]).toEqual(["writeoff", "shop", [["bean", "2.000"]], begun.id])
    const tree = (await read(linked.GET(req(`${WAREHOUSE}/documents/stocktaking/${begun.id}/linked`), ctx({ kind: "stocktaking", id: begun.id })))).linked
    expect(tree.map((row: { kind: string; state: string }) => `${row.kind}:${row.state}`)).toEqual(["stocktaking:posted", "writeoff:draft"])
  })

  it("a document whose posting was cancelled leaves the story", async () => {
    as("admin")
    const extra = await write("receipt", 0, [line("sugar", "4")], { counterpartyId: "grocer" })
    const first = async () => (await read(story("sugar"))).item.moves.map((move: { documentId: string }) => move.documentId)
    expect(await first()).toContain(extra.id)
    await read(unpost.POST(req(`${WAREHOUSE}/documents/receipt/${extra.id}/unpost`, "POST", {}), ctx({ kind: "receipt", id: extra.id })))
    expect(await first()).not.toContain(extra.id)
  })
})

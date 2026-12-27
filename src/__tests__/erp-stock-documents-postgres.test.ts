/**
 * The stock documents without a counterparty on a real Postgres (ERP card 017): «Оприходование товаров» brings goods in,
 * with a price or without one; «Списание товаров» and «Требование-накладная» take them off and never beyond what is
 * there; «Ввод остатков» puts each line on its own warehouse, typed or read from a table. The application connects as a
 * role without SUPERUSER and BYPASSRLS; the tables are made by the migrations; the real routes run under the real
 * requireAuth.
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
  const name = `erp_stock_${process.pid}_${Date.now()}`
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
const ORG = "erp-stock-tenant"
const OTHER = "erp-stock-other"
const DOOMED = "erp-stock-doomed"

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

interface Line { itemId: string; itemName: string; quantity: string; price: string; amount: string; vatRate: string; vat: string; total: string; warehouseId: string | null; warehouseName: string }
interface Card {
  id: string; kind: string; number: string; date: string; state: string; warehouseId: string | null; warehouseName: string; counterpartyId: string | null
  basis: string; costAccountsInLines: boolean; lines: Line[]; commands: string[]; totals: { amount: string; vat: string; total: string }; updatedAt: string
}

describe.skipIf(!databaseUrl)("the stock documents without a counterparty on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let table!: typeof import("@/app/api/v1/warehouse/documents/[kind]/file/route")
  let warehouse!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/route")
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
  const newItem = async (name = "Mal", more: object = {}) => {
    const id = `item-${++items}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${items}`, unit: "ədəd", erpKind: "goods", price: 10, ...more } }))
    return id
  }
  /** The total of an item on a warehouse; it always equals the book. */
  const stock = async (itemId: string, warehouseId = "main") => rls.runWithTenant(ORG, async () => {
    const [total] = await prisma.$queryRawUnsafe(`SELECT quantity::text AS q FROM wh_balances WHERE "itemId" = $1 AND "warehouseId" = $2`, itemId, warehouseId) as { q: string }[]
    const [book] = await prisma.$queryRawUnsafe(`SELECT COALESCE(SUM(CASE direction WHEN 'in' THEN quantity ELSE -quantity END), 0)::text AS q FROM wh_stock_moves WHERE "itemId" = $1 AND "warehouseId" = $2`, itemId, warehouseId) as { q: string }[]
    expect(Number(total?.q ?? 0)).toBe(Number(book.q))
    return total?.q ?? "0.000"
  })
  const moves = (id: string) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(
    `SELECT m."itemId", m."warehouseId", m.direction, m.quantity::text AS q, p.kind FROM wh_stock_moves m JOIN erp_postings p ON p."organizationId" = m."organizationId" AND p.id = m."postingId" WHERE m."documentId" = $1 ORDER BY p."postingNo", m."lineNo"`, id)) as Promise<{ itemId: string; warehouseId: string; direction: string; q: string; kind: string }[]>
  /** The table sent as the screen sends it. */
  const loaded = async (rows: (string | number)[][], name = "qaliqlar.csv") => {
    const form = new FormData()
    form.set("file", new File([rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(";")).join("\n")], name))
    return call(table.POST(new NextRequest(`${WAREHOUSE}/documents/opening/file`, { method: "POST", body: form }), ctx({ kind: "opening" })))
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
    table = await import("@/app/api/v1/warehouse/documents/[kind]/file/route")
    warehouse = await import("@/app/api/v1/warehouse/warehouses/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, DOOMED]) {
        await prisma.organization.create({ data: {
          id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" },
          modules: { crm: true, accounting: true, warehouse: true },
        } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const [orgId, firm, place] of [[ORG, "ld", "main"], [OTHER, "other-firm", "other-main"], [DOOMED, "doomed-firm", "doomed-main"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT" } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: place, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "third", code: "00-000003", name: "Üçüncü anbar" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "service", name: "Quraşdırma", unit: "saat", erpKind: "services", price: 40 } })
      await prisma.product.create({ data: { organizationId: DOOMED, id: "doomed-item", name: "Un", unit: "ədəd", erpKind: "goods" } })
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

  it("u2-B-442: «Оприходование» brings the goods onto the warehouse of the head; until the cost is kept from a day the price may be left empty, and there is no VAT", async () => {
    as("admin")
    const item = await newItem()
    const made = await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "3" }])
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const found = card(made)
    expect([found.number, found.state, found.counterpartyId]).toEqual(["LD00-000001", "posted", null])
    expect(await moves(found.id)).toEqual([{ itemId: item, warehouseId: "main", direction: "in", q: "3.000", kind: "regular" }])
    expect(await stock(item)).toBe("3.000")
    // With a price the line has a sum; VAT is none whatever the item's rate is.
    const priced = card(await posted("surplus", "2026-05-02", [{ itemId: item, quantity: "2", price: "15,25", vatRate: "18" }]))
    expect(priced.lines[0]).toMatchObject({ price: "15.25", amount: "30.50", vatRate: "none", vat: "0.0000", total: "30.50" })
    expect(priced.totals).toEqual({ amount: "30.50", vat: "0.00", total: "30.50" })
    expect(await stock(item)).toBe("5.000")
    // «Отменить проведение» takes it back; a price that is not a number, and a document without a warehouse, are refused.
    expect(card(await unposting("surplus", priced.id)).state).toBe("draft")
    expect(await stock(item)).toBe("3.000")
    expect((await posted("surplus", "2026-05-02", [{ itemId: item, quantity: "2", price: "on" }])).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "price" })
    expect((await posted("surplus", "2026-05-02", [{ itemId: item, quantity: "2" }], { warehouseId: undefined })).body).toMatchObject({ code: "REQUIRED", field: "warehouseId" })
  })

  it("u2-B-444#017: the head of «Оприходование» keeps «Əsas» and «Şərh», its lines the price and the sum; a counterparty is not its own", async () => {
    as("admin")
    const item = await newItem()
    const made = card(await write("surplus", { legalEntityId: "ld", warehouseId: "main", basis: "  Sayım aktı 4 ", comment: "Artıq çıxıb", lines: [{ itemId: item, quantity: "1", price: "1800" }] }))
    expect(made).toMatchObject({ kind: "surplus", state: "draft", warehouseName: "Əsas anbar", basis: "Sayım aktı 4", comment: "Artıq çıxıb", counterpartyId: null })
    expect(made.lines[0]).toMatchObject({ quantity: "1.000", price: "1800.00", amount: "1800.00" })
    expect(card(await open("surplus", made.id)).basis).toBe("Sayım aktı 4")
    expect(await stock(item)).toBe("0.000")
    expect((await write("surplus", { legalEntityId: "ld", basis: "x".repeat(201), lines: [] })).body.code).toBe("INVALID")
  })

  it("u2-B-454#017: «Списание» holds the item and the quantity — a price sent with it is not kept, and there is no VAT", async () => {
    as("admin")
    const item = await newItem()
    await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "5" }])
    const made = card(await posted("writeoff", "2026-05-03", [{ itemId: item, quantity: "2", price: "99", vatRate: "18" }], { basis: "Çatışmır" }))
    expect(made.lines[0]).toMatchObject({ quantity: "2.000", price: "0.00", amount: "0.00", vatRate: "none", vat: "0.0000", total: "0.00" })
    expect([made.basis, made.warehouseName]).toEqual(["Çatışmır", "Əsas anbar"])
    expect(await moves(made.id)).toEqual([{ itemId: item, warehouseId: "main", direction: "out", q: "2.000", kind: "regular" }])
    expect(await stock(item)).toBe("3.000")
  })

  it("u2-B-452: «Списание» takes nothing beyond what is on the warehouse at its date", async () => {
    as("admin")
    const item = await newItem("Kərpic")
    await posted("surplus", "2026-05-10", [{ itemId: item, quantity: "4" }])
    const refused = await posted("writeoff", "2026-05-09", [{ itemId: item, quantity: "1" }])
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: "NEGATIVE_STOCK", itemId: item, warehouse: "Əsas anbar", at: "2026-05-09T10:00:00", line: 1, missing: "1.000" })
    expect((await posted("writeoff", "2026-05-11", [{ itemId: item, quantity: "4" }])).status).toBe(201)
    expect(await stock(item)).toBe("0.000")
  })

  it("u2-B-461: «Требование-накладная» gives the goods out without a price and a counterparty, keeps the tick of the cost accounts, and is held by the stock", async () => {
    as("admin")
    const item = await newItem("Çimento")
    await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "200" }])
    const made = card(await posted("requisition", "2026-05-05", [{ itemId: item, quantity: "150" }], { costAccountsInLines: true, comment: "Tikinti üçün" }))
    expect(made).toMatchObject({ kind: "requisition", state: "posted", costAccountsInLines: true, comment: "Tikinti üçün", counterpartyId: null })
    expect(await stock(item)).toBe("50.000")
    expect((await posted("requisition", "2026-05-06", [{ itemId: item, quantity: "51" }])).body).toMatchObject({ code: "NEGATIVE_STOCK", missing: "1.000" })
    const row = (await list("requisition")).body.data.documents.find((one: Card) => one.id === made.id)
    expect(row).toMatchObject({ number: made.number, warehouseName: "Əsas anbar", legalEntityName: "LD TEST MMC", comment: "Tikinti üçün" })
    // The tick belongs to this document alone.
    expect(card(await write("writeoff", { legalEntityId: "ld", warehouseId: "main", costAccountsInLines: true, lines: [] })).costAccountsInLines).toBe(false)
  })

  it("u1-A-81#017: each line of «Ввод остатков» stands on its own warehouse, in a posting of its own kind; a line without a warehouse is refused", async () => {
    as("admin")
    const item = await newItem()
    const made = card(await posted("opening", "2025-12-31", [
      { itemId: item, quantity: "7", warehouseId: "main", cost: "70,5" }, { itemId: item, quantity: "2.5", warehouseId: "second" },
    ]))
    expect([made.state, made.warehouseId]).toEqual(["posted", null])
    expect(made.lines.map((one) => [one.warehouseName, one.quantity, one.amount])).toEqual([["Əsas anbar", "7.000", "70.50"], ["İkinci anbar", "2.500", "0.00"]])
    expect((await moves(made.id)).map((one) => [one.warehouseId, one.direction, one.q, one.kind])).toEqual([["main", "in", "7.000", "opening"], ["second", "in", "2.500", "opening"]])
    expect([await stock(item), await stock(item, "second")]).toEqual(["7.000", "2.500"])
    for (const [line, problem] of [[{ itemId: item, quantity: "1" }, "required"], [{ itemId: item, quantity: "1", warehouseId: "other-main" }, "unknown"]] as const) {
      expect((await posted("opening", "2025-12-31", [{ itemId: item, quantity: "1", warehouseId: "main" }, line])).body).toMatchObject({ code: "LINE_PROBLEM", line: 2, field: "warehouseId", problem })
    }
    expect((await posted("opening", "2025-12-31", [{ itemId: "service", quantity: "1", warehouseId: "main" }])).body).toMatchObject({ code: "LINE_PROBLEM", field: "itemId" })
    // Corrected in place, the difference goes through a storno and one version stays in force.
    const again = card(await rewrite("opening", made.id, { legalEntityId: "ld", date: made.date, lines: [{ itemId: item, quantity: "6", warehouseId: "main" }], updatedAt: made.updatedAt }))
    expect([again.number, await stock(item), await stock(item, "second")]).toEqual([made.number, "6.000", "0.000"])
    // The warehouse a line names stays.
    await posted("opening", "2025-12-31", [{ itemId: item, quantity: "1", warehouseId: "third" }])
    expect((await call(warehouse.DELETE(req(`${WAREHOUSE}/warehouses/third`, "DELETE"), ctx({ id: "third" })))).body.code).toBe("WAREHOUSE_IN_USE")
  })

  it("u1-A-82: a table of the opening stock becomes the document's lines — by two warehouses; the rows that do not fit are named; nothing is written by the reading", async () => {
    as("admin")
    const [first, second] = [await newItem("Şəkər"), await newItem("Duz", { sku: "DZ-1" })]
    const twin = await newItem("Çay", { name: "Çay qara", sku: "CH-1" })
    await newItem("Çay", { name: "Çay qara", sku: "CH-2" })
    const names = new Map((await rls.runWithTenant(ORG, () => prisma.product.findMany({ where: { organizationId: ORG }, select: { id: true, name: true } })) as { id: string; name: string }[]).map((one) => [one.id, one.name]))
    const before = (await list("opening")).body.data.documents.length
    const answer = await loaded([
      ["Nomenklatura", "Artikul", "Anbar", "Miqdar", "Dəyər", "Qeyd"],
      [names.get(first)!, "", "Əsas anbar", "1 200,5", "2 401", "x"],
      [names.get(first)!.toLocaleUpperCase("az"), "", "ikinci anbar", 3, "", ""],
      [names.get(second)!, "dz-1", "Əsas anbar", "10", "5,25", ""],
      ["Çay qara", "CH-1", "Əsas anbar", "4", "", ""],
      ["Çay qara", "", "Əsas anbar", "4", "", ""],
      [names.get(second)!, "", "", "1", "", ""],
      ["Belə mal yoxdur", "", "Belə anbar yoxdur", "beş", "", ""],
      ["Quraşdırma", "", "Əsas anbar", "1", "", ""],
      ["", "", "", "", "", ""],
    ])
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    const { lines, bad, ignored } = answer.body.data as { lines: { itemId: string; warehouseId: string; quantity: string; cost: string }[]; bad: { row: number; problems: { column: string; problem: string }[] }[]; ignored: string[] }
    expect(lines.map((one) => [one.itemId, one.warehouseId, one.quantity, one.cost])).toEqual([
      [first, "main", "1200.500", "2401.00"], [first, "second", "3.000", ""], [second, "main", "10.000", "5.25"], [twin, "main", "4.000", ""],
    ])
    expect(bad).toEqual([
      { row: 6, problems: [{ column: "Nomenklatura", problem: "ambiguous" }] },
      { row: 7, problems: [{ column: "Anbar", problem: "required" }] },
      { row: 8, problems: [{ column: "Nomenklatura", problem: "unknownItem" }, { column: "Anbar", problem: "unknownWarehouse" }, { column: "Miqdar", problem: "badNumber" }] },
      { row: 9, problems: [{ column: "Nomenklatura", problem: "service" }] },
    ])
    expect(ignored).toEqual(["Qeyd"])
    expect((await list("opening")).body.data.documents.length).toBe(before)
    // The lines it gave, written and posted: the stock of each warehouse is the table's.
    const made = await posted("opening", "2025-12-31", lines.map(({ itemId, warehouseId, quantity, cost }) => ({ itemId, warehouseId, quantity, ...(cost ? { cost } : {}) })))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect([await stock(first), await stock(first, "second"), await stock(second)]).toEqual(["1200.500", "3.000", "10.000"])
    // A table without «Anbar», another kind of file, another document's address.
    expect((await loaded([["Nomenklatura", "Miqdar"], ["Un", "1"]])).body).toMatchObject({ code: "FILE_NO_COLUMNS", columns: ["Anbar"] })
    expect((await loaded([["x"]], "qaliqlar.pdf")).body.code).toBe("FILE_TYPE")
    const blank = await table.GET(req(`${WAREHOUSE}/documents/opening/file`), ctx({ kind: "opening" }))
    expect([blank.status, (await blank.arrayBuffer()).byteLength > 1000]).toEqual([200, true])
    expect((await call(table.GET(req(`${WAREHOUSE}/documents/receipt/file`), ctx({ kind: "receipt" })))).body.code).toBe("DOCUMENT_KIND_UNKNOWN")
  })

  it("an opening stock of a thousand items is posted in one press, and corrected in another", async () => {
    as("admin")
    const many = Array.from({ length: 1100 }, (_, index) => `many-${index}`)
    await rls.runWithRlsBypass(() => prisma.product.createMany({ data: many.map((id) => ({ organizationId: ORG, id, name: `Çoxlu ${id}`, unit: "ədəd", erpKind: "goods" })) }))
    const made = await posted("opening", "2025-12-31", many.map((itemId) => ({ itemId, quantity: "2", warehouseId: "second" })))
    expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(201)
    expect(card(made).lines).toHaveLength(1100)
    expect([await stock("many-0", "second"), await stock("many-1099", "second")]).toEqual(["2.000", "2.000"])
    expect(card(await unposting("opening", card(made).id)).state).toBe("draft")
    expect(await stock("many-1099", "second")).toBe("0.000")
    // The other documents are typed: they take no table's worth of lines.
    expect((await write("surplus", { legalEntityId: "ld", warehouseId: "main", lines: many.slice(0, 501).map((itemId) => ({ itemId, quantity: "1" })) })).body).toMatchObject({ code: "TOO_MANY_LINES", max: 500 })
  }, 120_000)

  it("each kind has its own numbers, and another company sees none of the documents", async () => {
    as("admin")
    const item = await newItem()
    const opened = card(await write("opening", { legalEntityId: "ld", lines: [{ itemId: item, quantity: "1", warehouseId: "main" }] }))
    as("admin", OTHER)
    expect((await open("opening", opened.id)).status).toBe(404)
    expect(card(await write("opening", { legalEntityId: "other-firm", lines: [] })).number).toBe("OT00-000001")
    expect((await write("opening", { legalEntityId: "other-firm", lines: [{ itemId: item, quantity: "1", warehouseId: "other-main" }] })).body).toMatchObject({ code: "LINE_PROBLEM", field: "itemId" })
    expect((await loaded([["Nomenklatura", "Anbar", "Miqdar"], ["Quraşdırma", "İkinci anbar", "1"]])).body.data.bad[0].problems.map((one: { problem: string }) => one.problem)).toEqual(["unknownItem", "unknownWarehouse"])
  })

  it("the tenant's deletion takes the opening stock with it", async () => {
    as("admin", DOOMED)
    expect((await write("opening", { legalEntityId: "doomed-firm", date: at("2025-12-31"), post: true, lines: [{ itemId: "doomed-item", quantity: "3", warehouseId: "doomed-main" }] })).status).toBe(201)
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    const left = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT (SELECT count(*) FROM erp_document_lines WHERE "organizationId" = $1)::int AS lines, (SELECT count(*) FROM erp_documents WHERE "organizationId" = $1)::int AS documents`, DOOMED)) as { lines: number; documents: number }[]
    expect(left).toEqual([{ lines: 0, documents: 0 }])
  }, 120_000)
})

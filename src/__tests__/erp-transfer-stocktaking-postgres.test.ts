/**
 * «Перемещение товаров» and «Инвентаризация товаров» on a real Postgres (ERP card 018): one posting takes the goods off
 * one warehouse and puts them on the other, never beyond what is there; a stocktaking records the count and moves
 * nothing, and what differs goes into an «Оприходование» and a «Списание» of its own. The application connects as a role
 * without SUPERUSER and BYPASSRLS; the tables are made by the migrations; the real routes run under the real requireAuth.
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
  const name = `erp_transfer_${process.pid}_${Date.now()}`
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
const ORG = "erp-transfer-tenant"
const OTHER = "erp-transfer-other"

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

interface Line { itemId: string; itemName: string; quantity: string; price: string; accounted: string | null }
interface Card {
  id: string; kind: string; number: string; date: string; state: string; warehouseId: string | null; warehouseName: string; counterpartyId: string | null
  toWarehouseId: string | null; toWarehouseName: string; responsible: string; stocktaking: { id: string; number: string } | null
  lines: Line[]; commands: string[]; basedOn: string[]; updatedAt: string
}

describe.skipIf(!databaseUrl)("transfers and stocktakings on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let basedOn!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let fill!: typeof import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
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
  const made = async (kind: string, id: string, target: string) => call(basedOn.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/based-on`, "POST", { kind: target }), ctx({ kind, id })))
  const filled = async (kind: string, query: string) => call(fill.GET(req(`${WAREHOUSE}/documents/${kind}/fill?${query}`), ctx({ kind })))
  /** Goods to work with: so much of a new item on a warehouse from the first of May. */
  const stocked = async (quantity: string, warehouseId = "main", name = "Mal") => {
    const item = await newItem(name)
    expect((await posted("surplus", "2026-05-01", [{ itemId: item, quantity }], { warehouseId })).status).toBe(201)
    return item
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
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    basedOn = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    fill = await import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
    warehouse = await import("@/app/api/v1/warehouse/warehouses/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: {
          id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" },
          modules: { crm: true, accounting: true, warehouse: true },
        } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const [orgId, firm, place] of [[ORG, "ld", "main"], [OTHER, "other-firm", "other-main"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT" } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: place, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "third", code: "00-000003", name: "Üçüncü anbar" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "service", name: "Quraşdırma", unit: "saat", erpKind: "services", price: 40 } })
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

  it("u2-B-422: one posting takes the quantity off the sender and puts it on the recipient; the whole of the stock stays; never beyond what the sender has", async () => {
    as("admin")
    const item = await stocked("3")
    const refused = await posted("transfer", "2026-05-02", [{ itemId: item, quantity: "5" }], { toWarehouseId: "second" })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: "NEGATIVE_STOCK", itemId: item, warehouse: "Əsas anbar", missing: "2.000" })
    expect([await stock(item), await stock(item, "second")]).toEqual(["3.000", "0.000"])
    const moved = card(await posted("transfer", "2026-05-02", [{ itemId: item, quantity: "2" }], { toWarehouseId: "second" }))
    expect(moved.state).toBe("posted")
    expect((await moves(moved.id)).map((one) => [one.warehouseId, one.direction, one.q]).sort()).toEqual([["main", "out", "2.000"], ["second", "in", "2.000"]])
    // Both lines stand in one posting.
    const [postings] = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM erp_postings WHERE "documentId" = $1`, moved.id)) as { n: number }[]
    expect(postings.n).toBe(1)
    expect([await stock(item), await stock(item, "second")]).toEqual(["1.000", "2.000"])
    // What has left the recipient since cannot be taken back.
    expect((await posted("writeoff", "2026-05-03", [{ itemId: item, quantity: "2" }], { warehouseId: "second" })).status).toBe(201)
    expect((await unposting("transfer", moved.id)).body).toMatchObject({ code: "NEGATIVE_STOCK", warehouse: "İkinci anbar" })
    expect((await posted("transfer", "2026-05-02", [{ itemId: item, quantity: "1" }])).body).toMatchObject({ code: "REQUIRED", field: "toWarehouseId" })
  })

  it("u2-B-421: the head names the sender and the recipient, the lines the item and the quantity; the list carries both warehouses", async () => {
    as("admin")
    const item = await newItem()
    const written = card(await write("transfer", { legalEntityId: "ld", warehouseId: "main", toWarehouseId: "second", comment: "Mağazaya", lines: [{ itemId: item, quantity: "4", price: "9" }] }))
    expect(written).toMatchObject({ kind: "transfer", state: "draft", warehouseName: "Əsas anbar", toWarehouseId: "second", toWarehouseName: "İkinci anbar", comment: "Mağazaya" })
    expect(written.lines[0]).toMatchObject({ quantity: "4.000", price: "0.00", accounted: null })
    const row = (await list("transfer")).body.data.documents.find((one: Card) => one.id === written.id)
    expect(row).toMatchObject({ number: written.number, warehouseName: "Əsas anbar", toWarehouseName: "İkinci anbar", legalEntityName: "LD TEST MMC", comment: "Mağazaya" })
    expect((await write("transfer", { legalEntityId: "ld", warehouseId: "main", toWarehouseId: "other-main", lines: [] })).body).toMatchObject({ code: "WAREHOUSE_NOT_FOUND", field: "toWarehouseId" })
    // The recipient a document names stays; no other kind has one.
    await write("transfer", { legalEntityId: "ld", warehouseId: "main", toWarehouseId: "third", lines: [] })
    expect((await call(warehouse.DELETE(req(`${WAREHOUSE}/warehouses/third`, "DELETE"), ctx({ id: "third" })))).body.code).toBe("WAREHOUSE_IN_USE")
    expect(card(await write("writeoff", { legalEntityId: "ld", warehouseId: "main", toWarehouseId: "second", lines: [] })).toWarehouseId).toBeNull()
  })

  it("u2-B-425: «Требование-накладная» is made from a transfer, on the warehouse the goods came to", async () => {
    as("admin")
    const item = await stocked("5")
    const moved = card(await posted("transfer", "2026-05-02", [{ itemId: item, quantity: "5" }], { toWarehouseId: "second" }))
    expect(moved.basedOn).toEqual(["requisition"])
    const given = card(await made("transfer", moved.id, "requisition"))
    expect([given.kind, given.state, given.warehouseId, given.lines.map((one) => [one.itemId, one.quantity])]).toEqual(["requisition", "draft", "second", [[item, "5.000"]]])
    expect((await made("transfer", moved.id, "sale")).body.code).toBe("BASED_ON_UNKNOWN")
  })

  it("u2-B-431: the head of a stocktaking — the warehouse, who is in charge of it on this day, the organization, the comment; the list", async () => {
    as("admin")
    await rls.runWithRlsBypass(() => prisma.erpWarehouseResponsible.create({ data: { organizationId: ORG, warehouseId: "main", validFrom: new Date("2020-01-01T00:00:00Z"), fullName: "Aynur Quliyeva" } }))
    const opened = (await call(fresh.GET(req(`${WAREHOUSE}/documents/stocktaking/new`), ctx({ kind: "stocktaking" })))).body.data.document
    expect(opened).toMatchObject({ warehouseId: "main", responsible: "Aynur Quliyeva" })
    const written = card(await write("stocktaking", { legalEntityId: "ld", warehouseId: "main", responsible: " Aynur Quliyeva ", comment: "İllik sayım", lines: [] }))
    expect(written).toMatchObject({ warehouseName: "Əsas anbar", responsible: "Aynur Quliyeva", comment: "İllik sayım" })
    const row = (await list("stocktaking")).body.data.documents.find((one: Card) => one.id === written.id)
    expect(row).toMatchObject({ warehouseName: "Əsas anbar", responsible: "Aynur Quliyeva", legalEntityName: "LD TEST MMC" })
  })

  it("u2-B-432: a line holds the counted quantity and the one of the books at the document's date; one sent without the latter gets it from the books", async () => {
    as("admin")
    const item = await stocked("10")
    await posted("writeoff", "2026-05-20", [{ itemId: item, quantity: "4" }])
    const at10 = card(await write("stocktaking", { legalEntityId: "ld", warehouseId: "main", date: at("2026-05-10"), lines: [{ itemId: item, quantity: "9" }] }))
    expect(at10.lines[0]).toMatchObject({ quantity: "9.000", accounted: "10.000" })
    const later = card(await write("stocktaking", { legalEntityId: "ld", warehouseId: "main", date: at("2026-05-21"), lines: [{ itemId: item, quantity: "9" }, { itemId: item, quantity: "1", accounted: "2,5" }] }))
    expect(later.lines.map((one) => one.accounted)).toEqual(["6.000", "2.500"])
    expect((await write("stocktaking", { legalEntityId: "ld", warehouseId: "main", lines: [{ itemId: item, quantity: "9", accounted: "çox" }] })).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "accounted" })
  })

  it("u2-B-433: a posted stocktaking changes no stock and leaves nothing in the books", async () => {
    as("admin")
    const item = await stocked("10")
    const counted = card(await posted("stocktaking", "2026-05-10", [{ itemId: item, quantity: "3" }]))
    expect([counted.state, counted.lines[0].accounted]).toEqual(["posted", "10.000"])
    expect([await stock(item), await moves(counted.id)]).toEqual(["10.000", []])
    const again = card(await rewrite("stocktaking", counted.id, { legalEntityId: "ld", warehouseId: "main", date: counted.date, lines: [{ itemId: item, quantity: "4", accounted: "10" }], updatedAt: counted.updatedAt }))
    expect([again.state, again.number, again.lines[0].quantity]).toEqual(["posted", counted.number, "4.000"])
    expect(card(await unposting("stocktaking", counted.id)).state).toBe("draft")
    const [postings] = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM erp_postings WHERE "documentId" = $1`, counted.id)) as { n: number }[]
    expect([postings.n, await stock(item)]).toEqual([0, "10.000"])
  })

  it("u2-B-434: the surplus and the shortage go into two documents of their own, with the lines that differ", async () => {
    as("admin")
    const [over, short, equal] = [await stocked("5"), await stocked("5"), await stocked("5")]
    const counted = card(await posted("stocktaking", "2026-05-10", [{ itemId: over, quantity: "7" }, { itemId: short, quantity: "4" }, { itemId: equal, quantity: "5" }]))
    expect(counted.basedOn).toEqual(["surplus", "writeoff"])
    const surplus = card(await made("stocktaking", counted.id, "surplus"))
    const writeoff = card(await made("stocktaking", counted.id, "writeoff"))
    expect([surplus.kind, surplus.state, surplus.warehouseId, surplus.lines.map((one) => [one.itemId, one.quantity])]).toEqual(["surplus", "draft", "main", [[over, "2.000"]]])
    expect([writeoff.kind, writeoff.state, writeoff.lines.map((one) => [one.itemId, one.quantity])]).toEqual(["writeoff", "draft", [[short, "1.000"]]])
    // Each names the stocktaking it stands on; until they are posted the stock is as it was.
    expect([surplus.stocktaking?.number, writeoff.stocktaking?.id]).toEqual([counted.number, counted.id])
    expect([await stock(over), await stock(short)]).toEqual(["5.000", "5.000"])
    for (const one of [surplus, writeoff]) {
      const lines = one.lines.map(({ itemId, quantity }) => ({ itemId, quantity }))
      // The form writes the stocktaking back; left out, it stays.
      expect(card(await rewrite(one.kind, one.id, { legalEntityId: "ld", warehouseId: "main", date: at("2026-05-10"), lines, post: true, updatedAt: one.updatedAt })).stocktaking?.id).toBe(counted.id)
    }
    expect([await stock(over), await stock(short), await stock(equal)]).toEqual(["7.000", "4.000", "5.000"])
    // Nothing of a kind — no document of it.
    const even = card(await posted("stocktaking", "2026-05-11", [{ itemId: equal, quantity: "5" }]))
    expect((await made("stocktaking", even.id, "surplus")).body.code).toBe("NO_SURPLUS")
    expect((await made("stocktaking", even.id, "writeoff")).body.code).toBe("NO_SHORTAGE")
  })

  it("u2-B-435#018: «Anbarda qalıqlar üzrə doldurmaq» gives what the warehouse holds at the document's date, item by item", async () => {
    as("admin")
    await rls.runWithRlsBypass(() => prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "fourth", code: "00-000004", name: "Dördüncü anbar" } }))
    const [first, second, gone] = [await stocked("8", "fourth", "Armatur"), await stocked("2.5", "fourth", "Bitum"), await stocked("1", "fourth", "Sement")]
    await posted("writeoff", "2026-05-05", [{ itemId: gone, quantity: "1" }], { warehouseId: "fourth" })
    await posted("writeoff", "2026-05-15", [{ itemId: first, quantity: "3" }], { warehouseId: "fourth" })
    const heldAt = async (day: string) => (await filled("stocktaking", `organization=ld&warehouse=fourth&at=${at(day)}`)).body.data.lines.map((one: { itemId: string; quantity: string }) => [one.itemId, one.quantity])
    expect(await heldAt("2026-05-10")).toEqual([[first, "8.000"], [second, "2.500"]])
    expect(await heldAt("2026-05-16")).toEqual([[first, "5.000"], [second, "2.500"]])
    expect(await heldAt("2026-04-30")).toEqual([])
    expect((await filled("stocktaking", "organization=ld&at=x")).status).toBe(400)
    as("admin", OTHER)
    expect((await filled("stocktaking", `organization=ld&warehouse=fourth&at=${at("2026-05-10")}`)).body.data.lines).toEqual([])
  })

  it("goods given out with an earlier day than the rest stand below zero in the books; the count finds none on the shelf, and the surplus brings the books to it", async () => {
    as("admin")
    const item = await stocked("5")
    await posted("writeoff", "2026-05-10", [{ itemId: item, quantity: "5" }])
    await posted("writeoff", "2026-05-05", [{ itemId: item, quantity: "3" }])
    expect(await stock(item)).toBe("-3.000")
    const held = (await filled("stocktaking", `organization=ld&warehouse=main&at=${at("2026-05-20")}`)).body.data.lines.find((one: { itemId: string }) => one.itemId === item)
    expect(held.quantity).toBe("-3.000")
    const counted = card(await posted("stocktaking", "2026-05-20", [{ itemId: item, quantity: "0", accounted: held.quantity }]))
    expect(counted.lines[0]).toMatchObject({ quantity: "0.000", accounted: "-3.000" })
    expect(card(await made("stocktaking", counted.id, "surplus")).lines.map((one) => [one.itemId, one.quantity])).toEqual([[item, "3.000"]])
  })

  it("«İnventarizasiya üzrə doldurmaq» gives «Оприходование» the surplus of the chosen stocktaking; another company's is not named", async () => {
    as("admin")
    const [over, short] = [await stocked("5", "main", "Taxta"), await stocked("5")]
    const counted = card(await posted("stocktaking", "2026-05-10", [{ itemId: over, quantity: "6" }, { itemId: short, quantity: "1" }]))
    const lines = (await filled("surplus", `stocktaking=${counted.id}`)).body.data.lines
    expect(lines).toEqual([expect.objectContaining({ itemId: over, quantity: "1.000", unit: "ədəd" })])
    const by = card(await write("surplus", { legalEntityId: "ld", warehouseId: "main", stocktakingId: counted.id, lines: [{ itemId: over, quantity: "1" }] }))
    expect(by.stocktaking).toMatchObject({ id: counted.id, number: counted.number })
    expect(card(await rewrite("surplus", by.id, { legalEntityId: "ld", warehouseId: "main", stocktakingId: null, lines: [], updatedAt: by.updatedAt })).stocktaking).toBeNull()
    as("admin", OTHER)
    expect((await filled("surplus", `stocktaking=${counted.id}`)).status).toBe(404)
    expect((await write("surplus", { legalEntityId: "other-firm", stocktakingId: counted.id, lines: [] })).body.code).toBe("STOCKTAKING_NOT_FOUND")
  })
})

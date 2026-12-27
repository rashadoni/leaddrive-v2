/**
 * «Реализация» on a real Postgres (ERP card 016): goods leave the warehouse of the head; nothing is sold beyond what is
 * there — on the document's date, at the end of a later month, today; opposite sales at once; a sale made from a CRM
 * invoice, counted again, the difference shown and the invoice left as it is; «Отгружен»; the invoice of a posted sale
 * edited whole and not deleted; «Связанные документы». The application connects as a role without SUPERUSER and
 * BYPASSRLS; the tables are made by the migrations; the real routes run under the real requireAuth.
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
  const name = `erp_sales_${process.pid}_${Date.now()}`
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
const INVOICES = "http://localhost:3000/api/v1/invoices"
const ORG = "erp-sales-tenant"
const OTHER = "erp-sales-other"
const DOOMED = "erp-sales-doomed"
const PLAIN = "erp-sales-no-warehouse"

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

interface Line { lineNo: number; itemId: string; quantity: string; price: string; amount: string; vatRate: string; vat: string; total: string }
interface Card {
  id: string; kind: string; number: string; date: string; state: string; legalEntityId: string; warehouseId: string | null; warehouseName: string
  counterpartyId: string | null; counterpartyName: string; operation: string | null; incomingNumber: string; incomingDate: string | null
  invoiceId: string | null; invoice: { id: string; number: string; total: string; currency: string } | null; bankAccount: string
  lines: Line[]; commands: string[]; totals: { amount: string; vat: string; total: string }; updatedAt: string
}
interface Linked { kind: string; id: string; number: string; depth: number; current: boolean; total: string; state: string | null }

describe.skipIf(!databaseUrl)("«Реализация» and the CRM invoice on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let basedOn!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let linked!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
  let invoicePicker!: typeof import("@/app/api/v1/warehouse/invoices/route")
  let invoiceOfSale!: typeof import("@/app/api/v1/warehouse/invoices/[id]/route")
  let shipment!: typeof import("@/app/api/v1/warehouse/invoices/shipment/route")
  let invoices!: typeof import("@/app/api/v1/invoices/route")
  let invoice!: typeof import("@/app/api/v1/invoices/[id]/route")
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
  const posting = (kind: string, id: string) => call(post.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/post`, "POST", {}), ctx({ kind, id })))
  const unposting = (kind: string, id: string) => call(unpost.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/unpost`, "POST", {}), ctx({ kind, id })))
  const line = (itemId: string, quantity: string, price = "10") => ({ itemId, quantity, price })
  const at = (day: string) => `${day}T10:00:00`
  const receipt = (day: string, lines: object[], more: object = {}) =>
    write("receipt", { legalEntityId: "ld", counterpartyId: "buyer", warehouseId: "main", date: at(day), lines, post: true, ...more })
  const sale = (day: string, lines: object[], more: object = {}) =>
    write("sale", { legalEntityId: "ld", counterpartyId: "buyer", warehouseId: "main", date: at(day), lines, post: true, ...more })
  /** A sale's body as it is written again from what the card holds. */
  const again = (one: Card, more: object = {}) => ({
    legalEntityId: one.legalEntityId, counterpartyId: one.counterpartyId, warehouseId: one.warehouseId, date: one.date, invoiceId: one.invoiceId ?? undefined,
    lines: one.lines.map(({ itemId, quantity, price, vatRate }) => ({ itemId, quantity, price, vatRate })), updatedAt: one.updatedAt, ...more,
  })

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
    `SELECT "itemId", "warehouseId", direction, quantity::text AS q FROM wh_stock_moves WHERE "documentId" = $1 ORDER BY "postingId", "lineNo"`, id)) as Promise<{ itemId: string; warehouseId: string; direction: string; q: string }[]>
  /** A CRM invoice made by the CRM's own route. */
  const newInvoice = async (lines: object[], more: object = {}) => {
    const made = await call(invoices.POST(req(INVOICES, "POST", { title: "Hesab", companyId: "buyer", currency: "AZN", includeVat: true, taxRate: 0.18, issueDate: "2026-05-05", items: lines, ...more })))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    return made.body.data as { id: string; invoiceNumber: string; totalAmount: number; items: { name: string }[] }
  }
  const invoiceRow = (id: string) => rls.runWithTenant(ORG, () => prisma.invoice.findFirst({ where: { id }, include: { items: { orderBy: { sortOrder: "asc" } } } })) as Promise<Record<string, unknown> | null>
  const fromInvoice = (id: string) => call(fresh.GET(req(`${WAREHOUSE}/documents/sale/new?invoice=${id}`), ctx({ kind: "sale" })))
  /** «Создать на основании» of an invoice: the form it opens, written as the screen sends it. */
  const saleOf = async (id: string, more: object = {}) => {
    const { document: opened } = (await fromInvoice(id)).body.data as { document: { counterpartyId: string; warehouseId: string; priceMode: string; lines: { itemId: string; quantity: string; price: string; vatRate: string }[] } }
    return write("sale", {
      legalEntityId: "ld", counterpartyId: opened.counterpartyId, warehouseId: opened.warehouseId, priceMode: opened.priceMode, invoiceId: id, date: at("2026-05-20"),
      lines: opened.lines.map(({ itemId, quantity, price, vatRate }) => ({ itemId, quantity, price, vatRate })), ...more,
    })
  }
  const shippedNow = async () => (await call(shipment.GET(req(`${WAREHOUSE}/invoices/shipment`), undefined as never))).body.data.shipped as string[]
  const linkedOf = async (kind: string, id: string) => (await call(linked.GET(req(`${WAREHOUSE}/documents/${kind}/${id}/linked`), ctx({ kind, id })))).body.data.linked as Linked[]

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
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    basedOn = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    linked = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
    invoicePicker = await import("@/app/api/v1/warehouse/invoices/route")
    invoiceOfSale = await import("@/app/api/v1/warehouse/invoices/[id]/route")
    shipment = await import("@/app/api/v1/warehouse/invoices/shipment/route")
    invoices = await import("@/app/api/v1/invoices/route")
    invoice = await import("@/app/api/v1/invoices/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, DOOMED, PLAIN]) {
        await prisma.organization.create({ data: {
          id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" },
          modules: { crm: true, sales: true, finance: true, accounting: id !== PLAIN, warehouse: id !== PLAIN },
        } })
        for (const role of ["admin", "procurement"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
        }
        await prisma.company.create({ data: { organizationId: id, id: id === ORG ? "buyer" : `${id}-buyer`, name: "Alıcı MMC" } })
      }
      for (const [orgId, firm, warehouse] of [[ORG, "ld", "main"], [OTHER, "other-firm", "other-main"], [DOOMED, "doomed-firm", "doomed-main"]]) {
        await prisma.erpLegalEntity.create({ data: {
          organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT",
          ...(firm === "ld" ? { bankName: "Test Bank ASC", bankAccount: "AZ00TEST00000000000000000001" } : {}),
        } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: warehouse, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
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

  it("u2-B-414#016: posting takes the quantity off the warehouse of the head; «Отменить проведение» brings it back; a correction leaves one version", async () => {
    as("admin")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    await receipt("2026-05-01", [line(item, "10")], { warehouseId: "second" })
    const made = await sale("2026-05-10", [line(item, "3"), line(item, "1.5")])
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const sold = card(made)
    expect([sold.kind, sold.state, sold.number]).toEqual(["sale", "posted", "LD00-000001"])
    // One «Расход» of the head's warehouse; the other warehouse is untouched.
    expect(await moves(sold.id)).toEqual([{ itemId: item, warehouseId: "main", direction: "out", q: "4.500" }])
    expect([await stock(item), await stock(item, "second")]).toEqual(["5.500", "10.000"])
    // Corrected in the same document: a storno below zero and the new line.
    const corrected = card(await rewrite("sale", sold.id, { ...again(sold), lines: [line(item, "2")] }))
    expect([corrected.number, corrected.state]).toEqual([sold.number, "posted"])
    expect(await stock(item)).toBe("8.000")
    expect((await moves(sold.id)).map((one) => [one.direction, one.q]).sort()).toEqual([["out", "-4.500"], ["out", "2.000"], ["out", "4.500"]])
    expect(card(await unposting("sale", sold.id)).state).toBe("draft")
    expect(await stock(item)).toBe("10.000")
    // Without the warehouse or the counterparty it is not posted.
    expect((await sale("2026-05-10", [line(item, "1")], { warehouseId: undefined })).body).toMatchObject({ code: "REQUIRED", field: "warehouseId" })
    expect((await sale("2026-05-10", [line(item, "1")], { counterpartyId: undefined })).body).toMatchObject({ code: "REQUIRED", field: "counterpartyId" })
  })

  it("u2-B-312: no more is sold than there is on the warehouse at the document's date and time; the refusal names the goods, and nothing is written", async () => {
    as("admin")
    const item = await newItem("Çimərlik çətiri")
    await receipt("2026-05-10", [line(item, "5")])
    const before = (await list("sale")).body.data.documents.length
    const refused = await sale("2026-05-11", [line(item, "3"), line(item, "2.5")])
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: "NEGATIVE_STOCK", itemId: item, warehouse: "Əsas anbar", at: "2026-05-11T10:00:00", line: 2, stock: "5.000", missing: "0.500" })
    expect(refused.body.item).toContain("Çimərlik çətiri")
    expect((await list("sale")).body.data.documents.length).toBe(before)
    expect(await stock(item)).toBe("5.000")
    // There is enough now, but there was nothing yet at the sale's own moment — a second before the receipt.
    expect((await sale("2026-05-10", [line(item, "1")], { date: "2026-05-10T09:59:59" })).body).toMatchObject({ code: "NEGATIVE_STOCK", at: "2026-05-10T09:59:59", missing: "1.000" })
    expect((await sale("2026-05-10", [line(item, "1")])).status).toBe(201)
    // Written without posting it holds any quantity: the check belongs to posting.
    const draft = card(await sale("2026-05-12", [line(item, "100")], { post: false }))
    expect(draft.state).toBe("draft")
    expect((await posting("sale", draft.id)).body.code).toBe("NEGATIVE_STOCK")
    expect(card(await open("sale", draft.id)).state).toBe("draft")
    // Another warehouse's goods do not help.
    await receipt("2026-05-10", [line(item, "50")], { warehouseId: "second" })
    expect((await posting("sale", draft.id)).body.code).toBe("NEGATIVE_STOCK")
  })

  it("u2-B-313: a sale is asked about its own moment alone — with an earlier day it passes, whatever the later days come to; the refusal names the line, what there is and what is missing", async () => {
    as("admin")
    const [item, other] = [await newItem(), await newItem()]
    await receipt("2026-05-01", [line(item, "10"), line(other, "10")])
    const july = card(await sale("2026-07-10", [line(item, "8")]))
    // On the 10th of June there are ten: five of them go, and July runs short by three. Nothing is said of it.
    expect((await sale("2026-06-10", [line(item, "5")])).status).toBe(201)
    expect(await stock(item)).toBe("-3.000")
    // More than there was on the day is refused, and nothing is written.
    const before = (await list("sale")).body.data.documents.length
    expect((await sale("2026-06-11", [line(other, "1"), line(item, "2"), line(item, "4")])).body).toMatchObject({ code: "NEGATIVE_STOCK", itemId: item, at: "2026-06-11T10:00:00", line: 3, stock: "5.000", missing: "1.000" })
    expect((await sale("2026-07-11", [line(item, "1")])).body).toMatchObject({ code: "NEGATIVE_STOCK", line: 1, stock: "-3.000", missing: "4.000" })
    expect((await list("sale")).body.data.documents.length).toBe(before)
    // The sale of July stays as it is while its quantity stands; a new quantity is asked about its own moment again.
    expect((await posting("sale", july.id)).status).toBe(200)
    expect((await rewrite("sale", july.id, { ...again(card(await open("sale", july.id))), lines: [line(item, "7")] })).body).toMatchObject({ code: "NEGATIVE_STOCK", at: "2026-07-10T10:00:00", line: 1, stock: "5.000", missing: "2.000" })
    expect((await rewrite("sale", july.id, { ...again(card(await open("sale", july.id))), lines: [line(item, "5")] })).status).toBe(200)
    expect(await stock(item)).toBe("0.000")
  })

  it("u2-B-313: a cancelled or marked receipt is asked at the end of every later month and today", async () => {
    as("admin")
    const item = await newItem()
    const came = card(await receipt("2026-05-01", [line(item, "10")]))
    await sale("2026-07-10", [line(item, "8")])
    expect((await sale("2026-06-10", [line(item, "2")])).status).toBe(201)
    expect(await stock(item)).toBe("0.000")
    // The receipt whose goods are sold is not cancelled, and not corrected below what is sold; no line of it is to blame.
    const cancelled = (await unposting("receipt", came.id)).body
    expect(cancelled).toMatchObject({ code: "NEGATIVE_STOCK", at: "2026-06-30T23:59:59", missing: "2.000" })
    expect([cancelled.line, cancelled.stock]).toEqual([undefined, undefined])
    expect((await rewrite("receipt", came.id, { ...again(came), lines: [line(item, "9")] })).body).toMatchObject({ code: "NEGATIVE_STOCK", at: "2026-07-31T23:59:59", missing: "1.000" })
    // Moved past the end of the month of the first sale it would leave that month short.
    expect((await rewrite("receipt", came.id, { ...again(came), date: at("2026-07-05") })).body).toMatchObject({ code: "NEGATIVE_STOCK", at: "2026-06-30T23:59:59", missing: "2.000" })
    expect(card(await open("receipt", came.id))).toMatchObject({ state: "posted", date: at("2026-05-01") })
    // Corrected upwards it passes: the storno half alone takes the total below zero, the whole correction does not.
    const now = card(await open("receipt", came.id))
    const more = await rewrite("receipt", came.id, { ...again(now), lines: [line(item, "12")] })
    expect(more.status, JSON.stringify(more.body)).toBe(200)
    expect(await stock(item)).toBe("2.000")
  })

  it("u2-B-312: opposite sales of the same goods at once — neither takes the stock below zero, none hangs", async () => {
    as("admin")
    const [one, two] = [await newItem(), await newItem()]
    await receipt("2026-05-01", [line(one, "5"), line(two, "5")])
    const pair = await Promise.all([sale("2026-05-10", [line(one, "3"), line(two, "3")]), sale("2026-05-10", [line(two, "3"), line(one, "3")])])
    expect(pair.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(pair.find((answer) => answer.status === 409)?.body.code).toBe("NEGATIVE_STOCK")
    expect([await stock(one), await stock(two)]).toEqual(["2.000", "2.000"])
    const rest = await Promise.all(Array.from({ length: 4 }, () => sale("2026-05-11", [line(one, "1")])))
    expect(rest.map((answer) => answer.status).sort()).toEqual([201, 201, 409, 409])
    expect(await stock(one)).toBe("0.000")
  })

  it("the database asks by itself: whatever writes the book, it does not take more than there was at its moment, nor take back what is gone", async () => {
    as("admin")
    const item = await newItem()
    const made = card(await receipt("2026-05-01", [line(item, "1")]))
    const head = (id: string, no: number, kind = "regular") => `INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', '${id}', '${made.id}', ${no}, '${kind}', true, '2026-05-10 10:00:00');`
    const move = (id: string, no: number, direction: string, quantity: number, on = "2026-05-10") => `INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, direction, quantity) VALUES ('${ORG}', '${id}', ${no}, '${made.id}', 'ld', '${item}', 'main', '${on} 10:00:00', '${direction}', ${quantity});`
    const run = (statements: string) => sql(scratch!.appDb, `BEGIN; SET LOCAL app.org_id = '${ORG}'; ${statements} COMMIT;`)
    expect(() => run(head("own-1", 90) + move("own-1", 1, "out", 2))).toThrow(/ERP_NEGATIVE_STOCK/)
    expect(() => run(head("own-2", 91) + move("own-2", 1, "sideways", 1))).toThrow(/direction/)
    // One is there on the 10th of May, and none the day before it came.
    expect(() => run(head("own-4", 93) + move("own-4", 1, "out", 1, "2026-04-30"))).toThrow(/ERP_NEGATIVE_STOCK/)
    expect(() => run(head("own-5", 94, "storno") + move("own-5", 1, "in", -2))).toThrow(/ERP_NEGATIVE_STOCK/)
    // Within one transaction the order of the halves does not matter.
    expect(() => run(head("own-3", 92) + move("own-3", 1, "out", 2) + move("own-3", 2, "in", 2))).not.toThrow()
    expect(await stock(item)).toBe("1.000")
  })

  it("u3-CH-01#016, u2-B-316: a sale is made from the invoice — its customer and its lines; «Заполнить» gives the same; the invoice makes no entries", async () => {
    as("admin")
    const [flour, sugar] = [await newItem("Un"), await newItem("Şəkər")]
    await receipt("2026-05-01", [line(flour, "10"), line(sugar, "10")])
    const bill = await newInvoice([
      { productId: flour, name: "Un", quantity: 2, unitPrice: 100 }, { productId: sugar, name: "Şəkər", quantity: 1.5, unitPrice: 10 },
      { productId: "service", name: "Quraşdırma", quantity: 1, unitPrice: 40 }, { name: "Çatdırılma", quantity: 1, unitPrice: 5 },
    ])
    const postings = async () => Number(((await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM erp_postings`))) as { n: number }[])[0].n)
    const before = await postings()
    const opened = (await fromInvoice(bill.id)).body.data.document
    expect(opened).toMatchObject({ counterpartyId: "buyer", counterpartyName: "Alıcı MMC", operation: "goods", warehouseId: "main", priceMode: "on_top", invoice: { id: bill.id, number: bill.invoiceNumber } })
    expect(opened.lines.map(({ itemId, quantity, price, vatRate }: Line) => [itemId, quantity, price, vatRate])).toEqual([[flour, "2.000", "100.00", "18"], [sugar, "1.500", "10.00", "18"]])
    // What «Товары (накладная)» does not take is named, not dropped in silence.
    expect(opened.left).toEqual([{ name: "Quraşdırma", reason: "service" }, { name: "Çatdırılma", reason: "noItem" }])
    const fill = (await call(invoiceOfSale.GET(req(`${WAREHOUSE}/invoices/${bill.id}?fill=1`), ctx({ id: bill.id })))).body.data.fill
    expect([fill.lines, fill.left]).toEqual([opened.lines, opened.left])
    // Opening and filling write nothing — neither a sale nor an entry of the invoice.
    expect(await postings()).toBe(before)
    expect((await call(invoiceOfSale.GET(req(`${WAREHOUSE}/invoices/${bill.id}`), ctx({ id: bill.id })))).body.data).toMatchObject({ sales: [], shipped: false, mayCreate: true })
    const made = card(await saleOf(bill.id, { post: true }))
    expect([made.state, made.invoiceId, made.invoice?.number]).toEqual(["posted", bill.id, bill.invoiceNumber])
    expect([await stock(flour), await stock(sugar)]).toEqual(["8.000", "8.500"])
    // The invoice is found by its number, and only the customer's own are offered once the customer is named.
    const pick = async (query: string) => ((await call(invoicePicker.GET(req(`${WAREHOUSE}/invoices?${query}`), undefined as never))).body.data.invoices as { id: string }[]).map((one) => one.id)
    expect(await pick(`search=${encodeURIComponent(bill.invoiceNumber)}`)).toEqual([bill.id])
    expect(await pick(`search=${encodeURIComponent(bill.invoiceNumber)}&counterparty=nobody`)).toEqual([])
  })

  it("u3-CH-02: the sale copies quantity, price and «% НДС» of the invoice's lines and counts the sum, the VAT and the total again", async () => {
    as("admin")
    const [one, two] = [await newItem(), await newItem()]
    const bill = await newInvoice([{ productId: one, name: "A", quantity: 850, unitPrice: 199.99 }, { productId: two, name: "B", quantity: 3, unitPrice: 20, discount: 25 }])
    const made = card(await saleOf(bill.id))
    expect(made.lines.map(({ quantity, price, amount, vatRate, vat, total }) => [quantity, price, amount, vatRate, vat, total])).toEqual([
      ["850.000", "199.99", "169991.50", "18", "30598.4700", "200589.97"], ["3.000", "15.00", "45.00", "18", "8.1000", "53.10"],
    ])
    expect(made.totals).toEqual({ amount: "170036.50", vat: "30606.57", total: "200643.07" })
    // An invoice without VAT gives «Без НДС»; its discount as a whole lies on every line.
    const bare = await newInvoice([{ productId: one, name: "A", quantity: 2, unitPrice: 100 }, { productId: two, name: "B", quantity: 1, unitPrice: 50 }], { includeVat: false, taxRate: 0, discountType: "fixed", discountValue: 25 })
    const plain = card(await saleOf(bare.id))
    expect(plain.lines.map(({ price, vatRate, total }) => [price, vatRate, total])).toEqual([["90.00", "none", "180.00"], ["45.00", "none", "45.00"]])
    expect([plain.totals.total, bare.totalAmount]).toEqual(["225.00", 225])
    // Another currency is not taken for manats.
    const dollars = await newInvoice([{ productId: one, name: "A", quantity: 1, unitPrice: 10 }], { currency: "USD" })
    expect((await fromInvoice(dollars.id)).body).toMatchObject({ code: "INVOICE_CURRENCY", currency: "USD" })
  })

  it("u3-CH-06: a discount that leaves a kopeck — the two totals stand side by side before posting, and the invoice is not rewritten", async () => {
    as("admin")
    const { totalDifference } = await import("@/lib/erp/sale-invoice")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    const bill = await newInvoice([{ productId: item, name: "A", quantity: 3, unitPrice: 3.33, discount: 10 }])
    expect(bill.totalAmount).toBe(10.61)
    const before = JSON.stringify(await invoiceRow(bill.id))
    const draft = card(await saleOf(bill.id))
    // 3,33 less 10 % is 2,997 — a price has two places: 3,00.
    expect([draft.state, draft.lines[0].price, draft.totals.total, draft.invoice?.total]).toEqual(["draft", "3.00", "10.62", "10.61"])
    expect(totalDifference(draft.totals.total, draft.invoice!)).toBe("0.01")
    expect(card(await posting("sale", draft.id)).state).toBe("posted")
    expect(JSON.stringify(await invoiceRow(bill.id))).toBe(before)
  })

  it("u3-CH-03#016: «Отгружен» is an invoice a posted sale names; not posted, cancelled or without a sale — «Не отгружен»", async () => {
    as("admin")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    const [bill, other] = [await newInvoice([{ productId: item, name: "A", quantity: 1, unitPrice: 10 }]), await newInvoice([{ productId: item, name: "A", quantity: 1, unitPrice: 10 }])]
    const draft = card(await saleOf(bill.id))
    expect(await shippedNow()).not.toContain(bill.id)
    await posting("sale", draft.id)
    expect(await shippedNow()).toContain(bill.id)
    expect(await shippedNow()).not.toContain(other.id)
    const seen = (await call(invoiceOfSale.GET(req(`${WAREHOUSE}/invoices/${bill.id}`), ctx({ id: bill.id })))).body.data
    expect(seen).toMatchObject({ shipped: true, sales: [{ id: draft.id, number: draft.number, state: "posted" }] })
    await unposting("sale", draft.id)
    expect(await shippedNow()).not.toContain(bill.id)
  })

  it("u3-CH-07: an invoice paid and shipped is edited whole — the sale, its movements and the stock stay; it is not deleted while the sale is posted", async () => {
    as("admin")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    const bill = await newInvoice([{ productId: item, name: "A", quantity: 4, unitPrice: 25 }])
    const made = card(await saleOf(bill.id, { post: true }))
    await rls.runWithTenant(ORG, () => prisma.invoice.updateMany({ where: { id: bill.id }, data: { status: "paid", paidAmount: 118, balanceDue: 0, paidAt: new Date("2026-05-21T00:00:00Z") } }))
    const movements = await moves(made.id)
    const edited = await call(invoice.PUT(req(`${INVOICES}/${bill.id}`, "PUT", {
      title: "Hesab, düzəliş", currency: "AZN", companyId: null, items: [{ productId: item, name: "A", quantity: 7, unitPrice: 30, discount: 0, sortOrder: 0 }],
    }), ctx({ id: bill.id })))
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    expect(edited.body.data).toMatchObject({ title: "Hesab, düzəliş", totalAmount: 247.8 })
    const after = card(await open("sale", made.id))
    expect([after.lines, after.totals, after.state, after.counterpartyId]).toEqual([made.lines, made.totals, "posted", "buyer"])
    expect(await moves(made.id)).toEqual(movements)
    expect(await stock(item)).toBe("6.000")
    // Deleting it is refused — by the route and by the database.
    const refused = await call(invoice.DELETE(req(`${INVOICES}/${bill.id}`, "DELETE"), ctx({ id: bill.id })))
    expect([refused.status, refused.body.code]).toEqual([409, "INVOICE_IN_POSTED_SALE"])
    expect(await invoiceRow(bill.id)).not.toBeNull()
    expect(() => sql(scratch!.adminDb, `DELETE FROM invoices WHERE id = '${bill.id}'`)).toThrow(/ERP_INVOICE_IN_POSTED_SALE/)
    // Not posted, the sale lets the invoice go and stays without it.
    await unposting("sale", made.id)
    expect((await call(invoice.DELETE(req(`${INVOICES}/${bill.id}`, "DELETE"), ctx({ id: bill.id })))).status).toBe(200)
    expect(card(await open("sale", made.id))).toMatchObject({ state: "draft", invoiceId: null, invoice: null })
    // An organization without «Склад» keeps the CRM's own rule: a paid invoice is not changed.
    as("admin", PLAIN)
    const crm = await call(invoices.POST(req(INVOICES, "POST", { title: "Hesab", companyId: `${PLAIN}-buyer`, items: [{ name: "A", quantity: 1, unitPrice: 10 }] })))
    await rls.runWithTenant(PLAIN, () => prisma.invoice.updateMany({ where: { id: crm.body.data.id }, data: { status: "paid" } }))
    expect((await call(invoice.PUT(req(`${INVOICES}/${crm.body.data.id}`, "PUT", { title: "X" }), ctx({ id: crm.body.data.id })))).status).toBe(400)
  })

  it("u4-D-1.1#016: «Связанные документы» — the sale shows the invoice or the receipt it was made from, and the ground shows the sale", async () => {
    as("admin")
    const item = await newItem()
    const came = card(await receipt("2026-05-01", [line(item, "10")]))
    const derived = card(await call(basedOn.POST(req(`${WAREHOUSE}/documents/receipt/${came.id}/based-on`, "POST", { kind: "sale" }), ctx({ kind: "receipt", id: came.id }))))
    const moved = card(await call(basedOn.POST(req(`${WAREHOUSE}/documents/receipt/${came.id}/based-on`, "POST", { kind: "transfer" }), ctx({ kind: "receipt", id: came.id }))))
    const tree = [["receipt", came.id, 0], ["transfer", moved.id, 1], ["sale", derived.id, 1]]
    const shape = (rows: Linked[]) => rows.map((one) => [one.kind, one.id, one.depth])
    // The same tree from either end; the one it is opened from is marked. The two made at one second stand in either order.
    for (const [kind, id] of [["sale", derived.id], ["receipt", came.id]] as const) {
      const rows = await linkedOf(kind, id)
      expect(shape(rows)[0]).toEqual(tree[0])
      expect(shape(rows).slice(1).sort()).toEqual(tree.slice(1).sort())
      expect(rows.filter((one) => one.current).map((one) => one.id)).toEqual([id])
    }
    const bill = await newInvoice([{ productId: item, name: "A", quantity: 1, unitPrice: 10 }])
    const made = card(await saleOf(bill.id, { post: true }))
    expect(await linkedOf("sale", made.id)).toMatchObject([
      { kind: "invoice", id: bill.id, number: bill.invoiceNumber, depth: 0, current: false, total: "11.80" }, { kind: "sale", id: made.id, depth: 1, current: true, state: "posted", total: "11.80" },
    ])
    // A document by itself stands alone.
    const alone = card(await sale("2026-05-10", [line(item, "1")]))
    expect(shape(await linkedOf("sale", alone.id))).toEqual([["sale", alone.id, 0]])
  })

  it("u2-B-411, u2-B-412: the list and the head — «Товары (накладная)», the invoice number and day, the customer's invoice, the warehouse, the organization's bank account", async () => {
    as("admin")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    const bill = await newInvoice([{ productId: item, name: "A", quantity: 2, unitPrice: 100 }])
    const made = card(await saleOf(bill.id, { post: true, incomingNumber: "mt 0000 0000 0321", incomingDate: "2026-05-20" }))
    expect(made).toMatchObject({ operation: "goods", incomingNumber: "MT000000000321", incomingDate: "2026-05-20", invoiceId: bill.id, bankAccount: "AZ00TEST00000000000000000001, Test Bank ASC" })
    const row = (await list("sale")).body.data.documents.find((one: Card) => one.id === made.id)
    expect(row).toMatchObject({ operation: "goods", counterpartyName: "Alıcı MMC", warehouseName: "Əsas anbar", totals: { amount: "200.00", vat: "36.00", total: "236.00" } })
    // «Товары (накладная)» takes goods only.
    expect((await sale("2026-05-10", [line("service", "1")])).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "itemId" })
  })

  it("the CRM's invoices keep their own right: who does not see them reads the sale without what the invoice says, and another company's invoice is not named", async () => {
    as("admin")
    const item = await newItem()
    await receipt("2026-05-01", [line(item, "10")])
    const bill = await newInvoice([{ productId: item, name: "A", quantity: 1, unitPrice: 10 }])
    const made = card(await saleOf(bill.id, { post: true }))
    as("procurement")
    const seen = card(await open("sale", made.id))
    expect([seen.invoiceId, seen.invoice, seen.commands]).toEqual([bill.id, null, []])
    expect((await linkedOf("sale", made.id)).map((one) => one.kind)).toEqual(["sale"])
    for (const route of [invoicePicker.GET(req(`${WAREHOUSE}/invoices`), undefined as never), shipment.GET(req(`${WAREHOUSE}/invoices/shipment`), undefined as never), invoiceOfSale.GET(req(`${WAREHOUSE}/invoices/${bill.id}`), ctx({ id: bill.id }))]) {
      expect((await call(route)).body.code).toBe("INVOICES_CLOSED")
    }
    as("admin", OTHER)
    expect((await fromInvoice(bill.id)).body.code).toBe("INVOICE_NOT_FOUND")
    expect((await write("sale", { legalEntityId: "other-firm", invoiceId: bill.id, lines: [] })).body.code).toBe("INVOICE_NOT_FOUND")
    expect((await call(shipment.GET(req(`${WAREHOUSE}/invoices/shipment`), undefined as never))).body.data.shipped).toEqual([])
    // Only a sale names an invoice.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET "invoiceId" = $1 WHERE kind = 'receipt'`, bill.id))).rejects.toThrow()
  })

  it("the tenant's deletion takes its posted sales and their invoices with it", async () => {
    as("admin", DOOMED)
    const body = { legalEntityId: "doomed-firm", counterpartyId: `${DOOMED}-buyer`, warehouseId: "doomed-main", post: true }
    expect((await write("receipt", { ...body, date: at("2026-05-01"), lines: [line("doomed-item", "3")] })).status).toBe(201)
    const bill = await call(invoices.POST(req(INVOICES, "POST", { title: "Hesab", companyId: `${DOOMED}-buyer`, items: [{ productId: "doomed-item", name: "Un", quantity: 1, unitPrice: 10 }] })))
    expect((await write("sale", { ...body, date: at("2026-05-02"), invoiceId: bill.body.data.id, lines: [line("doomed-item", "1")] })).status).toBe(201)
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    const left = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT (SELECT count(*) FROM invoices WHERE "organizationId" = $1)::int AS invoices, (SELECT count(*) FROM erp_documents WHERE "organizationId" = $1)::int AS documents`, DOOMED)) as { invoices: number; documents: number }[]
    expect(left).toEqual([{ invoices: 0, documents: 0 }])
  }, 120_000)
})

/**
 * «Поступление» from an incoming e-qaimə on a real Postgres (ERP card 024a): the invoice «Финансы» loaded opens a filled
 * receipt; what a supplier calls an item is said once; what is not goods is named beside it to the kopeck; one invoice is
 * one receipt and one debt, whoever presses and however often. The invoices come through the real import of the portal's
 * lines, the application connects as a role without SUPERUSER and BYPASSRLS, the tables are made by the migrations and
 * the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { EqaimeGlance, IncomingCard, IncomingList } from "@/lib/erp/eqaime-receipt"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_eqaime_receipt_${process.pid}_${Date.now()}`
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
const FINANCE = "http://localhost:3000/api/finance/e-qaime"
const ORG = "erp-incoming-tenant"
const OTHER = "erp-incoming-other"
const DOOMED = "erp-incoming-doomed"
/** Our company in the portal. */
const OURS = "1700123451"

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
  "20270323090000_erp_contracts_debt_facts", "20270324090000_erp_receipt_from_eqaime", "20270325090000_erp_cost_of_goods", "20270326090000_erp_document_entries",
  "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]

interface Card {
  id: string; number: string; state: string; counterpartyId: string | null; legalEntityId: string; incomingNumber: string; incomingDate: string | null; contractId: string | null
  lines: { itemId: string; quantity: string; price: string; amount: string; vatRate: string; total: string }[]
  totals: { amount: string; vat: string; total: string }; eqaime: EqaimeGlance | null; updatedAt: string; sums?: boolean
}
type PortalLine = Record<string, string | number>

describe.skipIf(!databaseUrl)("the receipt of an incoming e-qaimə on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let portal!: typeof import("@/app/api/finance/e-qaime/import/route")
  let finance!: typeof import("@/app/api/finance/e-qaime/route")
  let bill!: typeof import("@/app/api/finance/e-qaime/[id]/bill/route")
  let incoming!: typeof import("@/app/api/v1/warehouse/eqaime/route")
  let one!: typeof import("@/app/api/v1/warehouse/eqaime/[id]/route")
  let said!: typeof import("@/app/api/v1/warehouse/eqaime/[id]/lines/route")
  let supplierOf!: typeof import("@/app/api/v1/warehouse/eqaime/[id]/supplier/route")
  let tie!: typeof import("@/app/api/v1/warehouse/eqaime/[id]/tie/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let mark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
  let unmark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let books!: typeof import("@/app/api/v1/accounting/summary/route")
  let panel!: typeof import("@/app/api/v1/warehouse/summary/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  /** An administrator by the role, or a person with one of the profiles. */
  const as = (who: string, orgId = ORG) => {
    const role = who === "admin" ? "admin" : "sales"
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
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
  const good = (answer: { status: number; body: { data: unknown } }) => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const inTenant = <T>(run: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, run)
  const rows = <T>(statement: string, ...values: unknown[]) => inTenant(() => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let count = 0
  /** A supplier in the portal: a VÖEN and a name; with `card` the CRM knows it already. */
  const supplier = async (name: string, card = true) => {
    const at = ++count
    const [voen, id] = [`14${String(at).padStart(7, "0")}1`, `party-${at}`]
    if (card) await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `${name} MMC`, voen } }))
    return { voen, name: `${name} MMC`, id }
  }
  const item = async (name: string, unit = "ədəd", more: object = {}) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit, erpKind: "goods", price: 10, ...more } }))
    return id
  }
  const goods = (name: string, unit: string, quantity: number | string, cost: number | string, more: PortalLine = {}): PortalLine => ({ name, unit, quantity, price: 0, cost, vat18: cost, productType: "good", ...more })
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  /** The invoice through the import the accountant's browser calls; the id it got and its number. */
  const load = async (from: { voen: string; name: string }, items: PortalLine[], more: Record<string, unknown> = {}) => {
    const at = ++count
    const who = session.current
    as("admin", (more.orgId as string) ?? ORG)
    const { orgId: _orgId, ...fields } = more
    const invoice = {
      portalId: `p-${at}`, direction: "inbox", serialNumber: `MT2612${String(at).padStart(8, "0")}`, kind: "defaultInvoice", docType: "current", status: "approved", issuedAt: daysAgo(2),
      sender: { voen: from.voen, name: from.name }, receiver: { voen: OURS, name: "Nümunə Ticarət MMC" }, items, ...fields,
    }
    const answer = await call(portal.POST(req(`${FINANCE}/import`, "POST", { own: { voen: OURS, name: "Nümunə Ticarət MMC" }, invoices: [invoice] })))
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    session.current = who
    return { id: answer.body.data[0].id as string, serial: invoice.serialNumber, portalId: invoice.portalId, invoice }
  }
  const list = async (query = "") => good(await call(incoming.GET(req(`${WAREHOUSE}/eqaime${query}`)))) as IncomingList & { mayWrite: boolean }
  const read = async (id: string) => (good(await call(one.GET(req(`${WAREHOUSE}/eqaime/${id}`), ctx({ id })))) as { invoice: IncomingCard }).invoice
  const answer = (id: string, line: number, itemId: string | null, factor: string | number = "1") => call(said.PUT(req(`${WAREHOUSE}/eqaime/${id}/lines`, "PUT", { line, itemId, factor }), ctx({ id })))
  const answered = async (id: string, line: number, itemId: string | null, factor: string | number = "1") => (good(await answer(id, line, itemId, factor)) as { invoice: IncomingCard }).invoice
  const filled = async (id: string) => good(await call(fresh.GET(req(`${WAREHOUSE}/documents/receipt/new?eqaime=${id}`), ctx({ kind: "receipt" })))) as {
    sums: boolean; document: { legalEntityId: string | null; counterpartyId: string | null; counterpartyName: string; incomingNumber: string; incomingDate: string | null; priceMode: string; lines: Card["lines"] }
  }
  const contractOf = async (counterpartyId: string) => (good(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: "ld", counterpartyId, number: "1" })))) as { contract: { id: string } }).contract.id
  const write = (body: object) => call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", ...body }), ctx({ kind: "receipt" })))
  const card = (one: { status: number; body: { data: unknown } }) => (good(one) as { document: Card }).document
  const open = async (id: string) => card(await call(document.GET(req(`${WAREHOUSE}/documents/receipt/${id}`), ctx({ kind: "receipt", id }))))
  const press = (route: { POST: typeof post.POST }, id: string) => call(route.POST(req(`${WAREHOUSE}/documents/receipt/${id}/press`, "POST", {}), ctx({ kind: "receipt", id })))
  /** What the screen sends: the filled receipt, with the quantities that came. */
  const receive = async (id: string, more: { came?: Record<string, string>; post?: boolean; contractId?: string } = {}) => {
    const { document: draft, sums } = await filled(id)
    return write({
      eqaimeId: id, counterpartyId: draft.counterpartyId, incomingNumber: draft.incomingNumber, incomingDate: draft.incomingDate, priceMode: draft.priceMode, contractId: more.contractId ?? null, post: more.post ?? false,
      lines: draft.lines.map((line) => {
        const quantity = more.came?.[line.itemId] ?? line.quantity
        const part = (Number(line.amount) * Number(quantity)) / Number(line.quantity)
        return { itemId: line.itemId, quantity, vatRate: line.vatRate, ...(sums ? { price: line.price, amount: part.toFixed(2) } : {}) }
      }),
    })
  }
  const stock = async (itemId: string) => (await rows<{ q: string }>(`SELECT COALESCE(SUM(quantity), 0)::text AS q FROM wh_balances WHERE "itemId" = $1`, itemId))[0].q
  const kopecks = (text: string) => Math.round(Number(text) * 100)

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
    portal = await import("@/app/api/finance/e-qaime/import/route")
    finance = await import("@/app/api/finance/e-qaime/route")
    bill = await import("@/app/api/finance/e-qaime/[id]/bill/route")
    incoming = await import("@/app/api/v1/warehouse/eqaime/route")
    one = await import("@/app/api/v1/warehouse/eqaime/[id]/route")
    said = await import("@/app/api/v1/warehouse/eqaime/[id]/lines/route")
    supplierOf = await import("@/app/api/v1/warehouse/eqaime/[id]/supplier/route")
    tie = await import("@/app/api/v1/warehouse/eqaime/[id]/tie/route")
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    mark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
    unmark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    books = await import("@/app/api/v1/accounting/summary/route")
    panel = await import("@/app/api/v1/warehouse/summary/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, DOOMED]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true } } })
        await prisma.erpLegalEntity.create({ data: { organizationId: id, id: id === ORG ? "ld" : `${id}-firm`, shortName: "nt", name: "Nümunə Ticarət MMC", prefix: "NT", voen: OURS } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld2", shortName: "n2", name: "Nümunə Xidmət MMC", prefix: "NX", voen: "1700999991" } })
      for (const who of ["storekeeper", "viewer", "accountant"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold, and what suppliers call our items belongs to one tenant", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
    const [table] = await rows<{ on: boolean; forced: boolean; policy: string }>(`
      SELECT c.relrowsecurity AS "on", c.relforcerowsecurity AS forced, p.qual AS policy FROM pg_class c
        JOIN pg_policies p ON p.tablename = c.relname AND p.policyname = 'tenant_isolation' WHERE c.relname = 'erp_supplier_items'`)
    expect(table).toMatchObject({ on: true, forced: true })
    expect(table.policy).not.toContain("rls_bypass")
  })

  it("u3-E-12: an e-qaimə that lies in «Финансы» opens a filled «Поступление»; it is written unposted, corrected by what came and posted by the storekeeper", async () => {
    const [kofe, beans, sugar] = [await supplier("Kofe İdxal", false), await item("Qəhvə dənəli 1 kq"), await item("Şəkər tozu", "kq")]
    const { id, serial } = await load(kofe, [goods("Lavazza Crema e Aroma dənəli qəhvə 1kq", "yeşik", 4, 696), goods("Şəkər ağ, kisədə", "kisə", 2, 115, { vat18: 0, vatFree: 115 })], { issuedAt: daysAgo(1) })
    as("admin")
    const waiting = (await list()).rows.find((row) => row.id === id)
    expect(waiting).toMatchObject({ serial, supplier: "Kofe İdxal MMC", asks: 2, total: "936.28", receipt: null, refusal: null, goods: ["Lavazza Crema e Aroma dənəli qəhvə 1kq", "Şəkər ağ, kisədə"] })
    expect((good(await call(panel.GET(req(`${WAREHOUSE}/summary`)))) as { incoming: number }).incoming).toBeGreaterThan(0)
    // The supplier has no card: it is offered, and one press makes it — once — with the invoice's name and VÖEN.
    expect((await read(id)).supplier).toEqual({ name: "Kofe İdxal MMC", voen: kofe.voen, companyId: null })
    const make = () => call(supplierOf.POST(req(`${WAREHOUSE}/eqaime/${id}/supplier`, "POST", {}), ctx({ id })))
    const made = (good(await make()) as { supplier: { id: string; name: string } }).supplier
    expect((good(await make()) as { supplier: { id: string } }).supplier.id).toBe(made.id)
    expect(await rows(`SELECT name, voen FROM companies WHERE voen = $1`, kofe.voen)).toEqual([{ name: "Kofe İdxal MMC", voen: kofe.voen }])
    await answered(id, 1, beans, 12)
    await answered(id, 2, sugar, "50")
    const { document: draft } = await filled(id)
    expect(draft).toMatchObject({ legalEntityId: "ld", counterpartyId: made.id, counterpartyName: "Kofe İdxal MMC", incomingNumber: serial, priceMode: "on_top" })
    expect(draft.incomingDate).toBe((await read(id)).day)
    expect(draft.lines.map(({ itemId, quantity, amount, vatRate }) => ({ itemId, quantity, amount, vatRate }))).toEqual([
      { itemId: beans, quantity: "48.000", amount: "696.00", vatRate: "18" }, { itemId: sugar, quantity: "100.000", amount: "115.00", vatRate: "none" },
    ])
    // Opened, nothing is written; saved, it is a draft and no goods have moved.
    expect(await rows(`SELECT 1 FROM erp_documents WHERE "eqaimeId" = $1`, id)).toEqual([])
    const contractId = await contractOf(made.id)
    const written = card(await receive(id, { came: { [beans]: "46" }, contractId }))
    expect([written.state, written.incomingNumber, await stock(beans)]).toEqual(["draft", serial, "0"])
    expect((await list("?view=accepted")).rows.find((row) => row.id === id)?.receipt).toMatchObject({ id: written.id, number: written.number, state: "draft", authorName: "admin" })
    as("storekeeper")
    expect(card(await press(post, written.id)).state).toBe("posted")
    expect([await stock(beans), await stock(sugar)]).toEqual(["46.000", "100.000"])
    // Less came than the invoice says: it is named, and the debt is of what came (the owner's word of 24 December).
    as("accountant")
    const posted = await open(written.id)
    expect(posted.lines.map((line) => line.amount)).toEqual(["667.00", "115.00"])
    expect(posted.totals.total).toBe("902.06")
    expect(posted.eqaime).toMatchObject({ id, serial, total: "936.28", difference: "34.22", cancelled: false, short: [{ itemId: beans, itemName: "Qəhvə dənəli 1 kq", unit: "ədəd", expected: "48.000", came: "46.000" }] })
    expect((good(await call(debts.GET(req(`${ACCOUNTING}/contracts?party=${made.id}`)))) as { debt: string }).debt).toBe("902.06")
  })

  it("u3-E-12a: what a supplier's line is and how many units are in one of theirs is said once and kept for that supplier; a likely name is only offered", async () => {
    as("admin")
    const [first, second] = [await supplier("İçki Evi"), await supplier("Sərin Su")]
    const water = await item("Su Sirab 0.5 l")
    const line = (quantity: number, cost: number, name = "Sirab suyu 0.5l") => goods(name, "qutu", quantity, cost)
    const one = await load(first, [line(3, 36)])
    const opened = await read(one.id)
    expect(opened.lines[0].answer).toBeNull()
    expect(opened.lines[0].likely.map((it) => it.id)).toContain(water)
    // Until the line is an item the receipt is not written at all, posted or not.
    const early = { eqaimeId: one.id, counterpartyId: first.id, lines: [{ itemId: water, quantity: "3", price: "12" }] }
    for (const press of [false, true]) expect((await write({ ...early, post: press })).body).toMatchObject({ code: "EQAIME_LINES", count: 1 })
    expect((await filled(one.id)).document.lines).toEqual([])
    // What cannot be a quantity is not kept, a service is not put on a shelf, a stranger's item is not found.
    for (const factor of ["0", "-2", "bir", 2_000_000]) expect((await answer(one.id, 1, water, factor)).body.code, String(factor)).toBe("EQAIME_FACTOR")
    expect((await answer(one.id, 1, await item("Çatdırılma", "ədəd", { erpKind: "services" }))).body).toMatchObject({ code: "LINE_PROBLEM", problem: "service" })
    expect((await answer(one.id, 1, "nobody")).body.code).toBe("ITEM_NOT_FOUND")
    expect((await answer(one.id, 9, water)).body.code).toBe("EQAIME_LINE_UNKNOWN")
    expect((await answered(one.id, 1, water, "24")).lines[0].answer).toEqual({ itemId: water, itemName: "Su Sirab 0.5 l", itemUnit: "ədəd", factor: "24" })
    // Three boxes of 24 are 72 pieces on the shelf, for the invoice's own sum.
    const contractId = await contractOf(first.id)
    const box = card(await receive(one.id, { post: true, contractId }))
    expect([await stock(water), box.lines[0].amount, box.lines[0].price]).toEqual(["72.000", "36.00", "0.50"])
    // The next invoice of the supplier asks nothing, however the words are spaced and written; another supplier is asked anew.
    const next = await load(first, [line(1, 12, "  SİRAB  suyu 0.5L ")])
    expect((await list()).rows.find((row) => row.id === next.id)).toMatchObject({ asks: 0 })
    expect((await filled(next.id)).document.lines).toMatchObject([{ itemId: water, quantity: "24.000" }])
    const stranger = await load(second, [line(1, 12)])
    expect((await read(stranger.id)).lines[0].answer).toBeNull()
    // The same words in another unit are another line.
    const loose = await load(first, [goods("Sirab suyu 0.5l", "ədəd", 10, 5)])
    expect((await read(loose.id)).lines[0].answer).toBeNull()
    // Said anew for the next invoices, the receipt that is written stays as it was.
    await answered(next.id, 1, water, 12)
    expect((await filled(next.id)).document.lines[0].quantity).toBe("12.000")
    expect((await open(box.id)).eqaime).toMatchObject({ short: [], difference: "0.00" })
  })

  it("u3-E-12b: services and the lines that are not goods stay out of the receipt and are named with their sums; together they are the invoice to the kopeck", async () => {
    as("admin")
    const [kerpic, brick, wine] = [await supplier("Gəncə Kərpic"), await item("Kərpic"), await item("Çaxır")]
    // As the portal writes them: six places, a line without VAT, the road tax and the excise beside the sums.
    const { id } = await load(kerpic, [
      goods("Kərpic qırmızı", "ədəd", 1000, 222.711876), goods("Çaxır 0.7", "ədəd", 7, "33.333333", { excise: "4.115" }), goods("Palet (qaytarılır)", "ədəd", 3, 15),
      { name: "Daşınma", unit: "xidmət", quantity: 1, price: 50, cost: 50, vatFree: 50, roadTax: 1.5, productType: "service" },
    ])
    const asked = await read(id)
    expect(asked.lines.map((line) => line.service)).toEqual([false, false, false, true])
    await answered(id, 1, brick)
    await answered(id, 2, wine)
    const all = await answered(id, 3, null)
    expect(all.outside.map(({ name, kind }) => [kind, name])).toEqual(expect.arrayContaining([["line", "Palet (qaytarılır)"], ["line", "Daşınma"], ["excise", ""], ["roadTax", ""]]))
    expect(all.outside.find((one) => one.name === "Daşınma")?.total).toBe("50.00")
    const contractId = await contractOf(kerpic.id)
    const receipt = card(await receive(id, { post: true, contractId }))
    expect(receipt.lines.map((line) => [line.itemId, line.amount])).toEqual([[brick, "222.71"], [wine, "33.33"]])
    const named = receipt.eqaime!.outside
    expect(kopecks(receipt.totals.total) + named.reduce((sum, one) => sum + kopecks(one.total), 0)).toBe(kopecks(receipt.eqaime!.total))
    expect(receipt.eqaime).toMatchObject({ total: all.total, short: [], difference: "0.00" })
    // «Не товар» is remembered as well: the next invoice with it asks nothing.
    const next = await load(kerpic, [goods("Palet (qaytarılır)", "ədəd", 1, 5)])
    expect((await list("?view=outside")).rows.map((row) => row.id)).toContain(next.id)
    expect((await list()).rows.map((row) => row.id)).not.toContain(next.id)
  })

  it("u3-E-12v: one e-qaimə is one receipt however often it is pressed; what is not a purchase of goods is refused with its reason; marked for deletion, the invoice is free again", async () => {
    as("admin")
    const [duz, salt] = [await supplier("Duz Evi"), await item("Duz", "kq")]
    const contractId = await contractOf(duz.id)
    const { id, invoice } = await load(duz, [goods("Duz", "kq", 10, 10)])
    await answered(id, 1, salt)
    // Two presses at once: one receipt, and the other is told which.
    const both = await Promise.all([receive(id, { post: true, contractId }), receive(id, { post: true, contractId })])
    expect(both.map((one) => one.status).sort()).toEqual([201, 409])
    const first = card(both.find((one) => one.status === 201)!)
    expect(both.find((one) => one.status === 409)!.body).toMatchObject({ code: "EQAIME_TAKEN", documentId: first.id })
    expect([await stock(salt), (await read(id)).receipt?.id]).toEqual(["10.000", first.id])
    // The database holds the same without the program.
    await expect(rows(`INSERT INTO erp_documents ("organizationId", id, "legalEntityId", kind, number, "numberYear", date, state, "priceMode", operation, "counterpartyId", "warehouseId", "postingNo", "updatedAt", "eqaimeId") VALUES ($1, 'second', 'ld', 'receipt', 'NT00-999999', 2026, '2026-05-10 10:00', 'draft', 'on_top', 'goods', $2, 'main', 0, now(), $3)`, ORG, duz.id, id)).rejects.toThrow(/erp_documents_eqaime_key|23505/)
    // Marked for deletion it lets the invoice go; taken by another receipt, it does not come back.
    expect(card(await press(mark, first.id)).state).toBe("marked")
    expect((await list()).rows.map((row) => row.id)).toContain(id)
    const second = card(await receive(id, { post: true, contractId }))
    expect((await press(unmark, first.id)).body).toMatchObject({ code: "EQAIME_TAKEN", documentId: second.id })
    expect(await stock(salt)).toBe("10.000")
    // Not received, and why.
    const line = [goods("Duz", "kq", 1, 1)]
    const refused = async (more: Record<string, unknown>, reason: string) => {
      const odd = await load(duz, line, more)
      expect((await read(odd.id)).refusal, reason).toBe(reason)
      expect((await write({ eqaimeId: odd.id, counterpartyId: duz.id, contractId, lines: [{ itemId: salt, quantity: "1", price: "1" }] })).body, reason).toMatchObject({ code: "EQAIME_REFUSED", reason })
      return odd.id
    }
    const dead = await refused({ status: "cancelled" }, "cancelled")
    await refused({ kind: "advanceInvoice" }, "advance")
    await refused({ kind: "returnInvoice" }, "return")
    await refused({ direction: "outbox", sender: { voen: OURS, name: "Nümunə Ticarət MMC" }, receiver: { voen: duz.voen, name: duz.name } }, "outgoing")
    const now = await list()
    expect(now.rows.map((row) => row.id)).not.toContain(dead)
    expect(now.refused.find((row) => row.id === dead)?.refusal).toBe("cancelled")
    // Taken back by the supplier after the goods came: the document stands, the warning is at it and at the accountant.
    const before = await open(second.id)
    await load(duz, invoice.items, { portalId: invoice.portalId, serialNumber: invoice.serialNumber, status: "cancelled" })
    const after = await open(second.id)
    expect([after.state, after.totals, after.updatedAt, after.eqaime?.cancelled]).toEqual([before.state, before.totals, before.updatedAt, true])
    expect(await stock(salt)).toBe("10.000")
    expect((good(await call(books.GET(req(`${ACCOUNTING}/summary`)))) as { summary: { cancelled: unknown } }).summary.cancelled).toEqual({ count: 1, first: [{ documentId: second.id, number: second.number, serial: invoice.serialNumber, supplier: duz.name }] })
    expect((await list("?view=accepted")).refused[0]).toMatchObject({ id, refusal: "cancelled", receipt: { id: second.id } })
  })

  it("u3-E-12g: one invoice is one debt — its bill in «Финансы» and its receipt name each other, and a receipt typed by hand is tied, not written twice", async () => {
    as("admin")
    const [cay, tea] = [await supplier("Çay Evi"), await item("Çay qara")]
    const contractId = await contractOf(cay.id)
    const { id, serial } = await load(cay, [goods("Çay qara 500q", "ədəd", 10, 100)])
    await answered(id, 1, tea)
    const billed = good(await call(bill.POST(req(`${FINANCE}/${id}/bill`, "POST", {}), ctx({ id })))) as { id?: string; billId?: string }
    expect(billed).toBeTruthy()
    const receipt = card(await receive(id, { post: true, contractId }))
    expect(receipt.eqaime?.billed).toBe(true)
    const shown = (await call(finance.GET(req(`${FINANCE}?direction=inbox&q=${serial}`)))).body.data.groups.flatMap((group: { rows: { id: string }[] }) => group.rows).find((row: { id: string }) => row.id === id)
    expect(shown).toMatchObject({ receipt: { id: receipt.id, number: receipt.number }, pay: { key: `bill-${billed.billId}` } })
    const owed = async () => good(await call(debts.GET(req(`${ACCOUNTING}/contracts?party=${cay.id}`)))) as { debt: string; contracts: { invoices: { id: string; incomingNumber: string; amount: string }[] }[] }
    expect((await owed()).contracts.flatMap((row) => row.invoices.map(({ id: at, incomingNumber, amount }) => [at, incomingNumber, amount]))).toEqual([[receipt.id, serial, "118.00"]])
    // The second invoice came with the goods, and the storekeeper had typed its receipt by hand.
    const next = await load(cay, [goods("Çay qara 500q", "ədəd", 5, 50)])
    const typed = card(await write({ counterpartyId: cay.id, contractId, incomingNumber: next.serial, incomingDate: daysAgo(2).slice(0, 10), lines: [{ itemId: tea, quantity: "5", price: "10", vatRate: "18" }], post: true }))
    expect((await read(next.id)).similar).toMatchObject({ id: typed.id, number: typed.number })
    expect((await receive(next.id, { post: true, contractId })).body).toMatchObject({ code: "EQAIME_SIMILAR", documentId: typed.id })
    const tied = (documentId: string) => call(tie.POST(req(`${WAREHOUSE}/eqaime/${next.id}/tie`, "POST", { documentId }), ctx({ id: next.id })))
    // Only the receipt with this very number is this invoice's.
    expect((await tied(receipt.id)).body.code).toBe("DOCUMENT_NOT_FOUND")
    expect((await tied(typed.id)).status).toBe(200)
    expect((await tied(typed.id)).body.code).toBe("EQAIME_TAKEN")
    expect([(await read(next.id)).receipt?.id, (await open(typed.id)).eqaime?.serial]).toEqual([typed.id, next.serial])
    expect((await owed()).debt).toBe("177.00")
    expect(await stock(tea)).toBe("15.000")
  })

  it("the storekeeper receives without the sums: none is in any answer, and the document has the invoice's own", async () => {
    const [un, flour] = [await supplier("Un Kombinatı"), await item("Un ən əla", "kq")]
    as("admin")
    await contractOf(un.id)
    const { id } = await load(un, [goods("Un 50kq", "kisə", 2, 71.37), { name: "Daşınma", unit: "xidmət", quantity: 1, price: 10, cost: 10, vatFree: 10, productType: "service" }])
    as("storekeeper")
    expect((await list()).rows.find((row) => row.id === id)?.total).toBeNull()
    await answered(id, 1, flour, 50)
    const seen = await read(id)
    expect([seen.net, seen.vat, seen.total, ...seen.lines.flatMap((line) => [line.price, line.amount, line.total]), ...seen.outside.map((one) => one.total)].every((sum) => /^0(\.0+)?$/.test(sum))).toBe(true)
    expect(seen.outside.map((one) => one.name)).toEqual(["Daşınma"])
    const fill = await filled(id)
    expect([fill.sums, fill.document.lines.map((line) => [line.quantity, line.amount])]).toEqual([false, [["100.000", "0.00"]]])
    const written = card(await receive(id, { came: { [flour]: "50" }, post: true }))
    expect([written.sums, written.totals.total, written.eqaime?.difference, written.eqaime?.total]).toEqual([false, "0.00", "0.00", "0.00"])
    expect(written.eqaime?.short).toMatchObject([{ itemId: flour, expected: "100.000", came: "50.000" }])
    as("accountant")
    // Half of 71,37 is 35,685: to the kopeck, half away from zero.
    expect((await open(written.id)).lines).toMatchObject([{ quantity: "50.000", amount: "35.69", vatRate: "18" }])
    expect((await open(written.id)).eqaime?.difference).not.toBe("0.00")
  })

  it("who only looks receives nothing, and another tenant sees neither the invoice nor what was said of it", async () => {
    const [bal, honey] = [await supplier("Bal Evi"), await item("Bal")]
    const { id } = await load(bal, [goods("Bal çiçək", "ədəd", 1, 10)])
    as("viewer")
    expect((await list()).mayWrite).toBe(false)
    expect((await answer(id, 1, honey)).status).toBe(403)
    expect((await write({ eqaimeId: id, counterpartyId: bal.id, lines: [] })).status).toBe(403)
    as("admin")
    await answered(id, 1, honey)
    as("admin", OTHER)
    expect((await list()).rows).toEqual([])
    expect((await call(one.GET(req(`${WAREHOUSE}/eqaime/${id}`), ctx({ id })))).status).toBe(404)
    expect((await answer(id, 1, honey)).status).toBe(404)
    expect((await call(fresh.GET(req(`${WAREHOUSE}/documents/receipt/new?eqaime=${id}`), ctx({ kind: "receipt" })))).status).toBe(404)
    // The same supplier and words there are asked anew: the memory is a tenant's own.
    const theirs = await load(bal, [goods("Bal çiçək", "ədəd", 1, 10)], { orgId: OTHER })
    expect((await read(theirs.id)).lines[0].answer).toBeNull()
  })

  it("the invoices of another company of ours stand under it, and a tenant that is deleted takes all of it along", async () => {
    as("admin")
    expect((await list("?organization=ld2")).rows).toEqual([])
    expect((await list("?organization=ld&view=accepted")).rows.length).toBeGreaterThan(0)
    await rls.runWithRlsBypass(async () => {
      await prisma.company.create({ data: { organizationId: DOOMED, id: "doomed-party", name: "Təchizatçı MMC", voen: "1400000991" } })
      await prisma.product.create({ data: { organizationId: DOOMED, id: "doomed-item", name: "Un", unit: "ədəd", erpKind: "goods" } })
    })
    const { id } = await load({ voen: "1400000991", name: "Təchizatçı MMC" }, [goods("Un", "ədəd", 3, 30)], { orgId: DOOMED })
    as("admin", DOOMED)
    await answered(id, 1, "doomed-item")
    card(await write({ legalEntityId: `${DOOMED}-firm`, warehouseId: `${DOOMED}-main`, counterpartyId: "doomed-party", eqaimeId: id, lines: [{ itemId: "doomed-item", quantity: "3", price: "10", vatRate: "18" }] }))
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    expect(() => sql(scratch!.adminDb, `DO $$ BEGIN
      IF ${["erp_supplier_items", "e_qaime_invoices", "erp_documents"].map((table) => `EXISTS (SELECT 1 FROM "${table}" WHERE "organizationId" = '${DOOMED}')`).join(" OR ")} THEN RAISE EXCEPTION 'rows of the deleted tenant are left'; END IF; END $$`)).not.toThrow()
  }, 120_000)
})

/**
 * What a posted document writes to the accounts, on a real Postgres (ERP card 026): «Движения документа» — the entries
 * with their analytics, the debt, the VAT; the sale with the VAT split off and without it, by the policy of its month;
 * the documents that name an account themselves; the documents posted before the card. The application connects as a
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
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { PolicyFields } from "@/lib/erp/accounting-settings"
import type { Movements } from "@/lib/erp/movements-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_cost_${process.pid}_${Date.now()}`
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
/** The cost is kept from January; a tenant beside it; one from before the card. */
const ORG = "erp-entries-tenant"
const OTHER = "erp-entries-other"
const OLD = "old-tenant"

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
]
const THIS_CARD = "20270326090000_erp_document_entries"

/** A write-off and a requisition posted while neither kept an account: their value left, and nothing was said of it. */
const BEFORE_THE_CARD = `BEGIN; SET LOCAL app.org_id = '${OLD}';
INSERT INTO organizations (id, name, slug, modules, "updatedAt") VALUES ('${OLD}', 'old', '${OLD}', '{"crm":true,"accounting":true,"warehouse":true}', now());
INSERT INTO products (id, "organizationId", name, unit, "erpKind", price, "updatedAt") VALUES ('old-item', '${OLD}', 'Un', 'ədəd', 'goods', 10, now());
INSERT INTO erp_legal_entities ("organizationId", id, "shortName", name, prefix, "updatedAt") VALUES ('${OLD}', 'old-firm', 'old', 'KÖHNƏ MMC', 'KO', now());
INSERT INTO erp_accounts ("organizationId", id, code, name, kind, supplied) VALUES ('${OLD}', '731.09', '731.09', 'Əvəzsiz olaraq verilmiş aktivlər', 'A', true);
INSERT INTO erp_warehouses ("organizationId", id, code, name, "updatedAt") VALUES ('${OLD}', 'old-main', '00-000001', 'Əsas anbar', now());
INSERT INTO erp_posting_settings ("organizationId", "costFrom", "updatedAt") VALUES ('${OLD}', '2026-01-01', now());
INSERT INTO erp_documents ("organizationId", id, "legalEntityId", kind, number, "numberYear", date, state, "priceMode", "warehouseId", "postingNo") VALUES
  ('${OLD}', 'old-found', 'old-firm', 'surplus', 'KO00-000001', 2026, '2026-05-10 10:00', 'posted', 'on_top', 'old-main', 1),
  ('${OLD}', 'old-lost', 'old-firm', 'writeoff', 'KO00-000001', 2026, '2026-05-11 10:00', 'posted', 'on_top', 'old-main', 1);
INSERT INTO erp_document_lines ("organizationId", "documentId", "lineNo", "itemId", quantity, price, amount, "vatRate", vat, total) VALUES
  ('${OLD}', 'old-found', 1, 'old-item', 10, 20, 200, 'none', 0, 200), ('${OLD}', 'old-lost', 1, 'old-item', 1, 0, 0, 'none', 0, 0);
INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES
  ('${OLD}', 'old-p1', 'old-found', 1, 'regular', true, '2026-05-10 10:00'), ('${OLD}', 'old-p2', 'old-lost', 1, 'regular', true, '2026-05-11 10:00');
INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity, direction) VALUES
  ('${OLD}', 'old-p1', 1, 'old-found', 'old-firm', 'old-item', 'old-main', '2026-05-10 10:00', 10, 'in'), ('${OLD}', 'old-p2', 1, 'old-lost', 'old-firm', 'old-item', 'old-main', '2026-05-11 10:00', 1, 'out');
INSERT INTO wh_value_entries ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "layerId", date, direction, quantity, amount) VALUES
  ('${OLD}', 'old-p1', 1, 'old-found', 'old-firm', 'old-item', 'old-found', '2026-05-10 10:00', 'in', 10, 200), ('${OLD}', 'old-p2', 1, 'old-lost', 'old-firm', 'old-item', 'old-found', '2026-05-11 10:00', 'out', 1, 20);
COMMIT;`

interface Card { id: string; number: string; date: string; state: string; costAccount: string; costItemId: string; costItemName: string; accountsOpen?: boolean; lines: { itemId: string }[]; totals: { amount: string; vat: string; total: string }; updatedAt: string }

describe.skipIf(!databaseUrl)("what a posted document writes to the accounts on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let start!: typeof import("@/app/api/v1/accounting/cost/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let missing!: typeof import("@/app/api/v1/accounting/not-reflected/route")
  let choice!: typeof import("@/app/api/v1/accounting/document-accounts/route")
  let policy!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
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
  const card = (answer: { status: number; body: { data: { document: Card } } }) => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data.document }
  const at = (day: string) => `${day}T10:00:00`
  const write = (kind: string, body: object) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", legalEntityId: "ld", ...(kind === "opening" ? {} : { warehouseId: "main" }), ...body }), ctx({ kind })))
  const posted = async (kind: string, day: string, lines: object[], more: object = {}) => card(await write(kind, { date: at(day), lines, post: true, ...more }))
  const open = async (kind: string, id: string) => card(await call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id }))))
  const repost = async (kind: string, id: string) => card(await call(post.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/post`, "POST", {}), ctx({ kind, id }))))
  const unposting = async (kind: string, id: string) => card(await call(unpost.POST(req(`${WAREHOUSE}/documents/${kind}/${id}/unpost`, "POST", {}), ctx({ kind, id }))))
  /** «Записать» over the document as it stands now. */
  const rewrite = async (kind: string, id: string, body: object) => {
    const { updatedAt } = card(await call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id }))))
    return call(document.PATCH(req(`${WAREHOUSE}/documents/${kind}/${id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", ...body, updatedAt }), ctx({ kind, id })))
  }
  const inTenant = <T>(run: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, run)
  const rows = <T>(statement: string, ...values: unknown[]) => inTenant(() => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>
  const asked = (id: string) => call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))
  /** «Движения документа» as the window gets them. */
  const moves = async (id: string) => { const answer = await asked(id); expect(answer.status, JSON.stringify(answer.body)).toBe(200); return answer.body.data.movements as Movements }
  /** An entry in a line: Дт, Кт, the sum. */
  const brief = (one: Movements) => one.entries.map(({ kind, debit, credit, amount }) => [kind, debit.code, credit.code, amount])
  const words = (side: Movements["entries"][number]["debit"]) => side.about.map((one) => (one.document ? one.document.id : one.text))

  let count = 0
  const item = async (name = "Mal", erpKind = "goods") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${count}`, unit: "ədəd", erpKind, price: 10 } }))
    return id
  }
  const party = async (kind: "supplier" | "customer", legalEntityId = "ld") => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `Tərəfdaş ${count}` } }))
    const made = await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId, counterpartyId: id, number: "1", date: "2026-01-01" })))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    return { id, name: `Tərəfdaş ${count}` }
  }
  const line = (itemId: string, quantity: string, price: string, vatRate = "18") => ({ itemId, quantity, price, vatRate })
  /** Goods on the shelf of an organization, bought at a price without VAT. */
  const bought = async (goods: string, quantity: string, price: string, legalEntityId = "ld", day = "2026-01-05") =>
    posted("receipt", day, [line(goods, quantity, price)], { legalEntityId, counterpartyId: (await party("supplier", legalEntityId)).id })
  const sell = (customer: string, lines: object[], legalEntityId = "ld", day = "2026-02-02") => posted("sale", day, lines, { legalEntityId, counterpartyId: customer })
  /** «Учётная политика» from a month: what is not named stays as the month before had it. */
  const setPolicy = async (legalEntityId: string, validFrom: string, change: Partial<PolicyFields>) => {
    const read = (await call(policy.GET(req(`${ACCOUNTING}/legal-entities/${legalEntityId}/policy`), ctx({ id: legalEntityId })))).body.data.policy as { records: (PolicyFields & { id: string; validFrom: string })[]; seen: string }
    const { id: _id, validFrom: _month, ...before } = read.records.find((one) => one.validFrom <= validFrom)!
    const answer = await call(policy.POST(req(`${ACCOUNTING}/legal-entities/${legalEntityId}/policy`, "POST", { ...before, ...change, validFrom, seen: read.seen, isNew: !read.records.some((one) => one.validFrom === validFrom) }), ctx({ id: legalEntityId })))
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body.data as { repost: { from: string; to: string } | null }
  }
  const SPLIT = { vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" }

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
${MIGRATIONS.map((one) => readFileSync(`prisma/migrations/${one}/migration.sql`, "utf8")).join("\n")}`)
    sql(scratch!.adminDb, BEFORE_THE_CARD)
    sql(scratch!.adminDb, `BEGIN; ${readFileSync(`prisma/migrations/${THIS_CARD}/migration.sql`, "utf8")}
${readFileSync("prisma/migrations/20270327090000_erp_manual_operations/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270330090000_erp_stock_at_own_moment/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270331090000_erp_money_directories/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270401090000_erp_payments/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270402090000_erp_payment_entries/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270403090000_erp_payment_vat/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270403150000_erp_statement_lines/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270404090000_erp_advance_offset/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270405090000_erp_crm_invoices_adjustment/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270406090000_erp_vat_offset/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270407090000_erp_returns/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270408090000_erp_vat_deposit/migration.sql", "utf8")} COMMIT;
BEGIN; ${readFileSync("prisma/migrations/20270409090000_erp_opening_balances/migration.sql", "utf8")} COMMIT;
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    start = await import("@/app/api/v1/accounting/cost/route")
    policy = await import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    missing = await import("@/app/api/v1/accounting/not-reflected/route")
    choice = await import("@/app/api/v1/accounting/document-accounts/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      // «ld» as a new organization has it; «split» with the VAT split off; «turn» changes its policy.
      for (const [id, prefix] of [["ld", "LD"], ["split", "SP"], ["turn", "TU"], ["wide", "WI"]]) await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `${prefix} TEST MMC`, prefix } })
      for (const id of [ORG, OTHER, OLD]) await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      for (const who of ["storekeeper", "sales", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    as("admin")
    expect((await call(start.PUT(req(`${ACCOUNTING}/cost`, "PUT", { from: "2026-01-01" })))).status).toBe(200)
    await setPolicy("split", "2026-01", SPLIT)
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

  it("u4-D-2.1: «Движения документа» of a posted document — its kind, number and day; only read, by whoever reads the books", async () => {
    as("admin")
    const goods = await item()
    const came = await bought(goods, "10", "10")
    expect((await moves(came.id)).document).toMatchObject({ id: came.id, kind: "receipt", number: came.number, date: "2026-01-05T10:00:00", legalEntityName: "LD TEST MMC" })
    const draft = card(await write("receipt", { date: at("2026-01-06"), lines: [line(goods, "1", "10")] }))
    expect(await asked(draft.id)).toMatchObject({ status: 409, body: { code: "DOCUMENT_NOT_POSTED" } })
    expect((await asked("nobody")).status).toBe(404)
    expect((await call(movements.GET(req(`${ACCOUNTING}/movements`)))).status).toBe(400)
    expect(Object.keys(movements)).toEqual(["GET"])
    for (const [who, status] of [["accountant", 200], ["chief", 200], ["viewer", 200], ["storekeeper", 403], ["sales", 403]] as const) {
      as(who)
      expect((await asked(came.id)).status, who).toBe(status)
    }
    as("admin", OTHER)
    expect((await asked(came.id)).status).toBe(404)
  })

  it("u4-D-2.2: an entry has its day, both accounts, the sum and the analytics each account keeps; an account of goods has the quantity", async () => {
    as("admin")
    const [goods, supplier] = [await item("Qəhvə"), await party("supplier")]
    const came = await posted("receipt", "2026-01-05", [line(goods, "500", "100")], { counterpartyId: supplier.id })
    const [stock, vat, ...more] = (await moves(came.id)).entries
    expect(more).toEqual([])
    expect(stock).toMatchObject({ kind: "purchase.goods", date: "2026-01-05T10:00:00", amount: "50000.00", debit: { code: "205.01", quantity: "500.000", unit: "ədəd" }, credit: { code: "531.01", quantity: null } })
    expect(stock.debit.name).toBe("Anbarlarda olan mallar")
    // The goods and the batch, which is the receipt itself; the counterparty, the contract and the settlement document.
    expect(stock.debit.about.map((one) => one.kind)).toEqual(["items", "batches"])
    expect([words(stock.debit)[1], words(stock.credit)]).toEqual([came.id, [supplier.name, "1, 01.01.2026", came.id]])
    expect(vat).toMatchObject({ kind: "purchase.vat", amount: "9000.00", debit: { code: "241.03", quantity: null } })
    expect(words(vat.debit)).toEqual([supplier.name, came.id])
  })

  it("u3-S-01#026: with the VAT split off a sale gives the revenue without VAT by its lines and the VAT to 217.АВ; 521.02 is not touched", async () => {
    as("admin")
    const [goods, other, customer] = [await item(), await item(), await party("customer", "split")]
    const came = await bought(goods, "500", "100", "split")
    await bought(other, "10", "50", "split")
    const sold = await sell(customer.id, [line(goods, "100", "200")], "split")
    const seen = await moves(sold.id)
    expect(brief(seen)).toEqual([["sale.cost", "701.01", "205.01", "10000.00"], ["sale.revenue", "211.01", "601.01.1", "20000.00"], ["sale.vat", "211.01", "217.АВ", "3600.00"]])
    const [cost, revenue, vat] = seen.entries
    expect([words(cost.credit)[1], cost.credit.quantity, revenue.credit.quantity, vat.credit.quantity]).toEqual([came.id, "100.000", "100.000", null])
    expect(words(revenue.debit)).toEqual([customer.name, "1, 01.01.2026", sold.id])
    expect(revenue.credit.about.find((one) => one.kind === "vatRates")?.text).toBe("18")
    expect(words(vat.credit)).toEqual([customer.name, sold.id])
    // By the lines; the VAT of the invoice is one entry however many goods it has.
    const two = await moves((await sell(customer.id, [line(goods, "10", "200"), line(other, "1", "100"), line(other, "1", "40", "0")], "split")).id)
    expect(brief(two).filter(([kind]) => kind !== "sale.cost").sort()).toEqual([
      ["sale.revenue", "211.01", "601.01.1", "100.00"], ["sale.revenue", "211.01", "601.01.1", "2000.00"], ["sale.revenue", "211.01", "601.01.1", "40.00"], ["sale.vat", "211.01", "217.АВ", "378.00"],
    ])
  })

  it("u3-S-01a#026: not split off, the revenue stands with VAT and the VAT goes to 521.02 the same day; the debt and «НДС Продажи» say the invoice as it is", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer")]
    await bought(goods, "500", "100")
    const sold = await sell(customer.id, [line(goods, "100", "200")])
    const seen = await moves(sold.id)
    expect(brief(seen)).toEqual([["sale.cost", "701.01", "205.01", "10000.00"], ["sale.revenue", "211.01", "601.01.1", "23600.00"], ["sale.vat", "211.01", "521.02", "3600.00"]])
    expect(seen.due).toMatchObject([{ party: customer.name, net: "20000.00", vat: "3600.00", byRate: [{ rate: "18", net: "20000.00" }] }])
    expect(seen.saleVat).toMatchObject([{ net: "20000.00", vat: "3600.00" }])
    // The customer owes the invoice once, and the VAT is recognized the day of the sale.
    expect(await rows(`SELECT SUM(amount)::text AS owed FROM erp_settlements WHERE "documentId" = $1`, sold.id)).toEqual([{ owed: "23600.00" }])
    expect(await rows(`SELECT event, amount::text AS net, vat::text AS vat FROM erp_vat_events WHERE "documentId" = $1 ORDER BY event`, sold.id)).toEqual([{ event: "charged", net: "20000.00", vat: "3600.00" }, { event: "recognized", net: "20000.00", vat: "3600.00" }])
    const list = (await call(debts.GET(req(`${ACCOUNTING}/contracts?side=customer&party=${customer.id}`)))).body.data
    expect(list.contracts[0].invoices).toMatchObject([{ id: sold.id, amount: "23600.00", charged: "20000.00", chargedVat: "3600.00", paid: "0.00" }])
  })

  it("u3-S-02: «НДС Продажи» of a sale — the customer, the kind of the goods, the rate, the day, the sum and the VAT", async () => {
    as("admin")
    const [goods, free, customer] = [await item(), await item(), await party("customer", "split")]
    await bought(goods, "10", "10", "split")
    await bought(free, "10", "10", "split")
    const sold = await sell(customer.id, [line(goods, "1", "100"), line(free, "1", "40", "0")], "split")
    const { saleVat } = await moves(sold.id)
    expect(saleVat).toHaveLength(2)
    expect(saleVat).toEqual(expect.arrayContaining([
      { party: customer.name, contract: "1, 01.01.2026", itemKind: "goods", rate: "18", date: "2026-02-02T10:00:00", net: "82.00", vat: "18.00" },
      { party: customer.name, contract: "1, 01.01.2026", itemKind: "goods", rate: "0", date: "2026-02-02T10:00:00", net: "40.00", vat: "0.00" },
    ]))
  })

  it("u3-S-02a: split off, «НДС Продажи» writes the revenue less the VAT, while the debt of the same invoice stands without that", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "split")]
    await bought(goods, "500", "100", "split")
    for (const [quantity, net, vat, written] of [["100", "20000.00", "3600.00", "16400.00"], ["10", "2000.00", "360.00", "1640.00"]]) {
      const seen = await moves((await sell(customer.id, [line(goods, quantity, "200")], "split")).id)
      expect(seen.saleVat).toMatchObject([{ net: written, vat }])
      expect([seen.due[0].net, seen.due[0].vat, seen.saleSettlements[0].charged, seen.saleSettlements[0].chargedVat]).toEqual([net, vat, net, vat])
    }
  })

  it("u3-S-03#026: the sum without VAT and the VAT of a sale are kept by settlement document — while nothing is paid, by the invoice itself", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "split")]
    await bought(goods, "500", "100", "split")
    const sold = await sell(customer.id, [line(goods, "10", "200")], "split")
    expect((await moves(sold.id)).saleSettlements).toEqual([{ party: customer.name, contract: "1, 01.01.2026", document: { id: sold.id, kind: "sale", number: sold.number, date: sold.date }, charged: "2000.00", chargedVat: "360.00", paid: "0.00", paidVat: "0.00" }])
  })

  it("u4-D-2.3#026: the debt and the VAT of a document stand beside its entries — ours of a receipt, the customer's of a sale, none of a write-off", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "split")]
    const came = await bought(goods, "500", "100", "split")
    const receipt = await moves(came.id)
    expect(receipt.owed).toMatchObject([{ document: { id: came.id }, net: "50000.00", vat: "9000.00", byRate: [] }])
    expect(receipt.vatOffsets).toMatchObject([{ document: { id: came.id }, charged: "50000.00", chargedVat: "9000.00", paid: "0.00", paidVat: "0.00" }])
    expect([receipt.due, receipt.saleVat, receipt.saleSettlements]).toEqual([[], [], []])
    const sale = await moves((await sell(customer.id, [line(goods, "10", "200")], "split")).id)
    expect([sale.owed, sale.vatOffsets, sale.due.length, sale.saleVat.length, sale.saleSettlements.length]).toEqual([[], [], 1, 1, 1])
    const lost = await moves((await posted("writeoff", "2026-02-03", [{ itemId: goods, quantity: "1" }], { legalEntityId: "split" })).id)
    expect([lost.entries.length, lost.owed, lost.due, lost.vatOffsets, lost.saleVat, lost.saleSettlements]).toEqual([1, [], [], [], [], []])
  })

  it("a corrected document shows one version of its entries; «Отменить проведение» leaves none, and no pair is seen", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "split")]
    await bought(goods, "500", "100", "split")
    const sold = await sell(customer.id, [line(goods, "10", "200")], "split")
    const change = await rewrite("sale", sold.id, { legalEntityId: "split", counterpartyId: customer.id, date: at("2026-02-05"), lines: [line(goods, "20", "200")] })
    expect(change.status, JSON.stringify(change.body)).toBe(200)
    const seen = await moves(sold.id)
    expect(brief(seen)).toEqual([["sale.cost", "701.01", "205.01", "2000.00"], ["sale.revenue", "211.01", "601.01.1", "4000.00"], ["sale.vat", "211.01", "217.АВ", "720.00"]])
    expect(new Set(seen.entries.map((one) => one.date))).toEqual(new Set(["2026-02-05T10:00:00"]))
    // «Провести» again changes nothing: no pair is written.
    const written = async () => (await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM erp_postings WHERE "documentId" = $1`, sold.id))[0].n
    const before = await written()
    await repost("sale", sold.id)
    expect(await written()).toBe(before)
    await unposting("sale", sold.id)
    expect((await asked(sold.id)).body).toMatchObject({ code: "DOCUMENT_NOT_POSTED" })
    expect(await rows(`SELECT SUM(amount)::text AS left FROM erp_facts WHERE "documentId" = $1 GROUP BY kind HAVING SUM(amount) <> 0`, sold.id)).toEqual([])
  })

  it("u1-A-22#026: the two ticks of the policy send the VAT of a sale to the account named there, or to the budget; ticked without an account, the VAT waits for it", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "wide")]
    await bought(goods, "500", "10", "wide")
    const vatOf = async (id: string) => brief(await moves(id)).filter(([kind]) => kind === "sale.vat")
    const off = await sell(customer.id, [line(goods, "10", "100")], "wide", "2026-02-02")
    expect(await vatOf(off.id)).toEqual([["sale.vat", "211.01", "521.02", "180.00"]])
    await setPolicy("wide", "2026-03", { ...SPLIT, vatAccount: "" })
    const waits = await sell(customer.id, [line(goods, "10", "100")], "wide", "2026-03-02")
    // Posted, the debt is there; the VAT has no entry until the account is written into the policy, and nothing is done to the document.
    expect(brief(await moves(waits.id)).slice(1)).toEqual([["sale.revenue", "211.01", "601.01.1", "1000.00"], ["sale.vat", "211.01", null, "180.00"]])
    const list = (await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).body.data
    expect(list.missing).toEqual(expect.arrayContaining([expect.objectContaining({ role: "splitVat", groupKey: "", documents: 1 })]))
    expect(list.documents.map((one: { id: string }) => one.id)).toContain(waits.id)
    await setPolicy("wide", "2026-03", SPLIT)
    expect(await vatOf(waits.id)).toEqual([["sale.vat", "211.01", "217.АВ", "180.00"]])
    // The month before keeps its own record.
    expect(await vatOf(off.id)).toEqual([["sale.vat", "211.01", "521.02", "180.00"]])
  })

  it("u1-A-22b#026: «Topdan satış» alone splits the VAT off, «Pərakəndə satış» alone changes nothing", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "turn")]
    await bought(goods, "500", "10", "turn", "2025-12-05")
    await setPolicy("turn", "2026-01", { vatWholesale: true, vatRetail: false, vatAccount: "217.АВ" })
    await setPolicy("turn", "2026-02", { vatWholesale: false, vatRetail: true, vatAccount: "217.АВ" })
    const wholesale = await sell(customer.id, [line(goods, "10", "200")], "turn", "2026-01-10")
    const retail = await sell(customer.id, [line(goods, "10", "200")], "turn", "2026-02-10")
    const money = async (id: string) => brief(await moves(id)).filter(([kind]) => kind !== "sale.cost").map(([, , credit, amount]) => [credit, amount])
    expect(await money(wholesale.id)).toEqual([["601.01.1", "2000.00"], ["217.АВ", "360.00"]])
    expect(await money(retail.id)).toEqual([["601.01.1", "2360.00"], ["521.02", "360.00"]])
  })

  it("u1-A-16#026: the policy changed for a month with documents — a sale keeps its entries until «Провести», and then has them by the new record", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer", "turn")]
    await bought(goods, "500", "10", "turn", "2025-12-05")
    await setPolicy("turn", "2026-04", { vatWholesale: true, vatRetail: false, vatAccount: "217.АВ" })
    const sold = await sell(customer.id, [line(goods, "10", "100")], "turn", "2026-04-10")
    const money = async () => brief(await moves(sold.id)).filter(([kind]) => kind !== "sale.cost").map(([, , credit, amount]) => [credit, amount])
    const split = [["601.01.1", "1000.00"], ["217.АВ", "180.00"]]
    expect(await money()).toEqual(split)
    // The window names the months to post again; by itself nothing is.
    expect((await setPolicy("turn", "2026-04", { vatWholesale: false, vatRetail: false, vatAccount: "" })).repost).not.toBeNull()
    expect(await money()).toEqual(split)
    await repost("sale", sold.id)
    expect(await money()).toEqual([["601.01.1", "1180.00"], ["521.02", "180.00"]])
    expect(await rows(`SELECT 1 FROM erp_facts WHERE "documentId" = $1 AND account = '217.АВ' GROUP BY "documentId" HAVING SUM(amount) <> 0`, sold.id)).toEqual([])
  })

  it("u2-B-443: «Оприходование» — the goods to the account of the line, «Сумма» against the income account of the document; the batch is the document itself", async () => {
    as("admin")
    const boards = await item("Taxta", "materials")
    const found = await posted("surplus", "2026-02-10", [{ itemId: boards, quantity: "1", price: "1800" }], { costAccount: "611.10" })
    const { entries } = await moves(found.id)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: "surplus.goods", amount: "1800.00", debit: { code: "201.01", quantity: "1.000" }, credit: { code: "611.10" } })
    expect(words(entries[0].debit)[1]).toBe(found.id)
  })

  it("u2-B-444#026: the income account is a field of «Оприходование»: 611.10 in a new one, changed there by a person and taken by the entry; one entered before that waits until it is written again", async () => {
    as("admin")
    const goods = await item()
    const costs = (await call(choice.GET(req(`${ACCOUNTING}/document-accounts?organization=ld&day=2026-02-10&costs=surplus`)))).body.data.costs
    expect(costs.usual).toEqual({ account: "611.10", itemId: "" })
    expect(costs.accounts.map((one: { code: string }) => one.code)).toEqual(expect.arrayContaining(["611.10", "601.01.1"]))
    expect(costs.accounts.some((one: { code: string }) => /^(7|2|5)/.test(one.code))).toBe(false)
    const found = await posted("surplus", "2026-02-10", [{ itemId: goods, quantity: "2", price: "11.50" }])
    expect(found.costAccount).toBe("611.10")
    // A document of the time when nobody named it: the goods are on the shelf, the entry waits and says for what.
    await rls.runWithRlsBypass(() => prisma.erpDocument.updateMany({ where: { organizationId: ORG, id: found.id }, data: { costAccount: null } }))
    await repost("surplus", found.id)
    expect(brief(await moves(found.id))).toEqual([["surplus.goods", "205.01", null, "23.00"]])
    expect((await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).body.data.missing).toEqual(expect.arrayContaining([expect.objectContaining({ role: "ownIncome", groupKey: "" })]))
    const change = (costAccount: string, more: object = {}) => rewrite("surplus", found.id, { date: at("2026-02-10"), lines: [{ itemId: goods, quantity: "2", price: "11.50" }], costAccount, ...more })
    expect((await change("")).status).toBe(200)
    expect(brief(await moves(found.id))).toEqual([["surplus.goods", "205.01", "611.10", "23.00"]])
    expect((await change("601.01.1")).status).toBe(200)
    expect(brief(await moves(found.id))).toEqual([["surplus.goods", "205.01", "601.01.1", "23.00"]])
    // «Прочие доходы» stands under an account that keeps them; an account of costs is not an income.
    await rls.runWithRlsBypass(() => prisma.erpOtherIncomeExpense.create({ data: { organizationId: ORG, id: "found-goods", name: "Tapılan mallar" } }))
    expect(card(await change("611.10", { costItemId: "found-goods" })).costItemName).toBe("Tapılan mallar")
    expect(words((await moves(found.id)).entries[0].credit)).toEqual(["Tapılan mallar"])
    expect((await change("721.05")).body).toMatchObject({ code: "ACCOUNT_NOT_IN_LIST" })
  })

  it("u2-B-453: «Списание» — the cost by batches to the expense account of the document, off the account of the line", async () => {
    as("admin")
    const bricks = await item("Kərpic", "materials")
    const [first, next] = [await bought(bricks, "1", "0.80"), await bought(bricks, "10", "1", "ld", "2026-01-06")]
    const lost = await posted("writeoff", "2026-02-10", [{ itemId: bricks, quantity: "3" }])
    const { entries } = await moves(lost.id)
    expect(entries.map(({ kind, debit, credit, amount }) => [kind, debit.code, credit.code, amount, credit.quantity, words(credit)[1]])).toEqual([
      ["writeoff.cost", "731.09", "201.01", "0.80", "1.000", first.id], ["writeoff.cost", "731.09", "201.01", "2.00", "2.000", next.id],
    ])
  })

  it("u2-B-454#026: the expense account is a field of «Списание», 731.09 in a new one; changed there it goes to the entry, and there is no VAT", async () => {
    as("admin")
    const goods = await item()
    await bought(goods, "10", "10")
    const lost = await posted("writeoff", "2026-02-10", [{ itemId: goods, quantity: "1" }])
    expect(lost.costAccount).toBe("731.09")
    const other = await posted("writeoff", "2026-02-11", [{ itemId: goods, quantity: "2" }], { costAccount: "731.10" })
    expect([brief(await moves(lost.id)), brief(await moves(other.id))]).toEqual([[["writeoff.cost", "731.09", "205.01", "10.00"]], [["writeoff.cost", "731.10", "205.01", "20.00"]]])
    // The storekeeper sees no accounts and does not lose what the accountant chose.
    as("storekeeper")
    const seen = card(await call(document.GET(req(`${WAREHOUSE}/documents/writeoff/${other.id}`), ctx({ kind: "writeoff", id: other.id }))))
    expect([seen.accountsOpen, seen.costAccount]).toEqual([false, ""])
    const again = await rewrite("writeoff", other.id, { comment: "yaş", date: at("2026-02-11"), lines: [{ itemId: goods, quantity: "3" }] })
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    as("admin")
    expect(brief(await moves(other.id))).toEqual([["writeoff.cost", "731.10", "205.01", "30.00"]])
  })

  it("u2-B-463: «Требование-накладная» — the cost to the account of the document with its article, or line by line with the tick", async () => {
    as("admin")
    const cement = await item("Çimento")
    const came = await bought(cement, "200", "6")
    const used = await posted("requisition", "2026-02-10", [{ itemId: cement, quantity: "150" }], { costAccount: "113.03" })
    const { entries } = await moves(used.id)
    expect(entries).toMatchObject([{ kind: "requisition.cost", amount: "900.00", debit: { code: "113.03" }, credit: { code: "205.01", quantity: "150.000" } }])
    expect(words(entries[0].credit)[1]).toBe(came.id)
    // A new one starts with the program's account and its article.
    const usual = await moves((await posted("requisition", "2026-02-11", [{ itemId: cement, quantity: "1" }])).id)
    expect([usual.entries[0].debit.code, words(usual.entries[0].debit)]).toEqual(["721.05", ["Materialların silinməsi"]])
    // Two lines of one item, each to its own account: together they take what one line of thirty would.
    const lines = await posted("requisition", "2026-02-12", [{ itemId: cement, quantity: "10", costAccount: "721.05" }, { itemId: cement, quantity: "20", costAccount: "113.03" }], { costAccountsInLines: true })
    expect(brief(await moves(lines.id)).map(([, debit, , amount]) => [debit, amount]).sort()).toEqual([["113.03", "120.00"], ["721.05", "60.00"]])
  })

  it("u1-A-86#026: «Ввод остатков» of goods stands against 000", async () => {
    as("admin")
    const goods = await item()
    const start = await posted("opening", "2025-12-31", [{ itemId: goods, quantity: "10", warehouseId: "main", cost: "1000" }])
    const { entries } = await moves(start.id)
    expect(entries).toMatchObject([{ kind: "opening.goods", amount: "1000.00", debit: { code: "205.01", quantity: "10.000" }, credit: { code: "000", name: "Köməkçi hesab" } }])
    expect(words(entries[0].debit)[1]).toBe(start.id)
  })

  it("materials sold: the program knows no account of their income, and the sale waits by name instead of taking one", async () => {
    as("admin")
    const [boards, customer] = [await item("Taxta", "materials"), await party("customer")]
    await bought(boards, "10", "10")
    const sold = await sell(customer.id, [line(boards, "1", "20")])
    expect(brief(await moves(sold.id))).toEqual([["sale.cost", null, "201.01", "10.00"], ["sale.revenue", "211.01", null, "23.60"], ["sale.vat", "211.01", "521.02", "3.60"]])
    const list = (await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).body.data
    expect(list.missing).toEqual(expect.arrayContaining([expect.objectContaining({ role: "income", groupKey: "materials" }), expect.objectContaining({ role: "expense", groupKey: "materials" })]))
  })

  it("the books hold together: a sale whose VAT, debt or cost says something else is refused at the end", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer")]
    await bought(goods, "10", "10")
    const sold = await sell(customer.id, [line(goods, "1", "20")])
    const stray = (fact: string) => `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'stray', '${sold.id}', 9, 'regular', false, '2026-02-02 10:00');
      INSERT INTO erp_facts ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", kind, date, amount, "itemId", account) VALUES ('${ORG}', 'stray', 1, '${sold.id}', 'ld', ${fact}); COMMIT;`
    expect(() => sql(scratch!.adminDb, stray(`'sale.revenue', '2026-02-02 10:00', 5, '${goods}', ''`))).toThrow(/do not agree with its facts/)
    expect(() => sql(scratch!.adminDb, stray(`'sale.vat', '2026-02-02 10:00', 5, '${goods}', '521.02'`))).toThrow(/do not agree with its facts/)
    expect(() => sql(scratch!.adminDb, stray(`'writeoff.cost', '2026-02-02 10:00', 5, '${goods}', '731.09'`))).toThrow(/left no batch/)
    // An account is named only where the document or the policy says it.
    expect(() => sql(scratch!.adminDb, stray(`'sale.revenue', '2026-02-02 10:00', 5, '${goods}', '601.01.1'`))).toThrow(/erp_facts_account_check/)
  })

  it("the documents posted before the card get their entries when the books are brought up: the write-off already names 731.09", async () => {
    as("admin", OLD)
    const before = (await call(debts.GET(req(`${ACCOUNTING}/contracts`)))).body.data
    expect(before.uncounted).toBe(2)
    expect((await moves("old-lost")).entries).toEqual([])
    expect((await call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST", {})))).body.data).toEqual({ done: 2, left: 0 })
    expect([brief(await moves("old-found")), brief(await moves("old-lost"))]).toEqual([[["surplus.goods", "205.01", null, "200.00"]], [["writeoff.cost", "731.09", "205.01", "20.00"]]])
    expect((await call(debts.GET(req(`${ACCOUNTING}/contracts`)))).body.data.uncounted).toBe(0)
  })
})

/**
 * What goods cost, on a real Postgres (ERP card 025): «По ФИФО» — the batch that came first goes first, in the posting
 * itself; the month the cost is kept from; the count of what was posted before it. The sums are the ones the same steps
 * gave in the program this follows. The application connects as a role without SUPERUSER and BYPASSRLS, the tables are
 * made by the migrations and the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCost } from "@/lib/erp/cost-store"
import type { CostStart } from "@/lib/erp/cost-start-store"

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
/** The cost is kept from January; a tenant that starts later, with documents behind it; one that is deleted; one from before the card. */
const ORG = "erp-cost-tenant"
const START = "erp-cost-start"
const DOOMED = "erp-cost-doomed"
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
  "20270323090000_erp_contracts_debt_facts", "20270324090000_erp_receipt_from_eqaime",
]
const THIS_CARD = "20270325090000_erp_cost_of_goods"

/** A policy written while «По средней» stood as the only way. */
const BEFORE_THE_CARD = `BEGIN; SET LOCAL app.org_id = '${OLD}';
INSERT INTO organizations (id, name, slug, modules, "updatedAt") VALUES ('${OLD}', 'old', '${OLD}', '{"crm":true,"accounting":true,"warehouse":true}', now());
INSERT INTO erp_legal_entities ("organizationId", id, "shortName", name, prefix, "updatedAt") VALUES ('${OLD}', 'old-firm', 'old', 'KÖHNƏ MMC', 'KO', now());
INSERT INTO erp_accounts ("organizationId", id, code, name, kind, supplied) VALUES ('${OLD}', '721', '721', 'İnzibati xərclər', 'A', true);
INSERT INTO erp_accounting_policies ("organizationId", id, "legalEntityId", "validFrom", "stockValuation", "costAccount", "updatedAt") VALUES ('${OLD}', 'old-policy', 'old-firm', '2025-01-01', 'average', '721', now());
COMMIT;`

interface Card { id: string; number: string; date: string; state: string; cost: DocumentCost | null; costFrom: string | null; sums?: boolean; lines: { itemId: string; quantity: string; price: string; amount: string }[]; totals: { amount: string; vat: string; total: string }; updatedAt: string }
interface Entry { kind: string; itemId: string; layerId: string; debit: string | null; credit: string | null; amount: string; quantity: string | null }
interface Counted { done: number; left: number; next: { date: string; takes: boolean; id: string } | null; failed: { id: string; number: string }[] }

describe.skipIf(!databaseUrl)("what goods cost on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let basedOn!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let fill!: typeof import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
  let nomenclature!: typeof import("@/app/api/v1/warehouse/nomenclature/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let start!: typeof import("@/app/api/v1/accounting/cost/route")
  let policy!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
  let affected!: typeof import("@/app/api/v1/accounting/account-rules/affected/route")
  let reflection!: typeof import("@/lib/erp/reflection-store")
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
  const inTenant = <T>(run: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, run)
  const rows = <T>(statement: string, ...values: unknown[]) => inTenant(() => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>
  /** The cost of a document in its entries; the revenue and the VAT of a sale are the card 026's (erp-entries-postgres). */
  const entries = async (id: string, orgId = ORG) => ((await inTenant(() => reflection.readReflection(orgId, { documentId: id }), orgId)) as Entry[]).filter((one) => !["sale.revenue", "sale.vat"].includes(one.kind))
    .map(({ kind, layerId, debit, credit, amount, quantity }) => ({ kind, layerId, debit, credit, amount, quantity }))
  /** What is left of an item's batches; the total always equals the book. */
  const batches = async (itemId: string, orgId = ORG) => {
    const read = (from: string) => inTenant(() => prisma.$queryRawUnsafe(from, itemId), orgId) as Promise<{ layer: string; q: string; a: string }[]>
    const total = await read(`SELECT "layerId" AS layer, quantity::text AS q, amount::text AS a FROM wh_value_balances WHERE "itemId" = $1 AND (quantity <> 0 OR amount <> 0) ORDER BY 1`)
    const book = await read(`SELECT "layerId" AS layer, SUM(CASE direction WHEN 'in' THEN quantity ELSE -quantity END)::text AS q, SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END)::text AS a
      FROM wh_value_entries WHERE "itemId" = $1 GROUP BY 1 HAVING SUM(CASE direction WHEN 'in' THEN quantity ELSE -quantity END) <> 0 OR SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END) <> 0 ORDER BY 1`)
    expect(total).toEqual(book)
    return Object.fromEntries(total.map(({ layer, q, a }) => [layer, [q, a]]))
  }
  const costs = (one: Card) => one.cost && { total: one.cost.total, parts: one.cost.goods.flatMap((goods) => goods.parts.map((part) => [part.documentId, part.quantity, part.amount])), unknown: one.cost.goods.map((goods) => goods.unknown).filter((q) => Number(q) !== 0) }

  let count = 0
  const item = async (name = "Mal", orgId = ORG) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: orgId, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 10 } }))
    return id
  }
  /** A counterparty with a contract of its own: a receipt of it asks nothing. */
  const party = async (kind: "supplier" | "customer", place: { orgId?: string; legalEntityId?: string } = {}) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: place.orgId ?? ORG, id, name: `Tərəfdaş ${count}` } }))
    const made = await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: place.legalEntityId ?? "ld", counterpartyId: id, number: "1" })))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    return id
  }
  /** «Поступление» at a price without VAT, «Реализация» at any price. */
  const buy = (supplier: string, day: string, lines: [string, string, string][], more: object = {}) => posted("receipt", day, lines.map(([itemId, quantity, price]) => ({ itemId, quantity, price, vatRate: "18" })), { counterpartyId: supplier, ...more })
  const sell = (customer: string, day: string, lines: [string, string][], more: object = {}) => posted("sale", day, lines.map(([itemId, quantity]) => ({ itemId, quantity, price: "30", vatRate: "18" })), { counterpartyId: customer, ...more })
  const readStart = async (query = "") => (await call(start.GET(req(`${ACCOUNTING}/cost${query}`)))).body.data as CostStart & { mayWrite: boolean }
  const startFrom = (from: string) => call(start.PUT(req(`${ACCOUNTING}/cost`, "PUT", { from })))
  const countNext = async (after: Counted["next"]) => { const answer = await call(start.POST(req(`${ACCOUNTING}/cost`, "POST", { after }))); expect(answer.status, JSON.stringify(answer.body)).toBe(200); return answer.body.data as Counted }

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
${readFileSync("prisma/migrations/20270326090000_erp_document_entries/migration.sql", "utf8")}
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
    basedOn = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    fill = await import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
    nomenclature = await import("@/app/api/v1/warehouse/nomenclature/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    start = await import("@/app/api/v1/accounting/cost/route")
    policy = await import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
    affected = await import("@/app/api/v1/accounting/account-rules/affected/route")
    reflection = await import("@/lib/erp/reflection-store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, START, DOOMED]) {
        const own = (name: string) => (id === ORG ? name : `${id}-${name}`)
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        await prisma.erpLegalEntity.create({ data: { organizationId: id, id: own("ld"), shortName: "ld", name: "LD TEST MMC", prefix: "LD" } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: own("main"), code: "00-000001", name: "Əsas anbar" } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: own("second"), code: "00-000002", name: "İkinci anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "live", shortName: "live", name: "LD TEST2 MMC", prefix: "L2", state: "live" } })
      for (const who of ["storekeeper", "sales", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    as("admin")
    expect((await startFrom("2026-01-01")).status).toBe(200)
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold, and the book of value has no way around the tenant", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
    const forced = await rows<{ name: string; on: boolean; forced: boolean; policy: string }>(`
      SELECT c.relname::text AS name, c.relrowsecurity AS "on", c.relforcerowsecurity AS forced, p.qual AS policy FROM pg_class c
        JOIN pg_policies p ON p.tablename = c.relname AND p.policyname = 'tenant_isolation' WHERE c.relname IN ('wh_value_entries', 'wh_value_balances') ORDER BY c.relname`)
    expect(forced.map((one) => [one.name, one.on, one.forced, one.policy.includes("rls_bypass")])).toEqual([["wh_value_balances", true, true, false], ["wh_value_entries", true, true, false]])
  })

  it("u1-A-19#025: «По ФИФО» is the way that works; a record of the other way becomes it, and the other is still not taken", async () => {
    as("admin")
    const readPolicy = async (id: string) => (await call(policy.GET(req(`${ACCOUNTING}/legal-entities/${id}/policy`), ctx({ id })))).body.data.policy as { records: Record<string, unknown>[]; seen: string }
    const { records, seen } = await readPolicy("ld")
    expect(records.map((one) => one.stockValuation)).toEqual(["fifo"])
    const { id: _id, validFrom: _month, ...shown } = records[0]
    expect(await call(policy.POST(req(`${ACCOUNTING}/legal-entities/ld/policy`, "POST", { ...shown, stockValuation: "average", costAccount: "721.05", validFrom: "2026-02", seen, isNew: false }), ctx({ id: "ld" }))))
      .toMatchObject({ status: 409, body: { code: "NOT_IN_FIRST_VERSION" } })
    expect(await inTenant(() => prisma.$queryRawUnsafe(`SELECT "stockValuation" AS way FROM erp_accounting_policies`), OLD)).toEqual([{ way: "fifo" }])
  })

  it("u2-B-501a: a sale of a hundred takes eighty of the first purchase and twenty of the next, each at its own price", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const later = await buy(supplier, "2026-02-10", [[goods, "50", "140"]])
    const first = await buy(supplier, "2026-01-05", [[goods, "80", "100"]])
    const sold = await sell(customer, "2026-02-15", [[goods, "100"]])
    expect(costs(sold)).toEqual({ total: "10800.00", parts: [[first.id, "80.000", "8000.00"], [later.id, "20.000", "2800.00"]], unknown: [] })
    expect(sold.cost!.goods[0].parts.map((part) => [part.kind, part.number, part.date.slice(0, 10), part.counterpartyName.startsWith("Tərəfdaş")])).toEqual([["receipt", first.number, "2026-01-05", true], ["receipt", later.number, "2026-02-10", true]])
    expect(await batches(goods)).toEqual({ [later.id]: ["30.000", "4200.00"] })
    // A batch has a sum, not a price: thirds of ten manats, and the last one takes what is left of it.
    const thirds = await item()
    const ten = await posted("receipt", "2026-01-06", [{ itemId: thirds, quantity: "3", price: "3.33", amount: "10", vatRate: "18" }], { counterpartyId: supplier })
    expect(ten.totals.amount).toBe("10.00")
    const singles: (string | undefined)[] = []
    for (const day of ["2026-01-07", "2026-01-08", "2026-01-09"]) singles.push((await sell(customer, day, [[thirds, "1"]])).cost?.total)
    expect(singles).toEqual(["3.33", "3.34", "3.33"])
    expect(await batches(thirds)).toEqual({})
  })

  it("u2-B-508: one line of a sale is two entries of its cost — one a batch, with the quantity and the sum", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const first = await buy(supplier, "2026-01-05", [[goods, "500", "10"]])
    const second = await buy(supplier, "2026-01-20", [[goods, "500", "12"]])
    const sold = await sell(customer, "2026-02-01", [[goods, "850"]])
    expect(await entries(sold.id)).toEqual([
      { kind: "sale.cost", layerId: first.id, debit: "701.01", credit: "205.01", amount: "5000.00", quantity: "500.000" },
      { kind: "sale.cost", layerId: second.id, debit: "701.01", credit: "205.01", amount: "4200.00", quantity: "350.000" },
    ])
    // Goods given away free of charge have an entry too: a quantity, and nothing in money.
    const gift = await item()
    const free = await buy(supplier, "2026-01-05", [[gift, "2", "0"]])
    expect((await entries((await sell(customer, "2026-02-01", [[gift, "1"]])).id)).map(({ layerId, amount, quantity }) => [layerId, amount, quantity])).toEqual([[free.id, "0.00", "1.000"]])
  })

  it("u2-B-704: the batch of the goods' account is the document that brought them, whatever it was", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const opening = await posted("opening", "2025-12-31", [{ itemId: goods, quantity: "4", warehouseId: "main", cost: "40" }])
    const bought = await buy(supplier, "2026-01-10", [[goods, "4", "11"]])
    const found = await posted("surplus", "2026-01-12", [{ itemId: goods, quantity: "4", price: "12" }])
    const sold = await sell(customer, "2026-01-20", [[goods, "10"]])
    expect((await entries(sold.id)).map(({ layerId, amount }) => [layerId, amount])).toEqual([[opening.id, "40.00"], [bought.id, "44.00"], [found.id, "24.00"]])
    expect(sold.cost!.goods[0].parts.map((part) => part.kind)).toEqual(["opening", "receipt", "surplus"])
  })

  it("u1-A-25: the cost is one for the organization — a sale from one warehouse takes the first purchase though it stands on another", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const first = await buy(supplier, "2026-01-05", [[goods, "10", "10"]])
    const second = await buy(supplier, "2026-01-06", [[goods, "10", "20"]], { warehouseId: "second" })
    expect(costs(await sell(customer, "2026-01-10", [[goods, "5"]], { warehouseId: "second" }))).toEqual({ total: "50.00", parts: [[first.id, "5.000", "50.00"]], unknown: [] })
    // Two sales at once from two warehouses do not take the same goods.
    const both = await Promise.all(["main", "second"].map((warehouseId) => sell(customer, "2026-01-11", [[goods, "5"]], { warehouseId })))
    expect(both.map((one) => one.cost!.total).sort()).toEqual(["100.00", "50.00"])
    expect(await batches(goods)).toEqual({ [second.id]: ["5.000", "100.00"] })
  })

  it("u1-A-19a: «Провести» gives the cost at once and for good; a correction and «Отменить проведение» take it back whole", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const bought = await buy(supplier, "2026-01-05", [[goods, "10", "10"]])
    const sold = await sell(customer, "2026-01-10", [[goods, "4"]])
    expect([sold.state, costs(sold)!.total]).toEqual(["posted", "40.00"])
    // Posted again with nothing changed, the books have nothing new.
    const lines = () => rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM wh_value_entries WHERE "documentId" = $1`, sold.id)
    const before = await lines()
    await repost("sale", sold.id)
    expect(await lines()).toEqual(before)
    const fewer = card(await call(document.PATCH(req(`${WAREHOUSE}/documents/sale/${sold.id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: customer, date: sold.date, lines: [{ itemId: goods, quantity: "3", price: "30", vatRate: "18" }], updatedAt: (await open("sale", sold.id)).updatedAt }), ctx({ kind: "sale", id: sold.id }))))
    expect(costs(fewer)!.total).toBe("30.00")
    expect(await batches(goods)).toEqual({ [bought.id]: ["7.000", "70.00"] })
    expect((await unposting("sale", sold.id)).cost).toBeNull()
    expect([await batches(goods), await entries(sold.id)]).toEqual([{ [bought.id]: ["10.000", "100.00"] }, []])
  })

  it("a document entered with an earlier day: it takes what was left on that day, and the later ones change only when they are posted again", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const first = await buy(supplier, "2026-01-05", [[goods, "100", "10"]])
    const second = await buy(supplier, "2026-02-10", [[goods, "100", "20"]])
    await sell(customer, "2026-01-10", [[goods, "50"]])
    const later = await sell(customer, "2026-02-15", [[goods, "100"]])
    expect(costs(later)!.total).toBe("1500.00")
    // On 20 January fifty of the first purchase stood on the shelf: the sale of February is not asked.
    expect(costs(await sell(customer, "2026-01-20", [[goods, "30"]]))).toEqual({ total: "300.00", parts: [[first.id, "30.000", "300.00"]], unknown: [] })
    expect(costs(await open("sale", later.id))!.total).toBe("1500.00")
    expect(await batches(goods)).toEqual({ [first.id]: ["-30.000", "-300.00"], [second.id]: ["50.000", "1000.00"] })
    expect(costs(await repost("sale", later.id))).toEqual({ total: "1800.00", parts: [[first.id, "20.000", "200.00"], [second.id, "80.000", "1600.00"]], unknown: [] })
    // A purchase entered with an earlier day than all is the first to go, from the next posting on.
    const early = await buy(supplier, "2026-01-03", [[goods, "10", "5"]])
    expect(costs(await repost("sale", later.id))!.parts).toEqual([[early.id, "10.000", "50.00"], [first.id, "20.000", "200.00"], [second.id, "70.000", "1400.00"]])
  })

  it("u2-B-404#025: a receipt brings its goods at «Сумма» without VAT, however the prices were typed", async () => {
    as("admin")
    const [supplier, onTop, inside, without] = [await party("supplier"), await item(), await item(), await item()]
    const first = await buy(supplier, "2026-01-05", [[onTop, "4", "25,50"], [onTop, "1", "8"]])
    const second = await buy(supplier, "2026-01-05", [[inside, "3", "11,80"]], { priceMode: "in_sum" })
    const third = card(await write("receipt", { counterpartyId: supplier, date: at("2026-01-05"), post: true, lines: [{ itemId: without, quantity: "2", price: "9", vatRate: "none" }] }))
    expect([await batches(onTop), await batches(inside), await batches(without)]).toEqual([{ [first.id]: ["5.000", "110.00"] }, { [second.id]: ["3.000", "30.00"] }, { [third.id]: ["2.000", "18.00"] }])
  })

  it("u2-B-414#025: the cost of a sale is written in its own posting and with its own date; goods with no batch leave by quantity", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    await buy(supplier, "2026-01-05", [[goods, "5", "10"]])
    const sold = await sell(customer, "2026-01-10", [[goods, "2"]])
    const [line] = await rows<{ day: string; same: boolean }>(`
      SELECT to_char(v.date, 'YYYY-MM-DD"T"HH24:MI:SS') AS day, EXISTS (SELECT 1 FROM wh_stock_moves m WHERE m."postingId" = v."postingId") AS same FROM wh_value_entries v WHERE v."documentId" = $1`, sold.id)
    expect(line).toEqual({ day: "2026-01-10T10:00:00", same: true })
    // The purchase is of a later day than the sale: on the sale's day nothing says what the goods cost.
    const early = await item()
    await buy(supplier, "2026-01-20", [[early, "5", "10"]])
    await rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: ORG }, data: { allowNegativeStock: true } }))
    const unknown = await sell(customer, "2026-01-15", [[early, "2"]])
    await rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: ORG }, data: { allowNegativeStock: false } }))
    expect(costs(unknown)).toEqual({ total: "0.00", parts: [], unknown: ["2.000"] })
    expect((await entries(unknown.id)).map(({ layerId, amount, quantity }) => [layerId, amount, quantity])).toEqual([["", "0.00", "2.000"]])
  })

  it("u2-B-423: a transfer gives «Дт получателя Кт отправителя» at what the goods cost, and the batches stay what they were", async () => {
    as("admin")
    const [supplier, goods] = [await party("supplier"), await item()]
    const first = await buy(supplier, "2026-01-05", [[goods, "5", "10"]])
    const second = await buy(supplier, "2026-01-06", [[goods, "5", "12"]])
    const before = await batches(goods)
    const moved = await posted("transfer", "2026-01-10", [{ itemId: goods, quantity: "7" }], { toWarehouseId: "second" })
    expect(await entries(moved.id)).toEqual([
      { kind: "transfer.goods", layerId: first.id, debit: "205.01", credit: "205.01", amount: "50.00", quantity: "5.000" },
      { kind: "transfer.goods", layerId: second.id, debit: "205.01", credit: "205.01", amount: "24.00", quantity: "2.000" },
    ])
    expect(await batches(goods)).toEqual(before)
    expect(costs(moved)!.total).toBe("74.00")
  })

  it("u2-B-424: a transfer between two warehouses of one account has its entry all the same — the sum by the batches of its own moment, and no batch of its own", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item()]
    const came = await buy(supplier, "2026-01-05", [[goods, "10", "120"]])
    await buy(supplier, "2026-01-20", [[goods, "10", "150"]])
    const moved = await posted("transfer", "2026-01-10", [{ itemId: goods, quantity: "5" }], { toWarehouseId: "second" })
    expect(await entries(moved.id)).toEqual([{ kind: "transfer.goods", layerId: came.id, debit: "205.01", credit: "205.01", amount: "600.00", quantity: "5.000" }])
    // Sold from where they went, the goods are still of the purchase that brought them.
    expect(costs(await sell(customer, "2026-01-12", [[goods, "1"]], { warehouseId: "second" }))).toEqual({ total: "120.00", parts: [[came.id, "1.000", "120.00"]], unknown: [] })
  })

  it("u2-B-435a: «Doldurmaq» puts what a unit costs at the document's date; the surplus made from the count takes it", async () => {
    as("admin")
    const [supplier, customer, goods] = [await party("supplier"), await party("customer"), await item("Taxta")]
    await buy(supplier, "2026-01-05", [[goods, "60", "100"]])
    await buy(supplier, "2026-01-08", [[goods, "40", "100"]])
    await sell(customer, "2026-01-10", [[goods, "3"]])
    await buy(supplier, "2026-01-20", [[goods, "3", "400"]])
    const filled = async (day: string) => ((await call(fill.GET(req(`${WAREHOUSE}/documents/stocktaking/fill?organization=ld&warehouse=main&at=${at(day)}`), ctx({ kind: "stocktaking" })))).body.data.lines as { itemId: string; quantity: string; price: string }[]).filter((one) => one.itemId === goods).map((one) => [one.quantity, one.price])
    // 97 stand on the account at 9 700,00 — a hundred each; three more at 400,00 bring it to 109,00.
    expect([await filled("2026-01-15"), await filled("2026-01-25"), await filled("2025-12-31")]).toEqual([[["97.000", "100.00"]], [["100.000", "109.00"]], []])
    const counted = card(await write("stocktaking", { date: at("2026-01-15"), post: true, lines: [{ itemId: goods, quantity: "99", accounted: "97", price: "100" }] }))
    expect(counted.lines[0]).toMatchObject({ price: "100.00", amount: "9900.00" })
    // A line that came without a price takes it from the books; a price written by hand stays.
    expect(card(await write("stocktaking", { date: at("2026-01-25"), lines: [{ itemId: goods, quantity: "1" }, { itemId: goods, quantity: "1", price: "7,5" }] })).lines.map((one) => one.price)).toEqual(["109.00", "7.50"])
    const surplus = card(await call(basedOn.POST(req(`${WAREHOUSE}/documents/stocktaking/${counted.id}/based-on`, "POST", { kind: "surplus" }), ctx({ kind: "stocktaking", id: counted.id }))))
    expect(surplus.lines[0]).toMatchObject({ quantity: "2.000", price: "100.00", amount: "200.00" })
    // Whoever sees no cost counts all the same: the answer has no price, the document has.
    as("storekeeper")
    expect(await filled("2026-01-15")).toEqual([["97.000", ""]])
    const own = card(await write("stocktaking", { date: at("2026-01-15"), lines: [{ itemId: goods, quantity: "97" }] }))
    expect(Number(own.lines[0].price)).toBe(0)
    as("accountant")
    const seen = await open("stocktaking", own.id)
    expect([seen.lines[0].price, seen.lines[0].amount]).toEqual(["100.00", "9700.00"])
    await call(document.PATCH(req(`${WAREHOUSE}/documents/stocktaking/${own.id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", date: at("2026-01-15"), updatedAt: seen.updatedAt, lines: [{ itemId: goods, quantity: "97", accounted: "97", price: "90" }] }), ctx({ kind: "stocktaking", id: own.id })))
    as("storekeeper")
    const kept = await call(document.PATCH(req(`${WAREHOUSE}/documents/stocktaking/${own.id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", date: at("2026-01-15"), updatedAt: (await open("stocktaking", own.id)).updatedAt, lines: [{ itemId: goods, quantity: "96", accounted: "97" }] }), ctx({ kind: "stocktaking", id: own.id })))
    expect(kept.status, JSON.stringify(kept.body)).toBe(200)
    as("accountant")
    expect((await open("stocktaking", own.id)).lines[0]).toMatchObject({ quantity: "96.000", price: "90.00" })
  })

  it("u2-B-444a: a new «Оприходование» starts with the income account 611.10, and its goods with the price of the last purchase, without VAT", async () => {
    as("admin")
    const [supplier, goods] = [await party("supplier"), await item("Bal")]
    await buy(supplier, "2026-01-05", [[goods, "10", "100"]])
    await buy(supplier, "2026-01-08", [[goods, "10", "110"]])
    const offered = async (query: string) => ((await call(nomenclature.GET(req(`${WAREHOUSE}/nomenclature?search=Bal&document=surplus${query}`)))).body.data.items as { id: string; price: string }[]).find((one) => one.id === goods)?.price
    expect([await offered("&organization=ld"), await offered("&organization=live"), await offered("")]).toEqual(["110.00", "", "110.00"])
    const found = await posted("surplus", "2026-01-12", [{ itemId: goods, quantity: "1", price: "110" }]) as Card & { costAccount: string }
    expect(found.costAccount).toBe("611.10")
    expect(await entries(found.id)).toEqual([{ kind: "surplus.goods", layerId: found.id, debit: "205.01", credit: "611.10", amount: "110.00", quantity: "1.000" }])
    // Both are the accountant's to change.
    const other = await posted("surplus", "2026-01-13", [{ itemId: goods, quantity: "1", price: "95" }], { costAccount: "601.01.1" })
    expect((await entries(other.id)).map(({ credit, amount }) => [credit, amount])).toEqual([["601.01.1", "95.00"]])
    as("storekeeper")
    expect(await offered("&organization=ld")).toBe("")
  })

  it("the goods written off and taken for own use have their cost, and one entry of it", async () => {
    as("admin")
    const [supplier, goods] = [await party("supplier"), await item()]
    const bought = await buy(supplier, "2026-01-05", [[goods, "10", "10"]])
    const lost = await posted("writeoff", "2026-01-10", [{ itemId: goods, quantity: "2" }])
    const used = await posted("requisition", "2026-01-11", [{ itemId: goods, quantity: "3" }])
    expect([costs(lost)!.total, costs(used)!.total]).toEqual(["20.00", "30.00"])
    expect([...(await entries(lost.id)), ...(await entries(used.id))].map(({ layerId, credit, amount, quantity }) => [layerId, credit, amount, quantity])).toEqual([[bought.id, "205.01", "20.00", "2.000"], [bought.id, "205.01", "30.00", "3.000"]])
    expect(await batches(goods)).toEqual({ [bought.id]: ["5.000", "50.00"] })
  })

  it("u1-A-81#025: the opening stock brings the quantity by warehouse and one sum without VAT, and the first sale takes it", async () => {
    as("admin")
    const [customer, goods] = [await party("customer"), await item()]
    const opening = await posted("opening", "2025-12-31", [{ itemId: goods, quantity: "7", warehouseId: "main", cost: "70,50" }, { itemId: goods, quantity: "3", warehouseId: "second", cost: "29,50" }])
    expect(await batches(goods)).toEqual({ [opening.id]: ["10.000", "100.00"] })
    expect(costs(await sell(customer, "2026-01-02", [[goods, "2"]], { warehouseId: "second" }))).toEqual({ total: "20.00", parts: [[opening.id, "2.000", "20.00"]], unknown: [] })
  })

  it("u2-B-485: an opening stock without a sum stands at the price of the last purchase — while the organization is being set up, and not after", async () => {
    as("admin")
    const [supplier, goods] = [await party("supplier"), await item()]
    await buy(supplier, "2026-01-05", [[goods, "10", "9"]])
    await buy(supplier, "2026-01-08", [[goods, "10", "12,50"]])
    const opening = await posted("opening", "2025-12-31", [{ itemId: goods, quantity: "4", warehouseId: "main" }])
    expect((await batches(goods))[opening.id]).toEqual(["4.000", "50.00"])
    const live = { legalEntityId: "live" }
    const [other, same] = [await party("supplier", live), await item()]
    await buy(other, "2026-01-05", [[same, "10", "9"]], live)
    const bare = await posted("opening", "2025-12-31", [{ itemId: same, quantity: "4", warehouseId: "main" }], live)
    expect((await batches(same))[bare.id]).toEqual(["4.000", "0.00"])
  })

  it("what is found needs a price once the cost is kept; whoever sees no prices has the last purchase written, and sees no cost", async () => {
    as("admin")
    const [supplier, customer, known, never] = [await party("supplier"), await party("customer"), await item(), await item()]
    await buy(supplier, "2026-01-05", [[known, "10", "12,50"]])
    const surplus = (itemId: string, more: object = {}) => write("surplus", { date: at("2026-01-12"), post: true, lines: [{ itemId, quantity: "2", ...more }] })
    expect(await surplus(never)).toMatchObject({ status: 409, body: { code: "PRICE_REQUIRED", items: [never] } })
    expect((await batches(never))).toEqual({})
    // In December the documents carried quantities only.
    expect((await posted("surplus", "2025-12-20", [{ itemId: never, quantity: "1" }])).state).toBe("posted")
    expect(await batches(never)).toEqual({})
    const sold = await sell(customer, "2026-01-20", [[known, "1"]])
    as("storekeeper")
    const found = card(await surplus(known))
    expect([(await batches(known))[found.id], found.sums, found.cost]).toEqual([["2.000", "25.00"], false, null])
    expect(await surplus(never)).toMatchObject({ status: 409, body: { code: "PRICE_REQUIRED" } })
    expect((await open("sale", sold.id)).cost).toBeNull()
    as("sales")
    expect((await open("sale", sold.id)).cost).toBeNull()
    as("accountant")
    expect((await open("sale", sold.id)).cost!.total).toBe("12.50")
  })

  it("before the account of the goods is changed, the sales and the transfers are counted with the receipts", async () => {
    as("admin")
    const asked = async (role: string) => (await call(affected.GET(req(`${ACCOUNTING}/account-rules/affected?${new URLSearchParams({ role, groupKey: "goods", legalEntityId: "ld", accountCode: role === "stock" ? "205.02" : "701.02", validFrom: "2026-01-01" })}`)))).body.data.count as number
    const kinds = async (names: string) => (await rows<{ n: number }>(`SELECT COUNT(DISTINCT "documentId")::int AS n FROM (SELECT "documentId" FROM erp_facts WHERE "legalEntityId" = 'ld' AND date >= '2026-01-01' AND kind = ANY(string_to_array($1, ',')) GROUP BY "documentId", kind, "itemId", "layerId" HAVING SUM(amount) <> 0) f`, names))[0].n
    expect(await asked("stock")).toBe(await kinds("purchase.goods,sale.cost,transfer.goods,surplus.goods,opening.goods,writeoff.cost,requisition.cost"))
    expect(await asked("expense")).toBe(await kinds("sale.cost"))
  })

  it("the book of value is only added to, and a posting whose value moves other goods than its warehouses is refused at the end", async () => {
    as("admin")
    const [supplier, goods] = [await party("supplier"), await item()]
    const bought = await buy(supplier, "2026-01-05", [[goods, "1", "100"]])
    await expect(rows(`UPDATE wh_value_entries SET amount = amount WHERE "documentId" = $1`, bought.id)).rejects.toThrow(/permission denied/)
    await expect(rows(`UPDATE wh_value_balances SET amount = 0 WHERE "layerId" = $1`, bought.id)).rejects.toThrow(/permission denied/)
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${ORG}'; DELETE FROM wh_value_entries WHERE "documentId" = '${bought.id}'; COMMIT;`)).toThrow(/append-only/)
    const stray = (more: string) => `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'stray', '${bought.id}', 9, 'regular', false, '2026-01-05 10:00'); ${more} COMMIT;`
    const value = (quantity: string, amount: string, layer = bought.id) => `INSERT INTO wh_value_entries ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "layerId", date, direction, quantity, amount) VALUES ('${ORG}', 'stray', 1, '${bought.id}', 'ld', '${goods}', '${layer}', '2026-01-05 10:00', 'in', ${quantity}, ${amount});`
    expect(() => sql(scratch!.adminDb, stray(value("1", "10")))).toThrow(/moves other goods than its warehouses/)
    expect(() => sql(scratch!.adminDb, stray(value("-1", "0")))).toThrow(/below zero/)
    expect(() => sql(scratch!.adminDb, stray(value("1", "10", "nowhere")))).toThrow(/names a batch that is not there/)
    expect(() => sql(scratch!.adminDb, stray(value("1", "10", "")))).toThrow(/no_layer_check/)
  })

  it("u2-B-112: «Учёт себестоимости ведётся с» — before the month the documents carry quantities only; the month is changed and what stands is counted again", async () => {
    as("admin", START)
    const [firm, main] = [`${START}-ld`, `${START}-main`]
    const place = { orgId: START, legalEntityId: firm }
    const [supplier, customer] = [await party("supplier", place), await party("customer", place)]
    const [flour, sugar, honey] = [await item("Un", START), await item("Şəkər", START), await item("Bal", START)]
    const here = { legalEntityId: firm, warehouseId: main }
    const opening = await posted("opening", "2026-01-31", [{ itemId: sugar, quantity: "5", warehouseId: main, cost: "50" }, { itemId: honey, quantity: "4", warehouseId: main }], { legalEntityId: firm })
    const bought = await buy(supplier, "2026-02-10", [[flour, "10", "10"]], here)
    const early = await sell(customer, "2026-02-20", [[flour, "4"]], here)
    const late = await sell(customer, "2026-03-05", [[flour, "3"]], here)
    const cost = async (id: string) => costs(await open("sale", id))
    expect([early.cost, late.cost, late.costFrom, await batches(flour, START)]).toEqual([null, null, null, {}])

    // Offered: the month after the opening stock — nothing on the shelves is left without a cost.
    const offered = await readStart()
    expect(offered).toMatchObject({ from: null, offered: "2026-02-01", mayWrite: true, unknown: { count: 0 }, unpriced: { count: 1, documentId: opening.id } })
    expect(Object.fromEntries(offered.documents.map((one) => [one.kind, one.count]))).toEqual({ sale: 2, receipt: 1, opening: 1 })
    const march = await readStart("?from=2026-03-01")
    expect([march.documents, march.unknown.count, march.unpriced.count]).toEqual([[{ kind: "sale", count: 1 }], 3, 0])

    for (const wrong of ["2026-03-15", "2026-3-01", "2031-01-01", ""]) expect((await startFrom(wrong)).status, wrong).toBe(400)
    expect((await call(start.POST(req(`${ACCOUNTING}/cost`, "POST", { after: null })))).body.code).toBe("COST_NOT_STARTED")

    // From March: what was bought in February says nothing, and the goods of the sale have no batch.
    expect((await startFrom("2026-03-01")).status).toBe(200)
    expect(await countNext(null)).toEqual({ done: 1, left: 0, next: null, failed: [] })
    expect([await cost(early.id), await cost(late.id)]).toEqual([null, { total: "0.00", parts: [], unknown: ["3.000"] }])
    expect(await batches(flour, START)).toEqual({ "": ["-3.000", "0.00"] })

    // From February: every document is counted in the order of its day, and the sale of March finds its batch.
    expect((await startFrom("2026-02-01")).status).toBe(200)
    expect(await countNext(null)).toEqual({ done: 4, left: 0, next: null, failed: [] })
    expect([await cost(early.id), await cost(late.id)]).toEqual([{ total: "40.00", parts: [[bought.id, "4.000", "40.00"]], unknown: [] }, { total: "30.00", parts: [[bought.id, "3.000", "30.00"]], unknown: [] }])
    expect([await batches(flour, START), await batches(sugar, START)]).toEqual([{ [bought.id]: ["3.000", "30.00"] }, { [opening.id]: ["5.000", "50.00"] }])

    // Back to March: February gives its cost back.
    expect((await startFrom("2026-03-01")).status).toBe(200)
    expect(await countNext(null)).toMatchObject({ done: 4, left: 0, failed: [] })
    expect([await cost(early.id), (await cost(late.id))!.unknown, await batches(sugar, START)]).toEqual([null, ["3.000"], {}])
    // The stock itself did not move through all of it.
    expect(await inTenant(() => prisma.$queryRawUnsafe(`SELECT quantity::text AS q FROM wh_balances WHERE "itemId" = $1`, flour), START)).toEqual([{ q: "3.000" }])
  })

  it("the count goes by parts, in the order of days, and names the document the books refuse", async () => {
    as("admin", START)
    const [firm, main] = [`${START}-ld`, `${START}-main`]
    const goods = await item("Çay", START)
    const place = { legalEntityId: firm, warehouseId: main }
    for (let day = 1; day <= 24; day++) await posted("surplus", `2026-04-${String(day).padStart(2, "0")}`, [{ itemId: goods, quantity: "1", price: "2" }], place)
    // Entered before the cost was kept: found goods without a price.
    await rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: START }, data: { costFrom: null } }))
    const free = await posted("surplus", "2026-04-25", [{ itemId: goods, quantity: "1" }], place)
    const last = await posted("writeoff", "2026-04-26", [{ itemId: goods, quantity: "24" }], place)
    expect((await startFrom("2026-04-01")).status).toBe(200)
    const first = await countNext(null)
    expect([first.done, first.left > 0, first.next !== null]).toEqual([25, true, true])
    const failed = [...first.failed]
    for (let next = first.next; next;) { const part = await countNext(next); failed.push(...part.failed); next = part.next }
    expect(failed.map((one) => one.id)).toEqual([free.id])
    expect(costs(await open("writeoff", last.id))).toMatchObject({ total: "48.00", unknown: [] })
  }, 120_000)

  it("the month is chosen by the chief accountant; the others see it, and the storekeeper has nothing here", async () => {
    for (const who of ["accountant", "viewer"]) {
      as(who)
      expect((await readStart()).mayWrite, who).toBe(false)
      expect((await startFrom("2026-01-01")).status, who).toBe(403)
      expect((await call(start.POST(req(`${ACCOUNTING}/cost`, "POST", { after: null })))).status, who).toBe(403)
    }
    as("storekeeper")
    expect((await call(start.GET(req(`${ACCOUNTING}/cost`)))).status).toBe(403)
    as("chief")
    expect((await readStart()).mayWrite).toBe(true)
    expect((await startFrom("2026-01-01")).status).toBe(200)
  })

  it("a tenant that is deleted takes its book of value with it", async () => {
    await rls.runWithRlsBypass(async () => { await prisma.product.create({ data: { organizationId: DOOMED, id: "doomed-item", name: "Un", unit: "ədəd", erpKind: "goods" } }) })
    as("admin", DOOMED)
    expect((await startFrom("2026-01-01")).status).toBe(200)
    await posted("surplus", "2026-01-10", [{ itemId: "doomed-item", quantity: "3", price: "10" }], { legalEntityId: `${DOOMED}-ld`, warehouseId: `${DOOMED}-main` })
    expect(Object.values(await batches("doomed-item", DOOMED))).toEqual([["3.000", "30.00"]])
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    expect(() => sql(scratch!.adminDb, `DO $$ BEGIN
      IF ${["wh_value_entries", "wh_value_balances", "erp_documents"].map((table) => `EXISTS (SELECT 1 FROM "${table}" WHERE "organizationId" = '${DOOMED}')`).join(" OR ")} THEN RAISE EXCEPTION 'rows of the deleted tenant are left'; END IF; END $$;`)).not.toThrow()
  }, 120_000)
})

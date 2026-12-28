/**
 * «Договоры», the debt by a supplier's invoice and the entries of «Поступление», on a real Postgres (ERP card 024): the
 * contract of a document and where it comes from; the facts, the debt and «начислено» written with the posting, never
 * changed, taken back by a storno; the entries read from them by the rules of accounts of the day; the document that found
 * no account; the documents a change of an account touches; the receipts posted before the card. The application connects
 * as a role without SUPERUSER and BYPASSRLS; the tables are made by the migrations; the real routes run under the real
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
import { accountFor, BEGINNING, RULE_KINDS, RULE_ROLES, rulesInForce, type AccountRule } from "@/lib/erp/account-rules"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_contracts_${process.pid}_${Date.now()}`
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
const ORG = "erp-contracts-tenant"
const OTHER = "erp-contracts-other"
const DOOMED = "erp-contracts-doomed"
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
]
const THIS_CARD = "20270323090000_erp_contracts_debt_facts"


/** What stood in a tenant's books before the card: a posted receipt, a posted sale and a receipt that is only written. */
const BEFORE_THE_CARD = `BEGIN; SET LOCAL app.org_id = 'old-tenant';
INSERT INTO organizations (id, name, slug, modules, "updatedAt") VALUES ('old-tenant', 'old', 'old-tenant', '{"crm":true,"accounting":true,"warehouse":true}', now());
INSERT INTO companies (id, "organizationId", name, "updatedAt") VALUES ('old-party', 'old-tenant', 'Köhnə Təchizat', now()), ('old-buyer', 'old-tenant', 'Köhnə Alıcı', now());
INSERT INTO products (id, "organizationId", name, unit, "erpKind", price, "updatedAt") VALUES ('old-item', 'old-tenant', 'Un', 'ədəd', 'goods', 10, now());
INSERT INTO erp_legal_entities ("organizationId", id, "shortName", name, prefix, "updatedAt") VALUES ('old-tenant', 'old-firm', 'old', 'KÖHNƏ MMC', 'KO', now());
INSERT INTO erp_warehouses ("organizationId", id, code, name, "updatedAt") VALUES ('old-tenant', 'old-main', '00-000001', 'Əsas anbar', now());
INSERT INTO erp_documents ("organizationId", id, "legalEntityId", kind, number, "numberYear", date, state, "priceMode", operation, "counterpartyId", "warehouseId", "postingNo") VALUES
  ('old-tenant', 'old-receipt', 'old-firm', 'receipt', 'KO00-000001', 2026, '2026-05-10 10:00', 'posted', 'on_top', 'goods', 'old-party', 'old-main', 1),
  ('old-tenant', 'old-sale', 'old-firm', 'sale', 'KO00-000001', 2026, '2026-05-11 10:00', 'posted', 'on_top', 'goods', 'old-buyer', 'old-main', 1),
  ('old-tenant', 'old-draft', 'old-firm', 'receipt', 'KO00-000002', 2026, '2026-05-12 10:00', 'draft', 'on_top', 'goods', 'old-party', 'old-main', 0);
INSERT INTO erp_document_lines ("organizationId", "documentId", "lineNo", "itemId", quantity, price, amount, "vatRate", vat, total) VALUES
  ('old-tenant', 'old-receipt', 1, 'old-item', 10, 20, 200, '18', 36, 236), ('old-tenant', 'old-sale', 1, 'old-item', 1, 30, 30, '18', 5.4, 35.4), ('old-tenant', 'old-draft', 1, 'old-item', 1, 20, 20, '18', 3.6, 23.6);
INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES
  ('old-tenant', 'old-p1', 'old-receipt', 1, 'regular', true, '2026-05-10 10:00'), ('old-tenant', 'old-p2', 'old-sale', 1, 'regular', true, '2026-05-11 10:00');
INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity, direction) VALUES
  ('old-tenant', 'old-p1', 1, 'old-receipt', 'old-firm', 'old-item', 'old-main', '2026-05-10 10:00', 10, 'in'), ('old-tenant', 'old-p2', 1, 'old-sale', 'old-firm', 'old-item', 'old-main', '2026-05-11 10:00', 1, 'out');
COMMIT;`

interface Contract { id: string; kind: string; name: string; number: string; date: string | null; validTo: string | null; closed: boolean; signed: boolean; without: boolean; updatedAt: string; legalEntityName: string; counterpartyName: string }
interface Card { id: string; number: string; date: string; state: string; contractId: string | null; contract: { name: string } | null; totals: { amount: string; vat: string; total: string }; updatedAt: string }
interface Entry { documentId: string; kind: string; itemId: string; debit: string | null; credit: string | null; amount: string; quantity: string | null }

describe.skipIf(!databaseUrl)("contracts, debts and the entries of a receipt on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let contract!: typeof import("@/app/api/v1/warehouse/contracts/[id]/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let missing!: typeof import("@/app/api/v1/accounting/not-reflected/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let affected!: typeof import("@/app/api/v1/accounting/account-rules/affected/route")
  let summary!: typeof import("@/app/api/v1/accounting/summary/route")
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
  const write = (kind: string, body: object) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", ...body }), ctx({ kind })))
  const rewrite = (id: string, body: object) => call(document.PATCH(req(`${WAREHOUSE}/documents/receipt/${id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", ...body }), ctx({ kind: "receipt", id })))
  const open = async (id: string) => card(await call(document.GET(req(`${WAREHOUSE}/documents/receipt/${id}`), ctx({ kind: "receipt", id }))))
  const unposting = (id: string) => call(unpost.POST(req(`${WAREHOUSE}/documents/receipt/${id}/unpost`, "POST", {}), ctx({ kind: "receipt", id })))
  const posting = (id: string) => call(post.POST(req(`${WAREHOUSE}/documents/receipt/${id}/post`, "POST", {}), ctx({ kind: "receipt", id })))
  const line = (itemId: string, quantity: string, price: string, vatRate = "18") => ({ itemId, quantity, price, vatRate })
  const receipt = (counterpartyId: string, lines: object[], more: object = {}) => write("receipt", { counterpartyId, date: "2026-05-10T10:00:00", lines, post: true, ...more })
  const make = (body: object) => call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: "ld", ...body })))
  const made = async (body: object) => { const answer = await make(body); expect(answer.status, JSON.stringify(answer.body)).toBe(201); return answer.body.data.contract as Contract }
  const listOf = async (query: string) => (await call(contracts.GET(req(`${WAREHOUSE}/contracts?${query}`)))).body.data.contracts as Contract[]
  const owed = async (query = "") => (await call(debts.GET(req(`${ACCOUNTING}/contracts${query}`)))).body.data
  const waiting = async () => (await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).body.data
  const put = (body: object) => call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { legalEntityId: "", groupKey: "", validFrom: BEGINNING, ...body })))
  const touched = async (query: Record<string, string>) => (await call(affected.GET(req(`${ACCOUNTING}/account-rules/affected?${new URLSearchParams(query)}`)))).body.data
  const inTenant = <T>(run: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, run)
  const rows = <T>(statement: string, ...values: unknown[]) => inTenant(() => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>
  /** The entries of a document as «Проводки» would show them, by the program's own function. */
  const entries = async (id: string) => ((await inTenant(() => reflection.readReflection(ORG, { documentId: id }))) as Entry[]).map(({ kind, itemId, debit, credit, amount, quantity }) => ({ kind, itemId, debit, credit, amount, quantity }))
  const debtOf = (id: string) => rows<{ side: string; party: string; contract: string; document: string; kind: string; amount: string }>(
    `SELECT side, "counterpartyId" AS party, "contractId" AS contract, "settlementDocumentId" AS document, "debtKind" AS kind, SUM(amount)::text AS amount FROM erp_settlements WHERE "documentId" = $1 GROUP BY 1, 2, 3, 4, 5 HAVING SUM(amount) <> 0`, id)

  let count = 0
  const party = async (name = "Təchizatçı") => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `${name} ${count}` } }))
    return id
  }
  const item = async (name = "Mal") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 10 } }))
    return id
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
${MIGRATIONS.map((one) => readFileSync(`prisma/migrations/${one}/migration.sql`, "utf8")).join("\n")}`)
    sql(scratch!.adminDb, BEFORE_THE_CARD)
    sql(scratch!.adminDb, `BEGIN;
${readFileSync(`prisma/migrations/${THIS_CARD}/migration.sql`, "utf8")}
${readFileSync("prisma/migrations/20270324090000_erp_receipt_from_eqaime/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270325090000_erp_cost_of_goods/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270326090000_erp_document_entries/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270327090000_erp_manual_operations/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270330090000_erp_stock_at_own_moment/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270331090000_erp_money_directories/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270401090000_erp_payments/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270402090000_erp_payment_entries/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270403090000_erp_payment_vat/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270403150000_erp_statement_lines/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270404090000_erp_advance_offset/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270405090000_erp_crm_invoices_adjustment/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270406090000_erp_vat_offset/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270407090000_erp_returns/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270408090000_erp_vat_deposit/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270409090000_erp_opening_balances/migration.sql", "utf8")}
COMMIT;
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    contract = await import("@/app/api/v1/warehouse/contracts/[id]/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    missing = await import("@/app/api/v1/accounting/not-reflected/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    affected = await import("@/app/api/v1/accounting/account-rules/affected/route")
    summary = await import("@/app/api/v1/accounting/summary/route")
    reflection = await import("@/lib/erp/reflection-store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, DOOMED]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        await prisma.erpLegalEntity.create({ data: { organizationId: id, id: id === ORG ? "ld" : `${id}-firm`, shortName: "ld", name: "LD TEST MMC", prefix: "LD" } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
      }
      for (const id of [ORG, OTHER, DOOMED, OLD]) await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      for (const who of ["storekeeper", "sales", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld2", shortName: "ld2", name: "LD TEST2 MMC", prefix: "L2" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold, and the new books have no way around the tenant", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
    const books = ["erp_contracts", "erp_facts", "erp_settlements", "erp_vat_events"]
    const forced = await rows<{ name: string; on: boolean; forced: boolean; policy: string }>(`
      SELECT c.relname::text AS name, c.relrowsecurity AS "on", c.relforcerowsecurity AS forced, p.qual AS policy FROM pg_class c
        JOIN pg_policies p ON p.tablename = c.relname AND p.policyname = 'tenant_isolation' WHERE c.relname = ANY($1::text[]) ORDER BY c.relname`, books)
    expect(forced.map((one) => one.name)).toEqual(books)
    for (const one of forced) {
      expect(one, one.name).toMatchObject({ on: true, forced: true })
      expect(one.policy, one.name).not.toContain("rls_bypass")
    }
  })

  it("u1-A-58: «Договоры» — kind, number, date, name, organization, counterparty, term, closed, signed; the name is the number and the date until another is given", async () => {
    as("admin")
    const supplier = await party()
    const first = await made({ counterpartyId: supplier, number: "12", date: "2026-01-10", validTo: "2027-12-31", signed: true })
    expect(first).toMatchObject({ kind: "supplier", number: "12", date: "2026-01-10", name: "12, 10.01.2026", validTo: "2027-12-31", closed: false, signed: true, without: false, legalEntityName: "LD TEST MMC" })
    expect((await made({ counterpartyId: supplier, kind: "customer", number: "7", name: "Çərçivə müqaviləsi" })).name).toBe("Çərçivə müqaviləsi")
    // The two kinds do not mix, and the organization is a part of the contract.
    expect((await listOf(`kind=supplier&counterparty=${supplier}&organization=ld`)).map((one) => one.id)).toEqual([first.id])
    expect(await listOf(`kind=supplier&counterparty=${supplier}&organization=ld2`)).toEqual([])
    // What is wrong is said by its field.
    expect((await make({ counterpartyId: supplier })).body).toMatchObject({ code: "CONTRACT_FIELD", field: "number" })
    expect((await make({ counterpartyId: supplier, number: "13", date: "2026-05-01", validTo: "2026-04-30" })).body).toMatchObject({ code: "CONTRACT_FIELD", field: "validTo" })
    expect((await make({ counterpartyId: "nobody", number: "1" })).body).toMatchObject({ code: "COUNTERPARTY_NOT_FOUND" })
    // Closed and changed in its card; what somebody else has changed meanwhile is not written over.
    const change = (body: object) => call(contract.PATCH(req(`${WAREHOUSE}/contracts/${first.id}`, "PATCH", body), ctx({ id: first.id })))
    const next = (await change({ number: "12", date: "2026-01-10", name: "", validTo: null, closed: true, signed: true, updatedAt: first.updatedAt })).body.data.contract as Contract
    expect(next).toMatchObject({ closed: true, validTo: null })
    expect((await change({ number: "99", updatedAt: first.updatedAt })).body).toMatchObject({ code: "CONTRACT_STALE" })
    // The database holds the same: a term does not end before it starts, a contract does not disappear.
    await expect(rows(`UPDATE erp_contracts SET "validTo" = '2020-01-01' WHERE id = $1`, first.id)).rejects.toThrow(/erp_contracts_term_check/)
    await expect(rows(`DELETE FROM erp_contracts WHERE id = $1`, first.id)).rejects.toThrow(/only together with its tenant/)
    // Whoever writes a receipt adds the contract; who only looks does not.
    as("storekeeper")
    expect((await make({ counterpartyId: supplier, number: "14" })).status).toBe(201)
    as("viewer")
    expect((await make({ counterpartyId: supplier, number: "15" })).status).toBe(403)
    // Another tenant neither sees it nor writes into it.
    as("admin", OTHER)
    expect(await listOf(`counterparty=${supplier}`)).toEqual([])
    expect((await call(contract.GET(req(`${WAREHOUSE}/contracts/${first.id}`), ctx({ id: first.id })))).status).toBe(404)
  })

  it("u1-A-59: a new counterparty has no contract and the field is asked; «Без договора» makes one of that name; the next document takes it by itself; of two none is chosen", async () => {
    as("admin")
    const [supplier, goods] = [await party(), await item()]
    const refused = await receipt(supplier, [line(goods, "1", "10")])
    expect([refused.status, refused.body.code, refused.body.field]).toEqual([400, "REQUIRED", "contractId"])
    expect(await rows(`SELECT 1 FROM wh_stock_moves WHERE "itemId" = $1`, goods)).toEqual([])
    // Written without posting it may wait for the contract.
    expect(card(await write("receipt", { counterpartyId: supplier, date: "2026-05-10T10:00:00", lines: [line(goods, "1", "10")] })).contractId).toBeNull()
    // Pressed twice at once it is one contract.
    const [none, again] = await Promise.all([made({ counterpartyId: supplier, without: true }), made({ counterpartyId: supplier, without: true })])
    expect([none.id, none.name, none.without]).toEqual([again.id, "Müqaviləsiz", true])
    expect(card(await receipt(supplier, [line(goods, "1", "10")])).contractId).toBe(none.id)
    // The same company for another organization of ours, or as a customer, is asked again.
    expect((await receipt(supplier, [line(goods, "1", "10")], { legalEntityId: "ld2" })).body).toMatchObject({ code: "REQUIRED", field: "contractId" })
    expect((await write("sale", { counterpartyId: supplier, date: "2026-05-11T10:00:00", lines: [line(goods, "1", "20")], post: true })).body).toMatchObject({ code: "REQUIRED", field: "contractId" })
    // With two open contracts none stands there by itself; closed, one leaves the choice.
    const second = await made({ counterpartyId: supplier, number: "2", date: "2026-02-02" })
    expect((await receipt(supplier, [line(goods, "1", "10")])).body).toMatchObject({ code: "REQUIRED", field: "contractId" })
    expect(card(await receipt(supplier, [line(goods, "1", "10")], { contractId: second.id })).contract?.name).toBe("2, 02.02.2026")
    await call(contract.PATCH(req(`${WAREHOUSE}/contracts/${none.id}`, "PATCH", { closed: true, updatedAt: none.updatedAt }), ctx({ id: none.id })))
    expect(card(await receipt(supplier, [line(goods, "1", "10")])).contractId).toBe(second.id)
    // A contract of somebody else is not taken, whatever the request says; the database refuses it as well.
    const stranger = await made({ counterpartyId: await party(), number: "3" })
    expect((await receipt(supplier, [line(goods, "1", "10")], { contractId: stranger.id })).body).toMatchObject({ code: "CONTRACT_NOT_FOUND", field: "contractId" })
    await expect(rows(`UPDATE erp_documents SET "contractId" = $1 WHERE "contractId" = $2`, stranger.id, second.id)).rejects.toThrow(/erp_documents_contract_fkey/)
  })

  it("u3-P-01#024: a receipt gives the goods to 205.01 and their VAT to 241.03, both against 531.01, by item and with the quantity", async () => {
    as("admin")
    const [supplier, first, second] = [await party(), await item(), await item()]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    const bought = card(await receipt(supplier, [line(first, "100", "100"), line(second, "3", "10,55"), line(first, "50", "100"), line(second, "2", "7", "none")], { contractId }))
    expect(await entries(bought.id)).toEqual([
      { kind: "purchase.goods", itemId: first, debit: "205.01", credit: "531.01", amount: "15000.00", quantity: "150.000" },
      { kind: "purchase.goods", itemId: second, debit: "205.01", credit: "531.01", amount: "45.65", quantity: "5.000" },
      { kind: "purchase.vat", itemId: first, debit: "241.03", credit: "531.01", amount: "2700.00", quantity: null },
      { kind: "purchase.vat", itemId: second, debit: "241.03", credit: "531.01", amount: "5.70", quantity: null },
    ])
    // «ƏDV cəmi»: the VAT is inside the price, and the two parts give the invoice back.
    const inside = card(await receipt(supplier, [line(first, "3", "11,80")], { contractId, priceMode: "in_sum" }))
    expect((await entries(inside.id)).map(({ kind, amount }) => [kind, amount])).toEqual([["purchase.goods", "30.00"], ["purchase.vat", "5.40"]])
    expect(inside.totals.total).toBe("35.40")
  })

  it("u3-R-01: the debt stands on the counterparty, the contract and the invoice, with VAT in one sum", async () => {
    as("admin")
    const [supplier, goods] = [await party("Kofe"), await item()]
    const one = await made({ counterpartyId: supplier, number: "12", date: "2026-01-10", validTo: "2099-12-31" })
    const two = await made({ counterpartyId: supplier, number: "4/K", date: "2025-03-03" })
    const first = card(await receipt(supplier, [line(goods, "100", "20")], { contractId: one.id, incomingNumber: "MT261200000085" }))
    const second = card(await receipt(supplier, [line(goods, "50", "20")], { contractId: two.id }))
    expect(await debtOf(first.id)).toEqual([{ side: "supplier", party: supplier, contract: one.id, document: first.id, kind: "debt", amount: "2360.00" }])
    const page = await owed()
    expect(page.parties.find((row: { id: string }) => row.id === supplier)).toMatchObject({ debt: "3540.00", invoices: 2, contracts: 2, without: false })
    const own = await owed(`?party=${supplier}`)
    expect(own.debt).toBe("3540.00")
    expect(own.contracts.map((row: { id: string; debt: string; invoices: { id: string; amount: string; incomingNumber: string }[] }) => [row.id, row.debt, row.invoices.map((invoice) => [invoice.id, invoice.amount, invoice.incomingNumber])])).toEqual([
      [one.id, "2360.00", [[first.id, "2360.00", "MT261200000085"]]], [two.id, "1180.00", [[second.id, "1180.00", ""]]],
    ])
    expect((await owed("?view=list")).contracts.find((row: { id: string }) => row.id === one.id)).toMatchObject({ debt: "2360.00", name: "12, 10.01.2026" })
    // The panel says the same total; another organization of ours owes nothing.
    expect((await call(summary.GET(req(`${ACCOUNTING}/summary`)))).body.data.summary.debt).toEqual({ total: page.total, invoices: page.invoices })
    expect((await owed("?organization=ld2")).total).toBe("0.00")
    // Another contract put into the posted receipt moves its debt there.
    const opened = await open(second.id)
    card(await rewrite(second.id, { counterpartyId: supplier, contractId: one.id, date: opened.date, lines: [line(goods, "50", "20")], updatedAt: opened.updatedAt, post: true }))
    expect(await debtOf(second.id)).toEqual([expect.objectContaining({ contract: one.id, amount: "1180.00" })])
    as("admin", OTHER)
    expect((await owed()).parties).toEqual([])
  })

  it("u3-P-02#024: the four numbers of a supplier's invoice — the receipt writes «начислено», the paid ones wait for a payment", async () => {
    as("admin")
    const [supplier, goods] = [await party(), await item()]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    const bought = card(await receipt(supplier, [line(goods, "100", "100")], { contractId }))
    const [invoice] = (await owed(`?party=${supplier}`)).contracts[0].invoices
    expect(invoice).toMatchObject({ id: bought.id, charged: "10000.00", chargedVat: "1800.00", paid: "0.00", paidVat: "0.00" })
    expect(await rows(`SELECT side, event, amount::text AS amount, vat::text AS vat FROM erp_vat_events WHERE "documentId" = $1`, bought.id)).toEqual([{ side: "purchase", event: "charged", amount: "10000.00", vat: "1800.00" }])
  })

  it("u4-D-1.2: «Провести» gives the entries, the debt and «начислено» at once; a correction and «Отменить проведение» take them back whole", async () => {
    as("admin")
    const [supplier, goods] = [await party(), await item()]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    const draft = card(await write("receipt", { counterpartyId: supplier, contractId, date: "2026-05-10T10:00:00", lines: [line(goods, "10", "10")] }))
    expect(await entries(draft.id)).toEqual([])
    expect(card(await posting(draft.id)).state).toBe("posted")
    expect((await entries(draft.id)).map((one) => one.amount)).toEqual(["100.00", "18.00"])
    // Only the price is corrected: the quantity stands, the money is stornoed and written anew in one pair.
    const opened = await open(draft.id)
    card(await rewrite(draft.id, { counterpartyId: supplier, contractId, date: opened.date, lines: [line(goods, "10", "12")], updatedAt: opened.updatedAt, post: true }))
    expect((await entries(draft.id)).map(({ amount, quantity }) => [amount, quantity])).toEqual([["120.00", "10.000"], ["21.60", null]])
    expect((await debtOf(draft.id)).map((one) => one.amount)).toEqual(["141.60"])
    expect((await rows<{ kind: string; accounting: boolean }>(`SELECT kind, accounting FROM erp_postings WHERE "documentId" = $1 ORDER BY "postingNo"`, draft.id)).map((one) => [one.kind, one.accounting])).toEqual([["regular", true], ["storno", false], ["regular", false]])
    // The number of the e-qaimə changes nothing in the books.
    const again = await open(draft.id)
    card(await rewrite(draft.id, { counterpartyId: supplier, contractId, date: again.date, lines: [line(goods, "10", "12")], incomingNumber: "MT000000000123", updatedAt: again.updatedAt }))
    expect(await rows(`SELECT 1 FROM erp_postings WHERE "documentId" = $1`, draft.id)).toHaveLength(3)
    expect(card(await unposting(draft.id)).state).toBe("draft")
    expect([await entries(draft.id), await debtOf(draft.id)]).toEqual([[], []])
    // The steps stay in the books: nothing was erased.
    expect(Number((await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM erp_facts WHERE "documentId" = $1`, draft.id))[0].n)).toBe(8)
  })

  it("the books of money are only added to, and a line that does not agree with its facts is refused at the end", async () => {
    as("admin")
    const [supplier, goods] = [await party(), await item()]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    const bought = card(await receipt(supplier, [line(goods, "1", "100")], { contractId }))
    for (const table of ["erp_facts", "erp_settlements", "erp_vat_events"]) {
      await expect(rows(`UPDATE "${table}" SET amount = amount WHERE "documentId" = $1`, bought.id), table).rejects.toThrow(/permission denied/)
      expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${ORG}'; DELETE FROM "${table}" WHERE "documentId" = '${bought.id}'; COMMIT;`), table).toThrow(/append-only/)
    }
    const posting = (more: string) => `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'stray', '${bought.id}', 9, 'regular', false, '2026-05-10 10:00'); ${more} COMMIT;`
    const fact = (amount: string) => `INSERT INTO erp_facts ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", kind, date, amount, "itemId") VALUES ('${ORG}', 'stray', 1, '${bought.id}', 'ld', 'purchase.goods', '2026-05-10 10:00', ${amount}, '${goods}');`
    // A fact without its debt; a debt less than its facts; a line below zero outside a storno; a line to an old posting.
    expect(() => sql(scratch!.adminDb, posting(fact("100")))).toThrow(/do not agree with its facts/)
    expect(() => sql(scratch!.adminDb, posting(`${fact("100")} INSERT INTO erp_settlements ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", side, "counterpartyId", "contractId", "settlementDocumentId", "debtKind", date, amount) VALUES ('${ORG}', 'stray', 1, '${bought.id}', 'ld', 'supplier', '${supplier}', '${contractId}', '${bought.id}', 'debt', '2026-05-10 10:00', 99.99);`))).toThrow(/do not agree with its facts/)
    expect(() => sql(scratch!.adminDb, posting(fact("-1")))).toThrow(/below zero/)
    const [head] = await rows<{ id: string }>(`SELECT id FROM erp_postings WHERE "documentId" = $1`, bought.id)
    await expect(rows(`INSERT INTO erp_vat_events ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", side, "counterpartyId", "settlementDocumentId", event, date, amount, vat) VALUES ($1, $2, 9, $3, 'ld', 'purchase', $4, $3, 'paid', '2026-05-10 10:00', 1, 0)`, ORG, head.id, bought.id, supplier)).rejects.toThrow(/own transaction/)
  })

  it("u4-D-1.9: without an account the document is posted, the goods and the debt are there, and the fact has no entry at all — neither side", async () => {
    as("admin")
    const [supplier, goods, odd] = [await party("Ev Əşyaları"), await item(), await item("Fincan")]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    // A kind that has no account of the goods: what a storekeeper cannot know and is not stopped by.
    await rls.runWithRlsBypass(() => prisma.product.update({ where: { id: odd }, data: { erpKind: "materials" } }))
    expect((await put({ role: "stock", groupKey: "materials", accountCode: "201.01" })).status).toBe(201)
    const bought = card(await receipt(supplier, [line(goods, "1", "100"), line(odd, "2", "50")], { contractId }))
    await rls.runWithRlsBypass(() => prisma.product.update({ where: { id: odd }, data: { erpKind: "services" } }))
    const shown = await entries(bought.id)
    expect(shown.find((one) => one.kind === "purchase.goods" && one.itemId === odd)).toMatchObject({ debit: null, credit: "531.01", amount: "100.00" })
    expect(shown.filter((one) => one.debit && one.credit).map((one) => [one.kind, one.itemId])).toEqual([["purchase.goods", goods], ["purchase.vat", goods], ["purchase.vat", odd]])
    expect((await debtOf(bought.id)).map((one) => one.amount)).toEqual(["236.00"])
    expect(await rows(`SELECT quantity::text AS q FROM wh_balances WHERE "itemId" = $1`, odd)).toEqual([{ q: "2.000" }])
  })

  it("u4-D-3.3: «Не отражено» names the document, the account that was not found and the group it is for", async () => {
    as("accountant")
    const list = await waiting()
    expect(list.count).toBe(1)
    expect(list.missing).toEqual([{ role: "stock", groupKey: "services", documents: 1, items: [expect.stringContaining("Fincan")] }])
    expect(list.documents).toEqual([expect.objectContaining({ kind: "receipt", counterpartyName: expect.stringContaining("Ev Əşyaları"), amount: "100.00", missing: [{ role: "stock", groupKey: "services" }] })])
    // The accountant sees it; the chief sets the account. A storekeeper has no such page.
    expect(list.mayWrite).toBe(false)
    expect((await call(summary.GET(req(`${ACCOUNTING}/summary`)))).body.data.summary.waiting).toBe(1)
    as("chief")
    expect((await waiting()).mayWrite).toBe(true)
    as("storekeeper")
    expect((await call(missing.GET(req(`${ACCOUNTING}/not-reflected`)))).status).toBe(403)
    as("admin", OTHER)
    expect((await waiting()).count).toBe(0)
  })

  it("u4-D-3.3a: an account set, the entries are there at the next look and nothing was done to the document", async () => {
    as("chief")
    const [{ id }] = (await waiting()).documents
    const before = await rows(`SELECT "postingNo", "updatedAt" FROM erp_documents WHERE id = $1`, id)
    expect((await put({ role: "stock", groupKey: "services", accountCode: "205.01" })).status).toBe(201)
    expect(await waiting()).toMatchObject({ count: 0, missing: [], documents: [] })
    expect((await entries(id)).every((one) => one.debit && one.credit === "531.01")).toBe(true)
    expect(await rows(`SELECT "postingNo", "updatedAt" FROM erp_documents WHERE id = $1`, id)).toEqual(before)
    // Taken back, the document waits again: it is read, never kept.
    expect((await put({ role: "stock", groupKey: "services", accountCode: null })).status).toBe(201)
    expect((await waiting()).count).toBe(1)
    await put({ role: "stock", groupKey: "services", accountCode: "205.01" })
  })

  it("u4-D-3.4: before an account is changed the program says how many documents and of which days; changed, their entries are the new ones", async () => {
    as("chief")
    const [supplier, goods] = [await party("Şəkər Zavodu"), await item()]
    const contractId = (await made({ counterpartyId: supplier, number: "1" })).id
    const on = async (day: string, more: object = {}) => card(await receipt(supplier, [line(goods, "1", "100")], { contractId, date: `${day}T10:00:00`, ...more }))
    const early = await on("2031-03-01")
    const [first, second, third] = [await on("2031-03-05"), await on("2031-03-05"), await on("2031-03-09")]
    // Not posted, it has no entries to change.
    await write("receipt", { counterpartyId: supplier, contractId, date: "2031-03-07T10:00:00", lines: [line(goods, "1", "100")] })
    const asked = { role: "stock", groupKey: "goods", validFrom: "2031-03-05", accountCode: "205.02" }
    const effect = await touched(asked)
    expect(effect).toMatchObject({ count: 3, from: "2031-03-05", to: "2031-03-09", days: [{ day: "2031-03-05", count: 2 }, { day: "2031-03-09", count: 1 }] })
    expect(effect.documents.map((one: { id: string; amount: string }) => [one.id, one.amount])).toEqual([[third.id, "100.00"], ...[first, second].sort((a, b) => (a.number < b.number ? 1 : -1)).map((one) => [one.id, "100.00"])])
    // It only asked: nothing is changed yet.
    expect((await entries(first.id))[0].debit).toBe("205.01")
    expect((await put(asked)).status).toBe(201)
    expect([(await entries(early.id))[0].debit, (await entries(first.id))[0].debit, (await entries(third.id))[0].debit]).toEqual(["205.01", "205.02", "205.02"])
    expect((await debtOf(first.id)).map((one) => one.amount)).toEqual(["118.00"])
    // The same account again changes nobody; another organization's rule touches only its own; a role no document asks — none.
    expect((await touched({ ...asked, validFrom: "2031-03-06" })).count).toBe(0)
    expect((await touched({ ...asked, legalEntityId: "ld2", accountCode: "205.03" })).count).toBe(0)
    expect((await touched({ role: "income", groupKey: "goods", validFrom: "2031-03-01", accountCode: "601.02" })).count).toBe(0)
    // «Əvvəlki kimi qaytar» is asked the same way.
    expect(await touched({ role: "stock", groupKey: "goods", validFrom: "2031-03-05" })).toMatchObject({ count: 3 })
    expect((await touched({ role: "supplier", validFrom: "2031-03-09", accountCode: "531.02" })).count).toBe(1)
  })

  it("the account the database finds is the one the screens find: every role, kind and organization, on days around every rule", async () => {
    as("chief")
    for (const rule of [
      { role: "stock", groupKey: "goods", validFrom: "2030-02-01", accountCode: "205.02" }, { role: "stock", groupKey: "", legalEntityId: "ld2", validFrom: "2030-01-15", accountCode: "205.03" },
      { role: "supplier", legalEntityId: "ld2", validFrom: "2030-03-01", accountCode: "531.02" }, { role: "inputVat", groupKey: "goods", legalEntityId: "ld2", validFrom: "2030-02-01", accountCode: "241.02" },
      { role: "stock", groupKey: "goods", validFrom: "2030-02-01", accountCode: null },
    ]) await put(rule)
    const inForce = rulesInForce((await call(rules.GET(req(`${ACCOUNTING}/account-rules`)))).body.data.editions as AccountRule[])
    const asked = RULE_ROLES.flatMap((role) => ["", ...RULE_KINDS].flatMap((groupKey) => ["ld", "ld2"].flatMap((legalEntityId) => ["2030-01-14", "2030-01-15", "2030-02-01", "2030-03-01", "2031-03-05"].map((day) => ({ role, groupKey, legalEntityId, day })))))
    const found = await rows<{ code: string | null }>(`
      SELECT acc_account_for($1, one.role, one.entity, one.kind, one.day::date) AS code
        FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS one(role, entity, kind, day, at) ORDER BY at`,
    ORG, asked.map((one) => one.role), asked.map((one) => one.legalEntityId), asked.map((one) => one.groupKey), asked.map((one) => one.day))
    const settlements = new Set(["supplier", "advanceOut", "customer", "advanceIn"])
    // A role of the settlements is asked without a kind, a role of goods with one: the two that are never asked are left out.
    const both = asked.map((one, index) => ({ ...one, base: found[index].code, code: accountFor(inForce, one).code })).filter((one) => (one.groupKey === "") === settlements.has(one.role) && one.role !== "money")
    expect(both.length).toBeGreaterThan(300)
    expect(both.filter((one) => one.base !== one.code)).toEqual([])
  })

  it("the documents posted before the card: they stand on «Без договора», and their debt is counted when it is asked for — the supplier's and the customer's", async () => {
    as("admin", OLD)
    const before = await owed()
    expect([before.total, before.uncounted, before.parties.map((one: { name: string; without: boolean }) => [one.name, one.without])]).toEqual(["0.00", 2, [["Köhnə Təchizat", true]]])
    // The draft waits as it was; the sale stands on its own contract with the buyer.
    const placed = await inTenant(() => prisma.$queryRawUnsafe(`SELECT d.id, c.kind FROM erp_documents d LEFT JOIN erp_contracts c ON c.id = d."contractId" ORDER BY d.id`), OLD)
    expect(placed).toEqual([{ id: "old-draft", kind: null }, { id: "old-receipt", kind: "supplier" }, { id: "old-sale", kind: "customer" }])
    expect((await call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST", {})))).body.data).toEqual({ done: 2, left: 0 })
    const after = await owed()
    expect([after.total, after.invoices, after.uncounted]).toEqual(["236.00", 1, 0])
    const due = await owed("?side=customer")
    expect([due.total, due.invoices]).toEqual(["35.40", 1])
    // The stock did not move, and a second press does nothing.
    expect(await inTenant(() => prisma.$queryRawUnsafe(`SELECT quantity::text AS q FROM wh_balances`), OLD)).toEqual([{ q: "9.000" }])
    expect((await call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST", {})))).body.data).toEqual({ done: 0, left: 0 })
    as("viewer")
    expect((await call(debts.POST(req(`${ACCOUNTING}/contracts`, "POST", {})))).status).toBe(403)
  })

  it("a tenant that is deleted takes its contracts and books of money with it, and only so", async () => {
    await rls.runWithRlsBypass(async () => {
      await prisma.company.create({ data: { organizationId: DOOMED, id: "doomed-party", name: "Təchizatçı" } })
      await prisma.product.create({ data: { organizationId: DOOMED, id: "doomed-item", name: "Un", unit: "ədəd", erpKind: "goods" } })
    })
    as("admin", DOOMED)
    const place = { legalEntityId: `${DOOMED}-firm`, counterpartyId: "doomed-party" }
    await made({ ...place, number: "1" })
    card(await write("receipt", { ...place, warehouseId: `${DOOMED}-main`, date: "2026-05-10T10:00:00", lines: [line("doomed-item", "3", "10")], post: true }))
    expect((await owed()).total).toBe("35.40")
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    expect(() => sql(scratch!.adminDb, `DO $$ BEGIN
      IF ${["erp_contracts", "erp_facts", "erp_settlements", "erp_vat_events", "erp_documents"].map((table) => `EXISTS (SELECT 1 FROM "${table}" WHERE "organizationId" = '${DOOMED}')`).join(" OR ")} THEN RAISE EXCEPTION 'rows of the deleted tenant are left'; END IF; END $$;`)).not.toThrow()
  }, 120_000)
})

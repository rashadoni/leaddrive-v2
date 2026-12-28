/**
 * A month beside the previous program, on a real Postgres (ERP card 048; rules D-8.1, D-8.2, D-8.4–D-8.7, A-38, D-4.3): our figures out of the entries, theirs as a person
 * wrote them or a turnover sheet has them, what is not kept here on its own line, the tolerance, the return marked as sent, the signature that holds while nothing changes.
 * Written and read by the real routes; the application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { CompareRow } from "@/lib/erp/month-compare"
import type { MonthCompare } from "@/lib/erp/month-compare-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_compare_${process.pid}_${Date.now()}`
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
const ORG = "erp-compare-tenant"
const OTHER = "erp-compare-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_month_signatures", "erp_client_accounts", "erp_goods_tolerances", "erp_month_figures", "erp_vat_filings",
  "acc_pinned_entries", "acc_pinned_months", "erp_change_ban_log", "erp_change_bans", "erp_month_balances",
  "erp_month_runs", "erp_month_operations",
  "erp_vat_decisions", "erp_trial_steps", "erp_opening_checks",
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
  "20270326090000_erp_document_entries", "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close", "20270412090000_erp_month_balances", "20270413090000_erp_change_ban", "20270414090000_erp_vat_filings", "20270415090000_erp_month_comparison",
]

describe.skipIf(!databaseUrl)("a month beside the previous program, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let banRoute!: typeof import("@/app/api/v1/accounting/ban/route")
  let compareRoute!: typeof import("@/app/api/v1/accounting/month/compare/route")
  let fileRoute!: typeof import("@/app/api/v1/accounting/month/compare/file/route")
  let exportRoute!: typeof import("@/app/api/v1/accounting/month/compare/export/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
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
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let nth = 0
  /** An organization whose goods have a cost from the first month. */
  const firm = async () => {
    const id = `firm-${++nth}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${nth} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date("2025-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    return id
  }
  type Card = DocumentCard & { cost: { total: string } | null; updatedAt: string }
  const at = (day: string) => (day.includes("T") ? day : `${day}T12:00:00`)
  const document = async (kind: string, entity: string, day: string, quantity: string, more: Record<string, unknown> = {}, line: object = {}) => good<{ document: Card }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), post: true, lines: [{ itemId: "goods", quantity, ...line }], ...more,
  }), ctx({ kind })))).document
  /** Goods come by «Оприходование» at a price and leave by «Списание» at what they cost: neither needs a counterparty. */
  const bring = (entity: string, day: string, quantity: string, price: string) => document("surplus", entity, day, quantity, {}, { price })
  const take = (entity: string, day: string, quantity: string) => document("writeoff", entity, day, quantity)
  /** A buyer or a supplier with one contract. */
  const party = async (entity: string, kind: "supplier" | "customer", name: string) => {
    const id = `party-${++nth}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } }))
    return { id, contract: good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId: id, number: "1" })))).contract.id }
  }
  type Party = Awaited<ReturnType<typeof party>>
  /** An invoice of goods with 18 % on top. */
  const invoice = (kind: "receipt" | "sale", entity: string, with_: Party, day: string, quantity: string, price: string, itemId = "goods") =>
    document(kind, entity, day, quantity, { priceMode: "on_top", counterpartyId: with_.id, contractId: with_.contract }, { itemId, price, vatRate: "18" })
  const page = async (entity: string, month?: string) => good<{ month: MonthClose; mayClose: boolean }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${entity}${month ? `&month=${month}` : ""}`))))
  const month = async (entity: string, of: string) => (await page(entity, of)).month
  const ask = (body: object) => call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", body)))
  /** «Выполнить закрытие месяца», asked for until it is done, as the screen does. */
  const carry = async (body: object): Promise<{ closed: string[]; turns: number }> => {
    for (let turns = 1; ; turns += 1) {
      const { closed } = good<MonthProgress>(await ask(body))
      if (closed) return { closed, turns }
      expect(turns).toBeLessThan(12)
    }
  }
  const close = (entity: string, of: string) => carry({ action: "close", legalEntityId: entity, month: of })
  const code = ({ status, body }: { status: number; body: { code?: string } }) => [status, body?.code]
  const ban = (entity: string, until: string | null, more: object = {}) => call(banRoute.PUT(req(`${ACCOUNTING}/ban`, "PUT", { legalEntityId: entity, section: "", scope: "all", until, ...more })))
  const compared = async (entity: string, month = "2026-01") => good<{ compare: MonthCompare; mayWrite: boolean }>(await call(compareRoute.GET(req(`${ACCOUNTING}/month/compare?organization=${entity}&month=${month}`))))
  const compare = async (entity: string, month = "2026-01") => (await compared(entity, month)).compare
  const NONE = { opening: null, debit: null, credit: null, closing: null }
  const put = (entity: string, rows: object[], more: object = {}) => call(compareRoute.PUT(req(`${ACCOUNTING}/month/compare`, "PUT", { legalEntityId: entity, month: "2026-01", rows, ...more })))
  const say = (entity: string, account: string, figures: object, line = "said") => put(entity, [{ account, line, ...NONE, ...figures }])
  const act = (entity: string, body: object, month = "2026-01") => call(compareRoute.POST(req(`${ACCOUNTING}/month/compare`, "POST", { legalEntityId: entity, month, ...body })))
  const rowOf = ({ rows: all }: MonthCompare, account: string): CompareRow => all.find((row) => row.account === account)!
  const load = async (entity: string, grid: string[][]) => {
    const form = new FormData()
    form.set("legalEntityId", entity)
    form.set("file", new File([grid.map((row) => row.map((cell) => `"${cell}"`).join(",")).join("\n")], "osv.csv", { type: "text/csv" }))
    return call(fileRoute.POST(new NextRequest(`${ACCOUNTING}/month/compare/file`, { method: "POST", body: form })))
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
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries", "erp_trial_steps", "erp_change_ban_log" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    banRoute = await import("@/app/api/v1/accounting/ban/route")
    compareRoute = await import("@/app/api/v1/accounting/month/compare/route")
    fileRoute = await import("@/app/api/v1/accounting/month/compare/file/route")
    exportRoute = await import("@/app/api/v1/accounting/month/compare/export/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "LD Mal", unit: "ədəd", erpKind: "goods", price: 10 } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      // The goods have a cost from the first month of the books, so their balance has an entry.
      await prisma.erpPostingSettings.upsert({ where: { organizationId: ORG }, create: { organizationId: ORG, costFrom: new Date("2025-12-01T00:00:00Z") }, update: { costFrom: new Date("2025-12-01T00:00:00Z") } })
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

  it("u4-D-8.1, u4-D-8.2: twelve accounts and no others: the opening, the turnovers and the closing here, the same of the previous program as the chief wrote them, and the difference of each", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    await invoice("receipt", entity, supplier, "2025-12-20", "1", "500")
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await take(entity, "2026-01-20", "2")
    const fresh = await compare(entity)
    expect(fresh.rows.map((row) => row.account)).toEqual(["205.01", "221.01", "223.01", "224.04.1", "211.01", "241.03", "241.04", "217.АВ", "243.01", "531.01", "543.01", "521.02"])
    expect([rowOf(fresh, "531.01").here, rowOf(fresh, "205.01").here, rowOf(fresh, "531.01").state]).toEqual([{ opening: "-590.00", debit: "0.00", credit: "1180.00", closing: "-1770.00" }, { opening: "500.00", debit: "1000.00", credit: "600.00", closing: "900.00" }, "unsaid"])
    good(await say(entity, "531.01", { closing: "-1800.00" }))
    good(await say(entity, "205.01", { opening: "500.00", debit: "1000.00", credit: "600.00", closing: "900.00" }))
    const said = await compare(entity)
    expect([rowOf(said, "531.01").difference, rowOf(said, "531.01").state, rowOf(said, "205.01").state, said.counts]).toEqual([{ ...NONE, closing: "30.00" }, "differs", "agreed", { compared: 3, agreed: 1, differences: 1, unsaid: 1 }])
    // Taken off, it is no longer said; an account outside the list is not taken.
    good(await say(entity, "531.01", {}))
    expect(rowOf(await compare(entity), "531.01").state).toBe("unsaid")
    expect((await say(entity, "601.01.1", { closing: "1.00" })).status).toBe(400)
    const file = await exportRoute.GET(req(`${ACCOUNTING}/month/compare/export?organization=${entity}&month=2026-01`))
    expect([file.status, file.headers.get("content-type")?.includes("spreadsheetml")]).toEqual([200, true])
    as("accountant")
    expect([(await compared(entity)).mayWrite, (await say(entity, "205.01", { closing: "1.00" })).status]).toEqual([false, 403])
    as("storekeeper")
    expect((await call(compareRoute.GET(req(`${ACCOUNTING}/month/compare?organization=${entity}&month=2026-01`)))).status).toBe(403)
    as("admin", OTHER)
    expect(code(await say(entity, "205.01", { closing: "1.00" }))).toEqual([404, "LEGAL_ENTITY_NOT_FOUND"])
  })

  it("u4-D-8.4: what is not kept here stands on its own line of the VAT and of the suppliers, and explains the difference; no other account has it", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    good(await say(entity, "531.01", { closing: "-3540.00" }))
    expect(rowOf(await compare(entity), "531.01")).toMatchObject({ state: "differs", difference: { closing: "2360.00" }, outside: NONE })
    good(await say(entity, "531.01", { closing: "-2360.00" }, "outside"))
    expect(rowOf(await compare(entity), "531.01")).toMatchObject({ state: "agreed", difference: { closing: "0.00" }, outside: { closing: "-2360.00" }, here: { closing: "-1180.00" } })
    good(await say(entity, "521.02", { closing: "0.00" }, "outside"))
    expect([(await compare(entity)).rows.filter((row) => row.outside).map((row) => row.account), (await say(entity, "205.01", { closing: "1.00" }, "outside")).status]).toEqual([["241.03", "241.04", "531.01", "521.02"], 400])
    await expect(rows(`INSERT INTO erp_month_figures ("organizationId", "legalEntityId", month, account, line, closing) VALUES ($1, $2, '2026-01-01', '205.01', 'outside', 1)`, ORG, entity)).rejects.toThrow(/line_check/)
  })

  it("u4-D-8.5: a difference of the goods within the tolerance is none; the tolerance is set before the month, and one set later begins with the next", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    good(await say(entity, "205.01", { closing: "1001.60" }))
    const today = (await compared(entity)).compare
    expect([rowOf(today, "205.01").state, today.tolerance]).toEqual(["differs", null])
    good(await act(entity, { action: "tolerance", amount: "5.00" }))
    // Today is long after January: for that month it was set too late.
    expect(await compare(entity)).toMatchObject({ tolerance: null, later: { amount: "5.00" } })
    await rls.runWithTenant(ORG, () => prisma.erpGoodsTolerance.create({ data: { organizationId: ORG, legalEntityId: entity, amount: "2.00", setOn: new Date("2025-12-28T00:00:00Z"), authorName: "chief" } }))
    const held = await compare(entity)
    expect([rowOf(held, "205.01").state, held.tolerance, held.counts.differences]).toEqual(["tolerance", { amount: "2.00", setOn: "2025-12-28", authorName: "chief" }, 0])
    good(await say(entity, "205.01", { closing: "1002.01" }))
    expect(rowOf(await compare(entity), "205.01").state).toBe("differs")
    await expect(rows(`UPDATE erp_goods_tolerances SET amount = 100 WHERE "legalEntityId" = $1`, entity)).rejects.toThrow(/append-only|permission denied/)
  })

  it("u4-D-8.6: the return of the month is marked as sent with its day and its sum, and the mark is taken off", async () => {
    as("chief")
    const entity = await firm()
    good(await act(entity, { action: "filing", filedOn: "2026-02-18", amount: "2910.00" }))
    expect((await compare(entity)).filing).toEqual({ filedOn: "2026-02-18", amount: "2910.00", authorName: "chief" })
    good(await act(entity, { action: "filing", filedOn: "2026-02-19", amount: "2900.00" }))
    expect([(await compare(entity)).filing?.amount, (await compare(entity, "2026-02")).filing]).toEqual(["2900.00", null])
    expect((await act(entity, { action: "filing", filedOn: "2026-02-19", amount: null })).status).toBe(400)
    good(await act(entity, { action: "filing", filedOn: null, amount: null }))
    expect((await compare(entity)).filing).toBeNull()
    as("accountant")
    expect((await act(entity, { action: "filing", filedOn: "2026-02-18", amount: "1.00" })).status).toBe(403)
  })

  it("u4-D-8.7: the chief signs what they see; a difference needs a word; any change of either side takes the signature down; the general date of the ban is taken without it, with a warning", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    const unsigned = await ban(entity, "2026-01-31")
    expect([unsigned.status, unsigned.body.data.unsigned, (await month(entity, "2026-01")).compared]).toEqual([200, "2026-01", false])
    good(await say(entity, "205.01", { closing: "990.00" }))
    const seen = await compare(entity)
    expect(code(await act(entity, { action: "sign", fingerprint: seen.fingerprint }))).toEqual([400, "REASON_REQUIRED"])
    expect(code(await act(entity, { action: "sign", fingerprint: "0".repeat(64), reason: "x" }))).toEqual([409, "COMPARISON_CHANGED"])
    good(await act(entity, { action: "sign", fingerprint: seen.fingerprint, reason: "Köhnə proqramda 10 manat yuvarlaqlaşdırma" }))
    expect((await compare(entity)).signature).toMatchObject({ signedBy: "chief", holds: true, differences: 1, compared: 1, reason: "Köhnə proqramda 10 manat yuvarlaqlaşdırma" })
    const signed = await ban(entity, "2026-01-31", { section: "accounting" })
    expect([signed.body.data.unsigned, (await month(entity, "2026-01")).compared]).toEqual([null, true])
    good(await say(entity, "205.01", { closing: "1000.00" }))
    expect((await compare(entity)).signature?.holds).toBe(false)
    good(await act(entity, { action: "sign", fingerprint: (await compare(entity)).fingerprint }))
    expect((await compare(entity)).signature).toMatchObject({ holds: true, differences: 0, reason: "" })
    // What is entered here later takes it down too.
    good(await ban(entity, "2025-12-31", { section: "accounting", reason: "LD" }))
    good(await ban(entity, "2025-12-31", { reason: "LD" }))
    await bring(entity, "2026-01-06", "1", "100")
    expect((await compare(entity)).signature?.holds).toBe(false)
    await expect(rows(`DELETE FROM erp_month_signatures WHERE "legalEntityId" = $1`, entity)).rejects.toThrow(/append-only|permission denied/)
  })

  it("u1-A-38: a turnover sheet of the previous program fills the comparison; the client's own accounts go to ours by a table, and one nobody has named is asked about", async () => {
    as("chief")
    const entity = await firm()
    const sheet = [
      ["Dövriyyə-qalıq cədvəli"],
      ["Hesab", "", "Debet", "Kredit", "Debet", "Kredit", "Debet", "Kredit"],
      ["205", "Mallar", "500,00", "", "1 000,00", "600,00", "900,00", ""],
      ["205.01", "Anbarda mallar", "500,00", "", "1 000,00", "600,00", "900,00", ""],
      ["531.01.1", "Yerli təchizatçılar", "", "590,00", "", "1 180,00", "", "1 770,00"],
      ["531.01.2", "İdxal", "", "", "", "200,00", "", "200,00"],
      ["533.01", "Əməkhaqqı", "", "", "", "90,00", "", "90,00"],
    ]
    const read = good<{ figures: { account: string }[]; unknown: { account: string }[] }>(await load(entity, sheet))
    expect([read.figures, read.unknown.map((one) => one.account)]).toEqual([[{ account: "205.01", opening: "500.00", debit: "1000.00", credit: "600.00", closing: "900.00" }], ["531.01.1", "531.01.2"]])
    good(await act(entity, { action: "account", theirs: "531.01.1", ours: "531.01" }))
    good(await act(entity, { action: "account", theirs: "531.01.2", ours: "531.01" }))
    const mapped = good<{ figures: { account: string }[]; unknown: object[] }>(await load(entity, sheet))
    expect([mapped.figures[1], mapped.unknown]).toEqual([{ account: "531.01", opening: "-590.00", debit: "0.00", credit: "1380.00", closing: "-1970.00" }, []])
    good(await say(entity, "221.01", { closing: "7.00" }))
    // The sheet takes the place of everything said before it.
    good(await put(entity, mapped.figures.map((one) => ({ line: "said", ...one })), { whole: true }))
    const now = await compare(entity)
    expect([rowOf(now, "531.01").said.closing, rowOf(now, "221.01").said.closing, now.accounts]).toEqual(["-1970.00", null, [{ theirs: "531.01.1", ours: "531.01" }, { theirs: "531.01.2", ours: "531.01" }]])
    good(await act(entity, { action: "account", theirs: "531.01.2", ours: null }))
    expect([(await compare(entity)).accounts.length, (await act(entity, { action: "account", theirs: "533.01", ours: "533.01" })).status]).toEqual([1, 400])
  })

  it("u4-D-4.3#048: what was written by hand stands on its own line, and is no difference of the comparison", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    const written = await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: at("2026-01-25"), content: "LD", lines: [{ debit: "221.01", credit: "611.10", amount: "40" }] })))
    expect(written.status).toBe(201)
    good(await say(entity, "221.01", { closing: "0.00" }))
    expect(rowOf(await compare(entity), "221.01")).toMatchObject({ here: { closing: "40.00" }, manual: { debit: "40.00", closing: "40.00" }, difference: { closing: "40.00" }, state: "manual" })
    good(await say(entity, "221.01", { closing: "10.00" }))
    expect(rowOf(await compare(entity), "221.01").state).toBe("differs")
    good(await say(entity, "221.01", { closing: "40.00" }))
    expect([rowOf(await compare(entity), "221.01").state, rowOf(await compare(entity), "205.01").manual]).toEqual(["agreed", null])
  })
})

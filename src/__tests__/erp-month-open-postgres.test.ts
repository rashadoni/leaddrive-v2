/**
 * A closed month opened again, on a real Postgres (ERP card 047; rules D-5.9, D-5.9a, D-6.8–D-6.12, E-07): «Отменить закрытие месяца» at once, with its operations left
 * unposted under their numbers; the month opened with a reason, its document changed and the later months waiting; the number of an e-qaimə written into a closed month.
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
import { bannedUntil, type Ban } from "@/lib/erp/change-ban"
import type { BanMove, BanRow } from "@/lib/erp/change-ban-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { MonthOpening } from "@/lib/erp/month-open"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_reopen_${process.pid}_${Date.now()}`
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
const ORG = "erp-reopen-tenant"
const OTHER = "erp-reopen-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_vat_filings",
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close", "20270412090000_erp_month_balances", "20270413090000_erp_change_ban", "20270414090000_erp_vat_filings",
]

describe.skipIf(!databaseUrl)("a closed month opened again, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let banRoute!: typeof import("@/app/api/v1/accounting/ban/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let openingRoute!: typeof import("@/app/api/v1/accounting/month/opening/route")
  let numbers!: typeof import("@/app/api/v1/warehouse/eqaime/numbers/[id]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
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
  const states = (close: MonthClose) => close.operations.map((one) => [one.operation, one.state])
  const code = ({ status, body }: { status: number; body: { code?: string } }) => [status, body?.code]
  const read = async (entity: string) => good<{ bans: BanRow[]; moves: BanMove[]; people: { id: string }[]; pinnedUntil: string | null; mayWrite: boolean }>(await call(banRoute.GET(req(`${ACCOUNTING}/ban?organization=${entity}`))))
  const ban = (entity: string, until: string | null, more: object = {}) => call(banRoute.PUT(req(`${ACCOUNTING}/ban`, "PUT", { legalEntityId: entity, section: "", scope: "all", until, ...more })))
  const send = (kind: string, entity: string, day: string, quantity: string, more: object = {}, line: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), post: true, lines: [{ itemId: "goods", quantity, ...line }], ...more }), ctx({ kind })))
  const open = async (kind: string, id: string) => good<{ document: Card }>(await call(one.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))).document
  const byHand = (entity: string, day: string) => call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: at(day), content: "LD", lines: [{ debit: "731.09", credit: "611.10", amount: "5" }] })))
  const about = (id: string) => call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))
  const whole = async (kind: string, id: string) => good<{ document: Card; closed: { until: string; mayOpen: boolean } | null }>(await call(one.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id }))))
  const opening = async (entity: string, of: string) => good<{ mayOpen: boolean; opening: MonthOpening }>(await call(openingRoute.GET(req(`${ACCOUNTING}/month/opening?organization=${entity}&month=${of}`))))
  const reopen = (entity: string, of: string, reason = "Qaimə gec gəldi") => ask({ action: "open", legalEntityId: entity, month: of, reason })
  const rewrite = (kind: string, of: Card, quantity: string, price: string, more: object = {}) => call(one.PATCH(req(`${WAREHOUSE}/documents/${kind}/${of.id}`, "PATCH", {
    comment: "", legalEntityId: of.legalEntityId, warehouseId: "main", date: of.date, updatedAt: of.updatedAt, lines: [{ itemId: "goods", quantity, price }], ...more }), ctx({ kind, id: of.id })))
  const CLOSED = (until: string, section: string, day: string) => ({ status: 409, body: { code: "PERIOD_CLOSED", until, section, day } })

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
    one = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    openingRoute = await import("@/app/api/v1/accounting/month/opening/route")
    numbers = await import("@/app/api/v1/warehouse/eqaime/numbers/[id]/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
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

  it("u4-D-5.9, u4-D-5.9a: «Отменить закрытие месяца» goes at once: what was carried out is taken back, its document stays unposted under its number, the documents of the month do not change", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    const gone = await take(entity, "2026-01-20", "2")
    await close(entity, "2026-01")
    const before = await month(entity, "2026-01"), operation = before.operations.find((one) => one.operation === "cost_adjustment")!.document!, card = await open("writeoff", gone.id)
    expect(states(before)).toEqual([["repost", "done"], ["cost_adjustment", "done"]])
    expect(good(await ask({ action: "cancel_month", legalEntityId: entity, month: "2026-01" }))).toEqual({ closed: [] })
    const now = await month(entity, "2026-01")
    expect([states(now), now.state, now.toClose]).toEqual([[["repost", "done"], ["cost_adjustment", "none"]], "none", ["2026-01"]])
    expect(await rows(`SELECT number, state, to_char(date, 'YYYY-MM-DD') AS day FROM erp_documents WHERE "legalEntityId" = $1 AND kind = 'month_operation'`, entity)).toEqual([{ number: operation.number, state: "draft", day: "2026-01-31" }])
    // «ДтКт» of it answers that it is not carried out.
    expect([code(await about(operation.id)), await open("writeoff", gone.id)]).toEqual([[409, "MONTH_OPERATION_NOT_DONE"], card])
    // Closed again, it is the same document.
    await close(entity, "2026-01")
    expect((await month(entity, "2026-01")).operations[1]).toMatchObject({ state: "done", document: operation })
    as("accountant")
    expect((await ask({ action: "cancel_month", legalEntityId: entity, month: "2026-01" })).status).toBe(403)
  })

  it("u4-D-6.8: the ban is moved back with a reason, the closing is cancelled, the same document is changed under its number and its day, and this month and the later ones are closed anew", async () => {
    as("chief")
    const entity = await firm()
    const came = await bring(entity, "2026-01-05", "10", "100")
    const sold = await take(entity, "2026-02-10", "3")
    await close(entity, "2026-02")
    good(await ban(entity, "2026-02-28"))
    // The closing is not cancelled while the date of the books holds the month: the date goes first.
    expect(await ask({ action: "cancel_month", legalEntityId: entity, month: "2026-01" })).toMatchObject({ status: 409, body: { code: "PERIOD_CLOSED", until: "2026-02-28", section: "accounting" } })
    expect(await rewrite("surplus", await open("surplus", came.id), "10", "120")).toMatchObject(CLOSED("2026-02-28", "operations", "2026-01-05"))
    expect((await opening(entity, "2026-01")).opening).toMatchObject({ until: "2026-02-28", choice: "nobody", again: ["2026-01", "2026-02"], filing: null, opened: [] })
    good(await reopen(entity, "2026-01"))
    const [january, february] = [await month(entity, "2026-01"), await month(entity, "2026-02")]
    expect([january.state, january.ban, february.state, (await read(entity)).bans.map((row) => row.until)]).toEqual(["none", null, "done", ["2025-12-31"]])
    good(await rewrite("surplus", await open("surplus", came.id), "10", "120"))
    const changed = await open("surplus", came.id)
    expect([changed.number, changed.date.slice(0, 10), changed.state, changed.totals.total]).toEqual([came.number, "2026-01-05", "posted", "1200.00"])
    expect((await month(entity, "2026-02")).state).toBe("repeat")
    expect((await close(entity, "2026-02")).closed).toEqual(["2026-01", "2026-02"])
    expect([(await open("writeoff", sold.id)).cost?.total, (await ban(entity, "2026-02-28")).status]).toEqual(["360.00", 200])
  })

  it("u4-D-6.9: a document that was missed is entered on its own day once the month is open; no other day is asked of it", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    expect(await send("surplus", entity, "2026-01-14", "5", {}, { price: "80" })).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-14"))
    good(await reopen(entity, "2026-01"))
    const missed = await bring(entity, "2026-01-14", "5", "80")
    expect([missed.date.slice(0, 10), Object.keys(missed).filter((field) => /fact|actual|relates/i.test(field))]).toEqual(["2026-01-14", []])
    expect(await rows(`SELECT to_char(date, 'YYYY-MM-DD') AS day, quantity::text AS quantity FROM wh_stock_moves WHERE "documentId" = $1`, missed.id)).toEqual([{ day: "2026-01-14", quantity: "5.000" }])
  })

  it("u4-D-6.10: opening is written down with who, when, from which day to which and why; without a reason nothing is opened", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    good(await ban(entity, "2026-01-31", { section: "operations" }))
    good(await ban(entity, "2026-01-31", { scope: "others" }))
    for (const reason of ["", "   "]) expect((await reopen(entity, "2026-01", reason)).status).toBe(400)
    expect((await month(entity, "2026-01")).ban?.choice).toBe("nobody")
    good(await reopen(entity, "2026-01", "Yanvarın qaiməsi gec gəldi"))
    const { bans, moves } = await read(entity)
    // The dates that hold everyone move; «everyone but the chief» goes on holding the others.
    expect(bans.map((row) => [row.section, row.scope, row.until])).toEqual([["", "all", "2025-12-31"], ["", "others", "2026-01-31"], ["operations", "all", "2025-12-31"]])
    expect(moves.slice(0, 2).map((move) => [move.section, move.before, move.after, move.reason, move.authorName]).sort()).toEqual([["", "2026-01-31", "2025-12-31", "Yanvarın qaiməsi gec gəldi", "chief"], ["operations", "2026-01-31", "2025-12-31", "Yanvarın qaiməsi gec gəldi", "chief"]])
    expect((await opening(entity, "2026-01")).opening.opened.length).toBe(2)
    as("accountant")
    expect([(await reopen(entity, "2026-01")).status, (await opening(entity, "2026-01")).mayOpen]).toEqual([403, false])
    as("admin", OTHER)
    expect(code(await call(openingRoute.GET(req(`${ACCOUNTING}/month/opening?organization=${entity}&month=2026-01`))))).toEqual([404, "LEGAL_ENTITY_NOT_FOUND"])
    expect(code(await reopen(entity, "2026-01"))).toEqual([404, "LEGAL_ENTITY_NOT_FOUND"])
  })

  it("u4-D-6.11: with the month closed, what is wrong in it is put right by a document of the open one: the whole of it by «Сторно документа», goods by a return, what is owed by an adjustment", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    const wrong = await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    const january = () => rows(`SELECT debit, credit, SUM(amount)::text AS sum FROM acc_ledger($1, '2026-01-01', '2026-01-31') WHERE "legalEntityId" = $2 GROUP BY 1, 2 ORDER BY 1, 2`, ORG, entity)
    const before = await january()
    const back = (day: string) => call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: at(day), content: "Səhv qəbul", reversedId: wrong.id })))
    expect((await back("2026-01-30")).body?.code).toBe("PERIOD_CLOSED")
    expect((await back("2026-02-03")).status).toBe(201)
    expect([await january(), (await month(entity, "2026-01")).state]).toEqual([before, "done"])
    // Of the closed month itself no such document is made.
    expect((await byHand(entity, "2026-01-25")).body?.code).toBe("PERIOD_CLOSED")
    expect((await byHand(entity, "2026-02-04")).status).toBe(201)
  })

  it("u4-D-6.12: a return marked as sent is named with its sum before the month is opened, and nothing is held by it", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    await rls.runWithTenant(ORG, () => prisma.erpVatFiling.create({ data: { organizationId: ORG, legalEntityId: entity, month: new Date("2026-01-01T00:00:00Z"), filedOn: new Date("2026-02-18T00:00:00Z"), amount: "540.10", authorId: `chief-${ORG}`, authorName: "chief" } }))
    expect((await opening(entity, "2026-01")).opening.filing).toEqual({ filedOn: "2026-02-18", amount: "540.10" })
    expect((await opening(entity, "2026-02")).opening.filing).toBeNull()
    good(await reopen(entity, "2026-01"))
    expect((await opening(entity, "2026-01")).opening).toMatchObject({ until: null, filing: { amount: "540.10" } })
  })

  it("u3-E-07: the number of an e-qaimə is written into a document of a closed month without opening it; who wrote it and when is kept, and the month stays closed", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bring(entity, "2026-01-05", "10", "100")
    const sold = await invoice("sale", entity, buyer, "2026-01-20", "2", "200")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31", { section: "operations" }))
    const shown = await whole("sale", sold.id)
    expect([shown.closed, shown.document.commands]).toEqual([{ until: "2026-01-31", mayOpen: true }, []])
    good(await ban(entity, "2026-01-31"))
    as("accountant")
    expect((await whole("sale", sold.id)).closed).toEqual({ until: "2026-01-31", mayOpen: false })
    const number = (id: string, body: object) => call(numbers.PATCH(req(`${WAREHOUSE}/eqaime/numbers/${id}`, "PATCH", body), ctx({ id })))
    good(await number(sold.id, { incomingNumber: "MT260120000001", incomingDate: "2026-01-22" }))
    const written = (await whole("sale", sold.id)).document
    expect([written.incomingNumber, written.incomingDate, written.state, written.totals.total, written.eqaimeEntry]).toEqual(["MT260120000001", "2026-01-22", "posted", sold.totals.total, expect.objectContaining({ authorName: "accountant" })])
    as("chief")
    const now = await month(entity, "2026-01")
    expect([now.state, now.ban?.until, await rows(`SELECT COUNT(*)::int AS n FROM erp_postings WHERE "documentId" = $1`, sold.id)]).toEqual(["done", "2026-01-31", [{ n: 1 }]])
    expect((await number(sold.id, { incomingNumber: "MT1" })).status).toBe(400)
    // Of an open month the document is changed whole, as before.
    expect((await whole("surplus", (await bring(entity, "2026-02-03", "1", "100")).id)).closed).toBeNull()
  })

  it("the closing cancelled while the general date is being set: one of the two goes first, and the other is refused or finds the month open", async () => {
    as("chief")
    for (let turn = 0; turn < 4; turn += 1) {
      const entity = await firm()
      await bring(entity, "2026-01-05", "10", "100")
      await close(entity, "2026-01")
      const [set, cancelled] = await Promise.all([ban(entity, "2026-01-31"), ask({ action: "cancel_month", legalEntityId: entity, month: "2026-01" })])
      expect([[200, 409], [409, 200]]).toContainEqual([set.status, cancelled.status])
      const now = await month(entity, "2026-01")
      expect([now.state, now.ban?.choice ?? null]).toEqual(set.status === 200 ? ["done", "nobody"] : ["none", null])
    }
  })

  it("the last closed day is one with the database's, for every section, scope and person", async () => {
    as("chief")
    const entity = await firm(), who = ["chief", "admin", "accountant", "storekeeper"]
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    const sets: [string, object][] = [["2026-02-10", { section: "operations" }], ["2026-01-31", { section: "accounting" }], ["2026-03-31", { scope: "others" }], ["2026-04-10", { scope: "user", userId: `storekeeper-${ORG}` }], ["2026-05-10", { scope: "user", userId: `chief-${ORG}` }], ["2026-01-31", {}]]
    for (const [until, more] of sets) {
      good(await ban(entity, until, more))
      const { bans } = await read(entity)
      for (const kind of ["receipt", "operation", "bank_in", "vat_offset"]) for (const person of who) {
        const [row] = await rows<{ until: string | null }>(`SELECT to_char(erp_banned_until($1, $2, erp_ban_section($3), $4), 'YYYY-MM-DD') AS until`, ORG, entity, kind, `${person}-${ORG}`)
        expect([kind, person, bannedUntil(bans as (Ban & { setById: string })[], kind, { userId: `${person}-${ORG}`, closes: person === "chief" || person === "admin" })]).toEqual([kind, person, row.until])
      }
    }
  })
})

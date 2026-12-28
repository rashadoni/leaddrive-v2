/**
 * «Даты запрета изменения» on a real Postgres (ERP card 046; rules D-1.6, D-3.5, D-6.1–D-6.6, D-7.10): a document of a closed day is not written by any path, the number
 * of its e-qaimə is; while only the documents are closed the closing goes on; the general date is taken for a closed month alone and pins its entries. Written and read
 * by the real routes; the application connects as a role without SUPERUSER and BYPASSRLS.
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
import { ACCOUNTING_SECTION_KINDS, choiceOf, pinnedUntil, readBanError } from "@/lib/erp/change-ban"
import type { BanMove, BanRow } from "@/lib/erp/change-ban-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { Movements } from "@/lib/erp/movements-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_ban_${process.pid}_${Date.now()}`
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
const ORG = "erp-ban-tenant"
const OTHER = "erp-ban-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close", "20270412090000_erp_month_balances", "20270413090000_erp_change_ban",
]

describe.skipIf(!databaseUrl)("the dates of the ban, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let banRoute!: typeof import("@/app/api/v1/accounting/ban/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let mark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let offsets!: typeof import("@/app/api/v1/accounting/vat/route")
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
  const bank = (entity: string, id = `kb-${entity}`) => rls.runWithRlsBypass(() => prisma.bankAccount.create({ data: { organizationId: ORG, id, legalEntityId: entity, accountKind: "settlement", accountName: "kb", bankName: "Kapital Bank", accountNumber: `AZ00${id}`, currency: "AZN" } }))
  const pay = async (kind: "bank_in" | "bank_out" | "cash_in", entity: string, with_: Party, day: string, amount: string, more: object = {}) => good<{ payment: PaymentCard }>(await call(payments.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
    legalEntityId: entity, ...(kind === "cash_in" ? {} : { bankAccountId: `kb-${entity}` }), operation: kind === "bank_out" ? "supplier_payment" : "customer_payment", date: `${day}T12:00:00`, counterpartyId: with_.id, post: true,
    lines: [{ amount, contractId: with_.contract, vatRate: "18", vatKind: "vat18", repay: "auto" }], ...more,
  }), ctx({ kind })))).payment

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
  /** A document sent and not looked at: what matters is whether the base took it. */
  const send = (kind: string, entity: string, day: string, quantity: string, more: object = {}, line: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), post: true, lines: [{ itemId: "goods", quantity, ...line }], ...more }), ctx({ kind })))
  const press = (route: typeof unpost | typeof mark | typeof post, kind: string, id: string) => call(route.POST(req(`${WAREHOUSE}/documents/${kind}/${id}`, "POST", {}), ctx({ kind, id })))
  const open = async (kind: string, id: string) => good<{ document: Card }>(await call(one.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))).document
  const byHand = (entity: string, day: string) => call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: at(day), content: "LD", lines: [{ debit: "731.09", credit: "611.10", amount: "5" }] })))
  const rule = (accountCode: string, validFrom: string, entity: string) => call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { legalEntityId: entity, groupKey: "goods", role: "stock", accountCode, validFrom })))
  const debits = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements.entries.map((line) => line.debit.code)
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
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    mark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    offsets = await import("@/app/api/v1/accounting/vat/route")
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

  it("u4-D-6.1, u4-D-6.2: the date is a setting of its own, set by whoever closes the months: for everyone, for a section, for a person; closing a month sets none", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    expect(await read(entity)).toMatchObject({ bans: [], moves: [], pinnedUntil: null, mayWrite: true })
    good(await ban(entity, "2026-01-20", { section: "operations" }))
    good(await ban(entity, "2026-01-31", { scope: "user", userId: `accountant-${ORG}` }))
    good(await ban(entity, "2026-01-31"))
    const { bans, moves, pinnedUntil: pinned } = await read(entity)
    expect(bans.map((row) => [row.section, row.scope, row.userName, row.until, row.setByName])).toEqual([["", "all", "", "2026-01-31", "chief"], ["", "user", "accountant", "2026-01-31", "chief"], ["operations", "all", "", "2026-01-20", "chief"]])
    expect([pinned, moves.map((move) => [move.before, move.after, move.authorName])]).toEqual(["2026-01-31", [[null, "2026-01-31", "chief"], [null, "2026-01-31", "chief"], [null, "2026-01-20", "chief"]]])
    expect((await month(entity, "2026-01")).ban).toMatchObject({ choice: "nobody", until: "2026-01-31", setByName: "chief" })
    // A person is named, and only a person; «everyone but the chief» has no section.
    for (const wrong of [{ scope: "user" }, { scope: "all", userId: "x" }, { scope: "others", section: "operations" }, { section: "stock" }]) expect(code(await ban(entity, "2026-01-31", wrong))).toEqual([400, "INVALID"])
    expect(code(await ban(entity, "2026-01-31", { scope: "user", userId: "nobody" }))).toEqual([404, "USER_NOT_FOUND"])
    as("accountant")
    expect([(await ban(entity, "2026-02-28", { section: "operations" })).status, (await read(entity)).mayWrite, (await read(entity)).moves]).toEqual([403, false, []])
    as("admin", OTHER)
    expect(code(await ban(entity, "2026-01-31"))).toEqual([404, "LEGAL_ENTITY_NOT_FOUND"])
  })

  it("u4-D-1.6: a document of a closed day is not posted, taken back, marked, changed or made anew, and none is moved there; the number of its e-qaimə is written", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bank(entity)
    await bring(entity, "2026-01-05", "10", "100")
    const sold = await invoice("sale", entity, buyer, "2026-01-20", "2", "200")
    const draft = await document("surplus", entity, "2026-01-21", "1", { post: false }, { price: "10" })
    const later = await bring(entity, "2026-02-03", "1", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    const refused = CLOSED("2026-01-31", "operations", "2026-01-20")
    expect(await press(unpost, "sale", sold.id)).toMatchObject(refused)
    expect(await press(mark, "sale", sold.id)).toMatchObject(refused)
    expect(await press(post, "surplus", draft.id)).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-21"))
    expect(await press(mark, "surplus", draft.id)).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-21"))
    const card = await open("sale", sold.id)
    const rewrite = (kind: string, of: Card, day: string, price: string, number: object = {}) => call(one.PATCH(req(`${WAREHOUSE}/documents/${kind}/${of.id}`, "PATCH", {
      comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), updatedAt: of.updatedAt, ...(kind === "sale" ? { priceMode: "on_top", counterpartyId: buyer.id, contractId: buyer.contract } : {}), ...number,
      lines: [{ itemId: "goods", quantity: kind === "sale" ? "2" : "1", price, ...(kind === "sale" ? { vatRate: "18" } : {}) }] }), ctx({ kind, id: of.id })))
    expect(await rewrite("sale", card, "2026-01-20", "250")).toMatchObject(refused)
    // Taken out of the closed month, or brought into it: both days are asked.
    expect(await rewrite("sale", card, "2026-02-10", "200")).toMatchObject(refused)
    expect(await rewrite("surplus", await open("surplus", later.id), "2026-01-25", "100")).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-25"))
    expect(await send("surplus", entity, "2026-01-31T23:59:59", "1", {}, { price: "1" })).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-31"))
    expect(await send("surplus", entity, "2026-01-10", "1", { post: false }, { price: "1" })).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-10"))
    expect(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_in`, "POST", { legalEntityId: entity, bankAccountId: `kb-${entity}`, operation: "customer_payment", date: "2026-01-25T12:00:00", counterpartyId: buyer.id, post: true, lines: [{ amount: "10", contractId: buyer.contract, vatRate: "18", vatKind: "vat18", repay: "auto" }] }), ctx({ kind: "bank_in" })))).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-25"))
    good(await rewrite("sale", card, "2026-01-20", "200", { incomingNumber: "MT260120000001", incomingDate: "2026-01-20" }))
    const numbered = await open("sale", sold.id)
    expect([numbered.incomingNumber, numbered.state, numbered.totals.total]).toEqual(["MT260120000001", "posted", card.totals.total])
    // The month after goes on as it did.
    expect((await send("surplus", entity, "2026-02-01T00:00:00", "1", {}, { price: "1" })).status).toBe(201)
    // Whatever writes past the application meets the same date.
    await expect(rows(`UPDATE erp_documents SET comment = 'x' WHERE id = $1`, sold.id)).rejects.toThrow(/ERP_PERIOD_CLOSED/)
    await expect(rows(`INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ($1, 'stray', $2, 9, 'regular', true, '2026-01-20 12:00')`, ORG, sold.id)).rejects.toThrow(/ERP_PERIOD_CLOSED/)
  })

  it("u4-D-6.4, u4-D-6.6: while only the documents are closed, the entry by hand, the VAT of the month and the closing with its late documents go on", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    await bank(entity)
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await pay("bank_out", entity, supplier, "2026-01-16", "1180")
    await take(entity, "2026-01-20", "2")
    await bring(entity, "2026-01-02", "5", "20")
    good(await ban(entity, "2026-01-31", { section: "operations" }))
    expect(await send("surplus", entity, "2026-01-10", "1", {}, { price: "1" })).toMatchObject(CLOSED("2026-01-31", "operations", "2026-01-10"))
    expect((await byHand(entity, "2026-01-25")).status).toBe(201)
    const { rows: lines } = good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=2026-01-31`))))
    good(await call(offsets.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: entity, month: "2026-01", balancesOn: "2026-01-31", comment: "", post: true, lines: lines.map(({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })) }))))
    // The goods entered late are counted into the write-off after them, though its own section is closed.
    expect((await close(entity, "2026-01")).closed).toEqual(["2026-01"])
    const closed = await month(entity, "2026-01")
    expect([closed.state, closed.ban?.choice]).toEqual(["done", "books"])
    // The general date closes those too.
    good(await ban(entity, "2026-01-31"))
    expect(await byHand(entity, "2026-01-25")).toMatchObject(CLOSED("2026-01-31", "accounting", "2026-01-25"))
    expect(code(await ask({ action: "cancel", legalEntityId: entity, month: "2026-01", operation: "cost_adjustment" }))).toEqual([409, "PERIOD_CLOSED"])
  })

  it("u4-D-6.5a: the general date waits for its month and every one before it: the month and the reason are named; the other dates wait for nothing", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await take(entity, "2026-02-05", "1")
    const why = async (until: string, more: object = {}) => { const { status, body } = await ban(entity, until, more); return [status, body.code, body.month, body.why] }
    expect(await why("2026-02-28")).toEqual([409, "MONTH_NOT_DONE", "2026-01", "open"])
    await close(entity, "2026-01")
    expect(await why("2026-02-28", { section: "accounting" })).toEqual([409, "MONTH_NOT_DONE", "2026-02", "open"])
    await close(entity, "2026-02")
    await take(entity, "2026-01-20", "1")
    expect(await why("2026-02-28")).toEqual([409, "MONTH_NOT_DONE", "2026-01", "repeat"])
    await close(entity, "2026-02")
    const odd = `odd-${++nth}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id: odd, name: "LD Fincan", unit: "ədəd", erpKind: "goods", price: 10 } }))
    await invoice("receipt", entity, supplier, "2026-02-12", "5", "100", odd)
    await close(entity, "2026-02")
    await rls.runWithRlsBypass(() => prisma.product.update({ where: { id: odd }, data: { erpKind: "services" } }))
    expect(await why("2026-02-28")).toEqual([409, "MONTH_NOT_DONE", "2026-02", "accounts"])
    // January has nothing against it; a month is pinned whole.
    expect([(await ban(entity, "2026-01-31")).status, code(await ban(entity, "2026-02-15"))]).toEqual([200, [400, "BAN_LAST_DAY"]])
    expect([(await ban(entity, "2026-02-15", { section: "operations" })).status, (await ban(entity, "2026-12-31", { scope: "user", userId: `accountant-${ORG}` })).status, (await ban(entity, "2026-02-28", { scope: "others" })).status]).toEqual([200, 200, 200])
    expect((await read(entity)).pinnedUntil).toBe("2026-01-31")
  })

  it("u4-D-3.5, u4-D-6.5, u4-D-7.10: the entries of a pinned month stay as they were whatever is set afterwards; those of the month after follow; moved back with a reason, the month is read anew", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC")
    const january = await invoice("receipt", entity, supplier, "2026-01-05", "10", "100"), february = await invoice("receipt", entity, supplier, "2026-02-05", "10", "100")
    await close(entity, "2026-01")
    good(await ban(entity, "2026-01-31"))
    const sums = () => rows(`SELECT debit, credit, SUM(amount)::text AS sum FROM acc_ledger($1, '2026-01-01', '2026-01-31') WHERE "legalEntityId" = $2 GROUP BY 1, 2 ORDER BY 1, 2`, ORG, entity)
    const before = await sums()
    expect([await debits(january.id), await debits(february.id)]).toEqual([["205.01", "241.03"], ["205.01", "241.03"]])
    expect((await rule("201.01", "2025-01-01", entity)).status).toBe(201)
    expect([await debits(january.id), await debits(february.id), await sums()]).toEqual([["205.01", "241.03"], ["201.01", "241.03"], before])
    // The books and the entries are read as one: nothing differs because January was pinned.
    expect((await month(entity, "2026-01")).state).toBe("done")
    expect(code(await ban(entity, null))).toEqual([400, "REASON_REQUIRED"])
    good(await ban(entity, "2025-12-31", { reason: "Yanvarın qaiməsi gec gəldi" }))
    expect([await debits(january.id), (await read(entity)).moves[0]]).toEqual([["201.01", "241.03"], expect.objectContaining({ before: "2026-01-31", after: "2025-12-31", reason: "Yanvarın qaiməsi gec gəldi", authorName: "chief" })])
    await expect(rows(`UPDATE erp_change_ban_log SET reason = 'x' WHERE "legalEntityId" = $1`, entity)).rejects.toThrow(/append-only|permission denied/)
  })

  it("u4-D-6.2: closed to everyone but the chief, the chief alone goes on; a person's own date stops that person", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    good(await ban(entity, "2026-01-31", { scope: "others" }))
    good(await ban(entity, "2026-02-10", { scope: "user", userId: `storekeeper-${ORG}` }))
    const tries = async (who: string, day: string) => { as(who); return (await send("surplus", entity, day, "1", {}, who === "storekeeper" ? {} : { price: "100" })).status }
    expect([await tries("chief", "2026-01-20"), await tries("admin", "2026-01-20"), await tries("accountant", "2026-01-20"), await tries("accountant", "2026-02-05")]).toEqual([201, 201, 409, 201])
    as("storekeeper")
    expect([(await call(documents.POST(req(`${WAREHOUSE}/documents/stocktaking`, "POST", { comment: "", legalEntityId: entity, warehouseId: "main", date: "2026-02-05T12:00:00", lines: [{ itemId: "goods", quantity: "1" }] }), ctx({ kind: "stocktaking" })))).body?.until]).toEqual(["2026-02-10"])
    // The entries are not pinned by a person's date, nor by that of the others.
    as("chief")
    expect([(await read(entity)).pinnedUntil, (await month(entity, "2026-01")).ban?.choice]).toEqual([null, "chief"])
  })

  it("a document posted while the date is being set is either in before it, and the month has to be closed again, or meets it", async () => {
    as("chief")
    const outcomes = new Set<string>()
    for (let turn = 0; turn < 4; turn += 1) {
      const entity = await firm()
      await bring(entity, "2026-01-05", "10", "100")
      await close(entity, "2026-01")
      const [set, came] = await Promise.all([ban(entity, "2026-01-31"), send("surplus", entity, "2026-01-20", "1", {}, { price: "50" })])
      expect([[200, 409], [409, 201]]).toContainEqual([set.status, came.status])
      if (came.status === 201) expect([set.body.code, set.body.why]).toEqual(["MONTH_NOT_DONE", "repeat"])
      outcomes.add(String(set.status))
      const [{ n }] = await rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM acc_pinned_entries WHERE "legalEntityId" = $1`, entity)
      expect(n).toBe(set.status === 200 ? 1 : 0)
    }
    expect(outcomes.size > 0).toBe(true)
  })

  it("the list of sections is one with the database's, and the words of the refusal are read", async () => {
    const kinds = ["receipt", "sale", "bank_in", "cash_out", "debt_adjustment", "opening_balance", "vat_writeoff", "vat_offset", "operation", "month_operation"]
    const said = await rows<{ kind: string; section: string }>(`SELECT k AS kind, erp_ban_section(k) AS section FROM unnest($1::text[]) k`, kinds)
    expect(said.filter((row) => row.section === "accounting").map((row) => row.kind).sort()).toEqual([...ACCOUNTING_SECTION_KINDS].sort())
    expect(readBanError("ERROR: ERP_PERIOD_CLOSED until=2026-01-31 section=operations day=2026-01-20")).toEqual({ until: "2026-01-31", section: "operations", day: "2026-01-20" })
    const row = (section: "" | "operations" | "accounting", scope: "all" | "others", until: string) => ({ section, scope, userId: "", until })
    expect([choiceOf([row("operations", "all", "2026-01-31")], "2026-01"), choiceOf([row("", "others", "2026-01-31"), row("operations", "all", "2026-01-31")], "2026-01"), choiceOf([row("", "all", "2026-01-31")], "2026-02")]).toEqual(["books", "chief", null])
    expect(pinnedUntil([row("operations", "all", "2026-05-31"), row("", "all", "2026-01-31"), row("accounting", "all", "2026-02-28")])).toBe("2026-02-28")
  })
})

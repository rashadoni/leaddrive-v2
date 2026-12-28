/**
 * «Ввод остатков» on a real Postgres (ERP card 042; rules A-77–A-81, A-83–A-86, CH-08): the balances of the program's own trial — goods 1 000,00, a supplier's
 * debt 5 900,00, a buyer's 11 800,00, the VAT 900,00 against the account 000 — and what the work of the next months does with them. Written and read
 * by the real routes; every case has an organization of its own. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { OpeningLine, OpeningSection } from "@/lib/erp/opening-balances"
import type { OpeningCard, OpeningHome, ShownLine, WaitingPayment } from "@/lib/erp/opening-balances-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_opn_${process.pid}_${Date.now()}`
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
const ORG = "erp-opn-tenant"
const OTHER = "erp-opn-other"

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
  "20270326090000_erp_document_entries", "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]

describe.skipIf(!databaseUrl)("the opening balances, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let homeRoute!: typeof import("@/app/api/v1/accounting/opening/route")
  let sectionRoute!: typeof import("@/app/api/v1/accounting/opening/[section]/route")
  let placeRoute!: typeof import("@/app/api/v1/accounting/opening/place/route")
  let waitingRoute!: typeof import("@/app/api/v1/accounting/opening/payments/route")
  let fileRoute!: typeof import("@/app/api/v1/accounting/opening/file/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let journal!: typeof import("@/app/api/v1/accounting/money/[journal]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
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
  const DAY = "2025-12-31"
  const bare = async () => {
    const id = `firm-${++nth}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${nth} MMC`, prefix: "L2", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date("2025-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.bankAccount.create({ data: { organizationId: ORG, id: `kb-${id}`, legalEntityId: id, accountKind: "settlement", accountName: "kb", bankName: "Bank", accountNumber: `AZ00${id}`, currency: "AZN" } })
    })
    return id
  }
  const setDay = (entity: string, openingOn: string) => call(homeRoute.PUT(req(`${ACCOUNTING}/opening`, "PUT", { legalEntityId: entity, openingOn })))
  /** An organization whose books begin on 1 January 2026. */
  const firm = async () => { const id = await bare(); good(await setDay(id, DAY)); return id }
  const party = async (name = "LD Təchizatçı MMC") => { const id = `party-${++nth}`; await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } })); return id }
  const home = async (entity: string) => good<{ home: OpeningHome; mayWrite: boolean }>(await call(homeRoute.GET(req(`${ACCOUNTING}/opening?organization=${entity}`)))).home
  const read = async (entity: string, section: OpeningSection) => good<{ document: OpeningCard }>(await call(sectionRoute.GET(req(`${ACCOUNTING}/opening/${section}?organization=${entity}`), ctx({ section })))).document
  const send = async (entity: string, section: OpeningSection, lines: Partial<OpeningLine>[], more: object = {}) =>
    call(sectionRoute.PUT(req(`${ACCOUNTING}/opening/${section}`, "PUT", { legalEntityId: entity, post: true, lines, updatedAt: (await read(entity, section)).updatedAt, ...more }), ctx({ section })))
  const written = async (entity: string, section: OpeningSection, lines: Partial<OpeningLine>[], more: object = {}) => good<{ document: OpeningCard }>(await send(entity, section, lines, more)).document
  const press = (entity: string, section: OpeningSection, action: string) => call(sectionRoute.POST(req(`${ACCOUNTING}/opening/${section}`, "POST", { legalEntityId: entity, action }), ctx({ section })))
  /** The rows as the screen sends them back. */
  const same = (card: OpeningCard): Partial<OpeningLine>[] => card.lines.map(({ counterpartyName: _party, contractName: _contract, cardNumber: _card, used: _used, ...line }: ShownLine) => line)
  const debt = (counterpartyId: string, amount: string, more: Partial<OpeningLine> = {}): Partial<OpeningLine> => ({ debtKind: "debt", counterpartyId, vatKind: "vat18", includesVat: true, amount, ...more })
  const refusal = ({ status, body }: { status: number; body: { code: string; line?: number; field?: string; problem?: string } }) => [status, body.code, body.line, body.field, body.problem]
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string | null) => (await moves(id!)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  const register = async (id: string | null) => (await rows<{ on: string; event: string; amount: string; vat: string }>(`SELECT "settlementDocumentId" AS "on", event, amount::text, vat::text FROM erp_vat_events WHERE "documentId" = $1 ORDER BY event, "lineNo"`, id)).map((row) => [row.on, row.event, row.amount, row.vat])
  const invoice = async (kind: "receipt" | "sale", of: { entity: string; party: string; contract: string }, date: string, price: string, more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: of.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: of.party, contractId: of.contract, date: `${date}T10:00:00`, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more,
  }), ctx({ kind })))
  const stock = async (entity: string, cost: string) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/opening`, "POST", { comment: "", legalEntityId: entity, date: `${DAY}T23:59:59`, post: true, lines: [{ itemId: "goods", warehouseId: "main", quantity: "10", cost }] }), ctx({ kind: "opening" })))).document
  const pay = async (kind: MoneyKind, of: { entity: string; party: string; contract: string }, date: string, amount: string, more: object = {}) => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
    legalEntityId: of.entity, bankAccountId: `kb-${of.entity}`, operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date: `${date}T12:00:00`, counterpartyId: of.party, post: true,
    lines: [{ amount, contractId: of.contract, vatRate: "18", vatKind: "vat18", repay: "auto", ...more }],
  }), ctx({ kind })))).payment
  const fill = async (entity: string, on: string) => good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=${on}`)))).rows
  const balance = async (entity: string) => { const { totals } = await home(entity); return [totals.debit, totals.credit, totals.difference] }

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
    homeRoute = await import("@/app/api/v1/accounting/opening/route")
    sectionRoute = await import("@/app/api/v1/accounting/opening/[section]/route")
    placeRoute = await import("@/app/api/v1/accounting/opening/place/route")
    waitingRoute = await import("@/app/api/v1/accounting/opening/payments/route")
    fileRoute = await import("@/app/api/v1/accounting/opening/file/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    journal = await import("@/app/api/v1/accounting/money/[journal]/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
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

  it("u1-A-77: the assistant is of one organization and one day; until the day is said nothing is entered", async () => {
    as("accountant")
    const [one, two] = [await bare(), await bare()], supplier = await party()
    expect([(await home(one)).openingOn, (await home(two)).openingOn]).toEqual([null, null])
    // Without the day there is no document to write.
    const early = await call(sectionRoute.PUT(req(`${ACCOUNTING}/opening/suppliers`, "PUT", { legalEntityId: one, post: true, lines: [debt(supplier, "100")], updatedAt: "" }), ctx({ section: "suppliers" })))
    expect([early.status, early.body.code]).toEqual([409, "OPENING_DAY_REQUIRED"])
    good(await setDay(one, DAY))
    // The day of one organization says nothing of another.
    expect([(await home(one)).openingOn, (await home(two)).openingOn]).toEqual([DAY, null])
    const card = await written(one, "suppliers", [debt(supplier, "100")])
    expect([card.date, card.legalEntityId, card.openingOn]).toEqual([`${DAY}T23:59:59`, one, DAY])
  })

  it("u1-A-77a: only the last day of a month can be the day of the balances", async () => {
    as("accountant")
    const entity = await bare()
    for (const wrong of ["2025-12-30", "2026-01-01", "2026-02-30", "2025-12"]) expect((await setDay(entity, wrong)).status, wrong).toBe(400)
    expect((await home(entity)).openingOn).toBeNull()
    for (const right of ["2026-02-28", "2025-11-30", DAY]) expect(good<{ home: OpeningHome }>(await setDay(entity, right)).home.openingOn).toBe(right)
    // The database keeps the same, whoever writes to it.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_legal_entities SET "openingOn" = '2025-12-30' WHERE id = $1`, entity))).rejects.toThrow()
  })

  it("u1-A-78: what is entered stands on its account and on the groups above it; the two totals differ and nothing is stopped", async () => {
    as("accountant")
    const entity = await firm(), [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    await stock(entity, "1000")
    await written(entity, "suppliers", [debt(supplier, "5900", { vatWaits: true })])
    await written(entity, "customers", [debt(buyer, "11800", { includesVat: false })])
    const now = await home(entity)
    const at = (code: string) => { const row = now.table.find((one) => one.code === code)!; return [row.debit, row.credit, row.group] }
    // The program's own assistant after the same four balances: Dt 13 700,00, Kt 5 900,00.
    expect([now.totals.debit, now.totals.credit, now.totals.difference]).toEqual(["13700.00", "5900.00", "7800.00"])
    expect([at("205.01"), at("211.01"), at("241.03"), at("531.01")]).toEqual([["1000.00", "0.00", false], ["11800.00", "0.00", false], ["900.00", "0.00", false], ["0.00", "5900.00", false]])
    expect([at("211"), at("21"), at("2"), at("53"), at("5")].map((one) => one.slice(0, 2))).toEqual([["11800.00", "0.00"], ["11800.00", "0.00"], ["13700.00", "0.00"], ["0.00", "5900.00"], ["0.00", "5900.00"]])
    // «Ввести остатки по счёту»: the account says which document it is entered by; the helper account is not in the table.
    expect(["205.01", "531.01", "243.01", "211.01", "543.01", "241.03", "217.АВ", "223.01", "521.02", "111"].map((code) => now.table.find((one) => one.code === code)?.section ?? null)).toEqual(["goods", "suppliers", "suppliers", "customers", "customers", "vat", "advances_vat", "money", "budget", null])
    expect(now.table.some((one) => one.code === "000")).toBe(false)
  })

  it("u1-A-78: another day carries every document of the balances with it, the goods too", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    const goods = await stock(entity, "1000"), card = await written(entity, "suppliers", [debt(supplier, "5900", { vatWaits: true })])
    good(await setDay(entity, "2026-01-31"))
    const dates = (await rows<{ kind: string; at: string }>(`SELECT kind, to_char(date, 'YYYY-MM-DD"T"HH24:MI:SS') AS at FROM erp_documents WHERE "legalEntityId" = $1 AND kind IN ('opening', 'opening_balance') ORDER BY kind, number`, entity)).map((one) => [one.kind, one.at])
    expect(dates).toEqual([["opening", "2026-01-31T23:59:59"], ["opening_balance", "2026-01-31T23:59:59"], ["opening_balance", "2026-01-31T23:59:59"]])
    // The books moved with the documents: the entries, the stock, the totals.
    expect([(await moves(card.id!)).entries.map((one) => one.date.slice(0, 10)), (await moves(goods.id)).entries.map((one) => one.date.slice(0, 10)), await balance(entity)]).toEqual([["2026-01-31"], ["2026-01-31"], ["1900.00", "5900.00", "-4000.00"]])
    const [left] = await rows<{ day: string }>(`SELECT DISTINCT to_char(date, 'YYYY-MM-DD') AS day FROM erp_settlements WHERE "documentId" = $1 GROUP BY 1 HAVING SUM(amount) <> 0`, card.id)
    expect(left.day).toBe("2026-01-31")
  })

  it("u1-A-79: each unpaid invoice and each advance is a row of its own, and a payment closes the invoice it is of", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    const card = await written(entity, "suppliers", [
      debt(supplier, "11800", { paperNumber: "214", paperDate: "2025-11-12" }), debt(supplier, "5900", { paperNumber: "87", paperDate: "2025-12-03" }), { ...debt(supplier, "590", { paperDate: "2025-12-24" }), debtKind: "advance" },
    ])
    expect(card.lines.map((one) => [one.debtKind, one.contractName, one.paperNumber, one.paperDate, one.amount])).toEqual([
      ["debt", "Müqaviləsiz", "214", "2025-11-12", "11800.00"], ["debt", "Müqaviləsiz", "87", "2025-12-03", "5900.00"], ["advance", "Müqaviləsiz", "", "2025-12-24", "590.00"],
    ])
    expect(await entries(card.id)).toEqual([["000", "531.01", "11800.00"], ["000", "531.01", "5900.00"], ["243.01", "000", "590.00"]])
    // The oldest goes first, as with any invoice; the second keeps its debt.
    const of = { entity, party: supplier, contract: card.lines[0].contractId! }
    const payment = await pay("bank_out", of, "2026-01-15", "11800")
    expect(await entries(payment.id)).toEqual([["531.01", "223.01", "11800.00"]])
    const list = good<{ total: string; invoices: number }>(await call(debts.GET(req(`${ACCOUNTING}/contracts?side=supplier&organization=${entity}`))))
    expect([list.total, list.invoices]).toEqual(["5900.00", 1])
    // What is missing in a row is said by the row and the field; nothing is written.
    expect(refusal(await send(entity, "suppliers", [...same(await read(entity, "suppliers")), { debtKind: "debt", vatKind: "vat18", amount: "10" }]))).toEqual([400, "OPENING_ROW", 4, "counterpartyId", "required"])
    expect(refusal(await send(entity, "suppliers", [...same(await read(entity, "suppliers")), debt(supplier, "10", { paperDate: "2026-01-02" })]))).toEqual([400, "OPENING_ROW", 4, "paperDate", "later"])
  })

  it("u1-A-80: the program makes the document of settlement of each row; the row a payment stands on cannot be taken away", async () => {
    as("accountant")
    const entity = await firm(), [supplier, other] = [await party("LD Təchizatçı MMC"), await party("LD İkinci MMC")]
    const card = await written(entity, "suppliers", [debt(supplier, "5900", { paperNumber: "214", paperDate: "2025-11-12" }), debt(other, "1180")])
    const cards = await rows<{ id: string; number: string; at: string; party: string; amount: string; based: string }>(`SELECT id, number, to_char(date, 'YYYY-MM-DD') AS at, "counterpartyId" AS party, amount::text, "basedOnId" AS based FROM erp_documents WHERE "legalEntityId" = $1 AND kind = 'settlement' ORDER BY number`, entity)
    expect(cards.map(({ id: _id, ...one }) => one)).toEqual([
      { number: "L200-000001", at: "2025-11-12", party: supplier, amount: "5900.00", based: card.id }, { number: "L200-000002", at: DAY, party: other, amount: "1180.00", based: card.id },
    ])
    expect(card.lines.map((one) => [one.settlementDocumentId, one.cardNumber])).toEqual([[cards[0].id, "L200-000001"], [cards[1].id, "L200-000002"]])
    // Written again with another sum, the row keeps its card.
    const [first, second] = same(card)
    const again = await written(entity, "suppliers", [{ ...first, amount: "7080" }, second])
    expect(again.lines.map((one) => one.settlementDocumentId)).toEqual(cards.map((one) => one.id))
    // The address of the document and of the card open the section.
    const place = async (id: string) => good<{ place: { section: string; legalEntityId: string; card: string | null } }>(await call(placeRoute.GET(req(`${ACCOUNTING}/opening/place?document=${id}`)))).place
    expect([await place(card.id!), await place(cards[0].id)]).toEqual([{ section: "suppliers", legalEntityId: entity, card: null }, { section: "suppliers", legalEntityId: entity, card: cards[0].id }])
    await pay("bank_out", { entity, party: supplier, contract: card.lines[0].contractId! }, "2026-01-15", "1000")
    const now = await read(entity, "suppliers")
    expect(now.lines.map((one) => one.used)).toEqual([true, false])
    const refused = await send(entity, "suppliers", [same(now)[1]])
    expect([refused.status, refused.body.code]).toEqual([409, "OPENING_ROW_USED"])
    expect((await press(entity, "suppliers", "mark")).status).toBe(409)
    // The one nothing stands on goes, and its card goes with it.
    await written(entity, "suppliers", [same(now)[0]])
    expect((await rows<{ state: string }>(`SELECT state FROM erp_documents WHERE id = $1`, cards[1].id)).map((one) => one.state)).toEqual(["marked"])
  })

  it("u1-A-81#042: the money of each account and of the cash desk, and the debt to the budget by the kind of the payment", async () => {
    as("accountant")
    const entity = await firm()
    const money = await written(entity, "money", [{ place: "bank", bankAccountId: `kb-${entity}`, amount: "62400" }, { place: "cash", amount: "1850.5" }])
    expect([money.total, await entries(money.id)]).toEqual(["64250.50", [["223.01", "000", "62400.00"], ["221.01", "000", "1850.50"]]])
    // The journals begin with it and do not call it money that came.
    const total = async (name: "bank" | "cash") => { const read = good<{ total: string; rows: unknown[] }>(await call(journal.GET(req(`${ACCOUNTING}/money/${name}?organization=${entity}`), ctx({ journal: name })))); return [read.total, read.rows.length] }
    expect([await total("bank"), await total("cash")]).toEqual([["62400.00", 0], ["1850.50", 0]])
    // One place is one row.
    expect(refusal(await send(entity, "money", [...same(await read(entity, "money")), { place: "cash", amount: "1" }]))).toEqual([400, "OPENING_ROW", 3, "place", "twice"])
    const budget = await written(entity, "budget", [{ place: "owed", budgetKind: "tax", amount: "1340.5" }, { place: "owed", budgetKind: "fine", amount: "50" }, { place: "overpaid", budgetKind: "interest", amount: "7" }])
    expect(await entries(budget.id)).toEqual([["000", "521.02", "1340.50"], ["000", "521.02", "50.00"], ["521.02", "000", "7.00"]])
    expect((await moves(budget.id!)).entries.map((one) => [...one.debit.about, ...one.credit.about].filter((about) => about.kind === "budgetPaymentKinds").map((about) => about.text))).toEqual([["Vergi"], ["Maliyyə sanksiyası"], ["Faiz"]])
  })

  it("u1-A-83: 5 900,00 owed and 900,00 of VAT are two entries on one document of settlement; the month takes the VAT when the invoice is paid", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    const card = await written(entity, "suppliers", [debt(supplier, "5900", { paperNumber: "214", paperDate: "2025-11-12", vatWaits: true })])
    const vat = await read(entity, "vat"), on = card.lines[0].settlementDocumentId!
    expect([await entries(card.id), await entries(vat.id)]).toEqual([[["000", "531.01", "5900.00"]], [["241.03", "000", "900.00"]]])
    expect(vat.lines.map((one) => [one.settlementDocumentId, one.itemKind, one.vatAccount, one.vatRate, one.amount, one.vat])).toEqual([[on, "goods", "241.03", "18", "5000.00", "900.00"]])
    // With the tick the settlements got 5 000,00 / 900,00; the VAT is claimed once, by its own document; nothing is «paid».
    expect([await register(card.id), await register(vat.id)]).toEqual([[[on, "charged", "5000.00", "900.00"]], [[on, "claimed", "5000.00", "900.00"]]])
    const told = async (id: string | null) => (await moves(id!)).vatOffsets.map((one) => [one.charged, one.chargedVat, one.paid, one.paidVat])
    // «Взаимозачеты НДС»: the balance is written with its VAT, 5 900,00, unlike an invoice.
    expect([await told(card.id), await told(vat.id)]).toEqual([[["5900.00", "0.00", "0.00", "0.00"]], [["0.00", "900.00", "0.00", "0.00"]]])
    expect(await fill(entity, "2026-01-31")).toEqual([])
    await pay("bank_out", { entity, party: supplier, contract: card.lines[0].contractId! }, "2026-01-19", "5900", { vatAmount: "900" })
    expect((await fill(entity, "2026-01-31")).map((one) => [one.settlementDocumentId, one.incomingNumber, one.charged, one.chargedVat, one.paid, one.paidVat, one.amount])).toEqual([[on, "214", "5900.00", "900.00", "5000.00", "900.00", "900.00"]])
  })

  it("u1-A-83: «Вид списания оплаты» is asked of every row; without the tick nothing is taken out, and the switch of the simple look writes and removes the row of the VAT", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    expect(refusal(await send(entity, "suppliers", [debt(supplier, "1180", { vatKind: null })]))).toEqual([400, "OPENING_ROW", 1, "vatKind", "required"])
    const plain = await written(entity, "suppliers", [debt(supplier, "1180", { includesVat: false })])
    expect((await register(plain.id)).map((one) => one.slice(1))).toEqual([["charged", "1180.00", "0.00"]])
    const [line] = same(plain)
    await written(entity, "suppliers", [{ ...line, includesVat: true, vatWaits: true }])
    expect((await read(entity, "vat")).lines.map((one) => [one.amount, one.vat])).toEqual([["1000.00", "180.00"]])
    // Another sum — another VAT; the switch off — no row.
    const next = await written(entity, "suppliers", [{ ...same(await read(entity, "suppliers"))[0], amount: "2360", vatWaits: true }])
    expect((await read(entity, "vat")).lines.map((one) => [one.amount, one.vat])).toEqual([["2000.00", "360.00"]])
    await written(entity, "suppliers", [{ ...same(next)[0], vatWaits: false }])
    expect((await read(entity, "vat")).lines).toEqual([])
    // The table writes the VAT itself and may say what the debt does not: the rows of the debts leave it alone.
    const own = await read(entity, "suppliers")
    await written(entity, "vat", [{ settlementDocumentId: own.lines[0].settlementDocumentId, counterpartyId: supplier, contractId: own.lines[0].contractId, itemKind: "services", vatAccount: "241.04", vatRate: "18", amount: "500", vat: "90" }])
    await written(entity, "suppliers", same(own).map(({ vatWaits: _said, ...one }) => one))
    expect((await read(entity, "vat")).lines.map((one) => [one.vatAccount, one.vat])).toEqual([["241.04", "90.00"]])
  })

  it("u1-A-84: the VAT of an advance is 18/118 of the sum entered: 1 000,00 is 152,54 on 217.АВ", async () => {
    as("accountant")
    const entity = await firm(), buyer = await party("LD Alıcı MMC")
    const card = await written(entity, "advances_vat", [{ counterpartyId: buyer, vatAccount: "217.АВ", amount: "1000", vat: "999" }])
    expect([card.lines.map((one) => [one.amount, one.vat, one.vatRate]), card.total, await entries(card.id)]).toEqual([[["1000.00", "152.54", "18"]], "152.54", [["217.АВ", "000", "152.54"]]])
  })

  it("u1-A-85: a buyer's advance stands on 543.01; its VAT goes back when the goods are sold", async () => {
    as("accountant")
    const entity = await firm(), buyer = await party("LD Alıcı MMC")
    await stock(entity, "1000")
    const card = await written(entity, "customers", [{ ...debt(buyer, "1180", { vatWaits: true }), debtKind: "advance" }])
    expect([await entries(card.id), await entries((await read(entity, "advances_vat")).id)]).toEqual([[["000", "543.01", "1180.00"]], [["217.АВ", "000", "180.00"]]])
    // Without the tick the register of the buyer gets the whole of it «без НДС», as the program's trial of 1 180,00.
    const other = await firm(), theirs = await party("LD Alıcı MMC")
    const plain = await written(other, "customers", [{ ...debt(theirs, "1180", { includesVat: false }), debtKind: "advance" }])
    expect((await moves(plain.id!)).due.map((one) => [one.out ?? false, one.net, one.vat])).toEqual([[true, "1180.00", "0.00"]])
    // The first sale takes the advance and its VAT by itself.
    const sale = good<{ document: DocumentCard }>(await invoice("sale", { entity, party: buyer, contract: card.lines[0].contractId! }, "2026-01-10", "2000")).document
    const said = await entries(sale.id)
    expect(said).toContainEqual(["543.01", "211.01", "1180.00"])
    expect(said).toContainEqual(["211.01", "217.АВ", "180.00"])
  })

  it("u1-A-85: «Это полная оплата НДС» calls the whole debt VAT; the VAT of sales needs the number and the day of its invoice and writes no entries", async () => {
    as("accountant")
    const entity = await firm(), [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    const card = await written(entity, "suppliers", [debt(supplier, "1180", { includesVat: false, wholeVat: true })])
    expect((await register(card.id)).map((one) => one.slice(1))).toEqual([["charged", "0.00", "1180.00"]])
    const sale = { counterpartyId: buyer, itemKind: "goods" as const, vatRate: "18", amount: "1000", vat: "180" }
    expect(refusal(await send(entity, "sales_vat", [sale]))).toEqual([400, "OPENING_ROW", 1, "paperNumber", "required"])
    expect(refusal(await send(entity, "sales_vat", [{ ...sale, paperNumber: "35" }]))).toEqual([400, "OPENING_ROW", 1, "paperDate", "required"])
    const before = await balance(entity)
    const wrote = await written(entity, "sales_vat", [{ ...sale, paperNumber: "35", paperDate: "2025-12-20" }])
    expect([wrote.state, await entries(wrote.id), (await moves(wrote.id!)).saleVat.map((one) => [one.net, one.vat]), await balance(entity)]).toEqual(["posted", [], [["1000.00", "180.00"]], before])
  })

  it("u1-A-86#042: every balance stands against 000 on the last second of the day; what 000 has left is the difference of the assistant", async () => {
    as("accountant")
    const entity = await firm(), [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    const goods = await stock(entity, "1000")
    const owed = await written(entity, "suppliers", [debt(supplier, "5900", { vatWaits: true })]), due = await written(entity, "customers", [debt(buyer, "11800", { includesVat: false })]), vat = await read(entity, "vat")
    expect([await entries(goods.id), await entries(owed.id), await entries(due.id), await entries(vat.id)]).toEqual([[["205.01", "000", "1000.00"]], [["000", "531.01", "5900.00"]], [["211.01", "000", "11800.00"]], [["241.03", "000", "900.00"]]])
    expect([owed, due, vat].map((one) => one.date)).toEqual([`${DAY}T23:59:59`, `${DAY}T23:59:59`, `${DAY}T23:59:59`])
    // The program's trial balance: 000 has Kt 7 800,00.
    const [helper] = await rows<{ credit: string; debit: string }>(`SELECT COALESCE(SUM(r.amount) FILTER (WHERE r.credit = '000'), 0)::text AS credit, COALESCE(SUM(r.amount) FILTER (WHERE r.debit = '000'), 0)::text AS debit FROM acc_reflection($1, '2025-12-01', '2025-12-31', NULL) r JOIN erp_documents d ON d.id = r."documentId" WHERE d."legalEntityId" = $2`, ORG, entity)
    expect([Number(helper.credit), Number(helper.debit), Number(helper.credit) - Number(helper.debit)]).toEqual([13700, 5900, 7800])
    expect(await balance(entity)).toEqual(["13700.00", "5900.00", "7800.00"])
    // Unposted, a section leaves the books and keeps its rows, and the VAT is a document of its own; posted again, it is there as before.
    good(await press(entity, "suppliers", "unpost"))
    expect([(await read(entity, "suppliers")).state, await balance(entity)]).toEqual(["draft", ["13700.00", "0.00", "13700.00"]])
    good(await press(entity, "suppliers", "post"))
    expect(await balance(entity)).toEqual(["13700.00", "5900.00", "7800.00"])
  })

  it("u3-CH-08#042: a payment the CRM took before the day becomes the buyer's advance by a row of the balances, and the invoice's first sale is posted", async () => {
    as("admin")
    const entity = await firm(), buyer = await party("LD Alıcı MMC")
    await stock(entity, "1000")
    const bills = await rls.runWithRlsBypass(async () => {
      const made = async (amount: number, day: string) => {
        const bill = await prisma.invoice.create({ data: { organizationId: ORG, invoiceNumber: `INV-${++nth}`, companyId: buyer, title: "LD", currency: "AZN", taxRate: 0.18, subtotal: 1000, taxAmount: 180, totalAmount: 1180, includeVat: true, balanceDue: 1180 - amount, paidAmount: amount, status: "partially_paid", issueDate: new Date("2025-12-15T00:00:00Z") } })
        return { bill, payment: await prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: bill.id, amount, currency: "AZN", paymentMethod: "bank_transfer", paymentDate: new Date(`${day}T00:00:00Z`) } }) }
      }
      return { early: await made(354, "2025-12-20"), late: await made(118, "2026-01-05") }
    })
    const { bill, payment: early } = bills.early, late = bills.late.payment
    const waiting = async () => good<{ payments: WaitingPayment[] }>(await call(waitingRoute.GET(req(`${ACCOUNTING}/opening/payments?on=${DAY}`)))).payments.filter((one) => one.counterpartyId === buyer)
    expect((await waiting()).map((one) => [one.id, one.amount, one.date, one.invoiceNumber, one.includesVat])).toEqual([[early.id, "354.00", "2025-12-20", bill.invoiceNumber, true]])
    const row = (takesPaymentId: string, amount: string): Partial<OpeningLine> => ({ ...debt(buyer, amount, { vatWaits: true, takesPaymentId }), debtKind: "advance" })
    // Until the payment is in the books the first sale by the invoice waits.
    const contract = (await written(entity, "customers", [debt(buyer, "10")])).lines[0].contractId!
    const sell = () => invoice("sale", { entity, party: buyer, contract }, "2026-01-10", "1000", { invoiceId: bill.id })
    expect((await sell()).body.code).toBe("INVOICE_PAYMENTS_WAIT")
    // Another sum is not that payment; one of a later day is entered as a payment, not as a balance.
    expect((await send(entity, "customers", [row(early.id, "300")])).body.code).toBe("CRM_PAYMENT_DIFFERS")
    expect((await send(entity, "customers", [row(late.id, "118")])).body.code).toBe("CRM_PAYMENT_LATER")
    const card = await written(entity, "customers", [row(early.id, "354")])
    expect([await entries(card.id), await waiting()]).toEqual([[["000", "543.01", "354.00"]], []])
    const [tied] = await rows<{ on: string | null }>(`SELECT "erpDocumentId" AS "on" FROM invoice_payments WHERE id = $1`, early.id)
    expect(tied.on).toBe(card.lines[0].settlementDocumentId)
    // The row taken away gives the payment back to the CRM; entered again, it lets the goods go, and the sale takes it.
    await written(entity, "customers", [])
    expect((await waiting()).map((one) => one.id)).toEqual([early.id])
    await written(entity, "customers", [row(early.id, "354")])
    const sale = good<{ document: DocumentCard }>(await sell()).document
    expect(await entries(sale.id)).toContainEqual(["543.01", "211.01", "354.00"])
  })

  it("the filled table becomes rows of the screen; a row that is not read is named with its reason", async () => {
    as("accountant")
    await party("LD Fayl MMC")
    const blank = await fileRoute.GET(req(`${ACCOUNTING}/opening/file`), ctx({}) as never)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await blank.arrayBuffer())
    const sheet = book.worksheets[0]
    expect((sheet.getRow(1).values as string[]).filter(Boolean)).toEqual(["Kontragent", "VÖEN", "Borc və ya avans", "Sənədin nömrəsi", "Sənədin tarixi", "Qalıq", "ƏDV 18% daxildir"])
    if (sheet.rowCount > 1) sheet.spliceRows(2, sheet.rowCount - 1)
    for (const one of [["LD Fayl MMC", "", "borc", "214", "2025-11-12", "11 800,00", "bəli"], ["ld fayl mmc", "", "avans", "", "", 590.5, "xeyr"], ["Yoxdur MMC", "", "borc", "1", "", 10, "bəli"], ["LD Fayl MMC", "", "nə", "2", "", "abc", "bəlkə"]]) sheet.addRow(one)
    const form = new FormData()
    form.set("file", new File([await book.xlsx.writeBuffer()], "debts.xlsx"))
    const answer = good<{ lines: { debtKind: string; amount: string; includesVat: boolean; paperNumber: string; paperDate: string | null }[]; bad: { row: number; problems: { column: string; problem: string }[] }[] }>(await call(fileRoute.POST(new NextRequest(`${ACCOUNTING}/opening/file`, { method: "POST", body: form }), ctx({}) as never)))
    expect(answer.lines.map((one) => [one.debtKind, one.amount, one.includesVat, one.paperNumber, one.paperDate])).toEqual([["debt", "11800.00", true, "214", "2025-11-12"], ["advance", "590.50", false, "", null]])
    expect(answer.bad.map((one) => [one.row, one.problems.map((each) => each.problem)])).toEqual([[4, ["unknownParty"]], [5, ["unknownDebtKind", "badNumber", "yesOrNo"]]])
  })

  it("who may: the storekeeper sees none of it, a reader reads, the accountant writes; another company finds nothing; a stale screen writes nothing", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    const card = await written(entity, "suppliers", [debt(supplier, "100")])
    expect((await send(entity, "suppliers", same(card), { updatedAt: "2026-01-01T00:00:00.000Z" })).body.code).toBe("DOCUMENT_STALE")
    as("viewer")
    expect((await read(entity, "suppliers")).total).toBe("100.00")
    expect([(await setDay(entity, "2026-01-31")).status, (await press(entity, "suppliers", "unpost")).status]).toEqual([403, 403])
    as("storekeeper")
    expect([(await call(homeRoute.GET(req(`${ACCOUNTING}/opening?organization=${entity}`)))).status, (await call(sectionRoute.GET(req(`${ACCOUNTING}/opening/suppliers?organization=${entity}`), ctx({ section: "suppliers" })))).status]).toEqual([403, 403])
    as("admin", OTHER)
    expect([(await call(homeRoute.GET(req(`${ACCOUNTING}/opening?organization=${entity}`)))).status, (await setDay(entity, "2026-01-31")).status, (await call(placeRoute.GET(req(`${ACCOUNTING}/opening/place?document=${card.id}`)))).status]).toEqual([404, 404, 404])
    as("accountant")
    expect((await home(entity)).openingOn).toBe(DAY)
  })
})

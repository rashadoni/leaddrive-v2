/**
 * The balances beside the previous program, on a real Postgres (ERP card 042a; rules A-03, A-76, O-03, I-09): each account of the old turnover sheet beside what was
 * entered, the VAT a person decides on and the month that takes it, the signature that holds while nothing changes, the trial erased — with the balances or without — and the
 * work begun once. Written and read by the real routes; the application connects as a role without SUPERUSER and BYPASSRLS.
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
import type { OpeningLine, OpeningSection } from "@/lib/erp/opening-balances"
import type { OldBalance, VatQuestion } from "@/lib/erp/opening-check"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import type { OpeningCard, OpeningHome, ShownLine } from "@/lib/erp/opening-balances-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_chk_${process.pid}_${Date.now()}`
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
const ORG = "erp-chk-tenant"
const OTHER = "erp-chk-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check",
]

describe.skipIf(!databaseUrl)("the balances beside the previous program, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let homeRoute!: typeof import("@/app/api/v1/accounting/opening/route")
  let sectionRoute!: typeof import("@/app/api/v1/accounting/opening/[section]/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let offsets!: typeof import("@/app/api/v1/accounting/vat/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let checkRoute!: typeof import("@/app/api/v1/accounting/opening/check/route")
  let checkFile!: typeof import("@/app/api/v1/accounting/opening/check/file/route")
  let checkPaper!: typeof import("@/app/api/v1/accounting/opening/check/export/route")
  let signRoute!: typeof import("@/app/api/v1/accounting/opening/sign/route")
  let decisionRoute!: typeof import("@/app/api/v1/accounting/opening/vat-decision/route")
  let trialRoute!: typeof import("@/app/api/v1/accounting/opening/trial/route")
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
  /** The rows as the screen sends them back. */
  const same = (card: OpeningCard): Partial<OpeningLine>[] => card.lines.map(({ counterpartyName: _party, contractName: _contract, cardNumber: _card, used: _used, ...line }: ShownLine) => line)
  const debt = (counterpartyId: string, amount: string, more: Partial<OpeningLine> = {}): Partial<OpeningLine> => ({ debtKind: "debt", counterpartyId, vatKind: "vat18", includesVat: true, amount, ...more })
  const invoice = async (kind: "receipt" | "sale", of: { entity: string; party: string; contract: string }, date: string, price: string, more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: of.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: of.party, contractId: of.contract, date: `${date}T10:00:00`, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more,
  }), ctx({ kind })))
  const stock = async (entity: string, cost: string) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/opening`, "POST", { comment: "", legalEntityId: entity, date: `${DAY}T23:59:59`, post: true, lines: [{ itemId: "goods", warehouseId: "main", quantity: "10", cost }] }), ctx({ kind: "opening" })))).document
  const pay = async (kind: MoneyKind, of: { entity: string; party: string; contract: string }, date: string, amount: string, more: object = {}) => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", {
    legalEntityId: of.entity, bankAccountId: `kb-${of.entity}`, operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date: `${date}T12:00:00`, counterpartyId: of.party, post: true,
    lines: [{ amount, contractId: of.contract, vatRate: "18", vatKind: "vat18", repay: "auto", ...more }],
  }), ctx({ kind })))).payment
  const fill = async (entity: string, on: string) => good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=${on}`)))).rows

  const DAY_ONE = "2026-01-01"
  const checked = async (entity: string) => good<{ check: OpeningCheck }>(await call(checkRoute.GET(req(`${ACCOUNTING}/opening/check?organization=${entity}`)))).check
  /** What the previous program says, the debit with a plus. */
  const say = async (entity: string, figures: Record<string, string>, names: Record<string, string> = {}) =>
    good<{ check: OpeningCheck }>(await call(checkRoute.PUT(req(`${ACCOUNTING}/opening/check`, "PUT", { legalEntityId: entity, balances: Object.entries(figures).map(([account, balance]) => ({ account, name: names[account] ?? "", balance })) })))).check
  const sign = async (entity: string, reason = "", fingerprint?: string) => call(signRoute.POST(req(`${ACCOUNTING}/opening/sign`, "POST", { legalEntityId: entity, reason, fingerprint: fingerprint ?? (await checked(entity)).fingerprint })))
  const decide = (entity: string, one: Pick<VatQuestion, "key" | "amount">, decision: "take" | "filed" | null) => call(decisionRoute.POST(req(`${ACCOUNTING}/opening/vat-decision`, "POST", { legalEntityId: entity, key: one.key, amount: one.amount, decision })))
  const trial = (body: object) => call(trialRoute.POST(req(`${ACCOUNTING}/opening/trial`, "POST", body)))
  const start = (entity: string, erase: boolean, seen: number) => trial({ action: "start", legalEntityId: entity, erase, seen })
  const wipe = (entity: string, keepOpening: boolean, seen: number) => trial({ action: "erase", legalEntityId: entity, keepOpening, seen })
  const code = ({ status, body }: { status: number; body: { code?: string } }) => [status, body?.code]
  const difference = (check: OpeningCheck) => Object.fromEntries(check.rows.map((row) => [row.account, row.difference]))
  const old = (balances: OldBalance[]) => balances.map((one) => [one.account, one.name, one.balance])
  /** What stands in the books of an organization: the documents, the lines of every book, the totals. */
  const inBooks = async (entity: string) => {
    const [row] = await rows<Record<string, string>>(`SELECT (SELECT COUNT(*) FROM erp_documents WHERE "legalEntityId" = $1)::text AS documents, (SELECT COUNT(*) FROM erp_facts WHERE "legalEntityId" = $1)::text AS facts, (SELECT COUNT(*) FROM erp_settlements WHERE "legalEntityId" = $1)::text AS settlements,
      (SELECT COUNT(*) FROM erp_vat_events WHERE "legalEntityId" = $1)::text AS vat, (SELECT COUNT(*) FROM erp_cash_entries WHERE "legalEntityId" = $1)::text AS cash, (SELECT COUNT(*) FROM wh_stock_moves WHERE "legalEntityId" = $1)::text AS moves, (SELECT COUNT(*) FROM wh_value_entries WHERE "legalEntityId" = $1)::text AS value, (SELECT COUNT(*) FROM acc_entries WHERE "legalEntityId" = $1)::text AS hand,
      COALESCE((SELECT SUM(quantity) FROM wh_balances WHERE "legalEntityId" = $1), 0)::text AS pieces, COALESCE((SELECT SUM(amount) FROM wh_value_balances WHERE "legalEntityId" = $1), 0)::text AS worth, COALESCE((SELECT SUM(amount) FROM erp_cash_balances WHERE "legalEntityId" = $1), 0)::text AS money`, entity)
    return row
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
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries", "erp_trial_steps" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    homeRoute = await import("@/app/api/v1/accounting/opening/route")
    sectionRoute = await import("@/app/api/v1/accounting/opening/[section]/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    offsets = await import("@/app/api/v1/accounting/vat/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    checkRoute = await import("@/app/api/v1/accounting/opening/check/route")
    checkFile = await import("@/app/api/v1/accounting/opening/check/file/route")
    checkPaper = await import("@/app/api/v1/accounting/opening/check/export/route")
    signRoute = await import("@/app/api/v1/accounting/opening/sign/route")
    decisionRoute = await import("@/app/api/v1/accounting/opening/vat-decision/route")
    trialRoute = await import("@/app/api/v1/accounting/opening/trial/route")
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

  it("u1-A-76: each account of the previous program stands beside what was entered; the program evens nothing, and an account it does not keep is only named", async () => {
    as("accountant")
    const entity = await firm(), [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    await stock(entity, "1000")
    await written(entity, "suppliers", [debt(supplier, "5900", { vatWaits: true })])
    await written(entity, "customers", [debt(buyer, "11800", { includesVat: false })])
    // Before a word is said of the previous program nothing agrees and nothing is wrong yet.
    const first = await checked(entity)
    expect(first.rows.map((row) => [row.account, row.side, row.old, row.entered])).toEqual([["205.01", "has", null, "1000.00"], ["211.01", "has", null, "11800.00"], ["241.03", "has", null, "900.00"], ["531.01", "owes", null, "-5900.00"]])
    expect([first.counts.agreed, first.state, first.signature]).toEqual([0, "setup", null])
    const before = await inBooks(entity)
    const check = await say(entity, { "205.01": "1000.00", "211.01": "11800.00", "241.03": "900.00", "531.01": "-6400.00", "111.01": "35000.00" }, { "111.01": "Binalar" })
    expect(difference(check)).toEqual({ "205.01": "0.00", "211.01": "0.00", "241.03": "0.00", "531.01": "500.00" })
    expect([check.counts, old(check.others)]).toEqual([{ compared: 4, agreed: 3, differences: 1 }, [["111.01", "Binalar", "35000.00"]]])
    // The difference is said and left: not a line is written to the books, and the totals are what they were.
    expect([await inBooks(entity), (await home(entity)).totals.difference]).toEqual([before, "7800.00"])
  })

  it("u1-A-76: without a signature the work does not begin; it says who and when, asks why of a difference, and falls with the first change", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    const card = await written(entity, "suppliers", [debt(supplier, "5900")])
    await say(entity, { "531.01": "-6400.00" })
    // The accountant enters and compares; the word is the chief accountant's.
    expect(code(await sign(entity, "x"))).toEqual([403, "FORBIDDEN"])
    as("chief")
    expect(code(await start(entity, false, 0))).toEqual([409, "BALANCES_NOT_SIGNED"])
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_legal_entities SET state = 'live' WHERE id = $1`, entity))).rejects.toThrow(/not signed/)
    expect(code(await sign(entity))).toEqual([409, "REASON_REQUIRED"])
    const seen = await checked(entity)
    const signed = good<{ check: OpeningCheck }>(await sign(entity, "Qaimə yanvarda gələcək")).check
    expect([signed.signature?.holds, signed.signature?.signedBy, signed.signature?.reason, signed.signature?.differences]).toEqual([true, "chief", "Qaimə yanvarda gələcək", 1])
    expect(signed.signature?.signedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    // Another sum in a row, and what was signed is no longer there.
    as("accountant")
    await written(entity, "suppliers", [{ ...same(card)[0], amount: "6400" }])
    expect((await checked(entity)).signature).toMatchObject({ holds: false, signedBy: "chief" })
    as("chief")
    expect(code(await start(entity, false, 0))).toEqual([409, "BALANCES_NOT_SIGNED"])
    // Signed under what the person saw, not under what stands there meanwhile.
    expect(code(await sign(entity, "", seen.fingerprint))).toEqual([409, "BALANCES_CHANGED"])
    expect(good<{ check: OpeningCheck }>(await sign(entity)).check.signature).toMatchObject({ holds: true, differences: 0, reason: "" })
    // A figure of the previous program changed takes it away too; the same figure put back brings it back.
    await say(entity, { "531.01": "-6400.01" })
    expect((await checked(entity)).signature?.holds).toBe(false)
    await say(entity, { "531.01": "-6400.00" })
    expect((await checked(entity)).signature?.holds).toBe(true)
    // A section that is only written is not in the books yet: there is nothing to sign.
    as("accountant")
    await written(entity, "money", [{ place: "cash", amount: "10" }], { post: false })
    as("chief")
    expect(code(await sign(entity))).toEqual([409, "OPENING_DRAFTS"])
    // The steps are kept as they were made.
    await expect(rls.runWithRlsBypass(() => prisma.$executeRawUnsafe(`UPDATE erp_trial_steps SET "authorName" = 'x'`))).rejects.toThrow()
  })

  it("u3-O-03: the balances of 241.03, 241.04 and 217.АВ the invoices make are compared with those of the accounts, and what differs waits for a decision", async () => {
    as("accountant")
    const entity = await firm(), [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    await written(entity, "suppliers", [debt(supplier, "11800", { paperNumber: "214", vatWaits: true })])
    await written(entity, "vat", [...same(await read(entity, "vat")), { counterpartyId: supplier, itemKind: "services", vatAccount: "241.04", vatRate: "18", amount: "500", vat: "90" }])
    await written(entity, "customers", [{ ...debt(buyer, "5900", { vatWaits: true }), debtKind: "advance" }])
    const check = await say(entity, { "241.03": "2250.00", "241.04": "90.00", "217.АВ": "840.00", "531.01": "-11800.00", "543.01": "-5900.00" })
    const of = (account: string) => check.rows.find((row) => row.account === account)!
    expect(["241.03", "241.04", "217.АВ"].map((one) => [of(one).old, of(one).entered, of(one).difference])).toEqual([["2250.00", "1800.00", "-450.00"], ["90.00", "90.00", "0.00"], ["840.00", "900.00", "60.00"]])
    const gaps = check.questions.filter((one) => one.kind === "gap")
    expect(gaps.map((one) => [one.account, one.amount, one.old, one.entered, one.decision])).toEqual([["217.АВ", "-60.00", "840.00", "900.00", null], ["241.03", "450.00", "2250.00", "1800.00", null]])
    // The invoice that was missing is found: the difference and its question are gone.
    const vat = await read(entity, "vat")
    await written(entity, "vat", [...same(vat), { counterpartyId: supplier, itemKind: "goods", vatAccount: "241.03", vatRate: "18", amount: "2500", vat: "450", paperNumber: "199", paperDate: "2025-10-02" }])
    expect((await checked(entity)).questions.map((one) => [one.kind, one.amount])).toEqual([["paid", "450.00"], ["paid", "90.00"], ["gap", "-60.00"]])
  })

  it("u3-I-09: of each sum a person says «зачесть в этом месяце» or «уже подано»; the first month takes it once, and what was filed is never offered", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    // Two invoices paid in December whose VAT the previous program did not take, and one that is still owed.
    await written(entity, "suppliers", [debt(supplier, "11800", { paperNumber: "214", vatWaits: true })])
    const paper = (paperNumber: string, amount: string, vat: string): Partial<OpeningLine> => ({ counterpartyId: supplier, itemKind: "goods", vatAccount: "241.03", vatRate: "18", amount, vat, paperNumber, paperDate: "2025-10-09" })
    await written(entity, "vat", [...same(await read(entity, "vat")), paper("198", "4000", "720"), paper("201", "1000", "180")])
    await say(entity, { "241.03": "2750.00", "531.01": "-11800.00" })
    as("chief")
    const asked = (await checked(entity)).questions
    expect(asked.map((one) => [one.kind, one.paperNumber, one.amount, one.decision])).toEqual([["paid", "198", "720.00", null], ["paid", "201", "180.00", null], ["gap", "", "50.00", null]])
    expect([await fill(entity, "2026-01-31"), code(await sign(entity, "x"))]).toEqual([[], [409, "VAT_UNDECIDED"]])
    const [first, second, gap] = asked
    // A difference has no invoice «Взаимозачет НДС» could stand on; a sum that changed is asked again.
    expect([code(await decide(entity, gap, "take")), code(await decide(entity, { ...first, amount: "721.00" }, "take"))]).toEqual([[409, "VAT_TAKE_NEEDS_INVOICE"], [409, "VAT_QUESTION_CHANGED"]])
    good(await decide(entity, first, "take")); good(await decide(entity, second, "filed")); good(await decide(entity, gap, "filed"))
    const said = await checked(entity)
    expect(said.questions.map((one) => [one.decision, one.month, one.authorName])).toEqual([["take", "2026-01", "chief"], ["filed", null, "chief"], ["filed", null, "chief"]])
    expect(said.questions.every((one) => /^\d{4}-\d{2}-\d{2}T/.test(one.decidedAt))).toBe(true)
    // January is offered the one, whole; December is not.
    const offered = await fill(entity, "2026-01-31")
    expect([offered.map((row) => [row.settlementDocumentId, row.amount, row.chargedVat]), await fill(entity, DAY)]).toEqual([[[first.key, "720.00", "720.00"]], []])
    const lines = offered.map(({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }))
    good(await call(offsets.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: entity, month: "2026-01", lines, post: true }))))
    // Taken once, it is not offered to February, and the word it was taken by stands.
    expect([await fill(entity, "2026-02-28"), code(await decide(entity, first, "filed"))]).toEqual([[], [409, "VAT_TAKEN_ALREADY"]])
    // Paid in January, the invoice that was owed brings its own VAT and nothing of the others.
    as("accountant")
    await pay("bank_out", { entity, party: supplier, contract: (await read(entity, "suppliers")).lines[0].contractId! }, "2026-02-10", "11800")
    expect((await fill(entity, "2026-02-28")).map((row) => row.amount)).toEqual(["1800.00"])
  })

  it("u1-A-03#042a: «Сбросить пробные данные» takes the documents and all they wrote; the directories, the rules and the policy stay, and an invoice of the CRM is free again", async () => {
    as("accountant")
    const [entity, neighbour] = [await firm(), await firm()], [supplier, buyer] = [await party(), await party("LD Alıcı MMC")]
    await stock(entity, "1000")
    const owed = await written(entity, "suppliers", [debt(supplier, "5900", { vatWaits: true })]), owing = await written(entity, "customers", [debt(buyer, "1180")])
    await written(entity, "money", [{ place: "bank", bankAccountId: `kb-${entity}`, amount: "5000" }])
    await stock(neighbour, "700")
    const clean = await inBooks(entity), beside = await inBooks(neighbour)
    // A month of learning: goods came and went, money moved, a line was written by hand.
    const [bought, sold] = [{ entity, party: supplier, contract: owed.lines[0].contractId! }, { entity, party: buyer, contract: owing.lines[0].contractId! }]
    const bill = await rls.runWithRlsBypass(() => prisma.invoice.create({ data: { organizationId: ORG, invoiceNumber: `INV-${++nth}`, companyId: buyer, title: "LD", currency: "AZN", taxRate: 0.18, subtotal: 100, taxAmount: 18, totalAmount: 118, includeVat: true, balanceDue: 118, status: "sent", issueDate: new Date("2026-01-05T00:00:00Z") } }))
    const receipt = good<{ document: DocumentCard }>(await invoice("receipt", bought, "2026-01-05", "100", { key: `trial-${entity}` })).document
    good(await invoice("sale", sold, "2026-01-08", "150"))
    await pay("bank_out", bought, "2026-01-09", "590")
    good(await call(create.POST(req(`${ACCOUNTING}/payments/bank_in`, "POST", { legalEntityId: entity, bankAccountId: `kb-${entity}`, operation: "customer_payment", date: "2026-01-10T12:00:00", counterpartyId: buyer, invoiceId: bill.id, post: true, lines: [{ amount: "118", contractId: sold.contract, vatRate: "18", vatKind: "vat18", repay: "auto" }] }), ctx({ kind: "bank_in" }))))
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: "2026-01-11T10:00:00", content: "LD", lines: [{ debit: "731.09", credit: "611.10", amount: "5" }] }))))
    const billNow = async () => { const [row] = await rows<{ status: string; paid: string; payments: string }>(`SELECT i.status, i."paidAmount"::text AS paid, (SELECT COUNT(*) FROM invoice_payments p WHERE p."invoiceId" = i.id)::text AS payments FROM invoices i WHERE i.id = $1`, bill.id); return [row.status, Number(row.paid), row.payments] }
    expect(await billNow()).toEqual(["paid", 118, "1"])
    as("chief")
    const now = await checked(entity)
    expect(now.trial).toEqual({ total: 5, earlier: 0, groups: [{ group: "receipts", count: 1 }, { group: "sales", count: 1 }, { group: "money", count: 2 }, { group: "entries", count: 1 }] })
    // Who saw four documents erases four, not five; the accountant does not erase at all.
    expect(code(await wipe(entity, true, 4))).toEqual([409, "TRIAL_CHANGED"])
    as("accountant")
    expect(code(await wipe(entity, true, 5))).toEqual([403, "FORBIDDEN"])
    as("chief")
    const directories = async () => (await rows(`SELECT (SELECT COUNT(*) FROM products)::int AS items, (SELECT COUNT(*) FROM companies)::int AS parties, (SELECT COUNT(*) FROM erp_contracts WHERE "legalEntityId" = $1)::int AS contracts, (SELECT COUNT(*) FROM erp_account_rules)::int AS rules, (SELECT COUNT(*) FROM erp_accounting_policies WHERE "legalEntityId" = $1)::int AS policies, (SELECT COUNT(*) FROM bank_accounts WHERE "legalEntityId" = $1)::int AS banks`, entity))[0]
    const kept = await directories()
    expect(good<{ erased: number }>(await wipe(entity, true, 5))).toEqual({ erased: 5 })
    // The books are what they were before the learning: every line, every total.
    expect([await inBooks(entity), await directories(), await inBooks(neighbour)]).toEqual([clean, kept, beside])
    expect((await billNow()).slice(1)).toEqual([0, "0"])
    expect((await rows<{ reset: number; state: string }>(`SELECT "resetNumber" AS reset, state FROM erp_legal_entities WHERE id = $1`, entity))[0]).toEqual({ reset: 1, state: "setup" })
    // The press of the trial is forgotten: the same key writes a document of its own, and the numbers begin anew.
    as("accountant")
    const again = good<{ document: DocumentCard }>(await invoice("receipt", bought, "2026-01-05", "100", { key: `trial-${entity}` })).document
    expect([again.id === receipt.id, again.number]).toEqual([false, receipt.number])
    // With the balances: nothing is left but the directories.
    as("chief")
    const { total } = (await checked(entity)).trial
    good(await wipe(entity, false, total))
    expect([await inBooks(entity), await directories(), (await home(entity)).openingOn]).toEqual([{ documents: "0", facts: "0", settlements: "0", vat: "0", cash: "0", moves: "0", value: "0", hand: "0", pieces: "0", worth: "0", money: "0" }, kept, DAY])
  })

  it("u1-A-03#042a: the work begins once, after the signature — with the trial erased or kept — and nothing erases the books of a working organization", async () => {
    as("accountant")
    const [one, two] = [await firm(), await firm()], supplier = await party()
    for (const entity of [one, two]) {
      as("accountant")
      const card = await written(entity, "suppliers", [debt(supplier, "5900")])
      good(await invoice("receipt", { entity, party: supplier, contract: card.lines[0].contractId! }, "2026-01-05", "100"))
      await say(entity, { "531.01": "-5900.00" })
      as("chief")
      good(await sign(entity))
    }
    expect(code(await start(one, true, 2))).toEqual([409, "TRIAL_CHANGED"])
    const begun = good<{ check: OpeningCheck }>(await start(one, true, 1)).check
    expect([begun.state, begun.startedBy, begun.trial.total, begun.signature?.holds, begun.startsOn]).toEqual(["live", "chief", 0, true, DAY_ONE])
    expect(good<{ check: OpeningCheck }>(await start(two, false, 1)).check).toMatchObject({ state: "live", trial: { total: 1 } })
    const stands = await inBooks(two)
    for (const entity of [one, two]) expect([code(await start(entity, false, entity === one ? 0 : 1)), code(await wipe(entity, false, entity === one ? 0 : 1))]).toEqual([[409, "WORKS_ALREADY"], [409, "WORKS_ALREADY"]])
    // Nor does the database, whoever asks it and whatever they set.
    await expect(rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT erp_erase_trial($1, false)`, two))).rejects.toThrow(/works already/)
    await expect(rls.runWithTenant(ORG, () => prisma.$transaction(async (tx: { $executeRawUnsafe: (text: string, ...values: unknown[]) => Promise<unknown> }) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.erp_trial_reset', $1, true)`, two)
      await tx.$executeRawUnsafe(`DELETE FROM erp_documents WHERE "legalEntityId" = $1`, two)
    }))).rejects.toThrow()
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_legal_entities SET state = 'setup' WHERE id = $1`, two))).rejects.toThrow(/works already/)
    expect(await inBooks(two)).toEqual(stands)
    // A new firm has nothing to bring over: it signs that and begins.
    const fresh = await firm()
    expect([good<{ check: OpeningCheck }>(await sign(fresh)).check.signature?.holds, good<{ check: OpeningCheck }>(await start(fresh, false, 0)).check.state]).toEqual([true, "live"])
  })

  it("u1-A-76: the turnover sheet of the previous program is read by its closing balances; another table says what it lacks, and the comparison is printed", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    await written(entity, "suppliers", [debt(supplier, "5900")])
    const send = async (name: string, table: unknown[][]) => {
      const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("1")
      for (const one of table) sheet.addRow(one)
      const form = new FormData()
      form.set("file", new File([await book.xlsx.writeBuffer()], name))
      return call(checkFile.POST(new NextRequest(`${ACCOUNTING}/opening/check/file`, { method: "POST", body: form })))
    }
    const answer = good<{ balances: OldBalance[] }>(await send("osv.xlsx", [
      ["LD TEST MMC"], ["Оборотно-сальдовая ведомость за Декабрь 2025 г."], [], ["Счет", "", "Сальдо на начало периода", "", "Обороты за период", "", "Сальдо на конец периода", ""], ["", "", "Дебет", "Кредит", "Дебет", "Кредит", "Дебет", "Кредит"],
      ["20", "", 900, "", "", "", 1000, ""], ["205.01", "Anbarlarda olan mallar", 900, "", 100, "", 1000, ""], ["LD Mal", "", "", "", "", "", 1000, ""], ["531.01", "", "", 100, "", "", "", "5 900,00"], ["217.АВ", "", "", "", "", "", "0,00", ""], ["Итого", "", "", "", "", "", 1000, 5900],
    ]))
    expect(old(answer.balances)).toEqual([["205.01", "Anbarlarda olan mallar", "1000.00"], ["531.01", "", "-5900.00"], ["217.АВ", "", "0.00"]])
    // Read for the screen alone.
    expect((await checked(entity)).rows.map((row) => row.old)).toEqual([null])
    expect([code(await send("a.xlsx", [["Ad", "Say"], ["LD", 1]])), code(await send("a.xlsx", [["Hesab", "Debet", "Kredit"], ["Yekun", 1, 2]])), code(await send("a.xls", [["1"]]))]).toEqual([[400, "STATEMENT_NO_COLUMNS"], [400, "STATEMENT_NO_ACCOUNTS"], [400, "FILE_TYPE"]])
    const paper = await checkPaper.GET(req(`${ACCOUNTING}/opening/check/export?organization=${entity}`))
    expect([paper.status, paper.headers.get("content-type"), Buffer.from(await paper.arrayBuffer()).subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"])
  })

  it("who may: a reader reads, the storekeeper sees none of it, and another company finds nothing", async () => {
    as("accountant")
    const entity = await firm(), supplier = await party()
    await written(entity, "suppliers", [debt(supplier, "100")])
    as("viewer")
    const body = (await call(checkRoute.GET(req(`${ACCOUNTING}/opening/check?organization=${entity}`)))).body.data
    expect([body.mayWrite, body.maySign, body.check.rows.length]).toEqual([false, false, 1])
    expect((await call(checkRoute.PUT(req(`${ACCOUNTING}/opening/check`, "PUT", { legalEntityId: entity, balances: [] })))).status).toBe(403)
    as("storekeeper")
    expect((await call(checkRoute.GET(req(`${ACCOUNTING}/opening/check?organization=${entity}`)))).status).toBe(403)
    as("admin", OTHER)
    expect([(await call(checkRoute.GET(req(`${ACCOUNTING}/opening/check?organization=${entity}`)))).status, (await wipe(entity, false, 0)).status, (await start(entity, false, 0)).status]).toEqual([404, 404, 404])
    as("accountant")
    expect((await checked(entity)).rows).toHaveLength(1)
  })
})

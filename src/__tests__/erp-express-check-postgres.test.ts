/**
 * «Экспресс-проверка» on a real Postgres (ERP card 048; rules D-7.12–D-7.15): the questions put to the books of a month, what each finds, the run that is kept, the
 * checks a company does not want, and the night that asks by itself. Written and read by the real routes; the application connects as a role without SUPERUSER and
 * BYPASSRLS.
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
import { EXPRESS_KEYS, type ExpressKey, type ExpressResult } from "@/lib/erp/express-check"
import type { ExpressPage } from "@/lib/erp/express-check-store"
import type { PaymentCard } from "@/lib/erp/payments-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_exp_${process.pid}_${Date.now()}`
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
const ORG = "erp-exp-tenant"
const OTHER = "erp-exp-other"
/** A company of its own for the night: it is asked with every organization it has. */
const NIGHT = "erp-exp-night"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_express_runs", "erp_express_settings",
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close", "20270412090000_erp_month_balances", "20270413090000_erp_change_ban", "20270414090000_erp_vat_filings", "20270415090000_erp_month_comparison", "20270416090000_erp_express_check",
]

describe.skipIf(!databaseUrl)("the express check of the books, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let expressRoute!: typeof import("@/app/api/v1/accounting/reports/express/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let openings!: typeof import("@/app/api/v1/accounting/opening/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let night!: typeof import("@/lib/erp/express-check-night")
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
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(String(values[0]), () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let nth = 0
  /** An organization whose goods have a cost from the first month. */
  const firm = async (orgId = ORG) => {
    const id = `firm-${++nth}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id, shortName: id, name: `LD TEST ${nth} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: orgId, legalEntityId: id, validFrom: new Date("2025-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    return id
  }
  type Card = DocumentCard & { cost: { total: string } | null; updatedAt: string }
  const at = (day: string) => (day.includes("T") ? day : `${day}T12:00:00`)
  const document = async (kind: string, entity: string, day: string, quantity: string, more: Record<string, unknown> = {}, line: object = {}) => good<{ document: Card }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: entity, warehouseId: "main", date: at(day), post: true, lines: [{ itemId: "goods", quantity, ...line }], ...more,
  }), ctx({ kind })))).document
  /** Goods come by «Оприходование» at a price: it needs no counterparty. */
  const bring = (entity: string, day: string, quantity: string, price: string) => document("surplus", entity, day, quantity, {}, { price })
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

  const EXPRESS = `${ACCOUNTING}/reports/express`
  type Page = { express: ExpressPage; mayRun: boolean; mayNight: boolean }
  const look = async (entity: string, month?: string) => good<Page>(await call(expressRoute.GET(req(`${EXPRESS}?organization=${entity}${month ? `&month=${month}` : ""}`))))
  const press = (entity: string, month: string) => call(expressRoute.POST(req(EXPRESS, "POST", { legalEntityId: entity, month })))
  const settle = (body: object) => call(expressRoute.PUT(req(EXPRESS, "PUT", body)))
  /** What a run found of the checks named: the state, the number, the sum, which saying it is, and the places. */
  const asked = async (entity: string, month: string): Promise<(key: ExpressKey) => ExpressResult> => {
    const { run } = good<{ express: ExpressPage }>(await press(entity, month)).express
    return (key) => run!.results.find((one) => one.key === key)!
  }
  const short = (one: ExpressResult) => [one.state, one.count, one.sum, one.note]
  const hand = async (entity: string, date: string, debit: string, credit: string, amount: string, about: { debit?: string; credit?: string } = {}) => {
    const under = (id?: string) => (id ? [{ kind: "counterparties", id, text: "" }] : [])
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: `${date}T10:00:00`, comment: "", lines: [{ debit, debitAbout: under(about.debit), credit, creditAbout: under(about.credit), amount, content: "Düzəliş" }] }))))
  }
  const signer = (entity: string, role: string, fullName: string, orgId = ORG) => rls.runWithRlsBypass(() => prisma.erpLegalEntitySigner.create({ data: { organizationId: orgId, legalEntityId: entity, role, fullName, validFrom: new Date("2025-01-01T00:00:00Z") } }))
  const code = ({ status, body }: { status: number; body: { code?: string } }) => [status, body?.code]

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
    expressRoute = await import("@/app/api/v1/accounting/reports/express/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    openings = await import("@/app/api/v1/accounting/opening/route")
    bell = await import("@/app/api/v1/notifications/route")
    night = await import("@/lib/erp/express-check-night")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, NIGHT]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const id of [ORG, NIGHT]) for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${id}`, organizationId: id, email: `${who}@${id}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      for (const id of [ORG, NIGHT]) {
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : "main-night", code: "00-000001", name: "Əsas anbar" } })
        await prisma.product.create({ data: { organizationId: id, id: id === ORG ? "goods" : "goods-night", name: "LD Mal", unit: "ədəd", erpKind: "goods", price: 10 } })
        await (await import("@/lib/erp/chart-store")).ensureChart(id)
        // The goods have a cost from the first month of the books, so their balance has an entry.
        await prisma.erpPostingSettings.upsert({ where: { organizationId: id }, create: { organizationId: id, costFrom: new Date("2025-12-01T00:00:00Z") }, update: { costFrom: new Date("2025-12-01T00:00:00Z") } })
      }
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

  it("u4-D-7.12: the check is run by a press, says what it found of each question in the order of the groups, and is kept with its moment; it changes nothing in the books", async () => {
    as("accountant")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bring(entity, "2026-01-05", "5", "100")
    await invoice("sale", entity, buyer, "2026-01-12", "2", "150")
    await document("surplus", entity, "2026-01-20", "1", { post: false }, { price: "10" })
    const first = await look(entity, "2026-01")
    expect([first.express.run, first.express.settings, first.mayRun, first.mayNight]).toEqual([null, { skipped: [], nightly: false }, true, false])
    const books = () => rows(`SELECT (SELECT COUNT(*)::int FROM erp_postings WHERE "organizationId" = $1) AS postings, (SELECT COUNT(*)::int FROM erp_documents WHERE "organizationId" = $1) AS documents`, ORG)
    const before = await books()
    const { run } = good<{ express: ExpressPage }>(await press(entity, "2026-01")).express
    expect([run!.results.map((one) => one.key), run!.night, run!.authorName, run!.old, await books()]).toEqual([[...EXPRESS_KEYS], false, "accountant", false, before])
    expect(run!.results.find((one) => one.key === "drafts")).toMatchObject({ state: "look", count: 1, places: [{ kind: "surplus", date: "2026-01-20T12:00:00" }] })
    // Opened again, it is the same run; another month has none.
    expect([(await look(entity, "2026-01")).express.run, (await look(entity, "2026-02")).express.run]).toEqual([run, null])
    // «Показать настройки»: what is not wanted is not asked the next time.
    good(await settle({ skipped: ["drafts", "chart"] }))
    const again = good<{ express: ExpressPage }>(await press(entity, "2026-01")).express
    expect([again.run!.results.length, again.run!.results.some((one) => one.key === "drafts" || one.key === "chart"), again.run!.skipped, again.settings.skipped]).toEqual([EXPRESS_KEYS.length - 2, false, ["chart", "drafts"], ["chart", "drafts"]])
    good(await settle({ skipped: [] }))
    // Ten runs of a month are kept.
    for (let turn = 0; turn < 10; turn += 1) good(await press(entity, "2026-01"))
    expect(await rows(`SELECT COUNT(*)::int AS n FROM erp_express_runs WHERE "organizationId" = $1 AND "legalEntityId" = $2`, ORG, entity)).toEqual([{ n: 10 }])
    expect([code(await press(entity, "2099-01")), code(await press("nobody", "2026-01")), code(await settle({ skipped: ["everything"] }))]).toEqual([[409, "MONTH_AHEAD"], [404, "LEGAL_ENTITY_NOT_FOUND"], [400, "INVALID"]])
    as("viewer")
    expect([(await look(entity, "2026-01")).mayRun, (await press(entity, "2026-01")).status]).toEqual([false, 403])
    as("storekeeper")
    expect((await call(expressRoute.GET(req(`${EXPRESS}?organization=${entity}`)))).status).toBe(403)
    as("admin", OTHER)
    expect([(await call(expressRoute.GET(req(`${EXPRESS}?organization=${entity}`)))).status, (await press(entity, "2026-01")).status]).toEqual([404, 404])
  })

  it("u4-D-7.13: of the policy — is it there with its account, did it change within the year, do the rates agree with it, who signs", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bank(entity)
    await bring(entity, "2026-01-05", "20", "100")
    await invoice("sale", entity, buyer, "2026-01-12", "2", "150")
    const good_ = await asked(entity, "2026-01")
    expect([short(good_("policy")), short(good_("policyStable")), short(good_("policyVat"))]).toEqual([["fine", 0, null, ""], ["fine", 0, null, ""], ["fine", 0, null, ""]])
    expect([short(good_("signers")), good_("signers").places.map((one) => one.id)]).toEqual([["look", 2, null, "chief_accountant"], ["chief_accountant", "director"]])
    await signer(entity, "director", "LD Direktor")
    await signer(entity, "chief_accountant", "LD Mühasib")
    // In March: another policy that names no account of the VAT, a sale without VAT, and cash without a cashier.
    await rls.runWithRlsBypass(() => prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2026-03-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: null } }))
    const free = await document("sale", entity, "2026-03-12", "1", { priceMode: "on_top", counterpartyId: buyer.id, contractId: buyer.contract }, { price: "150", vatRate: "none" })
    await pay("cash_in", entity, buyer, "2026-03-14", "100")
    const found = await asked(entity, "2026-03")
    expect([short(found("policy")), short(found("policyStable")), found("policyStable").day]).toEqual([["look", 1, null, "account"], ["look", 1, null, ""], "2026-03-01"])
    expect([short(found("policyVat")), found("policyVat").places]).toEqual([["look", 1, null, "payer"], [expect.objectContaining({ kind: "sale", id: free.id, name: "LD Alıcı MMC" })]])
    expect([short(found("signers")), short((await asked(entity, "2026-02"))("policyStable")), short((await asked(entity, "2026-02"))("signers"))]).toEqual([["look", 1, null, "cashier"], ["fine", 0, null, ""], ["fine", 0, null, ""]])
    // An organization that pays no VAT is asked about the sales that have it.
    await rls.runWithRlsBypass(() => prisma.erpTaxSetting.updateMany({ where: { organizationId: ORG, legalEntityId: entity, page: "vat" }, data: { vatExempt: true } }))
    expect([short((await asked(entity, "2026-01"))("policyVat")), short((await asked(entity, "2026-03"))("policyVat"))]).toEqual([["look", 1, null, "exempt"], ["fine", 0, null, ""]])
  })

  it("u4-D-7.13: of the state of the books — the chart, the opening balances, the accounts to be closed, the sides of the balances and the pairs written by hand", async () => {
    as("chief")
    const entity = await firm(), supplier = await party(entity, "supplier", "LD Təchizatçı MMC"), other = await party(entity, "supplier", "LD Başqa MMC")
    await invoice("receipt", entity, supplier, "2026-01-05", "10", "100")
    await invoice("receipt", entity, other, "2026-01-06", "10", "100")
    const calm = await asked(entity, "2026-01")
    expect((["chart", "opening", "toClose", "sides", "pairs"] as const).map((key) => [key, ...short(calm(key))])).toEqual([["chart", "fine", 0, null, ""], ["opening", "fine", 0, null, "none"], ["toClose", "fine", 0, null, ""], ["sides", "fine", 0, null, ""], ["pairs", "fine", 0, null, ""]])
    // More is written off the debt by hand than there was: on the account the other supplier hides it, by the counterparty it is seen.
    await hand(entity, "2026-01-20", "531.01", "611.10", "1534", { debit: supplier.id })
    await hand(entity, "2026-01-21", "721.05", "533.01", "250")
    const found = await asked(entity, "2026-01")
    expect([short(found("sides")), found("sides").places]).toEqual([["look", 1, null, "supplier"], [expect.objectContaining({ kind: "account", id: "531.01", name: "LD Təchizatçı MMC", sum: "354.00" })]])
    expect([short(found("toClose")), found("toClose").places.map((one) => [one.id, one.sum])]).toEqual([["look", 1, "250.00", ""], [["721.05", "250.00"]]])
    expect(short(found("pairs"))).toEqual(["fine", 0, null, ""])
    // A revenue taken off against an expense: the pair is odd, and both accounts are left on the wrong side.
    await hand(entity, "2026-01-22", "601.01.1", "731.10", "40")
    const odd = await asked(entity, "2026-01")
    expect([short(odd("pairs")), odd("pairs").places.map((one) => [one.kind, one.name, one.sum])]).toEqual([["look", 1, null, ""], [["operation", "601.01.1 → 731.10", "40.00"]]])
    expect(odd("sides").places.map((one) => one.id)).toEqual(["531.01", "731.10", "601.01.1"])
    // The closing written by hand, against the result of the year, is what is expected of it.
    await hand(entity, "2026-01-31", "801", "721.05", "250")
    const closed = await asked(entity, "2026-01")
    expect([closed("toClose").state, closed("pairs").count]).toEqual(["fine", 1])
    // The day of the balances is chosen, and nobody has signed them beside the previous program.
    const begins = await firm()
    good(await call(openings.PUT(req(`${ACCOUNTING}/opening`, "PUT", { legalEntityId: begins, openingOn: "2025-12-31" }))))
    expect(short((await asked(begins, "2026-01"))("opening"))).toEqual(["look", 1, null, "unsigned"])
  })

  it("u4-D-7.15: what the CRM has for paid of an invoice is compared with what its sales have paid here", async () => {
    as("chief")
    const entity = await firm(), buyer = await party(entity, "customer", "LD Alıcı MMC")
    await bank(entity)
    await bring(entity, "2026-01-05", "50", "100")
    const billed = async (paidAmount = 0) => {
      const id = `invoice-${++nth}`
      await rls.runWithRlsBypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: `INV-${id}`, title: "Hesab", status: "sent", currency: "AZN", companyId: buyer.id, includeVat: true, taxRate: 0.18, subtotal: 1000, taxAmount: 180, totalAmount: 1180, balanceDue: 1180 - paidAmount, paidAmount, issueDate: new Date("2026-01-08T00:00:00Z") } }))
      return id
    }
    const sell = (invoiceId: string, day: string) => document("sale", entity, day, "10", { priceMode: "on_top", counterpartyId: buyer.id, contractId: buyer.contract, invoiceId }, { price: "100", vatRate: "18" })
    // No sale by an invoice yet: there is nothing to compare.
    expect(short((await asked(entity, "2026-01"))("invoices"))).toEqual(["fine", 0, null, "none"])
    // Paid in the books by the invoice: the CRM wrote the same payment itself. The second one came ahead and the sale took it.
    const one = await billed(), two = await billed()
    await sell(one, "2026-01-10")
    await pay("bank_in", entity, buyer, "2026-01-15", "500", { invoiceId: one })
    await pay("bank_in", entity, buyer, "2026-01-16", "700", { invoiceId: two, lines: [{ amount: "700", contractId: buyer.contract, vatRate: "18", vatKind: "vat18", repay: "none" }] })
    expect(short((await asked(entity, "2026-01"))("invoices"))).toEqual(["fine", 0, null, ""])
    await sell(two, "2026-01-20")
    expect(short((await asked(entity, "2026-01"))("invoices"))).toEqual(["fine", 0, null, ""])
    // The field of the CRM is changed past the books: which invoice, and by how much.
    await rls.runWithRlsBypass(() => prisma.invoice.update({ where: { id: one }, data: { paidAmount: 620 } }))
    const found = (await asked(entity, "2026-01"))("invoices")
    expect([short(found), found.places]).toEqual([["look", 1, "120.00", "crm"], [expect.objectContaining({ kind: "invoice", id: one, number: `INV-${one}`, name: "LD Alıcı MMC", sum: "120.00" })]])
    await rls.runWithRlsBypass(() => prisma.invoice.update({ where: { id: one }, data: { paidAmount: 400 } }))
    expect(short((await asked(entity, "2026-01"))("invoices"))).toEqual(["look", 1, "100.00", "books"])
  })

  it("u4-D-7.14: at night the same check runs by itself once, tells the chief accountant of what is new, and a night that did not come is told of in the morning", async () => {
    const entity = await firm(NIGHT)
    const goods = (day: string, quantity: string, price: string, post: boolean) => document("surplus", entity, day, quantity, { post, warehouseId: "main-night" }, { itemId: "goods-night", price })
    as("chief", NIGHT)
    await goods("2026-11-05", "5", "100", true)
    for (const role of ["director", "chief_accountant"]) await signer(entity, role, "LD", NIGHT)
    await goods("2026-11-20", "1", "10", false)
    as("accountant", NIGHT)
    expect(code(await settle({ nightly: true }))).toEqual([403, "FORBIDDEN"])
    as("chief", NIGHT)
    good(await settle({ nightly: true }))
    /** By the clock of Baku. */
    const baku = (text: string) => new Date(`${text}:00+04:00`)
    const addedAt = (id: string, at: string) => rls.runWithRlsBypass(() => prisma.erpLegalEntity.update({ where: { organizationId_id: { organizationId: NIGHT, id } }, data: { createdAt: baku(at) } }))
    await addedAt(entity, "2026-11-01T09:00")
    await rls.runWithRlsBypass(() => prisma.erpExpressSetting.updateMany({ where: { organizationId: NIGHT }, data: { nightlySince: baku("2026-12-04T18:00") } }))
    const told = async (who: string) => {
      as(who, NIGHT)
      const { notifications } = good<{ notifications: { entityType: string; entityId: string; title: string; message: string; url: string }[] }>(await call(bell.GET(req("http://localhost:3000/api/v1/notifications"))))
      return notifications.filter((one) => one.entityType === "erp_express_check" && one.entityId.startsWith(`${entity}:`))
    }
    const mine = async (at: string) => { await rls.runWithRlsBypass(() => night.runExpressNights(baku(at))); return rows<{ night: boolean; month: string }>(`SELECT night, to_char(month, 'YYYY-MM') AS month FROM erp_express_runs WHERE "organizationId" = $1 AND "legalEntityId" = $2 ORDER BY "createdAt"`, NIGHT, entity) }
    // Not at this hour; then in the night, once; till the 20th it is the month that is over.
    expect(await mine("2026-12-05T02:10")).toEqual([])
    expect(await mine("2026-12-05T03:10")).toEqual([{ night: true, month: "2026-11" }])
    expect(await mine("2026-12-05T03:20")).toHaveLength(1)
    const [first, ...none] = await told("chief")
    expect([none, first.url, first.message.includes("LD TEST"), await told("accountant"), await told("admin")]).toEqual([[], `/accounting/reports/express?organization=${entity}&month=2026-11`, true, [], []])
    expect(first.title).toBe("Uçotun yoxlanması: baxmaq lazımdır")
    // The same is found the next night: nothing new to tell. Then something else is.
    await mine("2026-12-06T03:10")
    expect(await told("chief")).toHaveLength(1)
    as("chief", NIGHT)
    await hand(entity, "2026-11-25", "601.01.1", "731.10", "40")
    await mine("2026-12-07T04:00")
    expect(await told("chief")).toHaveLength(2)
    expect((await look(entity, "2026-11")).express.run).toMatchObject({ night: true, authorName: "", at: "2026-12-07T04:00:00" })
    // No run for more than a day: in the morning it is said, once a day.
    await mine("2026-12-07T10:00")
    expect(await told("chief")).toHaveLength(2)
    await mine("2026-12-08T10:00")
    await mine("2026-12-08T10:10")
    // An organization added this morning has missed no night: its first one is still ahead.
    const added = await firm(NIGHT)
    const ofAdded = () => rows<{ n: number }>(`SELECT COUNT(*)::int AS n FROM notifications WHERE "organizationId" = $1 AND "entityId" LIKE $2`, NIGHT, `${added}:%`)
    await addedAt(added, "2026-12-08T09:30")
    await mine("2026-12-08T11:00")
    expect(await ofAdded()).toEqual([{ n: 0 }])
    await addedAt(added, "2026-12-06T09:30")
    await mine("2026-12-08T11:10")
    expect(await ofAdded()).toEqual([{ n: 1 }])
    const [last] = await told("chief")
    expect([await told("chief"), last.title, last.message.includes("7 dekabr")]).toEqual([expect.objectContaining({ length: 3 }), "Gecə yoxlaması keçmədi", true])
    as("chief", NIGHT)
    good(await settle({ nightly: false }))
    expect(await mine("2026-12-09T03:10")).toHaveLength(3)
  })
})

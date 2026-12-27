/**
 * The bank's statement in «Accounting» on a real Postgres (ERP card 034a; rules D-37a–D-37g): a file is loaded by the real route, its lines are
 * offered as payments, and what a person confirms is posted by the same writer as a payment typed by hand. The application
 * connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { LineAnswer, LineOffer, LineResult, StatementLineCard, StatementStart, StatementView } from "@/lib/erp/statement-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_stmt_${process.pid}_${Date.now()}`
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
const ORG = "erp-stmt-tenant"
const OTHER = "erp-stmt-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_vat_offset_lines", "erp_opening_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_payment_lines", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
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



interface Doc { id: string; number: string; date: string; updatedAt: string; contractId: string }
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null }

describe.skipIf(!databaseUrl)("the statement of the bank on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let one!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
  let state!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let fresh!: typeof import("@/app/api/v1/accounting/payments/new/route")
  let statements!: typeof import("@/app/api/v1/accounting/statements/route")
  let writing!: typeof import("@/app/api/v1/accounting/statements/write/route")
  let lineRoute!: typeof import("@/app/api/v1/accounting/statements/lines/[id]/route")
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


  let count = 0
  const party = async (name: string, more: object = {}) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name, ...more } }))
    return id
  }
  const contract = async (kind: "supplier" | "customer" | "other", counterpartyId: string, more: object = {}) =>
    good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId, number: `${++count}`, ...more })))).contract.id
  /** A posted receipt or sale for a sum with VAT 18 % inside: 1 180,00 is 1 000,00 of goods and 180,00 of VAT. */
  const invoice = async (kind: "receipt" | "sale", counterpartyId: string, contractId: string, total: string, date: string) => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "in_sum", counterpartyId, contractId, date, post: true, lines: [{ itemId: "goods", quantity: "1", price: total, vatRate: "18" }],
  }), ctx({ kind })))).document

  const send = (kind: MoneyKind | string, body: object) => call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", { legalEntityId: "ld", ...(kind.startsWith("bank") ? { bankAccountId: "kb" } : {}), ...body }), ctx({ kind })))
  const paid = async (kind: MoneyKind, body: object) => good<{ payment: PaymentCard }>(await send(kind, { post: true, ...body })).payment
  const line = (amount: string, contractId: string | null, more: Partial<Line> = {}): Line => ({ amount, contractId, vatRate: "18", vatKind: "vat18", ...more })
  const read = async (kind: MoneyKind, id: string) => good<{ payment: PaymentCard }>(await call(one.GET(req(`${ACCOUNTING}/payments/${kind}/${id}`), ctx({ kind, id })))).payment
  const press = (card: PaymentCard, action: string, key?: string) => call(state.POST(req(`${ACCOUNTING}/payments/${card.kind}/${card.id}/state`, "POST", { action, ...(key ? { key } : {}) }), ctx({ kind: card.kind, id: card.id })))
  const money = async () => Object.fromEntries((await rows<{ place: string; amount: string }>(`SELECT "bankAccountId" AS place, amount::text FROM erp_cash_balances WHERE "legalEntityId" = 'ld'`)).map((row) => [row.place || "cash", row.amount]))
  const refusal = async (answer: Promise<{ status: number; body: { code: string } }>) => { const { status, body } = await answer; return [status, body.code] }

  interface Move { way: "in" | "out"; sum: string; name?: string; voen?: string; account?: string; text?: string; no?: string }
  const OURS = "AZ00KB"
  const dmy = (day: string) => day.split("-").reverse().join(".")
  /** The file a bank gives an accounting program. */
  const exchange = (day: string, moves: readonly Move[], more: { account?: string; opening?: string; closing?: string; from?: string } = {}) => {
    const ours = more.account ?? OURS
    return ["1CClientBankExchange", "СекцияРасчСчет", `РасчСчет=${ours}`, `ДатаНачала=${dmy(more.from ?? day)}`, `ДатаКонца=${dmy(day)}`, ...(more.opening ? [`НачальныйОстаток=${more.opening}`] : []), ...(more.closing ? [`КонечныйОстаток=${more.closing}`] : []), "КонецРасчСчет",
      ...moves.flatMap((one, index) => {
        const side = one.way === "in" ? "Плательщик" : "Получатель", other = one.way === "in" ? "Получатель" : "Плательщик"
        return [`СекцияДокумент=Платежное поручение`, `Номер=${one.no ?? `${day}-${index}`}`, `Дата=${dmy(day)}`, `Сумма=${one.sum}`, `${other}Счет=${ours}`, `${side}Счет=${one.account ?? ""}`, `${side}1=${one.name ?? ""}`, `${side}ИНН=${one.voen ?? ""}`, `${one.way === "in" ? "ДатаПоступило" : "ДатаСписано"}=${dmy(day)}`, `НазначениеПлатежа=${one.text ?? ""}`, "КонецДокумента"]
      }), "КонецФайла"].join("\r\n")
  }
  const upload = (text: string, name = "kapital.txt", more: Record<string, string> = {}) => {
    const form = new FormData()
    form.set("file", new File([new Uint8Array(Buffer.from(text))], name))
    for (const [key, value] of Object.entries(more)) form.set(key, value)
    return call(statements.POST(new NextRequest(`${ACCOUNTING}/statements`, { method: "POST", body: form })))
  }
  const view = async (statement = "") => good<StatementView & { mayWrite: boolean }>(await call(statements.GET(req(`${ACCOUNTING}/statements${statement ? `?statement=${statement}` : ""}`))))
  const load = async (text: string) => { const done = good<{ kind: string; statementId: string; lines: number; added: number }>(await upload(text)); return { ...done, view: await view(done.statementId) } }
  /** The line of a sum, the way the page shows it. */
  const of = (shown: StatementView, sum: string): StatementLineCard => shown.lines.find((one) => one.amount === sum)!
  const answerOf = (one: StatementLineCard, more: Partial<LineAnswer> = {}): LineAnswer => ({ lineId: one.id, operation: one.offer!.operation, counterpartyId: one.offer!.counterpartyId, otherBankAccountId: one.offer!.otherBankAccountId, lines: one.offer!.lines, vatKind: "vat18", ...more })
  const write = (lines: readonly LineAnswer[]) => call(writing.POST(req(`${ACCOUNTING}/statements/write`, "POST", { lines })))
  const written = async (lines: readonly LineAnswer[]) => good<{ results: LineResult[] }>(await write(lines)).results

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
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    one = await import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
    state = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    fresh = await import("@/app/api/v1/accounting/payments/new/route")
    statements = await import("@/app/api/v1/accounting/statements/route")
    writing = await import("@/app/api/v1/accounting/statements/write/route")
    lineRoute = await import("@/app/api/v1/accounting/statements/lines/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      for (const [id, accountKind, currency] of [["kb", "settlement", "AZN"], ["vat", "vat_deposit", "AZN"], ["usd", "settlement", "USD"]]) await prisma.bankAccount.create({ data: { organizationId: ORG, id, legalEntityId: "ld", accountKind, accountName: id, bankName: "Kapital Bank", accountNumber: `AZ00${id}`, currency } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    // Goods to sell from: the sales below take one each.
    as("admin")
    const first = await party("Anbar"), deal = await contract("supplier", first)
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", counterpartyId: first, contractId: deal, date: "2026-01-05T10:00:00", post: true, lines: [{ itemId: "goods", quantity: "1000", price: "1", vatRate: "none" }] }), ctx({ kind: "receipt" }))))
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

  it("u3-D-37a: the bank's file is loaded, its account is known by the number in it; somebody else's account and a PDF are not taken", async () => {
    as("accountant")
    const day = "2026-02-02"
    const done = await load(exchange(day, [{ way: "in", sum: "10.50", name: "Kimsə" }, { way: "out", sum: "4.50", text: "Xidmət haqqı" }], { opening: "100.00", closing: "106.00" }))
    expect([done.kind, done.lines, done.added, done.view.statement?.bankAccountId, done.view.lines.map((one) => [one.direction, one.amount, one.state])]).toEqual(["imported", 2, 2, "kb", [["in", "10.50", "offer"], ["out", "4.50", "offer"]]])
    expect(done.view.accounts.find((one) => one.id === "kb")!.days).toEqual([])
    // The account of another company, a PDF and an empty press.
    const before = (await rows<{ n: string }>(`SELECT COUNT(*)::text AS n FROM bank_statements`))[0].n
    const other = await upload(exchange(day, [{ way: "in", sum: "1.00" }], { account: "AZ99OTHER" }))
    expect([other.status, other.body.code, other.body.account]).toEqual([409, "STATEMENT_OTHER_ACCOUNT", "AZ99OTHER"])
    expect(await refusal(upload("%PDF-1.7", "cixaris.pdf"))).toEqual([400, "FILE_PDF"])
    expect(await refusal(upload(exchange(day, [{ way: "in", sum: "1.00" }]), "a.txt", { account: "usd" }))).toEqual([404, "BANK_ACCOUNT_NOT_FOUND"])
    // A table names no account: with two of ours a person says whose it is, and the same file is read.
    const table = "Tarix;Mədaxil;Məxaric;Kontragent;Təyinat\n03.02.2026;77,70;;Kimsə;ödəniş\n"
    expect(good<{ kind: string }>(await upload(table, "cixaris.csv"))).toEqual({ kind: "account" })
    expect(good<{ kind: string; added: number }>(await upload(table, "cixaris.csv", { account: "kb" }))).toMatchObject({ kind: "imported", added: 1 })
    expect((await rows<{ n: string }>(`SELECT COUNT(*)::text AS n FROM bank_statements`))[0].n).toBe(String(Number(before) + 1))
    // Whoever does not pay looks and loads nothing; who does not see the money sees nothing here.
    as("viewer")
    expect((await view(done.statementId)).mayWrite).toBe(false)
    expect((await upload(exchange(day, [{ way: "in", sum: "2.00" }]))).status).toBe(403)
    as("storekeeper")
    expect((await call(statements.GET(req(`${ACCOUNTING}/statements`)))).status).toBe(403)
    as("admin", OTHER)
    expect(await refusal(call(statements.GET(req(`${ACCOUNTING}/statements?statement=${done.statementId}`))))).toEqual([404, "STATEMENT_NOT_FOUND"])
  })

  it("u3-D-37v: a line is offered as what it is — by the VÖEN, the account, the name; the invoice the bank names, the only one of the sum, or a question", async () => {
    as("accountant")
    const east = await party("Mağaza Şərq MMC", { voen: "1700000011" }), cafe = await party("Kafe Nar MMC"), coffee = await party("Kofe İdxal MMC", { bankAccount: "AZ11KOFE" }), bravo = await party("Market Bravo MMC"), bank = await party("Kapital Bank ASC")
    const [eastDeal, cafeDeal, bravoDeal] = [await contract("customer", east), await contract("customer", cafe), await contract("customer", bravo)], coffeeDeal = await contract("supplier", coffee)
    const first = await invoice("sale", east, eastDeal, "2360", "2026-02-03T10:00:00"), second = await invoice("sale", east, eastDeal, "1180", "2026-02-04T10:00:00")
    const nar = await invoice("sale", cafe, cafeDeal, "590", "2026-02-04T10:00:00"), came = await invoice("receipt", coffee, coffeeDeal, "11800", "2026-02-04T10:00:00")
    const twins = [await invoice("sale", bravo, bravoDeal, "354", "2026-02-03T10:00:00"), await invoice("sale", bravo, bravoDeal, "354", "2026-02-05T10:00:00")]
    const { view: shown } = await load(exchange("2026-02-10", [
      { way: "in", sum: "1000.00", name: "MSMMC", voen: "1700000011", text: `Mal ucun, ${second.number}` }, { way: "in", sum: "590.00", name: "KAFE NAR MMC", text: "odenis" }, { way: "out", sum: "11800.00", name: "K.I.", account: "AZ11 KOFE" },
      { way: "in", sum: "354.00", name: "Market Bravo" }, { way: "in", sum: "80.00", name: "MEMMEDOV ELVIN" }, { way: "out", sum: "4.40", name: "Kapital Bank ASC", text: "Komissiya" }, { way: "out", sum: "300.00", name: "LD TEST MMC", account: "AZ00vat" }, { way: "in", sum: "5000.00", name: "Mağaza Şərq" },
    ]))
    const told = (sum: string) => { const { operation, counterpartyId, by, aim, documentIds, ask, otherBankAccountId } = of(shown, sum).offer!; return [operation, counterpartyId ?? otherBankAccountId, by, aim, documentIds, ask] }
    expect(told("1000.00")).toEqual(["customer_payment", east, "taxId", "named", [second.id], null])
    expect(told("590.00")).toEqual(["customer_payment", cafe, "name", "sum", [nar.id], null])
    expect(told("11800.00")).toEqual(["supplier_payment", coffee, "account", "sum", [came.id], null])
    expect(told("354.00")).toEqual(["customer_payment", bravo, "name", "several", [], "which"])
    expect(of(shown, "354.00").offer!.invoices.map((one) => one.documentId)).toEqual(twins.map((one) => one.id))
    expect(told("80.00")).toEqual(["customer_payment", null, null, null, [], "who"])
    expect(told("4.40")).toEqual(["bank_fee", bank, "name", null, [], null])
    expect(told("300.00")).toEqual(["own_transfer", "vat", null, null, [], null])
    // More than one invoice and no word of the bank: the oldest debt first, and what is over is an advance.
    expect([told("5000.00").slice(3, 5), of(shown, "5000.00").offer!.lines]).toEqual([["oldest", []], [{ contractId: eastDeal, amount: "5000.00", repay: "auto", settlementDocumentId: null }]])
    // A person names the payer: the line is offered again.
    const again = good<{ offer: LineOffer }>(await call(lineRoute.GET(req(`${ACCOUNTING}/statements/lines/${of(shown, "80.00").id}?counterparty=${cafe}`), ctx({ id: of(shown, "80.00").id })))).offer
    expect([again.counterpartyId, again.aim, again.ask]).toEqual([cafe, "oldest", null])
    // Nobody in the list is the one: a card is opened for the name the bank writes, with its VÖEN and account; pressed twice, there is one card.
    const { view: charged } = await load(exchange("2026-02-12", [{ way: "out", sum: "7.70", name: "Naxçıvan Bank ASC", voen: "1400057421", account: "AZ77NAXC", text: "Xidmət haqqı" }]))
    const feeOf = of(charged, "7.70"), add = (name: string) => call(lineRoute.POST(req(`${ACCOUNTING}/statements/lines/${feeOf.id}`, "POST", { name }), ctx({ id: feeOf.id })))
    expect([feeOf.party, feeOf.offer!.ask]).toEqual(["Naxçıvan Bank ASC", "who"])
    const opened = good<{ offer: LineOffer }>(await add(feeOf.party)).offer
    expect(good<{ offer: LineOffer }>(await add(feeOf.party)).offer.counterpartyId).toBe(opened.counterpartyId)
    expect(await rows(`SELECT name, voen, "bankAccount" FROM companies WHERE id = $1`, opened.counterpartyId)).toEqual([{ name: "Naxçıvan Bank ASC", voen: "1400057421", bankAccount: "AZ77NAXC" }])
    as("viewer")
    expect((await add("Başqa MMC")).status).toBe(403)
    as("admin", OTHER)
    expect((await add("Başqa MMC")).status).toBe(404)
    as("accountant")
    // «Вид оплаты» is not said by the program: without it the line is refused and nothing is written.
    const [silent] = await written([answerOf(of(shown, "590.00"), { vatKind: null })])
    expect([silent.payment, silent.code, silent.field]).toEqual([null, "PAYMENT_FIELD", "vatKind"])
    // Written once, the payer without a VÖEN and an account is known by the way the bank writes him.
    await written([{ ...answerOf(of(shown, "80.00")), counterpartyId: cafe, lines: again.lines, vatKind: "exempt" }])
    const next = await load(exchange("2026-02-11", [{ way: "in", sum: "81.00", name: "MEMMEDOV ELVIN" }]))
    expect([of(next.view, "81.00").offer!.counterpartyId, of(next.view, "81.00").offer!.by]).toEqual([cafe, "before"])
    expect(first.id).toBeTruthy()
  })

  it("u3-D-37b: a line is one payment — the same file, days that meet, two presses at once and a payment typed by hand make no second one", async () => {
    as("accountant")
    const buyer = await party("Gilavar Ticarət MMC"), deal = await contract("customer", buyer)
    const sold = await invoice("sale", buyer, deal, "708", "2026-03-02T10:00:00")
    const day = [{ way: "in", sum: "708.00", name: "Gilavar Ticarət", no: "A1" }, { way: "in", sum: "50.00", name: "Gilavar Ticarət", no: "A2" }] as const
    const once = await load(exchange("2026-03-05", day)), twice = await load(exchange("2026-03-05", day))
    expect([once.added, twice.added, twice.view.lines.filter((one) => one.day === "2026-03-05").length]).toEqual([2, 0, 2])
    const wide = await load(exchange("2026-03-06", [{ way: "in", sum: "20.00", name: "Gilavar Ticarət", no: "A3" }], { from: "2026-03-05" }))
    expect(wide.view.lines.map((one) => one.amount).sort()).toEqual(["20.00", "50.00", "708.00"])
    // Two people press at once.
    const both = await Promise.all([write([answerOf(of(wide.view, "708.00"))]), write([answerOf(of(wide.view, "708.00"))])])
    const results = both.map((one) => good<{ results: LineResult[] }>(one).results[0])
    expect([results.filter((one) => one.payment).length, results.find((one) => !one.payment)?.code]).toEqual([1, "STATEMENT_LINE_TAKEN"])
    const payment = results.find((one) => one.payment)!.payment!
    expect((await rows<{ n: string }>(`SELECT COUNT(*)::text AS n FROM erp_documents WHERE "counterpartyId" = $1 AND kind = 'bank_in'`, buyer))[0].n).toBe("1")
    expect(of(await view(wide.statementId), "708.00")).toMatchObject({ state: "done", payment: { id: payment.id } })
    // Typed by hand a day before the bank told: offered to be tied, and tied it is the bank's.
    const typed = await paid("bank_in", { operation: "customer_payment", counterpartyId: buyer, date: "2026-03-04T12:00:00", lines: [line("50", deal, { repay: "none" })] })
    const same = of(await view(wide.statementId), "50.00")
    expect([same.state, same.payment?.id]).toEqual(["same", typed.id])
    good(await call(lineRoute.PATCH(req(`${ACCOUNTING}/statements/lines/${same.id}`, "PATCH", { payment: typed.id }), ctx({ id: same.id }))))
    expect([of(await view(wide.statementId), "50.00").state, (await read("bank_in", typed.id)).bankConfirmed, (await read("bank_in", typed.id)).statementLineId]).toEqual(["done", true, same.id])
    expect(await refusal(call(lineRoute.PATCH(req(`${ACCOUNTING}/statements/lines/${of(wide.view, "20.00").id}`, "PATCH", { payment: typed.id }), ctx({ id: of(wide.view, "20.00").id }))))).toEqual([409, "STATEMENT_LINE_DIFFERS"])
    // Marked for deletion, a payment lets its line go; another takes it, and the first comes back without it.
    const card = await read("bank_in", payment.id)
    good(await press(card, "mark"))
    const free = of(await view(wide.statementId), "708.00")
    expect([free.state, free.offer?.documentIds]).toEqual(["offer", [sold.id]])
    const [fresher] = await written([answerOf(free)])
    good(await press(card, "unmark"))
    expect([(await read("bank_in", card.id)).statementLineId, (await read("bank_in", fresher.payment!.id)).statementLineId]).toEqual([null, free.id])
    // «Finance» keeps a statement while a payment of the books holds its line.
    const { deleteStatement } = await import("@/lib/finance/bank-statement/store")
    await expect(rls.runWithTenant(ORG, () => deleteStatement(ORG, null, once.statementId))).rejects.toMatchObject({ code: "STATEMENT_DECIDED" })
  })

  it("u3-D-37g: nothing is in the books until it is confirmed; confirmed, it is the payment a person would have typed, and the end of the day is held against the bank's", async () => {
    as("accountant")
    const buyer = await party("Səhənd MMC"), deal = await contract("customer", buyer), seller = await party("Qablaşdırma Servis MMC"), supply = await contract("supplier", seller)
    const sold = await invoice("sale", buyer, deal, "1180", "2026-04-01T10:00:00"), bought = await invoice("receipt", seller, supply, "590", "2026-04-01T10:00:00")
    const stood = await money(), at = Number(stood.kb ?? 0)
    const closing = (at + 1180 - 590).toFixed(2)
    const { statementId, view: shown } = await load(exchange("2026-04-02", [{ way: "in", sum: "1180.00", name: "Səhənd MMC", no: "77", text: "Hesab üzrə ödəniş" }, { way: "out", sum: "590.00", name: "Qablaşdırma Servis", no: "78" }], { opening: at.toFixed(2), closing }))
    // The other statements of these tests stand on later and earlier days: what is asked here is this one's figures.
    expect([await money(), shown.statement!.check!.came, shown.statement!.check!.went, shown.statement!.check!.closing]).toEqual([stood, "1180.00", "590.00", closing])
    const lines = [of(shown, "1180.00"), of(shown, "590.00")]
    const results = await written([answerOf(lines[0], { vatDue: true }), answerOf(lines[1], { counterpartyId: "nobody" })])
    // One is refused by its own reason and does not hold the other.
    expect(results.map((one) => [Boolean(one.payment), one.code])).toEqual([[true, undefined], [false, "COUNTERPARTY_NOT_FOUND"]])
    const card = await read("bank_in", results[0].payment!.id)
    expect(card).toMatchObject({ state: "posted", operation: "customer_payment", amount: "1180.00", date: "2026-04-02T23:59:00", paperNumber: "77", paperDate: "2026-04-02", purpose: "Hesab üzrə ödəniş", bankConfirmed: true, vatDue: true, counterpartyId: buyer })
    expect(card.repaid.map((one) => [one.documentId, one.debtKind, one.amount])).toEqual([[sold.id, "debt", "-1180.00"]])
    // The books of it and of the same payment typed by hand are the same.
    const facts = (id: string) => rows<{ kind: string; amount: string }>(`SELECT kind, SUM(amount)::text AS amount FROM erp_facts WHERE "documentId" = $1 GROUP BY 1 ORDER BY 1`, id)
    const byBank = await facts(card.id)
    good(await press(card, "mark"))
    const byHand = await paid("bank_in", { operation: "customer_payment", counterpartyId: buyer, date: "2026-04-02T23:59:00", vatDue: true, lines: [line("1180", deal, { repay: "document", settlementDocumentId: sold.id })] })
    expect(await facts(byHand.id)).toEqual(byBank)
    good(await press(byHand, "mark"))
    await written([answerOf(of(await view(statementId), "1180.00")), answerOf(of(await view(statementId), "590.00"))])
    expect((await money()).kb).toBe(closing)
    const after = await view(statementId)
    expect(after.lines.filter((one) => one.day === "2026-04-02").map((one) => one.state)).toEqual(["done", "done"])
    // The books and the bank meet to the kopeck, or the difference is named.
    const { books, waiting, differs } = after.statement!.check!
    expect(Number(differs)).toBeCloseTo(Number(closing) - Number(books) - Number(waiting), 2)
    expect(bought.id).toBeTruthy()
  })

  it("u3-D-37b: a payment made from a line keeps it while it is the same movement; the form opens with what the bank wrote", async () => {
    as("accountant")
    const { view: shown } = await load(exchange("2026-05-05", [{ way: "out", sum: "250.00", name: "Dövlət Vergi Xidməti", no: "V1", text: "Vergi" }]))
    const waits = of(shown, "250.00")
    const start = good<{ line: StatementStart }>(await call(fresh.GET(req(`${ACCOUNTING}/payments/new?line=${waits.id}`)))).line
    expect(start).toMatchObject({ id: waits.id, kind: "bank_out", bankAccountId: "kb", amount: "250.00", date: "2026-05-05T23:59:00", paperNumber: "V1", purpose: "Vergi" })
    // The sum of the bank is not another one.
    expect(await refusal(send("bank_out", { operation: "tax", amount: "240", date: start.date, statementLineId: waits.id, post: true, costAccount: "521.10" }))).toEqual([409, "STATEMENT_LINE_DIFFERS"])
    const card = await paid("bank_out", { operation: "tax", amount: "250", date: start.date, statementLineId: waits.id, bankConfirmed: true, costAccount: "521.10" })
    expect(card.statementLineId).toBe(waits.id)
    expect(await refusal(call(fresh.GET(req(`${ACCOUNTING}/payments/new?line=${waits.id}`))))).toEqual([409, "STATEMENT_LINE_TAKEN"])
    const corrected = (amount: string) => call(one.PATCH(req(`${ACCOUNTING}/payments/bank_out/${card.id}`, "PATCH", { legalEntityId: "ld", operation: "tax", date: card.date, bankAccountId: "kb", amount, costAccount: "521.10" }), ctx({ kind: "bank_out", id: card.id })))
    expect(good<{ payment: PaymentCard }>(await corrected("250")).payment.statementLineId).toBe(waits.id)
    expect(good<{ payment: PaymentCard }>(await corrected("249")).payment.statementLineId).toBeNull()
  })
})

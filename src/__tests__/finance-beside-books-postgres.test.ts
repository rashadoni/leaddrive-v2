/**
 * «Finance» beside «Accounting» on a real Postgres (owner 2026-12-27: «разведи „Финансы“ с „Бухгалтерией“»): a company that has both. The
 * books are written by their own routes — receipts, payments, the bank's statement — and «Finance» is read by its own: the
 * same money is counted once, a line of the statement is answered in one place, and a bill the books have taken is paid
 * there and owes what is left there. The application connects as a role without SUPERUSER and BYPASSRLS; the tables of the
 * books are made by their migrations, with every trigger.
 *
 * CI runs it in «Finance open items database gate», where a missing URL is a failure.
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
import type { LineAnswer, LineResult, StatementLineCard, StatementView } from "@/lib/erp/statement-store"

const databaseUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!databaseUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `fin_books_${process.pid}_${Date.now()}`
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
const ORG = "fin-books-tenant"
const OTHER = "fin-books-other"
/** «Finance» alone. */
const PLAIN = "fin-books-plain"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_opening_lines",
  "erp_vat_offset_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_payment_lines", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit",
  "20270409090000_erp_opening_balances",
]



interface Doc { id: string; number: string; date: string; updatedAt: string; contractId: string }
interface Line { contractId?: string | null; amount: string; vatRate?: string; vatKind?: string | null; vatAmount?: string; repay?: string; settlementDocumentId?: string | null }

describe.skipIf(!databaseUrl)("«Finance» beside the books on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let state!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let statements!: typeof import("@/app/api/v1/accounting/statements/route")
  let writing!: typeof import("@/app/api/v1/accounting/statements/write/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let door!: typeof import("@/lib/invoices/books-link")
  let finance!: {
    bank: typeof import("@/app/api/finance/bank/route"); line: typeof import("@/app/api/finance/bank/lines/[id]/route"); statements: typeof import("@/app/api/finance/bank/statements/route"); statement: typeof import("@/app/api/finance/bank/statements/[id]/route")
    money: typeof import("@/app/api/finance/money/route"); pay: typeof import("@/app/api/finance/pay/route"); payments: typeof import("@/app/api/finance/pay/[id]/payments/route"); panel: typeof import("@/app/api/finance/panel/route")
  }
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
  const press = (card: PaymentCard, action: string, key?: string) => call(state.POST(req(`${ACCOUNTING}/payments/${card.kind}/${card.id}/state`, "POST", { action, ...(key ? { key } : {}) }), ctx({ kind: card.kind, id: card.id })))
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
    state = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    statements = await import("@/app/api/v1/accounting/statements/route")
    writing = await import("@/app/api/v1/accounting/statements/write/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    door = await import("@/lib/invoices/books-link")
    finance = {
      bank: await import("@/app/api/finance/bank/route"), line: await import("@/app/api/finance/bank/lines/[id]/route"), statements: await import("@/app/api/finance/bank/statements/route"), statement: await import("@/app/api/finance/bank/statements/[id]/route"),
      money: await import("@/app/api/finance/money/route"), pay: await import("@/app/api/finance/pay/route"), payments: await import("@/app/api/finance/pay/[id]/payments/route"), panel: await import("@/app/api/finance/panel/route"),
    }
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.create({ data: { id: PLAIN, name: PLAIN, slug: PLAIN, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: false, warehouse: false } } })
      await prisma.user.create({ data: { id: `admin-${PLAIN}`, organizationId: PLAIN, email: `admin@${PLAIN}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, finance: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "rent", name: "Ofis icarəsi", unit: "ay", erpKind: "services", price: 0 } })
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

  // «Финансы»

  const FINANCE = "http://localhost:3000/api/finance"
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Json = Record<string, any>
  const bank = async () => good<Json>(await call(finance.bank.GET(req(`${FINANCE}/bank?view=todo`))))
  const answer = (id: string, decision: object) => call(finance.line.POST(req(`${FINANCE}/bank/lines/${id}`, "POST", decision), ctx({ id })))
  const feed = async (query: string) => good<Json>(await call(finance.money.GET(req(`${FINANCE}/money?${query}`))))
  const pays = async () => good<Json>(await call(finance.pay.GET(req(`${FINANCE}/pay?paid=all`))))
  const payRow = async (id: string) => (await pays()).rows.find((row: Json) => row.key === `bill-${id}`)
  const payHere = (id: string, amount: string | null = null) => call(finance.payments.POST(req(`${FINANCE}/pay/bill-${id}/payments`, "POST", { amount, place: "kb", date: "2026-05-20" }), ctx({ id: `bill-${id}` })))
  const panel = async () => good<Json>(await call(finance.panel.GET(req(`${FINANCE}/panel`))))
  const lineIn = async (purpose: string): Promise<{ id: string; status: string }> => (await rls.runWithTenant(ORG, () => prisma.bankStatementLine.findFirst({ where: { purpose }, select: { id: true, status: true } }))) as unknown as { id: string; status: string }
  const billed = async (vendorId: string, total: number, more: object = {}) => {
    const id = `bill-${++count}`
    await rls.runWithRlsBypass(() => prisma.bill.create({ data: { id, organizationId: ORG, billNumber: `İC-${count}`, vendorName: "İcarəçi", vendorId, title: "Ofis icarəsi", status: "pending", totalAmount: total, balanceDue: total, issueDate: new Date("2026-05-01T00:00:00Z"), dueDate: new Date("2026-05-28T00:00:00Z"), ...more } }))
    return id
  }
  /** «Услуги (акт)» made from a bill: its debt is the books' from now on. */
  const taken = async (vendorId: string, contractId: string, billId: string | null, price: string, date = "2026-05-15T12:00:00") => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: "ld", operation: "services", priceMode: "in_sum", counterpartyId: vendorId, contractId, date, post: true, lines: [{ itemId: "rent", quantity: "1", price, vatRate: "18" }], ...(billId ? { billId } : {}),
  }), ctx({ kind: "receipt" })))).document

  it("the statement of an account the books keep is answered there: «Finance» asks nothing, takes no answer, and shows every movement once", async () => {
    as("admin")
    const buyer = await party("Alıcı MMC"), deal = await contract("customer", buyer), bankParty = await party("Kapital Bank ASC")
    const { statementId, view: shown } = await load(exchange("2026-02-10", [{ way: "in", sum: "1180.00", name: "Alıcı MMC", text: "mal ucun" }, { way: "out", sum: "5.00", name: "Kapital Bank ASC", text: "xidmet haqqi" }, { way: "out", sum: "590.00", name: "Kimsə", text: "bilinmir" }], { closing: "10000.00" }))
    let board = await bank()
    expect([board.lines.length, board.books, Object.fromEntries(board.accounts.map((one: Json) => [one.id, [one.inBooks, one.waiting]]))]).toEqual([0, { waiting: 3 }, { kb: [true, 0], vat: [true, 0], usd: [false, 0] }])
    const unknown = await lineIn("bilinmir")
    expect(await refusal(answer(unknown.id, { kind: "other", category: "fee" }))).toEqual([409, "LINE_IN_BOOKS"])
    expect((await lineIn("bilinmir")).status).toBe("new")
    let february = await feed("period=2026-02")
    expect(february.figures).toEqual({ came: 1180, went: 595, left: 585 })
    expect(february.rows.map((row: Json) => [row.amount, row.state, row.line, row.category, row.books])).toEqual(expect.arrayContaining([[-590, "new", null, "bank:new", { wants: "answer", href: "/accounting/bank/statement" }]]))

    // Two are answered in the books: the same figures, and what each was is said there.
    const [fee, came] = [of(shown, "5.00"), of(shown, "1180.00")]
    const done = await written([answerOf(fee, { operation: "bank_fee", counterpartyId: bankParty, lines: [] }), answerOf(came, { operation: "customer_payment", counterpartyId: buyer, lines: [{ contractId: deal, amount: "1180.00", repay: "auto" }] as never, vatKind: "vat18" })])
    expect(done.map((one) => one.code)).toEqual([undefined, undefined])
    board = await bank()
    expect(board.books).toEqual({ waiting: 1 })
    february = await feed("period=2026-02")
    expect(february.figures).toEqual({ came: 1180, went: 595, left: 585 })
    const row = (sum: number) => february.rows.find((one: Json) => one.amount === sum)
    expect(row(-5)).toMatchObject({ state: "bank", category: "bank:fee", who: "Kapital Bank ASC", undo: null, line: null, doc: { kind: "books" }, books: { wants: null } })
    expect(row(-5).doc.href).toBe(`/accounting/bank/out/${done.find((one) => one.lineId === fee.id)!.payment!.id}`)
    expect(row(1180)).toMatchObject({ state: "bank", who: "Alıcı MMC", account: "kb" })
    // The statement holds payments of the books: it is not taken away.
    expect(await refusal(call(finance.statement.DELETE(req(`${FINANCE}/bank/statements/${statementId}`, "DELETE"), ctx({ id: statementId }))))).toEqual([409, "STATEMENT_DECIDED"])
  })

  it("an account the books do not keep — in dollars — is answered in «Finance» as before", async () => {
    as("admin")
    const form = new FormData()
    form.set("bankAccountId", "usd")
    form.set("file", new File([new Uint8Array(Buffer.from(exchange("2026-02-11", [{ way: "out", sum: "20.00", name: "Bank", text: "usd fee" }], { account: "AZ00usd" })))], "usd.txt"))
    good(await call(finance.statements.POST(new NextRequest(`${FINANCE}/bank/statements`, { method: "POST", body: form }))))
    const board = await bank()
    expect(board.lines.map((one: Json) => [one.bankAccountId, one.amount])).toEqual([["usd", 20]])
    expect((await answer((await lineIn("usd fee")).id, { kind: "other", category: "fee" })).status).toBe(200)
    expect((await feed("period=2026-02&currency=USD")).figures).toEqual({ came: 0, went: 20, left: -20 })
  })

  it("what the books paid and no statement has is money too, once: it leaves the account, a transfer is in no figure, a storno takes it back", async () => {
    as("admin")
    const supplier = await party("Kofe İdxal MMC"), deal = await contract("supplier", supplier)
    const before = (await bank()).accounts.find((one: Json) => one.id === "kb").amount
    const one = await paid("bank_out", { operation: "supplier_payment", date: "2026-03-05T12:00:00", counterpartyId: supplier, lines: [line("700.00", deal)] })
    await paid("bank_out", { operation: "own_transfer", date: "2026-03-06T12:00:00", otherBankAccountId: "vat", amount: "50.00", lines: [] })
    let march = await feed("period=2026-03")
    expect(march.figures).toEqual({ came: 0, went: 700, left: -700 })
    expect(march.rows.find((row: Json) => row.amount === -700)).toMatchObject({ state: "hand", category: "Kofe İdxal MMC", doc: { number: one.number }, account: "kb" })
    expect(march.rows.filter((row: Json) => !row.counted).map((row: Json) => [row.account, row.amount]).sort()).toEqual([["kb", -50], ["vat", 50]])
    expect((await bank()).accounts.find((account: Json) => account.id === "kb").amount).toBe(before - 750)

    // The bank's own line of the same money, a day later and not tied yet: still one movement.
    await load(exchange("2026-03-06", [{ way: "out", sum: "700.00", name: "Kofe Idxal", text: "mart odenisi" }]))
    march = await feed("period=2026-03")
    expect([march.figures.went, march.rows.filter((row: Json) => row.amount === -700).map((row: Json) => [row.state, row.doc?.number])]).toEqual([700, [["bank", one.number]]])

    const wrong = await paid("bank_out", { operation: "supplier_payment", date: "2026-04-05T12:00:00", counterpartyId: supplier, lines: [line("33.00", deal)] })
    expect((await feed("period=2026-04")).figures.went).toBe(33)
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: "ld", date: "2026-04-06T12:00:00", reversedId: wrong.id }))))
    expect((await feed("period=2026-04")).figures).toEqual({ came: 0, went: 0, left: 0 })
  })

  it("a bill the books have taken is paid there and owes what is left there; paid in the books, it asks for nothing here", async () => {
    as("admin")
    const vendor = await party("İcarəçi MMC"), deal = await contract("supplier", vendor), bill = await billed(vendor, 1180), other = await billed(vendor, 200)
    expect(await payRow(bill)).toMatchObject({ balance: 1180, books: null, group: "late" })
    const act = await taken(vendor, deal, bill, "1180")
    expect(await payRow(bill)).toMatchObject({ balance: 1180, books: { number: act.number, left: 1180, href: `/warehouse/receipts/${act.id}`, payHref: `/accounting/bank/out/new?operation=supplier_payment&invoice=${act.id}` } })
    expect(await refusal(payHere(bill))).toEqual([409, "BILL_IN_BOOKS"])
    // Another bill of the same supplier stays «Finance»'s own.
    expect((await payHere(other, "50")).status).toBe(201)

    const owe = async () => (await panel()).figures.owe.total as number
    const whole = await owe()
    const part = await paid("bank_out", { operation: "supplier_payment", date: "2026-05-18T12:00:00", counterpartyId: vendor, lines: [line("400.00", deal, { repay: "document", settlementDocumentId: act.id })] })
    expect(await payRow(bill)).toMatchObject({ balance: 780, paid: 400, group: "late" })
    expect(whole - (await owe())).toBeCloseTo(400, 2)
    await paid("bank_out", { operation: "supplier_payment", date: "2026-05-19T12:00:00", counterpartyId: vendor, lines: [line("780.00", deal, { repay: "document", settlementDocumentId: act.id })] })
    expect(await payRow(bill)).toMatchObject({ balance: 0, paid: 1180, group: "paid", payment: { at: "2026-05-19", confirmed: true } })
    expect(whole - (await owe())).toBeCloseTo(1180, 2)
    expect((await rls.runWithTenant(ORG, () => door.billsInBooks(ORG))).get(bill)).toMatchObject({ left: 0 })
    // The books take a payment back: the bill is owed again.
    good(await press(part, "unpost"))
    expect(await payRow(bill)).toMatchObject({ balance: 400, group: "late" })
  })

  it("a bill paid in «Finance» first and taken into the books later: here it is paid, and the books' own debt is named", async () => {
    as("admin")
    const vendor = await party("Əvvəl ödənən"), deal = await contract("supplier", vendor), bill = await billed(vendor, 590)
    expect((await payHere(bill)).status).toBe(201)
    await taken(vendor, deal, bill, "590")
    expect(await payRow(bill)).toMatchObject({ balance: 0, group: "paid", books: { left: 590 } })
    // Written in «Finance» by hand and in the books from the bank's line: the same money, counted once.
    await load(exchange("2026-05-20", [{ way: "out", sum: "590.00", name: "Əvvəl ödənən", text: "ikinci defe" }]))
    const rows = (await feed("period=2026-05")).rows.filter((row: Json) => row.amount === -590)
    expect(rows.map((row: Json) => [row.state, row.doc?.kind])).toEqual([["new", "bill"]])
  })

  it("debts only the books know of are named beside the figures, and are in none of them", async () => {
    as("admin")
    const vendor = await party("Qaiməsiz"), deal = await contract("supplier", vendor)
    const before = await panel()
    await taken(vendor, deal, null, "118", "2026-06-02T12:00:00")
    const after = await panel()
    expect([after.books.owe.count - before.books.owe.count, Math.round((after.books.owe.amount - before.books.owe.amount) * 100) / 100, after.figures.owe.total]).toEqual([1, 118, before.figures.owe.total])
    expect((await pays()).books).toEqual(after.books.owe)
  })

  it("a customer's payment the CRM took for an invoice of the books waits to be taken there, and is money once whoever wrote it", async () => {
    as("admin")
    const buyer = await party("Kartla ödəyən MMC"), deal = await contract("customer", buyer), id = `invoice-${++count}`
    await rls.runWithRlsBypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: `INV-${count}`, title: "Hesab", status: "sent", currency: "AZN", companyId: buyer, includeVat: true, taxRate: 0.18, subtotal: 100, taxAmount: 18, totalAmount: 118, balanceDue: 118, issueDate: new Date("2026-07-01T00:00:00Z"), items: { create: [{ productId: "goods", name: "Qəhvə", quantity: 1, unitPrice: 100, total: 100, sortOrder: 0 }] } } }))
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", priceMode: "on_top", counterpartyId: buyer, contractId: deal, invoiceId: id, date: "2026-07-02T12:00:00", post: true, lines: [{ itemId: "goods", quantity: "1", price: "100", vatRate: "18" }] }), ctx({ kind: "sale" }))))
    // As the card payment of the public page records it (lib/payments/kapitalbank/invoice-checkout.ts).
    const { recordInvoicePaymentInTx } = await import("@/lib/invoices/record-invoice-payment")
    const recorded = await rls.runWithTenant(ORG, () => prisma.$transaction((tx: never) => recordInvoicePaymentInTx(tx, { orgId: ORG, invoiceId: id, amount: 118, currency: "AZN", paymentMethod: "card", paymentDate: new Date("2026-07-03T00:00:00Z"), reference: "Kapital Bank #1", notes: null }))) as unknown as { payment: { id: string } }
    const waiting = await feed("period=2026-07&side=take")
    expect([waiting.take, waiting.rows.map((row: Json) => [row.amount, row.books])]).toEqual([1, [[118, { wants: "take", href: `/accounting/bank/in/new?operation=customer_payment&crmInvoice=${id}&crmPayment=${recorded.payment.id}` }]]])
    expect((await panel()).todo.find((one: Json) => one.kind === "take")).toMatchObject({ count: 1, year: "2026", top: "Kartla ödəyən MMC", sums: [{ currency: "AZN", amount: 118 }] })

    await paid("bank_in", { operation: "customer_payment", date: "2026-07-03T12:00:00", counterpartyId: buyer, invoiceId: id, takesPaymentId: recorded.payment.id, vatDue: true, lines: [line("118.00", deal)] })
    const july = await feed("period=2026-07")
    expect([july.take, july.figures.came, july.rows.filter((row: Json) => row.amount === 118).length]).toEqual([0, 118, 1])
    expect((await panel()).todo.some((one: Json) => one.kind === "take")).toBe(false)
  })

  it("goods the books have received by an e-qaimə are not asked about in «Biz ödəyirik»", async () => {
    as("admin")
    const vendor = await party("Elektron MMC", { voen: "1700000099" }), deal = await contract("supplier", vendor), id = "eq-1"
    await rls.runWithRlsBypass(() => prisma.eQaimeInvoice.create({ data: { id, organizationId: ORG, ownVoen: "1234567891", ownName: "LD TEST MMC", direction: "inbox", portalId: "p-1", serialNumber: "MT2612270001", kind: "defaultInvoice", status: "approved", issuedAt: new Date(), counterpartyVoen: "1700000099", counterpartyName: "Elektron MMC", counterpartyCompanyId: vendor, netAmount: 100, vatAmount: 18, totalAmount: 118, items: [{ name: "Qəhvə", quantity: 1, cost: 118 }] } }))
    const asked = async () => (await pays()).rows.some((row: Json) => row.key === `eqaime-${id}`)
    expect(await asked()).toBe(true)
    const receipt = await invoice("receipt", vendor, deal, "118", "2026-06-05T10:00:00")
    await rls.runWithRlsBypass(() => prisma.erpDocument.updateMany({ where: { organizationId: ORG, id: receipt.id }, data: { eqaimeId: id } }))
    expect(await asked()).toBe(false)
  })

  it("the cash desk the books keep is theirs: «Finance» shows its sum and counts nothing", async () => {
    as("admin")
    expect((await bank()).desk).toBeNull()
    const buyer = await party("Nağd alıcı"), deal = await contract("customer", buyer)
    await paid("cash_in", { operation: "customer_payment", date: "2026-08-05T12:00:00", counterpartyId: buyer, lines: [line("60.00", deal)] })
    expect((await bank()).desk).toEqual({ amount: 60, currency: "AZN", countedAt: null, counted: null, inBooks: true })
    expect((await feed("period=2026-08")).rows.map((row: Json) => [row.amount, row.state, row.account])).toEqual([[60, "cash", "cash"]])
  })

  it("the expense check hears the books: a bank's fee answered there twice is asked about no more", async () => {
    as("admin")
    const { loadExpenses } = await import("@/lib/finance/bank-statement/expenses-store")
    const found = async () => (await rls.runWithTenant(ORG, () => loadExpenses(ORG, new Date("2026-09-20T08:00:00Z")))).findings.filter((one) => one.amount === 7.7).map((one) => one.kind)
    const bankParty = await party("Ferqli Bank ASC")
    const fee = { way: "out" as const, sum: "7.70", name: "Ferqli Bank ASC", text: "hesab xidmeti" }
    const { view: shown } = await load(exchange("2026-09-14", [fee, fee], { closing: "9000.00" }))
    expect(await found()).toEqual(["double"])
    const lines = shown.lines.filter((one) => one.amount === "7.70")
    expect((await written(lines.map((one) => answerOf(one, { operation: "bank_fee", counterpartyId: bankParty, lines: [] })))).map((one) => one.code)).toEqual([undefined, undefined])
    expect(await found()).toEqual([])
  })

  it("a company without «Accounting» is told of no books, and another company's are not seen", async () => {
    as("admin", PLAIN)
    const board = await bank()
    expect([board.books, board.accounts, (await pays()).books, (await panel()).books]).toEqual([null, [], null, null])
    as("admin", OTHER)
    expect([(await feed("period=2026-02")).rows, (await pays()).rows, (await panel()).books]).toEqual([[], [], { waiting: 0, owe: { count: 0, amount: 0 }, owed: { count: 0, amount: 0 } }])
  })
})

/**
 * The directories of money and the two journals on a real Postgres (ERP card 031; rules A-27, A-28, A-28a, A-60–A-63, N-10,
 * D-01–D-03, and the bank accounts of A-64): one list of our accounts for the three modules that keep it, the term of a
 * debt from the setting, the contract or the person, the articles that come with the program, and the journals read from the book
 * of money. The documents of money are written by card 032: here they are put into the book as the program will put them. The
 * application connects as a role without SUPERUSER and BYPASSRLS; the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { accountFor, rulesInForce, type AccountRule } from "@/lib/erp/account-rules"
import { BANK_ACCOUNT_KINDS, type BankAccountKind, type BankAccountRow } from "@/lib/erp/bank-accounts"
import { CASH_MOVEMENTS, SUPPLIED_CASH_ITEMS, type CashFlowItem } from "@/lib/erp/cash-flow-items"
import { cashItemOf, MONEY_OPERATIONS, type MoneyJournal, type MoneyKind } from "@/lib/erp/money-documents"
import type { PaymentTerms } from "@/lib/erp/payment-terms"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_money_${process.pid}_${Date.now()}`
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
const ORG = "erp-money-tenant"
const OTHER = "erp-money-other"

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


interface Doc { id: string; number: string; date: string; dueDate: string | null; dueByHand: boolean; contractId: string | null; updatedAt: string }
/** An account number with its check digits, as a bank gives it. */
function iban(bank: string, account: string): string {
  const digits = `${bank}${account.padStart(20, "0")}AZ00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  let left = 0
  for (const digit of digits) left = (left * 10 + Number(digit)) % 97
  return `AZ${String(98 - left).padStart(2, "0")}${bank}${account.padStart(20, "0")}`
}

describe.skipIf(!databaseUrl)("the directories of money and its journals on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let writes!: typeof import("@/lib/erp/document-writes")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let account!: typeof import("@/app/api/v1/accounting/bank-accounts/[id]/route")
  let articles!: typeof import("@/app/api/v1/accounting/cash-flow-items/route")
  let article!: typeof import("@/app/api/v1/accounting/cash-flow-items/[id]/route")
  let terms!: typeof import("@/app/api/v1/accounting/payment-terms/route")
  let journals!: typeof import("@/app/api/v1/accounting/money/[journal]/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let policy!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let contract!: typeof import("@/app/api/v1/warehouse/contracts/[id]/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let load!: typeof import("@/app/api/v1/warehouse/file-load/route")
  let banks!: typeof import("@/app/api/v1/contracts/requisites/banks/route")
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

  interface List { accounts: BankAccountRow[]; onCards: { legalEntityId: string; accountNumber: string }[]; mayWrite: boolean }
  const list = async (query = "") => good<List>(await call(accounts.GET(req(`${ACCOUNTING}/bank-accounts${query}`))))
  const add = (body: object) => call(accounts.POST(req(`${ACCOUNTING}/bank-accounts`, "POST", { legalEntityId: "ld", bankName: "Kapital Bank", ...body })))
  const added = async (body: object) => good<{ account: BankAccountRow }>(await add(body)).account
  const edit = (one: BankAccountRow, body: object) => call(account.PATCH(req(`${ACCOUNTING}/bank-accounts/${one.id}`, "PATCH", {
    legalEntityId: one.legalEntityId ?? "ld", kind: one.kind, bankName: one.bankName, bankCode: one.bankCode, swiftCode: one.swiftCode, accountNumber: one.accountNumber, openedOn: one.openedOn, closedOn: one.closedOn, updatedAt: one.updatedAt, ...body,
  }), ctx({ id: one.id })))
  let given = 0
  const number = (bank = "AIIB") => iban(bank, String(++given + 4000))

  const items = async () => good<{ items: CashFlowItem[] }>(await call(articles.GET(req(`${ACCOUNTING}/cash-flow-items`)))).items
  const readTerms = async () => good<{ terms: PaymentTerms }>(await call(terms.GET(req(`${ACCOUNTING}/payment-terms`)))).terms
  const setTerms = (body: Partial<PaymentTerms>) => call(terms.PUT(req(`${ACCOUNTING}/payment-terms`, "PUT", { customerDays: 0, supplierDays: 0, invoiceDays: 0, ...body })))

  let count = 0
  const party = async (kind: "supplier" | "customer", more: object = {}) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `Tərəfdaş ${count}` } }))
    const made = good<{ contract: { id: string; updatedAt: string; dueSet: boolean; dueDays: number } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId: id, number: `${count}`, ...more })))).contract
    return { id, contract: made }
  }
  const write = async (kind: "receipt" | "sale", body: object) => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", lines: [], ...body }), ctx({ kind })))).document
  const rewrite = async (kind: "receipt" | "sale", one: Doc, body: object) => good<{ document: Doc }>(await call(document.PATCH(req(`${WAREHOUSE}/documents/${kind}/${one.id}`, "PATCH", { comment: "", legalEntityId: "ld", warehouseId: "main", lines: [], updatedAt: one.updatedAt, ...body }), ctx({ kind, id: one.id })))).document

  /** A document of money as the program will write it: the document, and — posted — its line in the book, in one transaction. */
  const paid = (kind: MoneyKind, date: string, amount: string, more: { account?: string; operation?: string; party?: string; item?: string; state?: string; legalEntityId?: string; paper?: string; purpose?: string } = {}) => rls.runWithTenant(ORG, () => writes.inTransaction(async (tx) => {
    const legalEntityId = more.legalEntityId ?? "ld", state = more.state ?? "posted"
    const numbered = await writes.nextNumber(tx, ORG, legalEntityId, kind, Number(date.slice(0, 4)))
    const row: { id: string } = await tx.erpDocument.create({ data: {
      organizationId: ORG, kind, legalEntityId, number: numbered, numberYear: Number(date.slice(0, 4)), date: writes.asWallClock(date), priceMode: "on_top", comment: "", authorId: `admin-${ORG}`, state,
      operation: more.operation ?? MONEY_OPERATIONS[kind][0], amount, bankAccountId: more.account ?? null, counterpartyId: more.party ?? null, cashFlowItemId: more.item ?? null, purpose: more.purpose ?? "",
      paperNumber: more.paper ?? "", paperDate: more.paper ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : null,
    }, select: { id: true } })
    if (state !== "posted") return { id: row.id, number: numbered, postingId: "" }
    const posting: { id: string } = await tx.erpPosting.create({ data: { organizationId: ORG, documentId: row.id, postingNo: 1, kind: "regular", accounting: true, date: writes.asWallClock(date), authorId: `admin-${ORG}` }, select: { id: true } })
    await tx.erpCashEntry.create({ data: { organizationId: ORG, postingId: posting.id, lineNo: 1, documentId: row.id, legalEntityId, bankAccountId: more.account ?? "", date: writes.asWallClock(date), direction: kind.endsWith("_in") ? "in" : "out", amount } })
    // What the entries read of it: the book of money and the facts of one posting say the same sum (card 033).
    await tx.erpFact.create({ data: { organizationId: ORG, postingId: posting.id, lineNo: 1, documentId: row.id, legalEntityId, kind: kind.endsWith("_in") ? "receipt.income" : "payment.expense", date: writes.asWallClock(date), amount, placeId: more.account ?? "cash" } })
    return { id: row.id, number: numbered, postingId: posting.id }
  }))
  const journal = async (name: "bank" | "cash", query = "") => good<MoneyJournal & { accounts: (BankAccountRow & { trend: number[] })[]; spent: { id: string; amount: string }[] }>(await call(journals.GET(req(`${ACCOUNTING}/money/${name}${query}`), ctx({ journal: name }))))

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
    writes = await import("@/lib/erp/document-writes")
    accounts = await import("@/app/api/v1/accounting/bank-accounts/route")
    account = await import("@/app/api/v1/accounting/bank-accounts/[id]/route")
    articles = await import("@/app/api/v1/accounting/cash-flow-items/route")
    article = await import("@/app/api/v1/accounting/cash-flow-items/[id]/route")
    terms = await import("@/app/api/v1/accounting/payment-terms/route")
    journals = await import("@/app/api/v1/accounting/money/[journal]/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    policy = await import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    contract = await import("@/app/api/v1/warehouse/contracts/[id]/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    load = await import("@/app/api/v1/warehouse/file-load/route")
    banks = await import("@/app/api/v1/contracts/requisites/banks/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "LD TEST", name: "LD TEST MMC", prefix: "LD", voen: "1234567891", bankName: "Paşa Bank", bankAccount: iban("PAHA", "77") } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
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

  it("u1-A-60: «Банковские счета» — one list with the contracts and the finance; a kind of each, one number is one account", async () => {
    as("accountant")
    // The account of the organization's card is offered and is not in the list until it is taken.
    const first = await list()
    expect([first.accounts, first.onCards.map((one) => [one.legalEntityId, one.accountNumber]), first.mayWrite]).toEqual([[], [["ld", iban("PAHA", "77")]], true])
    const made = new Map<BankAccountKind, BankAccountRow>()
    for (const kind of BANK_ACCOUNT_KINDS) made.set(kind, await added({ kind, accountNumber: number() }))
    expect([...made.values()].map((one) => [one.kind, one.currency, one.legalEntityName, one.balance])).toEqual(BANK_ACCOUNT_KINDS.map((kind) => [kind, "AZN", "LD TEST MMC", "0.00"]))
    // «Договоры» see the same rows, and what they add is seen here — of the only organization there is.
    as("admin")
    const there = good<{ accounts: { id: string }[] }>(await call(banks.GET(req("http://localhost:3000/api/v1/contracts/requisites/banks")))).accounts.map((one) => one.id)
    expect([...made.values()].every((one) => there.includes(one.id))).toBe(true)
    const theirs = number("IBAZ")
    good(await call(banks.POST(req("http://localhost:3000/api/v1/contracts/requisites/banks", "POST", { bankName: "ABB", bankCode: "", swiftCode: "", accountNumber: theirs, corrAccount: "", bankVoen: "", currency: "AZN" }))))
    as("accountant")
    expect((await list()).accounts.find((one) => one.accountNumber === theirs)).toMatchObject({ kind: "settlement", legalEntityId: "ld", bankName: "ABB" })
    // The same number, however it is spaced, is refused whoever wrote it first; two at once make one.
    expect((await add({ accountNumber: `${theirs.slice(0, 4)} ${theirs.slice(4)}` })).body).toMatchObject({ code: "BANK_ACCOUNT_EXISTS", field: "accountNumber" })
    const twice = number()
    expect((await Promise.all([add({ accountNumber: twice }), add({ accountNumber: twice })])).map((one) => one.status).sort()).toEqual([201, 409])
    // Taken from the card, it is offered no more.
    await added({ bankName: "Paşa Bank", accountNumber: iban("PAHA", "77") })
    expect((await list()).onCards).toEqual([])
  })

  it("u1-A-61: the card of an account — the number is checked, the days it was opened and closed, whose it is", async () => {
    as("accountant")
    const refused = async (body: object) => { const answer = await add({ accountNumber: number(), ...body }); return [answer.status, answer.body.code, answer.body.field] }
    expect(await refused({ accountNumber: "AZ00AIIB00000000000000004999" })).toEqual([400, "BANK_ACCOUNT_FIELD", "accountNumber"])
    expect(await refused({ bankName: " " })).toEqual([400, "BANK_ACCOUNT_FIELD", "bankName"])
    expect(await refused({ swiftCode: "AB" })).toEqual([400, "BANK_ACCOUNT_FIELD", "swiftCode"])
    expect(await refused({ openedOn: "2026-05-02", closedOn: "2026-05-01" })).toEqual([400, "BANK_ACCOUNT_FIELD", "closedOn"])
    expect((await refused({ legalEntityId: "nobody" })).slice(0, 2)).toEqual([404, "LEGAL_ENTITY_NOT_FOUND"])
    const one = await added({ accountNumber: number(), swiftCode: "aiibaz2x", bankCode: "200004", openedOn: "2026-01-10" })
    expect([one.swiftCode, one.bankCode, one.openedOn, one.closedOn]).toEqual(["AIIBAZ2X", "200004", "2026-01-10", null])
    const closed = good<{ account: BankAccountRow }>(await edit(one, { closedOn: "2026-12-01", kind: "deposit" })).account
    expect([closed.closedOn, closed.kind, closed.accountNumber]).toEqual(["2026-12-01", "deposit", one.accountNumber])
    // Somebody else's change is not written over; a person who only looks changes nothing.
    expect((await edit(one, { bankName: "Başqa bank" })).body.code).toBe("BANK_ACCOUNT_STALE")
    as("viewer")
    expect([(await list()).mayWrite, (await add({ accountNumber: number() })).status, (await edit(closed, {})).status]).toEqual([false, 403, 403])
    as("storekeeper")
    expect((await call(accounts.GET(req(`${ACCOUNTING}/bank-accounts`)))).status).toBe(403)
    // Another company sees none of them and reaches none of them.
    as("admin", OTHER)
    expect([(await list()).accounts, (await edit(closed, { legalEntityId: "other-ld" })).status]).toEqual([[], 404])
    // With two organizations an account nobody claimed is of neither, and the list of one does not show it.
    as("admin")
    await rls.runWithRlsBypass(() => prisma.bankAccount.create({ data: { organizationId: ORG, id: "unclaimed", accountName: "x", bankName: "Bank", accountNumber: number(), currency: "USD" } }))
    expect((await list()).accounts.find((row) => row.id === "unclaimed")?.legalEntityId).toBe("ld")
    await rls.runWithRlsBypass(() => prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "second", shortName: "İkinci", name: "SC TEST MMC", prefix: "SC" } }))
    expect((await list()).accounts.find((row) => row.id === "unclaimed")).toMatchObject({ legalEntityId: null, currency: "USD" })
    expect((await list("?organization=second")).accounts).toEqual([])
  })

  it("u1-A-60a: the kind names no account — the deposit account of VAT stands on 223.01 like the others, the cash desk on 221.01, until a rule says another", async () => {
    as("chief")
    const vat = await added({ kind: "vat_deposit", accountNumber: number("NABZ") }), usual = await added({ accountNumber: number() })
    const setRule = (groupKey: string, accountCode: string | null) => call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { role: "money", legalEntityId: "", groupKey, validFrom: "2026-03-01", accountCode })))
    const both = async (groupKey: string, day: string) => {
      const inForce = rulesInForce(good<{ editions: AccountRule[] }>(await call(rules.GET(req(`${ACCOUNTING}/account-rules`)))).editions)
      const [found] = await rows<{ code: string }>(`SELECT acc_account_for($1, 'money', 'ld', $2, $3::date) AS code`, ORG, groupKey, day)
      return [accountFor(inForce, { role: "money", legalEntityId: "ld", groupKey, day }).code, found.code]
    }
    for (const place of [vat.id, usual.id]) expect(await both(place, "2026-06-01")).toEqual(["223.01", "223.01"])
    expect(await both("cash", "2026-06-01")).toEqual(["221.01", "221.01"])
    good(await setRule(vat.id, "224.04.1"))
    expect([await both(vat.id, "2026-02-28"), await both(vat.id, "2026-03-01"), await both(usual.id, "2026-06-01")]).toEqual([["223.01", "223.01"], ["224.04.1", "224.04.1"], ["223.01", "223.01"]])
    good(await setRule(vat.id, null))
    expect(await both(vat.id, "2026-06-01")).toEqual(["223.01", "223.01"])
    // A place that is not ours, and an account that is not one of money, are refused.
    expect([(await setRule("nobody", "223.01")).body.code, (await setRule(usual.id, "531.01")).body.code]).toEqual(["RULE_KIND_UNKNOWN", "ACCOUNT_NOT_IN_LIST"])
    const { places } = good<{ places: { id: string; vat: boolean }[] }>(await call(rules.GET(req(`${ACCOUNTING}/account-rules`))))
    expect([places.find((one) => one.id === vat.id)?.vat, places.find((one) => one.id === usual.id)?.vat, places.some((one) => one.id === "unclaimed")]).toEqual([true, false, false])
  })

  it("u1-A-63: the 22 articles come with the program, each with its «Вид движения», two without one; laid once, and none of them is deleted", async () => {
    as("viewer")
    const [first, second] = await Promise.all([items(), items()])
    expect([first.length, second.length]).toEqual([22, 22])
    expect(first.map((one) => [one.key, one.name, one.movement]).sort()).toEqual(SUPPLIED_CASH_ITEMS.map((one) => [...one]).sort())
    expect(first.filter((one) => !one.movement).map((one) => one.name).sort()).toEqual(["Konvertasiya", "Pul vəsaitlərinin daxili hərəkəti"])
    expect(first.every((one) => !one.movement || one.movement in CASH_MOVEMENTS)).toBe(true)
    as("accountant")
    const remove = (id: string) => call(article.DELETE(req(`${ACCOUNTING}/cash-flow-items/${id}`, "DELETE"), ctx({ id })))
    expect((await remove("supplied:own_transfer")).body.code).toBe("CASH_ITEM_SUPPLIED")
    await expect(rows(`DELETE FROM erp_cash_flow_items WHERE id = 'supplied:own_transfer'`)).rejects.toThrow(/came with the program/)
    // A person's own: added, renamed, deleted; the same name twice is refused.
    const send = (body: object) => call(articles.POST(req(`${ACCOUNTING}/cash-flow-items`, "POST", body)))
    const own = good<{ item: CashFlowItem }>(await send({ name: "Ofis icarəsi", movement: "other_out" })).item
    expect((await send({ name: "ofis  İCARƏSİ".replace("  ", " ") })).body.code).toBe("CASH_ITEM_EXISTS")
    const renamed = good<{ item: CashFlowItem }>(await call(article.PATCH(req(`${ACCOUNTING}/cash-flow-items/${own.id}`, "PATCH", { name: "İcarə", movement: "", updatedAt: own.updatedAt }), ctx({ id: own.id })))).item
    expect([renamed.name, renamed.movement, renamed.key]).toEqual(["İcarə", "", ""])
    good(await remove(own.id))
    expect(await items()).toHaveLength(22)
    as("viewer")
    expect((await send({ name: "Yox" })).status).toBe(403)
  })

  it("u1-A-62: the article stands in a payment by its kind of operation", async () => {
    as("accountant")
    const named = new Map((await items()).map((one) => [one.key, one.name]))
    const said = Object.fromEntries([...new Set(Object.values(MONEY_OPERATIONS).flat())].map((operation) => { const key = cashItemOf(operation); return [operation, key ? named.get(key) : null] }))
    expect(said).toMatchObject({
      supplier_payment: "Tədarükçülərə (podratçılara) ödəniş", customer_payment: "Alıcılardan ödəniş", customer_refund: "Alıcılara geri dönüş", supplier_refund: "Tədarükçüdən geri dönüş",
      tax: "Digər vergilər və rüsumlar", own_transfer: "Pul vəsaitlərinin daxili hərəkəti", bank_fee: "Bank xidmətləri xərcləri",
      from_own_account: "Pul vəsaitlərinin daxili hərəkəti", cash_withdrawal: "Pul vəsaitlərinin daxili hərəkəti", cash_deposit: "Pul vəsaitlərinin daxili hərəkəti", from_bank: "Pul vəsaitlərinin daxili hərəkəti", to_bank: "Pul vəsaitlərinin daxili hərəkəti",
      other_in: "Digər gəlirlər", other_out: "Digər xərclər",
    })
  })

  it("u1-A-27: how many days a debt may wait is set once for buyers and once for suppliers; with nothing set a debt is late the day after its document", async () => {
    as("chief")
    expect(await readTerms()).toEqual({ customerDays: 0, supplierDays: 0, invoiceDays: 0 })
    const buyer = await party("customer"), supplier = await party("supplier")
    expect((await write("sale", { counterpartyId: buyer.id, date: "2026-01-29T10:00:00" })).dueDate).toBe("2026-01-29")
    expect(good<{ terms: PaymentTerms }>(await setTerms({ customerDays: 30, supplierDays: 10, invoiceDays: 5 })).terms).toEqual({ customerDays: 30, supplierDays: 10, invoiceDays: 5 })
    expect((await write("sale", { counterpartyId: buyer.id, date: "2026-01-29T10:00:00" })).dueDate).toBe("2026-02-28")
    expect((await write("receipt", { counterpartyId: supplier.id, date: "2026-12-25T10:00:00" })).dueDate).toBe("2027-01-04")
    const { daysLate } = await import("@/lib/erp/payment-terms")
    expect([daysLate("2026-02-28", "2026-02-28"), daysLate("2026-02-28", "2026-03-01")]).toEqual([0, 1])
    expect([(await setTerms({ customerDays: -1 })).status, (await setTerms({ customerDays: 1.5 })).status]).toEqual([400, 400])
    // Who pays does not set the terms (profiles of card 023).
    as("accountant")
    expect([(await setTerms({ customerDays: 1 })).status, (await readTerms()).customerDays]).toEqual([403, 30])
  })

  it("u1-A-28: the day goes with the date of the document until a person names their own; taken back, it goes with the date again", async () => {
    as("chief")
    good(await setTerms({ customerDays: 30 }))
    const buyer = await party("customer")
    const head = { counterpartyId: buyer.id }
    const one = await write("sale", { ...head, date: "2026-03-01T10:00:00" })
    expect([one.dueDate, one.dueByHand]).toEqual(["2026-03-31", false])
    const moved = await rewrite("sale", one, { ...head, date: "2026-03-05T10:00:00" })
    expect([moved.dueDate, moved.dueByHand]).toEqual(["2026-04-04", false])
    const own = await rewrite("sale", moved, { ...head, date: "2026-03-05T10:00:00", dueDate: "2026-05-15" })
    expect([own.dueDate, own.dueByHand]).toEqual(["2026-05-15", true])
    const kept = await rewrite("sale", own, { ...head, date: "2026-03-10T10:00:00" })
    expect([kept.dueDate, kept.dueByHand]).toEqual(["2026-05-15", true])
    const back = await rewrite("sale", kept, { ...head, date: "2026-03-10T10:00:00", dueDate: null })
    expect([back.dueDate, back.dueByHand]).toEqual(["2026-04-09", false])
    // A document written before there was a term says its own day.
    await rows(`UPDATE erp_documents SET "dueDate" = NULL WHERE id = $1 RETURNING id`, back.id)
    expect(good<{ document: Doc }>(await call(document.GET(req(`${WAREHOUSE}/documents/sale/${back.id}`), ctx({ kind: "sale", id: back.id })))).document.dueDate).toBe("2026-03-10")
    // Only an invoice opens a debt.
    await expect(rows(`INSERT INTO erp_documents ("organizationId", id, kind, "legalEntityId", number, "numberYear", date, "priceMode", "dueDate", "updatedAt") VALUES ($1, 'bad-due', 'transfer', 'ld', 'LD00-999999', 2026, '2026-01-01', 'on_top', '2026-01-02', now()) RETURNING id`, ORG)).rejects.toThrow(/erp_documents_due_check/)
  })

  it("u1-A-28a: a contract with «Ödəniş müddəti təyin edilib» gives its own days, without the tick the general ones; none is a term as well", async () => {
    as("chief")
    good(await setTerms({ customerDays: 30, supplierDays: 7 }))
    const usual = await party("customer"), own = await party("customer", { dueSet: true, dueDays: 45 }), atOnce = await party("supplier", { dueSet: true, dueDays: 0 })
    expect([usual.contract.dueSet, usual.contract.dueDays, own.contract.dueSet, own.contract.dueDays]).toEqual([false, 0, true, 45])
    const due = async (kind: "receipt" | "sale", id: string) => (await write(kind, { counterpartyId: id, date: "2026-06-01T10:00:00" })).dueDate
    expect([await due("sale", usual.id), await due("sale", own.id), await due("receipt", atOnce.id)]).toEqual(["2026-07-01", "2026-07-16", "2026-06-01"])
    const change = (one: { id: string; updatedAt: string }, body: object) => call(contract.PATCH(req(`${WAREHOUSE}/contracts/${one.id}`, "PATCH", { number: "9", updatedAt: one.updatedAt, ...body }), ctx({ id: one.id })))
    // Said nothing of the days, a change leaves them; the tick taken off leaves none.
    const same = good<{ contract: { id: string; updatedAt: string; dueDays: number } }>(await change(own.contract, {})).contract
    expect(same.dueDays).toBe(45)
    expect(good<{ contract: { dueSet: boolean; dueDays: number } }>(await change(same, { dueSet: false, dueDays: 45 })).contract).toMatchObject({ dueSet: false, dueDays: 0 })
    expect(await due("sale", own.id)).toBe("2026-07-01")
  })

  it("u3-N-10: «Переводы в пути» is off and stays off in the first version", async () => {
    as("chief")
    const read = async () => good<{ history: { validFrom: string }[]; seen: string }>(await call(policy.GET(req(`${ACCOUNTING}/legal-entities/ld/policy`), ctx({ id: "ld" }))))
    await read()
    const stands = await rows<{ on: boolean }>(`SELECT "moneyInTransit" AS "on" FROM erp_accounting_policies WHERE "legalEntityId" = 'ld'`)
    expect(stands.length).toBeGreaterThan(0)
    expect(stands.every((one) => !one.on)).toBe(true)
    await expect(rows(`UPDATE erp_accounting_policies SET "moneyInTransit" = true WHERE "legalEntityId" = 'ld' RETURNING id`)).rejects.toThrow(/transit_check/)
  })

  it("u3-D-01: two journals of two documents each — «Банковские выписки» and «Кассовые документы»; the book holds what each brought and took", async () => {
    as("accountant")
    const kb = await added({ accountNumber: number(), legalEntityId: "second" })
    const into = await paid("bank_in", "2025-02-01T10:00:00", "1000.00", { account: kb.id, legalEntityId: "second" }), out = await paid("bank_out", "2025-02-01T11:00:00", "300.00", { account: kb.id, legalEntityId: "second" })
    const taken = await paid("cash_in", "2025-02-01T12:00:00", "50.00", { legalEntityId: "second" }), gave = await paid("cash_out", "2025-02-01T13:00:00", "20.00", { legalEntityId: "second" })
    const bank = await journal("bank", "?organization=second"), cash = await journal("cash", "?organization=second")
    expect(bank.rows.map((one) => [one.id, one.kind, one.amount])).toEqual([[out.id, "bank_out", "300.00"], [into.id, "bank_in", "1000.00"]])
    expect(cash.rows.map((one) => [one.id, one.kind, one.amount])).toEqual([[gave.id, "cash_out", "20.00"], [taken.id, "cash_in", "50.00"]])
    expect([bank.total, cash.total, bank.accounts.find((one) => one.id === kb.id)?.balance]).toEqual(["700.00", "30.00", "700.00"])
    // What the database holds by itself: a line only of its own posting, never changed, below zero only in a storno, the total its own.
    await expect(rows(`UPDATE erp_cash_entries SET amount = 1 RETURNING amount`)).rejects.toThrow(/append-only|permission denied/)
    await expect(rows(`INSERT INTO erp_cash_entries ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", date, direction, amount) VALUES ($1, $2, 2, $3, 'second', '2025-02-01', 'in', 5) RETURNING amount`, ORG, into.postingId, into.id)).rejects.toThrow(/own transaction/)
    await expect(rows(`UPDATE erp_cash_balances SET amount = 0 RETURNING amount`)).rejects.toThrow(/permission denied/)
    await expect(paid("bank_in", "2025-02-02T10:00:00", "5.00", { legalEntityId: "second" })).rejects.toThrow(/erp_documents_bank_check/)
    await expect(paid("cash_in", "2025-02-02T10:00:00", "5.00", { legalEntityId: "second", account: kb.id })).rejects.toThrow(/erp_documents_bank_check/)
    // An account with money on it stays in the list and in its organization.
    await expect(rows(`DELETE FROM bank_accounts WHERE id = $1 RETURNING id`, kb.id)).rejects.toThrow(/foreign key/)
    const used = (await list()).accounts.find((one) => one.id === kb.id)!
    expect([used.used, (await edit(used, { legalEntityId: "ld" })).body.code]).toEqual([true, "BANK_ACCOUNT_USED"])
  })

  it("u3-D-02: the journal of the bank — by the day, the account and the organization; «Начало дня», «Поступило», «Списано», «Конец дня» of a day come from the book", async () => {
    as("accountant")
    const a = await added({ accountNumber: number() }), b = await added({ accountNumber: number("IBAZ"), bankName: "ABB" }), buyer = await party("customer")
    await paid("bank_in", "2026-04-01T09:00:00", "1000.00", { account: a.id, party: buyer.id, paper: "318", purpose: "Müqavilə 1 üzrə" })
    await paid("bank_out", "2026-04-01T10:00:00", "400.10", { account: a.id })
    await paid("bank_in", "2026-04-03T09:00:00", "50.00", { account: b.id })
    await paid("bank_out", "2026-04-03T10:00:00", "700.00", { account: a.id })
    const waits = await paid("bank_out", "2026-04-03T11:00:00", "9000.00", { account: a.id, state: "draft" })
    const all = await journal("bank", "?organization=ld")
    expect(all.rows[0]).toMatchObject({ id: waits.id, state: "draft", amount: "9000.00" })
    expect(all.rows.find((one) => one.paperNumber === "318")).toMatchObject({ counterpartyId: buyer.id, purpose: "Müqavilə 1 üzrə", paperDate: "2026-04-01", operation: "customer_payment", bankAccountId: a.id })
    // A draft stands in the list and moves nothing; an account may go below zero (rule D-35).
    const onDay = async (query: string, day: string) => (await journal("bank", `?${query}&day=${day}`)).days.find((one) => one.day === day)
    expect(await onDay(`account=${a.id}`, "2026-04-01")).toEqual({ day: "2026-04-01", start: "0.00", came: "1000.00", went: "400.10", end: "599.90" })
    expect(await onDay(`account=${a.id}`, "2026-04-03")).toEqual({ day: "2026-04-03", start: "599.90", came: "0.00", went: "700.00", end: "-100.10" })
    expect(await onDay("organization=ld", "2026-04-03")).toEqual({ day: "2026-04-03", start: "599.90", came: "50.00", went: "700.00", end: "-50.10" })
    // A day without a payment ends as it began.
    expect(await onDay(`account=${a.id}`, "2026-04-02")).toEqual({ day: "2026-04-02", start: "599.90", came: "0.00", went: "0.00", end: "599.90" })
    const chosen = await journal("bank", `?account=${a.id}&day=2026-04-03`)
    expect(chosen.rows.map((one) => [one.date.slice(0, 10), one.bankAccountId])).toEqual([["2026-04-03", a.id], ["2026-04-03", a.id]])
    expect((await journal("bank", "?organization=ld")).accounts.find((one) => one.id === a.id)?.trend).toEqual([599.9, -100.1])
    // Another company, and who sees no costs.
    as("admin", OTHER)
    expect([(await journal("bank")).rows, (await journal("bank")).total]).toEqual([[], "0.00"])
    as("storekeeper")
    expect((await call(journals.GET(req(`${ACCOUNTING}/money/bank`), ctx({ journal: "bank" })))).status).toBe(403)
    as("accountant")
    expect((await call(journals.GET(req(`${ACCOUNTING}/money/safe`), ctx({ journal: "safe" })))).status).toBe(404)
  })

  it("u3-D-03: the journal of the cash desk — by the payee or payer and the organization; receipts and payments are numbered apart", async () => {
    as("accountant")
    const buyer = await party("customer"), supplier = await party("supplier")
    const numbers: string[] = []
    for (const [kind, who] of [["cash_in", buyer.id], ["cash_in", buyer.id], ["cash_out", supplier.id], ["cash_in", buyer.id], ["cash_out", supplier.id]] as const) numbers.push((await paid(kind, "2024-05-06T10:00:00", "10.00", { party: who })).number)
    expect(numbers).toEqual(["LD00-000001", "LD00-000002", "LD00-000001", "LD00-000003", "LD00-000002"])
    const mine = await journal("cash", `?organization=ld&counterparty=${supplier.id}`)
    expect(mine.rows.map((one) => [one.kind, one.counterpartyId])).toEqual([["cash_out", supplier.id], ["cash_out", supplier.id]])
    expect(mine.parties.map((one) => one.id).sort()).toEqual([buyer.id, supplier.id].sort())
    // Whoever is chosen, the desk holds what it holds.
    expect(mine.days.find((one) => one.day === "2024-05-06")).toEqual({ day: "2024-05-06", start: "0.00", came: "30.00", went: "20.00", end: "10.00" })
  })

  it("u1-A-62a: a payment without an article is posted like any other; the month says where its money went without one", async () => {
    as("accountant")
    const month = (await journal("bank")).today.slice(0, 7), kb = await added({ accountNumber: number() })
    await paid("bank_out", `${month}-01T10:00:00`, "10.00", { account: kb.id, item: "supplied:supplier_payment" })
    const bare = await paid("bank_out", `${month}-01T11:00:00`, "4.00", { account: kb.id, operation: "other_out" })
    // Money moved between our own accounts went nowhere.
    await paid("bank_out", `${month}-01T12:00:00`, "99.00", { account: kb.id, operation: "own_transfer", item: "supplied:own_transfer" })
    const read = await journal("bank", `?account=${kb.id}`)
    expect(read.rows.find((one) => one.id === bare.id)).toMatchObject({ state: "posted", amount: "4.00" })
    expect(read.spent.map((one) => [one.id, one.amount])).toEqual([["supplied:supplier_payment", "10.00"], ["", "4.00"]])
    // An article a payment names is not deleted.
    const own = good<{ item: CashFlowItem }>(await call(articles.POST(req(`${ACCOUNTING}/cash-flow-items`, "POST", { name: "Yanacaq" })))).item
    await paid("cash_out", `${month}-01T13:00:00`, "1.00", { item: own.id })
    expect((await call(article.DELETE(req(`${ACCOUNTING}/cash-flow-items/${own.id}`, "DELETE"), ctx({ id: own.id })))).body.code).toBe("CASH_ITEM_USED")
  })

  it("u1-A-64#031: «Банковские счета» are loaded from a file — the good rows become accounts, a bad one is named with what is wrong with it", async () => {
    as("admin")
    const good1 = number("NABZ"), good2 = number("AIIB"), known = (await list()).accounts[0].accountNumber
    const table = [
      "Təşkilat;Bank;Hesabın nömrəsi;SWIFT;Hesabın valyutası;Hesab növü;Açılış tarixi",
      `LD TEST MMC;Kapital Bank;${good1};AIIBAZ2X;AZN;Depozit (ƏDV);15.03.2026`,
      `1234567891;ABB;${good2};;;;`,
      `;ABB;${number()};;AZN;;`,
      `LD TEST MMC;ABB;${known};;AZN;;`,
      `LD TEST MMC;ABB;AZ00AIIB00000000000000000001;;AZN;;`,
      `LD TEST MMC;ABB;${number()};;USD;Kart;31.02.2026`,
    ].join("\n")
    const send = (apply = false) => {
      const form = new FormData()
      form.set("catalog", "bankAccounts")
      form.set("file", new File([table], "hesablar.csv", { type: "text/csv" }))
      if (apply) form.set("apply", "1")
      return call(load.POST(new NextRequest(`${WAREHOUSE}/file-load`, { method: "POST", body: form })))
    }
    const before = (await list()).accounts.length
    const plan = good<{ good: number; rows: { row: number; problems: { column: string; problem: string }[] }[] }>(await send())
    expect([plan.good, (await list()).accounts.length]).toEqual([2, before])
    expect(plan.rows.filter((one) => one.problems.length).map((one) => [one.row, one.problems.map((problem) => problem.problem)])).toEqual([
      [4, ["whichOrganization"]], [5, ["exists"]], [6, ["badAccount"]], [7, ["unknownAccountKind", "onlyManats", "badDate"]],
    ])
    expect(good<{ created: number }>(await send(true)).created).toBe(2)
    const after = (await list()).accounts
    expect(after.find((one) => one.accountNumber === good1)).toMatchObject({ kind: "vat_deposit", openedOn: "2026-03-15", swiftCode: "AIIBAZ2X", legalEntityId: "ld" })
    expect(after.find((one) => one.accountNumber === good2)).toMatchObject({ kind: "settlement", bankName: "ABB", legalEntityId: "ld" })
    const blank = await load.GET(req(`${WAREHOUSE}/file-load?catalog=bankAccounts`))
    expect([blank.status, blank.headers.get("content-disposition")]).toEqual([200, 'attachment; filename="bankAccounts.xlsx"'])
  })
})

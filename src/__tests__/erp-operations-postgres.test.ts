/**
 * «Операция, введенная вручную» and «Сторно документа» on a real Postgres (ERP card 027; rules D-4.1–D-4.7): entries on
 * any accounts that move nothing else; a document of any kind taken back on a later day while it stays in its month; the
 * sheet «Бухгалтерская справка»; what the database itself refuses. The application connects as a role without SUPERUSER
 * and BYPASSRLS; the tables are made by the migrations; the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { Movements } from "@/lib/erp/movements-store"
import type { OperationCard, OperationHead } from "@/lib/erp/operations-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_operations_${process.pid}_${Date.now()}`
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
const OPERATIONS = `${ACCOUNTING}/operations`
const ORG = "erp-operations-tenant"
const OTHER = "erp-operations-other"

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

interface Doc { id: string; number: string; date: string; state: string; updatedAt: string }
interface Line { debit: string | null; credit: string | null; amount: string | number; debitAbout?: object[]; creditAbout?: object[]; debitQuantity?: string; creditQuantity?: string; content?: string }

describe.skipIf(!databaseUrl)("the entries by hand and the storno of a document on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let linked!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let story!: typeof import("@/app/api/v1/warehouse/stock/items/[id]/route")
  let start!: typeof import("@/app/api/v1/accounting/cost/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let debts!: typeof import("@/app/api/v1/accounting/contracts/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let operation!: typeof import("@/app/api/v1/accounting/operations/[id]/route")
  let mark!: typeof import("@/app/api/v1/accounting/operations/[id]/mark/route")
  let note!: typeof import("@/app/api/v1/accounting/operations/[id]/note/export/route")
  let fresh!: typeof import("@/app/api/v1/accounting/operations/new/route")
  let abouts!: typeof import("@/app/api/v1/accounting/operations/about/route")
  let balances!: typeof import("@/app/api/v1/accounting/operations/balances/route")
  let reversible!: typeof import("@/app/api/v1/accounting/operations/reversible/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  /** An administrator by the role, or a person with one of the profiles. */
  const as = (who: string, orgId = ORG) => {
    const role = who === "admin" ? "admin" : "sales"
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown, cookie = "") => new NextRequest(url, {
    method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const good = <T>(answer: { status: number; body: { data: T } }): T => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const at = (day: string) => `${day}T10:00:00`

  // Documents of the warehouse
  const posted = async (kind: string, day: string, lines: object[], more: object = {}): Promise<Doc> => good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "ld", ...(kind === "opening" ? {} : { warehouseId: "main" }), date: at(day), lines, post: true, ...more,
  }), ctx({ kind })))).document
  const open = async (kind: string, id: string) => good<{ document: Doc }>(await call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))).document
  let count = 0
  const item = async (name = "Mal") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 10 } }))
    return id
  }
  const party = async (kind: "supplier" | "customer", name = "Tərəfdaş") => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name: `${name} ${count}` } }))
    const { contract } = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "ld", counterpartyId: id, number: "1", date: "2026-01-01" }))))
    return { id, name: `${name} ${count}`, contract: contract?.id }
  }
  const line = (itemId: string, quantity: string, price: string, vatRate = "18") => ({ itemId, quantity, price, vatRate })
  const bought = async (goods: string, quantity: string, price: string, day = "2026-01-05", more: object = {}) => posted("receipt", day, [line(goods, quantity, price)], { counterpartyId: (await party("supplier")).id, ...more })

  // «Операции, введенные вручную»
  const send = (body: object) => call(operations.POST(req(OPERATIONS, "POST", { legalEntityId: "ld", ...body })))
  const byHand = async (day: string, lines: Line[], more: object = {}) => good<{ operation: OperationCard }>(await send({ date: at(day), lines, ...more })).operation
  const reverse = async (reversedId: string, day: string, more: object = {}) => good<{ operation: OperationCard }>(await send({ date: at(day), reversedId, ...more })).operation
  const read = async (id: string) => good<{ operation: OperationCard }>(await call(operation.GET(req(`${OPERATIONS}/${id}`), ctx({ id })))).operation
  const change = async (id: string, body: object) => call(operation.PATCH(req(`${OPERATIONS}/${id}`, "PATCH", { legalEntityId: "ld", ...body }), ctx({ id })))
  const marking = async (id: string, marked: boolean) => good<{ operation: OperationCard }>(await call(mark.POST(req(`${OPERATIONS}/${id}/mark`, "POST", { marked }), ctx({ id })))).operation
  const journal = async (query = "") => good<{ operations: OperationHead[]; mayWrite: boolean; today: string }>(await call(operations.GET(req(`${OPERATIONS}${query}`))))

  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  /** An entry in a line: Дт, Кт, the sum. */
  const brief = (one: Movements) => one.entries.map(({ kind, debit, credit, amount }) => [kind, debit.code, credit.code, amount])
  /** Everything the books hold of some goods and of a counterparty. */
  const books = async (itemId: string, counterpartyId = "") => {
    const [stock] = await rows<{ sum: string }>(`SELECT COALESCE(SUM(quantity), 0)::text AS sum FROM wh_balances WHERE "itemId" = $1`, itemId)
    const [value] = await rows<{ quantity: string; amount: string }>(`SELECT COALESCE(SUM(quantity), 0)::text AS quantity, COALESCE(SUM(amount), 0)::text AS amount FROM wh_value_balances WHERE "itemId" = $1`, itemId)
    const [debt] = await rows<{ sum: string }>(`SELECT COALESCE(SUM(amount), 0)::text AS sum FROM erp_settlements WHERE "counterpartyId" = $1`, counterpartyId)
    const [vat] = await rows<{ sum: string }>(`SELECT COALESCE(SUM(vat), 0)::text AS sum FROM erp_vat_events WHERE "counterpartyId" = $1`, counterpartyId)
    return [stock.sum, value.quantity, value.amount, debt.sum, vat.sum].map(Number)
  }
  /** The turnover of an account by all the entries, of documents and by hand: the debit less the credit up to a day. */
  const onAccount = async (code: string, day: string, legalEntityId = "ld") =>
    good<{ balances: Record<string, string> }>(await call(balances.GET(req(`${OPERATIONS}/balances?organization=${legalEntityId}&day=${day}&codes=${encodeURIComponent(code)}`)))).balances[code]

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
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    linked = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    story = await import("@/app/api/v1/warehouse/stock/items/[id]/route")
    start = await import("@/app/api/v1/accounting/cost/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    debts = await import("@/app/api/v1/accounting/contracts/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    operation = await import("@/app/api/v1/accounting/operations/[id]/route")
    mark = await import("@/app/api/v1/accounting/operations/[id]/mark/route")
    note = await import("@/app/api/v1/accounting/operations/[id]/note/export/route")
    fresh = await import("@/app/api/v1/accounting/operations/new/route")
    abouts = await import("@/app/api/v1/accounting/operations/about/route")
    balances = await import("@/app/api/v1/accounting/operations/balances/route")
    reversible = await import("@/app/api/v1/accounting/operations/reversible/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true } } })
        await prisma.erpWarehouse.create({ data: { organizationId: id, id: id === ORG ? "main" : `${id}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      for (const [id, prefix] of [["ld", "LD"], ["split", "SP"], ["sheet", "SH"]]) {
        await prisma.erpLegalEntity.create({ data: {
          organizationId: ORG, id, shortName: id, name: `${prefix} TEST MMC`, prefix,
          ...(id === "sheet" ? { fullName: "SH TEST Məhdud Məsuliyyətli Cəmiyyəti", voen: "1234567891", address: "Bakı, Nizami 5", phone: "+994 12 555 00 00", bankName: "Test Bank", bankAccount: "AZ21NABZ00000000137010001944" } : {}),
        } })
      }
      for (const who of ["storekeeper", "sales", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
    })
    as("admin")
    good(await call(start.PUT(req(`${ACCOUNTING}/cost`, "PUT", { from: "2026-01-01" }))))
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

  it("u4-D-4.1: the journal holds the operations and the stornos with their day, number, sum, «Содержание», organization, comment and who made them; by an organization too", async () => {
    as("accountant")
    const goods = await item()
    as("admin")
    const came = await bought(goods, "2", "10", "2026-01-05")
    as("accountant")
    const made = await byHand("2026-03-01", [{ debit: "731.10", credit: "223.01", amount: "12.5" }], { content: "Bank xidməti", comment: "mart", legalEntityId: "split" })
    const back = await reverse(came.id, "2026-03-02", { content: "Səhv qəbul" })
    const { operations: all, mayWrite, today } = await journal()
    expect([mayWrite, /^\d{4}-\d{2}-\d{2}$/.test(today)]).toEqual([true, true])
    expect(all.find((one) => one.id === made.id)).toMatchObject({
      type: "manual", number: "SP00-000001", date: "2026-03-01T10:00:00", amount: "12.50", content: "Bank xidməti", legalEntityName: "SP TEST MMC", comment: "mart", authorName: "accountant", state: "posted", reversed: null,
    })
    expect(all.find((one) => one.id === back.id)).toMatchObject({ type: "reversal", content: "Səhv qəbul", amount: "-23.60", worth: "-23.60", reversed: { id: came.id, kind: "receipt", number: came.number, sum: "23.60" } })
    // The newest first; one organization when it is asked for.
    expect(all.map((one) => one.date)).toEqual([...all.map((one) => one.date)].sort().reverse())
    expect((await journal("?organization=split")).operations.map((one) => one.id)).toEqual([made.id])
    for (const [who, status, may] of [["viewer", 200, false], ["chief", 200, true], ["storekeeper", 403, false], ["sales", 403, false]] as const) {
      as(who)
      const answer = await call(operations.GET(req(OPERATIONS)))
      expect([answer.status, answer.body?.data?.mayWrite ?? false], who).toEqual([status, may])
      if (!may) expect((await send({ lines: [{ debit: "731.10", credit: "223.01", amount: "1" }] })).status, who).toBe(403)
    }
    as("admin", OTHER)
    expect((await journal()).operations).toEqual([])
    expect((await call(operation.GET(req(`${OPERATIONS}/${made.id}`), ctx({ id: made.id })))).status).toBe(404)
  })

  it("u4-D-4.2: an «Операция» writes entries on any accounts of the chart, with a line of analytics for each kind the account keeps, and is counted by its lines", async () => {
    as("accountant")
    const [goods, supplier] = [await item("Çay"), await party("supplier", "Satıcı")]
    const { accounts, legalEntities } = good<{ accounts: { code: string; group: boolean; about: string[]; quantity: boolean }[]; legalEntities: { id: string }[] }>(await call(fresh.GET(req(`${OPERATIONS}/new`))))
    expect(legalEntities.map((one) => one.id)).toEqual(expect.arrayContaining(["ld", "split"]))
    expect(accounts.find((one) => one.code === "205.01")).toMatchObject({ group: false, quantity: true, about: ["items", "batches"] })
    const { choices, listed } = good<{ choices: { id: string; text: string }[]; listed: boolean }>(await call(abouts.GET(req(`${OPERATIONS}/about?kind=counterparties&search=${encodeURIComponent(supplier.name)}`))))
    expect([choices, listed]).toEqual([[{ id: supplier.id, text: supplier.name }], true])

    const made = await byHand("2026-02-10", [
      { debit: "205.01", credit: "531.01", amount: "100", debitQuantity: "5", debitAbout: [{ kind: "items", id: goods }], creditAbout: [{ kind: "counterparties", id: supplier.id }], content: "Çay" },
      { debit: "731.10", credit: "223.01", amount: "3,50", creditAbout: [{ kind: "bankAccounts", text: "Kapital Bank" }] },
    ], { content: "Düzəliş" })
    expect(made).toMatchObject({ type: "manual", state: "posted", amount: "103.50", content: "Düzəliş", authorName: "accountant", movements: null })
    expect(made.number).toMatch(/^LD00-\d{6}$/)
    const seen = await moves(made.id)
    expect(brief(seen)).toEqual([["manual", "205.01", "531.01", "100.00"], ["manual", "731.10", "223.01", "3.50"]])
    const [first, second] = seen.entries
    expect(first).toMatchObject({ content: "Çay", debit: { quantity: "5.000", unit: "ədəd", about: [{ kind: "items", text: expect.stringContaining("Çay") }] }, credit: { quantity: null, about: [{ kind: "counterparties", text: supplier.name }] } })
    expect(second.credit.about).toEqual([{ kind: "bankAccounts", text: "Kapital Bank" }])
    // The words written once are offered the next time.
    expect(good<{ choices: { text: string }[] }>(await call(abouts.GET(req(`${OPERATIONS}/about?kind=bankAccounts`)))).choices).toContainEqual({ text: "Kapital Bank" })

    // An off-balance account stands alone or with another of its kind.
    expect(brief(await moves((await byHand("2026-02-10", [{ debit: "007", credit: null, amount: "40" }])).id))).toEqual([["manual", "007", "", "40.00"]])
    const wrong = async (one: Line) => { const answer = await send({ lines: [{ debit: "731.10", credit: "223.01", amount: "1" }, one] }); return [answer.status, answer.body.code, answer.body.line, answer.body.field, answer.body.problem] }
    expect(await wrong({ debit: "731.10", credit: null, amount: "1" })).toEqual([400, "LINE_PROBLEM", 2, "credit", "required"])
    expect(await wrong({ debit: "205", credit: "223.01", amount: "1" })).toEqual([400, "LINE_PROBLEM", 2, "debit", "group"])
    expect(await wrong({ debit: "777.77", credit: "223.01", amount: "1" })).toEqual([400, "LINE_PROBLEM", 2, "debit", "unknown"])
    expect(await wrong({ debit: "007", credit: "223.01", amount: "1" })).toEqual([400, "LINE_PROBLEM", 2, "credit", "offBalance"])
    expect(await wrong({ debit: "731.10", credit: "223.01", amount: "-1" })).toEqual([400, "LINE_PROBLEM", 2, "amount", "number"])
    expect(await wrong({ debit: "731.10", credit: "223.01", amount: "" })).toEqual([400, "LINE_PROBLEM", 2, "amount", "required"])
    expect(await wrong({ debit: "205.01", credit: "223.01", amount: "1", debitAbout: [{ kind: "items", text: "typed" }] })).toEqual([400, "LINE_PROBLEM", 2, "debit", "unknown"])
    expect((await send({ lines: [] })).body).toMatchObject({ code: "REQUIRED", field: "lines" })
  })

  it("an «Операция» is written again, marked and unmarked: the books hold one version; a stale window and a second press change nothing", async () => {
    as("accountant")
    const day = "2026-02-11"
    const before = Number(await onAccount("731.10", day))
    const key = "press-operation-1"
    const [one, two] = await Promise.all([1, 2].map(() => send({ date: at(day), key, lines: [{ debit: "731.10", credit: "223.01", amount: "10" }] })))
    expect(good<{ operation: OperationCard }>(one).operation.id).toBe(good<{ operation: OperationCard }>(two).operation.id)
    const { id, updatedAt } = good<{ operation: OperationCard }>(one).operation
    expect(Number(await onAccount("731.10", day)) - before).toBe(10)
    const again = good<{ operation: OperationCard }>(await change(id, { date: at(day), updatedAt, lines: [{ debit: "731.10", credit: "223.01", amount: "7" }] })).operation
    expect([again.amount, Number(await onAccount("731.10", day)) - before, brief(await moves(id))]).toEqual(["7.00", 7, [["manual", "731.10", "223.01", "7.00"]]])
    expect(await change(id, { date: at(day), updatedAt, lines: [{ debit: "731.10", credit: "223.01", amount: "9" }] })).toMatchObject({ status: 409, body: { code: "DOCUMENT_STALE" } })
    expect((await marking(id, true)).state).toBe("marked")
    expect(Number(await onAccount("731.10", day)) - before).toBe(0)
    expect((await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).body.code).toBe("DOCUMENT_NOT_POSTED")
    expect(await change(id, { date: at(day), updatedAt: (await read(id)).updatedAt, lines: [{ debit: "731.10", credit: "223.01", amount: "9" }] })).toMatchObject({ status: 409, body: { code: "DOCUMENT_MARKED" } })
    expect((await marking(id, false)).state).toBe("posted")
    expect(Number(await onAccount("731.10", day)) - before).toBe(7)
    // The correction is a technical pair: the version of an accountant is one.
    expect(await rows(`SELECT COUNT(*)::int AS "own" FROM erp_postings WHERE "documentId" = $1 AND accounting`, id)).toEqual([{ own: 2 }])
  })

  it("u4-D-4.3#027: an «Операция» on the accounts of goods and of debts moves neither the warehouses, nor the cost, nor the debts, nor the VAT — only the ledger has its sum", async () => {
    as("admin")
    const [goods, supplier] = [await item(), await party("supplier")]
    const came = await bought(goods, "10", "10", "2026-01-05", { counterpartyId: supplier.id })
    const [held, stock, debt] = [await books(goods, supplier.id), Number(await onAccount("205.01", "2026-02-12")), Number(await onAccount("531.01", "2026-02-12"))]
    expect(held).toEqual([10, 10, 100, 118, 18])
    const made = await byHand("2026-02-12", [{ debit: "731.09", credit: "205.01", amount: "30", creditQuantity: "3", creditAbout: [{ kind: "items", id: goods }] }, { debit: "531.01", credit: "223.01", amount: "50", debitAbout: [{ kind: "counterparties", id: supplier.id }] }])
    expect(await books(goods, supplier.id)).toEqual(held)
    expect([Number(await onAccount("205.01", "2026-02-12")) - stock, Number(await onAccount("531.01", "2026-02-12")) - debt]).toEqual([-30, 50])
    for (const table of ["wh_stock_moves", "wh_value_entries", "erp_facts", "erp_settlements", "erp_vat_events"]) expect(await rows(`SELECT 1 FROM "${table}" WHERE "documentId" = $1`, made.id), table).toEqual([])
    // It stands apart from the entries of documents: the checks of slices 2 and 5 show it by a line of its own.
    expect(await rows(`SELECT SUM(amount) FILTER (WHERE manual)::text AS hand, COUNT(*) FILTER (WHERE NOT manual)::int AS others FROM acc_ledger($1, '2026-02-12', '2026-02-12') WHERE "documentId" = $2`, ORG, made.id)).toEqual([{ hand: "80.00", others: 0 }])
    expect((await moves(came.id)).entries).toHaveLength(2)
  })

  it("u4-D-4.4: the storno takes a document back on its own day out of every book, while the document stays in its month as it was", async () => {
    as("admin")
    const [goods, supplier] = [await item(), await party("supplier")]
    const came = await bought(goods, "10", "10", "2026-01-20", { counterpartyId: supplier.id })
    const before = await moves(came.id)
    const january = await onAccount("205.01", "2026-01-31")
    const shown = good<{ document: { id: string; reversals: object[] }; effect: object; movements: Movements }>(await call(reversible.GET(req(`${OPERATIONS}/reversible?document=${came.id}`))))
    expect(shown).toMatchObject({ document: { id: came.id, sum: "118.00", reversals: [] }, effect: { goods: [{ quantity: "10.000", unit: "ədəd" }], debts: [{ side: "supplier", party: supplier.name, amount: "118.00" }], vat: [{ side: "purchase", amount: "18.00" }] } })
    const back = await reverse(came.id, "2026-02-03")
    expect(await books(goods, supplier.id)).toEqual([0, 0, 0, 0, 0])
    expect(back).toMatchObject({ type: "reversal", date: "2026-02-03T10:00:00", amount: "-118.00", worth: "-118.00", effect: { goods: [{ quantity: "-10.000" }], debts: [{ amount: "-118.00" }], vat: [{ amount: "-18.00" }] } })
    // The month of the document keeps its figures: the goods, the entries and the document itself.
    expect([await onAccount("205.01", "2026-01-31"), await moves(came.id), (await open("receipt", came.id)).state]).toEqual([january, before, "posted"])
    expect(await rows(`SELECT to_char(date, 'YYYY-MM-DD') AS day, quantity::text AS quantity, direction FROM wh_stock_moves WHERE "itemId" = $1 ORDER BY date`, goods)).toEqual([{ day: "2026-01-20", quantity: "10.000", direction: "in" }, { day: "2026-02-03", quantity: "-10.000", direction: "in" }])
    // The invoice is on the debts twice and owes nothing; the tree of the document and the story of the goods name the storno.
    const list = good<{ totals?: object; contracts: { debt?: string }[] }>(await call(debts.GET(req(`${ACCOUNTING}/contracts?side=supplier&party=${supplier.id}`))))
    expect(JSON.stringify(list)).not.toContain('"debt":"118.00"')
    const tree = good<{ linked: { id: string; kind: string; total: string | null }[] }>(await call(linked.GET(req(`${WAREHOUSE}/documents/receipt/${came.id}/linked`), ctx({ kind: "receipt", id: came.id })))).linked
    expect(tree).toEqual([expect.objectContaining({ id: came.id, kind: "receipt" }), expect.objectContaining({ id: back.id, kind: "operation", total: null })])
    const told = good<{ item: { moves: { documentId: string; kind: string; change: string; counterpartyName: string }[] } }>(await call(story.GET(req(`${WAREHOUSE}/stock/items/${goods}`), ctx({ id: goods })))).item.moves
    expect(told.map((one) => [one.documentId, one.kind, one.change, one.counterpartyName])).toEqual([[back.id, "operation", "-10.000", supplier.name], [came.id, "receipt", "10.000", supplier.name]])
    // A second storno is seen before it is made: the goods are gone, and the books refuse it.
    expect(good<{ document: { reversals: { id: string }[] } }>(await call(reversible.GET(req(`${OPERATIONS}/reversible?document=${came.id}`)))).document.reversals.map((one) => one.id)).toEqual([back.id])
    expect(await send({ date: at("2026-02-04"), reversedId: came.id })).toMatchObject({ status: 409, body: { code: "NEGATIVE_STOCK" } })
    // Marked, the storno lets the document stand again; unmarked, it takes it back once more.
    await marking(back.id, true)
    expect(await books(goods, supplier.id)).toEqual([10, 10, 100, 118, 18])
    await marking(back.id, false)
    expect(await books(goods, supplier.id)).toEqual([0, 0, 0, 0, 0])
  })

  it("u4-D-4.4: documents of every kind are taken back; the entries of the two together are nothing, and the goods return to the batch they left", async () => {
    as("admin")
    const customer = await party("customer")
    const goods = await item()
    await bought(goods, "20", "7", "2026-01-06")
    const start = await books(goods)
    const kinds: [string, object[], object][] = [
      ["sale", [line(goods, "2", "15")], { counterpartyId: customer.id }], ["writeoff", [{ itemId: goods, quantity: "1" }], {}], ["requisition", [{ itemId: goods, quantity: "3" }], {}],
      ["transfer", [{ itemId: goods, quantity: "4" }], { toWarehouseId: "second" }], ["surplus", [line(goods, "5", "9", "none")], {}],
    ]
    for (const [kind, lines, more] of kinds) {
      const made = await posted(kind, "2026-01-25", lines, more)
      const whole = await moves(made.id)
      const back = await reverse(made.id, "2026-02-05")
      const taken = await moves(back.id)
      expect(brief(taken), kind).toEqual(brief(whole).map(([of, debit, credit, amount]) => [of, debit, credit, `-${amount}`]))
      expect(taken.document.reversed, kind).toMatchObject({ id: made.id, kind })
      expect(await books(goods, customer.id), kind).toEqual(start)
      const [layers] = await rows<{ count: number }>(`SELECT COUNT(*)::int AS count FROM wh_value_balances WHERE "itemId" = $1 AND quantity <> 0`, goods)
      expect(layers.count, kind).toBe(1)
    }
    // An «Операция» is taken back too; a storno of it is its entries with a minus.
    const hand = await byHand("2026-01-25", [{ debit: "731.10", credit: "223.01", amount: "8" }])
    expect(brief(await moves((await reverse(hand.id, "2026-02-05")).id))).toEqual([["manual", "731.10", "223.01", "-8.00"]])
  })

  it("the storno goes by the accounts of the document, whatever rules stand on its own day; and follows the document when its cost is counted anew", async () => {
    as("admin")
    const [goods, customer] = [await item(), await party("customer")]
    await bought(goods, "10", "10", "2026-01-07")
    const sold = await posted("sale", "2026-01-26", [line(goods, "2", "20")], { counterpartyId: customer.id })
    good(await call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { legalEntityId: "", role: "income", groupKey: "goods", validFrom: "2026-02-01", accountCode: "601.03" }))))
    expect(brief(await moves((await posted("sale", "2026-02-06", [line(goods, "1", "20")], { counterpartyId: customer.id })).id))[1]).toEqual(["sale.revenue", "211.01", "601.03", "23.60"])
    const back = await reverse(sold.id, "2026-02-06")
    expect(brief(await moves(back.id))).toEqual([["sale.cost", "701.01", "205.01", "-20.00"], ["sale.revenue", "211.01", "601.01.1", "-47.20"], ["sale.vat", "211.01", "521.02", "-7.20"]])
    // A receipt of an earlier day is posted late: the sale is counted again with it, and the storno after the sale.
    await bought(goods, "10", "4", "2026-01-06")
    for (let after: object | null = null, asked = 0; asked === 0 || after; asked += 1) {
      const counted: { failed: object[]; next: object | null } = good(await call(start.POST(req(`${ACCOUNTING}/cost`, "POST", { after }))))
      expect(counted.failed).toEqual([])
      after = counted.next
    }
    expect(brief(await moves(sold.id))[0]).toEqual(["sale.cost", "701.01", "205.01", "8.00"])
    expect(brief(await moves(back.id))[0]).toEqual(["sale.cost", "701.01", "205.01", "-8.00"])
    expect((await books(goods)).slice(0, 3)).toEqual([19, 19, 136])
  })

  it("only a posted document of the same organization that wrote something is taken back", async () => {
    as("admin")
    const goods = await item()
    const came = await bought(goods, "3", "10", "2026-01-08")
    const draft = good<{ document: Doc }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", { comment: "", legalEntityId: "ld", warehouseId: "main", date: at("2026-01-08"), lines: [line(goods, "1", "10")] }), ctx({ kind: "receipt" })))).document
    const counted = await posted("stocktaking", "2026-01-09", [{ itemId: goods, quantity: "3" }])
    const refused = async (body: object) => { const answer = await send({ date: at("2026-02-07"), ...body }); return [answer.status, answer.body.code] }
    expect(await refused({ reversedId: draft.id })).toEqual([409, "REVERSED_NOT_POSTED"])
    expect(await refused({ reversedId: counted.id })).toEqual([404, "REVERSED_NOT_FOUND"])
    expect(await refused({ reversedId: "nobody" })).toEqual([404, "REVERSED_NOT_FOUND"])
    expect(await refused({ reversedId: came.id, legalEntityId: "split" })).toEqual([409, "REVERSED_OTHER_ORGANIZATION"])
    // Each kind has a row of numbers of its own: the receipt is found with the operations of its number.
    const { documents: found } = good<{ documents: { id: string; kind: string; number: string }[] }>(await call(reversible.GET(req(`${OPERATIONS}/reversible?organization=ld&search=${encodeURIComponent(came.number)}`))))
    expect(found.every((one) => one.number === came.number)).toBe(true)
    expect(found.filter((one) => one.kind === "receipt").map((one) => one.id)).toEqual([came.id])
    const { documents: every } = good<{ documents: { id: string; kind: string }[] }>(await call(reversible.GET(req(`${OPERATIONS}/reversible`))))
    expect(every.some((one) => one.kind === "stocktaking" || one.id === draft.id)).toBe(false)
    as("admin", OTHER)
    expect((await call(operations.POST(req(OPERATIONS, "POST", { legalEntityId: "ld", reversedId: came.id })))).status).toBe(404)
  })

  it("u4-D-4.5: the storno has the number, the day, the organization, the document, the sum, «Содержание», the entries, the comment and who made it; writing it is all there is", async () => {
    as("chief")
    const [goods, supplier] = [await item(), await party("supplier")]
    as("admin")
    const came = await bought(goods, "4", "25", "2026-01-11", { counterpartyId: supplier.id })
    as("chief")
    const back = await reverse(came.id, "2026-02-08", { content: "Qaimə səhv yazılıb", comment: "zəng etdilər" })
    expect(back).toMatchObject({
      number: expect.stringMatching(/^LD00-\d{6}$/), date: "2026-02-08T10:00:00", legalEntityName: "LD TEST MMC", reversed: { id: came.id, number: came.number, counterpartyName: supplier.name }, amount: "-118.00", content: "Qaimə səhv yazılıb", comment: "zəng etdilər", authorName: "chief", state: "posted", lines: [],
    })
    // The document must be named, and stays named; there is no command to post it.
    expect((await change(back.id, { date: at("2026-02-08"), updatedAt: back.updatedAt, lines: [{ debit: "731.10", credit: "223.01", amount: "1" }] })).body).toMatchObject({ code: "REQUIRED", field: "reversedId" })
    expect(Object.keys(operation)).toEqual(["GET", "PATCH"])
    const other = await (async () => { as("admin"); const one = await bought(goods, "1", "10", "2026-01-12"); as("chief"); return one })()
    const turned = good<{ operation: OperationCard }>(await change(back.id, { date: at("2026-02-09"), updatedAt: back.updatedAt, reversedId: other.id })).operation
    expect([turned.reversed?.id, turned.amount, turned.number, (await books(goods, supplier.id)).slice(0, 4)]).toEqual([other.id, "-11.80", back.number, [4, 4, 100, 118]])
  })

  it("u4-D-4.5a: in «ДтКт» the storno has the document's own accounts, its settlement document and batch, the sum and the quantity below zero, the day of its own and the same tabs", async () => {
    as("admin")
    const [goods, supplier, customer] = [await item(), await party("supplier"), await party("customer")]
    const came = await bought(goods, "6", "10", "2026-01-13", { counterpartyId: supplier.id })
    const [whole, taken] = [await moves(came.id), await moves((await reverse(came.id, "2026-02-10")).id)]
    expect(taken.entries.map((one) => [one.debit.code, one.credit.code, one.debit.quantity, one.amount])).toEqual([["205.01", "531.01", "-6.000", "-60.00"], ["241.03", "531.01", null, "-10.80"]])
    expect(taken.entries.map((one) => [one.debit.about, one.credit.about])).toEqual(whole.entries.map((one) => [one.debit.about, one.credit.about]))
    expect([taken.owed, taken.vatOffsets]).toMatchObject([[{ party: supplier.name, document: { id: came.id }, net: "-60.00", vat: "-10.80" }], [{ charged: "-60.00", chargedVat: "-10.80" }]])
    // «Реализация» on 49,86 with the VAT split out of the revenue, as it was seen: three entries with a minus, −149,86 together.
    const firm = { legalEntityId: "wholesale" }
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: firm.legalEntityId, shortName: "wholesale", name: "L3 TEST MMC", prefix: "L3" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: firm.legalEntityId, validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    for (const [kind, one] of [["supplier", supplier], ["customer", customer]] as const) good(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, ...firm, counterpartyId: one.id, number: "2", date: "2026-01-01" }))))
    const batch = await posted("receipt", "2026-01-14", [line(goods, "5", "100")], { ...firm, counterpartyId: supplier.id })
    const sale = await posted("sale", "2026-01-28", [line(goods, "1", "49.86")], { ...firm, counterpartyId: customer.id, priceMode: "in_sum" })
    const back = good<{ operation: OperationCard }>(await send({ ...firm, date: "2026-02-18T12:00:00", reversedId: sale.id })).operation
    const [sold, storno] = [await moves(sale.id), await moves(back.id)]
    expect(brief(storno).map(([, ...entry]) => entry).sort()).toEqual([["211.01", "217.АВ", "-7.61"], ["211.01", "601.01.1", "-42.25"], ["701.01", "205.01", "-100.00"]])
    expect([back.amount, new Set(storno.entries.map((one) => one.date))]).toEqual(["-149.86", new Set(["2026-02-18T12:00:00"])])
    const quantities = (one: Movements) => one.entries.map((entry) => entry.credit.quantity)
    expect(quantities(storno)).toEqual(quantities(sold).map((quantity) => quantity && `-${quantity}`))
    expect(quantities(storno)).toContain("-1.000")
    expect(storno.entries.map((one) => [one.debit.about, one.credit.about])).toEqual(sold.entries.map((one) => [one.debit.about, one.credit.about]))
    expect(JSON.stringify(storno.entries.find((one) => one.debit.code === "701.01")!.credit.about)).toContain(batch.number)
    const tabs = (one: Movements) => [one.owed, one.due, one.vatOffsets, one.saleVat, one.saleSettlements].map((rows) => rows.length)
    expect(tabs(storno)).toEqual(tabs(sold))
    expect([storno.due[0], storno.saleVat[0]]).toMatchObject([{ document: { id: sale.id }, net: "-42.25", vat: "-7.61" }, { vat: "-7.61" }])
    // «Содержание», when a person writes none, names the document in the program's words.
    const { accountingNote } = await import("@/lib/erp/accounting-note")
    expect((await rls.runWithTenant(ORG, () => accountingNote(ORG, back, "az"))).content).toMatch(new RegExp(`^".+ ${sale.number}.+" sənədinin stornosu$`))
  })

  it("u4-D-4.6: «Бухгалтерская справка» is printed for an «Операция» and for a storno by whoever reads the books", async () => {
    as("admin")
    const came = await bought(await item(), "2", "10", "2026-01-14")
    const [hand, back] = [await byHand("2026-02-11", [{ debit: "731.10", credit: "223.01", amount: "5" }]), await reverse(came.id, "2026-02-11")]
    for (const { id } of [hand, back]) for (const who of ["admin", "accountant", "viewer"]) {
      as(who)
      const answer = await note.GET(req(`${OPERATIONS}/${id}/note/export`), ctx({ id }))
      expect([answer.status, answer.headers.get("content-type")], who).toEqual([200, "application/pdf"])
      expect(Buffer.from(await answer.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    }
    as("storekeeper")
    expect((await note.GET(req(`${OPERATIONS}/${hand.id}/note/export`), ctx({ id: hand.id }))).status).toBe(403)
  })

  it("u4-D-4.7: the sheet has the organization with its requisites, «Содержание операции», both sides with the account, the analytics and the quantity, the sum, «Содержание проводки», who made it, and the number without the prefix", async () => {
    as("accountant")
    const goods = await item("Şəkər")
    const made = await byHand("2026-02-12", [
      { debit: "205.01", credit: "611.10", amount: "1234.5", debitQuantity: "7", debitAbout: [{ kind: "items", id: goods }], content: "Tapılan mal" }, { debit: "007", credit: null, amount: "10" },
    ], { legalEntityId: "sheet", content: "Anbarda düzəliş" })
    const { accountingNote } = await import("@/lib/erp/accounting-note")
    const sheet = await rls.runWithTenant(ORG, () => accountingNote(ORG, made, "ru"))
    expect(made.number).toBe("SH00-000001")
    expect(sheet).toMatchObject({
      organization: "SH TEST Məhdud Məsuliyyətli Cəmiyyəti", requisites: ["VÖEN 1234567891 · Bakı, Nizami 5 · тел. +994 12 555 00 00", "р/с AZ21NABZ00000000137010001944, Test Bank"],
      title: "Бухгалтерская справка № 1 от 12.02.2026", content: "Anbarda düzəliş", performer: "accountant", words: { performer: "Исполнитель", signature: "подпись", name: "расшифровка подписи", entryContent: "Содержание проводки" },
      rows: [
        { debit: { account: "205.01", about: [expect.stringContaining("Şəkər")], quantity: expect.stringMatching(/^7/) }, credit: { account: "611.10", quantity: "" }, content: "Tapılan mal" },
        { debit: { account: "007" }, credit: { account: "", about: [], quantity: "" }, content: "" },
      ],
    })
    expect(sheet.rows[0].amount.replace(/\s/g, "")).toBe("1234,50")
    expect(sheet.total.replace(/\s/g, "")).toBe("1244,50")
    expect(JSON.stringify(sheet.words)).not.toMatch(/алют/)
    // The sheet of a storno names the document it takes back, and its entries with a minus.
    as("admin")
    const came = await bought(goods, "2", "10", "2026-01-15")
    const back = await rls.runWithTenant(ORG, async () => accountingNote(ORG, await reverse(came.id, "2026-02-12"), "ru"))
    expect(back.content).toBe(`Сторно документа "Приход ${came.number} от 15.01.2026"`)
    expect(back.rows.map((one) => [one.debit.account, one.credit.account, one.amount.replace(/\s/g, "").replace("−", "-"), one.content])).toEqual([["205.01", "531.01", "-20,00", "Поступление товаров"], ["241.03", "531.01", "-3,60", "Поступление товаров"]])
  })

  it("the database itself: a minus only in a storno, an «Операция» only entries, a kept entry is not changed", async () => {
    as("admin")
    const goods = await item()
    const came = await bought(goods, "10", "10", "2026-01-16")
    const hand = await byHand("2026-02-13", [{ debit: "731.10", credit: "223.01", amount: "5" }])
    const posting = (documentId: string, kind: string, line: string) => `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'stray', '${documentId}', 9, '${kind}', true, '2026-02-13 10:00'); ${line} COMMIT;`
    const fact = (documentId: string, amount: number) => `INSERT INTO erp_facts ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", kind, date, amount, "itemId") VALUES ('${ORG}', 'stray', 1, '${documentId}', 'ld', 'purchase.goods', '2026-02-13 10:00', ${amount}, '${goods}');`
    const move = (documentId: string, quantity: number) => `INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity, direction) VALUES ('${ORG}', 'stray', 1, '${documentId}', 'ld', '${goods}', 'main', '2026-02-13 10:00', ${quantity}, 'in');`
    const entry = (documentId: string, amount: number) => `INSERT INTO acc_entries ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", date, "rowNo", debit, credit, amount) VALUES ('${ORG}', 'stray', 1, '${documentId}', 'ld', '2026-02-13 10:00', 1, '731.10', '223.01', ${amount});`
    const run = (statement: string) => () => sql(scratch!.adminDb, statement)
    for (const kind of ["regular", "opening"]) expect(run(posting(came.id, kind, fact(came.id, -5))), kind).toThrow(/below zero/)
    for (const kind of ["regular", "opening", "manual"]) expect(run(posting(came.id, kind, move(came.id, -1))), kind).toThrow(/below zero/)
    expect(run(posting(hand.id, "manual", entry(hand.id, -5)))).toThrow(/below zero/)
    expect(run(posting(came.id, "regular", entry(came.id, 5)))).toThrow(/keeps no entries of its own/)
    expect(run(posting(hand.id, "manual", `${entry(hand.id, 5)} ${move(hand.id, 1)}`))).toThrow(/moves the books of documents/)
    expect(run(`SET app.org_id = '${ORG}'; UPDATE acc_entries SET amount = 1 WHERE "documentId" = '${hand.id}'`)).toThrow()
    await expect(rows(`DELETE FROM acc_entries WHERE "documentId" = $1`, hand.id)).rejects.toThrow()
  })
})

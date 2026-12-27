/**
 * «Закрытие месяца» on a real Postgres (ERP card 044; rules D-5.1–D-5.8, D-7.16, D-7.17): the operations of a month and what each is now, the closing that posts
 * again only what was entered late, the document of an operation, and what a later change does to a closed month. Written and read by the real routes; the
 * application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { reportLists } from "@/lib/erp/month-close"
import { reportHeading } from "@/lib/erp/month-close-pdf"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_mon_${process.pid}_${Date.now()}`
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
const ORG = "erp-mon-tenant"
const OTHER = "erp-mon-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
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
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances", "20270410090000_erp_opening_check", "20270411090000_erp_month_close",
]

describe.skipIf(!databaseUrl)("the closing of a month, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let reportRoute!: typeof import("@/app/api/v1/accounting/month/report/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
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
  const costOf = async (id: string, kind = "writeoff") => good<{ document: Card }>(await call(one.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))).document.cost?.total ?? null
  const press = async (kind: string, id: string, action: "post" | "unpost") => good(await call((action === "post" ? post : unpost).POST(req(`${WAREHOUSE}/documents/${kind}/${id}/${action}`, "POST", {}), ctx({ kind, id }))))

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
  const count = async (statement: string, ...values: unknown[]) => Number((await rows<{ n: string }>(`SELECT COUNT(*)::text AS n FROM ${statement}`, ...values))[0].n)
  const postings = (entity: string) => count(`erp_postings p JOIN erp_documents d ON d.id = p."documentId" WHERE d."legalEntityId" = $1`, entity)
  const papers = (entity: string) => rows<{ number: string; state: string; date: string }>(`SELECT number, state, to_char(date, 'YYYY-MM-DD"T"HH24:MI:SS') AS date FROM erp_documents WHERE "legalEntityId" = $1 AND kind = 'month_operation' ORDER BY date`, entity)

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
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    reportRoute = await import("@/app/api/v1/accounting/month/report/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    one = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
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

  it("u4-D-5.1, u4-D-5.3: the month has its operations in the order they are carried out; there is no adjustment of goods where no goods are", async () => {
    as("chief")
    const [shop, office] = [await firm(), await firm()]
    await bring(shop, "2026-02-05", "10", "100")
    const january = await month(shop, "2026-01"), february = await page(shop, "2026-02")
    // Goods came in February: January has nothing to adjust.
    expect([states(january), states(february.month)]).toEqual([[["repost", "none"]], [["repost", "none"], ["cost_adjustment", "none"]]])
    expect([february.month.state, february.month.counts, february.mayClose]).toEqual(["none", { done: 0, repeat: 0, failed: 0, skipped: 0, none: 2 }, true])
    expect(states(await month(office, "2026-02"))).toEqual([["repost", "none"]])
    // Opened without a month, it is the earliest that is over and waits.
    expect((await page(shop)).month.month).toBe("2026-02")
  })

  it("u4-D-5.2: «Выполнено», «Не выполнено», «Необходимо повторить» and «Выполнено с ошибками» are counted, and make the state of the month", async () => {
    as("chief")
    const entity = await firm()
    const came = await bring(entity, "2026-01-05", "10", "100")
    await take(entity, "2026-01-20", "10")
    expect(await close(entity, "2026-01")).toEqual({ closed: ["2026-01"], turns: 1 })
    const done = await month(entity, "2026-01")
    expect([done.state, done.counts, done.operations.map((one) => one.authorName), done.recountFrom]).toEqual(["done", { done: 2, repeat: 0, failed: 0, skipped: 0, none: 0 }, ["chief", "chief"], null])
    // One of them cancelled weighs more than the one that is done.
    good(await ask({ action: "cancel", legalEntityId: entity, month: "2026-01", operation: "cost_adjustment" }))
    expect([(await month(entity, "2026-01")).state, (await month(entity, "2026-01")).counts]).toEqual(["none", { done: 1, repeat: 0, failed: 0, skipped: 0, none: 1 }])
    await close(entity, "2026-01")
    // Goods entered with an earlier day: both are to be repeated.
    const early = await bring(entity, "2026-01-02", "5", "80")
    expect([(await month(entity, "2026-01")).state, (await month(entity, "2026-01")).counts.repeat]).toEqual(["repeat", 2])
    await close(entity, "2026-01")
    expect([(await month(entity, "2026-01")).state, came.id === early.id]).toEqual(["done", false])
    // Goods found before the cost was kept have no price: posted again, such a document is refused and named, and the month is «Выполнено с ошибками».
    const shop = await firm()
    const costFrom = (from: string | null) => rls.runWithRlsBypass(() => prisma.erpPostingSettings.updateMany({ where: { organizationId: ORG }, data: { costFrom: from ? new Date(`${from}T00:00:00Z`) : null } }))
    await costFrom(null)
    const found = await document("surplus", shop, "2026-01-10", "3")
    await costFrom("2025-12-01")
    await bring(shop, "2026-01-05", "10", "100")
    await close(shop, "2026-01")
    const wrong = await month(shop, "2026-01")
    expect([wrong.state, states(wrong), wrong.operations[0].problems]).toEqual(["failed", [["repost", "failed"], ["cost_adjustment", "done"]], [{ id: found.id, kind: "surplus", number: found.number, date: "2026-01-10T12:00:00", code: "PRICE_REQUIRED" }]])
    // It is tried again each time «Закрыть» is pressed, not passed over.
    expect([wrong.toClose, (await close(shop, "2026-01")).closed]).toEqual([["2026-01"], ["2026-01"]])
  })

  it("u4-D-5.4: by FIFO «Корректировка стоимости» is carried out and gives no entry; its document stands on the last second of the month, and the month's own are not changed", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    const taken = await take(entity, "2026-01-20", "4")
    const before = await postings(entity)
    await close(entity, "2026-01")
    expect([await papers(entity), await postings(entity), await costOf(taken.id)]).toEqual([[{ number: "L300-000001", state: "posted", date: "2026-01-31T23:59:59" }], before, "400.00"])
    const { document: paper } = (await month(entity, "2026-01")).operations[1]
    const shown = good<{ movements: { entries: unknown[]; document: { number: string; kind: string } } }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${paper!.id}`)))).movements
    expect([shown.entries, shown.document.number, shown.document.kind]).toEqual([[], "L300-000001", "month_operation"])
    // The document opens its month.
    expect(good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?document=${paper!.id}`)))).month).toMatchObject({ month: "2026-01", legalEntityId: entity })
    // It is one of its month, whoever writes to the base.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`INSERT INTO erp_documents ("organizationId", id, "legalEntityId", kind, operation, number, "numberYear", date, state, "priceMode") SELECT "organizationId", 'second', "legalEntityId", kind, operation, 'L300-000099', "numberYear", date, state, "priceMode" FROM erp_documents WHERE id = $1`, paper!.id))).rejects.toThrow()
  })

  it("u4-D-5.4a: what the client's own program closes is not done here: the income and the cost of January stay on their accounts, and no tax is counted", async () => {
    as("chief")
    const entity = await firm(), buyer = `party-${++nth}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: buyer, name: "LD Alıcı MMC" } }))
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "customer", legalEntityId: entity, counterpartyId: buyer, number: "1" })))).contract.id
    await bring(entity, "2026-01-05", "10", "100")
    await document("sale", entity, "2026-01-06", "10", { priceMode: "on_top", counterpartyId: buyer, contractId: contract }, { price: "200", vatRate: "18" })
    await close(entity, "2026-01")
    const left = await rows<{ account: string; sum: string }>(`SELECT account, SUM(sum)::text AS sum FROM (SELECT debit AS account, amount AS sum FROM acc_ledger($1, '2026-01-01'::date, '2026-01-31'::date) WHERE "legalEntityId" = $2 UNION ALL SELECT credit, -amount FROM acc_ledger($1, '2026-01-01'::date, '2026-01-31'::date) WHERE "legalEntityId" = $2) x WHERE account LIKE '601%' OR account LIKE '701%' OR account LIKE '801%' OR account LIKE '901%' OR account LIKE '521.04%' GROUP BY account ORDER BY account`, ORG, entity)
    expect(left).toEqual([{ account: "601.01.1", sum: "-2000.00" }, { account: "701.01", sum: "1000.00" }])
    expect((await month(entity, "2026-01")).operations.map((one) => one.operation)).toEqual(["repost", "cost_adjustment"])
  })

  it("u4-D-5.6: a document entered late makes its month and those after it «Необходимо повторить» from its own month; the recount goes through them in their order", async () => {
    as("chief")
    const entity = await firm()
    // The seen example of late goods: 100 × 100 in January, 100 × 120 in February, 100 taken on 15 February.
    await bring(entity, "2026-01-05", "100", "100")
    await bring(entity, "2026-02-10", "100", "120")
    const taken = await take(entity, "2026-02-15", "100")
    expect(await close(entity, "2026-02")).toEqual({ closed: ["2026-01", "2026-02"], turns: 1 })
    expect([(await month(entity, "2026-01")).state, (await month(entity, "2026-02")).state, await costOf(taken.id)]).toEqual(["done", "done", "10000.00"])
    // Twenty more left on 20 January: the later document is as it was until it is posted again.
    const late = await take(entity, "2026-01-20", "20")
    const now = await month(entity, "2026-02")
    expect([await costOf(late.id), await costOf(taken.id)]).toEqual(["2000.00", "10000.00"])
    expect([now.state, now.recountFrom, now.toClose, now.operations[0].changedFrom, (await month(entity, "2026-01")).state]).toEqual(["repeat", "2026-01", ["2026-01", "2026-02"], "2026-01-20", "repeat"])
    expect((await close(entity, "2026-02")).closed).toEqual(["2026-01", "2026-02"])
    expect([await costOf(late.id), await costOf(taken.id)]).toEqual(["2000.00", "10400.00"])
    const again = await month(entity, "2026-02")
    expect([again.state, again.recountFrom, (await month(entity, "2026-01")).state]).toEqual(["done", null, "done"])
    // A document of March does not touch what is closed before it; one moved out of January does.
    await take(entity, "2026-03-01", "1")
    expect((await month(entity, "2026-02")).state).toBe("done")
    await press("writeoff", late.id, "unpost")
    expect([(await month(entity, "2026-01")).state, (await month(entity, "2026-01")).operations[0].changedFrom]).toEqual(["repeat", "2026-01-20"])
    await close(entity, "2026-03")
    expect([await costOf(taken.id), (await month(entity, "2026-03")).state]).toEqual(["10000.00", "done"])
  })

  it("u4-D-5.7: pressed again without a new document, the closing adds nothing; what is done stays with who did it", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await take(entity, "2026-01-20", "4")
    await close(entity, "2026-01")
    const first = await month(entity, "2026-01"), stood = [await postings(entity), await papers(entity)]
    as("admin")
    expect(await close(entity, "2026-01")).toEqual({ closed: [], turns: 1 })
    expect([await month(entity, "2026-01"), await postings(entity), await papers(entity)]).toEqual([first, ...stood])
    // Two presses at once make one document of each operation.
    as("chief")
    good(await ask({ action: "cancel", legalEntityId: entity, month: "2026-01", operation: "cost_adjustment" }))
    const both = await Promise.all([ask({ action: "close", legalEntityId: entity, month: "2026-01" }), ask({ action: "close", legalEntityId: entity, month: "2026-01" })])
    expect(both.map((one) => one.status)).toContain(200)
    expect([await papers(entity), (await month(entity, "2026-01")).state]).toEqual([stood[1], "done"])
  })

  it("u4-D-5.8: an operation is carried out and cancelled by itself; cancelled, it has no entries to show and keeps its number", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    const run = (operation: string) => ask({ action: "run", legalEntityId: entity, month: "2026-01", operation })
    // The adjustment stands on what the documents cost: they are first.
    expect(code(await run("cost_adjustment"))).toEqual([409, "MONTH_ORDER"])
    good(await run("repost"))
    expect(states(await month(entity, "2026-01"))).toEqual([["repost", "done"], ["cost_adjustment", "none"]])
    good(await run("cost_adjustment"))
    const paper = (await month(entity, "2026-01")).operations[1].document!
    good(await ask({ action: "cancel", legalEntityId: entity, month: "2026-01", operation: "cost_adjustment" }))
    const cancelled = await month(entity, "2026-01")
    expect([states(cancelled), cancelled.operations[1].document, await papers(entity)]).toEqual([[["repost", "done"], ["cost_adjustment", "none"]], paper, [{ number: "L300-000001", state: "draft", date: "2026-01-31T23:59:59" }]])
    expect(code(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${paper.id}`))))).toEqual([409, "MONTH_OPERATION_NOT_DONE"])
    good(await run("cost_adjustment"))
    expect((await papers(entity)).map((one) => [one.number, one.state])).toEqual([["L300-000001", "posted"]])
    // What the month has not is neither carried out nor cancelled, and documents posted again are not taken back.
    expect([code(await ask({ action: "run", legalEntityId: await firm(), month: "2026-01", operation: "cost_adjustment" })), code(await ask({ action: "cancel", legalEntityId: entity, month: "2026-01", operation: "repost" }))]).toEqual([[409, "MONTH_OPERATION_ABSENT"], [409, "MONTH_OPERATION_ABSENT"]])
  })

  it("u4-D-7.16, u4-D-7.17: the report is a sheet of the lists of operations and changes nothing; there is no calculation sheet of the adjustment", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await ask({ action: "run", legalEntityId: entity, month: "2026-01", operation: "repost" })
    const close = await month(entity, "2026-01"), stood = await postings(entity)
    const lists = reportLists(close.operations)
    expect(Object.entries(lists).map(([list, some]) => [list, some.map((one) => one.operation)])).toEqual([["done", ["repost"]], ["failed", []], ["none", ["cost_adjustment"]], ["repeat", []]])
    expect(reportHeading({ month: "2026-11" }, "2026-12-20")).toEqual(["Закрытие месяца за Ноябрь 2026 г.", "на 20.12.2026"])
    const paper = await reportRoute.GET(req(`${ACCOUNTING}/month/report?organization=${entity}&month=2026-01`))
    expect([paper.status, paper.headers.get("content-type"), Buffer.from(await paper.arrayBuffer()).subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"])
    expect([await month(entity, "2026-01"), await postings(entity)]).toEqual([close, stood])
    expect(existsSync("src/app/api/v1/accounting/month/calculation")).toBe(false)
  })

  it("a long closing goes in parts and says how far it has come; meanwhile another person is told who closes", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "100", "10")
    const taken: string[] = []
    for (let day = 6; day < 34; day += 1) taken.push((await take(entity, new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10), "1")).id)
    // Goods of an earlier day at another price: every document after them asks the batches anew.
    await bring(entity, "2026-01-02", "5", "20")
    const first = good<MonthProgress>(await ask({ action: "close", legalEntityId: entity, month: "2026-02" }))
    expect(first).toEqual({ closed: null, done: 25, total: 30 })
    as("admin")
    expect(await ask({ action: "close", legalEntityId: entity, month: "2026-01" })).toMatchObject({ status: 409, body: { code: "MONTH_BUSY", by: "chief", month: "2026-02" } })
    expect((await month(entity, "2026-01")).run).toEqual({ month: "2026-02", authorName: "chief", mine: false, done: 25, total: 30 })
    as("chief")
    expect((await close(entity, "2026-02")).closed).toEqual(["2026-01", "2026-02"])
    expect([await Promise.all(taken.slice(3, 7).map((id) => costOf(id))), (await month(entity, "2026-02")).run]).toEqual([["20.00", "20.00", "10.00", "10.00"], null])
  })

  it("the trial is erased with its closings; a month that is ahead is not closed, and who may: the chief closes, the accountant reads, another company finds nothing", async () => {
    as("chief")
    const entity = await firm()
    await bring(entity, "2026-01-05", "10", "100")
    await close(entity, "2026-01")
    as("accountant")
    expect([(await page(entity, "2026-01")).mayClose, code(await ask({ action: "close", legalEntityId: entity, month: "2026-01" }))]).toEqual([false, [403, "FORBIDDEN"]])
    as("storekeeper")
    expect((await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${entity}`)))).status).toBe(403)
    as("admin", OTHER)
    expect([(await ask({ action: "close", legalEntityId: entity, month: "2026-01" })).status, (await call(reportRoute.GET(req(`${ACCOUNTING}/month/report?organization=${entity}&month=2026-01`)))).status]).toEqual([404, 404])
    as("chief")
    expect(code(await ask({ action: "close", legalEntityId: entity, month: "2099-01" }))).toEqual([409, "MONTH_AHEAD"])
    // One document was the person's: the closing is not counted among them.
    expect(good<{ erased: number }>(await call(trialRoute.POST(req(`${ACCOUNTING}/opening/trial`, "POST", { action: "erase", legalEntityId: entity, keepOpening: false, seen: 1 }))))).toEqual({ erased: 1 })
    expect([await papers(entity), await count(`erp_month_operations WHERE "legalEntityId" = $1`, entity), states(await month(entity, "2026-01"))]).toEqual([[], 0, [["repost", "none"]]])
  })
})

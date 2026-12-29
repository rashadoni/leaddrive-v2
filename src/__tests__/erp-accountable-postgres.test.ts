/**
 * «Деньги у сотрудников» on a real Postgres (ERP card 047i; rules D-12.1–D-12.8): money is given to an employee, he buys goods, spends some of it and pays a debt of ours, brings
 * the rest back — and every book says the same as the program's own entries do (note 39).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { AccountableHome, PersonGlance, PersonStory, ReportCard, ReportPlace } from "@/lib/erp/accountable"
import type { MonthProgress } from "@/lib/erp/month-close-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_accountable_${process.pid}_${Date.now()}`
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
const ORG = "erp-accountable-tenant"
const OTHER = "erp-accountable-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("money given to employees, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let home!: typeof import("@/app/api/v1/accounting/accountable/route")
  let people!: typeof import("@/app/api/v1/accounting/accountable/people/route")
  let person!: typeof import("@/app/api/v1/accounting/accountable/people/[id]/route")
  let reports!: typeof import("@/app/api/v1/accounting/accountable/reports/route")
  let report!: typeof import("@/app/api/v1/accounting/accountable/reports/[id]/route")
  let place!: typeof import("@/app/api/v1/accounting/accountable/reports/place/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let ban!: typeof import("@/app/api/v1/accounting/ban/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let entries!: typeof import("@/lib/erp/entries-store")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (who: string, orgId = ORG, role = who === "admin" ? "admin" : "sales") => {
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: await answer.json() }
  }
  const good = <T>(answer: { status: number; body: { data: T } }): T => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data }
  const code = (answer: { status: number; body: { code?: string } }) => [answer.status, answer.body.code]

  const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
  const MONEY = `${ACCOUNTING}/accountable`
  let count = 0
  /** Every case has books of its own: a firm, a warehouse, a supplier with a contract. */
  const firm = async () => {
    const n = ++count, entity = `firm-${n}`, warehouse = `main-${n}`, party = `party-${n}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: warehouse, code: `00-${String(n).padStart(6, "0")}`, name: `Anbar ${n}` } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: `F${n}`, name: `Firma ${n}`, prefix: `${String.fromCharCode(65 + n)}1`, voen: String(1200000000 + n) } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.company.create({ data: { organizationId: ORG, id: party, name: `Təchizatçı ${n}` } })
    })
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: entity, counterpartyId: party, number: "1" })))).contract.id
    return { entity, warehouse, party, contract }
  }
  type Firm = Awaited<ReturnType<typeof firm>>
  const item = async (name: string, erpKind = "goods") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 0, currency: "AZN" } }))
    return id
  }
  const buy = async (x: Firm, itemId: string, quantity: string, price: string, day: string) => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, priceMode: "on_top", counterpartyId: x.party, contractId: x.contract, date: `${day}T10:00:00`, post: true, lines: [{ itemId, quantity, price, vatRate: "18" }],
  }), ctx({ kind: "receipt" })))).document.id
  const who = async (name: string, userId: string | null = null) => good<{ person: PersonGlance }>(await call(people.POST(req(`${MONEY}/people`, "POST", { name, userId })))).person.id
  /** Money out of the cash desk, or what comes back to it. */
  const cash = (x: Firm, personId: string | null, amount: string, date: string, more: object = {}) => call(payments.POST(req(`${ACCOUNTING}/payments/cash_out`, "POST", { legalEntityId: x.entity, date, operation: "accountable_given", personId, amount, costAccount: "244.01", purpose: "bazara", lines: [], post: true, ...more }), ctx({ kind: "cash_out" })))
  const give = async (x: Firm, personId: string, amount: string, day: string) => good<{ payment: { id: string } }>(await cash(x, personId, amount, `${day}T09:00:00`)).payment.id
  const tell = (x: Firm, personId: string, day: string, more: object) => call(reports.POST(req(`${MONEY}/reports`, "POST", { legalEntityId: x.entity, personId, warehouseId: x.warehouse, date: `${day}T15:00:00`, post: true, ...more })))
  const told = async (answer: ReturnType<typeof tell>) => good<{ report: ReportCard }>(await answer).report
  const read = async (id: string) => good<{ report: ReportCard; closed: string | null }>(await call(report.GET(req(`${MONEY}/reports/${id}`), ctx({ id }))))
  const correct = (id: string, body: object) => call(report.PATCH(req(`${MONEY}/reports/${id}`, "PATCH", body), ctx({ id })))
  const hit = (id: string, action: string) => call(report.POST(req(`${MONEY}/reports/${id}`, "POST", { action }), ctx({ id })))
  const look = async (x: Firm) => good<AccountableHome & { mayWrite: boolean }>(await call(home.GET(req(`${MONEY}?organization=${x.entity}`))))
  const story = async (x: Firm, id: string) => good<{ person: PersonStory }>(await call(person.GET(req(`${MONEY}/people/${id}?organization=${x.entity}`), ctx({ id })))).person
  const holds = async (x: Firm, id: string) => (await story(x, id)).held
  /** What a paper wrote: Дт, Кт and the sum. */
  const wrote = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => `${one.debit.code} ${one.credit.code} ${one.amount}`)
  const about = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => [one.debit, one.credit].map((side) => side.about.map((value) => value.text).join(" / ")))
  /** The balance of an account at the end of a day. */
  const balance = async (x: Firm, account: string, day: string) => {
    const [row] = (await rls.runWithTenant(ORG, () => prisma.$queryRaw`SELECT COALESCE(SUM(CASE WHEN l."debit" = ${account} THEN l."amount" ELSE 0 END) - SUM(CASE WHEN l."credit" = ${account} THEN l."amount" ELSE 0 END), 0)::text AS "sum" FROM acc_ledger(${ORG}, '0001-01-01'::date, ${day}::date) l WHERE l."legalEntityId" = ${x.entity}`)) as { sum: string }[]
    return Number(row.sum).toFixed(2)
  }
  const rows = async <T,>(query: (db: Prisma) => Promise<T>) => rls.runWithTenant(ORG, () => query(prisma))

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
    sql(scratch!.adminDb, `DROP TABLE ${ERP_BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${erpMigrations()}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    home = await import("@/app/api/v1/accounting/accountable/route")
    people = await import("@/app/api/v1/accounting/accountable/people/route")
    person = await import("@/app/api/v1/accounting/accountable/people/[id]/route")
    reports = await import("@/app/api/v1/accounting/accountable/reports/route")
    report = await import("@/app/api/v1/accounting/accountable/reports/[id]/route")
    place = await import("@/app/api/v1/accounting/accountable/reports/place/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    ban = await import("@/app/api/v1/accounting/ban/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    entries = await import("@/lib/erp/entries-store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true, manufacturing: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date("2024-01-01T00:00:00Z"), updatedById: `admin-${ORG}` } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => as("admin"))

  it("u4-D-12.1: money given to an employee stands on 244.01 by his name until he accounts for it", async () => {
    const x = await firm(), elchin = await who("Elçin Məmmədov"), id = await give(x, elchin, "500", "2026-12-01")
    expect(await wrote(id)).toEqual(["244.01 221.01 500.00"])
    expect((await about(id))[0][0]).toBe("Elçin Məmmədov")
    expect([await balance(x, "244.01", "2026-12-31"), await balance(x, "221.01", "2026-12-31")]).toEqual(["500.00", "-500.00"])
    const seen = await look(x)
    expect(seen).toMatchObject({ held: "500.00", owed: "0.00", mayWrite: true })
    expect(seen.people).toEqual([expect.objectContaining({ name: "Elçin Məmmədov", given: "500.00", spent: "0.00", back: "0.00", held: "500.00", draft: null, last: expect.objectContaining({ on: "2026-12-01", amount: "500.00", purpose: "bazara" }) })])
    // Nobody named, nothing posted; the journal of the cash desk says his name.
    expect(await cash(x, null, "10", "2026-12-02T09:00:00")).toMatchObject({ status: 400, body: { code: "PAYMENT_FIELD", field: "personId" } })
    const journal = await rls.runWithTenant(ORG, async () => (await import("@/lib/erp/money-journal-store")).readMoneyJournal(ORG, "cash", { legalEntityId: x.entity }))
    expect(journal.rows.map((row) => [row.operation, row.counterpartyName, row.amount])).toEqual([["accountable_given", "Elçin Məmmədov", "500.00"]])
  })

  it("u4-D-12.2: a person is written once — by his name, or as somebody of the program", async () => {
    const x = await firm(), one = await who("Aygün Əliyeva")
    expect(await who("  aygün ƏLIYEVA ".trim())).toBe(await who("AYGÜN ƏLIYEVA"))
    expect(await who("Aygün Əliyeva")).toBe(one)
    const viewer = `viewer-${ORG}`
    expect((await look(x)).users.map((user) => user.id)).toContain(viewer)
    const linked = await who("viewer", viewer)
    expect(await who("Başqa ad", viewer)).toBe(linked)
    expect((await look(x)).users.map((user) => user.id)).not.toContain(viewer)
    expect(code(await call(people.POST(req(`${MONEY}/people`, "POST", { name: "X", userId: `admin-${OTHER}` }))))).toEqual([404, "PERSON_NOT_FOUND"])
    expect((await call(people.POST(req(`${MONEY}/people`, "POST", { name: " " })))).status).toBe(400)
  })

  it("u4-D-12.3: what he bought comes to the warehouse as a batch of his report, at what it cost without VAT", async () => {
    const x = await firm(), elchin = await who("Orxan Quliyev"), box = await item("Hədiyyə qutusu")
    await give(x, elchin, "500", "2026-12-01")
    const card = await told(tell(x, elchin, "2026-12-02", { goods: [{ itemId: box, quantity: "40", amount: "236", vatRate: "18", paper: "118" }] }))
    expect(card).toMatchObject({ state: "posted", personName: "Orxan Quliyev", sums: { goods: "236.00", vat: "36.00", total: "236.00" }, goods: [{ name: "Hədiyyə qutusu", quantity: "40.000", amount: "236.00", vat: "36.00", paper: "118" }] })
    expect(await wrote(card.id)).toEqual(["205.01 244.01 200.00", "241.03 244.01 36.00", "731.10 241.03 36.00"])
    expect((await rows((db) => db.whValueBalance.findMany({ where: { organizationId: ORG, legalEntityId: x.entity } }))).map((row: { layerId: string; quantity: unknown; amount: unknown }) => [row.layerId, String(row.quantity), String(row.amount)])).toEqual([[card.id, "40", "200"]])
    // The goods are sold from his batch: the cost is what he paid for them.
    const sold = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "customer", legalEntityId: x.entity, counterpartyId: x.party, number: "2" })))).contract.id
    const sale = good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", { comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, priceMode: "on_top", counterpartyId: x.party, contractId: sold, date: "2026-12-03T10:00:00", post: true, lines: [{ itemId: box, quantity: "10", price: "9", vatRate: "none" }] }), ctx({ kind: "sale" })))).document.id
    expect(await wrote(sale)).toContain("701.01 205.01 50.00")
    // Taken back, the report would leave the sale without its goods.
    expect(code(await hit(card.id, "unpost"))).toEqual([409, "NEGATIVE_STOCK"])
    // A service stands on no shelf, and goods need one.
    expect(await tell(x, elchin, "2026-12-02", { goods: [{ itemId: await item("Çatdırılma", "services"), quantity: "1", amount: "10" }] })).toMatchObject({ status: 400, body: { code: "REPORT_FIELD", problem: "service" } })
    expect(await tell(x, elchin, "2026-12-02", { warehouseId: null, goods: [{ itemId: box, quantity: "1", amount: "10" }] })).toMatchObject({ status: 400, body: { code: "REPORT_FIELD", field: "warehouseId" } })
    expect(await holds(x, elchin)).toBe("264.00")
  })

  it("u4-D-12.4: each expense goes to whoever it was for, with its article", async () => {
    const x = await firm(), elchin = await who("Nigar Həsənova")
    await give(x, elchin, "300", "2026-12-01")
    const card = await told(tell(x, elchin, "2026-12-02", { expenses: [{ spentOn: "fuel", name: "Benzin", amount: "64.50", paper: "4471" }, { spentOn: "food", amount: "20", costAccount: "711.05" }, { spentOn: "repair", amount: "15,50", costAccount: "202.03.1" }] }))
    expect((await wrote(card.id)).sort()).toEqual(["202.03.1 244.01 15.50", "711.05 244.01 20.00", "721.05 244.01 64.50"])
    expect(card.expenses.map((one) => [one.spentOn, one.name, one.amount, one.costAccount, one.costItemName])).toEqual([["fuel", "Benzin", "64.50", "721.05", "Yanacaq"], ["food", "", "20.00", "711.05", "Ezamiyyə"], ["repair", "", "15.50", "202.03.1", "Təmir"]])
    expect((await about(card.id)).map((sides) => sides[0]).sort()).toEqual(["Ezamiyyə", "Təmir", "Yanacaq"])
    expect((await about(card.id)).every((sides) => sides[1] === "Nigar Həsənova")).toBe(true)
    // An article of that name which is here already is taken, not doubled; an account that is not in the chart is refused.
    await told(tell(x, elchin, "2026-12-03", { expenses: [{ spentOn: "hotel", amount: "1" }] }))
    expect(await rows((db) => db.erpCostItem.count({ where: { organizationId: ORG, name: "Ezamiyyə" } }))).toBe(1)
    expect(code(await tell(x, elchin, "2026-12-03", { expenses: [{ amount: "1", costAccount: "999" }] }))).toEqual([400, "ACCOUNT_NOT_IN_LIST"])
    expect(await tell(x, elchin, "2026-12-03", {})).toMatchObject({ status: 400, body: { code: "REPORT_FIELD", field: "lines" } })
    expect(await holds(x, elchin)).toBe("199.00")
  })

  it("u4-D-12.5: the VAT of what was bought through an employee is never taken: it goes to the costs the same day", async () => {
    const x = await firm(), elchin = await who("Tural Rzayev")
    await give(x, elchin, "500", "2026-12-01")
    // The hotel of the program's own report: 500,00 with VAT inside is 423,73 and 76,27.
    const card = await told(tell(x, elchin, "2026-12-02", { expenses: [{ spentOn: "hotel", amount: "500", vatRate: "18" }] }))
    expect(await wrote(card.id)).toEqual(["721.05 244.01 423.73", "241.04 244.01 76.27", "731.10 241.04 76.27"])
    expect([await balance(x, "241.04", "2026-12-31"), await balance(x, "244.01", "2026-12-31")]).toEqual(["0.00", "0.00"])
    // The register the month's offset reads hears nothing of it.
    expect(await rows((db) => db.erpVatEvent.count({ where: { organizationId: ORG, documentId: card.id } }))).toBe(0)
  })

  it("u4-D-12.6: what is left goes back to the cash desk, and what he spent of his own is given to him — once, however often the button is pressed", async () => {
    const x = await firm(), elchin = await who("Kamran Babayev"), rest = { to: "cash" }
    await give(x, elchin, "500", "2026-12-01")
    const asked = { expenses: [{ spentOn: "fuel", amount: "423.50" }], rest, key: "press-of-kamran-1" }
    await told(tell(x, elchin, "2026-12-02", asked))
    await told(tell(x, elchin, "2026-12-02", asked))
    expect((await story(x, elchin)).rows.map((row) => [row.kind, row.document, row.amount, row.held])).toEqual([["back", "cash_in", "76.50", "0.00"], ["report", "expense_report", "423.50", "76.50"], ["given", "cash_out", "500.00", "500.00"]])
    expect([await balance(x, "244.01", "2026-12-31"), await balance(x, "221.01", "2026-12-31")]).toEqual(["0.00", "-423.50"])
    expect((await look(x)).people).toEqual([])
    // He paid 23 of his own: we owe him, until the cash desk gives it.
    await told(tell(x, elchin, "2026-12-05", { expenses: [{ spentOn: "transport", amount: "23" }] }))
    expect(await look(x)).toMatchObject({ held: "0.00", owed: "23.00", people: [{ held: "-23.00" }] })
    await told(tell(x, elchin, "2026-12-06", { expenses: [{ spentOn: "transport", amount: "2" }], rest, key: "press-of-kamran-2" }))
    expect((await story(x, elchin)).rows[0]).toMatchObject({ kind: "given", document: "cash_out", amount: "25.00", held: "0.00" })
  })

  it("u4-D-12.7: a supplier he paid is owed less — the oldest invoice first — and what is over is an advance", async () => {
    const x = await firm(), elchin = await who("Leyla Səfərova"), box = await item("Karton")
    await buy(x, box, "1", "100", "2026-11-01")
    await buy(x, box, "1", "50", "2026-11-02")
    await give(x, elchin, "400", "2026-12-01")
    const card = await told(tell(x, elchin, "2026-12-02", { debts: [{ counterpartyId: x.party, amount: "200", paper: "7" }] }))
    expect(card.debts[0]).toMatchObject({ counterpartyName: expect.stringContaining("Təchizatçı"), contractId: x.contract, amount: "200.00", paid: [expect.objectContaining({ amount: "118.00", advance: false }), expect.objectContaining({ amount: "59.00", advance: false }), expect.objectContaining({ amount: "23.00", advance: true })] })
    expect((await wrote(card.id)).sort()).toEqual(["243.01 244.01 23.00", "531.01 244.01 118.00", "531.01 244.01 59.00"])
    const left = await rows((db) => db.$queryRaw`SELECT "settlementDocumentId" AS id, "debtKind" AS kind, SUM("amount")::text AS sum FROM "erp_settlements" WHERE "organizationId" = ${ORG} AND "legalEntityId" = ${x.entity} GROUP BY 1, 2 HAVING SUM("amount") <> 0`) as { id: string; kind: string; sum: string }[]
    expect(left).toEqual([{ id: card.id, kind: "advance", sum: "23.00" }])
    expect([await balance(x, "531.01", "2026-12-31"), await balance(x, "243.01", "2026-12-31"), await holds(x, elchin)]).toEqual(["0.00", "23.00", "200.00"])
    // The next invoice takes the advance he left, as it takes any other.
    const third = await buy(x, box, "1", "100", "2026-12-10")
    expect(await wrote(third)).toContain("531.01 243.01 23.00")
    // Taken back, the report opens the debts of both again, and the money is with him.
    expect(good<{ report: ReportCard }>(await hit(card.id, "unpost")).report.state).toBe("draft")
    expect(await holds(x, elchin)).toBe("400.00")
    expect(await balance(x, "244.01", "2026-12-31")).toBe("400.00")
  })

  it("u4-D-12.8: a report is corrected, taken back and marked as every document is; a closed day keeps it", async () => {
    const x = await firm(), elchin = await who("Samir Nəbiyev"), box = await item("Lent")
    await give(x, elchin, "100", "2026-12-01")
    const draft = await told(tell(x, elchin, "2026-12-02", { post: false, expenses: [{ spentOn: "office", amount: "10" }] }))
    expect(draft.state).toBe("draft")
    expect((await look(x)).people[0]).toMatchObject({ held: "100.00", draft: draft.id })
    expect((await story(x, elchin)).rows[0]).toMatchObject({ id: draft.id, state: "draft", amount: "10.00", held: null })
    const now = (more: object) => ({ legalEntityId: x.entity, personId: elchin, warehouseId: x.warehouse, date: "2026-12-02T15:00:00", ...more })
    const posted = good<{ report: ReportCard }>(await correct(draft.id, now({ post: true, updatedAt: draft.updatedAt, expenses: [{ spentOn: "office", amount: "12" }], goods: [{ itemId: box, quantity: "2", amount: "8" }] }))).report
    expect(await holds(x, elchin)).toBe("80.00")
    // Corrected in place: the books take the difference, and the page of somebody else does not overwrite it.
    expect(code(await correct(draft.id, now({ updatedAt: draft.updatedAt, expenses: [{ amount: "1" }] })))).toEqual([409, "DOCUMENT_STALE"])
    good(await correct(draft.id, now({ updatedAt: posted.updatedAt, expenses: [{ spentOn: "office", amount: "30" }] })))
    expect([await holds(x, elchin), (await wrote(draft.id)).join()]).toEqual(["70.00", "721.05 244.01 30.00"])
    expect(await rows((db) => db.whBalance.findMany({ where: { organizationId: ORG, itemId: box, NOT: { quantity: 0 } } }))).toEqual([])
    good(await hit(draft.id, "mark"))
    expect([await holds(x, elchin), code(await correct(draft.id, now({ expenses: [{ amount: "1" }] })))]).toEqual(["100.00", [409, "DOCUMENT_MARKED"]])
    good(await hit(draft.id, "unmark"))
    good(await hit(draft.id, "post"))
    // «Сторно документа» takes it back on a day of its own, and his money with it.
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: x.entity, reversedId: draft.id, date: "2026-12-20T12:00:00", lines: [] }))))
    expect(await holds(x, elchin)).toBe("100.00")
    // What was with him before these books began is written by hand on his name, and counts.
    good(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: x.entity, date: "2026-11-30T12:00:00", content: "Əvvəlki qalıq", lines: [{ debit: "244.01", credit: "000", debitAbout: [{ kind: "employees", id: elchin, text: "" }], creditAbout: [], amount: "40", content: "" }] }))))
    expect((await story(x, elchin)).held).toBe("140.00")
    // The month closes with the report in it, and the closed day keeps it from then on.
    for (let turn = 0; turn < 40; turn += 1) if (good<MonthProgress>(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "close", legalEntityId: x.entity, month: "2026-11" })))).closed) break
    good(await call(ban.PUT(req(`${ACCOUNTING}/ban`, "PUT", { legalEntityId: x.entity, section: "operations", scope: "all", until: "2026-12-31" }))))
    expect((await hit(draft.id, "unpost")).body.code).toBe("PERIOD_CLOSED")
    expect((await read(draft.id)).closed).toBe("2026-12-31")
  })

  it("u4-D-12.1: who holds money is seen by those who see costs, given by those who pay, and stays in its own company", async () => {
    const x = await firm(), elchin = await who("Rəşad Vəliyev")
    await give(x, elchin, "5", "2026-12-01")
    as("viewer")
    expect((await look(x)).mayWrite).toBe(false)
    expect((await tell(x, elchin, "2026-12-02", { expenses: [{ amount: "1" }] })).status).toBe(403)
    as("storekeeper")
    expect((await call(home.GET(req(MONEY)))).status).toBe(403)
    as("accountant")
    expect((await look(x)).mayWrite).toBe(true)
    expect(good<{ place: ReportPlace }>(await call(place.GET(req(`${MONEY}/reports/place?organization=${x.entity}&person=${elchin}`)))).place).toMatchObject({ held: "5.00", given: { on: "2026-12-01", amount: "5.00" } })
    as("admin", OTHER)
    expect((await call(person.GET(req(`${MONEY}/people/${elchin}`), ctx({ id: elchin })))).status).toBe(404)
    as("admin")
    // The database holds the books by itself: a report whose VAT stays on 241 is not posted.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRaw`INSERT INTO "erp_facts" ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "kind", "date", "itemId", "amount") VALUES (${ORG}, 'none', 1, 'none', ${x.entity}, 'accountable.vat', now(), '', 1)`)).rejects.toThrow()
  })
})

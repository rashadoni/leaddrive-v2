/**
 * «Оборудование» on a real Postgres (ERP card 047h; rules B-641–B-650): a thing leaves the warehouse for the books at what it cost, wears out month by month at the
 * closing of the month — the workshop's into the cost of what it makes —, and leaves the books broken, lost or sold. The figures of the wear are the program's own.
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
import type { AssetCard, AssetChoice, AssetSheet, AssetsHome, WearMonthView } from "@/lib/erp/assets-store"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_assets_${process.pid}_${Date.now()}`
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
const ORG = "erp-assets-tenant"
const OTHER = "erp-assets-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("equipment and its wear, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let press!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let assets!: typeof import("@/app/api/v1/accounting/assets/route")
  let asset!: typeof import("@/app/api/v1/accounting/assets/[id]/route")
  let leave!: typeof import("@/app/api/v1/accounting/assets/[id]/leave/route")
  let choice!: typeof import("@/app/api/v1/accounting/assets/choice/route")
  let wear!: typeof import("@/app/api/v1/accounting/assets/month/route")
  let sheet!: typeof import("@/app/api/v1/accounting/assets/sheet/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let entries!: typeof import("@/lib/erp/entries-store")
  let opening!: typeof import("@/lib/erp/opening-balances-store")
  let production!: typeof import("@/lib/erp/production-store")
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
  const ASSETS = `${ACCOUNTING}/assets`
  let count = 0
  /** Every case has books of its own: a firm, a warehouse and a supplier. */
  const firm = async (openingOn?: string) => {
    const n = ++count, entity = `firm-${n}`, warehouse = `main-${n}`, party = `party-${n}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: warehouse, code: `00-${String(n).padStart(6, "0")}`, name: `Anbar ${n}` } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: `F${n}`, name: `Firma ${n}`, prefix: `${String.fromCharCode(65 + n)}1`, voen: String(1200000000 + n), ...(openingOn ? { openingOn: new Date(`${openingOn}T00:00:00Z`) } : {}) } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.company.create({ data: { organizationId: ORG, id: party, name: `Təchizatçı ${n}` } })
    })
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: entity, counterpartyId: party, number: "1" })))).contract.id
    return { entity, warehouse, party, contract }
  }
  type Firm = Awaited<ReturnType<typeof firm>>
  const item = async (name: string, erpKind = "equipment") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 0, currency: "AZN" } }))
    return id
  }
  /** Bought: so many of the thing for so much each, without VAT. */
  const buy = async (x: Firm, itemId: string, quantity: string, price: string, day: string) => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, priceMode: "on_top", counterpartyId: x.party, contractId: x.contract, date: `${day}T10:00:00`, post: true, lines: [{ itemId, quantity, price, vatRate: "18" }],
  }), ctx({ kind: "receipt" })))).document.id
  const take = (x: Firm, more: object) => call(assets.POST(req(ASSETS, "POST", { source: "warehouse", legalEntityId: x.entity, warehouseId: x.warehouse, quantity: 1, name: "Maşın", kind: "vehicle", method: "balance", percent: "25", place: "office", ...more })))
  const owned = (x: Firm, more: object) => call(assets.POST(req(ASSETS, "POST", { source: "owned", legalEntityId: x.entity, name: "Dəzgah", kind: "machine", method: "balance", percent: "20", place: "office", ...more })))
  const taken = async (answer: ReturnType<typeof take>) => good<{ ids: string[] }>(await answer).ids[0]
  const card = async (id: string) => good<{ asset: AssetCard }>(await call(asset.GET(req(`${ASSETS}/${id}`), ctx({ id })))).asset
  const change = (id: string, body: object) => call(asset.PATCH(req(`${ASSETS}/${id}`, "PATCH", body), ctx({ id })))
  const go = (id: string, body: object) => call(leave.POST(req(`${ASSETS}/${id}/leave`, "POST", body), ctx({ id })))
  const home = async (x: Firm) => good<AssetsHome>(await call(assets.GET(req(`${ASSETS}?organization=${x.entity}`))))
  const view = async (x: Firm, month: string) => good<WearMonthView>(await call(wear.GET(req(`${ASSETS}/month?organization=${x.entity}&month=${month}`))))
  const month = async (x: Firm, of: string) => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${x.entity}&month=${of}`)))).month
  const ask = (body: object) => call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", body)))
  const close = async (x: Firm, of: string) => {
    for (let turn = 0; turn < 40; turn += 1) if (good<MonthProgress>(await ask({ action: "close", legalEntityId: x.entity, month: of })).closed) return
    throw new Error(`the month ${of} does not close`)
  }
  const states = async (x: Firm, of: string) => Object.fromEntries((await month(x, of)).operations.map((one) => [one.operation, one.state]))
  /** What a paper wrote: Дт, Кт and the sum, with what stands under each. */
  const wrote = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => `${one.debit.code} ${one.credit.code} ${one.amount}`)
  const paperOf = async (x: Firm, of: string, operation: string) => (await rls.runWithTenant(ORG, () => prisma.erpMonthOperation.findFirst({ where: { organizationId: ORG, legalEntityId: x.entity, month: new Date(`${of}-01T00:00:00Z`), operation } })))!.documentId!
  /** The balance of an account at the end of a day. */
  const balance = async (x: Firm, account: string, day: string) => {
    const [row] = (await rls.runWithTenant(ORG, () => prisma.$queryRaw`SELECT COALESCE(SUM(CASE WHEN l."debit" = ${account} THEN l."amount" ELSE 0 END) - SUM(CASE WHEN l."credit" = ${account} THEN l."amount" ELSE 0 END), 0)::text AS "sum" FROM acc_ledger(${ORG}, '0001-01-01'::date, ${day}::date) l WHERE l."legalEntityId" = ${x.entity}`)) as { sum: string }[]
    return Number(row.sum).toFixed(2)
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
    press = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    assets = await import("@/app/api/v1/accounting/assets/route")
    asset = await import("@/app/api/v1/accounting/assets/[id]/route")
    leave = await import("@/app/api/v1/accounting/assets/[id]/leave/route")
    choice = await import("@/app/api/v1/accounting/assets/choice/route")
    wear = await import("@/app/api/v1/accounting/assets/month/route")
    sheet = await import("@/app/api/v1/accounting/assets/sheet/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    entries = await import("@/lib/erp/entries-store")
    opening = await import("@/lib/erp/opening-balances-store")
    production = await import("@/lib/erp/production-store")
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

  it("u2-B-641: a thing leaves the warehouse for the books at what it cost there, and stands on its own accounts", async () => {
    const x = await firm(), lorry = await item("Çatdırılma maşını"), chair = await item("Ofis kreslosu", "goods")
    await buy(x, lorry, "1", "75000", "2024-01-10")
    await buy(x, chair, "4", "150", "2024-01-10")
    const offers = good<AssetChoice>(await call(choice.GET(req(`${ASSETS}/choice?organization=${x.entity}`))))
    // What was bought to work with is offered by itself; other goods — by their name.
    expect(offers.offers.map((one) => [one.name, one.equipment, one.quantity, one.batches[0].amount])).toEqual([["Çatdırılma maşını", true, "1.000", "75000.00"]])
    expect(good<AssetChoice>(await call(choice.GET(req(`${ASSETS}/choice?organization=${x.entity}&search=${encodeURIComponent("kreslo")}`)))).offers.map((one) => one.name)).toEqual(["Ofis kreslosu"])
    expect((await home(x)).waiting).toBe(1)
    const id = await taken(take(x, { itemId: lorry, date: "2024-01-15", name: "Çatdırılma maşını", responsible: "Elçin" }))
    expect(await wrote(id)).toEqual(["111.04 113.02.3.1 75000.00"])
    // The VAT of what is bought to work with waits on an account of its own.
    expect([await balance(x, "111.04", "2024-01-31"), await balance(x, "113.02.3.1", "2024-01-31"), await balance(x, "241.01", "2024-01-31")]).toEqual(["75000.00", "0.00", "13500.00"])
    expect(await card(id)).toMatchObject({ name: "Çatdırılma maşını", cost: "75000.00", worn: "0.00", left: "75000.00", responsible: "Elçin", starts: "2024-01", accounts: { cost: "111.04", wear: "112.01.4", expense: "721.05" } })
    expect((await home(x)).waiting).toBe(0)
    // There is no second one on the warehouse; a day before the cost is kept has no cost to give.
    expect(code(await take(x, { itemId: lorry, date: "2024-01-16" }))).toEqual([409, "NEGATIVE_STOCK"])
    expect(code(await take(x, { itemId: chair, date: "2023-12-31" }))).toEqual([409, "ASSET_COST_NOT_KEPT"])
  })

  it("u2-B-642: several of one kind stand in the books together or each with a card of its own", async () => {
    const x = await firm(), laptop = await item("Noutbuk")
    await buy(x, laptop, "5", "1800", "2024-03-01")
    const together = good<{ ids: string[] }>(await take(x, { itemId: laptop, date: "2024-03-02", name: "Noutbuk", kind: "computer", percent: "20", quantity: 3 })).ids
    const apart = good<{ ids: string[] }>(await take(x, { itemId: laptop, date: "2024-03-02", name: "Noutbuk", kind: "computer", percent: "20", quantity: 2, apart: true })).ids
    expect([together.length, apart.length]).toEqual([1, 2])
    expect((await home(x)).assets.map((one) => [one.name, one.quantity, one.cost])).toEqual([["Noutbuk", "3.000", "5400.00"], ["Noutbuk 1", "1.000", "1800.00"], ["Noutbuk 2", "1.000", "1800.00"]])
    expect(new Set((await home(x)).assets.map((one) => one.number)).size).toBe(3)
  })

  it("u2-B-644, u2-B-645: the closing of a month writes the wear — from the month it was bought in, by the program's arithmetic", async () => {
    const x = await firm(), lorry = await item("Yük maşını"), welder = await item("Qaynaq aparatı")
    await buy(x, lorry, "1", "75000", "2023-12-20").catch(() => null)
    await buy(x, welder, "1", "1000", "2024-09-05")
    const id = good<{ ids: string[] }>(await owned(x, { name: "Yük maşını", kind: "vehicle", percent: "25", cost: "75 000", date: "2023-12-31" })).ids[0]
    const small = await taken(take(x, { itemId: welder, date: "2024-10-17", name: "Qaynaq aparatı", kind: "machine", place: "making", percent: "25" }))
    expect(await states(x, "2024-01")).toMatchObject({ wear: "none" })
    await close(x, "2024-12")
    expect(await wrote(await paperOf(x, "2024-01", "wear"))).toEqual(["721.05 112.01.4 1562.50"])
    expect((await wrote(await paperOf(x, "2024-10", "wear"))).sort()).toEqual(["202.03.1 112.01.3 20.83", "721.05 112.01.4 1562.50"])
    // The last month of the year takes the rest of it.
    expect((await wrote(await paperOf(x, "2024-12", "wear"))).sort()).toEqual(["202.03.1 112.01.3 20.84", "721.05 112.01.4 1562.50"])
    expect(await balance(x, "112.01.4", "2024-12-31")).toBe("-18750.00")
    await close(x, "2025-12")
    expect((await wrote(await paperOf(x, "2025-01", "wear"))).sort()).toEqual(["202.03.1 112.01.3 19.53", "721.05 112.01.4 1171.88"])
    expect((await wrote(await paperOf(x, "2025-12", "wear"))).sort()).toEqual(["202.03.1 112.01.3 19.55", "721.05 112.01.4 1171.82"])
    expect([(await card(id)).left, (await card(small)).left]).toEqual(["42187.50", "703.12"])
    // Closed again, it writes nothing; every month is done.
    expect([await states(x, "2024-01"), await states(x, "2025-12")].map((one) => one.wear)).toEqual(["done", "done"])
    expect(await view(x, "2025-01")).toMatchObject({ total: "1191.41", state: "written", places: [{ place: "making", amount: "19.53" }, { place: "office", amount: "1171.88" }] })
  })

  it("u2-B-643: whose expense the wear is goes with where the thing works, and a word about it from a month on makes the months after it wait again", async () => {
    const x = await firm()
    const id = good<{ ids: string[] }>(await owned(x, { name: "Rəflər", kind: "other", percent: "12", cost: "1200", date: "2023-12-31", place: "sales" })).ids[0]
    await close(x, "2024-03")
    expect(await wrote(await paperOf(x, "2024-02", "wear"))).toEqual(["711.04 112.01.5 12.00"])
    good(await change(id, { action: "terms", from: "2024-03", method: "balance", percent: "24", place: "office" }))
    expect([(await states(x, "2024-02")).wear, (await states(x, "2024-03")).wear]).toEqual(["done", "repeat"])
    await close(x, "2024-03")
    expect([await wrote(await paperOf(x, "2024-02", "wear")), await wrote(await paperOf(x, "2024-03", "wear"))]).toEqual([["711.04 112.01.5 12.00"], ["721.05 112.01.5 24.00"]])
    expect((await card(id)).terms.map((one) => [one.from, one.percent, one.place])).toEqual([["2024-01", "12.00", "sales"], ["2024-03", "24.00", "office"]])
    expect(code(await change(id, { action: "terms", from: "2023-11", method: "balance", percent: "24", place: "office" }))).toEqual([409, "ASSET_TERMS_EARLY"])
    expect(code(await change(id, { action: "terms", from: "2024-03", method: "balance", percent: "0", place: "office" }))).toEqual([400, "INVALID"])
  })

  it("u2-B-647: a thing that was there before the books stands against 000 with its wear, on the day of the opening balances", async () => {
    const x = await firm("2024-06-30")
    const id = good<{ ids: string[] }>(await owned(x, { cost: "12000", worn: "5000", date: "2024-01-31" })).ids[0]
    // The day of the balances is one for the organization, whatever day was said.
    expect((await card(id)).takenOn).toBe("2024-06-30")
    expect((await wrote(id)).sort()).toEqual(["000 112.01.3 5000.00", "111.03 000 12000.00"])
    await rls.runWithTenant(ORG, () => opening.writeOpeningDay(ORG, `admin-${ORG}`, x.entity, "2024-07-31"))
    expect(await card(id)).toMatchObject({ takenOn: "2024-07-31", starts: "2024-08", terms: [{ from: "2024-08" }] })
    expect([await balance(x, "111.03", "2024-07-30"), await balance(x, "111.03", "2024-07-31")]).toEqual(["0.00", "12000.00"])
    good(await change(id, { action: "sums", cost: "13 000,50", worn: "5000" }))
    expect((await card(id)).left).toBe("8000.50")
    expect((await change(id, { action: "sums", cost: "100", worn: "200" })).body).toMatchObject({ code: "ASSET_SUMS", field: "worn", problem: "more" })
  })

  it("u2-B-648: broken, it takes its last wear, what was worn goes against its cost, and the rest is a loss; taken back, it wears on", async () => {
    const x = await firm()
    const id = good<{ ids: string[] }>(await owned(x, { name: "Üyüdən dəzgah", cost: "6000", percent: "20", date: "2023-12-31" })).ids[0]
    await close(x, "2024-04")
    const gone = good<{ asset: AssetCard }>(await go(id, { reason: "broken", date: "2024-03-20", comment: "Mühərriki yanıb" })).asset
    expect(gone).toMatchObject({ gone: { reason: "broken", on: "2024-03-20" }, worn: "300.00", left: "5700.00" })
    expect((await wrote(gone.leftId!)).sort()).toEqual(["112.01.3 111.03 300.00", "721.05 112.01.3 100.00", "731.01.1 111.03 5700.00"])
    // March and April were closed with its wear in them: they wait to be closed again, February does not.
    expect([(await states(x, "2024-02")).wear, (await states(x, "2024-03")).wear, (await states(x, "2024-04")).wear]).toEqual(["done", "repeat", "repeat"])
    await close(x, "2024-04")
    expect([await balance(x, "111.03", "2024-04-30"), await balance(x, "112.01.3", "2024-04-30"), await balance(x, "731.01.1", "2024-04-30")]).toEqual(["0.00", "0.00", "5700.00"])
    expect(code(await go(id, { reason: "lost", date: "2024-04-01" }))).toEqual([409, "ASSET_LEFT"])
    expect(code(await change(id, { action: "take_back" }))).toEqual([409, "ASSET_LEFT"])
    good(await call(leave.DELETE(req(`${ASSETS}/${id}/leave`, "DELETE"), ctx({ id }))))
    await close(x, "2024-04")
    expect([(await card(id)).worn, await balance(x, "731.01.1", "2024-04-30")]).toEqual(["400.00", "0.00"])
  })

  it("u2-B-649: to be sold it goes back to the warehouse at what is left of it, and an ordinary sale of it is made ready", async () => {
    const x = await firm()
    const id = good<{ ids: string[] }>(await owned(x, { name: "Köhnə maşın", kind: "vehicle", cost: "24000", percent: "25", date: "2023-12-31" })).ids[0]
    const sold = good<{ asset: AssetCard }>(await go(id, { reason: "sold", date: "2024-02-15", warehouseId: x.warehouse })).asset
    // Two months of 500 each are worn; 23 000 stand on the warehouse as equipment.
    expect((await wrote(sold.leftId!)).sort()).toEqual(["112.01.4 111.04 1000.00", "113.02.3.1 111.04 23000.00", "721.05 112.01.4 500.00"])
    const draft = (await rls.runWithTenant(ORG, () => prisma.erpDocument.findFirst({ where: { organizationId: ORG, id: sold.saleId! } })))!
    expect([draft.kind, draft.state, draft.basedOnId, sold.saleDone]).toEqual(["sale", "draft", sold.leftId, false])
    // It stands there to be sold: nobody is asked to take it into the books again, by its name it is found.
    expect((await home(x)).waiting).toBe(0)
    const offered = async (search: string) => good<AssetChoice>(await call(choice.GET(req(`${ASSETS}/choice?organization=${x.entity}&search=${encodeURIComponent(search)}`)))).offers.map((one) => one.name)
    expect([await offered(""), await offered("köhnə")]).toEqual([[], ["Köhnə maşın"]])
    // Its years end with the one it left in.
    expect(sold.years).toEqual([{ year: "2024", left: "23000.00", worn: "1000.00" }])
    const buyer = `buyer-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: buyer, name: "Alıcı" } }))
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "customer", legalEntityId: x.entity, counterpartyId: buyer, number: "1" })))).contract.id
    const sale = good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
      comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, priceMode: "on_top", counterpartyId: buyer, contractId: contract, date: "2024-02-15T19:00:00", post: true, lines: [{ itemId: sold.itemId, quantity: "1", price: "25000", vatRate: "18" }],
    }), ctx({ kind: "sale" })))).document.id
    expect((await wrote(sale)).sort()).toEqual(["211.01 217.АВ 4500.00", "211.01 611.10 25000.00", "731.10 113.02.3.1 23000.00"])
    expect([await balance(x, "111.04", "2024-02-29"), await balance(x, "113.02.3.1", "2024-02-29")]).toEqual(["0.00", "0.00"])
    expect((await home(x)).gone.map((one) => [one.name, one.gone?.reason])).toEqual([["Köhnə maşın", "sold"]])
  })

  it("u2-B-646: taken by mistake, the paper is taken back whole — until its wear is written", async () => {
    const x = await firm(), oven = await item("Soba")
    await buy(x, oven, "1", "18000", "2024-01-05")
    const id = await taken(take(x, { itemId: oven, date: "2024-01-06", name: "Soba", kind: "machine", place: "making" }))
    good(await change(id, { action: "about", name: "Qovurma sobası", kind: "machine", responsible: "Kamran" }))
    expect(await card(id)).toMatchObject({ name: "Qovurma sobası", responsible: "Kamran", mayTakeBack: true })
    good(await change(id, { action: "take_back" }))
    expect([await balance(x, "111.03", "2024-01-31"), await balance(x, "113.02.3.1", "2024-01-31"), (await home(x)).assets.length, code(await call(asset.GET(req(`${ASSETS}/${id}`), ctx({ id }))))]).toEqual(["0.00", "18000.00", 0, [404, "ASSET_NOT_FOUND"]])
    const again = await taken(take(x, { itemId: oven, date: "2024-01-06", name: "Soba", kind: "machine", place: "making" }))
    await close(x, "2024-02")
    expect(code(await change(again, { action: "take_back" }))).toEqual([409, "ASSET_WORN_ALREADY"])
  })

  it("u2-B-643: the wear of the workshop goes into the cost of what it makes, in the same closing", async () => {
    const x = await firm(), oven = await item("Qovurma sobası"), beans = await item("Yaşıl kofe", "goods"), coffee = await item("Qovrulmuş kofe", "product")
    const group = `group-${++count}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, id: group, name: `Kofe ${count}` } })
      await prisma.product.updateMany({ where: { organizationId: ORG, id: coffee }, data: { nomenclatureGroupId: group } })
    })
    await buy(x, oven, "1", "12000", "2024-01-05")
    await buy(x, beans, "100", "10", "2024-01-05")
    const id = await taken(take(x, { itemId: oven, date: "2024-01-06", name: "Soba", kind: "machine", place: "making", percent: "20" }))
    await rls.runWithTenant(ORG, () => production.writeProduction(ORG, `admin-${ORG}`, {
      legalEntityId: x.entity, warehouseId: x.warehouse, date: "2024-02-10T12:00:00", comment: "", post: true, waste: [], products: [{ itemId: coffee, quantity: "50", price: "20", itemGroupId: group }], materials: [{ itemId: beans, quantity: "60", itemGroupId: group }],
    } as never))
    await close(x, "2024-02")
    // 600 of beans and 200 of the oven's wear: fifty packets cost 800, and nothing is left on the workshop's account.
    expect([await balance(x, "202.03.1", "2024-02-29"), await balance(x, "204.01", "2024-02-29")]).toEqual(["0.00", "800.00"])
    expect(await states(x, "2024-02")).toEqual({ repost: "done", cost_adjustment: "done", wear: "done", output_cost: "done" })
    good(await change(id, { action: "terms", from: "2024-02", method: "balance", percent: "40", place: "making" }))
    expect((await states(x, "2024-02")).wear).toBe("repeat")
    await close(x, "2024-02")
    expect([await balance(x, "204.01", "2024-02-29"), await states(x, "2024-02")]).toEqual(["1000.00", { repost: "done", cost_adjustment: "done", wear: "done", output_cost: "done" }])
    // «Отменить закрытие месяца»: the wear leaves the books with the rest.
    good(await ask({ action: "cancel_month", legalEntityId: x.entity, month: "2024-02" }))
    expect([await balance(x, "112.01.3", "2024-02-29"), await balance(x, "204.01", "2024-02-29")]).toEqual(["0.00", "1000.00"])
  })

  it("u2-B-650: the sheet of a period says what each thing stood at, what the period did and where it stands", async () => {
    const x = await firm()
    const stays = good<{ ids: string[] }>(await owned(x, { name: "Dəzgah A", cost: "12000", percent: "20", date: "2023-12-31" })).ids[0]
    const goes = good<{ ids: string[] }>(await owned(x, { name: "Dəzgah B", cost: "2400", worn: "1200", percent: "20", date: "2023-12-31" })).ids[0]
    await close(x, "2024-02")
    good(await go(goes, { reason: "lost", date: "2024-03-10" }))
    await close(x, "2024-03")
    const said = good<AssetSheet>(await call(sheet.GET(req(`${ASSETS}/sheet?organization=${x.entity}&from=2024-02&to=2024-03`))))
    expect(said.rows.map((one) => [one.id, one.before.cost, one.before.worn, one.worn, one.went, one.wornOff, one.after.cost, one.after.left])).toEqual([
      [stays, "12000.00", "200.00", "400.00", "0.00", "0.00", "12000.00", "11400.00"], [goes, "2400.00", "1220.00", "40.00", "2400.00", "1260.00", "0.00", "0.00"],
    ])
    expect([said.total.before.cost, said.total.after.left]).toEqual(["14400.00", "11400.00"])
  })

  it("is for whoever keeps the books: a storekeeper is refused, a viewer only looks, another company does not see it", async () => {
    const x = await firm()
    const id = good<{ ids: string[] }>(await owned(x, { cost: "1000", date: "2023-12-31" })).ids[0]
    as("viewer")
    expect([(await call(assets.GET(req(ASSETS)))).status, (await owned(x, { cost: "1" })).status, (await change(id, { action: "take_back" })).status]).toEqual([200, 403, 403])
    as("storekeeper")
    expect((await call(assets.GET(req(ASSETS)))).status).toBe(403)
    as("accountant")
    expect((await home(x)).assets).toHaveLength(1)
    as("admin", OTHER)
    expect((await call(asset.GET(req(`${ASSETS}/${id}`), ctx({ id })))).status).toBe(404)
  })
})

/**
 * «Цены: опт и розница» on a real Postgres (ERP card 047g; rules B-631–B-638): the retail price is the product's own, the other kinds are counted from it or from the last
 * purchase; new prices begin today or on their day; a customer's sale takes the customer's price; dearer goods ask for a new one until a person has looked; a sale at a loss
 * is stopped where the company says so. The documents go by the real routes.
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
import { dayAfter } from "@/lib/erp/reserve"
import type { ChangeRow, DearerRow, PriceList, PriceStory, Written } from "@/lib/erp/prices-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_prices_${process.pid}_${Date.now()}`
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
const ORG = "erp-prices-tenant"
const OTHER = "erp-prices-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("prices of sale, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let goods!: typeof import("@/app/api/v1/warehouse/documents/[kind]/goods/route")
  let prices!: typeof import("@/app/api/v1/warehouse/prices/route")
  let dearer!: typeof import("@/app/api/v1/warehouse/prices/dearer/route")
  let preview!: typeof import("@/app/api/v1/warehouse/prices/preview/route")
  let keep!: typeof import("@/app/api/v1/warehouse/prices/keep/route")
  let settings!: typeof import("@/app/api/v1/warehouse/prices/settings/route")
  let customers!: typeof import("@/app/api/v1/warehouse/prices/customers/route")
  let kinds!: typeof import("@/app/api/v1/warehouse/prices/kinds/route")
  let kind!: typeof import("@/app/api/v1/warehouse/prices/kinds/[id]/route")
  let story!: typeof import("@/app/api/v1/warehouse/prices/items/[id]/route")
  let change!: typeof import("@/app/api/v1/warehouse/prices/changes/[id]/route")
  let tick!: typeof import("@/lib/erp/prices-tick")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  /** An administrator by the role, or a person with one of the profiles; `modules` — what of the company is hidden from them. */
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
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  const PRICES = `${WAREHOUSE}/prices`
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date())
  let count = 0
  const item = async (name: string, more: object = {}, organizationId = ORG) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 26.9, currency: "AZN", ...more } }))
    return { id, name: `${name} ${count}` }
  }
  const party = async (kind: "supplier" | "customer", name: string) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } }))
    return { id, name, contract: good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "firm", counterpartyId: id, number: "1" })))).contract.id }
  }
  type Party = Awaited<ReturnType<typeof party>>
  let supplier!: Party
  let tea!: Party
  let cafe!: Party
  let market!: Party
  type Line = [string, string, string?]
  const write = (kind: string, who: Party | null, lines: Line[], more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "firm", warehouseId: "main", ...(who ? { priceMode: "on_top", counterpartyId: who.id, contractId: who.contract } : {}), date: `${today}T01:00:00`, post: true,
    lines: lines.map(([itemId, quantity, price]) => ({ itemId, quantity, ...(who ? { price: price ?? "10", vatRate: "18" } : {}) })), ...more,
  }), ctx({ kind })))
  const receive = async (lines: Line[]) => good<{ document: { id: string } }>(await write("receipt", supplier, lines)).document.id
  const newKind = async (name: string, basis: string, percent = "0", step = "0.10") => good<{ id: string }>(await call(kinds.POST(req(`${PRICES}/kinds`, "POST", { name, basis, percent, step })))).id
  const put = (kindId: string, list: [string, string | null][], from = today) => call(prices.POST(req(PRICES, "POST", { kindId, from, prices: list.map(([itemId, price]) => ({ itemId, price })) })))
  const list = async (query = "") => good<PriceList & { mayWrite: boolean; seesCost: boolean; guard: boolean }>(await call(prices.GET(req(`${PRICES}?${query}`))))
  const rowOf = async (id: string, name: string, query = "") => (await list(`${query}&search=${encodeURIComponent(name)}`)).rows.find((row) => row.id === id)
  const buys = (who: Party, kindId: string) => call(customers.PUT(req(`${PRICES}/customers`, "PUT", { counterpartyId: who.id, kindId })))
  const retail = async (id: string) => (await rls.runWithTenant(ORG, () => prisma.product.findFirst({ where: { organizationId: ORG, id }, select: { price: true } })))!.price
  /** What a new line of a sale to this customer would cost. */
  const offered = async (who: Party | null, id: string, name: string, more = "", day = today) => good<{ items: { id: string; price: string }[]; bought?: Record<string, string>; ownPrices?: Record<string, string> }>(await call(goods.GET(req(`${WAREHOUSE}/documents/sale/goods?organization=firm&warehouse=main&at=${day}T10:00:00&search=${encodeURIComponent(name)}${who ? `&counterparty=${who.id}` : ""}${more}`), ctx({ kind: "sale" })))).items.find((one) => one.id === id)?.price
  const dear = async () => good<{ rows: DearerRow[] }>(await call(dearer.GET(req(`${PRICES}/dearer`)))).rows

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
    goods = await import("@/app/api/v1/warehouse/documents/[kind]/goods/route")
    prices = await import("@/app/api/v1/warehouse/prices/route")
    dearer = await import("@/app/api/v1/warehouse/prices/dearer/route")
    preview = await import("@/app/api/v1/warehouse/prices/preview/route")
    keep = await import("@/app/api/v1/warehouse/prices/keep/route")
    settings = await import("@/app/api/v1/warehouse/prices/settings/route")
    customers = await import("@/app/api/v1/warehouse/prices/customers/route")
    kinds = await import("@/app/api/v1/warehouse/prices/kinds/route")
    kind = await import("@/app/api/v1/warehouse/prices/kinds/[id]/route")
    story = await import("@/app/api/v1/warehouse/prices/items/[id]/route")
    change = await import("@/app/api/v1/warehouse/prices/changes/[id]/route")
    tick = await import("@/lib/erp/prices-tick")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true, contracts: true, procurement: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "sales", "viewer", "accountant"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "firm", shortName: "LD TEST", name: "LD TEST MMC", prefix: "L3", voen: "1234567891" } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "firm", validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    as("admin")
    supplier = await party("supplier", "Qafqaz Kofe")
    tea = await party("customer", "Çay evi MMC")
    cafe = await party("customer", "Bakı Kofe Evi")
    market = await party("customer", "Gözəl Market MMC")
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => as("admin"))

  it("u2-B-631: a kind is counted from the retail price or from the last purchase, rounded as the company says; an item may have its own", async () => {
    const coffee = await item("Dənəli kofe")
    await receive([[coffee.id, "10", "20.10"]])
    const [whole, dealer, vip] = [await newKind("Topdan", "retail", "12"), await newKind("Diler", "purchase", "15"), await newKind("VIP", "hand")]
    const of = async (kindId: string) => { const row = await rowOf(coffee.id, coffee.name, `kind=${kindId}`); return [row?.price, row?.own, row?.stays] }
    // 26.90 − 12 % = 23.67 → 23.70; 20.10 + 15 % = 23.115 → 23.10; a price by hand nobody has written — none yet.
    expect([await of("retail"), await of(whole), await of(dealer), await of(vip)]).toEqual([["26.90", true, "6.80"], ["23.70", false, "3.60"], ["23.10", false, "3.00"], [null, false, null]])
    good(await put(whole, [[coffee.id, "22.50"]]))
    expect(await of(whole)).toEqual(["22.50", true, "2.40"])
    // Taken away, the rule counts again; the retail price has nobody to be counted from and is not taken away.
    good(await put(whole, [[coffee.id, null]]))
    expect([await of(whole), code(await put("retail", [[coffee.id, null]]))]).toEqual([["23.70", false, "3.60"], [400, "INVALID"]])
    expect([code(await call(kinds.POST(req(`${PRICES}/kinds`, "POST", { name: " topdan ", basis: "retail", percent: "5", step: "0.10" })))), code(await call(kinds.POST(req(`${PRICES}/kinds`, "POST", { name: "Aksiya", basis: "retail", percent: "95", step: "0.10" })))), (await list()).kinds.map((one) => one.name)]).toEqual([[409, "NAME_TAKEN"], [400, "PERCENT_FAR"], ["", "Topdan", "Diler", "VIP"]])
  })

  it("u2-B-634: the customer's own price stands in a sale by itself; everybody else buys at the retail one; a kind that is over gives them back to it", async () => {
    const tin = await item("Çay qutusu", { price: 10 })
    const kindId = await newKind("Mağazalar", "retail", "20")
    good(await buys(tea, kindId))
    expect([await offered(tea, tin.id, tin.name), await offered(cafe, tin.id, tin.name), await offered(null, tin.id, tin.name)]).toEqual(["8.00", "10.00", "10.00"])
    // «Другая цена»: chosen in the sale, it counts for what stands there already.
    const again = good<{ ownPrices?: Record<string, string> }>(await call(goods.GET(req(`${WAREHOUSE}/documents/sale/goods?organization=firm&warehouse=main&at=${today}T10:00:00&own=${tin.id}&priceKind=${kindId}&counterparty=${cafe.id}`), ctx({ kind: "sale" }))))
    expect(again.ownPrices).toEqual({ [tin.id]: "8.00" })
    // A storekeeper sees no sums: the sale takes the customer's price without them.
    await receive([[tin.id, "9", "5"]])
    as("storekeeper")
    const sold = good<{ document: { id: string } }>(await write("sale", tea, [[tin.id, "3"]], { lines: [{ itemId: tin.id, quantity: "3" }] })).document.id
    as("admin")
    expect((await rows<{ price: string }>(`SELECT "price"::numeric(15,2)::text AS "price" FROM "erp_document_lines" WHERE "organizationId" = $1 AND "documentId" = $2`, ORG, sold))[0].price).toBe("8.00")
    expect(good<{ customers: { name: string; lastSale: string | null }[] }>(await call(customers.GET(req(`${PRICES}/customers?kind=${kindId}`)))).customers).toEqual([{ id: tea.id, name: "Çay evi MMC", lastSale: today }])
    good(await call(kind.DELETE(req(`${PRICES}/kinds/${kindId}`, "DELETE"), ctx({ id: kindId }))))
    expect([await offered(tea, tin.id, tin.name), code(await buys(tea, kindId))]).toEqual(["10.00", [404, "PRICE_KIND_NOT_FOUND"]])
  })

  it("u2-B-632: from today a retail price is the product's own at once; from a later day it waits, a sale of that day takes it, and the day brings it into the CRM", async () => {
    const sugar = await item("Şəkər", { price: 1.9 }), later = dayAfter(today, 3)
    expect(good<Written>(await put("retail", [[sugar.id, "2.10"]]))).toMatchObject({ count: 1, now: true, itemIds: [sugar.id] })
    expect(await retail(sugar.id)).toBe(2.1)
    const ahead = good<Written>(await put("retail", [[sugar.id, "2.40"]], later))
    expect([ahead.now, await retail(sugar.id), await offered(null, sugar.id, sugar.name), await offered(null, sugar.id, sugar.name, "", later)]).toEqual([false, 2.1, "2.10", "2.40"])
    expect([(await rowOf(sugar.id, sugar.name))?.next, (await list()).ahead.find((one) => one.id === ahead.id)?.count]).toEqual([{ price: "2.40", from: later }, 1])
    await tick.runDuePrices(new Date())
    expect(await retail(sugar.id)).toBe(2.1)
    const on = new Date(`${later}T05:00:00Z`)
    expect([(await tick.runDuePrices(on)).applied, (await tick.runDuePrices(on)).applied, await retail(sugar.id)]).toEqual([1, 0, 2.4])
    // Begun, it is not taken back; one that has not begun — is.
    const other = good<Written>(await put("retail", [[sugar.id, "2.90"]], dayAfter(today, 9)))
    expect([code(await call(change.DELETE(req(`${PRICES}/changes/${ahead.id}`, "DELETE"), ctx({ id: ahead.id })))), (await call(change.DELETE(req(`${PRICES}/changes/${other.id}`, "DELETE"), ctx({ id: other.id })))).status, await offered(null, sugar.id, sugar.name, "", dayAfter(today, 9))]).toEqual([[409, "PRICE_CHANGE_BEGUN"], 200, "2.40"])
    expect([code(await put("retail", [[sugar.id, "2.40"]])), code(await put("retail", [[sugar.id, "3"]], dayAfter(today, -1)))]).toEqual([[409, "PRICES_SAME"], [400, "FROM_PAST"]])
    // A price worked out by the catalog is changed there.
    const offer = await item("Abunə", { price: 50, priceMode: "on_request" })
    expect(code(await put("retail", [[offer.id, "60"]]))).toEqual([409, "PRICE_BY_OFFER"])
  })

  it("u2-B-633: a change of many is shown before it is written, and what was shown is what is written", async () => {
    const [milk, jam] = [await item("Süd", { price: 2.45 }), await item("Mürəbbə", { price: 6 })]
    const invoice = await receive([[milk.id, "10", "1.60"], [jam.id, "4", "6.20"]])
    const shown = good<{ rows: ChangeRow[] }>(await call(preview.POST(req(`${PRICES}/preview`, "POST", { kindId: "retail", percent: "5", step: "0.10", of: { what: "receipt", documentId: invoice } })))).rows
    // 2.5725 → 2.60; 6.30 is above 6.20 by ten kopecks.
    expect(shown.map((row) => [row.id, row.was, row.price, row.stays])).toEqual([[jam.id, "6.00", "6.30", "0.10"], [milk.id, "2.45", "2.60", "1.00"]])
    expect(await retail(milk.id)).toBe(2.45)
    good(await put("retail", shown.map((row) => [row.id, row.price])))
    expect([await retail(milk.id), await retail(jam.id)]).toEqual([2.6, 6.3])
  })

  it("u2-B-635: bought dearer and sold at the old price — it is said, with the price that leaves the same share; looked at once, it is quiet until the next rise", async () => {
    const cups = await item("Fincan dəsti", { price: 24 }), names = async () => (await dear()).filter((row) => row.id === cups.id)
    await receive([[cups.id, "5", "14"]])
    expect([await names(), (await rowOf(cups.id, cups.name))?.before]).toEqual([[], null])
    await receive([[cups.id, "5", "15.20"]])
    // 24.00 × 15.20 / 14.00 = 26.057 → 26.06: the retail kind rounds to a kopeck until the company says otherwise.
    expect(await names()).toEqual([expect.objectContaining({ price: "24.00", before: "14.00", purchase: "15.20", stoodStays: "10.00", stays: "8.80", offer: "26.06" })])
    expect((await list("group=rose")).rows.map((row) => row.id)).toContain(cups.id)
    good(await call(keep.POST(req(`${PRICES}/keep`, "POST", { itemIds: [cups.id] }))))
    expect(await names()).toEqual([])
    await receive([[cups.id, "5", "16"]])
    expect((await names()).map((row) => [row.before, row.purchase])).toEqual([["15.20", "16.00"]])
    good(await put("retail", [[cups.id, "26"]]))
    expect(await names()).toEqual([])
  })

  it("u2-B-636: what is sold at a loss and what has no price stand in groups of their own", async () => {
    const [salt, box] = [await item("Duz", { price: 0.5 }), await item("Qutu", { price: 0 })]
    await receive([[salt.id, "10", "0.70"]])
    expect([(await list("group=loss")).rows.map((row) => row.id), (await list("group=none")).rows.map((row) => row.id)]).toEqual([expect.arrayContaining([salt.id]), expect.arrayContaining([box.id])])
    expect((await rowOf(salt.id, salt.name))?.stays).toBe("-0.20")
  })

  it("u2-B-637: «Не продавать дешевле закупки» stops whoever does not see the purchase and says only the line; whoever sees it decides", async () => {
    const oil = await item("Zeytun yağı", { price: 20 })
    await receive([[oil.id, "10", "15"]])
    const cheap = () => write("sale", market, [[oil.id, "1", "14.99"]])
    as("sales")
    expect((await cheap()).status).toBe(201)
    expect((await call(settings.PUT(req(`${PRICES}/settings`, "PUT", { guard: true })))).status).toBe(403)
    as("admin")
    expect(good<{ guard: boolean }>(await call(settings.PUT(req(`${PRICES}/settings`, "PUT", { guard: true }))))).toEqual({ guard: true })
    as("sales")
    const refused = await cheap()
    expect([code(refused), refused.body.lines, JSON.stringify(refused.body).includes("15")]).toEqual([[409, "SALE_AT_LOSS"], [1], false])
    expect((await write("sale", market, [[oil.id, "1", "15"]])).status).toBe(201)
    as("accountant")
    expect((await cheap()).status).toBe(201)
    as("admin")
    good(await call(settings.PUT(req(`${PRICES}/settings`, "PUT", { guard: false }))))
  })

  it("u2-B-638: the story of an item says how its price and its purchase went; a seller sees the prices and not the purchase; another company sees nothing", async () => {
    const wax = await item("Şam", { price: 5 })
    await receive([[wax.id, "10", "3"]])
    good(await put("retail", [[wax.id, "5.50"]]))
    const read = async () => good<PriceStory & { mayWrite: boolean }>(await call(story.GET(req(`${PRICES}/items/${wax.id}`), ctx({ id: wax.id }))))
    const mine = await read()
    expect([mine.sold.map((one) => one.price), mine.paid.map((one) => one.price), mine.purchase, mine.stays, mine.kinds[0].price]).toEqual([["5.00", "5.50"], ["3.00"], "3.00", "2.50", "5.50"])
    as("sales")
    const theirs = await read()
    expect([theirs.sold.at(-1)?.price, theirs.paid, theirs.purchase, theirs.stays, theirs.mayWrite, (await put("retail", [[wax.id, "1"]])).status, (await call(dearer.GET(req(`${PRICES}/dearer`)))).status]).toEqual(["5.50", [], null, null, false, 403, 403])
    expect((await rowOf(wax.id, wax.name))?.purchase).toBeNull()
    as("storekeeper")
    expect(code(await call(prices.GET(req(PRICES))))).toEqual([403, "PRICES_CLOSED"])
    as("admin", OTHER)
    expect([(await list()).rows, (await list()).kinds.length, code(await call(story.GET(req(`${PRICES}/items/${wax.id}`), ctx({ id: wax.id })))), code(await put("retail", [[wax.id, "1"]]))]).toEqual([[], 1, [404, "ITEM_NOT_FOUND"], [404, "ITEM_NOT_FOUND"]])
  })
})

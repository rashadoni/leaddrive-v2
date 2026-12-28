/**
 * «Что скоро закончится?» on a real Postgres (ERP card 047c; rules B-601–B-610): how fast an item leaves the warehouse is read from its own movements, what is on
 * its way — from «Закупки»; the request, the rules of an item and the word in the morning go by the real routes and the real bell. Every case has an item of
 * its own; the days are counted from today, as the page does. The application connects as a role without SUPERUSER and BYPASSRLS.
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
import type { SupplyCard, SupplyItem, SupplyShelf } from "@/lib/erp/supply-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_supply_${process.pid}_${Date.now()}`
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
const SUPPLY = `${WAREHOUSE}/supply`
const ORG = "erp-supply-tenant"
const OTHER = "erp-supply-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("what runs out soon, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let shelf!: typeof import("@/app/api/v1/warehouse/supply/route")
  let one!: typeof import("@/app/api/v1/warehouse/supply/[itemId]/route")
  let ask!: typeof import("@/app/api/v1/warehouse/supply/ask/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let morning!: typeof import("@/lib/erp/supply-notice")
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

  const DAY = 86_400_000
  const day = (back: number) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10)
  let count = 0
  const item = async (name: string, more: object = {}) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 1, ...more } }))
    return { id, name: `${name} ${count}` }
  }
  const party = async (kind: "supplier" | "customer", name: string) => {
    const id = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id, name } }))
    return { id, contract: good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: "firm", counterpartyId: id, number: "1" })))).contract.id }
  }
  type Party = Awaited<ReturnType<typeof party>>
  let supplier!: Party
  let buyer!: Party
  /** Lines of [item, quantity, price]. */
  const write = async (kind: string, back: number, lines: [string, string, string?][], more: object = {}) => {
    const who = kind === "receipt" ? supplier : buyer
    good(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
      comment: "", legalEntityId: "firm", warehouseId: "main", ...(kind === "requisition" ? {} : { priceMode: "on_top", counterpartyId: who.id, contractId: who.contract }), date: `${day(back)}T10:00:00`, post: true,
      lines: lines.map(([itemId, quantity, price]) => ({ itemId, quantity, ...(kind === "requisition" ? {} : { price: price ?? "10", vatRate: "18" }) })), ...more,
    }), ctx({ kind }))))
  }
  /** 98 pieces in four weeks: three and a half a day; `held` are left. */
  const steady = async (name: string, held: number) => {
    const goods = await item(name)
    await write("receipt", 60, [[goods.id, String(held + 98), "18.40"]])
    for (const [back, quantity] of [[24, "23"], [17, "25"], [10, "24"], [3, "26"]] as const) await write("sale", back, [[goods.id, quantity]])
    return goods
  }
  const list = async (query = "") => good<SupplyShelf & { sums: boolean; mayAsk: boolean; mayWrite: boolean; purchasing: boolean }>(await call(shelf.GET(req(`${SUPPLY}?${query}`))))
  const found = async (goods: { id: string; name: string }, query = "") => (await list(`search=${encodeURIComponent(goods.name)}&${query}`)).items.find((row) => row.id === goods.id) as SupplyItem
  const card = async (id: string) => good<{ card: SupplyCard }>(await call(one.GET(req(`${SUPPLY}/${id}`), ctx({ itemId: id })))).card
  const settle = (id: string, rules: object) => call(one.PUT(req(`${SUPPLY}/${id}`, "PUT", { keepDays: null, leadDays: null, pack: null, own: null, ...rules }), ctx({ itemId: id })))
  const order = (goods: { name: string }, quantity: number, more: object) => rls.runWithTenant(ORG, () => prisma.purchaseOrder.create({ data: { organizationId: ORG, seq: ++count, supplierId: supplier.id, ...more, items: { create: [{ organizationId: ORG, name: goods.name, unit: "ədəd", quantity, unitPrice: 10, total: 10 * quantity, receivedQuantity: (more as { status: string }).status === "received" ? quantity : 0 }] } } as never })) as Promise<{ id: string }>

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
    shelf = await import("@/app/api/v1/warehouse/supply/route")
    one = await import("@/app/api/v1/warehouse/supply/[itemId]/route")
    ask = await import("@/app/api/v1/warehouse/supply/ask/route")
    bell = await import("@/app/api/v1/notifications/route")
    morning = await import("@/lib/erp/supply-notice")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true, procurement: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "firm", shortName: "LD TEST", name: "LD TEST MMC", prefix: "L3", voen: "1234567891" } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "firm", validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    as("admin")
    supplier = await party("supplier", "Qafqaz Kofe")
    buyer = await party("customer", "Çay evi MMC")
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => as("admin"))

  it("u2-B-602, u2-B-603, u2-B-606: what leaves in a day, when to order and how much are counted from the movements of the item", async () => {
    const coffee = await steady("Dənəli kofe", 14)
    expect(await found(coffee)).toMatchObject({ group: "now", held: "14.000", daily: "3.500", lasts: 4, leadDays: 7, leadFrom: "none", least: "25.000", most: "130.000", order: "116.000", empty: 3, supplier: "Qafqaz Kofe", price: "18.40" })
    // What a buyer brought back was not needed; what was taken for the office was.
    await write("requisition", 2, [[coffee.id, "7"]])
    expect(await found(coffee)).toMatchObject({ held: "7.000", used: "105.000" })
    // The page of one group holds only it, the figures of all four stay.
    const enough = await list("group=enough")
    expect([enough.items.some((row) => row.id === coffee.id), enough.counts.now > 0, (await call(shelf.GET(req(`${SUPPLY}?group=else`)))).status]).toEqual([false, true, 400])
  })

  it("u2-B-602: goods that lie without leaving are not on the list, and those sold more than four weeks ago do not hurry anybody", async () => {
    const still = await item("Yatan mal"), old = await item("Köhnə mal")
    await write("receipt", 70, [[still.id, "50"], [old.id, "50"]])
    await write("sale", 40, [[old.id, "49"]])
    expect([await found(still), await found(old)]).toEqual([undefined, undefined])
  })

  it("u2-B-604, u2-B-605: what is asked for or ordered is on its way and is not offered twice; how long goods travel is read from the last orders", async () => {
    const tea = await steady("Qara çay", 14)
    for (const [sent, road] of [[150, 6], [120, 20], [95, 9]]) await order(tea, 100, { status: "received", sentAt: new Date(Date.now() - sent * DAY), createdAt: new Date(Date.now() - sent * DAY), receivedAt: new Date(Date.now() - (sent - road) * DAY) })
    // The middle of 6, 20 and 9: one late lorry does not decide.
    expect(await found(tea)).toMatchObject({ group: "now", leadDays: 9, leadFrom: "orders", least: "32.000", empty: 5 })
    const { request } = good<{ request: { id: string; number: string } }>(await call(ask.POST(req(`${SUPPLY}/ask`, "POST", { title: "Anbarı doldurmaq", lines: [{ itemId: tea.id, quantity: "124", note: "Qafqaz Kofe" }] }))))
    expect(await rows(`SELECT i."productId", i."quantity"::float8 AS "quantity", i."note", r."status" FROM "purchase_request_items" i JOIN "purchase_requests" r ON r."id" = i."requestId" WHERE i."organizationId" = $1 AND r."id" = $2`, ORG, request.id))
      .toEqual([{ productId: tea.id, quantity: 124, note: "Qafqaz Kofe", status: "submitted" }])
    expect(await found(tea)).toMatchObject({ group: "coming", order: "0.000", coming: [{ kind: "request", number: request.number, quantity: "124.000", arrived: false }] })
    // Ordered by purchasing, with a day; a cancelled order is not waited for.
    const cup = await steady("Fincan", 14)
    const made = await order(cup, 60, { status: "in_transit", sentAt: new Date(), expectedDeliveryAt: new Date(`${day(-3)}T00:00:00Z`) })
    expect(await found(cup)).toMatchObject({ group: "coming", coming: [{ kind: "order", quantity: "60.000", day: day(-3) }] })
    // Purchasing took it in: it waits for a receipt of the warehouse, and the receipt ends the waiting.
    await rls.runWithTenant(ORG, () => prisma.purchaseOrder.update({ where: { id: made.id }, data: { status: "received", receivedAt: new Date(), items: { updateMany: { where: {}, data: { receivedQuantity: 60 } } } } }))
    expect(await found(cup)).toMatchObject({ group: "coming", coming: [{ arrived: true }] })
    await write("receipt", 0, [[cup.id, "60"]])
    expect(await found(cup)).toMatchObject({ held: "74.000", coming: [] })
    await rls.runWithTenant(ORG, () => prisma.purchaseOrder.update({ where: { id: made.id }, data: { status: "cancelled", receivedAt: null } }))
    expect((await found(cup)).coming).toEqual([])
  })

  it("u2-B-601, u2-B-608: a person says for how many days to keep the stock, how long it travels and how many are in a pack, or names both limits", async () => {
    const cup = await steady("Çay dəsti", 171)
    expect((await found(cup)).group).toBe("enough")
    const after = good<{ card: SupplyCard }>(await call(one.PUT(req(`${SUPPLY}/${cup.id}`, "PUT", { keepDays: 60, leadDays: 45, pack: "12", own: null }), ctx({ itemId: cup.id })))).card
    expect(after.rules).toEqual({ keepDays: 60, leadDays: 45, pack: "12.000", own: null })
    // 45 days of 3,5 are 158: the 171 there are enough for three days more; up to 368, in dozens.
    expect(after.item).toMatchObject({ group: "soon", least: "158.000", most: "368.000", left: 3, order: "204.000", leadFrom: "card" })
    expect(after.weeks.map((week) => week.quantity).slice(-5)).toEqual(["0.000", "23.000", "25.000", "24.000", "26.000"])
    expect((await card(cup.id)).weeks).toHaveLength(12)
    good(await settle(cup.id, { own: { least: "480", most: "600" } }))
    expect(await found(cup)).toMatchObject({ group: "now", own: true, order: "429.000", leadDays: 7 })
    // What cannot be is refused by its field, and nothing changes.
    for (const [rules, field, problem] of [[{ keepDays: 0 }, "keepDays", "days"], [{ leadDays: 400 }, "leadDays", "days"], [{ pack: "0" }, "pack", "quantity"], [{ own: { least: "10", most: "5" } }, "most", "below"]] as const) {
      const answer = await settle(cup.id, rules)
      expect([answer.status, answer.body.code, answer.body.field, answer.body.problem]).toEqual([400, "SUPPLY_RULES", field, problem])
    }
    expect((await found(cup)).own).toBe(true)
    await expect(rows(`UPDATE "erp_item_supply" SET "most" = 1 WHERE "organizationId" = $1 AND "itemId" = $2 RETURNING 1`, ORG, cup.id)).rejects.toThrow(/erp_item_supply_limits_check/)
    good(await settle(cup.id, {}))
    expect(await found(cup)).toMatchObject({ group: "enough", own: false, keepDays: 30 })
  })

  it("u2-B-609: prices are for whoever sees them, the rules and the request — for whoever writes the warehouse, and another company sees nothing", async () => {
    const box = await steady("Qutu", 14)
    as("storekeeper")
    const seen = await list(`search=${encodeURIComponent(box.name)}`)
    expect([seen.sums, seen.mayWrite, seen.items[0].price]).toEqual([false, true, ""])
    as("viewer")
    expect([code(await settle(box.id, { keepDays: 14 })), code(await call(ask.POST(req(`${SUPPLY}/ask`, "POST", { title: "x", lines: [{ itemId: box.id, quantity: "1" }] }))))]).toEqual([[403, "FORBIDDEN"], [403, "FORBIDDEN"]])
    expect((await list()).mayAsk).toBe(false)
    as("admin", OTHER)
    expect([(await list()).items, (await call(one.GET(req(`${SUPPLY}/${box.id}`), ctx({ itemId: box.id })))).status, (await settle(box.id, { keepDays: 14 })).status, (await call(ask.POST(req(`${SUPPLY}/ask`, "POST", { title: "x", lines: [{ itemId: box.id, quantity: "1" }] })))).status]).toEqual([[], 404, 404, 404])
    // A company without «Закупки» has the list, and nobody to send it to.
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: OTHER }, data: { modules: { crm: true, warehouse: true, accounting: true, procurement: false } } }))
    expect([(await list()).purchasing, code(await call(ask.POST(req(`${SUPPLY}/ask`, "POST", { title: "x", lines: [{ itemId: box.id, quantity: "1" }] }))))]).toEqual([false, [403, "PROCUREMENT_OFF"]])
  })

  it("u2-B-610: in the morning the storekeeper is told once what has to be ordered, and again only when it runs out again", async () => {
    const jam = await steady("Mürəbbə", 14)
    /** By the clock of Baku, today. */
    const at = (hour: string) => new Date(`${day(0)}T${hour}:05:00+04:00`)
    const told = async (who: string) => {
      as(who)
      const { notifications } = good<{ notifications: { entityType: string; title: string; message: string; url: string }[] }>(await call(bell.GET(req("http://localhost:3000/api/v1/notifications"))))
      return notifications.filter((row) => row.entityType === "erp_supply")
    }
    const run = (hour: string) => rls.runWithRlsBypass(() => morning.runSupplyMornings(at(hour)))
    await run("07")
    expect(await told("storekeeper")).toEqual([])
    expect((await run("08")).told).toBe(1)
    const [first, ...none] = await told("storekeeper")
    expect([none, first.url, /məhsul sifariş olunmalıdır/.test(first.title), await told("admin"), await told("viewer")]).toEqual([[], "/warehouse/supply", true, [], []])
    // The next tick of the same morning says nothing new.
    expect((await run("09")).told).toBe(0)
    const mark = async () => (await rows<{ told: boolean }>(`SELECT "toldAt" IS NOT NULL AS "told" FROM "erp_item_supply" WHERE "organizationId" = $1 AND "itemId" = $2`, ORG, jam.id))[0]?.told
    expect(await mark()).toBe(true)
    // It came: the word is taken back, so the next time is a new one.
    await write("receipt", 0, [[jam.id, "500"]])
    await run("10")
    expect(await mark()).toBe(false)
  })
})

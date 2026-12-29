/**
 * Goods kept for a customer on a real Postgres (ERP card 047f; rules B-621–B-628): what is promised is not free, a sale of another customer is refused by the
 * name, the customer's own sale takes it and a cancelled one gives it back; what is short waits and stands behind the customer when it comes; a day that is over
 * frees the goods; an invoice paid is kept by itself. The documents go by the real routes, the notices — through the bell of whoever reads them.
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
import type { KeepSheet, ReservedShelf } from "@/lib/erp/reserve-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_reserve_${process.pid}_${Date.now()}`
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
const ORG = "erp-reserve-tenant"
const OTHER = "erp-reserve-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("goods kept for a customer, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let reserved!: typeof import("@/app/api/v1/warehouse/reserved/route")
  let one!: typeof import("@/app/api/v1/warehouse/reserved/[id]/route")
  let sheet!: typeof import("@/app/api/v1/warehouse/reserved/sheet/route")
  let settings!: typeof import("@/app/api/v1/warehouse/reserved/settings/route")
  let supply!: typeof import("@/app/api/v1/warehouse/supply/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let notice!: typeof import("@/lib/erp/reserve-notice")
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

  const RESERVED = `${WAREHOUSE}/reserved`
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
  // Today's documents stand at its first second: at 01:00 they were in the future from midnight to one in Baku, and the gate was red for everybody (2026-12-30).
  const write = (kind: string, who: Party | null, lines: Line[], more: object = {}) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", {
    comment: "", legalEntityId: "firm", warehouseId: "main", ...(who ? { priceMode: "on_top", counterpartyId: who.id, contractId: who.contract } : {}), date: `${today}T00:00:00`, post: true,
    lines: lines.map(([itemId, quantity, price]) => ({ itemId, quantity, ...(who ? { price: price ?? "10", vatRate: "18" } : {}) })), ...more,
  }), ctx({ kind })))
  const receive = async (lines: Line[]) => good<{ document: { id: string } }>(await write("receipt", supplier, lines)).document.id
  const sell = (who: Party, lines: Line[]) => write("sale", who, lines)
  const cancel = (id: string) => call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${id}/unpost`, "POST", {}), ctx({ kind: "sale", id })))
  const deal = async (who: Party | null, lines: [string, number, number?][], more: object = {}) => {
    const id = `deal-${++count}`
    await rls.runWithTenant(ORG, () => prisma.deal.create({ data: { organizationId: ORG, id, name: `Sövdələşmə ${count}`, stage: "LEAD", currency: "AZN", companyId: who?.id ?? null, ...more, lineItems: { create: lines.map(([productId, quantity, unitPrice], index) => ({ organizationId: ORG, productId, name: productId, quantity, unitPrice: unitPrice ?? 26.9, sortOrder: index })) } } as never }))
    return id
  }
  const invoice = async (who: Party, lines: [string, number][], more: object = {}) => {
    const id = `invoice-${++count}`
    await rls.runWithTenant(ORG, () => prisma.invoice.create({ data: { organizationId: ORG, id, invoiceNumber: `INV-${count}`, title: "Hesab", currency: "AZN", status: "sent", companyId: who.id, createdBy: `admin-${ORG}`, issueDate: new Date(), ...more, items: { create: lines.map(([productId, quantity], index) => ({ productId, name: productId, quantity, unitPrice: 26.9, total: 26.9 * quantity, sortOrder: index })) } } as never }))
    return id
  }
  const look = async (kind: string, id: string) => good<KeepSheet & { mayKeep: boolean }>(await call(sheet.GET(req(`${RESERVED}/sheet?kind=${kind}&id=${id}`))))
  const keep = (body: object, until = dayAfter(today, 7)) => call(reserved.POST(req(RESERVED, "POST", { legalEntityId: "firm", warehouseId: "main", until, ...body })))
  const keepDeal = async (id: string, items: [string, string][], until?: string) => good<{ id: string }>(await keep({ source: { kind: "deal", id }, items: items.map(([itemId, quantity]) => ({ itemId, quantity })) }, until)).id
  const list = async (query = "") => good<ReservedShelf & { mayWrite: boolean; maySet: boolean }>(await call(reserved.GET(req(`${RESERVED}?${query}`))))
  const ofItem = async (itemId: string) => (await list(`item=${itemId}`)).rows.map((row) => [row.counterparty, ...row.lines.filter((line) => line.itemId === itemId).flatMap((line) => [line.quantity, line.kept])])
  const heard = async (who: string) => { const before = session.current; as(who); const { body } = await call(bell.GET(req("http://localhost:3000/api/v1/notifications?limit=50"))); session.current = before; return (body.data.notifications ?? body.data) as { title: string; message: string; entityType: string; url?: string }[] }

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
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    reserved = await import("@/app/api/v1/warehouse/reserved/route")
    one = await import("@/app/api/v1/warehouse/reserved/[id]/route")
    sheet = await import("@/app/api/v1/warehouse/reserved/sheet/route")
    settings = await import("@/app/api/v1/warehouse/reserved/settings/route")
    supply = await import("@/app/api/v1/warehouse/supply/route")
    bell = await import("@/app/api/v1/notifications/route")
    notice = await import("@/lib/erp/reserve-notice")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true, contracts: true, procurement: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "sales", "viewer"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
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

  it("u2-B-621, u2-B-624: what is kept is there and is not free — a sale to another customer is refused, and says to whom it was promised", async () => {
    const coffee = await item("Dənəli kofe")
    await receive([[coffee.id, "24"]])
    await keepDeal(await deal(tea, [[coffee.id, 10]]), [[coffee.id, "10"]])
    await keepDeal(await deal(cafe, [[coffee.id, 6]]), [[coffee.id, "6"]])
    const refused = await sell(market, [[coffee.id, "12"]])
    expect(refused).toMatchObject({ status: 409, body: { code: "KEPT_FOR_OTHERS", item: coffee.name, asked: "12.000", stock: "24.000", free: "8.000", line: 1, kept: [{ counterparty: "Çay evi MMC", quantity: "10.000", author: "admin" }, { counterparty: "Bakı Kofe Evi", quantity: "6.000" }] } })
    // Nothing was written: what is free is sold as before.
    expect((await rows<{ n: number }>(`SELECT COUNT(*)::int AS "n" FROM "erp_documents" WHERE "organizationId" = $1 AND "counterpartyId" = $2 AND "state" = 'posted'`, ORG, market.id))[0].n).toBe(0)
    good(await sell(market, [[coffee.id, "8"]]))
    expect(code(await sell(market, [[coffee.id, "0.001"]]))).toEqual([409, "KEPT_FOR_OTHERS"])
    // Taken for the office or sent to another shelf — the same; what is broken is written off, whoever it was promised to.
    expect(code(await write("requisition", null, [[coffee.id, "1"]]))).toEqual([409, "KEPT_FOR_OTHERS"])
    good(await write("writeoff", null, [[coffee.id, "1"]]))
  })

  it("u2-B-625: the customer's own sale takes what was kept, and gives it back when it is cancelled", async () => {
    const coffee = await item("Kofe 250 q")
    await receive([[coffee.id, "20"]])
    await keepDeal(await deal(tea, [[coffee.id, 10]]), [[coffee.id, "10"]])
    const part = good<{ document: { id: string } }>(await sell(tea, [[coffee.id, "4"]])).document.id
    expect(await ofItem(coffee.id)).toEqual([["Çay evi MMC", "6.000", "6.000"]])
    // Beyond the promise the customer takes what is free, like anybody.
    const more = good<{ document: { id: string } }>(await sell(tea, [[coffee.id, "9"]])).document.id
    expect(await ofItem(coffee.id)).toEqual([])
    expect((await cancel(more)).status).toBe(200)
    expect((await cancel(part)).status).toBe(200)
    expect(await ofItem(coffee.id)).toEqual([["Çay evi MMC", "10.000", "10.000"]])
    expect(code(await sell(market, [[coffee.id, "11"]]))).toEqual([409, "KEPT_FOR_OTHERS"])
  })

  it("u2-B-622: a deal shows what is there; more than there is may be promised, the rest waits and stands behind the customer when it comes", async () => {
    const cups = await item("Fincan dəsti"), help = await item("Çatdırılma", { erpKind: "services" })
    await receive([[cups.id, "6"]])
    await keepDeal(await deal(cafe, [[cups.id, 2]]), [[cups.id, "2"]])
    const id = await deal(tea, [[cups.id, 3, 20], [cups.id, 2, 20], [help.id, 1]])
    expect((await look("deal", id)).lines).toEqual([{ itemId: cups.id, name: cups.name, unit: "ədəd", needed: "5.000", stock: "6.000", others: "2.000", free: "4.000", mine: "0.000" }])
    await keepDeal(id, [[cups.id, "5"]])
    expect(await look("deal", id)).toMatchObject({ lines: [{ mine: "4.000", others: "2.000" }], reservation: { until: dayAfter(today, 7), author: "admin" } })
    expect([(await list(`item=${cups.id}&group=waits`)).rows.length, (await list(`item=${cups.id}`)).counts]).toEqual([1, { all: 2, soon: 0, paid: 0, waits: 1 }])
    // Whoever was promised first is not passed by the one who waits.
    expect((await sell(tea, [[cups.id, "5"]])).body).toMatchObject({ code: "KEPT_FOR_OTHERS", free: "4.000" })
    await receive([[cups.id, "3"]])
    expect(await look("deal", id)).toMatchObject({ lines: [{ mine: "5.000", free: "7.000" }] })
    // Given again it is the same promise, with new numbers.
    await keepDeal(id, [[cups.id, "1"]])
    expect((await ofItem(cups.id)).sort()).toEqual([["Bakı Kofe Evi", "2.000", "2.000"], ["Çay evi MMC", "1.000", "1.000"]])
    expect([code(await keep({ source: { kind: "deal", id: await deal(null, [[cups.id, 1]]) }, items: [{ itemId: cups.id, quantity: "1" }] })), code(await keep({ counterpartyId: tea.id, items: [{ itemId: help.id, quantity: "1" }] })), code(await keep({ source: { kind: "deal", id: "nothing" }, items: [{ itemId: cups.id, quantity: "1" }] }))])
      .toEqual([[409, "RESERVE_NO_CUSTOMER"], [404, "ITEM_NOT_FOUND"], [404, "SOURCE_NOT_FOUND"]])
  })

  it("u2-B-623: until a day and no longer than the company allows; the day after it the goods are free by themselves", async () => {
    const choco = await item("Şokolad")
    await receive([[choco.id, "5"]])
    const id = await deal(tea, [[choco.id, 5]])
    const ask = (until: string) => keep({ source: { kind: "deal", id }, items: [{ itemId: choco.id, quantity: "5" }] }, until)
    expect([code(await ask(dayAfter(today, 15))), code(await ask(dayAfter(today, -1))), code(await ask("2026-13-40"))]).toEqual([[400, "UNTIL_FAR"], [400, "UNTIL_PAST"], [400, "UNTIL_WRONG"]])
    const kept = good<{ id: string }>(await ask(today)).id
    expect(code(await sell(market, [[choco.id, "1"]]))).toEqual([409, "KEPT_FOR_OTHERS"])
    await rls.runWithTenant(ORG, () => prisma.erpReservation.updateMany({ where: { organizationId: ORG, id: kept }, data: { untilOn: new Date(`${dayAfter(today, -1)}T00:00:00Z`), createdAt: new Date("2026-01-01T00:00:00Z") } }))
    expect(await ofItem(choco.id)).toEqual([])
    // Free for anybody; given again it begins anew, behind whoever was promised meanwhile.
    good(await sell(market, [[choco.id, "1"]]))
    await keepDeal(await deal(cafe, [[choco.id, 3]]), [[choco.id, "3"]])
    good(await ask(dayAfter(today, 3)))
    expect((await ofItem(choco.id)).sort()).toEqual([["Bakı Kofe Evi", "3.000", "3.000"], ["Çay evi MMC", "5.000", "1.000"]])
    good(await call(settings.PUT(req(`${RESERVED}/settings`, "PUT", { days: 30, paid: false }))))
    good(await ask(dayAfter(today, 30)))
    good(await call(settings.PUT(req(`${RESERVED}/settings`, "PUT", { days: 14, paid: false }))))
  })

  it("u2-B-626: whoever promised hears the day before, once for a day, and who let the goods go", async () => {
    const mug = await item("Fincan")
    await receive([[mug.id, "9"]])
    as("sales")
    const mine = await keepDeal(await deal(cafe, [[mug.id, 6]], { assignedTo: `sales-${ORG}` }), [[mug.id, "6"]], dayAfter(today, 1))
    await rls.runWithTenant(ORG, async () => { expect([await notice.tellEnding(ORG, today), await notice.tellEnding(ORG, today)]).toEqual([1, 0]) })
    expect((await heard("sales")).filter((row) => row.entityType === "erp_reserve")).toMatchObject([{ title: "Saxlanılan malın vaxtı sabah bitir", message: "Bakı Kofe Evi. Uzadın, yoxsa mal sərbəst olacaq." }])
    // Kept longer, it is told about again when its new day comes.
    good(await call(one.PUT(req(`${RESERVED}/${mine}`, "PUT", { until: dayAfter(today, 5) }), ctx({ id: mine }))))
    await rls.runWithTenant(ORG, async () => { expect(await notice.tellEnding(ORG, today)).toBe(0) })
    as("admin")
    good(await call(one.DELETE(req(`${RESERVED}/${mine}`, "DELETE"), ctx({ id: mine }))))
    expect((await heard("sales")).filter((row) => row.title.includes("buraxıldı"))).toMatchObject([{ message: "Bakı Kofe Evi. Buraxan: admin." }])
    expect([code(await call(one.DELETE(req(`${RESERVED}/${mine}`, "DELETE"), ctx({ id: mine })))), code(await call(one.PUT(req(`${RESERVED}/${mine}`, "PUT", { until: today }), ctx({ id: mine }))))]).toEqual([[409, "RESERVE_GONE"], [409, "RESERVE_GONE"]])
    good(await sell(market, [[mug.id, "9"]]))
  })

  it("u2-B-627: an invoice paid after the switch puts its goods aside by itself, once; one paid before, or shipped already, does not", async () => {
    const jam = await item("Mürəbbə")
    await receive([[jam.id, "30"]])
    const pay = (id: string) => rls.runWithTenant(ORG, async () => { await prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: id, amount: 1 } }); await prisma.invoice.updateMany({ where: { organizationId: ORG, id }, data: { status: "paid" } }) })
    await pay(await invoice(tea, [[jam.id, 9]]))
    good(await call(settings.PUT(req(`${RESERVED}/settings`, "PUT", { days: 14, paid: true }))))
    const id = await invoice(cafe, [[jam.id, 4]])
    await pay(id)
    await rls.runWithTenant(ORG, async () => { expect([await notice.keepPaid(ORG, today), await notice.keepPaid(ORG, today)]).toEqual([1, 0]) })
    const shelf = await list(`item=${jam.id}&group=paid`)
    expect(shelf.rows).toMatchObject([{ counterparty: "Bakı Kofe Evi", paid: true, until: dayAfter(today, 14), source: { kind: "invoice", id }, lines: [{ quantity: "4.000", kept: "4.000" }] }])
    // Let go by a person, it does not come back.
    good(await call(one.DELETE(req(`${RESERVED}/${shelf.rows[0].id}`, "DELETE"), ctx({ id: shelf.rows[0].id }))))
    await rls.runWithTenant(ORG, async () => { expect(await notice.keepPaid(ORG, today)).toBe(0) })
    good(await call(settings.PUT(req(`${RESERVED}/settings`, "PUT", { days: 14, paid: false }))))
  })

  it("u2-B-625: a sale is made of the promise — the customer, what is left and the price of the deal stand already", async () => {
    const bag = await item("Kağız torba")
    await receive([[bag.id, "50"]])
    const id = await keepDeal(await deal(tea, [[bag.id, 20, 1.8]]), [[bag.id, "20"]])
    good(await sell(tea, [[bag.id, "5"]]))
    const { document: draft } = good<{ document: { counterpartyId: string; warehouseId: string; lines: object[] } }>(await call(fresh.GET(req(`${WAREHOUSE}/documents/sale/new?reservation=${id}`), ctx({ kind: "sale" }))))
    expect(draft).toMatchObject({ counterpartyId: tea.id, warehouseId: "main", legalEntityId: "firm", priceMode: "on_top", lines: [{ itemId: bag.id, quantity: "15.000", price: "1.80", vatRate: "18" }] })
  })

  it("u2-B-628: what is promised is not counted as there by «Tez bitən mallar», and the list has its sums and rights", async () => {
    const milk = await item("Süd tozu")
    await receive([[milk.id, "40"]])
    good(await sell(market, [[milk.id, "14"]]))
    const at = async () => good<{ items: { id: string; held: string; promised: string; group: string }[] }>(await call(supply.GET(req(`${WAREHOUSE}/supply?search=${encodeURIComponent(milk.name)}`)))).items.find((row) => row.id === milk.id)
    const before = await at()
    await keepDeal(await deal(tea, [[milk.id, 26]]), [[milk.id, "26"]])
    expect([before?.promised, await at()]).toEqual(["0.000", expect.objectContaining({ held: "26.000", promised: "26.000", group: "now" })])
    as("viewer")
    expect([(await list(`item=${milk.id}`)).mayWrite, (await keep({ counterpartyId: tea.id, items: [{ itemId: milk.id, quantity: "1" }] })).status, (await call(settings.PUT(req(`${RESERVED}/settings`, "PUT", { days: 1, paid: false })))).status]).toEqual([false, 403, 403])
    as("sales")
    expect([(await list(`item=${milk.id}`)).mayWrite, (await list()).maySet]).toEqual([true, false])
    as("admin", OTHER)
    expect([(await list()).rows, (await call(sheet.GET(req(`${RESERVED}/sheet?kind=deal&id=${await rls.runWithTenant(ORG, async () => (await prisma.deal.findFirst({ where: { organizationId: ORG }, select: { id: true } }))!.id)}`)))).status]).toEqual([[], 404])
  })

  it("u2-B-624: two sales at one moment do not pass by one promise", async () => {
    const box = await item("Hədiyyə qutusu")
    await receive([[box.id, "10"]])
    await keepDeal(await deal(tea, [[box.id, 6]]), [[box.id, "6"]])
    const answers = await Promise.all([cafe, market].map((who) => sell(who, [[box.id, "3"]])))
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
  })

  it("an invoice looks at the warehouse where its goods are, not at the one that sold last", async () => {
    await rls.runWithTenant(ORG, () => prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "side", code: "00-000002", name: "Mağaza anbarı" } }))
    const vase = await item("Güldan"), tray = await item("Məcməyi")
    await receive([[vase.id, "9"], [tray.id, "9"]])
    good(await write("receipt", supplier, [[vase.id, "2"], [tray.id, "2"]], { warehouseId: "side" }))
    good(await write("sale", market, [[vase.id, "1"]], { warehouseId: "side" }))
    const asked = async (count: number) => look("invoice", await invoice(cafe, [[vase.id, count], [tray.id, 1]]))
    expect(await asked(4)).toMatchObject({ place: { legalEntityId: "firm", warehouseId: "main" }, lines: [{ needed: "4.000", stock: "9.000", free: "9.000" }, { stock: "9.000" }] })
    // Enough where it is usually sold, or nowhere: it stays there.
    expect([(await asked(1)).place, (await asked(40)).place]).toEqual([{ legalEntityId: "firm", warehouseId: "side" }, { legalEntityId: "firm", warehouseId: "side" }])
    // What is promised to somebody there is not free: the other warehouse has more to give.
    good(await keep({ counterpartyId: tea.id, warehouseId: "side", items: [{ itemId: vase.id, quantity: "1" }] }))
    expect((await asked(1)).place).toMatchObject({ warehouseId: "main" })
    // A warehouse a person has named is the one that is looked at.
    const named = await invoice(cafe, [[vase.id, 4]])
    expect(good<KeepSheet>(await call(sheet.GET(req(`${RESERVED}/sheet?kind=invoice&id=${named}&organization=firm&warehouse=side`))))).toMatchObject({ place: { warehouseId: "side" }, lines: [{ stock: "1.000", others: "1.000", free: "0.000" }] })
    good(await write("sale", market, [[vase.id, "1"]]))
  })

  it("u2-B-626: the trial is erased with its promises: a company that begins to work has nothing kept from the days of learning", async () => {
    const { eraseTrial } = await import("@/lib/erp/opening-check-store")
    const kept = async () => (await list()).counts.all
    const before = await kept()
    expect(before > 0).toBe(true)
    // The number a person saw is the number that goes: asked with a wrong one, nothing is erased — the promises neither.
    const refusal = await rls.runWithTenant(ORG, () => eraseTrial(ORG, `admin-${ORG}`, "firm", { keepOpening: false, seen: -1 })).catch((error: { code: string; more: { count: number } }) => error) as { code: string; more: { count: number } }
    expect([refusal.code, await kept()]).toEqual(["TRIAL_CHANGED", before])
    await rls.runWithTenant(ORG, () => eraseTrial(ORG, `admin-${ORG}`, "firm", { keepOpening: false, seen: refusal.more.count }))
    expect([await kept(), await rls.runWithTenant(ORG, () => prisma.erpDocument.count({ where: { organizationId: ORG } }))]).toEqual([0, 0])
  })
})

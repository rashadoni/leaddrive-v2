/**
 * «Отчёт производства за смену» on a real Postgres (ERP card 047a; rules B-491–B-499b): what the workshop made comes to the warehouse at its planned price, the
 * materials leave it by FIFO, the waste comes back — written, posted and taken back by the real routes, on the program's own example of three shelves.
 * Every case has an organization of its own. The application connects as a role without SUPERUSER and BYPASSRLS.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { Movements } from "@/lib/erp/movements-store"
import type { OrderStand, NewProduction, ProductionCard, ProductionGlance, ProductionFrame, WorkshopHome } from "@/lib/erp/production-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_made_${process.pid}_${Date.now()}`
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
const PRODUCTION = `${WAREHOUSE}/production`
const MANUFACTURING = "http://localhost:3000/api/v1/manufacturing"
const ORG = "erp-made-tenant"
const OTHER = "erp-made-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("the output of the workshop, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let cost!: typeof import("@/app/api/v1/accounting/cost/route")
  let home!: typeof import("@/app/api/v1/warehouse/production/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/production/new/route")
  let fill!: typeof import("@/app/api/v1/warehouse/production/fill/route")
  let stock!: typeof import("@/app/api/v1/warehouse/production/stock/route")
  let ask!: typeof import("@/app/api/v1/warehouse/production/ask/route")
  let report!: typeof import("@/app/api/v1/warehouse/production/[id]/route")
  let state!: typeof import("@/app/api/v1/warehouse/production/[id]/state/route")
  let order!: typeof import("@/app/api/v1/manufacturing/orders/[id]/route")
  let act!: typeof import("@/app/api/v1/manufacturing/orders/[id]/actions/route")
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
  const refused = (answer: { status: number; body: unknown }) => { expect(answer.status >= 400, JSON.stringify(answer.body)).toBe(true); return answer.body as { code: string; line?: number; part?: string; stock?: string; missing?: string; left?: string } }
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let count = 0
  const item = async (name: string, erpKind: string | null, more: object = {}) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `${name} ${count}`, unit: "ədəd", erpKind, price: 1, ...more } }))
    return id
  }
  /**
   * The program's own example (note 34): 50 kg of steel at 12,00 and 100 bolts at 0,25 of 5 January, and the shelf nobody made yet, in a group of its own.
   */
  const place = async () => {
    const entity = `firm-${++count}`, supplier = `party-${count}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: entity, name: `LD TEST ${count} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      await prisma.company.create({ data: { organizationId: ORG, id: supplier, name: "LD Təchizatçı MMC" } })
    })
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: entity, counterpartyId: supplier, number: "1" })))).contract.id
    const group = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Rəflər ${count}`, createdById: `admin-${ORG}` } })) as { id: string }
    const x = { entity, supplier, contract, group: group.id, steel: await item("Polad", "goods"), bolt: await item("Bolt", "goods"), shelf: await item("Metal rəf", null, { nomenclatureGroupId: group.id }) }
    await buy(x, "2026-01-05", [[x.steel, "50", "12"], [x.bolt, "100", "0.25"]])
    return x
  }
  type Place = Awaited<ReturnType<typeof place>>
  /** Lines of [item, quantity, price]. */
  const buy = async (x: Pick<Place, "entity" | "supplier" | "contract">, day: string, lines: [string, string, string][], warehouseId = "main") => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId, priceMode: "on_top", counterpartyId: x.supplier, contractId: x.contract, date: day.includes("T") ? day : `${day}T12:00:00`, post: true, lines: lines.map(([itemId, quantity, price]) => ({ itemId, quantity, price, vatRate: "18" })),
  }), ctx({ kind: "receipt" })))).document
  const sell = async (x: Place, day: string, quantity: string) => {
    const buyer = `party-${++count}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: buyer, name: "LD Alıcı MMC" } }))
    const contract = good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "customer", legalEntityId: x.entity, counterpartyId: buyer, number: "1" })))).contract.id
    return call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", { comment: "", legalEntityId: x.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: buyer, contractId: contract, date: day.includes("T") ? day : `${day}T12:00:00`, post: true, lines: [{ itemId: x.shelf, quantity, price: "120", vatRate: "18" }] }), ctx({ kind: "sale" })))
  }
  const send = (x: Place, body: object, date = "2026-01-10T12:00:00") => call(home.POST(req(PRODUCTION, "POST", { legalEntityId: x.entity, warehouseId: "main", comment: "", date, post: true, products: [], materials: [], ...body })))
  const made = async (...asked: Parameters<typeof send>) => good<{ document: ProductionCard }>(await send(...asked)).document
  /** The report of the example: three shelves for 90,00; 30 kg of steel and 30 bolts; 2 kg came back at 1,00. */
  const example = (x: Place, more: object = {}, date?: string) => made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }], materials: [{ itemId: x.steel, quantity: "30" }, { itemId: x.bolt, quantity: "30" }], waste: [{ itemId: x.steel, quantity: "2", price: "1" }], ...more }, date)
  const read = async (id: string) => good<{ document: ProductionCard; frame: ProductionFrame }>(await call(report.GET(req(`${PRODUCTION}/${id}`), ctx({ id }))))
  const press = async (id: string, action: string) => call(state.POST(req(`${PRODUCTION}/${id}/state`, "POST", { action }), ctx({ id })))
  const entries = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements.entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** What an item stands at in the books: on the warehouses, and its quantity with its cost. */
  const held = async (x: Place, itemId: string) => {
    const [row] = await rows<{ stock: string; quantity: string; amount: string }>(`SELECT (SELECT COALESCE(SUM("quantity"), 0)::text FROM "wh_balances" WHERE "organizationId" = $1 AND "legalEntityId" = $2 AND "itemId" = $3) AS "stock",
      COALESCE(SUM("quantity"), 0)::text AS "quantity", COALESCE(SUM("amount"), 0)::text AS "amount" FROM "wh_value_balances" WHERE "organizationId" = $1 AND "legalEntityId" = $2 AND "itemId" = $3`, ORG, x.entity, itemId)
    expect(row.quantity).toBe(row.stock)
    return [row.quantity, row.amount]
  }
  /** An order of the workshop for four shelves: 10 kg of steel and 5 % of waste, 8 bolts nobody tied to the warehouse, an hour and a half at 12,00. */
  const ordered = async (x: Place, { tied = true, status = "ready" } = {}) => rls.runWithTenant(ORG, async () => {
    const spec = await prisma.productionSpec.create({ data: { organizationId: ORG, name: `Metal rəf ${x.shelf}`, productId: x.shelf, unit: "ədəd", currency: "AZN", version: 1, versions: { create: [{ organizationId: ORG, version: 1,
      materials: [{ name: "Polad", productId: x.steel, quantity: 10, unit: "kq", wastePct: 5, unitCost: 12 }, { name: "Bolt M8", productId: tied ? x.bolt : null, quantity: 8, unit: "ədəd", wastePct: 0, unitCost: 0.25 }], stages: [{ name: "Kəsim", minutes: 60, assigneeId: null }, { name: "Yığım", minutes: 30, assigneeId: null }] }] } } })
    const { createOrder } = await import("@/lib/manufacturing/orders")
    const made = await createOrder({ orgId: ORG, actorId: `admin-${ORG}`, specId: spec.id, quantity: 4, dueDate: "2026-02-01", masterId: null, note: null, customerName: "Aysel Həsənova", sale: null, hourlyRate: 12, rateCurrency: "AZN", people: new Set() } as unknown as Parameters<typeof createOrder>[0])
    await prisma.productionOrderStage.updateMany({ where: { orderId: made.id }, data: { status: status === "ready" ? "done" : "waiting" } })
    await prisma.productionOrder.update({ where: { id: made.id }, data: { status } })
    return made.id
  }) as Promise<string>
  const workshop = async (x: Place) => good<WorkshopHome>(await call(home.GET(req(`${PRODUCTION}?organization=${x.entity}`))))
  const opened = async (query: string) => good<NewProduction>(await call(fresh.GET(req(`${PRODUCTION}/new?${query}`))))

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
    movements = await import("@/app/api/v1/accounting/movements/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    cost = await import("@/app/api/v1/accounting/cost/route")
    home = await import("@/app/api/v1/warehouse/production/route")
    fresh = await import("@/app/api/v1/warehouse/production/new/route")
    fill = await import("@/app/api/v1/warehouse/production/fill/route")
    stock = await import("@/app/api/v1/warehouse/production/stock/route")
    ask = await import("@/app/api/v1/warehouse/production/ask/route")
    report = await import("@/app/api/v1/warehouse/production/[id]/route")
    state = await import("@/app/api/v1/warehouse/production/[id]/state/route")
    order = await import("@/app/api/v1/manufacturing/orders/[id]/route")
    act = await import("@/app/api/v1/manufacturing/orders/[id]/actions/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true, manufacturing: true, procurement: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "shop", code: "00-000002", name: "Mağaza" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpPostingSettings.create({ data: { organizationId: ORG, costFrom: new Date("2026-01-01T00:00:00Z"), updatedById: `admin-${ORG}` } })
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

  it("another organization sees nothing of it", async () => {
    as("chief")
    const x = await place(), card = await example(x)
    as("admin", OTHER)
    expect((await call(report.GET(req(`${PRODUCTION}/${card.id}`), ctx({ id: card.id })))).status).toBe(404)
    expect(good<{ documents: ProductionGlance[] }>(await call(home.GET(req(`${PRODUCTION}?list`)))).documents).toEqual([])
    as("chief")
  })

  it("u2-B-491: the head of «Отчёт производства за смену» and its list", async () => {
    as("chief")
    const x = await place()
    const blank = await opened(`organization=${x.entity}`)
    expect([blank.costAccount, blank.warehouseId]).toEqual(["202.03.1", "main"])
    const card = await example(x, { comment: "birinci növbə" })
    expect(card).toMatchObject({ number: "L300-000001", date: "2026-01-10T12:00:00", state: "posted", costAccount: "202.03.1", legalEntityId: x.entity, warehouseId: "main", warehouseName: "Əsas anbar", comment: "birinci növbə" })
    const { documents } = good<{ documents: ProductionGlance[] }>(await call(home.GET(req(`${PRODUCTION}?list&organization=${x.entity}`))))
    expect(documents.map((one) => [one.date, one.number, one.warehouseName, one.legalEntityId, one.comment])).toEqual([["2026-01-10T12:00:00", "L300-000001", "Əsas anbar", x.entity, "birinci növbə"]])
    // The number is taken once and for good: the next report of the firm gets the next one.
    expect((await example(x, { materials: [], waste: [] })).number).toBe("L300-000002")
  })

  it("u2-B-492: a line of the output — the planned price and the planned sum, one from the other, the account of ready goods, the group of the product", async () => {
    as("chief")
    const x = await place()
    const card = await made(x, { products: [{ itemId: x.shelf, quantity: "3", price: "30" }, { itemId: await item("Asılqan", null), quantity: "3", amount: "100" }] })
    expect(card.lines.map((one) => [one.part, one.quantity, Number(one.price), one.amount, one.itemGroupId])).toEqual([["product", "3.000", 30, "90.00", x.group], ["product", "3.000", 33.333333, "100.00", ""]])
    // What the workshop makes is «Məhsul» from now on: it stands on 204.01.
    expect(await rows(`SELECT "erpKind" FROM "products" WHERE "organizationId" = $1 AND "id" = $2`, ORG, x.shelf)).toEqual([{ erpKind: "product" }])
    expect((await entries(card.id)).map(([debit]) => debit)).toEqual(["204.01", "204.01"])
  })

  it("u2-B-493: «Заполнить» takes the composition times the quantity, a material names what it went into and its cost item", async () => {
    as("chief")
    const x = await place(), rail = await item("Rels", "goods"), screw = await item("Vint", "goods")
    // The program's own numbers for two pieces: 30 / 1 / 24 / 8.
    const T = (name: string, productId: string, quantity: number) => ({ name, productId, quantity, unit: "ədəd", wastePct: 0, unitCost: null })
    await rls.runWithTenant(ORG, () => prisma.productionSpec.create({ data: { organizationId: ORG, name: `Rəf ${x.shelf}`, productId: x.shelf, unit: "ədəd", currency: "AZN", version: 1, versions: { create: [{ organizationId: ORG, version: 1, materials: [T("Polad", x.steel, 15), T("Bolt", x.bolt, 0.5), T("Rels", rail, 12), T("Vint", screw, 4)], stages: [] }] } } }))
    const { lines } = good<{ lines: { line: { itemId: string }; norm: string; madeItemId: string }[] }>(await call(fill.POST(req(`${PRODUCTION}/fill`, "POST", { legalEntityId: x.entity, date: "2026-01-10T12:00:00", products: [{ itemId: x.shelf, quantity: "2" }] }))))
    expect(lines.map((one) => [one.line.itemId, one.norm, one.madeItemId])).toEqual([[x.steel, "30.000", x.shelf], [x.bolt, "1.000", x.shelf], [rail, "24.000", x.shelf], [screw, "8.000", x.shelf]])
    const card = await made(x, { products: [{ itemId: x.shelf, quantity: "2", amount: "60" }], materials: [{ itemId: x.steel, quantity: "30", madeItemId: x.shelf }, { itemId: x.bolt, quantity: "1" }] })
    const [steel, bolt] = card.lines.filter((one) => one.part === "material")
    expect([steel.madeItemId, steel.itemGroupId, bolt.madeItemId]).toEqual([x.shelf, x.group, ""])
    expect(await rows(`SELECT DISTINCT c."name" FROM "erp_facts" f JOIN "erp_cost_items" c ON c."organizationId" = f."organizationId" AND c."id" = f."costItemId" WHERE f."organizationId" = $1 AND f."documentId" = $2`, ORG, card.id)).toEqual([{ name: "Materialların silinməsi" }])
  })

  it("u2-B-494: what was cut off comes back to the same warehouse as a batch of the report and makes the costs less", async () => {
    as("chief")
    const x = await place(), card = await example(x)
    expect(await held(x, x.steel)).toEqual(["22.000", "242.00"])
    expect(card.spent).toBe("365.50")
    // The batch is the report itself: the steel of 5 January goes first, the two kilograms at 1,00 after it.
    const next = await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "30" }], materials: [{ itemId: x.steel, quantity: "22" }] }, "2026-01-12T12:00:00")
    expect(next.spent).toBe("242.00")
    expect(await rows(`SELECT "layerId" = $3 AS "own", "quantity"::text, "amount"::text FROM "wh_value_entries" WHERE "organizationId" = $1 AND "documentId" = $2 AND "direction" = 'out' ORDER BY "amount" DESC`, ORG, next.id, card.id)).toEqual([{ own: false, quantity: "20.000", amount: "240.00" }, { own: true, quantity: "2.000", amount: "2.00" }])
  })

  it("u2-B-495: without output, without its planned sum or without the material it is not posted, and nothing is left of the try; without materials it is", async () => {
    as("chief")
    const x = await place()
    expect(refused(await send(x, { materials: [{ itemId: x.steel, quantity: "1" }] })).code).toBe("PRODUCTION_EMPTY")
    expect(refused(await send(x, { products: [{ itemId: x.shelf, quantity: "1" }] }))).toMatchObject({ code: "PLAN_SUM_REQUIRED", line: 1 })
    await made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }], materials: [{ itemId: x.steel, quantity: "30" }] })
    expect(refused(await send(x, { products: [{ itemId: x.shelf, quantity: "5", amount: "150" }], materials: [{ itemId: x.steel, quantity: "50" }] }, "2026-01-11T12:00:00"))).toMatchObject({ code: "NEGATIVE_STOCK", stock: "20.000", missing: "30.000" })
    expect([await held(x, x.steel), await held(x, x.shelf)]).toEqual([["20.000", "240.00"], ["3.000", "90.00"]])
    // A draft waits with whatever is written in it.
    expect(good<{ document: ProductionCard }>(await send(x, { post: false, products: [{ itemId: x.shelf, quantity: "1" }] })).document.state).toBe("draft")
    expect((await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "30" }] })).state).toBe("posted")
  })

  it("u2-B-496: the entries are the program's own — the output at the plan, the materials by FIFO, the waste with a minus", async () => {
    as("chief")
    const x = await place(), rack = await item("Stend", null, { nomenclatureGroupId: x.group })
    await buy(x, "2026-01-07", [[x.steel, "4", "18"]])
    const card = await made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }, { itemId: rack, quantity: "1", amount: "10" }], materials: [{ itemId: x.steel, quantity: "52" }, { itemId: x.bolt, quantity: "30" }], waste: [{ itemId: x.steel, quantity: "2", price: "1" }] })
    expect((await entries(card.id)).map((one) => one.join(" ")).sort()).toEqual([
      "202.03.1 205.01 -2.00", "202.03.1 205.01 36.00", "202.03.1 205.01 600.00", "202.03.1 205.01 7.50", "204.01 202.03.1 10.00", "204.01 202.03.1 90.00",
    ])
    // The group goes with every entry of 202.03.1: the closing of the month divides by it.
    expect(await rows(`SELECT DISTINCT "itemGroupId" FROM "erp_facts" WHERE "organizationId" = $1 AND "documentId" = $2`, ORG, card.id)).toEqual([{ itemGroupId: x.group }])
  })

  it("u2-B-497: until the month is closed what was made stands at its planned price and is sold by it", async () => {
    as("chief")
    const x = await place()
    await example(x)
    expect(await held(x, x.shelf)).toEqual(["3.000", "90.00"])
    const sale = good<{ document: DocumentCard }>(await sell(x, "2026-01-20", "1")).document
    expect(await entries(sale.id)).toContainEqual(["701.01", "204.01", "30.00"])
    expect(await held(x, x.shelf)).toEqual(["2.000", "60.00"])
    expect(refused(await sell(x, "2026-01-21", "5"))).toMatchObject({ code: "NEGATIVE_STOCK", stock: "2.000", missing: "3.000" })
  })

  it("u2-B-498: the planned price is offered — by the composition first, by the last output of the product then; the person's own stands", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x)
    // 10,5 kg at 12,00 and 8 bolts at 0,25, an hour and a half at 12,00.
    const first = await opened(`order=${orderId}&organization=${x.entity}&date=2026-01-10T12:00:00`)
    expect([Number(first.frame.source?.planned.price), first.frame.source?.planned.from]).toEqual([146, "composition"])
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", price: "155" }] })
    const second = await opened(`order=${orderId}&organization=${x.entity}&date=2026-01-11T12:00:00`)
    expect([Number(second.frame.source?.planned.price), second.frame.source?.planned.from]).toEqual([155, "last"])
  })

  it("u2-B-499: the composition comes from «Производство» with its waste; a material nobody tied is named once; more than the norm is no refusal", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x, { tied: false })
    const { frame } = await opened(`order=${orderId}&organization=${x.entity}&date=2026-01-10T12:00:00`)
    const [steel, bolt] = frame.source!.composition
    expect([steel.itemId, Number(steel.total), steel.of, bolt.itemId, bolt.name]).toEqual([x.steel, 42, "4.000", null, "Bolt M8"])
    const card = await made(x, { orderId, products: [{ itemId: x.shelf, quantity: "1", amount: "146" }], materials: [{ itemId: x.steel, quantity: "12", norm: "10.5" }, { itemId: x.bolt, quantity: "8", norm: "8" }], named: [{ materialId: bolt.materialId, itemId: x.bolt }] })
    expect(card.lines.filter((one) => one.part === "material").map((one) => [one.quantity, one.norm])).toEqual([["12.000", "10.500"], ["8.000", "8.000"]])
    expect((await opened(`order=${orderId}&organization=${x.entity}&date=2026-01-11T12:00:00`)).frame.source!.composition.map((one) => one.itemId)).toEqual([x.steel, x.bolt])
  })

  it("u2-B-499a: an order of the workshop is handed over in parts and never above what was ordered without a word; its card shows the warehouse", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x)
    expect((await workshop(x)).orders.find((one) => one.id === orderId)).toMatchObject({ ordered: "4.000", handed: "0.000", left: "4.000", status: "ready", short: 0 })
    const hand = (quantity: string, more: object = {}, day = "2026-01-10") => send(x, { orderId, products: [{ itemId: x.shelf, quantity, price: "146" }], ...more }, `${day}T12:00:00`)
    const part = good<{ document: ProductionCard }>(await hand("3", { materials: [{ itemId: x.steel, quantity: "31.5" }] })).document
    expect((await workshop(x)).orders.find((one) => one.id === orderId)).toMatchObject({ handed: "3.000", left: "1.000" })
    expect(refused(await hand("2", {}, "2026-01-11"))).toMatchObject({ code: "ORDER_OVER", left: "1.000" })
    good(await hand("2", { over: true }, "2026-01-11"))
    expect((await workshop(x)).orders.some((one) => one.id === orderId)).toBe(false)
    const { stand, documents: reports } = good<{ stand: OrderStand; documents: ProductionGlance[] }>(await call(home.GET(req(`${PRODUCTION}?order=${orderId}`))))
    expect([stand.order?.left, reports.length, reports.some((one) => one.id === part.id)]).toEqual(["0.000", 2, true])
    // Taken back — the order waits again.
    good(await press(part.id, "unpost"))
    expect((await workshop(x)).orders.find((one) => one.id === orderId)).toMatchObject({ handed: "2.000", left: "2.000" })
  })

  it("u2-B-499a: the workshop's card marks what lies on the warehouse and asks «Закупки» only for what is missing there", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x, { status: "planned" })
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "30" }], materials: [{ itemId: x.steel, quantity: "20" }] })
    as("admin")
    // 42 kg are needed and 30 are there; 32 bolts are needed and 100 are there.
    const { order: card } = good<{ order: { materials: { name: string; state: string }[]; next: { kind: string; count?: number } } }>(await call(order.GET(req(`${MANUFACTURING}/orders/${orderId}`), ctx({ id: orderId }))))
    expect(card.materials.map((one) => [one.name, one.state])).toEqual([["Polad", "buy"], ["Bolt M8", "have"]])
    expect(card.next).toMatchObject({ kind: "buy", count: 1 })
    good(await call(act.POST(req(`${MANUFACTURING}/orders/${orderId}/actions`, "POST", { action: "ask_materials" }), ctx({ id: orderId }))))
    expect(await rows(`SELECT i."name", i."quantity"::float8 AS "quantity" FROM "purchase_request_items" i JOIN "production_order_materials" m ON m."purchaseRequestItemId" = i."id" WHERE m."orderId" = $2 AND i."organizationId" = $1`, ORG, orderId)).toEqual([{ name: "Polad", quantity: 12 }])
  })

  it("u2-B-499b: a material is short — how many, where else it is, and the request to «Закупки»; the program does none of it by itself", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x)
    await buy(x, "2026-01-06", [[x.steel, "15", "13"]], "shop")
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "30" }], materials: [{ itemId: x.steel, quantity: "25" }] })
    expect((await workshop(x)).orders.find((one) => one.id === orderId)).toMatchObject({ short: 1, enough: "2.000" })
    const { frame } = await opened(`order=${orderId}&organization=${x.entity}&warehouse=main&date=2026-01-15T12:00:00`)
    expect(frame.stock[x.steel]).toBe("25.000")
    expect(frame.elsewhere[x.steel].warehouses).toEqual([{ id: "shop", name: "Mağaza", quantity: "15.000" }])
    expect(await rows(`SELECT COUNT(*)::int AS "asked" FROM "purchase_requests" WHERE "organizationId" = $1 AND "title" LIKE '%' || $2 || '%'`, ORG, x.shelf)).toEqual([{ asked: 0 }])
    as("admin")
    const { request } = good<{ request: { id: string; number: string } }>(await call(ask.POST(req(`${PRODUCTION}/ask`, "POST", { orderId, title: "Rəf", lines: [{ itemId: x.steel, quantity: "17" }] }))))
    expect(request.number).toMatch(/^PR-\d{4}$/)
    expect(await rows(`SELECT i."quantity"::float8 AS "quantity", m."state" FROM "purchase_request_items" i JOIN "production_order_materials" m ON m."purchaseRequestItemId" = i."id" WHERE i."organizationId" = $1 AND i."requestId" = $2`, ORG, request.id)).toEqual([{ quantity: 17, state: "asked" }])
    as("chief")
    // The figures under the hand of the person who writes: another warehouse, another day.
    expect(good<{ stock: Record<string, string> }>(await call(stock.GET(req(`${PRODUCTION}/stock?organization=${x.entity}&warehouse=shop&date=2026-01-15T12:00:00&items=${x.steel}`)))).stock[x.steel]).toBe("15.000")
  })

  it("a posted report is edited in place, taken off, marked and posted again; the books follow it to the kopeck", async () => {
    as("chief")
    const x = await place(), card = await example(x)
    const edited = good<{ document: ProductionCard }>(await call(report.PATCH(req(`${PRODUCTION}/${card.id}`, "PATCH", { legalEntityId: x.entity, warehouseId: "main", comment: "", updatedAt: card.updatedAt, products: [{ itemId: x.shelf, quantity: "4", price: "30" }], materials: [{ itemId: x.steel, quantity: "40" }] }), ctx({ id: card.id })))).document
    expect([edited.number, edited.state, await held(x, x.shelf), await held(x, x.steel), await held(x, x.bolt)]).toEqual([card.number, "posted", ["4.000", "120.00"], ["10.000", "120.00"], ["100.000", "25.00"]])
    // An older copy of it does not win over the newer one.
    expect((await call(report.PATCH(req(`${PRODUCTION}/${card.id}`, "PATCH", { legalEntityId: x.entity, warehouseId: "main", comment: "", updatedAt: card.updatedAt, products: [{ itemId: x.shelf, quantity: "9", price: "30" }], materials: [] }), ctx({ id: card.id })))).status).toBe(409)
    good(await press(card.id, "mark"))
    expect([await held(x, x.shelf), await held(x, x.steel)]).toEqual([["0.000", "0.00"], ["50.000", "600.00"]])
    good(await press(card.id, "unmark"))
    good(await press(card.id, "post"))
    expect([await held(x, x.shelf), await held(x, x.steel)]).toEqual([["4.000", "120.00"], ["10.000", "120.00"]])
    // What was sold already does not let the report go.
    good(await sell(x, "2026-01-20", "3"))
    expect(refused(await press(card.id, "unpost")).code).toBe("NEGATIVE_STOCK")
  })

  it("a receipt of the same second goes before the report and a sale after it; a receipt entered late is counted when the cost is counted again", async () => {
    as("chief")
    const x = await place(), moment = "2026-01-15T12:00:00", sheet = await item("Lövhə", "goods")
    await buy(x, moment, [[sheet, "10", "12"]])
    const card = await made(x, { products: [{ itemId: x.shelf, quantity: "2", amount: "100" }], materials: [{ itemId: sheet, quantity: "10" }] }, moment)
    const sale = good<{ document: DocumentCard }>(await sell(x, moment, "1")).document
    expect(await entries(sale.id)).toContainEqual(["701.01", "204.01", "50.00"])
    await buy(x, "2026-01-14", [[sheet, "4", "5"]])
    let after: unknown = null
    do after = good<{ next: unknown }>(await call(cost.POST(req(`${ACCOUNTING}/cost`, "POST", { after })))).next
    while (after)
    // Four at 5,00 and six at 12,00.
    expect((await read(card.id)).document.spent).toBe("92.00")
    expect(await held(x, sheet)).toEqual(["4.000", "48.00"])
  })

  it("«Сторно документа» takes out everything the report holds", async () => {
    as("chief")
    const x = await place(), card = await example(x)
    const { operation } = good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: x.entity, date: "2026-01-25T12:00:00", reversedId: card.id }))))
    expect((await entries(operation.id)).map((one) => one.join(" ")).sort()).toEqual(["202.03.1 205.01 -360.00", "202.03.1 205.01 -7.50", "202.03.1 205.01 2.00", "204.01 202.03.1 -90.00"])
    expect([await held(x, x.shelf), await held(x, x.steel), await held(x, x.bolt)]).toEqual([["0.000", "0.00"], ["50.000", "600.00"], ["100.000", "25.00"]])
  })

  it("a storekeeper receives without seeing a sum — the program puts the price; a viewer receives nothing", async () => {
    as("chief")
    const x = await place(), orderId = await ordered(x)
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", price: "155" }] })
    as("storekeeper")
    const blank = await opened(`order=${orderId}&organization=${x.entity}&date=2026-01-12T12:00:00`)
    expect([blank.frame.source?.planned.price, blank.frame.costs, blank.frame.batches]).toEqual([null, {}, {}])
    const card = good<{ document: ProductionCard }>(await send(x, { orderId, products: [{ itemId: x.shelf, quantity: "2" }], materials: [{ itemId: x.steel, quantity: "21" }] }, "2026-01-12T12:00:00")).document
    expect([card.state, card.spent, card.costs, card.lines.map((one) => one.amount)]).toEqual(["posted", null, {}, ["0.00", "0.00"]])
    as("chief")
    expect((await read(card.id)).document.lines[0]).toMatchObject({ amount: "310.00" })
    as("viewer")
    expect((await send(x, { products: [{ itemId: x.shelf, quantity: "1", price: "1" }] })).status).toBe(403)
    as("chief")
  })

  it("the base itself holds a line to its table and the facts to their document", async () => {
    as("chief")
    const x = await place(), card = await example(x)
    const wrong = (statement: string) => rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(statement, ORG, card.id))
    await expect(wrong(`UPDATE "erp_document_lines" SET "part" = 'other' WHERE "organizationId" = $1 AND "documentId" = $2`)).rejects.toThrow(/part_check/)
    await expect(wrong(`UPDATE "erp_document_lines" SET "madeItemId" = 'x' WHERE "organizationId" = $1 AND "documentId" = $2 AND "part" = 'product'`)).rejects.toThrow()
    await expect(wrong(`UPDATE "erp_facts" SET "amount" = 1 WHERE "organizationId" = $1 AND "documentId" = $2`)).rejects.toThrow(/permission denied|append|only/i)
  })
})

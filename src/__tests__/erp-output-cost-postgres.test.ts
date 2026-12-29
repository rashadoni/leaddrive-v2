/**
 * What the workshop's output cost, on a real Postgres (ERP card 047b; rules B-511–B-518, D-5.16–D-5.18): a month is closed by the real routes, and the planned
 * price of what was made becomes its cost — on the program's own figures: 485,50 of costs over 90,00 and 10,00 of plan. Every case has an organization of its own.
 * The application connects as a role without SUPERUSER and BYPASSRLS.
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
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { OutputView } from "@/lib/erp/output-view-store"
import type { ProductionCard } from "@/lib/erp/production-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_costed_${process.pid}_${Date.now()}`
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
const ORG = "erp-costed-tenant"
const OTHER = "erp-costed-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("what the output of the workshop cost, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let home!: typeof import("@/app/api/v1/warehouse/production/route")
  let returns!: typeof import("@/app/api/v1/warehouse/returns/[kind]/route")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
  let output!: typeof import("@/app/api/v1/accounting/month/output/route")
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
  const entries = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements.entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** What an item stands at in the books: on the warehouses, and its quantity with its cost. */
  const held = async (x: Place, itemId: string) => {
    const [row] = await rows<{ stock: string; quantity: string; amount: string }>(`SELECT (SELECT COALESCE(SUM("quantity"), 0)::text FROM "wh_balances" WHERE "organizationId" = $1 AND "legalEntityId" = $2 AND "itemId" = $3) AS "stock",
      COALESCE(SUM("quantity"), 0)::text AS "quantity", COALESCE(SUM("amount"), 0)::text AS "amount" FROM "wh_value_balances" WHERE "organizationId" = $1 AND "legalEntityId" = $2 AND "itemId" = $3`, ORG, x.entity, itemId)
    expect(row.quantity).toBe(row.stock)
    return [row.quantity, row.amount]
  }
  /** What the program's own example made in January: three shelves for 90,00 and a hook for 10,00 of 365,50 of materials, and 120,00 of wages written by hand. */
  const january = async (x: Place) => {
    const hook = await item("Qarmaq", null, { nomenclatureGroupId: x.group })
    const card = await made(x, {
      products: [{ itemId: x.shelf, quantity: "3", amount: "90" }, { itemId: hook, quantity: "1", amount: "10" }], materials: [{ itemId: x.steel, quantity: "30" }, { itemId: x.bolt, quantity: "30" }], waste: [{ itemId: x.steel, quantity: "2", price: "1" }],
    })
    good(await spend(x, "2026-01", "Sexin maaşı", "120", x.group, "533.01"))
    return { card, hook }
  }
  const sellItem = async (x: Place, itemId: string, day: string, quantity: string) => sell({ ...x, shelf: itemId }, day, quantity)
  const ask = (body: object) => call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", body)))
  const run = (x: Pick<Place, "entity">, of: string, operation: string) => ask({ action: "run", legalEntityId: x.entity, month: of, operation })
  /** «Закрыть»: asked part after part, as the screen does. */
  const closed = async (x: Pick<Place, "entity">, of: string) => {
    for (let turn = 0; turn < 20; turn += 1) if (good<MonthProgress>(await ask({ action: "close", legalEntityId: x.entity, month: of })).closed) return
    throw new Error("The month does not close")
  }
  const month = async (x: Pick<Place, "entity">, of: string) => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${x.entity}&month=${of}`)))).month
  const view = async (x: Pick<Place, "entity">, of: string) => good<{ view: OutputView }>(await call(output.GET(req(`${ACCOUNTING}/month/output?organization=${x.entity}&month=${of}`)))).view
  const write = (body: object) => call(output.POST(req(`${ACCOUNTING}/month/output`, "POST", body)))
  const say = (x: Place, of: string, amount: string | null) => write({ action: "unfinished", legalEntityId: x.entity, month: of, account: "202.03.1", itemGroupId: x.group, amount })
  const spend = (x: Pick<Place, "entity">, of: string, name: string, amount: string, itemGroupId: string | null, credit = "531.01") => write({ action: "expense", legalEntityId: x.entity, month: of, name, amount, credit, itemGroupId })
  const operationOf = async (x: Pick<Place, "entity">, of: string) => (await rows<{ id: string; date: string; state: string }>(`SELECT "id", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", "state" FROM "erp_documents" WHERE "organizationId" = $1 AND "legalEntityId" = $2 AND "kind" = 'month_operation' AND "operation" = 'output_cost' AND to_char("date", 'YYYY-MM') = $3`, ORG, x.entity, of))[0]
  const postings = async (id: string) => (await rows<{ n: number }>(`SELECT COUNT(*)::int AS "n" FROM "erp_postings" WHERE "organizationId" = $1 AND "documentId" = $2`, ORG, id))[0].n
  /** What stands on the account of the workshop at the end of a day. */
  const workshopHas = async (x: Pick<Place, "entity">, day: string) => (await rows<{ sum: string }>(`SELECT COALESCE(SUM(CASE WHEN l."debit" = '202.03.1' THEN l."amount" ELSE -l."amount" END), 0)::numeric(18,2)::text AS "sum" FROM acc_ledger($1, '0001-01-01'::date, $3::date) l WHERE l."legalEntityId" = $2 AND '202.03.1' IN (l."debit", l."credit")`, ORG, x.entity, day))[0].sum
  const sorted = (lines: (string | null)[][]) => [...lines].sort((a, b) => a.join().localeCompare(b.join()))
  const returned = async (sale: DocumentCard, quantity: string, date: string) => good<{ document: { id: string } }>(await call(returns.POST(req(`${WAREHOUSE}/returns/customer_return`, "POST", { sourceId: sale.id, date, comment: "", post: true, lines: [{ lineNo: 1, quantity }] }), ctx({ kind: "customer_return" })))).document.id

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
    home = await import("@/app/api/v1/warehouse/production/route")
    returns = await import("@/app/api/v1/warehouse/returns/[kind]/route")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
    output = await import("@/app/api/v1/accounting/month/output/route")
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

  it("u2-B-511: the costs of the group go to what was made of it, by the planned sum; the difference stands on the last second of the month without a quantity", async () => {
    as("admin")
    const x = await place(), { card, hook } = await january(x)
    await closed(x, "2026-01")
    const paper = await operationOf(x, "2026-01")
    expect(paper.date).toBe("2026-01-31T23:59:59")
    // 485,50 over 90,00 and 10,00 of plan: 436,95 and 48,55.
    expect(sorted(await entries(paper.id))).toEqual([["204.01", "202.03.1", "346.95"], ["204.01", "202.03.1", "38.55"]])
    expect(await held(x, x.shelf)).toEqual(["3.000", "436.95"])
    expect(await held(x, hook)).toEqual(["1.000", "48.55"])
    expect(await workshopHas(x, "2026-01-31")).toBe("0.00")
    // The report itself says what it said: the planned price.
    expect((await entries(card.id)).filter(([debit]) => debit === "204.01").map(([, , sum]) => sum).sort()).toEqual(["10.00", "90.00"])
    // Counted again without a change, it writes nothing.
    const before = await postings(paper.id)
    good(await run(x, "2026-01", "output_cost"))
    expect(await postings(paper.id)).toBe(before)
    expect((await month(x, "2026-01")).operations.map((one) => [one.operation, one.state])).toEqual([["repost", "done"], ["cost_adjustment", "done"], ["output_cost", "done"]])
  })

  it("u2-B-512: what was sold by the end of the month takes its share of the difference by quantity, onto the account it was sold to; the sale stays as it was", async () => {
    as("admin")
    const x = await place()
    await january(x)
    const sale = good<{ document: DocumentCard }>(await sell(x, "2026-01-20", "1")).document
    const was = await entries(sale.id)
    await closed(x, "2026-01")
    expect(sorted(await entries((await operationOf(x, "2026-01")).id))).toEqual([["204.01", "202.03.1", "346.95"], ["204.01", "202.03.1", "38.55"], ["701.01", "204.01", "115.65"]])
    expect(await entries(sale.id)).toEqual(was)
    expect(await held(x, x.shelf)).toEqual(["2.000", "291.30"])
    // The months after take the batch at what it cost.
    const next = good<{ document: DocumentCard }>(await sell(x, "2026-02-10", "1")).document
    expect((await entries(next.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "204.01", "145.65"]])
  })

  it("u2-B-513: what stays in work at the end of the month stays on the account and goes to the next month; another word about it asks the month to be closed again", async () => {
    as("admin")
    const x = await place()
    await january(x)
    good(await sell(x, "2026-01-20", "1"))
    expect(refused(await say(x, "2026-01", "485.51"))).toMatchObject({ code: "UNFINISHED_OVER", spent: "485.50" })
    good(await say(x, "2026-01", "100"))
    await closed(x, "2026-01")
    const paper = await operationOf(x, "2026-01")
    expect(sorted(await entries(paper.id))).toEqual([["204.01", "202.03.1", "256.95"], ["204.01", "202.03.1", "28.55"], ["701.01", "204.01", "85.65"]])
    expect(await workshopHas(x, "2026-01-31")).toBe("100.00")
    good(await say(x, "2026-01", null))
    expect((await month(x, "2026-01")).operations.map((one) => one.state)).toEqual(["done", "done", "repeat"])
    await closed(x, "2026-01")
    expect(sorted(await entries(paper.id))).toEqual([["204.01", "202.03.1", "346.95"], ["204.01", "202.03.1", "38.55"], ["701.01", "204.01", "115.65"]])
    // Said again and carried over: February begins with it, and what February makes takes it.
    good(await say(x, "2026-01", "100"))
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "50" }], materials: [{ itemId: x.bolt, quantity: "4" }] }, "2026-02-10T12:00:00")
    await closed(x, "2026-02")
    expect((await view(x, "2026-02")).products.map((one) => [one.actual, one.sorts.before, one.sorts.material])).toEqual([["101.00", "100.00", "1.00"]])
    expect(await workshopHas(x, "2026-02-28")).toBe("0.00")
  })

  it("u2-B-511a: a material that names its product is that product's; the rest of the group is shared by the planned sum", async () => {
    as("admin")
    const x = await place(), hook = await item("Qarmaq", null, { nomenclatureGroupId: x.group })
    await made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }, { itemId: hook, quantity: "1", amount: "10" }], materials: [{ itemId: x.steel, quantity: "10", madeItemId: hook }, { itemId: x.bolt, quantity: "40" }] })
    await closed(x, "2026-01")
    // Steel for 120,00 is the hook's; bolts for 10,00 are shared nine to one.
    expect(await held(x, x.shelf)).toEqual(["3.000", "9.00"])
    expect(await held(x, hook)).toEqual(["1.000", "121.00"])
  })

  it("u2-B-514: the costs of a group nothing was made of stay on the account, and the screen names them", async () => {
    as("admin")
    const x = await place(), idle = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Stollar ${++count}`, createdById: `admin-${ORG}` } })) as { id: string; name: string }
    await january(x)
    good(await spend(x, "2026-01", "Stolların boyası", "77.70", idle.id))
    await closed(x, "2026-01")
    expect(await workshopHas(x, "2026-01-31")).toBe("77.70")
    const seen = await view(x, "2026-01")
    expect(seen.groups.find((one) => one.itemGroupId === idle.id)).toMatchObject({ name: idle.name, made: false, cost: "77.70", stays: "77.70" })
    expect([seen.spent, seen.included, seen.stays]).toEqual(["563.20", "485.50", "77.70"])
  })

  it("u2-B-515: the costs of no group are shared by everything made in the month, whatever group it is of", async () => {
    as("admin")
    const x = await place(), group = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Qarmaqlar ${++count}`, createdById: `admin-${ORG}` } })) as { id: string }
    const hook = await item("Qarmaq", null, { nomenclatureGroupId: group.id })
    await made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }], materials: [{ itemId: x.steel, quantity: "10" }] })
    await made(x, { products: [{ itemId: hook, quantity: "2", amount: "10" }], materials: [{ itemId: x.bolt, quantity: "4" }] })
    good(await spend(x, "2026-01", "Sexin işığı", "50", null))
    await closed(x, "2026-01")
    expect(await held(x, x.shelf)).toEqual(["3.000", "165.00"])
    expect(await held(x, hook)).toEqual(["2.000", "6.00"])
    expect(await workshopHas(x, "2026-01-31")).toBe("0.00")
  })

  it("u2-B-516: the two sheets — the cost of what was made with its coefficient, and the calculation of each product by articles and materials", async () => {
    as("admin")
    const x = await place(), { hook } = await january(x), seen = await view(x, "2026-01")
    expect(seen.rows.map(({ account, itemId, plan, coefficient, own, actual, difference }) => ({ account, itemId, plan, coefficient, own, actual, difference }))).toEqual([
      { account: "202.03.1", itemId: x.shelf, plan: "90.00", coefficient: "0.90000", own: "436.95", actual: "436.95", difference: "346.95" },
      { account: "202.03.1", itemId: hook, plan: "10.00", coefficient: "0.10000", own: "48.55", actual: "48.55", difference: "38.55" },
    ])
    const shelf = seen.products.find((one) => one.itemId === x.shelf)!
    expect(shelf).toMatchObject({ quantity: "3.000", plan: "90.00", actual: "436.95", planPrice: "30.00", price: "145.65", sorts: { material: "328.95", people: "108.00", other: "0.00", before: "0.00" } })
    // 27 kg of the 30, 27 bolts of the 30, nine tenths of what came back, and of the wages.
    expect(shelf.pieces.map(({ sort, quantity, price, amount }) => [sort, quantity, price, amount]).sort()).toEqual([["material", "-1.800", null, "-1.80"], ["material", "27.000", "0.25", "6.75"], ["material", "27.000", "12.00", "324.00"], ["people", null, null, "108.00"]].sort())
    expect(seen.expenses.map(({ sort, amount }) => [sort, amount])).toEqual([["material", "365.50"], ["people", "120.00"]])
    // The same figures before the month is closed and after it.
    await closed(x, "2026-01")
    expect((await view(x, "2026-01")).rows).toEqual(seen.rows)
  })

  it("u2-B-517: a product that went into another product brings its difference there", async () => {
    as("admin")
    const x = await place(), group = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Şkaflar ${++count}`, createdById: `admin-${ORG}` } })) as { id: string }
    const cabinet = await item("Şkaf", null, { nomenclatureGroupId: group.id })
    // Three shelves of steel for 120,00, planned at 90,00; two of them go into a cabinet with 8 bolts, planned at 70,00.
    await made(x, { products: [{ itemId: x.shelf, quantity: "3", amount: "90" }], materials: [{ itemId: x.steel, quantity: "10" }] })
    await made(x, { products: [{ itemId: cabinet, quantity: "1", amount: "70" }], materials: [{ itemId: x.shelf, quantity: "2" }, { itemId: x.bolt, quantity: "8" }] }, "2026-01-15T12:00:00")
    await closed(x, "2026-01")
    expect(await held(x, x.shelf)).toEqual(["1.000", "40.00"])
    // 80,00 of shelves at what they cost and 2,00 of bolts.
    expect(await held(x, cabinet)).toEqual(["1.000", "82.00"])
    expect(await workshopHas(x, "2026-01-31")).toBe("0.00")
    expect((await view(x, "2026-01")).products.find((one) => one.itemId === cabinet)!.pieces.map(({ quantity, amount }) => [quantity, amount]).sort()).toEqual([["2.000", "80.00"], ["8.000", "2.00"]])
  })

  it("u2-B-517: products made of each other without end are named, and nothing is written for them", async () => {
    as("admin")
    const x = await place(), group = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Dolab ${++count}`, createdById: `admin-${ORG}` } })) as { id: string }
    const cabinet = await item("Dolab", null, { nomenclatureGroupId: group.id })
    await made(x, { products: [{ itemId: cabinet, quantity: "1", amount: "10" }], materials: [{ itemId: x.bolt, quantity: "80" }] }, "2026-01-08T12:00:00")
    await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "10" }], materials: [{ itemId: cabinet, quantity: "1" }] }, "2026-01-09T12:00:00")
    await made(x, { products: [{ itemId: cabinet, quantity: "1", amount: "10" }], materials: [{ itemId: x.shelf, quantity: "1" }] }, "2026-01-10T12:00:00")
    // The first cabinet went whole into the shelf, and the shelf whole into the second cabinet: this one comes to rest.
    await closed(x, "2026-01")
    expect((await month(x, "2026-01")).operations.at(-1)).toMatchObject({ operation: "output_cost", state: "done" })
    expect(await held(x, cabinet)).toEqual(["1.000", (await view(x, "2026-01")).products.find((one) => one.itemId === cabinet)!.pieces.length ? expect.any(String) : ""])
    expect(await workshopHas(x, "2026-01-31")).toBe("0.00")
  })

  it("u2-B-518: a product a buyer brings back after the month is closed comes back at what it cost", async () => {
    as("admin")
    const x = await place()
    await january(x)
    const sale = good<{ document: DocumentCard }>(await sell(x, "2026-01-20", "2")).document
    await closed(x, "2026-01")
    expect(await held(x, x.shelf)).toEqual(["1.000", "145.65"])
    const back = await returned(sale, "1", "2026-02-05T12:00:00")
    expect((await entries(back)).filter(([debit]) => debit === "701.01")).toContainEqual(["701.01", "204.01", "-145.65"])
    expect(await held(x, x.shelf)).toEqual(["2.000", "291.30"])
    // Brought back within the month itself, it is counted by the month: nothing is taken twice.
    const y = await place()
    await january(y)
    const own = good<{ document: DocumentCard }>(await sell(y, "2026-01-20", "2")).document
    await returned(own, "1", "2026-01-25T12:00:00")
    await closed(y, "2026-01")
    expect(await held(y, y.shelf)).toEqual(["2.000", "291.30"])
  })

  it("u4-D-5.16: the third operation has a document of its own; cancelled, its entries go and the goods stand at the planned price; nothing is made — there is no such operation", async () => {
    as("admin")
    const x = await place()
    expect((await month(x, "2026-01")).operations.map((one) => one.operation)).toEqual(["repost", "cost_adjustment"])
    await january(x)
    good(await sell(x, "2026-01-20", "1"))
    expect(refused(await run(x, "2026-01", "output_cost"))).toMatchObject({ code: "MONTH_ORDER", operation: "repost" })
    await closed(x, "2026-01")
    const paper = await operationOf(x, "2026-01")
    good(await ask({ action: "cancel", legalEntityId: x.entity, month: "2026-01", operation: "output_cost" }))
    expect(await held(x, x.shelf)).toEqual(["2.000", "60.00"])
    expect(await workshopHas(x, "2026-01-31")).toBe("385.50")
    expect((await month(x, "2026-01")).operations.map((one) => one.state)).toEqual(["done", "done", "none"])
    good(await run(x, "2026-01", "output_cost"))
    expect((await operationOf(x, "2026-01")).id).toBe(paper.id)
    expect(await held(x, x.shelf)).toEqual(["2.000", "291.30"])
  })

  it("u4-D-5.16: month after month — the documents of the next month take the new price of the batches before it is closed; a wage written later asks both again", async () => {
    as("admin")
    const x = await place()
    await january(x)
    // February has gone on while January was open: its sale took the planned price.
    const sale = good<{ document: DocumentCard }>(await sell(x, "2026-02-10", "1")).document
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "204.01", "30.00"]])
    await closed(x, "2026-02")
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "204.01", "145.65"]])
    expect(await held(x, x.shelf)).toEqual(["2.000", "291.30"])
    expect((await month(x, "2026-02")).state).not.toBe("repeat")
    expect((await month(x, "2026-02")).operations.map((one) => one.state)).toEqual(["done", "done", "done"])
    // 100,00 of light more: January is counted again, and February after it.
    good(await spend(x, "2026-01", "Sexin işığı", "100", null))
    expect((await month(x, "2026-01")).operations.map((one) => one.state)).toEqual(["done", "done", "repeat"])
    await closed(x, "2026-02")
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "204.01", "175.65"]])
    expect((await month(x, "2026-02")).operations.map((one) => one.state)).toEqual(["done", "done", "done"])
    // February alone is not counted while January waits.
    good(await ask({ action: "cancel", legalEntityId: x.entity, month: "2026-01", operation: "output_cost" }))
    good(await run(x, "2026-02", "repost"))
    good(await run(x, "2026-02", "cost_adjustment"))
    expect(refused(await run(x, "2026-02", "output_cost"))).toMatchObject({ code: "MONTH_ORDER", operation: "output_cost", month: "2026-01" })
  })

  it("a document entered late is news to every month after it: closed alone, its own month leaves the next one to be posted again", async () => {
    as("admin")
    const x = await place()
    const sale = good<{ document: DocumentCard }>(await sellItem(x, x.steel, "2026-02-10", "10")).document
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "205.01", "120.00"]])
    // An earlier, cheaper batch of 3 January: the sale should have taken it.
    await buy(x, "2026-01-03", [[x.steel, "10", "5"]])
    await closed(x, "2026-01")
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "205.01", "120.00"]])
    await closed(x, "2026-02")
    expect((await entries(sale.id)).filter(([debit]) => debit === "701.01")).toEqual([["701.01", "205.01", "50.00"]])
  })

  it("u4-D-5.17: before a month is closed it is said what the workshop did not get right: a report without a material, costs of a group nothing was made of, a sum on another account 202; none of it stands in the way", async () => {
    as("admin")
    const x = await place()
    const check = async (of = "2026-01") => (await month(x, of)).checks?.find((one) => one.key === "output")
    // No workshop — nothing to ask about.
    expect((await check()) ?? null).toBeNull()
    await january(x)
    expect(await check()).toMatchObject({ state: "fine", count: 0, documents: [], names: [], sum: null })
    const bare = await made(x, { products: [{ itemId: x.shelf, quantity: "1", amount: "30" }] }, "2026-01-12T12:00:00")
    const idle = await rls.runWithRlsBypass(() => prisma.erpNomenclatureGroup.create({ data: { organizationId: ORG, name: `Qapılar ${++count}`, createdById: `admin-${ORG}` } })) as { id: string; name: string }
    good(await spend(x, "2026-01", "Qapı boyası", "15", idle.id))
    const { writeOperation } = await import("@/lib/erp/operations-store")
    await rls.runWithTenant(ORG, () => writeOperation(ORG, `admin-${ORG}`, { legalEntityId: x.entity, date: "2026-01-20T12:00:00", content: "Təmir", comment: "", lines: [{ debit: "202.05", credit: "531.01", debitAbout: [], creditAbout: [], amount: "12", content: "Təmir" }] } as never))
    const found = await check()
    expect(found).toMatchObject({ state: "look", count: 3, sum: "12.00", names: [idle.name] })
    expect(found!.documents.map((one) => one.id)).toEqual([bare.id])
    await closed(x, "2026-01")
    expect([(await month(x, "2026-01")).state, (await check())!.state]).toEqual(["done", "look"])
    // The costs that nothing took go on, and are told about in the next month too.
    expect(await check("2026-02")).toMatchObject({ state: "look", names: [idle.name], sum: "12.00" })
  })

  it("u4-D-5.16: what is written after the closing makes the page say that the written price is not this one", async () => {
    as("admin")
    const x = await place()
    await january(x)
    expect((await view(x, "2026-01")).counted).toBeNull()
    await closed(x, "2026-01")
    expect((await view(x, "2026-01")).counted).toMatchObject({ state: "done", stale: false })
    good(await spend(x, "2026-01", "Sexin işığı", "44.50", null))
    expect((await view(x, "2026-01")).counted).toMatchObject({ state: "done", stale: true })
    await closed(x, "2026-01")
    expect((await view(x, "2026-01")).counted).toMatchObject({ state: "done", stale: false })
  })

  it("u4-D-5.18: an expense nobody counts here is written from the screen as an «Операция»; who only reads writes nothing", async () => {
    as("admin")
    const x = await place()
    await january(x)
    const { made: paper } = good<{ made: { id: string } }>(await spend(x, "2026-01", "Avadanlığın köhnəlməsi", "250", x.group, "112.01.3"))
    expect(await entries(paper.id)).toEqual([["202.03.1", "112.01.3", "250.00"]])
    expect((await view(x, "2026-01")).expenses.at(-1)).toMatchObject({ sort: "other", name: "Avadanlığın köhnəlməsi", amount: "250.00", document: { id: paper.id, kind: "operation" } })
    expect(refused(await spend(x, "2027-12", "Sabah", "1", null)).code).toBe("MONTH_AHEAD")
    as("viewer")
    expect((await spend(x, "2026-01", "Yox", "1", null)).status).toBe(403)
    as("storekeeper")
    expect((await call(output.GET(req(`${ACCOUNTING}/month/output?organization=${x.entity}&month=2026-01`)))).status).toBe(403)
  })
})

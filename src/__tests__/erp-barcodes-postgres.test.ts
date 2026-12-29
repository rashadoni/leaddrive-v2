/**
 * Barcodes on a real Postgres (ERP card 047e; rules B-611–B-618): whose code it is, a code nobody has, the company's own codes for many people at once, labels of a
 * receipt and of an item, and who may do it. The documents, the codes and the labels go by the real routes; the application connects as a role without SUPERUSER
 * and BYPASSRLS. The list of codes is one with the cash desk, so its own reader is asked too.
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
import { ownCode } from "@/lib/products/barcode"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_codes_${process.pid}_${Date.now()}`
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
const ORG = "erp-codes-tenant"
const OTHER = "erp-codes-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("barcodes, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let scan!: typeof import("@/app/api/v1/warehouse/documents/[kind]/scan/route")
  let codes!: typeof import("@/app/api/v1/warehouse/barcodes/route")
  let labels!: typeof import("@/app/api/v1/warehouse/labels/route")
  let till!: typeof import("@/lib/pos/store")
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

  let count = 0
  const item = async (name: string, more: object = {}, organizationId = ORG) => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId, id, name: `${name} ${count}`, unit: "ədəd", erpKind: "goods", price: 26.9, ...more } }))
    return { id, name: `${name} ${count}` }
  }
  let supplier!: { id: string; contract: string }
  /** A receipt of [item, quantity], entered; whoever wrote it is the administrator. */
  const receive = async (lines: [string, string][]) => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: "firm", warehouseId: "main", priceMode: "on_top", counterpartyId: supplier.id, contractId: supplier.contract, date: `${new Date().toISOString().slice(0, 10)}T01:00:00`, post: true,
    lines: lines.map(([itemId, quantity]) => ({ itemId, quantity, price: "18.40", vatRate: "18" })),
  }), ctx({ kind: "receipt" })))).document.id
  type Read = { item: { id: string; name: string; price: string; stock: string } | null; offered: { id: string }[]; mayTeach: boolean }
  const read = (said: string, kind = "receipt") => call(scan.GET(req(`${WAREHOUSE}/documents/${kind}/scan?${new URLSearchParams({ code: said, organization: "firm", warehouse: "main", at: `${new Date().toISOString().slice(0, 10)}T23:00:00`, counterparty: supplier.id })}`), ctx({ kind })))
  const give = (itemId: string, body: object) => call(codes.POST(req(`${WAREHOUSE}/barcodes`, "POST", { itemId, ...body })))
  const listed = async (itemId: string) => good<{ codes: { code: string; own: boolean }[] }>(await call(codes.GET(req(`${WAREHOUSE}/barcodes?item=${itemId}`)))).codes.map((one) => [one.code, one.own])
  const takeOff = (itemId: string, said: string) => call(codes.DELETE(req(`${WAREHOUSE}/barcodes?item=${itemId}&code=${said}`, "DELETE")))
  const sheet = async (query: string) => good<{ rows: { itemId: string; code: string | null; price: string | null; count: number }[]; prices: boolean; mayPrint: boolean }>(await call(labels.GET(req(`${WAREHOUSE}/labels?${query}`))))
  const print = (items: [string, number][], more: object = {}) => labels.POST(req(`${WAREHOUSE}/labels`, "POST", { paper: "58x40", name: true, price: true, items: items.map(([itemId, count]) => ({ itemId, count })), ...more }))
  const pages = async (answer: Response) => { expect([answer.status, answer.headers.get("content-type")]).toEqual([200, "application/pdf"]); return Buffer.from(await answer.arrayBuffer()).toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length }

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
    scan = await import("@/app/api/v1/warehouse/documents/[kind]/scan/route")
    codes = await import("@/app/api/v1/warehouse/barcodes/route")
    labels = await import("@/app/api/v1/warehouse/labels/route")
    till = await import("@/lib/pos/store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true, procurement: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "sales", "viewer"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "firm", shortName: "LD TEST", name: "LD TEST MMC", prefix: "L3", voen: "1234567891" } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: "firm", validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
    })
    as("admin")
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: "coffee-house", name: "Qafqaz Kofe" } }))
    supplier = { id: "coffee-house", contract: good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind: "supplier", legalEntityId: "firm", counterpartyId: "coffee-house", number: "1" })))).contract.id }
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(() => as("admin"))

  it("u2-B-611 an item has as many codes as it has boxes, a code has one item: another one is refused by its name; the list is one with the cash desk", async () => {
    const coffee = await item("Dənəli kofe"), tea = await item("Qara çay")
    for (const said of ["4760001100128", " 036000291452 "]) good(await give(coffee.id, { code: said }))
    expect(await listed(coffee.id)).toEqual([["4760001100128", false], ["036000291452", false]])
    const taken = await give(tea.id, { code: "4760001100128" })
    expect([...code(taken), taken.body.name]).toEqual([409, "CODE_TAKEN", coffee.name])
    // The same code with the zero of its longer writing is the same code; given to its own item again it is no refusal.
    expect([code(await give(tea.id, { code: "0036000291452" }))[1], (await give(coffee.id, { code: "4760001100128" })).status, (await listed(coffee.id)).length]).toEqual(["CODE_TAKEN", 200, 2])
    expect((await rls.runWithTenant(ORG, () => till.productByBarcode(ORG, "4760001100128")))?.id).toBe(coffee.id)
    // Taken off, it is free for the other one.
    good(await takeOff(coffee.id, "4760001100128"))
    good(await give(tea.id, { code: "4760001100128" }))
    expect([await listed(coffee.id), await listed(tea.id)]).toEqual([[["036000291452", false]], [["4760001100128", false]]])
    expect([code(await give(tea.id, { code: "код" })), code(await give("nobody", { code: "4760002200186" }))]).toEqual([[400, "CODE_INVALID"], [404, "ITEM_NOT_FOUND"]])
  })

  it("u2-B-611 two people give one code to two items at the same moment: one of them has it, the other is told whose it is", async () => {
    const [one, two] = [await item("Şokolad"), await item("Qənd")]
    const answers = await Promise.all([one, two].map((goods) => give(goods.id, { code: "8690003300249" })))
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    const winner = answers[0].status === 200 ? one : two
    expect([answers.find((answer) => answer.status === 409)?.body.name, (await listed(one.id)).length + (await listed(two.id)).length]).toEqual([winner.name, 1])
    // Many pairs at once: whoever comes between the look and the writing of another does not take his code off.
    const codes = Array.from({ length: 24 }, (_, index) => { const body = `869100330${String(index).padStart(3, "0")}`; return `${body}${(10 - ([...body].reduce((sum, digit, at) => sum + Number(digit) * (at % 2 ? 3 : 1), 0) % 10)) % 10}` })
    const pairs = await Promise.all(codes.map((code) => Promise.all([one, two].map((goods) => give(goods.id, { code })))))
    expect(pairs.map((pair) => pair.map((answer) => answer.status).sort().join(" "))).toEqual(codes.map(() => "200 409"))
    expect((await listed(one.id)).length + (await listed(two.id)).length).toBe(1 + codes.length)
  })

  it("u2-B-611 a code of an item that is gone is free again", async () => {
    const sugar = await item("Şəkər")
    await rls.runWithTenant(ORG, () => prisma.posBarcode.create({ data: { organizationId: ORG, code: "8690003300355", productId: "gone-long-ago" } }))
    good(await give(sugar.id, { code: "8690003300355" }))
    expect(await listed(sugar.id)).toEqual([["8690003300355", false]])
  })

  it("u2-B-612 a scanned item comes as the list of goods gives it: with its price and what the warehouse holds; a service is not taken", async () => {
    const coffee = await item("Kofe üyüdülmüş"), rent = await item("Ofis icarəsi", { erpKind: "services" })
    await receive([[coffee.id, "12"]])
    // What it is bought for stands on its card.
    await rls.runWithTenant(ORG, () => prisma.productCost.create({ data: { organizationId: ORG, productId: coffee.id, purchasePrice: 18.4, currency: "AZN" } }))
    good(await give(coffee.id, { code: "4760003300119" }))
    good(await give(rent.id, { code: "4760003300126" }))
    expect(good<Read>(await read("4760003300119"))).toMatchObject({ item: { id: coffee.id, stock: "12.000", price: "18.40" }, offered: [] })
    expect(good<Read>(await read("4760003300119", "sale")).item).toMatchObject({ id: coffee.id, price: "26.90" })
    const refused = await read("4760003300126")
    expect([...code(refused), refused.body.name]).toEqual([409, "CODE_NOT_GOODS", rent.name])
    expect([code(await read("##")), (await read("4760003300119", "nothing")).status]).toEqual([[400, "CODE_INVALID"], 404])
  })

  it("u2-B-613 a code nobody has: what this supplier brings and has no code yet is offered, and once answered the code is known", async () => {
    const cups = await item("Fincan dəsti"), spoons = await item("Qaşıq dəsti"), strange = await item("Başqasının malı")
    await receive([[cups.id, "6"], [spoons.id, "6"]])
    good(await give(spoons.id, { code: "8690004400108" }))
    const asked = good<Read>(await read("8690004400313"))
    const offered = asked.offered.map((one) => one.id)
    expect([asked.item, offered.includes(cups.id), offered.includes(spoons.id), offered.includes(strange.id), offered.length <= 5]).toEqual([null, true, false, false, true])
    good(await give(cups.id, { code: "8690004400313" }))
    expect(good<Read>(await read("8690004400313")).item?.id).toBe(cups.id)
  })

  it("u2-B-615 the company's own codes: ten people at once get ten different ones, one item gets one, and a number is never given twice", async () => {
    const goods = await Promise.all(Array.from({ length: 10 }, (_, index) => item(`Qutu ${index}`)))
    // A number typed by hand before its turn is passed over.
    const [{ last }] = await rows<{ last: number }>(`SELECT COALESCE(MAX("lastItemCode"), 0)::int AS "last" FROM "erp_posting_settings" WHERE "organizationId" = $1`, ORG)
    const byHand = await item("Əllə yazılan")
    good(await give(byHand.id, { code: ownCode(last + 3) }))
    const made = (await Promise.all(goods.map((one) => give(one.id, { own: true })))).map((answer) => good<{ made: string }>(answer).made)
    expect([new Set(made).size, made.includes(ownCode(last + 3)), made.every((one) => /^20\d{11}$/.test(one))]).toEqual([10, false, true])
    // The same item asked for by three at once has one code of the company's own; asked again — the same.
    const single = await item("Tək mal")
    const again = await Promise.all([1, 2, 3].map(() => give(single.id, { own: true })))
    expect([new Set(again.map((answer) => good<{ made: string }>(answer).made)).size, (await listed(single.id)).length]).toEqual([1, 1])
    // Taken off, the number does not come back.
    const first = (await listed(single.id))[0][0] as string
    good(await takeOff(single.id, first))
    expect(good<{ made: string }>(await give(single.id, { own: true })).made > first).toBe(true)
  })

  it("u2-B-616 labels of a receipt: as many as came, the code of the box before the company's own; whoever had no code gets one by printing", async () => {
    const coffee = await item("Kofe 1 kq"), sugar = await item("Şəkər", { unit: "kq", price: 1.6 }), cups = await item("Fincan", { priceMode: "on_request" })
    const document = await receive([[coffee.id, "2"], [sugar.id, "2.5"], [cups.id, "3"], [coffee.id, "1"]])
    good(await give(coffee.id, { own: true }))
    good(await give(coffee.id, { code: "4760005500117" }))
    const { rows: asked, ...may } = await sheet(`document=${document}`)
    expect([may, asked.map((row) => [row.itemId, row.code, row.price, row.count])]).toEqual([{ prices: true, mayPrint: true }, [[coffee.id, "4760005500117", "26.90", 3], [sugar.id, null, "1.60", 3], [cups.id, null, null, 3]]])
    expect(await pages(await print([[coffee.id, 3], [sugar.id, 3], [cups.id, 1]]))).toBe(7)
    expect([(await listed(sugar.id)).map((one) => one[1]), (await listed(cups.id)).length, (await listed(coffee.id)).length]).toEqual([[true], 1, 2])
    // Printed again they are the same codes, and a sheet holds twenty-four.
    const before = await listed(sugar.id)
    expect([await pages(await print([[sugar.id, 25]], { paper: "a4" })), await listed(sugar.id)]).toEqual([2, before])
    expect([code(await call(print([[coffee.id, 600], [sugar.id, 600]]))), (await print([[coffee.id, 0]])).status, (await print([["nobody", 1]])).status]).toEqual([[400, "LABELS_TOO_MANY"], 400, 404])
    expect((await sheet(`items=${cups.id},${coffee.id}`)).rows.map((row) => [row.itemId, row.count])).toEqual([[cups.id, 1], [coffee.id, 1]])
  })

  it("u2-B-618 whoever keeps the stock gives codes and prints, without a price they do not see; whoever sells or looks only reads them", async () => {
    const goods = await item("Süd kremi")
    await receive([[goods.id, "4"]])
    as("storekeeper")
    good(await give(goods.id, { code: "4760006600113" }))
    expect(good<Read>(await read("4760006600113"))).toMatchObject({ item: { id: goods.id, price: "" }, mayTeach: true })
    const seen = await sheet(`items=${goods.id}`)
    expect([seen.prices, seen.mayPrint, seen.rows[0].price]).toEqual([false, true, null])
    expect(await pages(await print([[goods.id, 1]]))).toBe(1)
    for (const who of ["sales", "viewer"]) {
      as(who)
      expect([(await give(goods.id, { code: "4760006600120" })).status, (await give(goods.id, { own: true })).status, (await takeOff(goods.id, "4760006600113")).status, (await print([[goods.id, 1]])).status], who).toEqual([403, 403, 403, 403])
      expect([good<Read>(await read("4760006600113", "sale")).mayTeach, (await sheet(`items=${goods.id}`)).mayPrint], who).toEqual([false, false])
    }
    as("admin")
    expect(await listed(goods.id)).toEqual([["4760006600113", false]])
  })

  it("u2-B-611 another company of the CRM has its own list: the same code is another item there, and ours is not seen", async () => {
    const ours = await item("Bizim mal"), theirs = await item("Onların malı", {}, OTHER)
    good(await give(ours.id, { code: "4760007700119" }))
    as("admin", OTHER)
    expect([await listed(ours.id), code(await give(ours.id, { code: "4760007700126" })), (await sheet(`items=${ours.id}`)).rows]).toEqual([[], [404, "ITEM_NOT_FOUND"], []])
    good(await give(theirs.id, { code: "4760007700119" }))
    good(await takeOff(ours.id, "4760007700119"))
    as("admin")
    expect(await listed(ours.id)).toEqual([["4760007700119", false]])
  })
})

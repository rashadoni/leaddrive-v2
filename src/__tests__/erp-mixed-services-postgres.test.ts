/**
 * Goods and services in one document on a real Postgres (ERP card 047p, rules B-905–B-908): a service is sold without a warehouse, and what came with the goods of a supplier goes to an
 * account of its own or into the price of the goods.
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
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { LandedCard } from "@/lib/erp/landed"
import type { WriteoffCard } from "@/lib/erp/vat-writeoff-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_mixed_${process.pid}_${Date.now()}`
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
const ORG = "erp-mixed-tenant"
const OTHER = "erp-mixed-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/** An account number with the check sum a bank gives it. */
function iban(bank: string, account: string): string {
  const digits = `${bank}${account.padStart(20, "0")}AZ00`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))
  let left = 0
  for (const digit of digits) left = (left * 10 + Number(digit)) % 97
  return `AZ${String(98 - left).padStart(2, "0")}${bank}${account.padStart(20, "0")}`
}

describe.skipIf(!databaseUrl)("goods and services in one document, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let basedOn!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let following!: typeof import("@/lib/erp/returns-store")
  let landed!: typeof import("@/app/api/v1/accounting/landed/route")
  let landedOne!: typeof import("@/app/api/v1/accounting/landed/[id]/route")
  let writeoffs!: typeof import("@/app/api/v1/accounting/vat/writeoff/route")
  let entries!: typeof import("@/lib/erp/entries-store")
  let checks!: typeof import("@/lib/erp/month-checks-store")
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

  const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
  const LANDED = `${ACCOUNTING}/landed`
  let count = 0
  const rows = async <T,>(query: (db: Prisma) => Promise<T>) => rls.runWithTenant(ORG, () => query(prisma))
  /** Every case has books of its own: a firm, a warehouse, a supplier, a carrier and a buyer. */
  const firm = async () => {
    const n = ++count, entity = `firm-${n}`, warehouse = `main-${n}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: warehouse, code: `00-${String(n).padStart(6, "0")}`, name: `Anbar ${n}` } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: entity, shortName: `F${n}`, name: `Firma ${n}`, prefix: `${String.fromCharCode(65 + (n % 26))}${n % 10}`, voen: String(1300000000 + n) } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: entity, validFrom: new Date("2020-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" } })
      for (const [id, name] of [["party", "Tedarikçi"], ["carrier", "Daşıyıcı"], ["buyer", "Alıcı"]]) await prisma.company.create({ data: { organizationId: ORG, id: `${id}-${n}`, name: `${name} ${n}` } })
    })
    const x = { n, entity, warehouse, party: `party-${n}`, carrier: `carrier-${n}`, buyer: `buyer-${n}` }
    const agree = async (kind: string, counterpartyId: string) => good<{ contract: { id: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId, number: `K-${++count}` })))).contract.id
    const bank = good<{ account: { id: string } }>(await call(accounts.POST(req(`${ACCOUNTING}/bank-accounts`, "POST", { legalEntityId: entity, bankName: `Bank ${n}`, accountNumber: iban("AIIB", String(n + 8000)), currency: "AZN" })))).account.id
    return { ...x, contract: await agree("supplier", x.party), haul: await agree("supplier", x.carrier), sales: await agree("customer", x.buyer), bank }
  }
  type Firm = Awaited<ReturnType<typeof firm>>
  const item = async (name: string, erpKind = "goods") => {
    const id = `item-${++count}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind, price: 0, currency: "AZN" } }))
    return id
  }
  const moment = (day: string) => (day.includes("T") ? day : `${day}T10:00:00`)
  const write = (body: object, id?: string) => (id ? call(landedOne.PATCH(req(`${LANDED}/${id}`, "PATCH", body), ctx({ id }))) : call(landed.POST(req(LANDED, "POST", body))))
  const written = async (answer: ReturnType<typeof write>) => good<{ paper: LandedCard }>(await answer).paper
  const customs = (sourceId: string, day: string, lines: object[], more: object = {}) => written(write({ way: "customs", sourceId, date: moment(day), paperNumber: "10100/2026", lines, post: true, ...more }))
  /** What a paper wrote: Дт, Кт and the sum. */
  const wrote = async (documentId: string) => (await rls.runWithTenant(ORG, () => entries.readEntries(ORG, { documentId }))).map((one) => `${one.debit.code} ${one.credit.code} ${one.amount}`).sort()
  /** The balance of an account at the end of a day. */
  const balance = async (x: Firm, code: string, day: string) => {
    const [row] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE WHEN l."debit" = ${code} THEN l."amount" ELSE 0 END) - SUM(CASE WHEN l."credit" = ${code} THEN l."amount" ELSE 0 END), 0)::text AS "sum" FROM acc_ledger(${ORG}, '0001-01-01'::date, ${day}::date) l WHERE l."legalEntityId" = ${x.entity}`)) as { sum: string }[]
    return Number(row.sum).toFixed(2)
  }
  /** What is left of a batch: how many, and the sum on them. */
  const batch = async (layerId: string, itemId: string) => {
    const [row] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END), 0)::numeric(18,3)::text AS "quantity", COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0)::numeric(18,2)::text AS "amount" FROM "wh_value_entries" WHERE "organizationId" = ${ORG} AND "layerId" = ${layerId} AND "itemId" = ${itemId}`)) as { quantity: string; amount: string }[]
    return [row.quantity, row.amount]
  }
  const differs = async (x: Firm, of: { from: string; to: string }) => (await rls.runWithTenant(ORG, () => checks.readBookCheck(ORG, { id: x.entity, name: "" }, of))).filter((row) => row.differsAtEnd)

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
    accounts = await import("@/app/api/v1/accounting/bank-accounts/route")
    one = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    basedOn = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    following = await import("@/lib/erp/returns-store")
    landed = await import("@/app/api/v1/accounting/landed/route")
    landedOne = await import("@/app/api/v1/accounting/landed/[id]/route")
    writeoffs = await import("@/app/api/v1/accounting/vat/writeoff/route")
    entries = await import("@/lib/erp/entries-store")
    checks = await import("@/lib/erp/month-checks-store")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, finance: true, accounting: true, warehouse: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "accountant", "sales"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", erpProfile: who } })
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

  beforeEach(() => { as("admin") })

  type Line = { itemId: string; quantity?: string; price: string; vatRate?: string; costAccount?: string | null; intoPrice?: boolean }
  const post = (x: Firm, kind: "receipt" | "sale", lines: Line[], day: string, more: object = {}, id?: string) => {
    const body = { comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: kind === "sale" ? x.buyer : x.party, contractId: kind === "sale" ? x.sales : x.contract, priceMode: "on_top", date: moment(day), post: true, lines: lines.map((line) => ({ quantity: "1", vatRate: "18", ...line })), ...more }
    return id ? call(one.PATCH(req(`${WAREHOUSE}/documents/${kind}/${id}`, "PATCH", body), ctx({ kind, id }))) : call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", body), ctx({ kind })))
  }
  const done = async (answer: ReturnType<typeof post>) => good<{ document: DocumentCard }>(await answer).document
  const month = { from: "2026-10-01", to: "2026-10-31" }

  it("u2-B-905: a sale takes goods and services together: the goods leave the warehouse with their cost, the service is income alone, the debt is one", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services")
    await done(post(x, "receipt", [{ itemId: cement, quantity: "100", price: "8" }], "2026-10-02"))
    const sale = await done(post(x, "sale", [{ itemId: cement, quantity: "10", price: "12" }, { itemId: carriage, price: "50" }], "2026-10-05"))
    expect([sale.totals.total, sale.lines.map((line) => line.service)]).toEqual(["200.60", [false, true]])
    expect(await wrote(sale.id)).toEqual(["211.01 217.АВ 30.60", "211.01 601.01.1 120.00", "211.01 601.01.1 50.00", "701.01 205.01 80.00"])
    expect([await balance(x, "205.01", month.to), await balance(x, "211.01", month.to)]).toEqual(["720.00", "200.60"])
    // Taken off the books, nothing of it is left.
    good(await call(unpost.POST(req(`${WAREHOUSE}/documents/sale/${sale.id}/unpost`, "POST", {}), ctx({ kind: "sale", id: sale.id }))))
    expect([await balance(x, "211.01", month.to), await balance(x, "601.01.1", month.to), await balance(x, "205.01", month.to)]).toEqual(["0.00", "0.00", "800.00"])
    expect(await differs(x, month)).toEqual([])
  })

  it("u2-B-905: services alone are sold without a warehouse; with goods among them it is asked for", async () => {
    const x = await firm(), cement = await item("Sement"), advice = await item("Məsləhət", "services")
    const sale = await done(post(x, "sale", [{ itemId: advice, quantity: "2", price: "100" }], "2026-10-05", { warehouseId: null }))
    expect([sale.warehouseId, sale.state, await wrote(sale.id)]).toEqual([null, "posted", ["211.01 217.АВ 36.00", "211.01 601.01.1 200.00"]])
    expect(await post(x, "sale", [{ itemId: advice, price: "100" }, { itemId: cement, price: "5" }], "2026-10-05", { warehouseId: null })).toMatchObject({ status: 400, body: { code: "REQUIRED", field: "warehouseId" } })
    // A company without VAT sells it with none.
    const plain = await done(post(x, "sale", [{ itemId: advice, price: "70", vatRate: "none" }], "2026-10-06", { warehouseId: null }))
    expect(await wrote(plain.id)).toEqual(["211.01 601.01.1 70.00"])
  })

  it("u2-B-906: a service beside the goods of a supplier goes to the account a person names, its VAT waits apart, and one invoice makes one debt", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services"), loading = await item("Yükləmə", "services")
    const receipt = await done(post(x, "receipt", [{ itemId: cement, quantity: "100", price: "8" }, { itemId: carriage, price: "50", costAccount: "202.03.1" }, { itemId: loading, price: "20", costAccount: "711.05" }], "2026-10-05"))
    expect(await wrote(receipt.id)).toEqual(["202.03.1 531.01 50.00", "205.01 531.01 800.00", "241.03 531.01 144.00", "241.04 531.01 12.60", "711.05 531.01 20.00"])
    expect([await batch(receipt.id, cement), await balance(x, "531.01", month.to)]).toEqual([["100.000", "800.00"], "-1026.60"])
    expect(await differs(x, month)).toEqual([])
    // Not said — asked for at its line; a draft may wait.
    expect(await post(x, "receipt", [{ itemId: cement, price: "8" }, { itemId: carriage, price: "50" }], "2026-10-06")).toMatchObject({ status: 400, body: { code: "LINE_PROBLEM", line: 2, field: "costAccount" } })
    expect((await done(post(x, "receipt", [{ itemId: cement, price: "8" }, { itemId: carriage, price: "50" }], "2026-10-06", { post: false }))).state).toBe("draft")
  })

  it("u2-B-906: whoever does not read the books corrects the quantity, and the places of the services stay", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services"), loading = await item("Yükləmə", "services")
    const receipt = await done(post(x, "receipt", [{ itemId: cement, quantity: "10", price: "8" }, { itemId: carriage, price: "50", intoPrice: true }, { itemId: loading, price: "20", costAccount: "711.05" }], "2026-10-05"))
    as("storekeeper")
    const said = [{ itemId: cement, quantity: "20" }, { itemId: carriage }, { itemId: loading }] as unknown as Line[]
    good(await post(x, "receipt", said, "2026-10-05", { updatedAt: receipt.updatedAt }, receipt.id))
    as("admin")
    expect(await wrote(receipt.id)).toEqual(["205.01 531.01 210.00", "241.03 531.01 28.80", "241.04 531.01 12.60", "711.05 531.01 20.00"])
  })

  it("u2-B-907: «Malın qiymətinə» divides the service between the goods by what they cost, to the kopeck, and what is sold takes its share", async () => {
    const x = await firm(), cement = await item("Sement"), paint = await item("Boya"), nails = await item("Mismar"), carriage = await item("Çatdırılma", "services")
    const receipt = await done(post(x, "receipt", [{ itemId: cement, quantity: "100", price: "8" }, { itemId: paint, quantity: "10", price: "20" }, { itemId: nails, quantity: "3", price: "0.33" }, { itemId: carriage, price: "100", intoPrice: true }], "2026-10-05"))
    // 100,00 by 800,00, 200,00 and 0,99: 79,92, 19,98 and 0,10.
    expect([await batch(receipt.id, cement), await batch(receipt.id, paint), await batch(receipt.id, nails)]).toEqual([["100.000", "879.92"], ["10.000", "219.98"], ["3.000", "1.09"]])
    expect(await wrote(receipt.id)).toEqual(["205.01 531.01 1.09", "205.01 531.01 219.98", "205.01 531.01 879.92", "241.03 531.01 180.18", "241.04 531.01 18.00"])
    expect(receipt.lines.map((line) => [line.service, line.intoPrice, line.costAccount])).toEqual([[false, false, ""], [false, false, ""], [false, false, ""], [true, true, ""]])
    const sale = await done(post(x, "sale", [{ itemId: paint, quantity: "5", price: "40" }], "2026-10-07"))
    expect(await wrote(sale.id)).toContain("701.01 205.01 109.99")
    expect(await differs(x, month)).toEqual([])
    // There must be goods with a price for it to lie in.
    expect(await post(x, "receipt", [{ itemId: carriage, price: "100", intoPrice: true }], "2026-10-08")).toMatchObject({ status: 400, body: { code: "LINE_PROBLEM", field: "intoPrice" } })
    // Moved to an expense, the goods cost what the supplier asked for them.
    await done(post(x, "receipt", [{ itemId: cement, quantity: "100", price: "8" }, { itemId: carriage, price: "100", costAccount: "711.05" }], "2026-10-08"))
    expect(await balance(x, "711.05", month.to)).toBe("100.00")
  })

  it("u2-B-907: with the VAT in the cost the goods take the whole of the service; its VAT, written off later, goes after it", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services")
    const whole = await done(post(x, "receipt", [{ itemId: cement, quantity: "10", price: "100" }, { itemId: carriage, price: "50", intoPrice: true }], "2026-10-05", { vatInCost: true }))
    expect([await wrote(whole.id), await batch(whole.id, cement)]).toEqual([["205.01 531.01 1239.00"], ["10.000", "1239.00"]])
    const usual = await done(post(x, "receipt", [{ itemId: cement, quantity: "10", price: "100" }, { itemId: carriage, price: "50", intoPrice: true }], "2026-10-06"))
    const paper = good<{ document: WriteoffCard }>(await call(writeoffs.POST(req(`${ACCOUNTING}/vat/writeoff`, "POST", { sourceId: usual.id, date: "2026-10-20T10:00:00", vatInCost: true, lines: [{ itemKind: "goods", vatAccount: "241.03", vatRate: "18", amount: "1000.00", vat: "180.00" }, { itemKind: "services", vatAccount: "241.04", vatRate: "18", amount: "50.00", vat: "9.00" }], post: true })))).document
    expect([await wrote(paper.id!), await batch(usual.id, cement)]).toEqual([["205.01 241.03 180.00", "205.01 241.04 9.00"], ["10.000", "1239.00"]])
    expect(await differs(x, month)).toEqual([])
  })

  it("u2-B-907: customs of the same invoice are divided by the goods alone, with the delivery already in them", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services")
    const receipt = await done(post(x, "receipt", [{ itemId: cement, quantity: "10", price: "100" }, { itemId: carriage, price: "50", intoPrice: true }], "2026-10-05"))
    const paper = await customs(receipt.id, "2026-10-06", [{ part: "duty", amount: "30" }])
    expect(paper.goods.map((row) => [row.name, row.unitBefore, row.unitAfter])).toEqual([["Sement", "105.00", "108.00"]])
    expect(await batch(receipt.id, cement)).toEqual(["10.000", "1080.00"])
  })

  it("u2-B-908: what follows the invoice is of the goods: a return does not offer the service, a sale made from the receipt does not sell it", async () => {
    const x = await firm(), cement = await item("Sement"), carriage = await item("Çatdırılma", "services")
    const receipt = await done(post(x, "receipt", [{ itemId: carriage, price: "50", intoPrice: true }, { itemId: cement, quantity: "10", price: "100" }], "2026-10-05"))
    const sale = await done(post(x, "sale", [{ itemId: cement, quantity: "4", price: "150" }, { itemId: carriage, price: "20" }], "2026-10-06"))
    const source = await rls.runWithTenant(ORG, () => following.readReturnSource(ORG, "customer_return", sale.id))
    expect(source.lines.map((line) => [line.itemName, line.quantity])).toEqual([["Sement", "4.000"]])
    const made = good<{ document: DocumentCard }>(await call(basedOn.POST(req(`${WAREHOUSE}/documents/receipt/${receipt.id}/based-on`, "POST", { kind: "sale" }), ctx({ kind: "receipt", id: receipt.id })))).document
    expect(made.lines.map((line) => line.itemName)).toEqual(["Sement"])
    // Services alone are nothing to bring back.
    const advice = await done(post(x, "sale", [{ itemId: carriage, price: "20" }], "2026-10-07", { warehouseId: null }))
    expect((await rls.runWithTenant(ORG, () => following.readReturnSources(ORG, "customer_return", { legalEntityId: x.entity }))).map((row) => row.id)).not.toContain(advice.id)
  })
})

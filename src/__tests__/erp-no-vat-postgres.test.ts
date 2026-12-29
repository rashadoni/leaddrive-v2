/**
 * A company that pays no VAT, on a real Postgres (ERP card 047m; rules A-12, A-13, A-13a): its record of a month, the VAT of suppliers in the cost of what was bought, a sale without VAT, a
 * payment that leaves nothing to offset, goods given back, customs and carriage — every entry as the program's own documents make it (note 28f).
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
import type { OffsetLine } from "@/lib/erp/vat-offset"
import type { LandedCard } from "@/lib/erp/landed"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { Movements } from "@/lib/erp/movements-store"
import type { VatMonth } from "@/lib/erp/vat-month-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_no_vat_${process.pid}_${Date.now()}`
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
const ORG = "erp-no-vat-tenant"
const OTHER = "erp-no-vat-other"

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

describe.skipIf(!databaseUrl)("a company that pays no VAT, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let landed!: typeof import("@/app/api/v1/accounting/landed/route")
  let landedOne!: typeof import("@/app/api/v1/accounting/landed/[id]/route")
  let taxes!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/taxes/route")
  let start!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let one!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let pick!: typeof import("@/app/api/v1/warehouse/documents/[kind]/pick/route")
  let movements!: typeof import("@/lib/erp/movements-store")
  let last!: typeof import("@/lib/erp/cost-store")
  let returns!: typeof import("@/app/api/v1/warehouse/returns/[kind]/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let vat!: typeof import("@/app/api/v1/accounting/vat/route")
  let vatFill!: typeof import("@/app/api/v1/accounting/vat/fill/route")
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
  const code = (answer: { status: number; body: { code?: string } }) => [answer.status, answer.body.code]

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
  /** The record of a month: from it on the company pays no VAT. */
  const free = async (x: Firm, validFrom = "2026-01", vatExempt = true) => {
    const { vat: { seen } } = good<{ vat: { seen: string } }>(await call(taxes.GET(req(`${ACCOUNTING}/legal-entities/${x.entity}/taxes`), ctx({ id: x.entity }))))
    return call(taxes.POST(req(`${ACCOUNTING}/legal-entities/${x.entity}/taxes`, "POST", { page: "vat", vatExempt, advanceInvoices: "always", validFrom, seen, isNew: false }), ctx({ id: x.entity })))
  }
  const receipt = (x: Firm, lines: object[], day: string, more: object = {}, id?: string) => {
    const body = { comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.party, contractId: x.contract, priceMode: "on_top", date: moment(day), post: true, lines: lines.map((line) => ({ vatRate: "18", ...line })), ...more }
    return id ? call(one.PATCH(req(`${WAREHOUSE}/documents/receipt/${id}`, "PATCH", body), ctx({ kind: "receipt", id }))) : call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", body), ctx({ kind: "receipt" })))
  }
  const bring = async (x: Firm, lines: object[], day: string, more: object = {}, id?: string) => good<{ document: DocumentCard }>(await receipt(x, lines, day, more, id)).document
  const sell = async (x: Firm, lines: object[], day: string) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.buyer, contractId: x.sales, priceMode: "on_top", date: moment(day), post: true, lines,
  }), ctx({ kind: "sale" })))).document
  const write = (body: object, id?: string) => (id ? call(landedOne.PATCH(req(`${LANDED}/${id}`, "PATCH", body), ctx({ id }))) : call(landed.POST(req(LANDED, "POST", body))))
  const written = async (answer: ReturnType<typeof write>) => good<{ paper: LandedCard }>(await answer).paper
  const customs = (sourceId: string, day: string, lines: object[], more: object = {}) => written(write({ way: "customs", sourceId, date: moment(day), paperNumber: "10100/2026", lines, post: true, ...more }))
  const carriage = (x: Firm, sourceId: string, day: string, lines: object[], more: object = {}) => written(write({ way: "carriage", sourceId, counterpartyId: x.carrier, date: moment(day), lines: lines.map((line) => ({ part: "service", ...line })), post: true, ...more }))
  const pay = async (x: Firm, day: string, operation: string, counterpartyId: string, contractId: string, amount: string, more: object = {}) => good<{ payment: { id: string } }>(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", {
    legalEntityId: x.entity, date: moment(day), operation, bankAccountId: x.bank, counterpartyId, amount, lines: [{ contractId, amount, vatRate: "18", vatKind: "vat18", repay: "auto", ...more }], post: true,
  }), ctx({ kind: "bank_out" })))).payment.id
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
  const month = async (x: Firm, of: string) => good<{ month: VatMonth }>(await call(vat.GET(req(`${ACCOUNTING}/vat?organization=${x.entity}&month=${of}`)))).month
  const fill = async (x: Firm, on: string) => good<{ rows: OffsetLine[] }>(await call(vatFill.GET(req(`${ACCOUNTING}/vat/fill?organization=${x.entity}&on=${on}`)))).rows
  const moved = (id: string): Promise<Movements> => rls.runWithTenant(ORG, () => movements.readMovements(ORG, id))
  /** «Взаиморасчёты» with the supplier for one invoice: what is still open of its debt. */
  const open = async (id: string) => { const [row] = (await rows((db) => db.$queryRaw`SELECT COALESCE(SUM("amount"), 0)::text AS "sum" FROM "erp_settlements" WHERE "organizationId" = ${ORG} AND "settlementDocumentId" = ${id} AND "debtKind" = 'debt'`)) as { sum: string }[]; return Number(row.sum).toFixed(2) }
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
    accounts = await import("@/app/api/v1/accounting/bank-accounts/route")
    landed = await import("@/app/api/v1/accounting/landed/route")
    landedOne = await import("@/app/api/v1/accounting/landed/[id]/route")
    taxes = await import("@/app/api/v1/accounting/legal-entities/[id]/taxes/route")
    start = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    one = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    pick = await import("@/app/api/v1/warehouse/documents/[kind]/pick/route")
    movements = await import("@/lib/erp/movements-store")
    last = await import("@/lib/erp/cost-store")
    returns = await import("@/app/api/v1/warehouse/returns/[kind]/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    vat = await import("@/app/api/v1/accounting/vat/route")
    vatFill = await import("@/app/api/v1/accounting/vat/fill/route")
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

  it("u1-A-12 u1-A-13: the record of a month says it, a month with posted documents is not taken, and the forms begin by it", async () => {
    const x = await firm(), chair = await item("Kreslo")
    const start_ = async (kind: string) => good<{ document: { priceMode: string }; legalEntities: { id: string; vat?: unknown }[] }>(await call(start.GET(req(`${WAREHOUSE}/documents/${kind}/new`), ctx({ kind })))).legalEntities.find((entity) => entity.id === x.entity)!
    expect((await start_("receipt")).vat).toBeUndefined()
    await bring(x, [{ itemId: chair, quantity: "1", price: "10" }], "2026-02-10")
    expect(code(await free(x, "2026-02"))).toEqual([409, "MONTH_HAS_DOCUMENTS"])
    expect((await free(x, "2026-03")).status).toBe(200)
    expect((await start_("receipt")).vat).toMatchObject([{ exempt: false }, { validFrom: "2026-03", exempt: true }])
    // By the day of the document: February still pays VAT, March does not; what the form says is taken before what the record says.
    const [february, march, said] = [await bring(x, [{ itemId: chair, quantity: "1", price: "10" }], "2026-02-20"), await bring(x, [{ itemId: chair, quantity: "1", price: "10" }], "2026-03-02"), await bring(x, [{ itemId: chair, quantity: "1", price: "10" }], "2026-03-03", { vatInCost: false })]
    expect([february.vatInCost, march.vatInCost, said.vatInCost]).toEqual([false, true, false])
    // An item stands in a sale without VAT, in a receipt with its own rate.
    const rate = async (kind: string) => good<{ items: { id: string; vatRate: string }[] }>(await call(pick.GET(req(`${WAREHOUSE}/documents/${kind}/pick?${new URLSearchParams({ organization: x.entity, warehouse: x.warehouse, at: "2026-03-05T10:00:00", search: "Kreslo" })}`), ctx({ kind })))).items.find((found) => found.id === chair)?.vatRate
    expect([await rate("sale"), await rate("receipt")]).toEqual(["none", "18"])
    // The one who may not change the settings is refused, and another company sees nothing of it.
    as("sales"); expect((await free(x, "2026-04").catch(() => ({ status: 403 }))).status).toBe(403)
    as("admin", OTHER); expect((await call(taxes.GET(req(`${ACCOUNTING}/legal-entities/${x.entity}/taxes`), ctx({ id: x.entity })))).status).toBe(404)
  })

  it("u1-A-13: a purchase lies in the cost whole, a sale has no VAT, and a payment leaves nothing to offset", async () => {
    const x = await firm(), chair = await item("Kreslo")
    await free(x)
    const bought = await bring(x, [{ itemId: chair, quantity: "100", price: "100" }], "2026-01-10")
    expect(await wrote(bought.id)).toEqual(["205.01 531.01 11800.00"])
    expect(await batch(bought.id, chair)).toEqual(["100.000", "11800.00"])
    // The registers of the program: the offset has one sum, the debt and what was presented know the VAT.
    const said = await moved(bought.id)
    expect([said.owed.map((row) => [row.net, row.vat]), said.vatOffsets.map((row) => [row.charged, row.chargedVat]), said.vatPresented.map((row) => [row.out ?? false, row.account, row.rate, row.net, row.vat])]).toEqual([
      [["10000.00", "1800.00"]], [["11800.00", "0.00"]], [[false, "241.03", "18", "10000.00", "1800.00"], [true, "241.03", "18", "10000.00", "1800.00"]],
    ])
    const sold = await sell(x, [{ itemId: chair, quantity: "10", price: "200" }], "2026-01-15")
    expect(await wrote(sold.id)).toEqual(["211.01 601.01.1 2000.00", "701.01 205.01 1180.00"])
    // Paid by the bank at 18 %, as the invoice has it: the debt is closed, and no VAT waits for the month.
    await pay(x, "2026-01-20", "supplier_payment", x.party, x.contract, "11800.00")
    expect([await open(bought.id), await fill(x, "2026-01-31")]).toEqual(["0.00", []])
    const seen = await month(x, "2026-01")
    expect([seen.exempt, seen.fill, seen.waits.count, seen.lost.count, Number(await balance(x, "241.03", "2026-01-31"))]).toEqual([true, [], 0, 0, 0])
    expect(await differs(x, { from: "2026-01-01", to: "2026-01-31" })).toEqual([])
    // The last price of a purchase is what the chair really cost.
    expect((await rls.runWithTenant(ORG, () => prisma.$transaction((tx) => last.lastPrices(tx, ORG, x.entity, [chair])))).get(chair)).toMatch(/^118(\.0+)?$/)
  })

  it("u1-A-13a: without the tick the VAT waits on 241.03 as with any company, and put back it goes into the cost again", async () => {
    const x = await firm(), chair = await item("Kreslo"), line = [{ itemId: chair, quantity: "100", price: "100" }]
    await free(x)
    const paper = await bring(x, line, "2026-01-10", { vatInCost: false })
    expect(await wrote(paper.id)).toEqual(["205.01 531.01 10000.00", "241.03 531.01 1800.00"])
    const again = await bring(x, line, "2026-01-10", { vatInCost: true, updatedAt: paper.updatedAt }, paper.id)
    expect([again.vatInCost, await wrote(paper.id), await batch(paper.id, chair), await balance(x, "241.03", "2026-01-31")]).toEqual([true, ["205.01 531.01 11800.00"], ["100.000", "11800.00"], "0.00"])
    // Written without a word of it, the document keeps what it has.
    expect((await bring(x, line, "2026-01-11", { updatedAt: again.updatedAt }, paper.id)).vatInCost).toBe(true)
  })

  it("u1-A-13: money paid ahead, a service, goods given back and a cheaper invoice stay in one sum", async () => {
    const x = await firm(), chair = await item("Kreslo"), repair = await item("Təmir", "services")
    await free(x)
    await pay(x, "2026-01-05", "supplier_payment", x.party, x.contract, "5900.00")
    const bought = await bring(x, [{ itemId: chair, quantity: "100", price: "100" }], "2026-01-10")
    expect([await wrote(bought.id), await open(bought.id), await fill(x, "2026-01-31")]).toEqual([["205.01 531.01 11800.00", "531.01 243.01 5900.00"], "5900.00", []])
    const service = await bring(x, [{ itemId: repair, quantity: "1", price: "200", costAccount: "721.05" }], "2026-01-12", { operation: "services", warehouseId: null })
    expect(await wrote(service.id)).toEqual(["721.05 531.01 236.00"])
    // Ten chairs go back to the supplier: the claim is for everything they cost, and no account of VAT is asked for.
    const back = good<{ document: { id: string } }>(await call(returns.POST(req(`${WAREHOUSE}/returns/supplier_return`, "POST", { sourceId: bought.id, date: "2026-01-20T10:00:00", comment: "", warehouseId: x.warehouse, vatAccount: null, lines: [{ lineNo: 1, quantity: "10" }], post: true }), ctx({ kind: "supplier_return" })))).document
    expect((await wrote(back.id)).filter((entry) => entry.includes("241"))).toEqual([])
    expect([await batch(bought.id, chair), await open(bought.id)]).toEqual([["90.000", "10620.00"], "4720.00"])
    const cheaper = good<{ document: { id: string } }>(await call(returns.POST(req(`${WAREHOUSE}/returns/receipt_correction`, "POST", { sourceId: bought.id, date: "2026-01-25T10:00:00", comment: "", restoreVat: true, lines: [{ lineNo: 1, price: "90" }], post: true }), ctx({ kind: "receipt_correction" })))).document
    expect((await wrote(cheaper.id)).filter((entry) => /241|521/.test(entry))).toEqual([])
    expect([await balance(x, "241.03", "2026-01-31"), await balance(x, "241.04", "2026-01-31"), await balance(x, "521.02", "2026-01-31")]).toEqual(["0.00", "0.00", "0.00"])
    expect(await differs(x, { from: "2026-01-01", to: "2026-01-31" })).toEqual([])
  })

  it("u1-A-13: the VAT of the border and of a carrier lies on the goods too", async () => {
    const x = await firm(), chair = await item("Kreslo")
    await free(x)
    const bought = await bring(x, [{ itemId: chair, quantity: "10", price: "100", vatRate: "none" }], "2026-01-10")
    const paper = await customs(bought.id, "2026-01-12", [{ part: "duty", percent: "15", amount: "150" }, { part: "vat", amount: "207" }])
    expect([paper.vatInCost, paper.sums, await wrote(paper.id)]).toEqual([true, { cost: "357.00", vat: "0.00", total: "357.00" }, ["205.01 538.01 357.00"]])
    const hauled = await carriage(x, bought.id, "2026-01-13", [{ name: "Fura", amount: "118", vatRate: "18" }])
    expect([hauled.sums, await wrote(hauled.id), await batch(bought.id, chair)]).toEqual([{ cost: "118.00", vat: "0.00", total: "118.00" }, ["205.01 531.01 118.00"], ["10.000", "1475.00"]])
    await pay(x, "2026-01-20", "supplier_payment", x.carrier, x.haul, "118.00")
    expect([await fill(x, "2026-01-31"), await open(hauled.id), await balance(x, "241.05", "2026-01-31")]).toEqual([[], "0.00", "0.00"])
  })
})

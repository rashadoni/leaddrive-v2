/**
 * «Таможня и доставка в цене товара» on a real Postgres (ERP card 047k; rules D-14.1–D-14.8): what is paid at the border and to a carrier lies on the batch of the invoice, the customs have an
 * account of their own, their VAT is off the budget at once, and the closing of the month gives what was sold its share — every entry as the program's own documents make it (note 40).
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
import { monthEquation, type MonthFigures, type OffsetLine } from "@/lib/erp/vat-offset"
import type { LandedCard, LandedHome, LandedPlace } from "@/lib/erp/landed"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"
import type { WriteoffCard } from "@/lib/erp/vat-writeoff-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_landed_${process.pid}_${Date.now()}`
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
const ORG = "erp-landed-tenant"
const OTHER = "erp-landed-other"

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

describe.skipIf(!databaseUrl)("customs and carriage in the cost of goods, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let accounts!: typeof import("@/app/api/v1/accounting/bank-accounts/route")
  let landed!: typeof import("@/app/api/v1/accounting/landed/route")
  let landedOne!: typeof import("@/app/api/v1/accounting/landed/[id]/route")
  let writeoffs!: typeof import("@/app/api/v1/accounting/vat/writeoff/route")
  let writeoffPress!: typeof import("@/app/api/v1/accounting/vat/writeoff/[id]/state/route")
  let landedPlace!: typeof import("@/app/api/v1/accounting/landed/place/route")
  let returns!: typeof import("@/app/api/v1/warehouse/returns/[kind]/route")
  let payments!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let basis!: typeof import("@/lib/erp/payments-store")
  let monthRoute!: typeof import("@/app/api/v1/accounting/month/route")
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
  const bring = async (x: Firm, lines: { itemId: string; quantity: string; price: string }[], day: string, more: object = {}) => good<{ document: { id: string; updatedAt: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/receipt`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.party, contractId: x.contract, priceMode: "in_sum", date: moment(day), post: true, lines: lines.map((line) => ({ vatRate: "none", ...line })), ...more,
  }), ctx({ kind: "receipt" })))).document.id
  const sell = async (x: Firm, itemId: string, quantity: string, day: string) => good<{ document: { id: string } }>(await call(documents.POST(req(`${WAREHOUSE}/documents/sale`, "POST", {
    comment: "", legalEntityId: x.entity, warehouseId: x.warehouse, counterpartyId: x.buyer, contractId: x.sales, priceMode: "in_sum", date: moment(day), post: true, lines: [{ itemId, quantity, price: "500", vatRate: "none" }],
  }), ctx({ kind: "sale" })))).document.id
  const write = (body: object, id?: string) => (id ? call(landedOne.PATCH(req(`${LANDED}/${id}`, "PATCH", body), ctx({ id }))) : call(landed.POST(req(LANDED, "POST", body))))
  const written = async (answer: ReturnType<typeof write>) => good<{ paper: LandedCard }>(await answer).paper
  const customs = (sourceId: string, day: string, lines: object[], more: object = {}) => written(write({ way: "customs", sourceId, date: moment(day), paperNumber: "10100/2026", lines, post: true, ...more }))
  const carriage = (x: Firm, sourceId: string, day: string, lines: object[], more: object = {}) => written(write({ way: "carriage", sourceId, counterpartyId: x.carrier, date: moment(day), lines: lines.map((line) => ({ part: "service", ...line })), post: true, ...more }))
  const press = (id: string, action: string) => call(landedOne.POST(req(`${LANDED}/${id}`, "POST", { action }), ctx({ id })))
  const home = async (x: Firm) => good<LandedHome>(await call(landed.GET(req(`${LANDED}?organization=${x.entity}`))))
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
  const close = async (x: Firm, of: string) => { for (let turn = 0; turn < 60; turn += 1) if (good<MonthProgress>(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "close", legalEntityId: x.entity, month: of })))).closed) return }
  const operationOf = async (x: Firm, of: string) => good<{ month: MonthClose }>(await call(monthRoute.GET(req(`${ACCOUNTING}/month?organization=${x.entity}&month=${of}`)))).month.operations.find((one) => one.operation === "cost_adjustment")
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
    landed = await import("@/app/api/v1/accounting/landed/route")
    landedOne = await import("@/app/api/v1/accounting/landed/[id]/route")
    writeoffs = await import("@/app/api/v1/accounting/vat/writeoff/route")
    writeoffPress = await import("@/app/api/v1/accounting/vat/writeoff/[id]/state/route")
    landedPlace = await import("@/app/api/v1/accounting/landed/place/route")
    returns = await import("@/app/api/v1/warehouse/returns/[kind]/route")
    payments = await import("@/app/api/v1/accounting/payments/[kind]/route")
    basis = await import("@/lib/erp/payments-store")
    monthRoute = await import("@/app/api/v1/accounting/month/route")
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

  it("u4-D-14.1 u4-D-14.3: a declaration puts the duty, the fee and the delivery on the batch of the invoice without a quantity, and its VAT is off the budget the same day", async () => {
    // The numbers of the program's own declaration (note 40): goods of 2 550,00, a duty of 135,00, a fee of 100,00, a delivery of 50,00, a VAT of 529,20.
    const x = await firm(), coffee = await item("Qəhvə")
    const receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "255" }], "2026-10-05")
    const paper = await customs(receipt, "2026-10-06", [{ part: "duty", percent: "5", amount: "135" }, { part: "fee", amount: "100" }, { part: "transport", amount: "50" }, { part: "vat", amount: "529,20" }])
    expect(await wrote(paper.id)).toEqual(["205.01 538.01 285.00", "241.05 538.01 529.20", "521.02 241.05 529.20"])
    expect([paper.sums, paper.goods.map((one) => [one.unitBefore, one.unitAfter])]).toEqual([{ cost: "285.00", vat: "529.20", total: "814.20" }, [["255.00", "283.50"]]])
    expect(await batch(receipt, coffee)).toEqual(["10.000", "2835.00"])
    expect([await balance(x, "538.01", "2026-10-31"), await balance(x, "241.05", "2026-10-31"), await balance(x, "521.02", "2026-10-31")]).toEqual(["-814.20", "0.00", "529.20"])
    // The next sale takes the goods with everything on them, and no month waits to take this VAT.
    expect(await wrote(await sell(x, coffee, "2", "2026-10-08"))).toContain("701.01 205.01 567.00")
    expect(good<{ rows: unknown[] }>(await call(vatFill.GET(req(`${ACCOUNTING}/vat/fill?organization=${x.entity}&on=2026-10-31`)))).rows).toEqual([])
    // The month says it by itself: nothing of it is «Записано вручную», and it is not mixed with what the suppliers were paid.
    const { figures } = good<{ month: { figures: MonthFigures } }>(await call(vat.GET(req(`${ACCOUNTING}/vat?organization=${x.entity}&month=2026-10`)))).month
    expect([figures.border, figures.taken, monthEquation(figures).other]).toEqual(["529.20", "0.00", "0.00"])
    expect(await differs(x, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
  })

  it("u4-D-14.2: what is between us and the customs stands on 538.01, the debt and what lies there ahead alike; the first declaration makes both the counterparty and «Depozit»", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-10-05")
    const first = await customs(receipt, "2026-10-06", [{ part: "fee", amount: "60" }])
    expect([first.counterpartyName, first.contractName, first.open]).toEqual(["Dövlət Gömrük Komitəsi", "Depozit", "60.00"])
    // More is sent than is owed: what is over lies with the customs, on the same account, and the next declaration takes from it.
    const sent = await pay(x, "2026-10-10", "other_settlement", first.counterpartyId, first.contractId!, "100")
    expect(await wrote(sent)).toEqual(["538.01 223.01 100.00"])
    expect([(await home(x)).customs[0]?.owed, await balance(x, "538.01", "2026-10-31"), await balance(x, "243.01", "2026-10-31")]).toEqual(["-40.00", "40.00", "0.00"])
    const second = await customs(await bring(x, [{ itemId: coffee, quantity: "5", price: "100" }], "2026-10-12"), "2026-10-13", [{ part: "duty", amount: "70" }])
    expect([second.counterpartyId, second.contractId, second.open]).toEqual([first.counterpartyId, first.contractId, "30.00"])
    expect([await wrote(second.id), good<{ paper: LandedCard }>(await call(landedOne.GET(req(`${LANDED}/${first.id}`), ctx({ id: first.id })))).paper.open]).toEqual([["205.01 538.01 70.00"], "0.00"])
    expect([(await home(x)).customs[0]?.owed, await balance(x, "538.01", "2026-10-31")]).toEqual(["30.00", "-30.00"])
    expect(await differs(x, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
    // A payment is started from the declaration with its whole sum, under its own contract.
    expect(await rls.runWithTenant(ORG, () => basis.readPaymentBasis(ORG, second.id))).toMatchObject({ kind: "landed_cost", counterpartyId: second.counterpartyId, total: "70.00", lines: [{ contractId: second.contractId, amount: "70.00", vatRate: "none", vatAmount: "0.00" }] })
    const customers = await rows((db) => db.company.count({ where: { organizationId: ORG, name: "Dövlət Gömrük Komitəsi" } }))
    expect(customers).toBe(1)
  })

  it("u4-D-14.4: a sum is divided by what the goods cost or by how many there are, to the kopeck, and nothing is lost in between", async () => {
    const x = await firm(), [coffee, tea, sugar] = [await item("Qəhvə"), await item("Çay"), await item("Şəkər")]
    const receipt = await bring(x, [{ itemId: coffee, quantity: "50", price: "33.33" }, { itemId: tea, quantity: "115", price: "7.77" }, { itemId: sugar, quantity: "150", price: "1.10" }], "2026-10-05")
    const paper = await customs(receipt, "2026-10-06", [{ part: "duty", amount: "6170.93", spread: "quantity" }, { part: "fee", amount: "100", spread: "sum" }])
    // 6 170,93 × 50 / 315 = 979,51 as in the program; the fee — by 1 666,50, 893,55 and 165,00.
    expect(paper.goods.map((one) => one.extra)).toEqual([(979.51 + 61.16).toFixed(2), (2252.88 + 32.79).toFixed(2), (2938.54 + 6.05).toFixed(2)])
    expect(paper.goods.reduce((sum, one) => sum + Number(one.extra), 0).toFixed(2)).toBe("6270.93")
    // An invoice without prices has nothing to divide by sums: it is said, and by quantity it goes.
    const bare = await bring(x, [{ itemId: coffee, quantity: "4", price: "0" }], "2026-10-07")
    expect(await write({ way: "customs", sourceId: bare, lines: [{ part: "fee", amount: "10" }], post: true })).toMatchObject({ status: 400, body: { code: "LANDED_FIELD", field: "sourceId", problem: "prices" } })
    expect((await customs(bare, "2026-10-08", [{ part: "fee", amount: "10", spread: "quantity" }])).goods[0]).toMatchObject({ extra: "10.00", unitAfter: "2.50" })
  })

  it("u4-D-14.5: a carrier's bill is a supplier's: without its VAT it lies on the goods, the VAT stands on the account of services and is taken when it is paid", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-10-05")
    const paper = await carriage(x, receipt, "2026-10-06", [{ name: "Daşınma", amount: "118", vatRate: "18" }, { name: "Yükləmə", amount: "20" }])
    expect(await wrote(paper.id)).toEqual(["205.01 531.01 120.00", "241.04 531.01 18.00"])
    expect([paper.sums, paper.open, await batch(receipt, coffee)]).toEqual([{ cost: "120.00", vat: "18.00", total: "138.00" }, "138.00", ["10.000", "1120.00"]])
    // Paid as the program makes a payment from an invoice: a line for each of its rates.
    const basisOf = await rls.runWithTenant(ORG, () => basis.readPaymentBasis(ORG, paper.id))
    expect(basisOf.lines.map((one) => [one.amount, one.vatRate, one.vatAmount])).toEqual([["118.00", "18", "18.00"], ["20.00", "none", "0.00"]])
    good(await call(payments.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", { legalEntityId: x.entity, date: "2026-10-10T10:00:00", operation: "supplier_payment", bankAccountId: x.bank, counterpartyId: x.carrier,
      lines: basisOf.lines.map((line) => ({ ...line, vatKind: line.vatRate === "18" ? "vat18" : "exempt", repay: "document", settlementDocumentId: paper.id })), post: true }), ctx({ kind: "bank_out" }))))
    expect((await written(write({ way: "carriage", sourceId: receipt, counterpartyId: x.carrier, date: "2026-10-06T10:00:00", lines: [{ part: "service", name: "Daşınma", amount: "118", vatRate: "18" }, { part: "service", name: "Yükləmə", amount: "20" }] }, paper.id))).open).toBe("0.00")
    // The month takes it off the budget from the account it stands on.
    const waiting = good<{ rows: OffsetLine[] }>(await call(vatFill.GET(req(`${ACCOUNTING}/vat/fill?organization=${x.entity}&on=2026-10-31`)))).rows
    expect(waiting.map((one) => [one.settlementDocumentId, one.amount])).toEqual([[paper.id, "18.00"]])
    const offset = good<{ document: { id: string } }>(await call(vat.POST(req(`${ACCOUNTING}/vat`, "POST", { legalEntityId: x.entity, month: "2026-10", lines: waiting.map(({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }) => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })), post: true }))))
    expect(await wrote(offset.document.id)).toEqual(["521.02 241.04 18.00"])
    expect(await differs(x, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
  })

  it("u4-D-14.6: what was sold before the paper came gets its share at the closing of the month, and what is left keeps its own", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "40", price: "100" }], "2026-10-05")
    await sell(x, coffee, "12", "2026-10-07")
    await carriage(x, receipt, "2026-10-10", [{ name: "Daşınma", amount: "120" }])
    await sell(x, coffee, "8", "2026-10-15")
    // Twenty-eight were left when it came: eight took 8/28 of it with them.
    expect(await batch(receipt, coffee)).toEqual(["20.000", "2085.71"])
    await close(x, "2026-10")
    const [adjusted] = [await operationOf(x, "2026-10")]
    expect([adjusted?.state, await wrote(adjusted!.document!.id)]).toEqual(["done", ["701.01 205.01 25.71"]])
    expect([await batch(receipt, coffee), await balance(x, "701.01", "2026-10-31")]).toEqual([["20.000", "2060.00"], "2060.00"])
    expect(await differs(x, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
    // Carried out again, it writes nothing new; the next month has nothing to give.
    await close(x, "2026-10")
    expect(await wrote(adjusted!.document!.id)).toEqual(["701.01 205.01 25.71"])
    await sell(x, coffee, "20", "2026-11-03")
    await close(x, "2026-11")
    expect([await batch(receipt, coffee), await wrote((await operationOf(x, "2026-11"))!.document!.id)]).toEqual([["0.000", "0.00"], []])
    // Taken back, the paper lies on what is left again.
    good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "cancel_month", legalEntityId: x.entity, month: "2026-11" }))))
    good(await call(monthRoute.POST(req(`${ACCOUNTING}/month`, "POST", { action: "cancel_month", legalEntityId: x.entity, month: "2026-10" }))))
    expect(await wrote(adjusted!.document!.id)).toEqual([])
  })

  it("u4-D-14.6: a batch that is gone leaves no sum behind; goods a buyer brought back take their share with them", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "3", price: "100" }], "2026-10-05")
    await sell(x, coffee, "2", "2026-10-06")
    await sell(x, coffee, "1", "2026-10-07")
    await customs(receipt, "2026-10-09", [{ part: "duty", amount: "10" }])
    expect(await batch(receipt, coffee)).toEqual(["0.000", "10.00"])
    await close(x, "2026-10")
    expect([await batch(receipt, coffee), await balance(x, "701.01", "2026-10-31")]).toEqual([["0.000", "0.00"], "310.00"])
    const y = await firm(), tea = await item("Çay"), other = await bring(y, [{ itemId: tea, quantity: "10", price: "50" }], "2026-10-05")
    const sale = await sell(y, tea, "4", "2026-10-06")
    await customs(other, "2026-10-08", [{ part: "duty", amount: "100" }])
    good(await call(returns.POST(req(`${WAREHOUSE}/returns/customer_return`, "POST", { sourceId: sale, date: "2026-10-12T10:00:00", post: true, lines: [{ lineNo: 1, quantity: "1" }], warehouseId: y.warehouse, vatAccount: "241.03" }), ctx({ kind: "customer_return" }))))
    await close(y, "2026-10")
    // Three are sold for good: 3/10 of the duty is theirs, seven keep the rest.
    expect([await batch(other, tea), await balance(y, "701.01", "2026-10-31")]).toEqual([["7.000", "420.00"], "180.00"])
    expect(await differs(y, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
  })

  it("u3-P-14a u4-D-14.6: VAT nobody takes is in what the goods cost — each by its own VAT, what was sold before by the closing of the month — and holds its invoice", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), sugar = await item("Şəkər")
    const receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "118", vatRate: "18" }, { itemId: sugar, quantity: "4", price: "59", vatRate: "18" }] as Parameters<typeof bring>[1], "2026-10-05")
    await sell(x, coffee, "4", "2026-10-07")
    const lost = `${ACCOUNTING}/vat/writeoff`
    const { document: card } = good<{ document: WriteoffCard }>(await call(writeoffs.GET(req(`${lost}?source=${receipt}`))))
    const { document: done } = good<{ document: WriteoffCard }>(await call(writeoffs.POST(req(lost, "POST", { sourceId: receipt, date: "2026-10-10T12:00:00", vatInCost: true, lines: card.lines, post: true }))))
    // 216,00 of VAT: 180,00 of the coffee, 36,00 of the sugar.
    expect([await wrote(done.id!), await batch(receipt, coffee), await batch(receipt, sugar), await balance(x, "241.03", "2026-10-31")]).toEqual([["205.01 241.03 180.00", "205.01 241.03 36.00"], ["6.000", "780.00"], ["4.000", "236.00"], "0.00"])
    const takeOff = () => call(unpost.POST(req(`${WAREHOUSE}/documents/receipt/${receipt}/unpost`, "POST", {}), ctx({ kind: "receipt", id: receipt })))
    expect(await takeOff()).toMatchObject({ status: 409, body: { code: "VAT_ON_INVOICE", number: done.number } })
    await close(x, "2026-10")
    // Four of the ten were sold before it: 4/10 of 180,00 is theirs.
    expect([(await operationOf(x, "2026-10"))!.state, await batch(receipt, coffee), await balance(x, "701.01", "2026-10-31")]).toEqual(["done", ["6.000", "708.00"], "472.00"])
    expect(await differs(x, { from: "2026-10-01", to: "2026-10-31" })).toEqual([])
    good(await call(writeoffPress.POST(req(`${lost}/${done.id}/state`, "POST", { action: "unpost" }), ctx({ id: done.id! }))))
    await close(x, "2026-10")
    expect([await batch(receipt, coffee), await batch(receipt, sugar), (await takeOff()).status]).toEqual([["6.000", "600.00"], ["4.000", "200.00"], 409])
  })

  it("u4-D-14.7: a paper is corrected in place and taken off; the invoice is not taken out of the books from under it", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-10-05")
    const paper = await customs(receipt, "2026-10-06", [{ part: "duty", amount: "50" }])
    const changed = await written(write({ way: "customs", sourceId: receipt, date: "2026-10-06T10:00:00", lines: [{ part: "duty", amount: "80" }], updatedAt: paper.updatedAt }, paper.id))
    expect([changed.state, changed.number, await batch(receipt, coffee), await wrote(paper.id)]).toEqual(["posted", paper.number, ["10.000", "1080.00"], ["205.01 538.01 80.00"]])
    expect(code(await write({ way: "customs", sourceId: receipt, lines: [{ part: "duty", amount: "1" }], updatedAt: paper.updatedAt }, paper.id))).toEqual([409, "DOCUMENT_STALE"])
    const takeOff = () => call(unpost.POST(req(`${WAREHOUSE}/documents/receipt/${receipt}/unpost`, "POST", {}), ctx({ kind: "receipt", id: receipt })))
    expect(await takeOff()).toMatchObject({ status: 409, body: { code: "LANDED_ON_INVOICE", number: paper.number } })
    expect(good<{ paper: LandedCard }>(await press(paper.id, "unpost")).paper.state).toBe("draft")
    expect([await batch(receipt, coffee), await wrote(paper.id), (await takeOff()).status]).toEqual([["10.000", "1000.00"], [], 200])
    expect(code(await press(paper.id, "post"))).toEqual([409, "LANDED_SOURCE"])
    expect(good<{ paper: LandedCard }>(await press(paper.id, "mark")).paper.state).toBe("marked")
  })

  it("u4-D-14.7: a sum that is no sum, a service on a declaration, a carrier without a name are refused, and nothing is written", async () => {
    const x = await firm(), coffee = await item("Qəhvə"), receipt = await bring(x, [{ itemId: coffee, quantity: "10", price: "100" }], "2026-10-05")
    const refused = async (body: object) => { const answer = await write({ sourceId: receipt, post: true, ...body }); return [answer.status, answer.body.code, answer.body.field] }
    expect(await refused({ way: "customs", lines: [{ part: "duty", amount: "abc" }] })).toEqual([400, "LANDED_FIELD", "amount"])
    expect(await refused({ way: "customs", lines: [{ part: "service", amount: "10" }] })).toEqual([400, "LANDED_FIELD", "lines"])
    expect(await refused({ way: "carriage", lines: [{ part: "service", amount: "10" }] })).toEqual([400, "LANDED_FIELD", "counterpartyId"])
    expect(await refused({ way: "customs", lines: [] })).toEqual([400, "LANDED_FIELD", "lines"])
    expect(await refused({ way: "customs", sourceId: "nothing", lines: [{ part: "fee", amount: "1" }] })).toEqual([404, "DOCUMENT_NOT_FOUND", "sourceId"])
    expect((await home(x)).papers).toEqual([])
  })

  it("u4-D-14.8: the page says what came from abroad and waits for its declaration, and what the goods cost with everything; a storekeeper and another company see nothing", async () => {
    const x = await firm(), coffee = await item("Qəhvə")
    const receipt = await bring(x, [{ itemId: coffee, quantity: "20", price: "170" }], "2026-10-05")
    // An invoice in dollars: its goods stand in manats, and it waits until the declaration is written.
    await rows((db) => db.$executeRaw`UPDATE "erp_documents" SET "currency" = 'USD', "rate" = 1.7, "currencyAmount" = 2000 WHERE "organizationId" = ${ORG} AND "id" = ${receipt}`)
    expect((await home(x)).waiting.map((one) => [one.id, one.currency, one.currencyAmount, one.amount])).toEqual([[receipt, "USD", "2000.00", "3400.00"]])
    const place = good<LandedPlace>(await call(landedPlace.GET(req(`${LANDED}/place?source=${receipt}`))))
    expect([place.source?.goods.map((one) => [one.itemId, one.quantity, one.amount, one.added, one.gone]), place.sources]).toEqual([[[coffee, "20.000", "3400.00", "0.00", "0.000"]], []])
    await customs(receipt, "2026-10-06", [{ part: "duty", amount: "510" }])
    await carriage(x, receipt, "2026-10-07", [{ name: "Daşınma", amount: "236", vatRate: "18" }])
    const after = await home(x)
    expect([after.waiting, after.goods.map((one) => [one.unitBefore, one.duties, one.carriage, one.unitAfter])]).toEqual([[], [["170.00", "510.00", "200.00", "205.50"]]])
    expect(after.papers.map((one) => [one.way, one.cost, one.total, one.sourceId])).toEqual([["carriage", "200.00", "236.00", receipt], ["customs", "510.00", "510.00", receipt]])
    as("storekeeper")
    expect((await call(landed.GET(req(`${LANDED}?organization=${x.entity}`)))).status).toBe(403)
    as("sales")
    expect((await write({ way: "customs", sourceId: receipt, lines: [{ part: "fee", amount: "1" }] })).status).toBe(403)
    as("accountant")
    expect((await home(x)).mayWrite).toBe(true)
    as("admin", OTHER)
    expect([(await call(landedOne.GET(req(`${LANDED}/${after.papers[0].id}`), ctx({ id: after.papers[0].id })))).status, (await call(landedPlace.GET(req(`${LANDED}/place?source=${receipt}`)))).status]).toEqual([404, 404])
  })
})

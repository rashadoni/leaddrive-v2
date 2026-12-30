/**
 * The VAT of a payment that leaves the deposit account and «Списание НДС», on a real Postgres (ERP card 040a; rules D-30, D-31, D-31b, D-31v, P-13,
 * P-14, P-14a): the program's own payments of 11 800,00 and of 10 000,00 + 1 800,00, the VAT an accountant decided not to take. Written and read
 * by the real routes; every case has an organization of its own. The application connects as a role without SUPERUSER and BYPASSRLS.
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
import type { LinkedDocument } from "@/lib/erp/linked-documents-store"
import type { MoneyKind } from "@/lib/erp/money-documents"
import type { Movements } from "@/lib/erp/movements-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import type { VatMonth } from "@/lib/erp/vat-month-store"
import type { OffsetLine } from "@/lib/erp/vat-offset"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"
import type { WriteoffLine } from "@/lib/erp/vat-writeoff"
import type { WriteoffCard, WriteoffChoice } from "@/lib/erp/vat-writeoff-store"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_dep_${process.pid}_${Date.now()}`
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
const ORG = "erp-dep-tenant"
const OTHER = "erp-dep-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)


describe.skipIf(!databaseUrl)("the deposit account of the VAT and «Списание НДС», on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let unpostDocument!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let linkedTo!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
  let create!: typeof import("@/app/api/v1/accounting/payments/[kind]/route")
  let payment!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
  let pressMoney!: typeof import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
  let journal!: typeof import("@/app/api/v1/accounting/money/[journal]/route")
  let statementLine!: typeof import("@/app/api/v1/accounting/statements/lines/[id]/route")
  let operations!: typeof import("@/app/api/v1/accounting/operations/route")
  let movements!: typeof import("@/app/api/v1/accounting/movements/route")
  let vat!: typeof import("@/app/api/v1/accounting/vat/route")
  let filled!: typeof import("@/app/api/v1/accounting/vat/fill/route")
  let writeoffs!: typeof import("@/app/api/v1/accounting/vat/writeoff/route")
  let one!: typeof import("@/app/api/v1/accounting/vat/writeoff/[id]/route")
  let press!: typeof import("@/app/api/v1/accounting/vat/writeoff/[id]/state/route")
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
  const rows = <T>(statement: string, ...values: unknown[]) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(statement, ...values)) as Promise<T[]>

  let nth = 0
  /** An organization of the case's own: its numbers and its months begin from nothing. `split` — «Выделение НДС из дохода». */
  const firm = async (split = true) => {
    const id = `firm-${++nth}`
    await rls.runWithRlsBypass(async () => {
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `LD TEST ${nth} MMC`, prefix: "L3", voen: "1234567891" } })
      await prisma.erpAccountingPolicy.create({ data: { organizationId: ORG, legalEntityId: id, validFrom: new Date("2026-01-01T00:00:00Z"), costAccount: "721.05", vatWholesale: split, vatRetail: true, vatAccount: "217.АВ" } })
      for (const [kind, accountKind] of [["kb", "settlement"], ["vat", "vat_deposit"]]) await prisma.bankAccount.create({ data: { organizationId: ORG, id: `${kind}-${id}`, legalEntityId: id, accountKind, accountName: kind, bankName: "Bank", accountNumber: `AZ00${kind}${id}`, currency: "AZN" } })
    })
    return id
  }
  const deal = async (entity: string, kind: "supplier" | "customer", name = "LD Təchizatçı MMC") => {
    const party = `party-${++nth}`
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { organizationId: ORG, id: party, name } }))
    const contract = good<{ contract: { id: string; name: string } }>(await call(contracts.POST(req(`${WAREHOUSE}/contracts`, "POST", { kind, legalEntityId: entity, counterpartyId: party, number: `${++nth}` })))).contract
    return { entity, party, contract: contract.id, contractName: contract.name }
  }
  type Deal = Awaited<ReturnType<typeof deal>>
  /** 10 000,00 at 18 % is 11 800,00 with its VAT. */
  const invoiceBody = (of: Deal, date: string, price: string, more: object = {}) => ({ comment: "", legalEntityId: of.entity, warehouseId: "main", priceMode: "on_top", counterpartyId: of.party, contractId: of.contract, date: `${date}T10:00:00`, post: true, lines: [{ itemId: "goods", quantity: "1", price, vatRate: "18" }], ...more })
  const invoice = async (kind: "receipt" | "sale", of: Deal, date: string, price: string, more: object = {}) => good<{ document: DocumentCard }>(await call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", invoiceBody(of, date, price, more)), ctx({ kind })))).document
  const lineOf = (of: Deal, amount: string, more: { vatRate?: string; vatAmount?: string; invoice?: string } = {}) => {
    const vatRate = more.vatRate ?? "18"
    return { amount, contractId: of.contract, vatRate, vatKind: vatRate === "18" ? "vat18" : "exempt", ...(more.vatAmount ? { vatAmount: more.vatAmount } : {}), ...(more.invoice ? { repay: "document", settlementDocumentId: more.invoice } : { repay: "none" }) }
  }
  const moneyBody = (kind: MoneyKind, of: Deal, date: string, line: object, more: object = {}) => ({ legalEntityId: of.entity, ...(kind.startsWith("bank") ? { bankAccountId: `kb-${of.entity}` } : {}), operation: kind === "bank_in" ? "customer_payment" : "supplier_payment", date: `${date}T12:00:00`, counterpartyId: of.party, post: true, lines: [line], ...more })
  const paid = async (kind: MoneyKind, of: Deal, date: string, line: object, more: object = {}) => good<{ payment: PaymentCard }>(await call(create.POST(req(`${ACCOUNTING}/payments/${kind}`, "POST", moneyBody(kind, of, date, line, more)), ctx({ kind })))).payment
  const fill = async (entity: string, on: string) => good<{ rows: OffsetRow[] }>(await call(filled.GET(req(`${ACCOUNTING}/vat/fill?organization=${entity}&on=${on}`)))).rows
  const month = async (entity: string, of: string) => good<{ month: VatMonth }>(await call(vat.GET(req(`${ACCOUNTING}/vat?organization=${entity}&month=${of}`)))).month
  const moves = async (id: string) => good<{ movements: Movements }>(await call(movements.GET(req(`${ACCOUNTING}/movements?document=${id}`)))).movements
  const entries = async (id: string) => (await moves(id)).entries.map((entry) => [entry.debit.code, entry.credit.code, entry.amount])
  /** The five figures of each line, in the order of the columns. */
  const five = (lines: readonly OffsetLine[]) => lines.map((row) => [row.charged, row.chargedVat, row.paid, row.paidVat, row.amount])
  /** What a document says of the VAT: the invoice, the event, without VAT, VAT. */
  const register = async (id: string) => (await rows<{ on: string; event: string; amount: string; vat: string }>(
    `SELECT "settlementDocumentId" AS "on", event, SUM(amount)::text AS amount, SUM(vat)::text AS vat FROM erp_vat_events WHERE "documentId" = $1 GROUP BY 1, 2 HAVING SUM(amount) <> 0 OR SUM(vat) <> 0 ORDER BY 2`, id)).map((row) => [row.on, row.event, row.amount, row.vat])
  const money = async (entity: string) => Object.fromEntries((await rows<{ place: string; amount: string }>(`SELECT "bankAccountId" AS place, amount::text FROM erp_cash_balances WHERE "legalEntityId" = $1`, entity)).map((row) => [row.place.split("-")[0], row.amount]))
  const debt = async (invoiceId: string) => (await rows<{ debt: string }>(`SELECT COALESCE(SUM(amount), 0)::text AS debt FROM erp_settlements WHERE "settlementDocumentId" = $1 AND "debtKind" = 'debt'`, invoiceId))[0].debt
  const refusal = ({ status, body }: { status: number; body: { code: string; field?: string } }) => [status, body.code, body.field]
  const sendMoney = (of: Deal, date: string, line: object, more: object = {}) => call(create.POST(req(`${ACCOUNTING}/payments/bank_out`, "POST", moneyBody("bank_out", of, date, line, more)), ctx({ kind: "bank_out" })))
  /** The payment of an invoice with the tick «Списать НДС с депозитного счета». */
  const deposit = (of: Deal, date: string, amount: string, invoiceId: string, more: object = {}, line: Parameters<typeof lineOf>[2] = {}) => paid("bank_out", of, date, lineOf(of, amount, { ...line, invoice: invoiceId }), { vatFromDeposit: true, ...more })

  const offered = async (source: string) => good<{ document: WriteoffCard; choice: WriteoffChoice; toTake: string; mayWrite: boolean }>(await call(writeoffs.GET(req(`${ACCOUNTING}/vat/writeoff?source=${source}`))))
  const readOff = async (id: string) => good<{ document: WriteoffCard }>(await call(one.GET(req(`${ACCOUNTING}/vat/writeoff/${id}`), ctx({ id })))).document
  const bodyOf = (card: WriteoffCard, more: object = {}) => ({ sourceId: card.source.id, date: card.date, vatInCost: card.vatInCost, costAccount: card.costAccount || null, articleId: card.articleId || null, lines: card.lines, post: true, ...more })
  const sendOff = (card: WriteoffCard, more: object = {}) => call(writeoffs.POST(req(`${ACCOUNTING}/vat/writeoff`, "POST", bodyOf(card, more))))
  const written = async (card: WriteoffCard, more: object = {}) => good<{ document: WriteoffCard }>(await sendOff(card, more)).document
  const change = (card: WriteoffCard, more: object = {}) => call(one.PATCH(req(`${ACCOUNTING}/vat/writeoff/${card.id}`, "PATCH", { ...bodyOf(card), updatedAt: card.updatedAt, ...more }), ctx({ id: card.id! })))
  const act = (id: string, action: string) => call(press.POST(req(`${ACCOUNTING}/vat/writeoff/${id}/state`, "POST", { action }), ctx({ id })))
  const count = async (kind: string, entity: string) => Number((await rows<{ n: string }>(`SELECT COUNT(*)::text AS n FROM erp_documents WHERE kind = $1 AND "legalEntityId" = $2`, kind, entity))[0].n)
  const place = async () => { const entity = await firm(); return { entity, of: await deal(entity, "supplier") } }
  const row = (one: WriteoffLine) => [one.itemKind, one.vatAccount, one.amount, one.vatRate, one.vat, one.paidOn]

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
    unpostDocument = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    linkedTo = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/linked/route")
    create = await import("@/app/api/v1/accounting/payments/[kind]/route")
    payment = await import("@/app/api/v1/accounting/payments/[kind]/[id]/route")
    pressMoney = await import("@/app/api/v1/accounting/payments/[kind]/[id]/state/route")
    journal = await import("@/app/api/v1/accounting/money/[journal]/route")
    statementLine = await import("@/app/api/v1/accounting/statements/lines/[id]/route")
    operations = await import("@/app/api/v1/accounting/operations/route")
    movements = await import("@/app/api/v1/accounting/movements/route")
    vat = await import("@/app/api/v1/accounting/vat/route")
    filled = await import("@/app/api/v1/accounting/vat/fill/route")
    writeoffs = await import("@/app/api/v1/accounting/vat/writeoff/route")
    one = await import("@/app/api/v1/accounting/vat/writeoff/[id]/route")
    press = await import("@/app/api/v1/accounting/vat/writeoff/[id]/state/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, accounting: true, warehouse: true, contracts: true } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of ["storekeeper", "viewer", "accountant", "chief"]) await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-ld", shortName: "Başqa", name: "Başqa MMC", prefix: "BS" } })
      await prisma.product.create({ data: { organizationId: ORG, id: "goods", name: "Qəhvə", unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "parts", name: "Ehtiyat hissəsi", unit: "ədəd", erpKind: "materials", price: 10 } })
      await prisma.product.create({ data: { organizationId: ORG, id: "repair", name: "Təmir", unit: "ədəd", erpKind: "services", price: 10 } })
      await (await import("@/lib/erp/chart-store")).ensureChart(ORG)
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

  it("u3-D-30: the three ticks are of «Списание с расчетного счета» alone; in another kind of payment the deposit account keeps its money", async () => {
    as("accountant")
    const { entity, of } = await place()
    const card = await paid("bank_out", of, "2026-04-20", { ...lineOf(of, "118"), repay: "none" }, { vatFromDeposit: true, vatPayment: true, vatDue: true })
    expect([card.vatFromDeposit, card.vatPayment, card.vatDue, card.otherBankAccountId]).toEqual([true, true, true, `vat-${entity}`])
    // The cash desk has none of them, whatever is sent to it.
    const cash = await paid("cash_out", of, "2026-04-20", { ...lineOf(of, "118"), repay: "none" }, { vatFromDeposit: true, vatPayment: true, vatDue: true })
    expect([cash.vatFromDeposit, cash.vatPayment, cash.vatDue, (await entries(cash.id)).map((one) => one[1])]).toEqual([false, false, false, ["221.01"]])
    // A tax is not a supplier's payment: the tick divides nothing.
    const before = await money(entity)
    const tax = await paid("bank_out", of, "2026-04-21", {}, { operation: "tax", amount: "100", costAccount: "521.02", vatFromDeposit: true, lines: [], counterpartyId: null })
    expect([(await entries(tax.id)).map((one) => one[1]), (await money(entity)).vat]).toEqual([["223.01"], before.vat])
  })

  it("u3-D-31v: an invoice paid by one payment of 11 800,00 — 10 000,00 from the bank account, 1 800,00 from the deposit one", async () => {
    as("accountant")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-04-14", "10000")
    const card = await deposit(of, "2026-04-15", "11800", paper.id)
    // The program puts the only deposit account by itself.
    expect([card.otherBankAccountId, card.amount, card.lines[0].vatAmount]).toEqual([`vat-${entity}`, "11800.00", "1800.00"])
    expect(await entries(card.id)).toEqual([["531.01", "223.01", "10000.00"], ["531.01", "224.04.1", "1800.00"]])
    expect([await register(card.id), await money(entity), Number(await debt(paper.id))]).toEqual([[[paper.id, "paid", "10000.00", "1800.00"], [paper.id, "settled", "10000.00", "1800.00"]], { kb: "-10000.00", vat: "-1800.00" }, 0])
    // «ДтКт»: both entries are of the one invoice and of the article of a supplier's payment; the account of the second is the deposit one.
    const told = (await moves(card.id)).entries.map((entry) => Object.fromEntries(entry.credit.about.map((value) => [value.kind, value.text])))
    expect([told[0].cashFlowItems === told[1].cashFlowItems, told[0].bankAccounts === told[1].bankAccounts]).toEqual([true, false])
    // The month takes the whole VAT: where the money left from says nothing to it.
    expect(five(await fill(entity, "2026-04-30"))).toEqual([["10000.00", "1800.00", "10000.00", "1800.00", "1800.00"]])
    // «НДС к начислению» of a payment to a supplier writes nothing of the VAT.
    const next = await invoice("receipt", of, "2026-04-16", "10000")
    expect(await entries((await paid("bank_out", of, "2026-04-17", lineOf(of, "11800", { invoice: next.id }), { vatDue: true })).id)).toEqual([["531.01", "223.01", "11800.00"]])
  })

  it("u3-D-31b: 18/118 of the sum leaves the deposit account — neither «Сумма НДС» nor «Это оплата НДС» nor the rate changes it", async () => {
    as("accountant")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-04-14", "10000")
    const cost = await paid("bank_out", of, "2026-04-15", lineOf(of, "10000", { invoice: paper.id, vatRate: "none" }))
    expect([await entries(cost.id), await register(cost.id)]).toEqual([[["531.01", "223.01", "10000.00"]], [[paper.id, "paid", "10000.00", "0.00"], [paper.id, "settled", "10000.00", "0.00"]]])
    const tax = await deposit(of, "2026-04-15", "1800", paper.id, { vatPayment: true }, { vatAmount: "1800" })
    expect([tax.lines[0].vatAmount, await entries(tax.id)]).toEqual(["1800.00", [["531.01", "223.01", "1525.42"], ["531.01", "224.04.1", "274.58"]]])
    expect([await money(entity), Number(await debt(paper.id))]).toEqual([{ kb: "-11525.42", vat: "-274.58" }, 0])
    // The offset gets 274,58 of the 1 800,00, as in the program.
    expect(five(await fill(entity, "2026-04-30"))).toEqual([["10000.00", "1800.00", "11525.42", "274.58", "274.58"]])
    // Without VAT the tick takes its 18/118 all the same; a kopeck of the division stays with the bank account.
    const other = await invoice("receipt", of, "2026-04-18", "1000")
    expect(await entries((await deposit(of, "2026-04-19", "100", other.id, {}, { vatRate: "none" })).id)).toEqual([["531.01", "223.01", "84.75"], ["531.01", "224.04.1", "15.25"]])
    // Two invoices and an advance: each has its own share, together they are the shares of the lines.
    const [a, b] = [await invoice("receipt", of, "2026-04-20", "100"), await invoice("receipt", of, "2026-04-20", "50")]
    const card = good<{ payment: PaymentCard }>(await sendMoney(of, "2026-04-21", {}, { vatFromDeposit: true, lines: [lineOf(of, "118", { invoice: a.id }), lineOf(of, "100", { invoice: b.id })] })).payment
    const said = await entries(card.id)
    const sum = (code: string) => said.filter((one) => one[1] === code).reduce((all, one) => all + Math.round(Number(one[2]) * 100), 0) / 100
    expect([sum("224.04.1"), sum("223.01"), said.filter((one) => one[0] === "243.01").map((one) => one[1]).sort()]).toEqual([33.25, 184.75, ["223.01", "224.04.1"]])
  })

  it("u3-D-31: with «Это оплата НДС» the whole payment is VAT in the settlements with the supplier; the offset does not hear of it", async () => {
    as("accountant")
    const { of } = await place(), paper = await invoice("receipt", of, "2026-04-14", "10000")
    await paid("bank_out", of, "2026-04-15", lineOf(of, "10000", { invoice: paper.id, vatRate: "none" }))
    const tax = await deposit(of, "2026-04-15", "1800", paper.id, { vatPayment: true })
    expect(await register(tax.id)).toEqual([[paper.id, "paid", "1525.42", "274.58"], [paper.id, "settled", "0.00", "1800.00"]])
    // The switch alone divides nothing between the accounts.
    const next = await invoice("receipt", of, "2026-04-16", "10000")
    const plain = await paid("bank_out", of, "2026-04-17", lineOf(of, "1800", { invoice: next.id }), { vatPayment: true })
    expect([await entries(plain.id), await register(plain.id)]).toEqual([[["531.01", "223.01", "1800.00"]], [[next.id, "paid", "1525.42", "274.58"], [next.id, "settled", "0.00", "1800.00"]]])
  })

  it("u3-D-31: which deposit account it is — the only one by itself, of two a person says, of none the payment waits", async () => {
    as("accountant")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-04-14", "10000")
    const line = lineOf(of, "118", { invoice: paper.id })
    await rls.runWithRlsBypass(() => prisma.bankAccount.create({ data: { organizationId: ORG, id: `vat2-${entity}`, legalEntityId: entity, accountKind: "vat_deposit", accountName: "vat2", bankName: "Bank", accountNumber: `AZ00vat2${entity}`, currency: "AZN" } }))
    expect(refusal(await sendMoney(of, "2026-04-15", line, { vatFromDeposit: true }))).toEqual([400, "PAYMENT_FIELD", "otherBankAccountId"])
    expect(refusal(await sendMoney(of, "2026-04-15", line, { vatFromDeposit: true, otherBankAccountId: `kb-${entity}` }))[1]).toBe("BANK_ACCOUNT_NOT_FOUND")
    const chosen = good<{ payment: PaymentCard }>(await sendMoney(of, "2026-04-15", line, { vatFromDeposit: true, otherBankAccountId: `vat2-${entity}` })).payment
    expect([chosen.otherBankAccountId, await money(entity)]).toEqual([`vat2-${entity}`, { kb: "-100.00", vat2: "-18.00" }])
    // An organization without one is asked for it, and nothing is written.
    const bare = await place()
    await rls.runWithRlsBypass(() => prisma.bankAccount.deleteMany({ where: { organizationId: ORG, id: `vat-${bare.entity}` } }))
    const theirs = await invoice("receipt", bare.of, "2026-04-14", "10000")
    expect([refusal(await sendMoney(bare.of, "2026-04-15", lineOf(bare.of, "118", { invoice: theirs.id }), { vatFromDeposit: true })), await money(bare.entity)]).toEqual([[400, "PAYMENT_FIELD", "otherBankAccountId"], {}])
  })

  it("u3-D-31: the payment stands in both accounts of the journal by its part, in both statements by its line, and leaves both when it is taken back", async () => {
    as("accountant")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-04-14", "10000")
    const card = await deposit(of, "2026-04-15", "11800", paper.id)
    const seen = async (account = "") => good<{ rows: { id: string; amount: string; whole?: string }[] }>(await call(journal.GET(req(`${ACCOUNTING}/money/bank?organization=${entity}${account ? `&account=${account}` : ""}`), ctx({ journal: "bank" })))).rows.map((one) => [one.id, one.amount, one.whole])
    expect([await seen(`kb-${entity}`), await seen(`vat-${entity}`), await seen()]).toEqual([[[card.id, "10000.00", "11800.00"]], [[card.id, "1800.00", "11800.00"]], [[card.id, "11800.00", undefined]]])
    // The bank tells of it twice: once in the statement of each account. Both lines are the one payment.
    const booked = new Date("2026-04-15T00:00:00Z")
    await rls.runWithRlsBypass(async () => {
      for (const [account, amount] of [[`kb-${entity}`, "10000"], [`vat-${entity}`, "1800"]]) {
        await prisma.bankStatement.create({ data: { organizationId: ORG, id: `st-${account}`, bankAccountId: account, fileName: "x", fileKey: `x-${account}`, format: "table", currency: "AZN", lineCount: 1, addedCount: 1, periodFrom: booked, periodTo: booked } })
        await prisma.bankStatementLine.create({ data: { organizationId: ORG, id: `ln-${account}`, statementId: `st-${account}`, bankAccountId: account, bookedAt: booked, direction: "out", amount, currency: "AZN", lineKey: `k-${account}` } })
      }
    })
    const tie = (account: string) => call(statementLine.PATCH(req(`${ACCOUNTING}/statements/lines/ln-${account}`, "PATCH", { payment: card.id }), ctx({ id: `ln-${account}` })))
    good(await tie(`kb-${entity}`))
    good(await tie(`vat-${entity}`))
    expect((await tie(`vat-${entity}`)).status).toBe(409)
    const read = async () => good<{ payment: PaymentCard }>(await call(payment.GET(req(`${ACCOUNTING}/payments/bank_out/${card.id}`), ctx({ kind: "bank_out", id: card.id })))).payment
    expect(await read()).toMatchObject({ statementLineId: `ln-kb-${entity}`, depositLineId: `ln-vat-${entity}` })
    // Another sum is another movement of both accounts: both lines wait again.
    const again = good<{ payment: PaymentCard }>(await call(payment.PATCH(req(`${ACCOUNTING}/payments/bank_out/${card.id}`, "PATCH", { ...moneyBody("bank_out", of, "2026-04-15", lineOf(of, "5900", { invoice: paper.id }), { vatFromDeposit: true, otherBankAccountId: `vat-${entity}` }), updatedAt: (await read()).updatedAt }), ctx({ kind: "bank_out", id: card.id })))).payment
    expect([again.statementLineId, again.depositLineId, await entries(card.id), await money(entity)]).toEqual([null, null, [["531.01", "223.01", "5000.00"], ["531.01", "224.04.1", "900.00"]], { kb: "-5000.00", vat: "-900.00" }])
    // «Сторно документа» and «Отменить проведение» give both accounts their money back.
    const storno = good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: "2026-04-20T12:00:00", reversedId: card.id })))).operation
    expect([await entries(storno.id), await money(entity)]).toEqual([[["531.01", "223.01", "-5000.00"], ["531.01", "224.04.1", "-900.00"]], { kb: "0.00", vat: "0.00" }])
    const other = await deposit(of, "2026-04-22", "1180", paper.id)
    good(await call(pressMoney.POST(req(`${ACCOUNTING}/payments/bank_out/${other.id}/state`, "POST", { action: "unpost" }), ctx({ kind: "bank_out", id: other.id }))))
    expect([await register(other.id), await money(entity)]).toEqual([[], { kb: "0.00", vat: "0.00" }])
  })

  it("u3-D-31a: a buyer's 1 180,00 comes to two accounts — 1 000,00 to the bank account, its VAT of 180,00 to the deposit one", async () => {
    as("accountant")
    const entity = await firm(), of = await deal(entity, "customer", "LD Alıcı MMC")
    await invoice("receipt", await deal(entity, "supplier"), "2026-03-01", "100", { lines: [{ itemId: "goods", quantity: "10", price: "100", vatRate: "18" }] })
    const sold = (date: string, price: string) => invoice("sale", of, date, price)
    const paper = await sold("2026-03-08", "1000")
    const body = (amount: string, date: string, more: object = {}, line: Parameters<typeof lineOf>[2] = {}) => paid("bank_in", of, date, lineOf(of, amount, { invoice: paper.id, ...line }), { vatFromDeposit: true, ...more })
    const card = await body("1180", "2026-03-09")
    expect([card.otherBankAccountId, await entries(card.id), await register(card.id), await money(entity), Number(await debt(paper.id))]).toEqual([`vat-${entity}`, [["223.01", "211.01", "1000.00"], ["224.04.1", "211.01", "180.00"]], [[paper.id, "paid", "1000.00", "180.00"]], { kb: "1000.00", vat: "180.00" }, 0])
    // The tick changes nothing of the budget: that is «НДС к начислению» (rule D-16a). «Сумма НДС» as it stands in the payment is what comes to the deposit account.
    const next = await sold("2026-03-10", "1000")
    const due = await body("1180", "2026-03-11", { vatDue: true }, { invoice: next.id, vatAmount: "100" })
    const said = await entries(due.id)
    expect([said.slice(0, 2), said.some((one) => one[1] === "521.02")]).toEqual([[["223.01", "211.01", "1080.00"], ["224.04.1", "211.01", "100.00"]], true])
    // Money of a payment without VAT comes to one account, an advance to both.
    const plain = await paid("bank_in", of, "2026-03-12", lineOf(of, "50", { vatRate: "none" }), { vatFromDeposit: true })
    const advance = await paid("bank_in", of, "2026-03-12", lineOf(of, "118"), { vatFromDeposit: true })
    expect([(await entries(plain.id)).map((one) => [one[0], one[2]]), (await entries(advance.id)).map((one) => [one[0], one[2]]), await money(entity)]).toEqual([[["223.01", "50.00"]], [["223.01", "100.00"], ["224.04.1", "18.00"]], { kb: "2230.00", vat: "298.00" }])
    // The journal of each account shows its part, and the statement of each has its line of the one payment.
    const seen = async (account: string) => good<{ rows: { id: string; amount: string; whole?: string }[] }>(await call(journal.GET(req(`${ACCOUNTING}/money/bank?organization=${entity}&account=${account}`), ctx({ journal: "bank" })))).rows.find((one) => one.id === card.id)
    expect([(await seen(`kb-${entity}`))?.amount, (await seen(`vat-${entity}`))?.amount]).toEqual(["1000.00", "180.00"])
    const booked = new Date("2026-03-09T00:00:00Z"), account = `vat-${entity}`
    await rls.runWithRlsBypass(async () => {
      await prisma.bankStatement.create({ data: { organizationId: ORG, id: `st-${account}`, bankAccountId: account, fileName: "x", fileKey: `x-${account}`, format: "table", currency: "AZN", lineCount: 1, addedCount: 1, periodFrom: booked, periodTo: booked } })
      await prisma.bankStatementLine.create({ data: { organizationId: ORG, id: `ln-${account}`, statementId: `st-${account}`, bankAccountId: account, bookedAt: booked, direction: "in", amount: "180", currency: "AZN", lineKey: `k-${account}` } })
    })
    good(await call(statementLine.PATCH(req(`${ACCOUNTING}/statements/lines/ln-${account}`, "PATCH", { payment: card.id }), ctx({ id: `ln-${account}` }))))
    expect(good<{ payment: PaymentCard }>(await call(payment.GET(req(`${ACCOUNTING}/payments/bank_in/${card.id}`), ctx({ kind: "bank_in", id: card.id })))).payment).toMatchObject({ statementLineId: null, depositLineId: `ln-${account}` })
    const storno = good<{ operation: { id: string } }>(await call(operations.POST(req(`${ACCOUNTING}/operations`, "POST", { legalEntityId: entity, date: "2026-03-20T12:00:00", reversedId: card.id })))).operation
    expect([await entries(storno.id), await money(entity)]).toEqual([[["223.01", "211.01", "-1000.00"], ["224.04.1", "211.01", "-180.00"]], { kb: "1230.00", vat: "118.00" }])
  })

  it("u3-P-13: «Списание НДС» is made from a receipt by the accountant's decision; the program writes none by itself, and what is written off no month takes", async () => {
    as("chief")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-11-12", "10000")
    const waits = async () => { const { total, count: invoices } = (await month(entity, "2026-11")).waits; return [total, invoices] }
    expect([await waits(), await count("vat_writeoff", entity)]).toEqual([["1800.00", 1], 0])
    // Opened, it writes nothing yet.
    const { document: card } = await offered(paper.id)
    expect([card.id, card.source.id, card.source.debt, await count("vat_writeoff", entity)]).toEqual([null, paper.id, "11800.00", 0])
    const done = await written(card, { date: "2026-11-26T12:00:00" })
    expect([done.state, await waits(), (await month(entity, "2026-11")).off.map((one) => [one.id, one.vat])]).toEqual(["posted", ["0.00", 0], [[done.id, "1800.00"]]])
    // Paid afterwards, the invoice is not taken by the offset; the debt was not touched.
    expect(Number(await debt(paper.id))).toBe(11800)
    await paid("bank_out", of, "2026-11-27", lineOf(of, "11800", { invoice: paper.id }))
    expect(await fill(entity, "2026-11-30")).toEqual([])
    // Taken back, it is taken again; posted, it is not.
    good(await act(done.id!, "unpost"))
    expect(five(await fill(entity, "2026-11-30"))).toEqual([["10000.00", "1800.00", "10000.00", "1800.00", "1800.00"]])
    good(await act(done.id!, "post"))
    expect(await fill(entity, "2026-11-30")).toEqual([])
    // It is seen from the receipt; an invoice taken back is not written off.
    const seen = good<{ linked: LinkedDocument[] }>(await call(linkedTo.GET(req(`${WAREHOUSE}/documents/receipt/${paper.id}/linked`), ctx({ kind: "receipt", id: paper.id })))).linked
    expect(seen.filter((one) => one.kind === "vat_writeoff").map((one) => [one.id, one.total])).toEqual([[done.id, "1800.00"]])
    const next = await invoice("receipt", of, "2026-11-14", "100")
    good(await call(unpostDocument.POST(req(`${WAREHOUSE}/documents/receipt/${next.id}/unpost`, "POST", {}), ctx({ kind: "receipt", id: next.id }))))
    expect((await call(writeoffs.GET(req(`${ACCOUNTING}/vat/writeoff?source=${next.id}`)))).body.code).toBe("SOURCE_NOT_POSTED")
  })

  it("u3-P-14: the table of the document — the supplier, the receipt, the kind of value, the account, the sum, the rate, the VAT, the day it was paid; its total and number", async () => {
    as("chief")
    const { of } = await place()
    const mixed = await invoice("receipt", of, "2026-11-12", "10000", { lines: [{ itemId: "goods", quantity: "1", price: "1000", vatRate: "18" }, { itemId: "parts", quantity: "1", price: "500", vatRate: "18" }, { itemId: "goods", quantity: "1", price: "200", vatRate: "0" }] })
    const { document: card, choice } = await offered(mixed.id)
    // A row by the kind of value, each on the account its VAT waits on; without VAT there is nothing to write off.
    expect([card.lines.map(row), card.total, card.source.counterpartyName, card.source.number]).toEqual([[["goods", "241.03", "1000.00", "18", "180.00", ""], ["materials", "241.03", "500.00", "18", "90.00", ""]], "270.00", "LD Təchizatçı MMC", mixed.number])
    // An act of services: its VAT waits on 241.04 and goes to the expense the service was taken for.
    const services = await invoice("receipt", of, "2026-11-13", "500", { operation: "services", warehouseId: null, lines: [{ itemId: "repair", quantity: "1", price: "500", vatRate: "18", costAccount: "721.05" }] })
    const repaired = await written((await offered(services.id)).document, { date: "2026-11-25T12:00:00" })
    expect([repaired.lines.map(row), await entries(repaired.id!)]).toEqual([[["services", "241.04", "500.00", "18", "90.00", ""]], [["721.05", "241.04", "90.00"]]])
    // The class 241 is not chosen, only the accounts under it.
    expect([choice.vat.some((one) => one.code === "241"), choice.vat.every((one) => one.code.startsWith("241.")), choice.vat.some((one) => one.code === "241.03")]).toEqual([false, true, true])
    const done = await written(card, { date: "2026-11-26T12:00:00" })
    expect([done.number, done.total, (await entries(done.id!)).sort()]).toEqual(["L300-000002", "270.00", [["201.01", "241.03", "90.00"], ["205.01", "241.03", "180.00"]]])
    // A person changes the row; what is left of the VAT is offered by the next document, with the day the invoice was paid.
    await paid("bank_out", of, "2026-11-27", lineOf(of, "1970", { invoice: mixed.id }))
    const half = good<{ document: WriteoffCard }>(await change(await readOff(done.id!), { lines: [{ ...card.lines[0], amount: "500", vat: "90" }], date: "2026-11-28T12:00:00" })).document
    expect([half.total, half.number, half.source.left, half.source.paidOn]).toEqual(["90.00", "L300-000002", "270.00", "2026-11-27"])
    expect((await offered(mixed.id)).document.lines.map((one) => [one.vat, one.paidOn])).toEqual([["120.00", "2026-11-27"], ["60.00", "2026-11-27"]])
    expect((await change({ ...half, updatedAt: "2026-01-01T00:00:00.000Z" })).body.code).toBe("DOCUMENT_STALE")
  })

  it("u3-P-14a: Дт 205.01 Кт 241.03 1 800,00 by itself, as the rules of accounts have it; Дт 731.10 with its article when a person says so; the accountant puts another account of the sections 1, 2 and 7", async () => {
    as("chief")
    const { of } = await place(), paper = await invoice("receipt", of, "2026-11-12", "10000")
    const { document: card, choice } = await offered(paper.id)
    expect([card.lines.map(row), card.vatInCost, card.costAccount, choice.usual.account, choice.articles.otherIncomeExpenses.find((one) => one.id === choice.usual.articleId)?.name]).toEqual([[["goods", "241.03", "10000.00", "18", "1800.00", ""]], true, "", "731.10", "Təyin edilmiş ƏDV-nin digər xərclərə yazılması"])
    const first = await written(card, { date: "2026-11-26T12:00:00" })
    expect([await entries(first.id!), await register(first.id!)]).toEqual([[["205.01", "241.03", "1800.00"]], [[paper.id, "written", "10000.00", "1800.00"]]])
    // The program before writes it to the costs: a person may still say so, and the price of the goods is what it was.
    const usual = { vatInCost: false, costAccount: choice.usual.account, articleId: choice.usual.articleId }
    const done = good<{ document: WriteoffCard }>(await change(await readOff(first.id!), usual)).document
    const told = await moves(done.id!)
    expect([told.entries.length, told.entries.map((entry) => [entry.kind, entry.debit.code, entry.credit.code, entry.amount])]).toEqual([1, [["vat.writeoff", "731.10", "241.03", "1800.00"]]])
    expect([told.entries[0].debit.about.map((one) => one.text), await register(done.id!)]).toEqual([["Təyin edilmiş ƏDV-nin digər xərclərə yazılması"], [[paper.id, "written", "10000.00", "1800.00"]]])
    // Where else it may go, and where it may not.
    expect([["721.05", true], ["205.01", true], ["111.01", true], ["531.01", false], ["601.01.1", false], ["241.03", false], ["721", false]].map(([code]) => choice.costs.some((one) => one.code === code))).toEqual([true, true, true, false, false, false, false])
    const cost = good<{ document: WriteoffCard }>(await change(await readOff(done.id!), { costAccount: "721.05", articleId: null })).document
    expect([cost.costAccount, await entries(done.id!)]).toEqual(["721.05", [["721.05", "241.03", "1800.00"]]])
    for (const wrong of ["531.01", "241.03", "721"]) expect((await change(await readOff(done.id!), { costAccount: wrong })).body.code, wrong).toBe("ACCOUNT_NOT_IN_LIST")
    // Without an account it is kept as a draft and not posted.
    const second = await invoice("receipt", of, "2026-11-13", "100")
    const fresh = (await offered(second.id)).document
    expect(refusal(await sendOff(fresh, { vatInCost: false, costAccount: null, articleId: null }))).toEqual([400, "REQUIRED", "costAccount"])
    expect((await written(fresh, { vatInCost: false, costAccount: null, articleId: null, post: false })).state).toBe("draft")
  })

  it("one press makes one document, the marks are as everywhere, and it is of its organization and of who keeps the books", async () => {
    as("chief")
    const { entity, of } = await place(), paper = await invoice("receipt", of, "2026-11-12", "10000")
    const { document: card } = await offered(paper.id), key = `one-press-${entity}`
    const both = await Promise.all([sendOff(card, { key }), sendOff(card, { key })])
    expect([both.map((one) => one.status), new Set(both.map((one) => one.body.data.document.id)).size, await count("vat_writeoff", entity)]).toEqual([[201, 201], 1, 1])
    const id = both[0].body.data.document.id as string
    const state = async (action: string) => good<{ document: WriteoffCard }>(await act(id, action)).document.state
    expect([await state("mark"), await register(id), await state("unmark"), await state("post")]).toEqual(["marked", [], "draft", "posted"])
    as("viewer")
    expect([(await offered(paper.id)).mayWrite, (await sendOff(card)).status, (await act(id, "unpost")).status]).toEqual([false, 403, 403])
    as("storekeeper")
    expect((await call(writeoffs.GET(req(`${ACCOUNTING}/vat/writeoff?source=${paper.id}`)))).status).toBe(403)
    as("admin", OTHER)
    expect([(await call(one.GET(req(`${ACCOUNTING}/vat/writeoff/${id}`), ctx({ id })))).status, (await call(writeoffs.GET(req(`${ACCOUNTING}/vat/writeoff?source=${paper.id}`)))).status, (await sendOff(card)).status]).toEqual([404, 404, 404])
  })
})

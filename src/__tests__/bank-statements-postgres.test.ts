/**
 * The bank's statement on a real Postgres (owner 2026-12-15, «Да, начни»): the real routes under the real requireAuth,
 * the application connected as a role without BYPASSRLS, the new tables as the migration makes them (its checks, its
 * trigger and its policies); only the browser session is stood in.
 *
 *  - A statement uploaded twice, or one of overlapping days, adds each movement once; another account's is refused.
 *  - A line confirmed as an invoice's or a bill's payment records it on the bank's day; an approved order is carried out.
 *  - A payment recorded by hand is linked, not recorded twice — and when it is deleted, its line is to be looked at again.
 *  - Undo takes back exactly what the line did. Two people pressing at once decide once.
 *  - The overview's money on the accounts is the latest closing balance; a named line is money in or out, a transfer
 *    between own accounts is not.
 *  - «Bank» lists every movement once: a line nobody answered is money, a payment written down by hand that the line most
 *    likely is stands for both, one the statement does not have is «missing». What the same movement was called before is
 *    offered. The person who answered takes it back within ten minutes, anybody else's — the administrator.
 *  - Another organization sees and decides nothing; the file is sealed on disk, and given back as it came.
 *
 * Set FINANCE_OPEN_ITEMS_TEST_DATABASE_URL to an admin connection (docker run --rm -e POSTGRES_PASSWORD=postgres -p
 * 127.0.0.1:55578:5432 postgres:16). CI runs it in «Finance open items database gate», where a missing URL is a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") {
  throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `bank_statements_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "bank-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/finance/telegram-notify", async (importOriginal) => ({ ...(await importOriginal<object>()), notifyBillPaymentRecorded: vi.fn(), notifyPaymentOrderExecuted: vi.fn() }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const nodePath = await import("node:path")
  return { ...(await importOriginal<typeof import("@/lib/runtime-paths")>()), runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-bank"
const OTHER = "org-bank-other"
const OURS = "AZ21NABZ00000000137010001944"
const THEIRS = "AZ77AIIB33070019440100111111"
const RLS_TABLES = ["invoices", "invoice_payments", "bills", "bill_payments", "payment_orders", "payment_registry_entries", "companies", "audit_logs", "bank_accounts"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "bank-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** An MT940 file of our account: the opening, the movements as «day, C/D, sum, reference, text», the closing. */
const mt940 = (opening: string, moves: Array<[string, "C" | "D", string, string, string]>, closing: string, account = OURS) => [
  ":20:STMT", `:25:${account}`, ":28C:1/1", `:60F:C${moves[0]?.[0] ?? "261201"}AZN${opening}`,
  ...moves.flatMap(([day, side, sum, reference, text]) => [`:61:${day}${day.slice(2)}${side}${sum}NTRF${reference}`, `:86:${text}`]),
  `:62F:C${moves.at(-1)?.[0] ?? "261201"}AZN${closing}`, "-",
].join("\r\n")

;(scratch ? describe : describe.skip)("bank statements on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let bank!: typeof import("@/app/api/finance/bank/route")
  let statements!: typeof import("@/app/api/finance/bank/statements/route")
  let statement!: typeof import("@/app/api/finance/bank/statements/[id]/route")
  let line!: typeof import("@/app/api/finance/bank/lines/[id]/route")
  let sure!: typeof import("@/app/api/finance/bank/lines/sure/route")
  let choices!: typeof import("@/app/api/finance/bank/lines/[id]/choices/route")
  let invoicePayment!: typeof import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
  let overview!: typeof import("@/lib/finance/overview-store")
  let ownUndo!: typeof import("@/app/api/finance/bank/lines/[id]/undo/route")
  let file!: typeof import("@/app/api/finance/bank/statements/[id]/export/route")
  let money!: typeof import("@/app/api/finance/money/route")
  let rls!: typeof import("@/lib/rls-context")
  let createdDb = false
  let createdRole = false

  const as = (role: string, organizationId = ORG) => {
    session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  const read = async (answer: Response | Promise<Response>): Promise<{ status: number; data: Json; code?: string }> => {
    const response = await answer
    const body = await response.json()
    return { status: response.status, data: body.data, code: body.code }
  }
  const upload = (account: string, name: string, text: string | Buffer, columns?: Json) => {
    const form = new FormData()
    form.append("bankAccountId", account)
    form.append("file", new File([new Uint8Array(Buffer.from(text))], name))
    if (columns) form.append("columns", JSON.stringify(columns))
    return read(statements.POST(req("/api/finance/bank/statements", "POST", form)))
  }
  const view = async (which = "todo", account?: string) => (await read(bank.GET(req(`/api/finance/bank?view=${which}${account ? `&account=${account}` : ""}`)))).data
  const lineWith = async (purpose: string, which = "todo") => (await view(which)).lines.find((one: Json) => one.purpose?.includes(purpose))
  const decide = (id: string, decision: Json) => read(line.POST(req(`/api/finance/bank/lines/${id}`, "POST", decision), p({ id })))
  const undo = (id: string) => read(line.DELETE(req(`/api/finance/bank/lines/${id}`, "DELETE"), p({ id })))
  const inOrg = <T,>(fn: () => Promise<T>) => bypass(fn) as Promise<T>

  let account = ""
  let dollars = ""
  beforeAll(async () => {
    uploads.root = mkdtempSync(path.join(tmpdir(), "bank-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'bank-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // As production has it before the migration: no statement tables, no column for the columns.
    // «ƏDV» payments point at a statement line (a later migration): out of the way before the table is made anew.
    sql(scratch!.adminDb, `DROP TABLE "vat_payments"; DROP TABLE "bank_statement_lines"; DROP TABLE "bank_statements"; DROP TABLE "expense_answers"; ALTER TABLE "bank_accounts" DROP COLUMN "statementColumns";`)
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270221090000_bank_statements/migration.sql"), "utf8"))
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270409090000_expense_answers/migration.sql"), "utf8"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    bypass = rls.runWithRlsBypass
    bank = await import("@/app/api/finance/bank/route")
    statements = await import("@/app/api/finance/bank/statements/route")
    statement = await import("@/app/api/finance/bank/statements/[id]/route")
    line = await import("@/app/api/finance/bank/lines/[id]/route")
    sure = await import("@/app/api/finance/bank/lines/sure/route")
    choices = await import("@/app/api/finance/bank/lines/[id]/choices/route")
    invoicePayment = await import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
    overview = await import("@/lib/finance/overview-store")
    ownUndo = await import("@/app/api/finance/bank/lines/[id]/undo/route")
    file = await import("@/app/api/finance/bank/statements/[id]/export/route")
    money = await import("@/app/api/finance/money/route")
    await inOrg(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: false, finance: true }, settings: { invoice: { defaultCurrency: "AZN" } } } })
      }
      account = (await prisma.bankAccount.create({ data: { organizationId: ORG, accountName: "Əsas hesab", bankName: "Bank", accountNumber: OURS, currency: "AZN", isDefault: true } })).id
      dollars = (await prisma.bankAccount.create({ data: { organizationId: ORG, accountName: "Dollar", bankName: "Bank", accountNumber: "AZ55NABZ00000000137010009999", currency: "USD" } })).id
      await prisma.company.createMany({ data: [
        { id: "c-numune", organizationId: ORG, name: "«Nümunə» MMC", voen: "1234567890" },
        { id: "c-azercell", organizationId: ORG, name: "Azercell Telekom MMC", bankAccount: THEIRS, category: "supplier" },
      ] })
      await prisma.invoice.createMany({ data: [
        { id: "inv-12", organizationId: ORG, invoiceNumber: "INV-2026-00012", title: "Xidmət", status: "sent", totalAmount: 1500, balanceDue: 1500, currency: "AZN", companyId: "c-numune", recipientName: "Nümunə MMC", issueDate: new Date("2026-11-20") },
        { id: "inv-13", organizationId: ORG, invoiceNumber: "INV-2026-00013", title: "Xidmət", status: "sent", totalAmount: 800, balanceDue: 800, currency: "AZN", companyId: "c-numune", recipientName: "Nümunə MMC", issueDate: new Date("2026-11-20") },
      ] })
      await prisma.bill.createMany({ data: [
        { id: "bill-77", organizationId: ORG, billNumber: "AZ-77", vendorName: "Azercell Telekom MMC", vendorId: "c-azercell", title: "Rabitə", status: "pending", totalAmount: 497.5, balanceDue: 497.5, currency: "AZN", issueDate: new Date("2026-11-25") },
        { id: "bill-ofis", organizationId: ORG, billNumber: "K-12", vendorName: "Ofis MMC", title: "İcarə", status: "pending", totalAmount: 2000, balanceDue: 2000, currency: "AZN", issueDate: new Date("2026-11-25") },
      ] })
      await prisma.paymentOrder.create({ data: { id: "po-1", organizationId: ORG, orderNumber: "PO-2026-001", counterpartyName: "Ofis MMC", billId: "bill-ofis", amount: 2000, currency: "AZN", purpose: "İcarə dekabr", status: "approved" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    if (uploads.root) rmSync(uploads.root, { recursive: true, force: true })
  }, 60_000)

  beforeEach(() => as("manager"))

  const DECEMBER = mt940("10000,00", [
    ["261202", "C", "1500,00", "B1", `/NAME/Nümunə MMC/REMI/INV-2026-00012 üzrə ödəniş VÖEN 1234567890`],
    ["261203", "D", "497,50", "B2", `/NAME/AZERCELL TELEKOM/IBAN/${THEIRS}/REMI/Rabitə xidməti`],
    ["261204", "D", "2000,00", "B3", "/NAME/Ofis MMC/REMI/PO-2026-001 icarə"],
    ["261205", "D", "2,50", "B4", "Hesabın xidmət haqqı"],
    ["261206", "D", "300,00", "B5", "Öz hesabıma köçürmə"],
  ], "8700,00")

  it("reads the statement once, refuses another account's, and the balance is the bank's", async () => {
    // The dollar account's own file, written in manats.
    expect(await upload(dollars, "usd.sta", mt940("1,00", [["261202", "C", "1,00", "X", "x"]], "2,00", "AZ55NABZ00000000137010009999"))).toMatchObject({ status: 409, code: "CURRENCY_MISMATCH" })
    expect(await upload(account, "dec.sta", mt940("1,00", [["261202", "C", "1,00", "X", "x"]], "2,00", "AZ99XXXX00000000000000000001"))).toMatchObject({ status: 400, code: "ACCOUNT_MISMATCH" })
    expect(await upload(account, "dec.pdf", "%PDF-1.4")).toMatchObject({ status: 400, code: "FILE_PDF" })

    const first = await upload(account, "dec.sta", DECEMBER)
    expect(first).toMatchObject({ status: 201, data: { kind: "imported", lines: 5, added: 5, known: 0, closingBalance: "8700", periodTo: "2026-12-06" } })
    expect(await upload(account, "dec-again.sta", DECEMBER)).toMatchObject({ status: 201, data: { lines: 5, added: 0, known: 5 } })
    const shown = await view()
    expect(shown.accounts.find((row: Json) => row.id === account)).toMatchObject({ balance: 8700, balanceOn: "2026-12-06", waiting: 5 })
    expect(shown.accounts.find((row: Json) => row.id === dollars)).toMatchObject({ balance: null, waiting: 0 })
    expect(shown.lines).toHaveLength(5)
    // The file is kept, and sealed.
    const dir = path.join(uploads.root, "bank-statements", ORG)
    expect(readdirSync(dir)).toHaveLength(2)
    expect(readdirSync(dir).every((name) => !readFileSync(path.join(dir, name)).includes(":61:"))).toBe(true)
  })

  it("is sure of the invoice named by number and VÖEN, and records its payment on the bank's day", async () => {
    const invoiceLine = await lineWith("INV-2026-00012")
    expect(invoiceLine).toMatchObject({ sure: true, suggestions: [{ kind: "invoice", id: "inv-12", reasons: ["number", "taxId", "amount", "name"] }] })
    const supplierLine = await lineWith("Rabitə")
    expect(supplierLine.suggestions[0]).toMatchObject({ kind: "bill", id: "bill-77", reasons: ["account", "amount", "name"] })
    const orderLine = await lineWith("PO-2026-001")
    expect(orderLine.suggestions[0]).toMatchObject({ kind: "order", id: "po-1" })
    // The bill this order pays is not offered beside it — paying it directly would leave the order to pay it again.
    expect(orderLine.suggestions.some((one: Json) => one.kind === "bill" && one.id === "bill-ofis")).toBe(false)

    const done = await read(sure.POST(req("/api/finance/bank/lines/sure", "POST", { lineIds: [invoiceLine.id, supplierLine.id, orderLine.id] })))
    expect(done.data.done).toBe(3)
    const after = await inOrg(async () => ({
      invoice: await prisma.invoice.findUnique({ where: { id: "inv-12" }, select: { status: true, balanceDue: true, payments: { select: { paymentDate: true, amount: true } } } }),
      bill: await prisma.bill.findUnique({ where: { id: "bill-77" }, select: { status: true, payments: { select: { paymentDate: true } } } }),
      order: await prisma.paymentOrder.findUnique({ where: { id: "po-1" }, select: { status: true, executedAt: true } }),
      rent: await prisma.bill.findUnique({ where: { id: "bill-ofis" }, select: { status: true } }),
    }))
    expect(after.invoice).toMatchObject({ status: "paid", payments: [{ paymentDate: new Date("2026-12-02") }] })
    expect(String(after.invoice!.balanceDue)).toBe("0")
    expect(after.bill).toMatchObject({ status: "paid", payments: [{ paymentDate: new Date("2026-12-03") }] })
    expect(after.order).toMatchObject({ status: "executed", executedAt: new Date("2026-12-04") })
    expect(after.rent!.status).toBe("paid")
    expect((await view("done")).lines.map((row: Json) => [row.outcome, row.decidedWith]).sort()).toEqual([["bill_payment", "AZ-77"], ["invoice_payment", "INV-2026-00012"], ["order", "PO-2026-001"]])
  })

  it("names a fee and a transfer; the overview counts the fee, not the transfer, and shows the bank's balance", async () => {
    expect((await decide((await lineWith("xidmət haqqı")).id, { kind: "other", category: "fee" })).status).toBe(200)
    expect((await decide((await lineWith("köçürmə")).id, { kind: "other", category: "transfer" })).status).toBe(200)
    expect(await decide("nope", { kind: "other", category: "lunch" })).toMatchObject({ status: 400 })
    const figures = await rls.runWithTenant(ORG, () => overview.loadFinanceOverview(ORG, { year: 2026, startMonth: 1, endMonth: 12 }, new Date("2026-12-14T10:00:00Z")))
    const azn = figures.figures.find((one) => one.currency === "AZN")!
    expect(azn.received).toBe(1500)
    expect(azn.paid).toBe(497.5 + 2000 + 2.5)
    expect(azn.categories.find((row) => row.category === "bank:fee")?.amount).toBe(2.5)
    expect(azn.categories.find((row) => row.category === "bank:transfer")).toBeUndefined()
    expect(azn.cash).toMatchObject({ amount: 8700, accounts: [{ account: "Əsas hesab", amount: 8700 }], unknown: [] })
    expect(figures.figures.find((one) => one.currency === "USD")?.cash ?? null).toBeNull()
  })

  it("undo takes back exactly what the line did — by the hand of who may delete in «Finance»", async () => {
    const done = (await view("done")).lines
    expect((await undo(done[0].id)).status).toBe(403)
    as("admin")
    const of = (outcome: string) => done.find((row: Json) => row.outcome === outcome)!
    expect((await undo(of("invoice_payment").id)).status).toBe(200)
    expect((await undo(of("order").id)).status).toBe(200)
    expect((await undo(done.find((row: Json) => row.category === "fee").id)).status).toBe(200)
    const after = await inOrg(async () => ({
      invoice: await prisma.invoice.findUnique({ where: { id: "inv-12" }, select: { status: true, balanceDue: true, _count: { select: { payments: true } } } }),
      order: await prisma.paymentOrder.findUnique({ where: { id: "po-1" }, select: { status: true, executedAt: true } }),
      rent: await prisma.bill.findUnique({ where: { id: "bill-ofis" }, select: { status: true, paidAmount: true, _count: { select: { payments: true } } } }),
      registry: await prisma.paymentRegistryEntry.findMany({ where: { organizationId: ORG }, select: { sourceType: true, category: true } }),
    }))
    expect(after.invoice).toMatchObject({ status: "sent", _count: { payments: 0 } })
    expect(String(after.invoice!.balanceDue)).toBe("1500")
    expect(after.order).toEqual({ status: "approved", executedAt: null })
    expect(after.rent).toMatchObject({ status: "pending", _count: { payments: 0 } })
    // What stays: the supplier bill's payment (not undone) and the transfer between own accounts.
    expect(after.registry.map((row: { sourceType: string; category: string | null }) => `${row.sourceType}:${row.category}`).sort()).toEqual(["bank_line:bank:transfer", "bill_payment:vendor_payment"])
    expect((await view()).lines).toHaveLength(3)
    expect(await undo(of("invoice_payment").id)).toMatchObject({ status: 409, code: "NOT_DECIDED" })
  })

  it("links a payment recorded by hand, and the line comes back when that payment is deleted", async () => {
    const paid: { id: string } = await inOrg(() => prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "inv-12", amount: 1500, currency: "AZN", paymentDate: new Date("2026-12-01") } }))
    await inOrg(() => prisma.invoice.update({ where: { id: "inv-12" }, data: { status: "paid", paidAmount: 1500, balanceDue: 0 } }))
    const invoiceLine = await lineWith("INV-2026-00012")
    expect(invoiceLine.suggestions[0]).toMatchObject({ kind: "invoicePayment", id: paid.id })
    expect((await decide(invoiceLine.id, { kind: "invoicePayment", id: paid.id })).status).toBe(200)
    // The same payment cannot stand for a second line.
    const other = await lineWith("PO-2026-001")
    expect(await decide(other.id, { kind: "invoicePayment", id: paid.id })).toMatchObject({ status: 409 })
    as("admin")
    expect((await read(invoicePayment.DELETE(req(`/api/v1/invoices/inv-12/payments/${paid.id}`, "DELETE"), p({ id: "inv-12", paymentId: paid.id })))).status).toBe(200)
    expect((await lineWith("INV-2026-00012")).status).toBe("new")
  })

  it("does not pay more than is owed on a document", async () => {
    const target = await lineWith("INV-2026-00012")
    expect(await decide(target.id, { kind: "invoice", id: "inv-13" })).toMatchObject({ status: 409, code: "SUM_TOO_BIG" })
    expect((await lineWith("INV-2026-00012")).status).toBe("new")
  })

  it("two people pressing at once decide once", async () => {
    const target = await lineWith("INV-2026-00012")
    const answers = await Promise.all([decide(target.id, { kind: "invoice", id: "inv-12" }), decide(target.id, { kind: "invoice", id: "inv-12" })])
    expect(answers.map((one) => one.status).sort()).toEqual([200, 409])
    const payments = await inOrg(() => prisma.invoicePayment.count({ where: { organizationId: ORG } }))
    expect(payments).toBe(1)
  })

  it("asks for the columns of an unknown table once, and keeps the answer with the account", async () => {
    const csv = "Gün;Açıqlama;Pul\n10.12.2026;Satış nağd;250,00\n11.12.2026;Kira;-100,00\n"
    const asked = await upload(account, "x.csv", csv)
    expect(asked).toMatchObject({ status: 200, data: { kind: "columns", shape: { header: ["Gün", "Açıqlama", "Pul"] } } })
    expect((await upload(account, "x.csv", csv, { date: 0, purpose: 1, amount: 2 })).data).toMatchObject({ kind: "imported", added: 2 })
    expect((await upload(account, "y.csv", `${csv}12.12.2026;Satış;50,00\n`)).data).toMatchObject({ kind: "imported", lines: 3, added: 1 })
  })

  it("offers every open document to choose from, and refuses a statement with decided lines", async () => {
    const choose = await lineWith("Satış nağd")
    const listed = await read(choices.GET(req(`/api/finance/bank/lines/${choose.id}/choices`), p({ id: choose.id })))
    // INV-12 is paid by now; a bill is money out; only a document owing at least the 250 that came is offered.
    expect(listed.data.map((row: Json) => row.number)).toEqual(["INV-2026-00013"])
    const decided = (await view("done")).lines[0]
    const statementId = await inOrg(async () => (await prisma.bankStatementLine.findUnique({ where: { id: decided.id }, select: { statementId: true } }))!.statementId)
    as("admin")
    expect(await read(statement.DELETE(req(`/api/finance/bank/statements/${statementId}`, "DELETE"), p({ id: statementId })))).toMatchObject({ status: 409, code: "STATEMENT_DECIDED" })
    const fresh = await upload(account, "jan.sta", mt940("1,00", [["270105", "C", "5,00", "J1", "Yanvar"]], "6,00"))
    as("manager")
    expect((await read(statement.DELETE(req(`/api/finance/bank/statements/${fresh.data.statementId}`, "DELETE"), p({ id: fresh.data.statementId })))).status).toBe(403)
    as("admin")
    expect((await read(statement.DELETE(req(`/api/finance/bank/statements/${fresh.data.statementId}`, "DELETE"), p({ id: fresh.data.statementId })))).status).toBe(200)
    expect(await lineWith("Yanvar")).toBeUndefined()
  })

  it("another organization sees and decides nothing; a reader decides nothing", async () => {
    const target = await lineWith("Satış nağd")
    as("admin", OTHER)
    expect((await view()).lines).toEqual([])
    expect(await decide(target.id, { kind: "ignore" })).toMatchObject({ status: 404 })
    expect(await upload(account, "dec.sta", DECEMBER)).toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" })
    as("viewer")
    expect((await view()).lines.length).toBeGreaterThan(0)
    expect((await decide(target.id, { kind: "ignore" })).status).toBe(403)
    expect((await upload(account, "dec.sta", DECEMBER)).status).toBe(403)
    const raw = await rls.runWithTenant(OTHER, () => prisma.bankStatementLine.count())
    expect(raw).toBe(0)
  })

  describe("«Bank»", () => {
    const december = async () => (await read(money.GET(req("/api/finance/money?period=2026-12&currency=AZN&limit=100")))).data
    const takeBack = (id: string) => read(ownUndo.POST(req(`/api/finance/bank/lines/${id}/undo`, "POST"), p({ id })))
    const states = (list: Json) => Object.fromEntries(list.rows.map((row: Json) => [row.what ?? row.doc?.number, row.state]))

    it("lists every movement once, answered or not; a transfer between own accounts is there and in no sum", async () => {
      const list = await december()
      expect(list.figures).toEqual({ came: 1500 + 250 + 50, went: 497.5 + 2000 + 2.5 + 100, left: -800 })
      expect(list.rows.filter((row: Json) => !row.counted).map((row: Json) => [row.amount, row.category])).toEqual([[-300, "bank:transfer"]])
      expect(list.rows.filter((row: Json) => row.state === "new")).toHaveLength(5)
      expect(list.rows.find((row: Json) => row.doc?.number === "INV-2026-00012")).toMatchObject({ state: "bank", account, amount: 1500, by: null, undo: { kind: "line" } })
      expect(list.accounts.map((one: Json) => one.name)).toEqual(["Əsas hesab", "Dollar"])
    })

    it("a payment written down by hand that a waiting line most likely is stands once; one the statement does not have is «missing»", async () => {
      await inOrg(async () => {
        await prisma.paymentOrder.update({ where: { id: "po-1" }, data: { status: "cancelled" } })
        await prisma.bill.update({ where: { id: "bill-ofis" }, data: { status: "paid", paidAmount: 2000, balanceDue: 0 } })
        const by = { organizationId: ORG, currency: "AZN", paymentMethod: "bank_transfer" }
        await prisma.billPayment.createMany({ data: [
          { ...by, id: "pay-rent", billId: "bill-ofis", amount: 2000, paymentDate: new Date("2026-12-04") },
          { ...by, id: "pay-lost", billId: "bill-77", amount: 33, paymentDate: new Date("2026-12-05"), bankAccountId: account },
          { ...by, id: "pay-later", billId: "bill-77", amount: 20, paymentDate: new Date("2026-12-20") },
          { ...by, id: "pay-cash", billId: "bill-77", amount: 7, paymentDate: new Date("2026-12-05"), paymentMethod: "cash" },
        ] })
      })
      const list = await december()
      // the two thousand are counted once
      expect(list.figures.went).toBe(2600 + 33 + 20 + 7)
      expect(list.missing).toBe(1)
      const of = (id: string) => list.rows.find((row: Json) => row.key === `billPayment:${id}`)
      expect(of("pay-rent")).toMatchObject({ state: "new", line: { id: (await lineWith("PO-2026-001")).id }, undo: null })
      expect([of("pay-lost").state, of("pay-later").state, of("pay-cash").state]).toEqual(["missing", "hand", "cash"])
      expect(of("pay-lost").undo).toEqual({ kind: "billPayment", id: "pay-lost", of: "bill-77" })
      // answered — it is the bank's from now on, and still one
      expect((await decide((await lineWith("PO-2026-001")).id, { kind: "billPayment", id: "pay-rent" })).status).toBe(200)
      const after = await december()
      expect(after.figures.went).toBe(list.figures.went)
      expect(after.rows.find((row: Json) => row.key === "billPayment:pay-rent")).toMatchObject({ state: "bank", undo: { kind: "line" } })
    })

    it("offers what the same movement was called before; it writes nothing by itself", async () => {
      expect((await decide((await lineWith("xidmət haqqı")).id, { kind: "other", category: "fee" })).status).toBe(200)
      expect((await upload(account, "yanvar.sta", mt940("8700,00", [["270105", "D", "2,50", "F1", "Hesabın xidmət haqqı"], ["270106", "D", "9,00", "F2", "Başqa təyinat"]], "8688,50"))).status).toBe(201)
      expect(await lineWith("xidmət haqqı")).toMatchObject({ status: "new", sure: false, remembered: { category: "fee", on: "2026-12-05" } })
      expect((await lineWith("Başqa təyinat")).remembered).toBeNull()
    })

    it("the one who answered takes it back within ten minutes; later, and anybody else's, only the administrator", async () => {
      const target = await lineWith("Başqa təyinat")
      const answer = () => decide(target.id, { kind: "other", category: "expense" })
      expect((await answer()).status).toBe(200)
      expect((await takeBack(target.id)).status).toBe(200)
      expect(await takeBack(target.id)).toMatchObject({ status: 409, code: "NOT_DECIDED" })
      expect((await answer()).status).toBe(200)
      as("admin")
      expect(await takeBack(target.id)).toMatchObject({ status: 409, code: "UNDO_LATE" })
      as("viewer")
      expect((await takeBack(target.id)).status).toBe(403)
      as("manager")
      await inOrg(() => prisma.bankStatementLine.update({ where: { id: target.id }, data: { decidedAt: new Date(Date.now() - 11 * 60_000) } }))
      expect(await takeBack(target.id)).toMatchObject({ status: 409, code: "UNDO_LATE" })
      as("admin")
      expect((await undo(target.id)).status).toBe(200)
    })

    it("gives the statement back as the bank wrote it, and to nobody else", async () => {
      const first = (await view()).statements.find((one: Json) => one.fileName === "dec.sta")
      const get = () => file.GET(req(`/api/finance/bank/statements/${first.id}/export`), p({ id: first.id }))
      const answer = await get()
      expect([answer.status, answer.headers.get("content-disposition"), await answer.text()]).toEqual([200, "attachment; filename*=UTF-8''dec.sta", DECEMBER])
      as("admin", OTHER)
      expect((await get()).status).toBe(404)
      expect(states((await read(money.GET(req("/api/finance/money?period=2026-12")))).data)).toEqual({})
    })
  })

  // Last: it adds months of lines to the account.
  it("«Xərclərə nəzər» finds a payment sent twice and what leaves every month, and remembers the answer", async () => {
    const expenses = await import("@/app/api/finance/bank/expenses/route")
    const look = async () => (await read(expenses.GET(req("/api/finance/bank/expenses")))).data
    const say = (key: string, answer: string | null) => read(expenses.PUT(req("/api/finance/bank/expenses", "PUT", { key, answer })))
    // Months are counted back from today's: the route reads the real clock.
    const now = new Date()
    const ago = (months: number, day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, day)).toISOString().slice(2, 10).replace(/-/g, "")
    const moves: Array<[string, "C" | "D", string, string, string]> = [7, 6, 5, 4, 3, 2, 1].flatMap((months): Array<[string, "C" | "D", string, string, string]> => [
      [ago(months, 5), "D", "89,00", `F${months}`, "/NAME/Foto Stok Pro/REMI/Abune"], [ago(months, 7), "D", months === 1 ? "177,00" : "130,00", `N${months}`, "/NAME/Suret Net MMC/REMI/Internet"],
    ])
    moves.push([ago(1, 12), "D", "1240,00", "Y1", "/NAME/Yol Logistika MMC/REMI/Dasinma hesab 311"], [ago(1, 12), "D", "1240,00", "Y2", "/NAME/Yol Logistika MMC/REMI/Dasinma hesab 311"])
    expect((await upload(account, "year.sta", mt940("9000,00", moves, "1,00"))).data).toMatchObject({ added: moves.length })
    const mine = (page: Json) => page.findings.filter((one: Json) => ["Yol Logistika MMC", "Suret Net MMC", "Foto Stok Pro"].includes(one.name))
    const page = await look()
    expect(mine(page).map((one: Json) => [one.kind, one.name, one.amount, one.answer])).toEqual([["double", "Yol Logistika MMC", 1240, null], ["dearer", "Suret Net MMC", 47, null], ["monthly", "Foto Stok Pro", 89, null]])
    expect(page.regular.map((one: Json) => one.name)).toEqual(expect.arrayContaining(["Suret Net MMC", "Foto Stok Pro"]))
    const [double] = mine(page)
    as("viewer")
    expect([(await say(double.key, "act")).status, mine(await look()).length]).toEqual([403, 3])
    as("manager")
    expect((await say("double:x:y", "act")).status).toBe(404)
    expect((await say(double.key, "maybe")).status).toBe(400)
    const both = await Promise.all([say(double.key, "act"), say(double.key, "act")])
    expect(both.map((one) => one.status)).toEqual([200, 200])
    await say(double.key, "fine")
    expect(mine(await look())[0].answer).toBe("fine")
    const { expensesToLook } = await import("@/lib/finance/bank-statement/expenses-store")
    expect((await rls.runWithTenant(ORG, () => expensesToLook(ORG))).some((one) => one.key === double.key)).toBe(false)
    await say(double.key, null)
    expect(mine(await look())[0].answer).toBeNull()
    await expect(inOrg(() => prisma.expenseAnswer.create({ data: { organizationId: ORG, key: "k", answer: "later" } }))).rejects.toThrow()
    as("admin", OTHER)
    expect(await look()).toEqual({ findings: [], regular: [], read: false })
    expect((await say(double.key, "act")).status).toBe(404)
  })
})

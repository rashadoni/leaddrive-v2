/**
 * A supplier's bill on a real Postgres (owner 2026-12-14, «Да, начни»: correct it, say its currency, choose the
 * supplier from the list, attach the bill itself). The real routes run under the real requireAuth, the application
 * connected as a role without BYPASSRLS, the new table as the migration makes it; only the browser session is stood in.
 *
 *  - A correction keeps what was paid: the balance is the new total less the payments, the currency does not change
 *    once there are payments, the total does not go below them, and a payment recorded at the same moment is counted.
 *  - The status follows the money and the due day.
 *  - One number is one bill of a supplier in a year; another supplier's «15» is its own bill.
 *  - The bill's file is sealed on disk, opens for those who read «Finance», and goes with the bill.
 *  - Another organization sees, changes and opens nothing.
 *
 * Set FINANCE_OPEN_ITEMS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55578:5432 postgres:16
 *   FINANCE_OPEN_ITEMS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55578/postgres
 * CI runs it in «Finance open items database gate», where a missing URL is a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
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
  const name = `supplier_bills_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "bills-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
// Who is told of a payment is finance-notices-postgres.test.ts.
vi.mock("@/lib/finance/telegram-notify", async (importOriginal) => ({ ...(await importOriginal<object>()), notifyBillPaymentRecorded: vi.fn() }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const nodePath = await import("node:path")
  return { ...(await importOriginal<typeof import("@/lib/runtime-paths")>()), runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-bills"
const OTHER = "org-bills-other"
const RLS_TABLES = ["bills", "bill_payments", "payment_registry_entries", "companies", "audit_logs"]
const PDF = Buffer.from("%PDF-1.4\nthe supplier's own bill\n%%EOF")

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "supplier-bills-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

;(scratch ? describe : describe.skip)("supplier bills on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let bills!: typeof import("@/app/api/finance/payables/route")
  let one!: typeof import("@/app/api/finance/payables/[id]/route")
  let payments!: typeof import("@/app/api/finance/payables/[id]/payments/route")
  let files!: typeof import("@/app/api/finance/payables/[id]/files/route")
  let file!: typeof import("@/app/api/finance/payables/[id]/files/[fileId]/route")
  let suppliers!: typeof import("@/app/api/finance/payables/suppliers/route")
  let createdDb = false
  let createdRole = false

  const as = (role: string, organizationId = ORG) => {
    session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role } }
  }
  const req = (method = "GET", body?: unknown, query = "") => new NextRequest(`http://localhost:3000/api/finance/payables${query}`, {
    method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  const read = async (answer: Response | Promise<Response>): Promise<{ status: number; data: Json; code?: string }> => {
    const response = await answer
    const body = await response.json()
    return { status: response.status, data: body.data, code: body.code }
  }
  let number = 0
  const enter = (over: Json = {}) => read(bills.POST(req("POST", { billNumber: `N-${++number}`, vendorName: "Azercell", title: "Phones", totalAmount: 100, currency: "AZN", ...over })))
  const entered = async (over: Json = {}): Promise<string> => {
    const answer = await enter(over)
    expect(answer.status, JSON.stringify(answer)).toBe(201)
    return answer.data.id
  }
  const change = (id: string, changes: Json) => read(one.PUT(req("PUT", changes), p({ id })))
  const open = async (id: string): Promise<Json> => (await read(one.GET(req(), p({ id })))).data
  const pay = (id: string, amount: number) => read(payments.POST(req("POST", { amount }), p({ id })))
  const attach = (id: string, name: string, bytes: Buffer) => {
    const form = new FormData()
    form.append("file", new File([new Uint8Array(bytes)], name))
    return read(files.POST(req("POST", form), p({ id })))
  }
  const onDisk = (org = ORG) => { const dir = path.join(uploads.root, "bill-files", org); return existsSync(dir) ? readdirSync(dir).map((name) => path.join(dir, name)) : [] }
  const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10)

  beforeAll(async () => {
    uploads.root = mkdtempSync(path.join(tmpdir(), "bill-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'bills-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // As production had them before the migration: no table of files, and a number unique in the whole company.
    sql(scratch!.adminDb, `DROP TABLE "bill_files"; CREATE UNIQUE INDEX "bills_organizationId_billNumber_key" ON "bills"("organizationId", "billNumber");`)
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270220090000_supplier_bills/migration.sql"), "utf8"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    bills = await import("@/app/api/finance/payables/route")
    one = await import("@/app/api/finance/payables/[id]/route")
    payments = await import("@/app/api/finance/payables/[id]/payments/route")
    files = await import("@/app/api/finance/payables/[id]/files/route")
    file = await import("@/app/api/finance/payables/[id]/files/[fileId]/route")
    suppliers = await import("@/app/api/finance/payables/suppliers/route")
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        // «Finance» and no CRM: the supplier is still chosen from the list.
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: false, finance: true }, settings: { invoice: { defaultCurrency: "EUR" } } } })
      }
      await prisma.company.createMany({ data: [
        { id: "c-azercell", organizationId: ORG, name: "Azercell Telekom", category: "supplier" },
        { id: "c-aaa", organizationId: ORG, name: "AAA Client", category: "client" },
        { id: "c-other", organizationId: OTHER, name: "Azercell of the other", category: "supplier" },
      ] })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    if (uploads.root) rmSync(uploads.root, { recursive: true, force: true })
  }, 60_000)

  beforeEach(() => as("manager"))

  it("is entered with its supplier's card, its currency and its own date", async () => {
    const id = await entered({ vendorId: "c-azercell", vendorName: "azercell", currency: "USD", issueDate: "2026-11-30", dueDate: day(5), totalAmount: "120.50" })
    expect(await open(id)).toMatchObject({
      vendorId: "c-azercell", vendorName: "Azercell Telekom", currency: "USD", totalAmount: 120.5, balanceDue: 120.5, status: "pending", issueDate: "2026-11-30T00:00:00.000Z",
    })
    // No currency named: the organization's own, not the host's.
    expect((await open(await entered({ currency: undefined }))).currency).toBe("EUR")
    // Entered late: it is overdue from the first minute.
    expect((await open(await entered({ dueDate: day(-3) }))).status).toBe("overdue")
  })

  it("is corrected, and what was paid on it stays", async () => {
    const id = await entered({ totalAmount: 100, dueDate: day(-3), category: "Phones" })
    expect((await pay(id, 40)).status).toBe(201)
    expect((await change(id, { totalAmount: 150 })).data).toMatchObject({ totalAmount: 150, paidAmount: 40, balanceDue: 110, status: "overdue" })
    // A later due day: not late any more, and partly paid.
    expect((await change(id, { dueDate: day(10) })).data.status).toBe("partially_paid")
    // The total was a mistake and is exactly what was paid.
    expect((await change(id, { totalAmount: 40 })).data).toMatchObject({ balanceDue: 0, status: "paid" })
    expect((await change(id, { totalAmount: 60 })).data).toMatchObject({ balanceDue: 20, status: "partially_paid", paidAt: null })

    expect(await change(id, { totalAmount: 39.99 })).toMatchObject({ status: 409, code: "TOTAL_BELOW_PAID" })
    expect(await change(id, { currency: "USD" })).toMatchObject({ status: 409, code: "CURRENCY_HAS_PAYMENTS" })
    expect(await open(id)).toMatchObject({ totalAmount: 60, currency: "AZN", balanceDue: 20 })
    // Before any payment the currency is a correction like another.
    expect((await change(await entered(), { currency: "USD" })).data.currency).toBe("USD")
  })

  it("a corrected supplier and number reach the payments already in the registry, and the journal says what changed", async () => {
    const id = await entered({ vendorName: "Azersel", totalAmount: 50 })
    await pay(id, 10)
    expect((await change(id, { vendorId: "c-azercell", billNumber: "AZ-77", category: "Phones" })).status).toBe(200)
    const [row] = await bypass(() => prisma.paymentRegistryEntry.findMany({ where: { billId: id } }))
    expect(row).toMatchObject({ counterpartyName: "Azercell Telekom", counterpartyId: "c-azercell", category: "Phones", description: "Оплата по счёту AZ-77", amount: 10 })
    const [entry] = await bypass(() => prisma.auditLog.findMany({ where: { entityId: id, action: "update" } }))
    expect(entry).toMatchObject({ userId: `manager-${ORG}`, oldValue: { vendorName: "Azersel" }, newValue: { vendorName: "Azercell Telekom", billNumber: "AZ-77", category: "Phones" } })
    expect(Object.keys(entry!.newValue as object).sort()).toEqual(["billNumber", "category", "vendorId", "vendorName"])
  })

  it("a payment recorded while the bill is being corrected is counted", async () => {
    for (let round = 0; round < 5; round++) {
      const id = await entered({ totalAmount: 100 })
      const answers = await Promise.all([pay(id, 30), change(id, { totalAmount: 200, billNumber: `R-${round}` }), pay(id, 20)])
      expect(answers.map((answer) => answer.status)).toEqual([201, 200, 201])
      expect(await open(id)).toMatchObject({ totalAmount: 200, paidAmount: 50, balanceDue: 150, status: "partially_paid" })
    }
  })

  it("a bill kept as a draft is no debt, never late, until it is taken into work", async () => {
    // Read from the supplier's file (src/lib/finance/bill-read.ts), a bill is saved as a draft for the person to check.
    const id = await entered({ status: "draft", dueDate: day(-3), totalAmount: 80 })
    expect(await open(id)).toMatchObject({ status: "draft", totalAmount: 80, balanceDue: 80 })
    // A debt is a bill of an open status, and a draft is not one of them.
    const { openBillsWhere } = await import("@/lib/finance/open-items")
    const owed = (): Promise<number> => bypass(async () => await prisma.bill.count({ where: { ...openBillsWhere(ORG), id } }))
    expect(await owed()).toBe(0)
    // Corrected while a draft, it stays a draft — its day is past, and it is still not «overdue».
    expect((await change(id, { totalAmount: 90 })).data).toMatchObject({ status: "draft", balanceDue: 90 })
    // «В работу» — the list's own press: from then on it is a debt, and late.
    expect((await change(id, { status: "pending" })).data.status).toBe("overdue")
    expect(await owed()).toBe(1)
    // A new bill is a draft or a bill in work, nothing else by its sender's word.
    expect((await enter({ status: "paid" })).status).toBe(400)
    expect((await open(await entered({ status: "pending" }))).status).toBe("pending")
  })

  it("one number is one bill of a supplier in a year", async () => {
    const first = await entered({ vendorName: "Bakcell", billNumber: "15", issueDate: "2026-03-01" })
    expect(await enter({ vendorName: "BAKCELL", billNumber: "15", issueDate: "2026-09-01" })).toMatchObject({ status: 409, code: "NUMBER_TAKEN" })
    // Another supplier's «15», and the same supplier's next year. Neither could be entered before.
    expect((await enter({ vendorName: "Nar", billNumber: "15", issueDate: "2026-03-01" })).status).toBe(201)
    const next = await entered({ vendorName: "Bakcell", billNumber: "15", issueDate: "2027-01-10" })
    expect(await change(next, { issueDate: "2026-12-30" })).toMatchObject({ status: 409, code: "NUMBER_TAKEN" })
    // Saving a bill under its own number is not a clash with itself.
    expect((await change(first, { billNumber: "15", notes: "checked" })).status).toBe(200)
    const both = await Promise.all([1, 2].map(() => enter({ vendorName: "Twice", billNumber: "1" })))
    expect(both.map((answer) => answer.status).sort()).toEqual([201, 409])
  })

  it("refuses what it cannot hold, and a supplier of somebody else", async () => {
    expect((await enter({ billNumber: " " })).status).toBe(400)
    expect(await enter({ totalAmount: "12abc" })).toMatchObject({ status: 400, code: "AMOUNT_INVALID" })
    expect((await enter({ currency: "ABC" })).status).toBe(400)
    expect(await enter({ vendorId: "c-other" })).toMatchObject({ status: 400, code: "SUPPLIER_NOT_FOUND" })
    expect((await change(await entered(), { status: "paid" })).status).toBe(400)
  })

  it("the bill itself is sealed on disk, opens for a reader, and goes with the bill", async () => {
    const id = await entered()
    const stored = await attach(id, "Hesab №15.pdf", PDF)
    expect(stored).toMatchObject({ status: 201, data: { fileName: "Hesab №15.pdf", mimeType: "application/pdf", fileSize: PDF.length } })
    expect(await attach(id, "virus.exe", PDF)).toMatchObject({ status: 400, code: "FILE_TYPE" })
    expect(await attach(id, "photo.png", PDF)).toMatchObject({ status: 400, code: "FILE_CONTENT" })
    expect(onDisk()).toHaveLength(1)
    expect(readFileSync(onDisk()[0]).includes("%PDF")).toBe(false)

    const serve = () => file.GET(req(), p({ id, fileId: stored.data.id }))
    as("viewer")
    const opened = await serve()
    expect([opened.status, opened.headers.get("content-type")]).toEqual([200, "application/pdf"])
    expect(Buffer.from(await opened.arrayBuffer()).equals(PDF)).toBe(true)
    expect((await attach(id, "a.pdf", PDF)).status).toBe(403)
    expect((await file.DELETE(req("DELETE"), p({ id, fileId: stored.data.id }))).status).toBe(403)
    as("sales")
    expect((await serve()).status).toBe(403)

    as("admin")
    expect((await open(id)).files).toHaveLength(1)
    expect((await one.DELETE(req("DELETE"), p({ id }))).status).toBe(200)
    expect(onDisk()).toEqual([])
  })

  it("a file taken off a bill leaves the disk, and the bill stays", async () => {
    const id = await entered()
    const { data } = await attach(id, "a.pdf", PDF)
    // A manager runs the treasury and deletes nothing there.
    expect((await file.DELETE(req("DELETE"), p({ id, fileId: data.id }))).status).toBe(403)
    as("admin")
    expect((await file.DELETE(req("DELETE"), p({ id, fileId: data.id }))).status).toBe(200)
    expect([onDisk(), (await open(id)).files]).toEqual([[], []])
  })

  it("suppliers are offered first, without the CRM module, and a new one is made on the spot", async () => {
    const find = async (search: string) => (await read(suppliers.GET(req("GET", undefined, `/suppliers?search=${search}`)))).data.companies.map((company: Json) => company.name)
    expect(await find("")).toEqual(["Azercell Telekom", "AAA Client"])
    const made = await read(suppliers.POST(req("POST", { name: "Yeni Təchizatçı" })))
    expect(made.status).toBe(201)
    expect(await bypass(() => prisma.company.findUnique({ where: { id: made.data.id }, select: { category: true, organizationId: true } }))).toEqual({ category: "supplier", organizationId: ORG })
    expect(await find("yeni")).toEqual(["Yeni Təchizatçı"])
    as("viewer")
    expect((await suppliers.POST(req("POST", { name: "Nobody" }))).status).toBe(403)
  })

  it("another organization sees, changes and opens nothing", async () => {
    const id = await entered()
    const { data } = await attach(id, "a.pdf", PDF)
    as("admin", OTHER)
    expect((await read(bills.GET(req()))).data).toEqual([])
    expect((await change(id, { title: "Mine" })).status).toBe(404)
    expect((await attach(id, "b.pdf", PDF)).status).toBe(404)
    expect((await file.GET(req(), p({ id, fileId: data.id }))).status).toBe(404)
    expect((await one.DELETE(req("DELETE"), p({ id }))).status).toBe(404)
    // And the table itself refuses, not only the routes.
    const { runWithTenant } = await import("@/lib/rls-context")
    expect(await runWithTenant(OTHER, () => prisma.billFile.count())).toBe(0)
    as("manager")
    expect((await open(id)).title).toBe("Phones")
  })
})

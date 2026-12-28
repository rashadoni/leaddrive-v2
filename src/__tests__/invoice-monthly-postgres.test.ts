/**
 * «Hər ay» (owner 2026-12-28, docs/mockups/invoice-monthly — «Давай, строй») on a real Postgres under the tenant policy and
 * the CHECK of its own migration: the list and the card of the invoices that write themselves, a month passed over, a price
 * from a month on, the same percent for many with a letter to each — and what the finance job then makes of it. The month
 * passed over has no invoice; the price is the one of the invoice's own day; invoices already made keep their sum; a
 * schedule moved in the middle of a month does not bill it twice. Another organization sees and changes none of it.
 *
 * Real handlers, RLS wrappers, the real run of the job and the database; the mail server and the session are stand-ins.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection; without it the suite is skipped. CI runs it in the gate
 * «Finance open items database gate» of pr-checks and of the deploy, where a missing URL is a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { MonthlyAnswer, MonthlyCard } from "@/lib/invoices/monthly"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `invoice_monthly_${process.pid}`
  const role = `invoice_monthly_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "invoice-monthly-fixture-only"
  process.env.DATABASE_URL = own.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test"
  return { name, role, adminDb: adminDb.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
const mail = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string }[], answer: { success: true } as { success: boolean; error?: string } }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendEmail: async (letter: { to: string; subject: string; html: string }) => {
    if (mail.answer.success) mail.letters.push({ to: letter.to, subject: letter.subject, html: letter.html })
    return mail.answer
  },
}))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => undefined }))

const ROOT = process.cwd()
const ORG = "org-monthly"
const OTHER = "org-monthly-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20270422090000_recurring_prices_and_skips/migration.sql")
const at = (day: string) => new Date(`${day}T00:00:00.000Z`)
const noon = (day: string) => new Date(`${day}T08:00:00.000Z`)

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "invoice-monthly-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("the invoices that write themselves, on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type WithId = { params: Promise<{ id: string }> }
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: Handler, card!: Handler<{ params: Promise<{ key: string }> }>, next!: Handler<WithId>, prices!: Handler, one!: Handler<WithId>, make!: Handler, forecast!: Handler
  let issue!: typeof import("@/lib/invoices/recurring-issue").issueRecurringInvoices
  let createdDb = false
  let createdRole = false

  const bypass = (work: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(work) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const as = (role: string, organizationId = ORG) => { session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.az`, name: role } } }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const read = async (answer: Promise<Response>): Promise<{ status: number; data: any; code?: string }> => { const got = await answer; const body = await got.json(); return { status: got.status, data: body.data, code: body.code } } // eslint-disable-line @typescript-eslint/no-explicit-any
  const board = async () => (await read(list(request("/api/v1/invoices/monthly"), {}))).data as MonthlyAnswer
  const open = async (key: string) => (await read(card(request(`/api/v1/invoices/monthly/${key}`), { params: Promise.resolve({ key }) }))).data as MonthlyCard
  const act = (id: string, body: Json) => read(next(request(`/api/v1/recurring-invoices/${id}/next`, "POST", body), { params: Promise.resolve({ id }) }))
  const raise = (body: Json) => read(prices(request("/api/v1/recurring-invoices/prices", "POST", body), {}))
  const put = (id: string, body: Json) => read(one(request(`/api/v1/recurring-invoices/${id}`, "PUT", body), { params: Promise.resolve({ id }) }))
  const rowOf = async (id: string) => (await board()).rows.find((row) => row.id === id)!
  /** The run of the finance job on this day. */
  const run = (day: string, organizationId = ORG) => rls.runWithTenant(organizationId, () => issue(organizationId, noon(day)))
  const made = async (id: string) => ((await bypass(() => prisma.invoice.findMany({ where: { recurringInvoiceId: id }, orderBy: { recurringRunAt: "asc" }, select: { recurringRunAt: true, totalAmount: true, documentLanguage: true } }))) as { recurringRunAt: Date; totalAmount: unknown }[]).map((row) => [row.recurringRunAt.toISOString().slice(0, 10), Number(row.totalAmount)])
  const schedule = (id: string, over: Json = {}, net = 200, organizationId = ORG) => bypass(() => prisma.recurringInvoice.create({ data: {
    id, organizationId, title: `Xidmət ${id}`, companyId: organizationId === ORG ? "c-sahil" : null, frequency: "monthly", intervalCount: 1, startDate: at("2026-12-05"), nextRunDate: at("2027-01-05"), dayOfMonth: 5, currency: "AZN", includeVat: true, taxRate: 0.18, paymentTerms: "net15", totalGenerated: 0, createdBy: `manager-${organizationId}`,
    items: { create: [{ name: `Xidmət ${id}`, quantity: 1, unitPrice: net, discount: 0 }] }, ...over,
  } }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: noon("2026-12-28") })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'invoice-monthly-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // As production has it before this migration, then the migration itself.
    sql(scratch!.adminDb, `ALTER TABLE "recurring_invoices" DROP COLUMN "skippedDays", DROP COLUMN "nextPrices";`)
    sql(scratch!.adminDb, readFileSync(MIGRATION, "utf8"))
    sql(scratch!.adminDb, ["invoices", "companies", "recurring_invoices", "contracts", "contract_documents"].map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = (await import("@/app/api/v1/invoices/monthly/route")).GET as unknown as Handler
    card = (await import("@/app/api/v1/invoices/monthly/[key]/route")).GET as unknown as typeof card
    next = (await import("@/app/api/v1/recurring-invoices/[id]/next/route")).POST as unknown as typeof next
    prices = (await import("@/app/api/v1/recurring-invoices/prices/route")).POST as unknown as Handler
    one = (await import("@/app/api/v1/recurring-invoices/[id]/route")).PUT as unknown as typeof one
    make = (await import("@/app/api/v1/recurring-invoices/route")).POST as unknown as Handler
    forecast = (await import("@/app/api/finance/forecast/route")).GET as unknown as Handler
    issue = (await import("@/lib/invoices/recurring-issue")).issueRecurringInvoices
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true }, settings: { language: "ru", invoice: { companyName: "«Nümunə Servis» MMC", defaultCurrency: "AZN" } } } })
        for (const role of ["admin", "manager", "sales"]) await prisma.user.create({ data: { id: `${role}-${key}`, organizationId: key, email: `${role}@${key}.az`, name: role, role, passwordHash: "x", isActive: true } })
      }
      await prisma.company.createMany({ data: [{ id: "c-sahil", organizationId: ORG, name: "«Sahil Kafe» MMC", email: "hesab@sahil.example" }, { id: "c-nar", organizationId: ORG, name: "Nar Mebel" }] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    vi.setSystemTime(noon("2026-12-28"))
    as("manager")
    mail.letters = []
    mail.answer = { success: true }
    await bypass(async () => {
      await prisma.invoice.deleteMany({})
      await prisma.recurringInvoice.deleteMany({})
      await prisma.contract.deleteMany({})
      await prisma.notification.deleteMany({})
    })
  })

  it("the band is about the month ahead: schedules and contracts together, each currency its own sum", async () => {
    await schedule("a")
    await schedule("b", { companyId: "c-nar", startDate: at("2027-01-15"), nextRunDate: at("2027-01-15"), dayOfMonth: 15, currency: "USD", autoSend: true, recipientEmail: "x@nar.example" }, 100)
    await schedule("year", { frequency: "yearly", startDate: at("2026-06-01"), nextRunDate: at("2027-06-01"), dayOfMonth: 1 }, 1000)
    await schedule("off", { isActive: false, nextRunDate: at("2026-11-05") })
    await schedule("theirs", {}, 700, OTHER)
    await bypass(() => prisma.contract.create({ data: { id: "k-1", organizationId: ORG, contractNumber: "2026-014", title: "Dəstək", type: "service_agreement", status: "active", companyId: "c-nar", startDate: at("2026-01-01"), endDate: at("2027-02-28"), documents: { create: {
      organizationId: ORG, kind: "price_protocol", number: 1, status: "signed", documentDate: at("2026-01-01"), validFrom: at("2026-01-01"), signedAt: at("2026-01-01"), billingDay: 25, billedMonth: "2026-12", paymentDays: 10, currency: "AZN", vatRate: 0.18,
      lines: { create: [{ organizationId: ORG, position: 0, name: "Dəstək", quantity: 1, unitPrice: 400, section: "monthly" }, { organizationId: ORG, position: 1, name: "Quraşdırma", quantity: 1, unitPrice: 9000, section: "one_time" }] },
    } } } }))
    await bypass(() => prisma.invoice.create({ data: { id: "inv-k", organizationId: ORG, invoiceNumber: "K-12", title: "Dəstək", status: "sent", contractId: "k-1", billingMonth: "2026-12", issueDate: at("2026-12-01"), dueDate: at("2026-12-11"), totalAmount: 472, balanceDue: 472, paidAmount: 0, currency: "AZN", viewToken: "t-k" } }))

    const answer = await board()
    expect(answer.month).toBe("2027-01")
    expect(answer.sums).toEqual([
      { currency: "AZN", total: 708, count: 2, made: 0, days: [{ day: "2027-01-05", amount: 236, count: 1, made: 0 }, { day: "2027-01-25", amount: 472, count: 1, made: 0 }] },
      { currency: "USD", total: 118, count: 1, made: 0, days: [{ day: "2027-01-15", amount: 118, count: 1, made: 0 }] },
    ])
    expect(answer.rows.map((row) => [row.kind, row.id, row.state, row.next, row.amount])).toEqual([["schedule", "a", "runs", "2027-01-05", 236], ["schedule", "b", "runs", "2027-01-15", 118], ["contract", "k-1", "runs", "2027-01-25", 472], ["schedule", "year", "runs", "2027-06-01", 1180], ["schedule", "off", "stopped", null, 236]])
    expect(answer.rows[2]).toMatchObject({ customer: "Nar Mebel", contract: "2026-014", last: { number: "K-12", group: "late", late: 17 } })
    expect(answer.priceMonths).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"])

    const contract = await open("c-k-1")
    expect(contract.tiles.map((tile) => [tile.day, tile.state])).toEqual([["2026-12-01", "late"], ["2027-01-25", "coming"], ["2027-02-25", "coming"]])
    expect(contract.sheet).toMatchObject({ subtotal: 400, vat: 18, tax: 72, total: 472, lines: [{ name: "Dəstək" }] })
    as("manager", OTHER)
    expect((await board()).rows.map((row) => row.id)).toEqual(["theirs"])
    expect((await read(card(request("/x"), { params: Promise.resolve({ key: "a" }) }))).status).toBe(404)
    expect((await read(card(request("/x"), { params: Promise.resolve({ key: "c-k-1" }) }))).status).toBe(404)
  })

  it("while something of the month is ahead the band stays on it, with what is made already", async () => {
    await schedule("a")
    await schedule("b", { startDate: at("2027-01-25"), nextRunDate: at("2027-01-25"), dayOfMonth: 25 }, 100)
    expect(await run("2027-01-05")).toHaveLength(1)
    vi.setSystemTime(noon("2027-01-10"))
    expect(await board()).toMatchObject({ month: "2027-01", sums: [{ total: 354, count: 2, made: 1, days: [{ day: "2027-01-05", made: 1 }, { day: "2027-01-25", made: 0 }] }] })
    await run("2027-01-25")
    vi.setSystemTime(noon("2027-01-26"))
    expect(await board()).toMatchObject({ month: "2027-02", sums: [{ total: 354, count: 2, made: 0 }] })
    expect((await rowOf("a")).last).toMatchObject({ day: "2027-01-05", group: "draft" })
  })

  it("a month passed over has no invoice, and the one after it does; given back, it is made", async () => {
    await schedule("a")
    expect((await act("a", { act: "skip", day: "2027-01-05" })).status).toBe(200)
    expect(await rowOf("a")).toMatchObject({ next: "2027-02-05", skipped: "2027-01-05" })
    expect((await open("a")).tiles.map((tile) => [tile.day, tile.state])).toEqual([["2027-01-05", "passes"], ["2027-02-05", "coming"], ["2027-03-05", "coming"]])
    expect(await run("2027-01-20")).toEqual([])
    await run("2027-02-05")
    expect(await made("a")).toEqual([["2027-02-05", 236]])
    // Taken back while it is ahead: it is the next one again. The month passed over before is behind, and is not named any more.
    vi.setSystemTime(noon("2027-02-06"))
    await act("a", { act: "skip", day: "2027-03-05" })
    expect((await act("a", { act: "unskip", day: "2027-03-05" })).status).toBe(200)
    expect(await rowOf("a")).toMatchObject({ next: "2027-03-05", skipped: null })
    // A day that is no day of it, a day behind, the last of a schedule that ends, one that is stopped.
    expect(await act("a", { act: "skip", day: "2027-03-06" })).toMatchObject({ status: 409, code: "NOT_A_RUN" })
    vi.setSystemTime(noon("2027-02-10"))
    expect(await act("a", { act: "unskip", day: "2027-01-05" })).toMatchObject({ status: 409, code: "NOT_A_RUN" })
    await schedule("last", { maxOccurrences: 1 })
    expect(await act("last", { act: "skip", day: "2027-01-05" })).toMatchObject({ code: "LAST_RUN" })
    await schedule("off", { isActive: false })
    expect(await act("off", { act: "skip", day: "2027-01-05" })).toMatchObject({ code: "NOT_RUNNING" })
  })

  it("a new price holds from its month: January at the old one, February at the new, also when both are made late", async () => {
    await schedule("a")
    expect((await act("a", { act: "price", total: 260, from: "2027-02-01" })).status).toBe(200)
    expect(await rowOf("a")).toMatchObject({ amount: 236, change: { from: "2027-02-01", amount: 260 } })
    expect((await open("a")).tiles.map((tile) => tile.amount)).toEqual([236, 260, 260])
    // The forecast knows it too.
    const facts = (await read(forecast(request("/api/finance/forecast?currency=AZN"), {}))).data as { items: { href: string | null; amount: number }[] }
    expect(facts.items.filter((item) => item.href === "/invoices/recurring/a").map((item) => item.amount)).toEqual([236, 260, 260])
    await run("2027-02-20")
    expect(await made("a")).toEqual([["2027-01-05", 236], ["2027-02-05", 260]])
    // The price is the schedule's own now, and nothing is written down ahead.
    expect(await bypass(() => prisma.recurringInvoice.findUniqueOrThrow({ where: { id: "a" }, select: { nextPrices: true, items: { select: { unitPrice: true } } } }))).toEqual({ nextPrices: null, items: [{ unitPrice: 220.34 }] })
    vi.setSystemTime(noon("2027-02-20"))
    await act("a", { act: "price", total: 300, from: "2027-03-01" })
    await act("a", { act: "price-off" })
    await run("2027-03-05")
    expect((await made("a")).at(-1)).toEqual(["2027-03-05", 260])
  })

  it("a price whose month has begun is not lost under the next one", async () => {
    await schedule("a")
    await act("a", { act: "price", total: 260, from: "2027-01-01" })
    expect(await rowOf("a")).toMatchObject({ amount: 260 })
    await act("a", { act: "price", total: 300, from: "2027-03-01" })
    await run("2027-03-05")
    expect(await made("a")).toEqual([["2027-01-05", 260], ["2027-02-05", 260], ["2027-03-05", 300]])
  })

  it("the same percent for many: whole sums, a letter to each who can be written to, and the card says who was told", async () => {
    await schedule("a", { recipientEmail: "kassa@sahil.example" })
    await schedule("b", {}, 1000)
    await schedule("c", { companyId: "c-nar" }, 300)
    await schedule("free", {}, 0)
    await schedule("theirs", {}, 700, OTHER)
    const done = await raise({ ids: ["a", "b", "c", "free", "theirs"], percent: 10, from: "2027-02-01", tell: true })
    expect(done).toMatchObject({ status: 200, data: { changed: 3, told: 2, noEmail: 1, failed: 0, nowhere: false } })
    expect((await board()).rows.map((row) => [row.id, row.change?.amount ?? null])).toEqual(expect.arrayContaining([["a", 260], ["b", 1298], ["c", 389], ["free", null]]))
    expect(mail.letters.map((letter) => letter.to).sort()).toEqual(["hesab@sahil.example", "kassa@sahil.example"])
    // In the company's own language, with both sums and the day.
    const letter = mail.letters.find((one) => one.to === "kassa@sahil.example")!
    for (const word of ["Xidmət a", "260,00\u00a0₼", "236,00\u00a0₼", "1 февраля 2027"]) expect(letter.html).toContain(word)
    expect((await rowOf("a")).change!.toldAt).toBeTruthy()
    expect((await rowOf("c")).change!.toldAt).toBeNull()
    as("manager", OTHER)
    expect((await rowOf("theirs")).change).toBeNull()
  })

  it("a mail that refuses leaves the prices written, and says that no letter went", async () => {
    await schedule("a")
    mail.answer = { success: false, error: "SMTP not configured" }
    expect((await raise({ ids: ["a"], percent: 10, from: "2027-02-01", tell: true })).data).toMatchObject({ changed: 1, told: 0, nowhere: true })
    mail.answer = { success: false, error: "550 no such user" }
    expect((await raise({ ids: ["a"], percent: 10, from: "2027-02-01", tell: true })).data).toMatchObject({ changed: 1, told: 0, failed: 1 })
    expect((await rowOf("a")).change).toMatchObject({ amount: 260, toldAt: null })
  })

  it("moved in the middle of a month it does not bill the month twice; turned on again the same day, neither", async () => {
    await schedule("a")
    await run("2027-01-05")
    vi.setSystemTime(noon("2027-01-10"))
    await put("a", { dayOfMonth: 15 })
    expect(await rowOf("a")).toMatchObject({ next: "2027-02-15" })
    await run("2027-01-20")
    expect(await made("a")).toEqual([["2027-01-05", 236]])

    await schedule("b")
    vi.setSystemTime(noon("2027-01-05"))
    await run("2027-01-05")
    await put("b", { isActive: false })
    await put("b", { isActive: true })
    expect(await rowOf("b")).toMatchObject({ next: "2027-02-05" })
    // The months it stood are drawn as such, and are not owed.
    await put("b", { isActive: false })
    vi.setSystemTime(noon("2027-04-10"))
    await put("b", { isActive: true })
    expect((await open("b")).tiles.map((tile) => [tile.day, tile.state])).toEqual([["2027-01-05", "draft"], ["2027-02-05", "none"], ["2027-03-05", "none"], ["2027-04-05", "none"], ["2027-05-05", "coming"], ["2027-06-05", "coming"], ["2027-07-05", "coming"]])
  })

  it("new lines take the price written down ahead with them; new days take the days passed over", async () => {
    await schedule("a")
    await act("a", { act: "price", total: 260, from: "2027-02-01" })
    await act("a", { act: "skip", day: "2027-01-05" })
    await put("a", { items: [{ name: "Yeni xidmət", quantity: 2, unitPrice: 150 }] })
    expect(await rowOf("a")).toMatchObject({ amount: 354, change: null, next: "2027-02-05", skipped: "2027-01-05" })
    await put("a", { dayOfMonth: 20, startDate: "2027-01-20" })
    expect(await rowOf("a")).toMatchObject({ next: "2027-01-20", skipped: null })
  })

  it("the invoice is written in the language of the company, and a new one starts from its first day", async () => {
    const created = await read(make(request("/api/v1/recurring-invoices", "POST", { title: "Dəstək", titleTemplate: "Dəstək — {month} {year}", companyId: "c-sahil", frequency: "monthly", startDate: "2027-01-31", dayOfMonth: 31, currency: "AZN", includeVat: true, taxRate: 0.18, items: [{ name: "Dəstək", quantity: 1, unitPrice: 100 }] }), {}))
    expect(created.status).toBe(201)
    await run("2027-03-01")
    expect(await made(created.data.id)).toEqual([["2027-01-31", 118], ["2027-02-28", 118]])
    expect(await bypass(() => prisma.invoice.findFirst({ where: { recurringInvoiceId: created.data.id }, orderBy: { recurringRunAt: "asc" }, select: { title: true, documentLanguage: true } }))).toEqual({ title: "Dəstək — январь 2027", documentLanguage: "ru" })
  })

  it("who only reads changes nothing; nobody changes another organization's", async () => {
    await schedule("a")
    as("sales")
    expect((await board()).rows).toHaveLength(1)
    expect((await act("a", { act: "skip", day: "2027-01-05" })).status).toBe(403)
    expect((await raise({ ids: ["a"], percent: 10, from: "2027-02-01", tell: false })).status).toBe(403)
    as("manager", OTHER)
    expect(await act("a", { act: "price", total: 1, from: "2027-02-01" })).toMatchObject({ status: 404, code: "NOT_FOUND" })
    expect((await raise({ ids: ["a"], percent: 10, from: "2027-02-01", tell: false })).data).toMatchObject({ changed: 0 })
    as("manager")
    expect(await rowOf("a")).toMatchObject({ amount: 236, change: null, skipped: null })
    for (const body of [{ act: "price", total: 0, from: "2027-02-01" }, { act: "skip", day: "yanvar" }, { act: "drop" }]) expect((await act("a", body)).status).toBe(400)
    expect(await act("a", { act: "price", total: 10, from: "2026-11-01" })).toMatchObject({ code: "MONTH" })
  })

  it("the database itself refuses a change without its day", async () => {
    await schedule("a")
    const put = (value: string) => bypass(() => prisma.$executeRawUnsafe(`UPDATE "recurring_invoices" SET "nextPrices" = '${value}'::jsonb WHERE id = 'a'`))
    await expect(put('{"prices":{}}')).rejects.toThrow(/recurring_invoices_next_prices_check/)
    await expect(put('{"from":"2027-02","prices":{}}')).rejects.toThrow(/recurring_invoices_next_prices_check/)
    await expect(put('{"from":"2027-02-01","prices":[]}')).rejects.toThrow(/recurring_invoices_next_prices_check/)
    await put('{"from":"2027-02-01","prices":{}}')
  })
})

/**
 * «Счета» (owner 2026-12-27, docs/mockups/invoices) on a real Postgres under the tenant policy and the CHECKs of its own
 * migration: the list and the customers name the debt «Дебиторка» names, a reminder says what is left and leaves the
 * invoice in its state, the plan of an invoice writes once a day of it however many runs meet it, the customer's opening
 * is kept once and never a colleague's, and another organization sees none of it.
 *
 * Real handlers, RLS wrappers, letters and database; the mail server and the session are stand-ins.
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

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `invoice_board_${process.pid}`
  const role = `invoice_board_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "invoice-board-fixture-only"
  process.env.DATABASE_URL = own.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
/** What the mail server was handed, and whether it takes it. */
const mail = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string; files: number }[], answer: { success: true } as { success: boolean; error?: string } }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendEmail: async (letter: { to: string; subject: string; html: string; attachments?: unknown[] }) => {
    if (mail.answer.success) mail.letters.push({ to: letter.to, subject: letter.subject, html: letter.html, files: letter.attachments?.length ?? 0 })
    return mail.answer
  },
}))

const ROOT = process.cwd()
const ORG = "org-board"
const OTHER = "org-board-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20270407100000_invoice_reminders/migration.sql")
const DAY = 86_400_000
/** Who invoices: its own currency stands first wherever several are owed. */
const COMPANY = { companyName: "«Nümunə Servis» MMC", companyVoen: "1701234561", defaultCurrency: "AZN" }

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "invoice-board-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("«Счета» on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type WithId = { params: Promise<{ id: string }> }
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let board!: Handler, receivables!: Handler, file!: Handler, lateList!: Handler, bulk!: Handler, card!: Handler<WithId>, one!: Handler<WithId>, plan!: Handler<WithId>, send!: Handler<WithId>, made!: Handler
  let opened!: Handler<{ params: Promise<{ token: string }> }>
  let runPlans!: typeof import("@/lib/invoices/remind").runInvoicePlans
  let createdDb = false
  let createdRole = false

  const as = (role: string | null, organizationId = ORG) => { session.current = role ? { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.az`, name: role } } : null }
  const request = (url: string, method = "GET", body?: unknown) => {
    const init = { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }
    return new NextRequest(`http://localhost:3000${url}`, init)
  }
  const id = (value: string): WithId => ({ params: Promise.resolve({ id: value }) })
  const answer = async (response: Promise<Response>) => { const got = await response; return { status: got.status, body: await got.json() } }
  const reminders = (invoiceId: string): Promise<Record<string, unknown>[]> => bypass(() => prisma.invoiceReminder.findMany({ where: { invoiceId }, orderBy: { createdAt: "asc" } }))
  const stored = (invoiceId: string) => bypass(() => prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
  /** The organization's own day (Baku, UTC+4), counted from today. */
  const due = (days: number) => new Date(`${new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`)
  /** Noon in Baku of a day counted from today: letters go in the working part of the day. */
  const noon = (days = 0) => new Date(due(days).getTime() + 8 * 3_600_000)

  async function invoice(key: string, over: Record<string, unknown> = {}) {
    await bypass(() => prisma.invoice.create({ data: {
      id: key, organizationId: ORG, invoiceNumber: key.toUpperCase(), title: `Xidmət ${key}`, status: "sent", totalAmount: 100, paidAmount: 0, balanceDue: 100, currency: "AZN", issueDate: due(-40), dueDate: due(-5), companyId: "c-board",
      recipientEmail: `${key}@example.az`, sentAt: due(-40), viewToken: `token-${key}`, ...over,
    } }))
    return key
  }

  beforeAll(async () => {
    // The routes read the clock themselves, seconds after a case has counted its days from today: at Baku's midnight those
    // would be two different days. The suite stands at noon of the day it began in; the database keeps its own clock.
    vi.useFakeTimers({ toFake: ["Date"], now: noon() })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'invoice-board-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECKs and its policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "invoice_reminders"; ALTER TABLE "invoices" DROP COLUMN "reminderPlan";`)
    sql(scratch!.adminDb, readFileSync(MIGRATION, "utf8"))
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270417090000_invoice_whatsapp_reminders/migration.sql"), "utf8"))
    sql(scratch!.adminDb, ["invoices", "companies"].map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    board = (await import("@/app/api/v1/invoices/board/route")).GET as Handler
    file = (await import("@/app/api/v1/invoices/board/export/route")).GET as Handler
    receivables = (await import("@/app/api/finance/receivables/route")).GET as Handler
    const many = await import("@/app/api/v1/invoices/remind/route")
    lateList = many.GET as Handler
    bulk = many.POST as Handler
    card = (await import("@/app/api/v1/invoices/[id]/route")).GET as Handler<WithId>
    one = (await import("@/app/api/v1/invoices/[id]/remind/route")).POST as Handler<WithId>
    plan = (await import("@/app/api/v1/invoices/[id]/reminder-plan/route")).PUT as Handler<WithId>
    send = (await import("@/app/api/v1/invoices/[id]/send/route")).POST as Handler<WithId>
    made = (await import("@/app/api/v1/invoices/route")).POST as Handler
    opened = (await import("@/app/api/v1/public/invoices/[token]/route")).GET as unknown as typeof opened
    runPlans = (await import("@/lib/invoices/remind")).runInvoicePlans
    await bypass(async () => {
      for (const key of [ORG, OTHER]) await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true }, settings: { invoice: COMPANY } } })
      await prisma.company.create({ data: { id: "c-board", organizationId: ORG, name: "«Sahil Kafe» MMC", phone: "+994505550122" } })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    as("manager")
    mail.letters = []
    mail.answer = { success: true }
    await bypass(async () => {
      await prisma.invoice.deleteMany({})
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { invoice: COMPANY } } })
    })
  })

  it("the list, the customers and «Дебиторка» name one debt; a draft and a paid one are not in it", async () => {
    await invoice("late", { totalAmount: 1000, paidAmount: 400, balanceDue: 600, status: "partially_paid", dueDate: due(-40) })
    await invoice("today", { balanceDue: 50, dueDate: due(0) })
    await invoice("usd", { currency: "USD", balanceDue: 70, dueDate: due(9) })
    await invoice("draft", { status: "draft", sentAt: null })
    // Marked paid through its status: the balance stayed in the row.
    await invoice("paid", { status: "paid", balanceDue: 100, paidAt: new Date() })
    await invoice("off", { status: "cancelled" })
    const { status, body } = await answer(board(request("/api/v1/invoices/board"), {}))
    expect(status).toBe(200)
    expect(body.data.debts).toEqual([
      { currency: "AZN", total: 650, count: 2, late: 600, lateCount: 1, ages: [50, 0, 600, 0] }, { currency: "USD", total: 70, count: 1, late: 0, lateCount: 0, ages: [70, 0, 0, 0] },
    ])
    expect(body.data.counts).toEqual({ late: 1, wait: 2, draft: 1, paid: 1, off: 1 })
    expect(body.data.groups.map((group: { id: string; rows: { id: string }[] }) => [group.id, group.rows.map((row) => row.id)])).toEqual([["late", ["late"]], ["wait", ["today", "usd"]], ["draft", ["draft"]], ["paid", ["paid"]], ["off", ["off"]]])
    const ar = await answer(receivables(request("/api/finance/receivables?currency=AZN"), {}))
    expect([ar.body.data.total, ar.body.data.overdueTotal]).toEqual([650, 600])
    const owing = await answer(board(request("/api/v1/invoices/board?view=customers"), {}))
    expect(owing.body.data.customers).toHaveLength(1)
    expect(owing.body.data.customers[0]).toMatchObject({ count: 3, worst: 40, customer: { name: "«Sahil Kafe» MMC" } })
    // A bar of the band and the search open exactly what they say.
    const aged = await answer(board(request("/api/v1/invoices/board?age=0&currency=AZN"), {}))
    expect(aged.body.data.groups.flatMap((group: { rows: { id: string }[] }) => group.rows.map((row) => row.id))).toEqual(["today"])
    const found = await answer(board(request("/api/v1/invoices/board?search=xidmət usd"), {}))
    expect(found.body.data.groups.flatMap((group: { rows: { id: string }[] }) => group.rows.map((row) => row.id))).toEqual(["usd"])
  })

  it("another organization sees nothing of it, and cannot write to its customer", async () => {
    await invoice("late")
    as("admin", OTHER)
    expect((await answer(board(request("/api/v1/invoices/board"), {}))).body.data).toMatchObject({ empty: true, debts: [], groups: [] })
    expect((await answer(one(request("/api/v1/invoices/late/remind", "POST", { channel: "email" }), id("late")))).status).toBe(404)
    expect((await answer(plan(request("/api/v1/invoices/late/reminder-plan", "PUT", { on: true, days: [3] }), id("late")))).status).toBe(404)
    expect(mail.letters).toEqual([])
    expect(await reminders("late")).toEqual([])
  })

  it("the file holds the invoices of the picked group, with sums as numbers", async () => {
    await invoice("late", { totalAmount: 1000, paidAmount: 400, balanceDue: 600, dueDate: due(-40) })
    await invoice("draft", { status: "draft", sentAt: null })
    const response = await file(request("/api/v1/invoices/board/export?lang=az&group=late"), {})
    expect(response.status).toBe(200)
    const { default: ExcelJS } = await import("exceljs")
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await response.arrayBuffer() as never)
    const sheet = workbook.worksheets[0]
    expect(sheet.rowCount).toBe(2)
    expect(sheet.getRow(2).values).toEqual(expect.arrayContaining(["LATE", "«Sahil Kafe» MMC", 40, 1000, 400, 600, "AZN"]))
    // A bar of the band: the file holds what the list shows, not every invoice.
    await workbook.xlsx.load(await (await file(request("/api/v1/invoices/board/export?lang=az&age=0&currency=AZN"), {})).arrayBuffer() as never)
    expect(workbook.worksheets.at(-1)!.rowCount).toBe(1)
    // Taking the list away as a file is a right of its own.
    as("sales")
    expect((await file(request("/api/v1/invoices/board/export?lang=az"), {})).status).toBe(403)
  })

  it("a reminder says what is left in the document's words, with the page and the PDF; the invoice stays in its state", async () => {
    await invoice("late", { totalAmount: 1000, paidAmount: 400, balanceDue: 600, status: "partially_paid" })
    expect((await answer(one(request("/api/v1/invoices/late/remind", "POST", { channel: "email", message: "Salam! <b>600</b> qalıb" }), id("late")))).body).toEqual({ success: true, data: { whatsappUrl: null, went: "email", instead: false } })
    expect(mail.letters).toHaveLength(1)
    expect(mail.letters[0]).toMatchObject({ to: "late@example.az", files: 1 })
    expect(mail.letters[0].subject).toContain("LATE")
    expect(mail.letters[0].html).toContain("&lt;b&gt;600&lt;/b&gt; qalıb")
    expect(mail.letters[0].html).toContain("/portal/invoice/token-late")
    expect(await stored("late")).toMatchObject({ status: "partially_paid" })
    expect(await reminders("late")).toMatchObject([{ channel: "email", status: "sent", recipient: "late@example.az", sentBy: "user-manager", planDay: null }])
    // The list and the page say it was reminded, and «remind the late ones» leaves it out today.
    expect((await answer(board(request("/api/v1/invoices/board"), {}))).body.data).toMatchObject({ toRemind: 0, groups: [{ rows: [{ reminded: { channel: "email" } }] }] })
    expect((await answer(lateList(request("/api/v1/invoices/remind"), {}))).body.data.rows).toEqual([])
    expect((await answer(card(request("/api/v1/invoices/late"), id("late")))).body.data).toMatchObject({ seller: { name: "«Nümunə Servis» MMC", voen: "1701234561" }, reminders: [{ byItself: false, status: "sent" }], chain: null, planForNew: false })
  })

  it("WhatsApp opens with the text and the page, and is kept as opened — not as sent", async () => {
    await invoice("late")
    const { body } = await answer(one(request("/api/v1/invoices/late/remind", "POST", { channel: "whatsapp", message: "Salam!" }), id("late")))
    const url = new URL(body.data.whatsappUrl)
    expect(url.pathname).toBe("/994505550122")
    expect(url.searchParams.get("text")).toMatch(/^Salam!\n\n.*\/portal\/invoice\/token-late/)
    expect(await reminders("late")).toMatchObject([{ channel: "whatsapp", status: "opened" }])
    await invoice("draft", { status: "draft", sentAt: null })
    expect((await answer(send(request("/api/v1/invoices/draft/send", "POST", { channel: "whatsapp", message: "Hesab" }), id("draft")))).status).toBe(200)
    expect(await stored("draft")).toMatchObject({ status: "sent" })
    expect((await stored("draft")).sentAt).not.toBeNull()
  })

  it("a paid, a cancelled or a draft invoice is not reminded of; a refused letter is said and kept as failed", async () => {
    for (const [key, status] of [["paid", "paid"], ["off", "cancelled"], ["draft", "draft"]]) {
      await invoice(key, { status })
      expect((await answer(one(request(`/api/v1/invoices/${key}/remind`, "POST", { channel: "email" }), id(key)))).body.code).toBe("NOT_OPEN")
    }
    await invoice("late")
    mail.answer = { success: false, error: "550 no such user" }
    expect(await answer(one(request("/api/v1/invoices/late/remind", "POST", { channel: "email" }), id("late")))).toMatchObject({ status: 502, body: { code: "MAIL_FAILED" } })
    expect(await reminders("late")).toMatchObject([{ status: "failed", error: "MAIL_FAILED" }])
    // It did not reach the customer, so it is offered again.
    expect((await answer(lateList(request("/api/v1/invoices/remind"), {}))).body.data.rows).toHaveLength(1)
  })

  it("«remind the late ones»: one letter an invoice, a second press writes to nobody", async () => {
    for (const key of ["a", "b"]) await invoice(key)
    await invoice("bare", { recipientEmail: null })
    const press = () => answer(bulk(request("/api/v1/invoices/remind", "POST", { invoiceIds: ["a", "b", "bare"] }), {}))
    const first = (await press()).body.data
    expect(first).toMatchObject({ sent: 2, failed: [{ invoiceId: "bare", code: "NO_EMAIL" }] })
    expect(first.reminders.map((row: { way: string }) => row.way)).toEqual(["email", "email"])
    expect((await press()).body.data).toEqual({ sent: 0, reminders: [], failed: [{ invoiceId: "bare", code: "NO_EMAIL" }] })
    expect(mail.letters.map((letter) => letter.to).sort()).toEqual(["a@example.az", "b@example.az"])
  })

  it("a role that only reads invoices reminds nobody and switches no plan", async () => {
    await invoice("late")
    as("sales")
    expect((await answer(board(request("/api/v1/invoices/board"), {}))).status).toBe(200)
    expect((await answer(one(request("/api/v1/invoices/late/remind", "POST", { channel: "email" }), id("late")))).status).toBe(403)
    expect((await answer(plan(request("/api/v1/invoices/late/reminder-plan", "PUT", { on: true, days: [3] }), id("late")))).status).toBe(403)
  })

  it("the plan is off until it is switched on; then a day of it is one letter, however many runs meet it", async () => {
    await invoice("late", { dueDate: due(-3) })
    await invoice("quiet", { dueDate: due(-3) })
    expect(await bypass(() => runPlans(noon()))).toEqual({ organizations: 0, sent: 0, failed: 0 })
    expect((await answer(plan(request("/api/v1/invoices/late/reminder-plan", "PUT", { on: true, days: [3, 14] }), id("late")))).body.data).toEqual({ on: true, days: [3, 14] })
    // Two processes at once, and one more after them.
    await Promise.all([bypass(() => runPlans(noon())), bypass(() => runPlans(noon()))])
    await bypass(() => runPlans(noon()))
    expect(mail.letters.map((letter) => letter.to)).toEqual(["late@example.az"])
    expect(await reminders("late")).toMatchObject([{ planDay: 3, status: "sent", sentBy: null }])
    // The next day of the plan is its own letter; nothing between them.
    await bypass(() => runPlans(noon(5)))
    expect(mail.letters).toHaveLength(1)
    await bypass(() => runPlans(noon(11)))
    expect(mail.letters).toHaveLength(2)
    // The due date moved: the days are counted from the new one.
    await bypass(() => prisma.invoice.update({ where: { id: "late" }, data: { dueDate: due(8) } }))
    await bypass(() => runPlans(noon(11)))
    expect(mail.letters).toHaveLength(3)
  })

  it("the plan keeps silent at night, once it is paid, and for a company without «Финансы»", async () => {
    await invoice("late", { dueDate: due(-3), reminderPlan: { on: true, days: [3] } })
    await bypass(() => runPlans(new Date(noon().getTime() - 6 * 3_600_000)))
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, finance: false } } }))
    await bypass(() => runPlans(noon()))
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, finance: true } } }))
    await bypass(() => prisma.invoice.update({ where: { id: "late" }, data: { status: "paid", balanceDue: 0 } }))
    await bypass(() => runPlans(noon()))
    expect(mail.letters).toEqual([])
  })

  it("a day nothing could leave on is given back: once the mail works, the letter goes", async () => {
    await invoice("late", { dueDate: due(-3), reminderPlan: { on: true, days: [3] } })
    mail.answer = { success: false, error: "SMTP not configured" }
    await bypass(() => runPlans(noon()))
    expect(await reminders("late")).toEqual([])
    mail.answer = { success: true }
    await bypass(() => runPlans(noon(1)))
    expect(mail.letters).toHaveLength(1)
  })

  it("«the same for every new invoice» is an administrator's, touches no other setting, and a new invoice starts with it", async () => {
    await invoice("late")
    const press = () => answer(plan(request("/api/v1/invoices/late/reminder-plan", "PUT", { on: true, days: [-1, 5], forNew: true }), id("late")))
    expect((await press()).status).toBe(403)
    as("admin")
    expect((await press()).status).toBe(200)
    const org = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))
    expect(org.settings).toEqual({ invoice: { ...COMPANY, reminderPlan: { on: true, days: [-1, 5] } } })
    const fresh = await answer(made(request("/api/v1/invoices", "POST", { title: "Yeni", companyId: "c-board", items: [{ name: "Xidmət", quantity: 1, unitPrice: 10 }] }), {}))
    expect(fresh.status).toBe(201)
    expect((await stored(fresh.body.data.id)).reminderPlan).toEqual({ on: true, days: [-1, 5] })
  })

  it("the customer's opening is kept once, and a colleague looking at the page is not the customer", async () => {
    await invoice("late")
    const look = () => opened(request("/api/v1/public/invoices/token-late"), { params: Promise.resolve({ token: "token-late" }) })
    expect((await look()).status).toBe(200)
    expect((await stored("late")).viewedAt).toBeNull()
    as(null)
    expect((await look()).status).toBe(200)
    const first = (await stored("late")).viewedAt
    expect(first).not.toBeNull()
    await look()
    expect((await stored("late")).viewedAt).toEqual(first)
    expect((await stored("late")).status).toBe("sent")
  })

  it("the customer downloads the same PDF from the link, and a wrong link gives nothing", async () => {
    await invoice("late")
    as(null)
    const { GET } = await import("@/app/api/v1/public/invoices/[token]/pdf/route")
    const pdf = (token: string) => GET(request(`/api/v1/public/invoices/${token}/pdf`) as never, { params: Promise.resolve({ token }) })
    const answer = await pdf("token-late")
    expect(answer.status).toBe(200)
    expect(answer.headers.get("content-type")).toBe("application/pdf")
    expect(answer.headers.get("content-disposition")).toMatch(/^attachment; filename="[\w.-]+\.pdf"$/)
    expect(Buffer.from(await answer.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    expect((await pdf("token-nobody")).status).toBe(404)
  })

  it("the database itself refuses a reminder that is neither a person's nor a day of the plan", async () => {
    await invoice("late")
    const write = (data: Record<string, unknown>) => bypass(() => prisma.invoiceReminder.create({ data: { organizationId: ORG, invoiceId: "late", channel: "email", ...data } }))
    await expect(write({})).rejects.toThrow(/invoice_reminders_plan_check/)
    await expect(write({ planDay: 3, dueOn: due(0), sentBy: "u" })).rejects.toThrow(/invoice_reminders_plan_check/)
    await expect(write({ sentBy: "u", channel: "sms" })).rejects.toThrow(/invoice_reminders_channel_check/)
    await write({ planDay: 3, dueOn: due(0) })
    await expect(write({ planDay: 3, dueOn: due(0) })).rejects.toThrow()
  })
})

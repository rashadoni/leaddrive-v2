/**
 * «Üzləşmə» (owner 2026-12-28, docs/mockups/customer-reconciliation — «Давай, строй») on a real Postgres under the tenant
 * policy and the CHECKs of its own migration: the act is made of the invoices, payments and advances of the customer, goes by
 * letter once however many times it is pressed, is answered on its page, and a payment the customer speaks of is found in
 * the bank and written on their invoices. Another organization sees none of it.
 *
 * Real handlers, RLS wrappers, files on the disk, letters and database; the mail server and the session are stand-ins.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection; without it the suite is skipped. CI runs it in the gate
 * «Finance open items database gate» of pr-checks and of the deploy, where a missing URL is a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `invoice_reconcile_${process.pid}`
  const role = `invoice_reconcile_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "invoice-reconcile-fixture-only"
  process.env.DATABASE_URL = own.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test"
  return { name, role, adminDb: adminDb.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
const mail = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string; files: number }[], answer: { success: true } as { success: boolean; error?: string } }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendEmail: async (letter: { to: string; subject: string; html: string; attachments?: unknown[] }) => {
    if (mail.answer.success) mail.letters.push({ to: letter.to, subject: letter.subject, html: letter.html, files: letter.attachments?.length ?? 0 })
    return mail.answer
  },
}))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => undefined }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const nodePath = await import("node:path")
  return { ...(await importOriginal<typeof import("@/lib/runtime-paths")>()), runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})

const ROOT = process.cwd()
const ORG = "org-reconcile"
const OTHER = "org-reconcile-other"
const BOOKS = "org-reconcile-books"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20270423090000_customer_reconciliations/migration.sql")
const PDF = "%PDF-1.4\n%synthetic payment order"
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "invoice-reconcile-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("acts of reconciliation, on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type With<T> = { params: Promise<T> }
  type Row = import("@/lib/invoices/reconcile/rows").ReconcileRow
  type Answer = import("@/lib/invoices/reconcile/store").ReconcileAnswer
  type Card = import("@/lib/invoices/reconcile/store").ReconcileCard
  type Act = { id: string; token: string; state: string; email: string | null; remindedAt: Date | null; openedAt: Date | null; fileKey: string | null; sentAt: Date | null }
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let list!: Handler, card!: Handler<With<{ key: string }>>, send!: Handler, link!: Handler, remind!: Handler, pdf!: Handler, bell!: Handler
  let reply!: Handler<With<{ id: string }>>, settle!: Handler<With<{ id: string }>>, file!: Handler<With<{ id: string }>>
  let page!: Handler<With<{ token: string }>>, say!: Handler<With<{ token: string }>>, publicPdf!: Handler<With<{ token: string }>>
  let bankAccountId = "", statementId = ""
  let visitor = 0
  let createdDb = false
  let createdRole = false

  const clock = (at: string) => vi.setSystemTime(new Date(at))
  const as = (role: string | null, organizationId = ORG) => { session.current = role ? { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.az`, name: role } } : null }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    // Each call as another visitor: the limit of eight presses a minute is not what these cases ask about.
    headers: { "x-real-ip": `198.51.100.${(visitor = (visitor + 1) % 250) + 1}`, ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  })
  const got = async (response: Promise<Response>) => { const one = await response; return { status: one.status, body: await one.json() } }
  const at = <T,>(params: T): With<T> => ({ params: Promise.resolve(params) })
  const rows = async (period = "2026", org = ORG, role = "manager") => { as(role, org); return (await got(list(request(`/api/v1/invoices/reconcile?period=${period}`), {}))).body.data as Answer }
  const row = async (key: string, period = "2026", currency = "AZN") => (await rows(period)).rows.find((one) => one.key === key && one.currency === currency) as Row
  const open = async (key: string, query = "period=2026&currency=AZN") => { as("manager"); return got(card(request(`/api/v1/invoices/reconcile/${key}?${query}`), at({ key }))) as Promise<{ status: number; body: { data: Card } }> }
  const post = (targets: { key: string; currency?: string }[], over: Record<string, unknown> = {}) => { as("manager"); return got(send(request("/api/v1/invoices/reconcile/send", "POST", { period: "2026", targets: targets.map((one) => ({ currency: "AZN", ...one })), ...over }), {})) }
  const acts = (key: string) => bypass(() => prisma.customerReconciliation.findMany({ where: { organizationId: ORG, customerKey: key }, orderBy: { createdAt: "asc" } })) as Promise<Act[]>
  const live = async (key: string) => (await acts(key)).filter((one) => one.state !== "replaced").at(-1)!
  const tell = (token: string, fields: Record<string, string | File>) => { as(null); const form = new FormData(); for (const [name, value] of Object.entries(fields)) form.set(name, value); return got(say(request(`/api/v1/public/reconcile/${token}`, "POST", form), at({ token }))) }
  const shown = (token: string) => { as(null); return got(page(request(`/api/v1/public/reconcile/${token}`), at({ token }))) }
  const day = (value: string) => new Date(`${value}T00:00:00.000Z`)

  let made = 0
  const invoice = (companyId: string | null, issued: string, total: number, over: Record<string, unknown> = {}, organizationId = ORG) => bypass(() => prisma.invoice.create({ data: {
    id: `inv-${++made}`, organizationId, invoiceNumber: `INV-${String(made).padStart(3, "0")}`, title: "Xidmət", status: "sent", totalAmount: total, paidAmount: 0, balanceDue: total, currency: "AZN", issueDate: day(issued), dueDate: day(issued), companyId,
    recipientEmail: companyId ? `hesab@${companyId}.example` : null, createdBy: "user-manager", documentLanguage: "az", ...over,
  } })) as Promise<{ id: string; invoiceNumber: string }>
  const paid = (invoiceId: string, on: string, amount: number) => bypass(() => prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId, amount, currency: "AZN", paymentDate: day(on) } }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T08:00:00.000Z") })
    uploads.root = mkdtempSync(path.join(tmpdir(), "invoice-reconcile-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'invoice-reconcile-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECKs, its partial index and its policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "customer_reconciliations";`)
    sql(scratch!.adminDb, readFileSync(MIGRATION, "utf8"))
    // The rest of the keys, so that an organization can be deleted here at all; the table's own comes from its migration.
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, ["invoices", "companies", "invoice_payments", "bank_statement_lines", "bank_line_parts"].map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    list = (await import("@/app/api/v1/invoices/reconcile/route")).GET as unknown as Handler
    card = (await import("@/app/api/v1/invoices/reconcile/[key]/route")).GET as unknown as typeof card
    send = (await import("@/app/api/v1/invoices/reconcile/send/route")).POST as unknown as Handler
    link = (await import("@/app/api/v1/invoices/reconcile/link/route")).POST as unknown as Handler
    remind = (await import("@/app/api/v1/invoices/reconcile/remind/route")).POST as unknown as Handler
    pdf = (await import("@/app/api/v1/invoices/reconcile/pdf/route")).GET as unknown as Handler
    reply = (await import("@/app/api/v1/invoices/reconcile/acts/[id]/route")).POST as unknown as typeof reply
    settle = (await import("@/app/api/v1/invoices/reconcile/acts/[id]/settle/route")).POST as unknown as typeof settle
    file = (await import("@/app/api/v1/invoices/reconcile/acts/[id]/file/route")).GET as unknown as typeof file
    const pages = await import("@/app/api/v1/public/reconcile/[token]/route")
    page = pages.GET as unknown as typeof page
    say = pages.POST as unknown as typeof say
    publicPdf = (await import("@/app/api/v1/public/reconcile/[token]/pdf/route")).GET as unknown as typeof publicPdf
    bell = (await import("@/app/api/v1/notifications/route")).GET as unknown as Handler
    await bypass(async () => {
      for (const key of [ORG, OTHER, BOOKS]) await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true, ...(key === BOOKS ? { accounting: true } : {}) }, settings: { invoice: COMPANY } } })
      for (const role of ["admin", "manager", "sales"]) await prisma.user.create({ data: { id: `user-${role}`, organizationId: ORG, email: `${role}@example.az`, name: role, role, passwordHash: "x", isActive: true, preferredLanguage: "az" } })
      for (const [id, name] of [["dalga", "«Dalğa Servis» MMC"], ["sahil", "«Sahil Kafe» MMC"], ["nar", "Nar Mebel"], ["lale", "Lalə Çiçək Evi"], ["plaza", "«Mərkəz Plaza» MMC"]]) await prisma.company.create({ data: { id, organizationId: ORG, name } })
      await prisma.company.create({ data: { id: "stranger", organizationId: OTHER, name: "Özgə MMC" } })
      bankAccountId = (await prisma.bankAccount.create({ data: { organizationId: ORG, accountName: "Əsas hesab", bankName: "Bank", accountNumber: "AZ21NABZ00000000137010001944", currency: "AZN", isDefault: true } })).id
      statementId = (await prisma.bankStatement.create({ data: { organizationId: ORG, bankAccountId, fileName: "x.csv", fileKey: "x", format: "table", currency: "AZN", lineCount: 1, addedCount: 1 } })).id
    })
    // «Dalğa»: 354 brought forward, two invoices of the year, one of them paid in part.
    const before = await invoice("dalga", "2025-12-15", 354, { status: "paid", balanceDue: 0, paidAmount: 354, paidAt: day("2026-01-12") })
    const august = await invoice("dalga", "2026-08-12", 826, { status: "partially_paid", balanceDue: 236, paidAmount: 590 })
    await paid(august.id, "2026-09-03", 590)
    await invoice("dalga", "2026-11-09", 590)
    // What is no debt: a draft, a cancelled one; and a sum in dollars, which is another act.
    await invoice("dalga", "2026-11-10", 5000, { status: "draft" })
    await invoice("dalga", "2026-11-11", 7000, { status: "cancelled" })
    await invoice("dalga", "2026-10-01", 100, { currency: "USD" })
    expect(before.invoiceNumber).toBe("INV-001")
    await invoice("sahil", "2026-12-01", 472)
    await invoice("nar", "2026-05-11", 708, { recipientEmail: null })
    await invoice("lale", "2026-06-01", 118)
    await invoice("plaza", "2026-07-06", 1180)
    // Two years ago and paid: nothing to reconcile.
    await invoice(null, "2024-01-05", 50, { recipientName: "Köhnə Müştəri", status: "paid", balanceDue: 0, paidAmount: 50, paidAt: day("2024-01-20") })
    await invoice("stranger", "2026-06-01", 999, {}, OTHER)
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(() => { mail.letters.length = 0; mail.answer = { success: true }; clock("2026-12-28T08:00:00.000Z") })

  it("makes the act of the invoices a customer has, the payments with and without a record, each currency apart", async () => {
    const answer = await rows()
    expect(answer.period).toMatchObject({ id: "2026", to: "2026-12-28" })
    expect(answer.rows.map((one) => [one.key, one.currency, one.closing]).sort()).toEqual([["c:dalga", "AZN", 826], ["c:dalga", "USD", 100], ["c:lale", "AZN", 118], ["c:nar", "AZN", 708], ["c:plaza", "AZN", 1180], ["c:sahil", "AZN", 472]])
    expect(answer.debts).toEqual([{ currency: "AZN", total: 3304 }, { currency: "USD", total: 100 }])
    expect(answer.counts).toEqual({ differs: 0, waiting: 0, none: 6, agreed: 0 })
    const { body } = await open("c-dalga")
    expect(body.data.statement).toMatchObject({ opening: 354, charged: 1416, paid: 944, closing: 826 })
    expect(body.data.statement.lines.map((line) => [line.day, line.kind, line.amount])).toEqual([["2026-01-12", "payment", 354], ["2026-08-12", "invoice", 826], ["2026-09-03", "payment", 590], ["2026-11-09", "invoice", 590]])
    // The year before ends where this one begins.
    expect((await row("c:dalga", "2025")).closing).toBe(354)
  })

  it("is another organization's own, and who has «Mühasibat» is led there", async () => {
    expect((await rows("2026", OTHER)).rows.map((one) => one.key)).toEqual(["c:stranger"])
    as("manager", OTHER)
    expect((await got(card(request("/api/v1/invoices/reconcile/c-dalga"), at({ key: "c-dalga" })))).status).toBe(404)
    expect(await rows("2026", BOOKS)).toMatchObject({ books: true, rows: [] })
    as("manager", BOOKS)
    expect((await got(send(request("/api/v1/invoices/reconcile/send", "POST", { period: "2026", targets: [{ key: "c:dalga", currency: "AZN" }] }), {}))).body.code).toBe("BOOKS")
    as(null)
    expect((await got(list(request("/api/v1/invoices/reconcile"), {}))).status).toBe(401)
  })

  it("goes by letter with the file and the way to answer — once, however many times it is pressed at once", async () => {
    const pressed = await Promise.all([post([{ key: "c:dalga" }]), post([{ key: "c:dalga" }]), post([{ key: "c:dalga" }])])
    expect(pressed.map((one) => one.status).sort()).toEqual([200, 409, 409])
    expect(mail.letters).toHaveLength(1)
    const act = await live("c:dalga")
    expect(act).toMatchObject({ state: "sent", email: "hesab@dalga.example" })
    expect(mail.letters[0]).toMatchObject({ to: "hesab@dalga.example", subject: "Üzləşmə aktı — «Nümunə Servis» MMC", files: 1 })
    expect(mail.letters[0].html).toContain(`https://app.example.test/portal/act/${act.token}?lang=az`)
    expect(await acts("c:dalga")).toHaveLength(1)
    // Of another currency it is another act.
    expect(await row("c:dalga", "2026", "USD")).toMatchObject({ state: "none" })
  })

  it("stays unsent when the mail refuses the letter, and goes the next time", async () => {
    mail.answer = { success: false, error: "550 no such mailbox" }
    expect((await post([{ key: "c:sahil" }])).body.code).toBe("MAIL_FAILED")
    expect(await row("c:sahil")).toMatchObject({ state: "none", unsent: true, act: null })
    mail.answer = { success: true }
    const both = await post([{ key: "c:sahil" }, { key: "c:nar" }])
    // «Nar» has no address: the rest are sent all the same.
    expect(both.body.data).toEqual({ sent: 1, failed: [{ key: "c:nar", currency: "AZN", code: "NO_EMAIL" }] })
    expect(await row("c:sahil")).toMatchObject({ state: "waiting", unsent: false })
    expect((await acts("c:sahil")).map((one) => one.state).sort()).toEqual(["replaced", "sent"])
    expect(mail.letters).toHaveLength(1)
  })

  it("gives a link for a customer without an address, the same one every time, and marks the first opening of the customer alone", async () => {
    as("manager")
    const ask = () => got(link(request("/api/v1/invoices/reconcile/link", "POST", { period: "2026", key: "c:nar", currency: "AZN" }), {}))
    const { url } = (await ask()).body.data
    const act = await live("c:nar")
    expect(url).toBe(`https://app.example.test/portal/act/${act.token}?lang=az`)
    expect((await ask()).body.data.url).toBe(url)
    await got(page(request(`/api/v1/public/reconcile/${act.token}`), at({ token: act.token })))
    expect((await live("c:nar")).openedAt).toBeNull()
    const seen = await shown(act.token)
    expect(seen.body.data).toMatchObject({ customer: "Nar Mebel", closing: 708, state: "open", seller: { name: "«Nümunə Servis» MMC" } })
    expect((await live("c:nar")).openedAt).not.toBeNull()
    expect((await shown("00000000-0000-4000-8000-000000000000")).status).toBe(404)
    expect((await shown("x' OR 1=1")).status).toBe(404)
  })

  it("keeps «everything is right» with the name, once, and tells whoever sent it", async () => {
    const { token, id } = await live("c:sahil")
    expect((await tell(token, { kind: "yes", name: " " })).body.code).toBe("NAME")
    expect((await tell(token, { kind: "yes", name: "Rəna Quliyeva, direktor" })).status).toBe(200)
    expect((await tell(token, { kind: "balance", name: "Rəna", amount: "1" })).body.code).toBe("NOT_OPEN")
    expect(await row("c:sahil")).toMatchObject({ state: "agreed", stale: false, act: { answeredBy: "Rəna Quliyeva, direktor" } })
    as("manager")
    const told = ((await got(bell(request("/api/v1/notifications"), {}))).body.data.notifications as { title: string; message: string; url?: string }[])
    expect(told[0]).toMatchObject({ title: "Müştəri üzləşmə aktı ilə razılaşıb", url: `/invoices/reconcile/act-${id}` })
    // The notice opens the card by the act alone.
    expect((await open(`act-${id}`, "")).body.data).toMatchObject({ key: "c:sahil", state: "agreed" })
  })

  it("finds the payment the customer speaks of and writes it on the oldest invoice; then both see the same", async () => {
    const { token, id } = await live("c:dalga")
    expect((await tell(token, { kind: "payment", name: "Orxan Əliyev, mühasib", amount: "236", file: new File([PDF], "odenis.pdf", { type: "application/pdf" }) })).status).toBe(200)
    expect(await row("c:dalga")).toMatchObject({ state: "differs", difference: 236, act: { theirs: 590 } })
    // The payment order lies sealed on the disk and opens inside this company only.
    const { fileKey } = await live("c:dalga")
    const stored = readFileSync(path.join(uploads.root, "invoice-answers", ORG, fileKey!))
    expect(stored.includes(Buffer.from("synthetic payment order"))).toBe(false)
    as("sales")
    expect(await (await file(request(`/api/v1/invoices/reconcile/acts/${id}/file`), at({ id }))).text()).toBe(PDF)
    as("manager", OTHER)
    expect((await file(request(`/api/v1/invoices/reconcile/acts/${id}/file`), at({ id }))).status).toBe(404)

    expect((await open("c-dalga")).body.data).toMatchObject({ found: null, bankUntil: null })
    const line = (key: string, name: string, amount: number) => bypass(() => prisma.bankStatementLine.create({ data: { id: key, organizationId: ORG, bankAccountId, statementId, lineKey: key, bookedAt: day("2026-11-14"), direction: "in", amount, currency: "AZN", counterpartyName: name, purpose: "Xidmət haqqı" } }))
    // The same sum of somebody else is somebody else's money.
    await line("line-stranger", "«Sahil Kafe» MMC", 236)
    expect((await open("c-dalga")).body.data).toMatchObject({ found: null, bankUntil: "2026-11-14" })
    await line("line-dalga", "DALGA SERVIS MMC", 236)
    expect((await open("c-dalga")).body.data.found).toMatchObject({ lineId: "line-dalga", amount: 236, day: "2026-11-14" })

    const write = (lineId: string) => got(settle(request(`/api/v1/invoices/reconcile/acts/${id}/settle`, "POST", { lineId }), at({ id })))
    as("sales")
    expect((await write("line-dalga")).status).toBe(403)
    as("manager")
    expect((await write("line-stranger")).body.code).toBe("TRANSFER_MOVED")
    expect((await write("line-dalga")).body.data).toEqual({ now: 590, settled: true })
    const invoices = await bypass(() => prisma.invoice.findMany({ where: { organizationId: ORG, companyId: "dalga", currency: "AZN", status: { notIn: ["draft", "cancelled"] } }, orderBy: { issueDate: "asc" }, select: { status: true, balanceDue: true } })) as { status: string; balanceDue: unknown }[]
    expect(invoices.map((one) => [one.status, Number(one.balanceDue)])).toEqual([["paid", 0], ["paid", 0], ["sent", 590]])
    expect((await write("line-dalga")).status).toBe(409)
    expect(await row("c:dalga")).toMatchObject({ state: "agreed", settled: true, difference: 0, closing: 590 })
  })

  it("replaces the act by a new one, which the old link opens too", async () => {
    const before = await live("c:dalga")
    clock("2026-12-28T09:00:00.000Z")
    expect((await post([{ key: "c:dalga" }])).body.code).toBe("SENT_ALREADY")
    expect((await post([{ key: "c:dalga" }], { again: true })).status).toBe(200)
    expect(await row("c:dalga")).toMatchObject({ state: "waiting", act: { closing: 590 } })
    expect((await shown(before.token)).body.data).toMatchObject({ state: "open", closing: 590 })
    // Pressed twice the customer gets one letter more, not two.
    expect((await post([{ key: "c:dalga" }], { again: true })).body.code).toBe("SENT_ALREADY")
    expect(mail.letters).toHaveLength(1)
  })

  it("puts what is over the invoices to the customer's advance, and the act counts it", async () => {
    await post([{ key: "c:lale" }])
    const { token, id } = await live("c:lale")
    await tell(token, { kind: "payment", name: "Lalə", amount: "200" })
    await bypass(() => prisma.bankStatementLine.create({ data: { id: "line-lale", organizationId: ORG, bankAccountId, statementId, lineKey: "line-lale", bookedAt: day("2026-12-05"), direction: "in", amount: 200, currency: "AZN", counterpartyName: "Lale Cicek Evi" } }))
    as("manager")
    expect((await got(settle(request("/x", "POST", { lineId: "line-lale" }), at({ id })))).body.data).toEqual({ now: -82, settled: true })
    const { body } = await open("c-lale")
    expect(body.data.statement.lines.slice(1).map((line) => [line.kind, line.amount])).toEqual([["payment", 118], ["advance", 82]])
    expect(body.data).toMatchObject({ closing: -82, state: "agreed" })
  })

  it("reminds who is silent after twenty hours, once for two people at once, and never who has answered", async () => {
    await post([{ key: "c:plaza" }])
    const { id } = await live("c:plaza"), agreed = (await live("c:sahil")).id
    const press = () => { as("manager"); return got(remind(request("/api/v1/invoices/reconcile/remind", "POST", { ids: [id, agreed] }), {})) }
    expect((await press()).body.data.sent).toBe(0)
    clock("2026-12-29T06:00:00.000Z")
    mail.letters.length = 0
    const both = await Promise.all([press(), press()])
    expect(both.reduce((sum, one) => sum + one.body.data.sent, 0)).toBe(1)
    expect(mail.letters.map((letter) => letter.subject)).toEqual(["Xatırlatma: üzləşmə aktı — «Nümunə Servis» MMC"])
    // A letter that failed does not count as a reminder.
    clock("2026-12-30T06:00:00.000Z")
    mail.answer = { success: false, error: "550" }
    expect((await press()).body.code).toBe("MAIL_FAILED")
    mail.answer = { success: true }
    expect((await press()).body.data.sent).toBe(1)
  })

  it("carries the company's words to the page and to the mailbox", async () => {
    const { token, id } = await live("c:plaza")
    const write = (text: string) => { as("manager"); return got(reply(request(`/api/v1/invoices/reconcile/acts/${id}`, "POST", { text }), at({ id }))) }
    expect((await write("Salam")).status).toBe(404)
    const bill = (await shown(token)).body.data.lines[0] as { id: string; number: string }
    expect((await tell(token, { kind: "invoice", name: "Elçin", invoice: bill.id })).status).toBe(200)
    expect(await row("c:plaza")).toMatchObject({ state: "differs", difference: 1180, act: { theirs: 0, answer: { kind: "invoice", invoice: bill.number } } })
    mail.letters.length = 0
    expect((await write("  Müqaviləni göndəririk.  ")).body.data).toEqual({ mailedTo: "hesab@plaza.example", mailFailed: false })
    expect(mail.letters[0].html).toContain("Müqaviləni göndəririk.")
    expect(mail.letters[0].html).toContain(`bu hesab bizim deyil: ${bill.number}`)
    expect((await shown(token)).body.data.reply.text).toBe("Müqaviləni göndəririk.")
  })

  it("asks for another act when the year has ended with more than the act tells of", async () => {
    expect(await row("c:sahil")).toMatchObject({ state: "agreed" })
    await invoice("sahil", "2026-12-30", 100)
    clock("2027-01-20T08:00:00.000Z")
    as("manager")
    // In January the year that has ended is what everybody asks for.
    expect(((await got(list(request("/api/v1/invoices/reconcile"), {}))).body.data as Answer).period).toMatchObject({ id: "2026", to: "2026-12-31" })
    expect(await row("c:sahil")).toMatchObject({ state: "none", outgrown: "2026-12-28", closing: 572 })
    // Their «no» is not lost by it.
    expect(await row("c:plaza")).toMatchObject({ state: "differs" })
    expect((await post([{ key: "c:sahil" }])).status).toBe(200)
    expect(await row("c:sahil")).toMatchObject({ state: "waiting", outgrown: null, act: { closing: 572 } })
  })

  it("prints the act for a signature: the one that was sent and the one of now, to the customer in the language of the page", async () => {
    const { id, token } = await live("c:plaza")
    as("sales")
    for (const query of [`act=${id}`, "key=c-nar&period=2026&currency=AZN"]) {
      const printed = await pdf(request(`/api/v1/invoices/reconcile/pdf?${query}`), {})
      expect(printed.headers.get("content-type")).toBe("application/pdf")
      expect(Buffer.from(await printed.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    }
    as(null)
    expect((await publicPdf(request(`/api/v1/public/reconcile/${token}/pdf?lang=ru`), at({ token }))).headers.get("content-disposition")).toContain("akt-sverki-2026-12-28.pdf")
    as("manager", OTHER)
    expect((await pdf(request(`/api/v1/invoices/reconcile/pdf?act=${id}`), {})).status).toBe(404)
  })

  it("has a table that refuses an answer without a name, a sent act without its day and a second live one", async () => {
    const make = (over: Record<string, unknown>) => bypass(() => prisma.customerReconciliation.create({ data: { organizationId: ORG, customerKey: "c:check", customerName: "Yoxlama", currency: "AZN", period: "2026", fromDay: day("2026-01-01"), toDay: day("2026-12-31"), opening: 0, closing: 1, lines: [], language: "az", token: `check-${Math.random()}`, ...over } }))
    const now = new Date()
    await expect(make({ state: "sent" })).rejects.toThrow(/sent_check/)
    await expect(make({ state: "agreed", sentAt: now, answeredAt: now })).rejects.toThrow(/answer_check/)
    await expect(make({ state: "differs", sentAt: now, answeredAt: now, answeredBy: "x", theirs: 1 })).rejects.toThrow(/answer_check/)
    await expect(make({ period: "2026-5" })).rejects.toThrow(/period_check/)
    await make({ state: "sent", sentAt: now })
    await expect(make({})).rejects.toMatchObject({ code: "P2002" })
    await expect(make({ state: "replaced" })).resolves.toBeTruthy()
    // It goes with the organization.
    await make({ organizationId: BOOKS })
    await bypass(() => prisma.organization.delete({ where: { id: BOOKS } }))
    expect(await bypass(() => prisma.customerReconciliation.count({ where: { organizationId: BOOKS } }))).toBe(0)
  })
})

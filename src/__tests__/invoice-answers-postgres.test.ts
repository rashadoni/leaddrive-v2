/**
 * What a customer says on the page of an invoice (owner 2026-12-28, docs/mockups/invoice-page — «Давай, строй») on a real
 * Postgres under the tenant policy and the CHECKs of its own migration: «we have paid» with a payment order, «we will pay on
 * this day» and a question. None of it is a payment; it holds the reminders, stands on the list, the card and in the
 * forecast, reaches whoever made the invoice, and is answered on the page and by letter. Another organization sees none of it.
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

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `invoice_answers_${process.pid}`
  const role = `invoice_answers_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "invoice-answers-fixture-only"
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
const ORG = "org-answers"
const OTHER = "org-answers-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20270421090000_invoice_answers/migration.sql")
const DAY = 86_400_000
const COMPANY = { companyName: "«Nümunə Servis» MMC", companyVoen: "1701234561", bankName: "Nümunə Bank ASC", bankAccount: "AZ00NMBK00000000001944000123", defaultCurrency: "AZN" }
const PDF = "%PDF-1.4\n%synthetic payment order"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "invoice-answers-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("what a customer says on the page of an invoice, on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type WithToken = { params: Promise<{ token: string }> }
  type WithAnswer = { params: Promise<{ id: string; answerId: string }> }
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let page!: Handler<WithToken>, say!: Handler<WithToken>, takeBack!: Handler<WithToken>, pdf!: Handler<WithToken>
  let reply!: Handler<WithAnswer>, file!: Handler<WithAnswer>
  let card!: Handler<{ params: Promise<{ id: string }> }>, remove!: Handler<{ params: Promise<{ id: string }> }>, board!: Handler, bell!: Handler, forecast!: Handler
  let runPlans!: typeof import("@/lib/invoices/remind").runInvoicePlans
  let tellPassed!: typeof import("@/lib/invoices/answers-store").tellPassedPromises
  let limits = 0
  let createdDb = false
  let createdRole = false

  const as = (role: string | null, organizationId = ORG) => { session.current = role ? { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.az`, name: role } } : null }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    // Each call as another visitor: the limit of eight presses a minute is not what these cases ask about.
    headers: { "x-real-ip": `198.51.100.${(limits = (limits + 1) % 250) + 1}`, ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  })
  const token = (key: string): WithToken => ({ params: Promise.resolve({ token: `token-${key}` }) })
  const answer = async (response: Promise<Response>) => { const got = await response; return { status: got.status, body: await got.json() } }
  const form = (fields: Record<string, string | File>) => { const made = new FormData(); for (const [key, value] of Object.entries(fields)) made.set(key, value); return made }
  /** The customer presses «send» on the page of this invoice. */
  const tell = (key: string, fields: Record<string, string | File>) => { as(null); return answer(say(request(`/api/v1/public/invoices/token-${key}/answers`, "POST", form(fields)), token(key))) }
  const shown = async (key: string) => { as(null); return (await answer(page(request(`/api/v1/public/invoices/token-${key}`), token(key)))).body.data }
  const rows = (invoiceId: string) => bypass(() => prisma.invoiceAnswer.findMany({ where: { invoiceId }, orderBy: { createdAt: "asc" } })) as Promise<{ id: string; kind: string; state: string; day: Date | null; fileKey: string | null; reply: string | null; toldAt: Date | null }[]>
  const one = async (key: string) => { as("manager"); return (await answer(card(request(`/api/v1/invoices/${key}`), { params: Promise.resolve({ id: key }) }))).body.data }
  const write = (key: string, answerId: string, text: string) => answer(reply(request(`/api/v1/invoices/${key}/answers/${answerId}`, "POST", { text }), { params: Promise.resolve({ id: key, answerId }) }))
  const inBell = async (role: string) => { as(role); return ((await answer(bell(request("/api/v1/notifications"), {}))).body.data.notifications as { title: string; message: string; url?: string }[]).map((row) => row.title) }
  const due = (days: number) => new Date(`${new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`)
  const day = (days: number) => due(days).toISOString().slice(0, 10)
  const noon = (days = 0) => new Date(due(days).getTime() + 8 * 3_600_000)
  /** Noon of the day the suite runs, whatever a case before did with the clock. */
  const start = noon()

  async function invoice(key: string, over: Record<string, unknown> = {}) {
    await bypass(() => prisma.invoice.create({ data: {
      id: key, organizationId: ORG, invoiceNumber: key.toUpperCase(), title: `Xidmət ${key}`, status: "sent", totalAmount: 100, paidAmount: 0, balanceDue: 100, currency: "AZN", issueDate: due(-40), dueDate: due(5), companyId: "c-answers",
      recipientEmail: `${key}@example.az`, sentAt: due(-40), viewToken: `token-${key}`, createdBy: "user-manager", documentLanguage: "az", ...over,
    } }))
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: noon() })
    uploads.root = mkdtempSync(path.join(tmpdir(), "invoice-answers-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'invoice-answers-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECKs, its partial index and its policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "invoice_answers";`)
    sql(scratch!.adminDb, readFileSync(MIGRATION, "utf8"))
    sql(scratch!.adminDb, ["invoices", "companies", "invoice_reminders", "invoice_payments"].map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    page = (await import("@/app/api/v1/public/invoices/[token]/route")).GET as unknown as typeof page
    pdf = (await import("@/app/api/v1/public/invoices/[token]/pdf/route")).GET as unknown as typeof pdf
    const answers = await import("@/app/api/v1/public/invoices/[token]/answers/route")
    say = answers.POST as unknown as typeof say
    takeBack = answers.DELETE as unknown as typeof takeBack
    reply = (await import("@/app/api/v1/invoices/[id]/answers/[answerId]/route")).POST as unknown as typeof reply
    file = (await import("@/app/api/v1/invoices/[id]/answers/[answerId]/file/route")).GET as unknown as typeof file
    const whole = await import("@/app/api/v1/invoices/[id]/route")
    card = whole.GET as unknown as typeof card
    remove = whole.DELETE as unknown as typeof remove
    board = (await import("@/app/api/v1/invoices/board/route")).GET as Handler
    bell = (await import("@/app/api/v1/notifications/route")).GET as unknown as Handler
    runPlans = (await import("@/lib/invoices/remind")).runInvoicePlans
    tellPassed = (await import("@/lib/invoices/answers-store")).tellPassedPromises
    forecast = (await import("@/app/api/finance/forecast/route")).GET as unknown as Handler
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true }, settings: { invoice: COMPANY } } })
      }
      for (const role of ["admin", "manager", "sales"]) await prisma.user.create({ data: { id: `user-${role}`, organizationId: ORG, email: `${role}@example.az`, name: role, role, passwordHash: "x", isActive: true, preferredLanguage: "az" } })
      await prisma.company.create({ data: { id: "c-answers", organizationId: ORG, name: "«Sahil Kafe» MMC" } })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    vi.setSystemTime(start)
    as("manager")
    mail.letters = []
    mail.answer = { success: true }
    await bypass(async () => {
      await prisma.invoice.deleteMany({})
      await prisma.notification.deleteMany({})
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { invoice: COMPANY } } })
    })
  })

  it("the page has the sheet, the account to pay to and nothing of the company's own side", async () => {
    await invoice("a", { notes: "Çatdırılma daxildir" })
    const view = await shown("a")
    expect(view).toMatchObject({ seller: { name: COMPANY.companyName, voen: COMPANY.companyVoen, account: COMPANY.bankAccount, bank: COMPANY.bankName }, customer: "«Sahil Kafe» MMC", balanceDue: 100, notes: "Çatdırılma daxildir", today: day(0), word: null, questions: [] })
    expect(Object.keys(view).filter((key) => /deal|createdBy|reminder|organizationId|^id$|company$|recipientEmail/i.test(key))).toEqual([])
  })

  it("«we have paid» with a payment order: the invoice stays as it was, the file is sealed, and its author hears it", async () => {
    await invoice("a")
    expect(await tell("a", { kind: "paid", day: day(-1), file: new File([PDF], "tapsiriq.pdf", { type: "application/pdf" }) })).toEqual({ status: 200, body: { success: true } })
    expect(await bypass(() => prisma.invoice.findUniqueOrThrow({ where: { id: "a" }, select: { status: true, balanceDue: true } }))).toMatchObject({ status: "sent" })
    const view = await shown("a")
    expect(view).toMatchObject({ balanceDue: 100, word: { kind: "paid", day: day(-1), file: "tapsiriq.pdf", state: "open" } })

    const [kept] = await rows("a")
    const onDisk = readFileSync(path.join(uploads.root, "invoice-answers", ORG, kept.fileKey!))
    expect(onDisk.includes(Buffer.from("synthetic payment order"))).toBe(false)
    as("sales")
    const opened = await file(request("/x"), { params: Promise.resolve({ id: "a", answerId: kept.id }) })
    expect([opened.status, opened.headers.get("content-type"), await opened.text()]).toEqual([200, "application/pdf", PDF])
    as("manager", OTHER)
    expect((await file(request("/x"), { params: Promise.resolve({ id: "a", answerId: kept.id }) })).status).toBe(404)

    // Who made the invoice, and nobody else.
    expect(await inBell("manager")).toEqual(["Müştəri yazır: hesabı ödəmişik"])
    expect(await inBell("admin")).toEqual([])
    expect((await one("a")).answers).toMatchObject([{ kind: "paid", file: "tapsiriq.pdf" }])
    as("manager")
    expect((await answer(board(request("/api/v1/invoices/board"), {}))).body.data.groups[0].rows[0]).toMatchObject({ id: "a", said: { kind: "paid", day: day(-1), passed: false } })
  })

  it("what is not right is refused in a code, and leaves neither a row nor a file", async () => {
    await invoice("a")
    await invoice("paid", { status: "paid", balanceDue: 0, paidAmount: 100 })
    await invoice("draft", { status: "draft", sentAt: null })
    const files = () => { try { return readdirSync(path.join(uploads.root, "invoice-answers", ORG)).length } catch { return 0 } }
    const before = files()
    const order = () => new File([PDF], "tapsiriq.pdf", { type: "application/pdf" })
    expect((await tell("a", { kind: "paid", day: day(1) })).body.code).toBe("DAY")
    expect((await tell("a", { kind: "question", text: "  " })).body.code).toBe("TEXT")
    expect((await tell("a", { kind: "status" })).body.code).toBe("KIND")
    // The bytes are read, not the name.
    expect((await tell("a", { kind: "paid", day: day(0), file: new File(["MZ not a pdf"], "tapsiriq.pdf", { type: "application/pdf" }) })).body.code).toBe("FILE_TYPE")
    expect((await tell("a", { kind: "paid", day: day(0), file: new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }) })).body.code).toBe("FILE_TYPE")
    expect(await tell("paid", { kind: "paid", day: day(0), file: order() })).toMatchObject({ status: 409, body: { code: "NOT_OPEN" } })
    expect(await tell("draft", { kind: "question", text: "?" })).toMatchObject({ status: 409, body: { code: "NOT_OPEN" } })
    as(null)
    expect((await say(request("/x", "POST", form({ kind: "paid", day: day(0) })), { params: Promise.resolve({ token: "nobody" }) })).status).toBe(404)
    expect([...(await rows("a")), ...(await rows("paid")), ...(await rows("draft"))]).toEqual([])
    expect(files()).toBe(before)
    // A paid invoice may still be asked about.
    expect((await tell("paid", { kind: "question", text: "Akt olacaq?" })).status).toBe(200)
  })

  it("the last word on the money stands alone — also of two sent at once; it can be taken back", async () => {
    await invoice("a")
    await tell("a", { kind: "later", day: day(3) })
    await Promise.all([tell("a", { kind: "paid", day: day(0) }), tell("a", { kind: "later", day: day(7) })])
    const all = await rows("a")
    expect(all.map((row) => row.state).sort()).toEqual(["open", "replaced", "replaced"])
    as(null)
    expect((await takeBack(request("/x", "DELETE"), token("a"))).status).toBe(200)
    expect((await rows("a")).filter((row) => row.state === "open")).toEqual([])
    expect((await shown("a")).word).toBeNull()
  })

  it("five questions a day and no more", async () => {
    await invoice("a")
    for (let index = 0; index < 5; index += 1) expect((await tell("a", { kind: "question", text: `Sual ${index}` })).status).toBe(200)
    expect(await tell("a", { kind: "question", text: "Bir də" })).toMatchObject({ status: 429, body: { code: "TOO_MANY" } })
    expect((await tell("a", { kind: "paid", day: day(0) })).status).toBe(200)
    expect((await shown("a")).questions).toHaveLength(5)
  })

  it("a question is answered on the page and by letter, once; a role that only reads answers nobody", async () => {
    await invoice("a", { documentLanguage: "ru" })
    await tell("a", { kind: "question", text: "Сумма <b>верна</b>?" })
    const [asked] = await rows("a")
    as("sales")
    expect((await write("a", asked.id, "Да")).status).toBe(403)
    as("manager", OTHER)
    expect((await write("a", asked.id, "Да")).status).toBe(404)
    as("manager")
    expect((await write("a", asked.id, "   ")).body.code).toBe("ANSWER_TEXT")
    const two = await Promise.all([write("a", asked.id, "Да, верна."), write("a", asked.id, "Нет.")])
    expect(two.map((got) => got.status).sort()).toEqual([200, 409])
    expect(two.find((got) => got.status === 200)!.body.data).toEqual({ mailedTo: "a@example.az", mailFailed: false })
    expect(mail.letters).toHaveLength(1)
    expect(mail.letters[0]).toMatchObject({ to: "a@example.az", files: 0 })
    expect(mail.letters[0].subject).toContain("ответ от")
    expect(mail.letters[0].html).toContain("https://app.example.test/portal/invoice/token-a?lang=ru")
    expect(mail.letters[0].html).not.toContain("<b>верна</b>")
    expect((await shown("a")).questions).toMatchObject([{ state: "answered" }])
    as("manager")
    expect((await answer(board(request("/api/v1/invoices/board"), {}))).body.data.groups[0].rows[0].said).toBeNull()
  })

  it("«the money has not come» stands on the page even when the letter was refused; then the customer may write again", async () => {
    await invoice("a")
    await tell("a", { kind: "paid", day: day(0) })
    const [first] = await rows("a")
    mail.answer = { success: false, error: "refused" }
    as("manager")
    expect((await write("a", first.id, "Pul görünmür.")).body.data).toEqual({ mailedTo: null, mailFailed: true })
    expect((await shown("a")).word).toMatchObject({ kind: "paid", state: "answered", reply: "Pul görünmür." })
    expect((await tell("a", { kind: "paid", day: day(0), file: new File([PDF], "yeni.pdf", { type: "application/pdf" }) })).status).toBe(200)
    expect((await shown("a")).word).toMatchObject({ state: "open", file: "yeni.pdf" })
  })

  it("the CRM writes nothing by itself while the word stands; a broken promise is told once, in the morning, and the plan goes on", async () => {
    const plan = { on: true, days: [1, 2, 3, 4, 5] }
    // Named before the clock moves: `noon(3)` said on the second day would be the fifth.
    const [promised, morningAfter] = [noon(2), noon(3)]
    await invoice("a", { dueDate: due(-1), reminderPlan: plan })
    await invoice("b", { dueDate: due(-1), reminderPlan: plan })
    await tell("a", { kind: "later", day: day(2) })
    await bypass(() => runPlans(noon()))
    expect(mail.letters.map((letter) => letter.to)).toEqual(["b@example.az"])
    // The promised day itself.
    vi.setSystemTime(promised)
    await bypass(() => runPlans(new Date()))
    expect(await bypass(() => tellPassed(new Date()))).toBe(0)
    expect(mail.letters.filter((letter) => letter.to === "a@example.az")).toEqual([])
    // The morning after it: at night nobody is told.
    vi.setSystemTime(new Date(morningAfter.getTime() - 8 * 3_600_000))
    expect(await bypass(() => tellPassed(new Date()))).toBe(0)
    vi.setSystemTime(morningAfter)
    const told = await Promise.all([bypass(() => tellPassed(new Date())), bypass(() => tellPassed(new Date()))])
    expect(told[0] + told[1]).toBe(1)
    expect(await bypass(() => tellPassed(new Date()))).toBe(0)
    expect((await inBell("manager")).filter((title) => title.startsWith("Müştəri söz verdiyi gün ödəmədi"))).toHaveLength(1)
    await bypass(() => runPlans(new Date()))
    expect(mail.letters.filter((letter) => letter.to === "a@example.az")).toHaveLength(1)
    as("manager")
    const all = (await answer(board(request("/api/v1/invoices/board"), {}))).body.data.groups.flatMap((group: { rows: { id: string; said: unknown }[] }) => group.rows) as { id: string; said: unknown }[]
    expect(all.find((row) => row.id === "a")!.said).toMatchObject({ kind: "later", passed: true })
  })

  it("the earlier chain of letters waits too, and goes on once a person has answered; «what goes today» of WhatsApp does not name it", async () => {
    await invoice("a", { dueDate: due(3), reminderPlan: { on: true, days: [-3] } })
    await bypass(() => prisma.journey.create({ data: { id: "chain-a", organizationId: ORG, name: "Zəncir", status: "active", triggerType: "invoice_chain", steps: { create: [{ id: "chain-step", stepOrder: 1, stepType: "send_email", config: { subject: "Hesab", body: "Ödəniş gözləyirik" } }] } } }))
    await bypass(() => prisma.journeyEnrollment.create({ data: { id: "enrolled-a", organizationId: ORG, journeyId: "chain-a", invoiceId: "a", currentStepId: "chain-step", status: "active", nextActionAt: new Date(Date.now() - 60_000) } }))
    const { processEnrollmentStep } = await import("@/lib/journey-engine")
    const { loadWhatsappPage } = await import("@/lib/invoices/whatsapp/page-store")
    const { runWithTenant } = await import("@/lib/rls-context")
    const goes = async () => (await runWithTenant(ORG, () => loadWhatsappPage(ORG, { userId: "user-manager", seesChat: () => true }, new Date(), { refresh: false }))).today.map((row) => row.id)
    const go = () => runWithTenant(ORG, () => processEnrollmentStep("enrolled-a", ORG))
    expect(await goes()).toEqual(["a"])

    await tell("a", { kind: "question", text: "Məbləğ düzdür?" })
    expect(await goes()).toEqual([])
    expect((await go()).status).toBe("waiting")
    expect(mail.letters).toEqual([])
    as("manager")
    await write("a", (await rows("a"))[0].id, "Bəli.")
    mail.letters = []
    expect(await goes()).toEqual(["a"])
    await bypass(() => prisma.journeyEnrollment.update({ where: { id: "enrolled-a" }, data: { nextActionAt: new Date(Date.now() - 60_000) } }))
    await go()
    expect(mail.letters.map((letter) => letter.subject)).toEqual(["Hesab"])
    await bypass(() => prisma.journey.deleteMany({}))
  })

  it("the promised day is the day of the forecast; a payment recorded later ends the word", async () => {
    await invoice("a", { dueDate: due(5) })
    const items = async () => {
      as("manager")
      const facts = (await answer(forecast(request("/api/finance/forecast?currency=AZN"), {}))).body.data as { items: { href: string | null; on: string; named?: boolean }[] }
      return facts.items.filter((item) => item.href === "/invoices/a").map((item) => [item.on, item.named ?? false])
    }
    expect(await items()).toEqual([[day(5), false]])
    await tell("a", { kind: "later", day: day(12) })
    expect(await items()).toEqual([[day(12), true]])
    await bypass(() => prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "a", amount: 40, currency: "AZN", paymentMethod: "bank_transfer", paymentDate: due(0), createdAt: new Date(Date.now() + 60_000) } }))
    expect(await items()).toEqual([[day(5), false]])
    expect((await shown("a")).word).toBeNull()
  })

  it("an invoice that is deleted takes the files of its customer with it", async () => {
    await invoice("a")
    await tell("a", { kind: "paid", day: day(0), file: new File([PDF], "tapsiriq.pdf", { type: "application/pdf" }) })
    const key = (await rows("a"))[0].fileKey!
    as("admin")
    expect((await remove(request("/api/v1/invoices/a", "DELETE"), { params: Promise.resolve({ id: "a" }) })).status).toBe(200)
    expect(await rows("a")).toEqual([])
    expect(readdirSync(path.join(uploads.root, "invoice-answers", ORG))).not.toContain(key)
  })

  it("the PDF of the page is in the language it is read in; an unknown one leaves the invoice's own", async () => {
    await invoice("a")
    const bytes = async (query: string) => { as(null); const got = await pdf(request(`/api/v1/public/invoices/token-a/pdf${query}`), token("a")); expect(got.status).toBe(200); return Buffer.from(await got.arrayBuffer()).length }
    const [own, az, ru, odd] = [await bytes(""), await bytes("?lang=az"), await bytes("?lang=ru"), await bytes("?lang=fr")]
    expect([az, odd]).toEqual([own, own])
    expect(ru).not.toBe(own)
  })

  it("the database itself refuses half an answer and a second open word", async () => {
    await invoice("a")
    const put = (data: Record<string, unknown>) => bypass(() => prisma.invoiceAnswer.create({ data: { organizationId: ORG, invoiceId: "a", ...data } as never }))
    await expect(put({ kind: "paid" })).rejects.toThrow(/invoice_answers_shape_check/)
    await expect(put({ kind: "question", day: due(0) })).rejects.toThrow(/invoice_answers_shape_check/)
    await expect(put({ kind: "later", day: due(1), fileName: "x", fileKey: "y", fileType: "z" })).rejects.toThrow(/invoice_answers_file_check/)
    await expect(put({ kind: "question", text: "?", state: "answered" })).rejects.toThrow(/invoice_answers_reply_check/)
    await put({ kind: "paid", day: due(0) })
    await expect(put({ kind: "later", day: due(1) })).rejects.toThrow(/Unique constraint/)
  })
})

/**
 * «WhatsApp xatırlatmaları» (owner 2026-12-28, docs/mockups/whatsapp-reminders) on a real Postgres under the tenant policy
 * and the CHECKs of its own migrations: switching on writes to nobody and hands Meta the texts; until Meta approves them,
 * and wherever WhatsApp cannot reach the customer, the reminder is a letter; a day of the plan is one message however many
 * runs meet it; the customer's answer holds the plan until a person decides; another organization sees none of it.
 *
 * Real handlers, RLS wrappers, letters and database; Meta, the mail server and the session are stand-ins.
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
  const name = `invoice_whatsapp_${process.pid}`
  const role = `invoice_whatsapp_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "invoice-whatsapp-fixture-only"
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
const ORG = "org-reminds"
const OTHER = "org-reminds-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATIONS = ["20270407100000_invoice_reminders", "20270417090000_invoice_whatsapp_reminders"].map((name) => path.join(ROOT, "prisma/migrations", name, "migration.sql"))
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "invoice-whatsapp-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

interface Sent { to: string; type: string; mark?: string; template: { name: string; language: { code: string }; components: { type: string; parameters: { text: string }[] }[] } }

pgDescribe("reminders from the company's own WhatsApp number on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type WithId = { params: Promise<{ id: string }> }
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant!: typeof import("@/lib/rls-context").runWithTenant
  let page!: Handler, turn!: Handler, test!: Handler, late!: Handler, bulk!: Handler, card!: Handler<WithId>, one!: Handler<WithId>, way!: Handler<WithId>, decide!: Handler<WithId>, plan!: Handler<WithId>, chat!: Handler<WithId>
  let runPlans!: typeof import("@/lib/invoices/remind").runInvoicePlans
  let watch!: typeof import("@/lib/invoices/whatsapp/switch").watchTexts
  let answers!: typeof import("@/lib/invoices/whatsapp/answers")
  let createdDb = false
  let createdRole = false

  /** Meta: what it holds of our texts, what was handed in, what was sent, and how it answers a message. */
  const meta = { texts: [] as { name: string; language: string; status: string; category: string }[], sent: [] as Sent[], refuse: null as number | null, number: 0 }
  const approve = (...languages: string[]) => { for (const text of meta.texts) if (languages.length === 0 || languages.includes(text.language)) text.status = "APPROVED" }

  const as = (role: string, organizationId = ORG) => { session.current = { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.az`, name: role } } }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) })
  const id = (value: string): WithId => ({ params: Promise.resolve({ id: value }) })
  const answer = async (response: Promise<Response>) => { const got = await response; return { status: got.status, body: await got.json() } }
  const reminders = (invoiceId: string): Promise<Record<string, unknown>[]> => bypass(() => prisma.invoiceReminder.findMany({ where: { invoiceId }, orderBy: { createdAt: "asc" } }))
  const due = (days: number) => new Date(`${new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`)
  const noon = (days = 0) => new Date(due(days).getTime() + 8 * 3_600_000)
  const iso = (date: Date) => date.toISOString().slice(0, 10)
  const run = (days = 0) => bypass(() => runPlans(noon(days)))
  const put = (body: unknown) => answer(turn(request("/api/v1/invoices/whatsapp", "PUT", body), {}))
  const look = async () => (await answer(page(request("/api/v1/invoices/whatsapp"), {}))).body.data
  const pageOf = (rows: { id: string }[]) => rows.map((row) => row.id)
  /** Switched on and approved, as after Meta's word. */
  async function working() { as("admin"); await put({ on: true, channelConfigId: "wa-1", days: [-3, 3, 14] }); approve(); await bypass(() => watch()); as("manager"); meta.sent = [] }

  async function invoice(key: string, over: Record<string, unknown> = {}) {
    const phone = `+99450555${String(++meta.number).padStart(4, "0")}`
    await bypass(async () => {
      await prisma.contact.create({ data: { id: `p-${key}`, organizationId: ORG, fullName: `Rəna ${key}`, phone } })
      await prisma.invoice.create({ data: {
        id: key, organizationId: ORG, invoiceNumber: `INV-${key}`, title: "Xidmət", status: "sent", totalAmount: 2360, paidAmount: 0, balanceDue: 2360, currency: "AZN", issueDate: due(-40), dueDate: due(-3), documentLanguage: "az",
        companyId: "c-1", contactId: `p-${key}`, recipientEmail: `${key}@example.az`, sentAt: due(-40), viewToken: `token-${key}`, createdBy: "user-manager", reminderPlan: { on: true, days: [3, 14] }, ...over,
      } })
    })
    return phone.replace("+", "")
  }

  beforeAll(async () => {
    // The suite stands at noon of the day it began in (Baku); the database keeps its own clock.
    vi.useFakeTimers({ toFake: ["Date"], now: noon() })
    process.env.NEXT_PUBLIC_APP_URL = "https://crm.example.az"
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'invoice-whatsapp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migrations themselves, not what `db push` made of the schema: their CHECKs and their policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "invoice_reminders"; ALTER TABLE "invoices" DROP COLUMN "reminderPlan";`)
    for (const file of MIGRATIONS) sql(scratch!.adminDb, readFileSync(file, "utf8"))
    sql(scratch!.adminDb, ["invoices", "companies", "contacts", "channel_configs", "social_conversations", "channel_messages", "whatsapp_templates", "notifications"].map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } })
      if (url.hostname !== "graph.facebook.com") throw new Error(`unexpected outbound request to ${url}`)
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (url.pathname.endsWith("/message_templates")) {
        if (!body) return reply({ data: meta.texts })
        meta.texts.push({ name: body.name, language: body.language, status: "PENDING", category: "UTILITY" })
        return reply({ id: String(meta.texts.length), status: "PENDING", category: "UTILITY" })
      }
      if (url.pathname.endsWith("/messages")) {
        if (meta.refuse) return reply({ error: { code: meta.refuse } }, 400)
        meta.sent.push({ ...body, mark: body.biz_opaque_callback_data })
        return reply({ messages: [{ id: `wamid.${++meta.number}` }] })
      }
      return reply({})
    })
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    const own = await import("@/app/api/v1/invoices/whatsapp/route")
    page = own.GET as Handler; turn = own.PUT as Handler
    test = (await import("@/app/api/v1/invoices/whatsapp/test/route")).POST as Handler
    const many = await import("@/app/api/v1/invoices/remind/route")
    late = many.GET as Handler; bulk = many.POST as Handler
    const single = await import("@/app/api/v1/invoices/[id]/remind/route")
    one = single.POST as Handler<WithId>; way = single.GET as Handler<WithId>
    const plans = await import("@/app/api/v1/invoices/[id]/reminder-plan/route")
    decide = plans.POST as Handler<WithId>; plan = plans.PUT as Handler<WithId>
    card = (await import("@/app/api/v1/invoices/[id]/route")).GET as Handler<WithId>
    chat = (await import("@/app/api/v1/invoices/[id]/whatsapp-chat/route")).GET as Handler<WithId>
    runPlans = (await import("@/lib/invoices/remind")).runInvoicePlans
    watch = (await import("@/lib/invoices/whatsapp/switch")).watchTexts
    answers = await import("@/lib/invoices/whatsapp/answers")
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true, omnichannel: true }, settings: { invoice: COMPANY } } })
        for (const role of ["admin", "manager"]) await prisma.user.create({ data: { id: key === ORG ? `user-${role}` : `${key}-${role}`, organizationId: key, email: `${role}@${key}.az`, name: role, role, passwordHash: "x", phone: role === "admin" ? "+994505559999" : null } })
      }
      await prisma.company.create({ data: { id: "c-1", organizationId: ORG, name: "«Sahil Kafe» MMC", phone: null } })
      await prisma.channelConfig.createMany({ data: [
        { id: "wa-1", organizationId: ORG, channelType: "whatsapp", configName: "Satış", isActive: true, phoneNumberId: "1001", businessAccountId: "waba-1", accessToken: "token-1", settings: { displayPhoneNumber: "+994 12 555 01 10" } },
        { id: "wa-other", organizationId: OTHER, channelType: "whatsapp", configName: "Başqa", isActive: true, phoneNumberId: "2002", businessAccountId: "waba-2", accessToken: "token-2", settings: {} },
      ] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  /** The clock of the suite goes on: what comes after stands after. */
  const later = (minutes = 1) => vi.setSystemTime(new Date(Date.now() + minutes * 60_000))

  beforeEach(async () => {
    vi.setSystemTime(noon())
    as("manager")
    mail.letters = []; mail.answer = { success: true }
    meta.texts = []; meta.sent = []; meta.refuse = null
    await bypass(async () => {
      await prisma.invoice.deleteMany({})
      await prisma.channelMessage.deleteMany({})
      await prisma.socialConversation.deleteMany({})
      await prisma.contact.deleteMany({})
      await prisma.whatsAppTemplate.deleteMany({})
      await prisma.notification.deleteMany({})
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { invoice: COMPANY, language: "az" } } })
    })
  })

  it("is switched on by an administrator, for a number of the company; it hands Meta the texts and writes to nobody", async () => {
    await invoice("a")
    expect((await look()).state).toBe("off")
    expect((await put({ on: true, channelConfigId: "wa-1" })).status).toBe(403)
    as("admin")
    // Another company's number is no number of this one.
    expect(await put({ on: true, channelConfigId: "wa-other" })).toMatchObject({ status: 422, body: { code: "NO_NUMBER" } })
    expect((await put({ on: true, channelConfigId: "wa-1", days: [3, 3] })).status).toBe(400)
    const { status, body } = await put({ on: true, channelConfigId: "wa-1", days: [-3, 3, 14] })
    expect([status, body.data.state, body.data.days, body.data.numbers]).toEqual([200, "waiting", [-3, 3, 14], [{ id: "wa-1", name: "Satış", phone: "+994 12 555 01 10" }]])
    expect(meta.texts.map((text) => `${text.name} ${text.language}`).sort()).toEqual(["az", "en", "ru"].flatMap((language) => [`ld_invoice_reminder_due ${language}`, `ld_invoice_reminder_late ${language}`]).sort())
    expect([meta.sent, mail.letters]).toEqual([[], []])
    const org: { settings: { invoice: Record<string, unknown> } } = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG } }))
    // The rest of the company's settings are where they were; new invoices start with these days.
    expect(org.settings.invoice).toMatchObject({ ...COMPANY, reminderPlan: { on: true, days: [-3, 3, 14] }, whatsappReminders: { on: true, channelConfigId: "wa-1", by: "user-admin" } })
    // Looked at again, the texts Meta holds are not handed in twice.
    await look()
    expect(meta.texts).toHaveLength(6)
  })

  it("is a letter until Meta approves the text; then a day of the plan is one message, however many runs meet it", async () => {
    const phone = await invoice("a", { dueDate: due(-3) })
    as("admin"); await put({ on: true, channelConfigId: "wa-1", days: [3, 14] })
    await run()
    expect([meta.sent.length, mail.letters.map((letter) => letter.to)]).toEqual([0, ["a@example.az"]])
    approve()
    expect(await bypass(() => watch())).toEqual({ asked: 1, ready: 1 })
    // Told once, to who switched it on.
    expect(await bypass(() => watch())).toEqual({ asked: 0, ready: 0 })
    const told: { userId: string; title: string }[] = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG }, select: { userId: true, title: true } }))
    expect(told).toEqual([{ userId: "user-admin", title: "WhatsApp xatırlatmaları işləyir" }])
    await Promise.all([run(11), run(11)])
    await run(11)
    expect(meta.sent).toHaveLength(1)
    expect(meta.sent[0]).toMatchObject({ to: phone, type: "template", template: { name: "ld_invoice_reminder_late", language: { code: "az" } } })
    const [body, button] = meta.sent[0].template.components
    expect(body.parameters.map((value) => value.text)).toEqual(["«Nümunə Servis» MMC", "INV-a", "2 360,00 AZN", expect.stringMatching(/^\d+ [a-z]+$/)])
    expect(button.parameters).toEqual([{ type: "text", text: "token-a" }])
    expect(mail.letters).toHaveLength(1)
    const [, second] = await reminders("a")
    expect(second).toMatchObject({ channel: "whatsapp", status: "sent", planDay: 14, sentBy: null, category: "UTILITY", recipient: `+${phone}` })
    // The message stands in the customer's conversation, marked as nobody's answer.
    const message = await bypass(() => prisma.channelMessage.findFirstOrThrow({ where: { organizationId: ORG } }))
    expect(message).toMatchObject({ direction: "outbound", conversationId: second.conversationId, externalId: second.waMessageId, metadata: { invoiceReminder: "a" } })
    expect(message.body).toContain("INV-a nömrəli hesab üzrə 2 360,00 AZN qalıb")
  })

  it("is a letter to whom WhatsApp cannot reach: no number, STOP, a language not approved yet, no due day", async () => {
    await working()
    const stopped = await invoice("stop")
    await invoice("bare"); await invoice("russian", { documentLanguage: "ru" }); await invoice("reach")
    await bypass(async () => {
      await prisma.contact.update({ where: { id: "p-bare" }, data: { phone: null } })
      await prisma.socialConversation.create({ data: { organizationId: ORG, platform: "whatsapp", externalId: stopped, channelConfigId: "wa-1", metadata: { whatsappOptedOut: true } } })
      await prisma.whatsAppTemplate.updateMany({ where: { language: "ru" }, data: { status: "PENDING" } })
    })
    expect(await run()).toMatchObject({ sent: 4, failed: 0 })
    expect(meta.sent.map((message) => message.template.components[0].parameters[1].text)).toEqual(["INV-reach"])
    expect(mail.letters.map((letter) => letter.to).sort()).toEqual(["bare@example.az", "russian@example.az", "stop@example.az"])
    expect((await answer(way(request("/api/v1/invoices/stop/remind"), id("stop")))).body.data).toMatchObject({ working: true, way: "email", why: "stopped", sentence: null })
    expect((await answer(way(request("/api/v1/invoices/reach/remind"), id("reach")))).body.data).toMatchObject({ way: "whatsapp", sentence: expect.stringContaining("INV-reach") })
  })

  it("a number without WhatsApp gets the same reminder by letter, and the next one goes there at once", async () => {
    await working()
    await invoice("a")
    meta.refuse = 131026
    await run()
    expect(await reminders("a")).toMatchObject([{ channel: "email", status: "sent", recipient: "a@example.az", planDay: 3, waProblem: "meta_131026" }])
    meta.refuse = null
    await run(11)
    expect([meta.sent.length, mail.letters.length]).toEqual([0, 2])
    expect((await look()).letters).toMatchObject([{ id: "a", way: "email", why: "no_whatsapp" }])
  })

  it("Meta says whether it arrived; what it refuses later goes by letter, once", async () => {
    await working()
    await invoice("a"); await invoice("b"); await invoice("mute", { recipientEmail: null })
    await run()
    const status = (key: string, word: string, code?: string) => tenant(ORG, async () => {
      const [row] = await reminders(key)
      await answers.recordReminderStatus(ORG, { messageId: String(row.waMessageId), status: word, mark: `invoice-reminder:${row.id}`, code })
    })
    await status("a", "read"); await status("a", "delivered")
    expect(await reminders("a")).toMatchObject([{ status: "read", readAt: expect.any(Date) }])
    await status("b", "failed", "131026"); await status("b", "failed", "131026")
    expect(await reminders("b")).toMatchObject([{ channel: "email", status: "sent", waProblem: "meta_131026" }])
    expect(mail.letters.map((letter) => letter.to)).toEqual(["b@example.az"])
    await status("mute", "failed", "131047")
    expect(await reminders("mute")).toMatchObject([{ channel: "whatsapp", status: "failed", error: "WHATSAPP_FAILED" }])
    // Another organization's callback changes nothing here.
    const [row] = await reminders("a")
    await tenant(OTHER, () => answers.recordReminderStatus(OTHER, { messageId: String(row.waMessageId), status: "failed" }))
    expect(await reminders("a")).toMatchObject([{ status: "read" }])
  })

  it("the customer's answer holds the plan, tells who made the invoice, and a person says when to go on", async () => {
    await working()
    const phone = await invoice("a", { dueDate: due(-3), reminderPlan: { on: true, days: [3, 5, 14] } })
    await run()
    const [{ conversationId }] = await reminders("a") as { conversationId: string }[]
    later()
    await bypass(() => prisma.channelMessage.create({ data: { createdAt: new Date(), organizationId: ORG, channelConfigId: "wa-1", channelType: "whatsapp", direction: "inbound", from: "Rəna", to: "system", body: "Ayın 30-da köçürəcəyik", status: "delivered", conversationId, metadata: { waPhone: phone } } }))
    await tenant(ORG, () => answers.noteReminderAnswer(ORG, conversationId))
    await tenant(ORG, () => answers.noteReminderAnswer(ORG, conversationId))
    const told: { userId: string; message: string }[] = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityId: "a" }, select: { userId: true, message: true } }))
    expect(told).toEqual([{ userId: "user-manager", message: expect.stringContaining("INV-a") }])
    expect((await look()).answered).toMatchObject([{ id: "a", reply: { text: "Ayın 30-da köçürəcəyik", conversationId } }])
    expect((await answer(chat(request("/api/v1/invoices/a/whatsapp-chat"), id("a")))).body.data.messages.map((message: { own: boolean }) => message.own)).toEqual([true, false])
    await run(2)
    expect(meta.sent).toHaveLength(1)
    later()
    // «In three days»: that day and nothing before it; the plan's own later day stays.
    const said = await answer(decide(request("/api/v1/invoices/a/reminder-plan", "POST", { act: "again", in: 3 }), id("a")))
    expect(said.body.data).toMatchObject({ on: true, again: iso(due(3)) })
    expect((await look()).answered).toEqual([])
    await run(2)
    expect(meta.sent).toHaveLength(1)
    await run(3)
    expect(meta.sent).toHaveLength(2)
    expect((await reminders("a")).map((row) => row.planDay)).toEqual([3, 6])
    await run(11)
    expect(meta.sent).toHaveLength(3)
    expect((await answer(decide(request("/api/v1/invoices/a/reminder-plan", "POST", { act: "stop" }), id("a")))).body.data).toMatchObject({ on: false })
  })

  it("one day is taken out for one invoice and put back; the days changed on the card keep it", async () => {
    await working()
    await invoice("a", { dueDate: due(-3), reminderPlan: { on: true, days: [3, 14] } })
    const say = (body: unknown) => answer(decide(request("/api/v1/invoices/a/reminder-plan", "POST", body), id("a")))
    expect(await look()).toMatchObject({ today: [{ id: "a", day: 3, way: "whatsapp" }], next: [] })
    await say({ act: "skip", day: 3 })
    expect(await look()).toMatchObject({ today: [], next: [{ id: "a", day: 14, on: iso(due(11)) }] })
    await run()
    expect(meta.sent).toEqual([])
    expect((await answer(plan(request("/api/v1/invoices/a/reminder-plan", "PUT", { on: true, days: [3, 20] }), id("a")))).body.data).toEqual({ on: true, days: [3, 20], skip: [3] })
    await say({ act: "unskip", day: 3 })
    await run()
    expect(meta.sent).toHaveLength(1)
  })

  it("«remind the late ones»: each its own way; who has answered is marked, and the statuses can be asked for", async () => {
    await working()
    await invoice("a", { reminderPlan: null }); await invoice("b", { reminderPlan: null, recipientEmail: null }); await invoice("c", { reminderPlan: null })
    await bypass(() => prisma.contact.update({ where: { id: "p-c" }, data: { phone: null } }))
    const first = (await answer(late(request("/api/v1/invoices/remind"), {}))).body.data
    expect(first).toMatchObject({ working: true, priceUsd: 0.0212, sentence: expect.stringContaining("Salam!") })
    expect(Object.fromEntries(first.rows.map((row: { id: string; way: string; why: string | null; answered: boolean }) => [row.id, [row.way, row.why, row.answered]]))).toEqual({ a: ["whatsapp", null, false], b: ["whatsapp", null, false], c: ["email", "no_phone", false] })
    const sent = (await answer(bulk(request("/api/v1/invoices/remind", "POST", { invoiceIds: ["a", "b", "c"] }), {}))).body.data
    expect([sent.sent, sent.failed, sent.reminders.map((row: { invoiceId: string; way: string }) => [row.invoiceId, row.way])]).toEqual([3, [], [["a", "whatsapp"], ["b", "whatsapp"], ["c", "email"]]])
    const statuses = (await answer(late(request(`/api/v1/invoices/remind?ids=${sent.reminders.map((row: { reminderId: string }) => row.reminderId).join(",")}`), {}))).body.data.statuses
    expect(statuses).toHaveLength(3)
    // A second press writes to nobody.
    expect((await answer(bulk(request("/api/v1/invoices/remind", "POST", { invoiceIds: ["a", "b", "c"] }), {}))).body.data.sent).toBe(0)
    expect(meta.sent).toHaveLength(2)
    // One invoice from its own form, in the approved words.
    await invoice("d", { reminderPlan: null })
    expect((await answer(one(request("/api/v1/invoices/d/remind", "POST", { channel: "whatsapp", by: "company" }), id("d")))).body.data).toMatchObject({ went: "whatsapp", instead: false })
    expect((await answer(card(request("/api/v1/invoices/d"), id("d")))).body.data).toMatchObject({ whatsapp: true, reminders: [{ channel: "whatsapp", status: "sent", byItself: false }] })
  })

  it("a customer a person gave time to stands unticked in «remind the late ones» until the day comes", async () => {
    await working()
    const since = new Date(Date.now() - 3_600_000)
    const said = async (key: string, reminderPlan: Record<string, unknown>) => {
      await invoice(key, { reminderPlan: { days: [3], since: since.toISOString(), ...reminderPlan } })
      await bypass(() => prisma.invoiceReminder.create({ data: { organizationId: ORG, invoiceId: key, sentBy: "u", channel: "whatsapp", status: "read", createdAt: new Date(Date.now() - 5 * DAY), repliedAt: new Date(since.getTime() - 60_000) } }))
    }
    await said("a", { on: true, again: iso(due(3)) }); await said("b", { on: false }); await said("c", { on: true, again: iso(due(0)) })
    const { rows } = (await answer(late(request("/api/v1/invoices/remind"), {}))).body.data
    expect(Object.fromEntries(rows.map((row: { id: string; answered: boolean; putOff: string | null }) => [row.id, [row.answered, row.putOff]]))).toEqual({ a: [false, iso(due(3))], b: [false, "never"], c: [false, null] })
  })

  it("the page counts what arrived and what was paid after it; who may not read the inbox sees no words", async () => {
    await working()
    await invoice("a"); await invoice("b")
    await run()
    const [a] = await reminders("a")
    await tenant(ORG, () => answers.recordReminderStatus(ORG, { messageId: String(a.waMessageId), status: "read" }))
    await bypass(() => prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "a", amount: 100, currency: "AZN", paymentMethod: "bank_transfer", paymentDate: due(0), createdBy: "user-manager" } }))
    expect((await look()).month).toEqual({ sent: 2, arrived: 1, read: 1, paid: 1, costUsd: 0.02 })
    const [b] = await reminders("b") as { conversationId: string }[]
    await tenant(ORG, () => answers.noteReminderAnswer(ORG, b.conversationId))
    // The company has no inbox: an answer came, and that is all that is said.
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, finance: true, omnichannel: false } } }))
    try {
      expect((await look()).answered).toMatchObject([{ id: "b", reply: { text: null, conversationId: null } }])
      expect((await answer(chat(request("/api/v1/invoices/b/whatsapp-chat"), id("b")))).body.data).toBeNull()
    } finally { await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, finance: true, omnichannel: true } } })) }
    as("admin", OTHER)
    expect(await look()).toMatchObject({ state: "off", month: { sent: 0 }, answered: [], today: [], letters: [], numbers: [{ id: "wa-other" }] })
    expect((await answer(way(request("/api/v1/invoices/a/remind"), id("a")))).status).toBe(404)
  })

  it("the trial message goes to whoever presses, and is no reminder", async () => {
    await working()
    await invoice("a")
    const press = () => answer(test(request("/api/v1/invoices/whatsapp/test", "POST", { kind: "late" }), {}))
    expect(await press()).toMatchObject({ status: 422, body: { code: "NO_PHONE" } })
    as("admin")
    expect((await press()).body.data).toEqual({ phone: "+994 50 ••• •• 99" })
    expect(meta.sent.map((message) => message.to)).toEqual(["994505559999"])
    expect(await reminders("a")).toEqual([])
  })

  it("the database refuses a letter that «arrived», and keeps the words it knows", async () => {
    await invoice("a")
    const write = (data: Record<string, unknown>) => bypass(() => prisma.invoiceReminder.create({ data: { organizationId: ORG, invoiceId: "a", sentBy: "u", channel: "email", ...data } }))
    await expect(write({ status: "read" })).rejects.toThrow(/invoice_reminders_arrived_check/)
    await expect(write({ status: "gone" })).rejects.toThrow(/invoice_reminders_status_check/)
    await write({ status: "delivered", channel: "whatsapp" })
  })
})

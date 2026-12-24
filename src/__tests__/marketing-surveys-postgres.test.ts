/**
 * «Опросы» on a real Postgres, under the tenant policy (owner 2026-12-23, «Да, начни»): whom a survey asks,
 * how often, in which language, and whose answer comes back.
 *
 * Stood in for: Resend (`fetch` to api.resend.com), the SMS provider and the AI that reads a comment's mood.
 * Everything on our side is real: the send route, the public answer, the paid invoice, the ticket's survey and
 * its catch-up job, the bell, and the migration run by a role the policy binds.
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55677:5432 postgres:16
 *   MARKETING_EVENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55677/postgres
 * CI: «Marketing events and surveys database gate» in `static-checks` and in the deploy.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MARKETING_EVENTS_TEST_DATABASE_URL
if (!adminUrl && process.env.MARKETING_EVENTS_DB_GATE === "required") {
  throw new Error("MARKETING_EVENTS_TEST_DATABASE_URL is required by the marketing events and surveys database gate")
}

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "marketing-surveys-test-secret"
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.RESEND_API_KEY = "re_test"
  process.env.EMAIL_FROM_ADDRESS = "news@mail.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  const admin = process.env.MARKETING_EVENTS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `marketing_surveys_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "surveys-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/rate-limit", async (importOriginal) => ({ ...(await importOriginal<object>()), checkRateLimit: () => true }))
vi.mock("@/lib/sentiment", async (importOriginal) => ({ ...(await importOriginal<object>()), classifySentiment: vi.fn(async () => "neutral") }))
const sms = vi.hoisted(() => ({ sent: [] as Array<{ to: string; message: string }> }))
vi.mock("@/lib/sms", () => ({ isSmsConfigured: async () => true, sendSms: async ({ to, message }: { to: string; message: string }) => { sms.sent.push({ to, message }); return { success: true } } }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-surveys"
const OTHER = "org-surveys-other"
const RLS_TABLES = ["surveys", "survey_responses", "contacts", "tickets", "channel_preferences", "survey_unsubscribes", "notifications"]
const MIGRATION = "prisma/migrations/20270318090000_survey_invitations/migration.sql"
const REMINDER_MIGRATION = "prisma/migrations/20270322090000_survey_invitation_reminder/migration.sql"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string): string {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  return result.stdout
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "surveys-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type Letter = { to: string; from: string; subject: string; html: string; headers: Record<string, string> }
const mail = { letters: [] as Letter[], refuses: new Set<string>() }
async function fakeResend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input)
  if (url !== "https://api.resend.com/emails") throw new Error(`unexpected fetch ${url}`)
  const body = JSON.parse(String(init?.body)) as Letter & { to: string | string[] }
  const to = Array.isArray(body.to) ? body.to[0] : body.to
  await new Promise((resolve) => setTimeout(resolve, 5))
  if (mail.refuses.has(to)) return new Response(JSON.stringify({ message: "mailbox is unavailable" }), { status: 422, headers: { "content-type": "application/json" } })
  mail.letters.push({ to, from: body.from, subject: body.subject, html: body.html, headers: body.headers ?? {} })
  return new Response(JSON.stringify({ id: `re_${mail.letters.length}` }), { status: 200, headers: { "content-type": "application/json" } })
}

;(scratch ? describe : describe.skip)("surveys on a real Postgres", () => {
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/surveys/route")
  let one!: typeof import("@/app/api/v1/surveys/[id]/route")
  let send!: typeof import("@/app/api/v1/surveys/[id]/send/route").POST
  let results!: typeof import("@/app/api/v1/surveys/[id]/results/route").GET
  let remind!: typeof import("@/app/api/v1/surveys/[id]/remind/route").POST
  let open!: typeof import("@/app/api/v1/public/surveys/[slug]/route")
  let pay!: typeof import("@/app/api/v1/invoices/[id]/payments/route").POST
  let triggers!: typeof import("@/lib/survey-triggers")
  let created = false

  const inOrg = <T,>(fn: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, fn) as Promise<T>
  const bypass = <T,>(fn: () => Promise<T>) => rls.runWithRlsBypass(fn) as Promise<T>
  const as = (role: string, organizationId = ORG) => {
    session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const read = async (answer: Response | Promise<Response>): Promise<{ status: number; body: Json; data: Json }> => {
    const response = await answer
    const body = await response.json()
    return { status: response.status, body, data: body.data }
  }
  const newSurvey = async (data: Json = {}): Promise<Json> => {
    const { data: survey } = await read(list.POST(req("/api/v1/surveys", "POST", { name: "Razılıq", type: "nps", ...data })))
    await one.PUT(req(`/api/v1/surveys/${survey.id}`, "PUT", { status: "active" }), { params: Promise.resolve({ id: survey.id }) })
    return survey
  }
  const press = (id: string, body: Json) => read(send(req(`/api/v1/surveys/${id}/send`, "POST", body), { params: Promise.resolve({ id }) }))
  const resultsOf = (id: string) => read(results(req(`/api/v1/surveys/${id}/results`), { params: Promise.resolve({ id }) }))
  const remindAll = (id: string) => read(remind(req(`/api/v1/surveys/${id}/remind`, "POST", {}), { params: Promise.resolve({ id }) }))
  const linkIn = (text: string) => new URL(/https:\/\/app\.test\/s\/[^\s"<]+/.exec(text)![0].replace(/&amp;/g, "&"))
  const answer = (slug: string, body: Json) => read(open.POST(req(`/api/v1/public/surveys/${slug}`, "POST", body), { params: Promise.resolve({ slug }) }))
  const look = (slug: string, query: string) => read(open.GET(req(`/api/v1/public/surveys/${slug}${query}`), { params: Promise.resolve({ slug }) }))
  const invitations = (surveyId: string): Promise<Json[]> => bypass(() => prisma.surveyInvitation.findMany({ where: { surveyId }, orderBy: [{ createdAt: "asc" }, { email: { sort: "asc", nulls: "last" } }] }))
  const responses = (surveyId: string): Promise<Json[]> => bypass(() => prisma.surveyResponse.findMany({ where: { surveyId } }))
  const eventually = async (check: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 100; i += 1) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)) }
    throw new Error("it never happened")
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'surveys-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    created = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `DROP TABLE "survey_invitations"; ALTER TABLE "survey_responses" DROP COLUMN "invitationId";`)
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE, CREATE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      ALTER TABLE "surveys" OWNER TO "${scratch!.role}"; ALTER TABLE "survey_responses" OWNER TO "${scratch!.role}"; ALTER TABLE "contacts" OWNER TO "${scratch!.role}";`)
    sql(scratch!.appDb, readFileSync(path.join(ROOT, MIGRATION), "utf8"))
    sql(scratch!.appDb, readFileSync(path.join(ROOT, REMINDER_MIGRATION), "utf8"))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/surveys/route")
    one = await import("@/app/api/v1/surveys/[id]/route")
    send = (await import("@/app/api/v1/surveys/[id]/send/route")).POST
    results = (await import("@/app/api/v1/surveys/[id]/results/route")).GET
    remind = (await import("@/app/api/v1/surveys/[id]/remind/route")).POST
    open = await import("@/app/api/v1/public/surveys/[slug]/route")
    pay = (await import("@/app/api/v1/invoices/[id]/payments/route")).POST
    triggers = await import("@/lib/survey-triggers")
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id === ORG ? "Studiya" : "Other", slug: id, modules: { crm: true, marketing: true, finance: true, support: true }, settings: { language: "az", timezone: "Asia/Baku" } } })
      }
      await prisma.user.createMany({ data: [
        { id: `admin-${ORG}`, organizationId: ORG, email: "admin@studiya.test", name: "Leyla", passwordHash: "-", role: "admin", preferredLanguage: "ru" },
        { id: `manager-${ORG}`, organizationId: ORG, email: "manager@studiya.test", name: "Orxan", passwordHash: "-", role: "manager" },
      ] })
      await prisma.contact.createMany({ data: [
        { id: "c-aynur", organizationId: ORG, fullName: "Aynur", email: "Aynur@x.test", phone: "+994501112233", tags: ["vip"], isActive: true },
        { id: "c-ivan", organizationId: ORG, fullName: "Иван", email: "ivan@x.test", preferredLanguage: "ru", tags: ["vip"], isActive: true },
        { id: "c-refuses", organizationId: ORG, fullName: "Kamran", email: "kamran@x.test", tags: ["vip"], isActive: true },
        { id: "c-left", organizationId: ORG, fullName: "Left", email: "left@x.test", tags: ["vip"], isActive: true },
        { id: "c-plain", organizationId: ORG, fullName: "Plain", email: "plain@x.test", tags: [], isActive: true },
        { id: "c-stop", organizationId: ORG, fullName: "Stop", phone: "050 999 88 77", tags: ["phones"], isActive: true },
        { id: "c-phone", organizationId: ORG, fullName: "Phone", phone: "+994505556677", tags: ["phones"], isActive: true },
        ...Array.from({ length: 30 }, (_, index) => ({ id: `c-many-${index}`, organizationId: ORG, fullName: `Many ${index}`, email: `many${index}@x.test`, tags: ["many"], isActive: true })),
        { id: "c-foreign", organizationId: OTHER, fullName: "Foreign", email: "foreign@x.test", tags: ["vip"], isActive: true },
      ] })
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: "c-refuses", channel: "email", isOptedIn: false } })
      await prisma.surveyUnsubscribe.createMany({ data: [
        { organizationId: ORG, email: "left@x.test", surveyId: null, reason: "unsubscribe_page" },
        { organizationId: ORG, phone: "+994509998877", surveyId: null, reason: "sms_stop" },
      ] })
      await prisma.contactSegment.createMany({ data: ["vip", "many", "phones"].map((tag) => ({ id: `s-${tag}`, organizationId: ORG, name: tag, conditions: { tag } })) })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (created) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (scratch) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
  }, 60_000)

  beforeEach(() => {
    mail.letters = []
    mail.refuses.clear()
    sms.sent = []
    vi.stubGlobal("fetch", vi.fn(fakeResend))
    as("manager")
  })

  it("without the company's own mail nobody is asked and nobody counts as asked", async () => {
    const survey = await newSurvey()
    // Written in the company's language from the first day.
    expect(survey.questions[0].label).toBe("Bizi dostunuza və ya həmkarınıza nə dərəcədə tövsiyə edərdiniz?")
    expect(survey.thankYouText).toBe("Rəyiniz üçün təşəkkür edirik!")
    expect((await press(survey.id, { segmentId: "s-vip", preview: true })).data).toMatchObject({ willAsk: 2, refused: 2, mailReady: false })
    const answerOfPress = await press(survey.id, { segmentId: "s-vip" })
    expect(answerOfPress).toMatchObject({ status: 422, body: { code: "MAIL_NOT_CONNECTED" } })
    expect(mail.letters).toEqual([])
    expect(await invitations(survey.id)).toEqual([])
  })

  describe("with the company's mail connected", () => {
    beforeAll(async () => {
      await bypass(() => prisma.orgMailDomain.create({
        data: { organizationId: ORG, domain: "studiya.test", providerDomainId: "dom_1", fromEmail: "salam@studiya.test", fromName: "Studiya", replyTo: "", status: "verified", verifiedAt: new Date(), checkedAt: new Date(), records: [] },
      }))
    })

    it("a segment is the segment: only its people, each in their language, nobody who refused", async () => {
      const survey = await newSurvey()
      expect((await press(survey.id, { segmentId: "s-vip", preview: true })).data).toMatchObject({ willAsk: 2, asked: 0, refused: 2, mailReady: true, from: { email: "salam@studiya.test" } })
      expect((await press(survey.id, { segmentId: "s-vip" })).data).toEqual({ sent: 2, failed: 0, refused: 0, remaining: 0, skipped: { refused: 2, asked: 0, answered: 0 } })
      expect(mail.letters.map((letter) => letter.to).sort()).toEqual(["Aynur@x.test", "ivan@x.test"])

      const aynur = mail.letters.find((letter) => letter.to === "Aynur@x.test")!
      expect(aynur.from).toContain("salam@studiya.test")
      expect(aynur.html).toContain("Cavab vermək")
      expect(aynur.html).toContain("Aynur")
      expect(aynur.html).not.toContain("{{")
      expect(aynur.headers["List-Unsubscribe"]).toBeTruthy()
      const link = linkIn(aynur.html)
      expect(link.searchParams.get("lang")).toBe("az")
      // No address travels in the link.
      expect([...link.searchParams.keys()].sort()).toEqual(["i", "lang"])
      const ivan = mail.letters.find((letter) => letter.to === "ivan@x.test")!
      expect(ivan.html).toContain("Ответить")
      expect(linkIn(ivan.html).searchParams.get("lang")).toBe("ru")

      // Pressed again: they were asked today.
      mail.letters = []
      expect((await press(survey.id, { segmentId: "s-vip" })).data).toMatchObject({ sent: 0, remaining: 0, skipped: { asked: 2 } })
      expect((await press(survey.id, { segmentId: "s-vip", preview: true })).data).toMatchObject({ willAsk: 0, asked: 2 })
      expect(mail.letters).toEqual([])
      // Ninety days later they are asked again.
      await bypass(() => prisma.surveyInvitation.updateMany({ where: { surveyId: survey.id }, data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } }))
      expect((await press(survey.id, { segmentId: "s-vip" })).data.sent).toBe(2)
    })

    it("a deleted or foreign segment asks nobody", async () => {
      const survey = await newSurvey()
      expect(await press(survey.id, { segmentId: "s-none" })).toMatchObject({ status: 422, body: { code: "SEGMENT_MISSING" } })
      as("manager", OTHER)
      expect((await press(survey.id, { segmentId: "s-vip" })).status).toBe(404)
      expect(mail.letters).toEqual([])
    })

    it("a long list goes in parts of one press, and two people pressing at once ask nobody twice", async () => {
      const survey = await newSurvey()
      mail.refuses.add("many0@x.test")
      const batchId = crypto.randomUUID()
      const first = (await press(survey.id, { segmentId: "s-many", batchId })).data
      expect(first).toMatchObject({ remaining: 5 })
      expect(first.sent + first.failed).toBe(25)
      const second = (await press(survey.id, { segmentId: "s-many", batchId })).data
      expect(second).toMatchObject({ sent: 5, failed: 0, remaining: 0 })
      // The letter the mail did not take is not tried in the same press, and can be sent by the next one.
      mail.refuses.clear()
      expect((await press(survey.id, { segmentId: "s-many" })).data).toMatchObject({ sent: 1, skipped: { asked: 29 } })

      const other = await newSurvey()
      mail.letters = []
      await Promise.all([press(other.id, { segmentId: "s-vip" }), press(other.id, { segmentId: "s-vip" })])
      expect(mail.letters).toHaveLength(2)
    })

    it("an answer knows its client; the same link revises it; somebody else's link and address open nothing", async () => {
      const survey = await newSurvey()
      await press(survey.id, { segmentId: "s-vip" })
      const token = linkIn(mail.letters.find((letter) => letter.to === "Aynur@x.test")!.html).searchParams.get("i")!
      expect((await answer(survey.publicSlug, { invitation: token, score: 9, comment: "Yaxşıdır", answers: { score: 9 } })).status).toBe(200)
      expect(await responses(survey.id)).toMatchObject([{ contactId: "c-aynur", email: "Aynur@x.test", channel: "email", score: 9, category: "promoter" }])

      await Promise.all([answer(survey.publicSlug, { invitation: token, score: 7 }), answer(survey.publicSlug, { invitation: token, score: 7 })])
      expect(await responses(survey.id)).toMatchObject([{ score: 7, category: "passive" }])
      expect((await look(survey.publicSlug, `?i=${token}`)).data.priorResponse).toMatchObject({ score: 7 })
      // By her address alone nobody reads what she answered, and nobody changes it.
      expect((await look(survey.publicSlug, "?e=aynur@x.test")).data.priorResponse).toBeNull()
      await answer(survey.publicSlug, { email: "Aynur@x.test", score: 1 })
      expect((await responses(survey.id)).find((row) => row.contactId === "c-aynur")).toMatchObject({ score: 7 })

      for (const bad of [`${token}x`, token.replace(/^c/, "d"), "nonsense"]) expect((await answer(survey.publicSlug, { invitation: bad, score: 1 })).status).toBe(404)
      const another = await newSurvey()
      expect((await answer(another.publicSlug, { invitation: token, score: 1 })).status).toBe(404)
      // Whoever answered is not asked by the next press.
      expect((await press(survey.id, { emails: ["aynur@x.test"] })).data).toMatchObject({ sent: 0, skipped: { answered: 1 } })
    })

    it("reminds once, by the same link, those who were asked two days ago and have not answered", async () => {
      const survey = await newSurvey()
      await press(survey.id, { segmentId: "s-vip" })
      expect(mail.letters).toHaveLength(2)
      // The day it was sent nobody is reminded.
      expect((await resultsOf(survey.id)).data.sent).toMatchObject({ invited: 2, answered: 0, remind: 0 })
      expect((await remindAll(survey.id)).data).toMatchObject({ sent: 0, remaining: 0 })
      await bypass(() => prisma.surveyInvitation.updateMany({ where: { surveyId: survey.id }, data: { sentAt: new Date(Date.now() - 3 * 86_400_000) } }))
      const toIvan = mail.letters.find((letter) => letter.to.includes("ivan"))!
      const toAynur = mail.letters.find((letter) => letter.to.toLowerCase().includes("aynur"))!
      await answer(survey.publicSlug, { score: 9, invitation: linkIn(toIvan.html).searchParams.get("i") })
      expect((await resultsOf(survey.id)).data.sent).toMatchObject({ invited: 2, answered: 1, remind: 1 })
      mail.letters = []
      // Two people press at once: one letter, with the very link of the first one.
      const presses = await Promise.all([remindAll(survey.id), remindAll(survey.id)])
      expect(presses.reduce((sum, one) => sum + one.data.sent, 0)).toBe(1)
      expect(mail.letters).toHaveLength(1)
      expect(mail.letters[0].to.toLowerCase()).toContain("aynur")
      expect(mail.letters[0].html).toContain("hələ açıqdır")
      expect(linkIn(mail.letters[0].html).href).toBe(linkIn(toAynur.html).href)
      expect((await remindAll(survey.id)).data).toMatchObject({ sent: 0, remaining: 0 })
      // It is no new invitation: she was asked once.
      expect(await invitations(survey.id)).toHaveLength(2)
      as("viewer")
      expect((await remindAll(survey.id)).status).toBe(403)
      expect((await resultsOf(survey.id)).data).toMatchObject({ setup: null, sent: { remind: 0 }, can: { edit: false } })
    })

    it("an address typed by hand of somebody in the contacts is that contact", async () => {
      const survey = await newSurvey()
      await press(survey.id, { emails: ["AYNUR@x.test", "stranger@x.test"] })
      expect((await invitations(survey.id)).map((row) => [row.email, row.contactId])).toEqual([["AYNUR@x.test", "c-aynur"], ["stranger@x.test", null]])
    })

    it("a paid invoice asks its contact once, whichever invoice comes next", async () => {
      const survey = await newSurvey({ triggers: { afterInvoicePaid: true } })
      as("admin")
      const invoice = (id: string) => bypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: "Xidmət", status: "sent", totalAmount: 100, balanceDue: 100, currency: "AZN", contactId: "c-ivan", issueDate: new Date() } }))
      const payIn = (id: string, amount: number) => read(pay(req(`/api/v1/invoices/${id}/payments`, "POST", { amount, currency: "AZN", paymentMethod: "cash", paymentDate: new Date().toISOString() }), { params: Promise.resolve({ id }) } as never))
      await invoice("inv-1")
      expect((await payIn("inv-1", 40)).status).toBeLessThan(300)
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(await invitations(survey.id)).toEqual([])
      await payIn("inv-1", 60)
      await eventually(async () => (await invitations(survey.id))[0]?.status === "sent")
      expect(await invitations(survey.id)).toMatchObject([{ contactId: "c-ivan", reason: "invoice" }])
      expect(mail.letters.filter((letter) => letter.subject === "Razılıq").map((letter) => letter.to)).toEqual(["ivan@x.test"])

      await invoice("inv-2")
      await payIn("inv-2", 100)
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(await invitations(survey.id)).toHaveLength(1)
    })

    it("each ticket asks once, its answer reaches the ticket, and the catch-up job does not ask again", async () => {
      const survey = await newSurvey({ type: "csat", triggers: { afterTicketResolve: true } })
      const ticket = (id: string) => bypass(() => prisma.ticket.create({ data: { id, organizationId: ORG, ticketNumber: id, subject: "Kömək", status: "resolved", resolvedAt: new Date(Date.now() - 60 * 60_000), contactId: "c-aynur" } }))
      await ticket("t-1")
      const resolved = { id: "t-1", contactId: "c-aynur", ticketNumber: "t-1", source: "email" }
      await inOrg(() => triggers.triggerSurveysOnTicketResolved(ORG, resolved))
      await inOrg(() => triggers.triggerSurveysOnTicketResolved(ORG, resolved))
      expect(await invitations(survey.id)).toMatchObject([{ ticketId: "t-1", contactId: "c-aynur", reason: "ticket", status: "sent" }])
      const { runPostResolutionSurveyScan } = await import("@/lib/queue/jobs/post-resolution-survey")
      const scan = await bypass(() => runPostResolutionSurveyScan(prisma as never, (target, contact) => triggers.askAboutTicket({ orgId: target.organizationId, surveyId: target.surveyId, ticketId: target.ticketId, contact, channel: "email" })))
      expect(scan).toMatchObject({ surveysSent: 0, errors: 0 })

      const token = linkIn(mail.letters[0].html).searchParams.get("i")!
      expect((await answer(survey.publicSlug, { invitation: token, score: 6 })).status).toBe(400) // CSAT ends at five
      await answer(survey.publicSlug, { invitation: token, score: 2, comment: "Gec oldu" })
      expect(await bypass(() => prisma.ticket.findFirst({ where: { id: "t-1" }, select: { satisfactionRating: true, satisfactionComment: true } }))).toEqual({ satisfactionRating: 2, satisfactionComment: "Gec oldu" })
      // Another ticket of the same client is another question.
      await ticket("t-2")
      await inOrg(() => triggers.triggerSurveysOnTicketResolved(ORG, { ...resolved, id: "t-2", ticketNumber: "t-2" }))
      expect(await invitations(survey.id)).toHaveLength(2)
    })

    it("a low score reaches those who answer for clients, each in their own language", async () => {
      const survey = await newSurvey({ name: "Rəy" })
      await press(survey.id, { contactIds: ["c-aynur"] })
      const token = linkIn(mail.letters[0].html).searchParams.get("i")!
      mail.letters = []
      await answer(survey.publicSlug, { invitation: token, score: 3, comment: "Çox gözlədim" })
      const bell = (userId: string): Promise<Json[]> => bypass(() => prisma.notification.findMany({ where: { userId, entityId: survey.id } }))
      await eventually(async () => (await bell(`admin-${ORG}`)).length > 0 && (await bell(`manager-${ORG}`)).length > 0)
      expect((await bell(`admin-${ORG}`))[0]).toMatchObject({ title: "Низкая оценка: 3 из 10", message: "Опрос «Rəy». Aynur: Çox gözlədim" })
      expect((await bell(`manager-${ORG}`))[0].title).toBe("Aşağı bal: 10-dan 3")
      await eventually(() => mail.letters.length >= 2)
      expect(mail.letters.map((letter) => letter.to).sort()).toEqual(["admin@studiya.test", "manager@studiya.test"])
      // Pressed in the bell, it opens this survey: until 2026-12-24 the row had no address, and the letter led to the list.
      as("admin")
      const { GET } = await import("@/app/api/v1/notifications/route")
      const rows: Json[] = (await read(GET(req("/api/v1/notifications")))).data.notifications
      expect(rows.find((row) => row.title === "Низкая оценка: 3 из 10")).toMatchObject({ url: `/surveys/${survey.id}` })
      expect(mail.letters[0].html).toContain(`/surveys/${survey.id}`)
    })
  })

  it("an SMS does not go to a number that answered STOP, however the card writes it", async () => {
    const survey = await newSurvey()
    expect((await press(survey.id, { channel: "sms", segmentId: "s-phones" })).data).toMatchObject({ sent: 1, skipped: { refused: 1 } })
    expect(sms.sent).toHaveLength(1)
    expect(sms.sent[0].to).toBe("+994505556677")
    // The link is the last word: some providers glue the rest to it.
    expect(sms.sent[0].message).toMatch(/^Razılıq\. Sorğu almamaq üçün STOP yazın\. https:\/\/app\.test\/s\/\S+$/)
  })

  it("figures and rights: satisfaction has no NPS, a salesperson sends nothing, a deleted client leaves no address", async () => {
    const survey = await newSurvey({ type: "csat", name: "CSAT" })
    await answer(survey.publicSlug, { score: 4 })
    await answer(survey.publicSlug, { score: 5 })
    const row = (await read(list.GET(req("/api/v1/surveys")))).data.surveys.find((item: Json) => item.id === survey.id)
    expect(row.stats).toMatchObject({ total: 2, nps: null, avgScore: 4.5 })
    as("viewer")
    expect((await press(survey.id, { emails: ["x@x.test"] })).status).toBe(403)

    await bypass(() => prisma.contact.create({ data: { id: "c-gone", organizationId: ORG, fullName: "Gone", phone: "+994507770000" } }))
    as("manager")
    await press(survey.id, { channel: "sms", contactIds: ["c-gone"] })
    expect(await invitations(survey.id)).toHaveLength(1)
    await bypass(() => prisma.contact.delete({ where: { id: "c-gone" } }))
    expect(await invitations(survey.id)).toEqual([])
    // Another company sees no invitation of ours.
    expect(await inOrg(() => prisma.surveyInvitation.count(), OTHER)).toBe(0)
  })

  it("the answers' screen: the unhappy wait for a call until somebody has spoken to them", async () => {
    const survey = await newSurvey({ name: "Dekabr" })
    const DAY = 86_400_000
    const ago = (days: number) => new Date(Date.now() - days * DAY)
    await bypass(async () => {
      await prisma.contact.createMany({ data: ["one", "two", "old", "calm", "glad"].map((name) => ({ id: `r-${name}`, organizationId: ORG, fullName: name, phone: `+99450111000${name.length}` })) })
      const row = (id: string, contactId: string | null, score: number | null, days: number, comment: string | null = null, extra: Json = {}) => ({ id, organizationId: ORG, surveyId: survey.id, contactId, score, comment, completedAt: ago(days), channel: contactId ? "email" : "link", answers: { score, ...extra }, email: contactId ? null : "guest@x.test" })
      await prisma.surveyResponse.createMany({ data: [
        row("a-one", "r-one", 3, 2, "Müəllim dərsə gəlmədi"), row("a-two", "r-two", 5, 1, "Müəllimin səsi eşidilmir"), row("a-old", "r-old", 2, 60, "Köhnə"),
        // Unhappy first, content later: what he says now is what counts.
        row("a-calm-1", "r-calm", 1, 5), row("a-calm-2", "r-calm", 8, 1), row("a-glad", "r-glad", 10, 3, "Gözəl"), row("a-guest", null, 0, 1, "Qiymət bahadır"),
      ] })
      await prisma.surveyResponse.create({ data: { id: "a-foreign", organizationId: OTHER, surveyId: (await prisma.survey.create({ data: { organizationId: OTHER, name: "X", type: "nps", publicSlug: "sv_foreign_answers" } })).id, contactId: "c-foreign", score: 1 } })
    })
    const first = (await resultsOf(survey.id)).data
    expect(first.total).toBe(7)
    expect(first.moods).toEqual({ good: 1, mid: 1, bad: 5 })
    expect(first.figure).toMatchObject({ kind: "nps", value: -57, change: null })
    expect(first.scores.find((one: Json) => one.score === 3)).toEqual({ score: 3, count: 1, mood: "bad" })
    // The unhappiest first; an old answer, a changed mind and a guest without a card are not in the queue.
    expect(first.answers.filter((one: Json) => one.call?.state === "waiting").map((one: Json) => one.id)).toEqual(["a-one", "a-two"])
    expect(first.answers.slice(0, 2).map((one: Json) => one.id)).toEqual(["a-one", "a-two"])
    expect(first.answers.find((one: Json) => one.id === "a-guest").person).toEqual({ id: null, name: "guest@x.test", phone: null, phones: [] })
    expect(first.topics).toEqual([expect.objectContaining({ word: "müəllim", total: 2, bad: 2, good: 0 })])

    // Not picked up is a note and settles nothing; a talk does, with who it was.
    await bypass(() => prisma.activity.create({ data: { organizationId: ORG, contactId: "r-one", type: "note", subject: "Götürmədi" } }))
    await bypass(() => prisma.activity.create({ data: { organizationId: ORG, contactId: "r-two", type: "call", subject: "Üzr istədik", createdBy: `manager-${ORG}` } }))
    const next = (await resultsOf(survey.id)).data
    expect(next.answers.filter((one: Json) => one.call?.state === "waiting").map((one: Json) => one.id)).toEqual(["a-one"])
    expect(next.answers.find((one: Json) => one.id === "a-two").call).toMatchObject({ state: "done", by: "Orxan" })

    // Another company: no such survey.
    session.current = { user: { id: `admin-${OTHER}`, organizationId: OTHER, role: "admin", email: "o@x.test", name: "O" } }
    expect((await resultsOf(survey.id)).status).toBe(404)
    expect((await remindAll(survey.id)).status).toBe(404)
  })

  it("a survey's page opens in the company's language", async () => {
    const survey = await newSurvey()
    const { surveyLinkLocale } = await import("@/lib/surveys/survey-page")
    expect(await surveyLinkLocale(`/s/${survey.publicSlug}`)).toBe("az")
    expect(await surveyLinkLocale("/s/unsubscribe")).toBeNull()
    expect(await surveyLinkLocale("/s/none")).toBeNull()
  })
})

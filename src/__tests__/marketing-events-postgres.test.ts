/**
 * «Мероприятия» on a real Postgres, under the tenant policy (owner 2026-12-23, «Да, начни»): who gets an
 * invitation and from which address, who takes a seat, and who the CRM remembers after a sign-up.
 *
 * Stood in for: Resend (`fetch` to api.resend.com — what it receives is what a guest would read) and the
 * public pages' abuse counters. Everything on our side is real: the event routes, the public sign-up,
 * `sendEmail`, the letters and the migration, run by a role the policy binds — as on production.
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55677:5432 postgres:16
 *   MARKETING_EVENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55677/postgres
 * CI runs it in `static-checks` and in the deploy («Marketing events and surveys database gate»), where
 * MARKETING_EVENTS_DB_GATE=required turns a missing URL into a failure.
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
  throw new Error("MARKETING_EVENTS_TEST_DATABASE_URL is required by the marketing events database gate")
}

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "marketing-events-test-secret"
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.RESEND_API_KEY = "re_test"
  process.env.EMAIL_FROM_ADDRESS = "news@mail.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  const admin = process.env.MARKETING_EVENTS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `marketing_events_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "events-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
// The counters have their own tests (api-event-register, public-write-rate-limit-gate).
vi.mock("@/lib/public-abuse-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  consumePublicRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0, unavailable: false })),
  reservePublicAction: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0, unavailable: false })),
  releasePublicActionReservation: vi.fn(async () => undefined),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-events"
const OTHER = "org-events-other"
const RLS_TABLES = ["events", "contacts", "leads", "channel_preferences", "survey_unsubscribes"]
const MIGRATION = "prisma/migrations/20270317090000_event_participant_invited/migration.sql"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string): string {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  return result.stdout
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "events-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type Letter = { to: string; from: string; subject: string; html: string; headers: Record<string, string>; attachments: { filename: string; content: string }[] }
const mail = { letters: [] as Letter[], refuses: new Set<string>() }
async function fakeResend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input)
  if (url !== "https://api.resend.com/emails") throw new Error(`unexpected fetch ${url}`)
  const body = JSON.parse(String(init?.body)) as Letter & { to: string | string[] }
  const to = Array.isArray(body.to) ? body.to[0] : body.to
  // Two people pressing «send» at once meet here: the letter takes a moment.
  await new Promise((resolve) => setTimeout(resolve, 20))
  if (mail.refuses.has(to)) return new Response(JSON.stringify({ message: "mailbox is unavailable" }), { status: 422, headers: { "content-type": "application/json" } })
  mail.letters.push({ to, from: body.from, subject: body.subject, html: body.html, headers: body.headers ?? {}, attachments: body.attachments ?? [] })
  return new Response(JSON.stringify({ id: `re_${mail.letters.length}` }), { status: 200, headers: { "content-type": "application/json" } })
}

/** Two weeks ahead at 19:00 in Baku (15:00 UTC): an event that is still to come whenever the test runs. */
const DAY = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
const STARTS = `${DAY}T15:00:00.000Z`

;(scratch ? describe : describe.skip)("events on a real Postgres", () => {
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let list!: typeof import("@/app/api/v1/events/route")
  let one!: typeof import("@/app/api/v1/events/[id]/route")
  let guests!: typeof import("@/app/api/v1/events/[id]/participants/route")
  let confirmAll!: typeof import("@/app/api/v1/events/[id]/confirm-all/route")
  let calendar!: typeof import("@/app/api/v1/events/[id]/calendar/route")
  let report!: typeof import("@/app/api/v1/events/report/route")
  let open!: typeof import("@/app/api/v1/public/events/[id]/register/route")
  let created = false

  const as = (role: string, organizationId = ORG) => {
    session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const at = (id: string) => ({ params: Promise.resolve({ id }) })
  const read = async (answer: Response | Promise<Response>): Promise<{ status: number; body: Json; data: Json }> => {
    const response = await answer
    const body = await response.json()
    return { status: response.status, body, data: body.data }
  }
  const newEvent = async (data: Json = {}) =>
    (await read(list.POST(req("/api/v1/events", "POST", { name: "Açıq qapı günü", startDate: STARTS, location: "Nizami 10", ...data })))).data.id as string
  const add = (id: string, people: Json[]) => read(guests.POST(req(`/api/v1/events/${id}/participants`, "POST", people), at(id)))
  const invite = (id: string, participantIds: string[], letter: Json = {}) =>
    read(guests.PATCH(req(`/api/v1/events/${id}/participants`, "PATCH", { action: "send_invites", participantIds, ...letter }), at(id)))
  const signUp = (id: string, person: Json) => read(open.POST(req(`/api/v1/public/events/${id}/register`, "POST", person), at(id)))
  const listOf = async (id: string) => (await read(guests.GET(req(`/api/v1/events/${id}/participants`), at(id)))).data as Json[]
  const eventOf = async (id: string) => (await read(one.GET(req(`/api/v1/events/${id}`), at(id)))).data
  const connectMail = () => bypass(() => prisma.orgMailDomain.create({
    data: {
      organizationId: ORG, domain: "studiya.test", providerDomainId: "dom_1", fromEmail: "salam@studiya.test", fromName: "Studiya", replyTo: "",
      status: "verified", verifiedAt: new Date(), checkedAt: new Date(), records: [],
    },
  }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'events-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    created = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The guest list as production has it before the migration: everybody put on it is «registered» and takes a seat.
    sql(scratch!.adminDb, `ALTER TABLE "event_participants" DROP COLUMN "leadId";
      INSERT INTO "organizations" ("id", "name", "slug", "updatedAt") VALUES ('org-old', 'Old', 'org-old', now());
      INSERT INTO "events" ("id", "organizationId", "name", "startDate", "registeredCount", "updatedAt") VALUES ('old-event', 'org-old', 'Old', now(), 3, now());
      INSERT INTO "event_participants" ("id", "eventId", "name", "email", "status", "source") VALUES
        ('old-invited', 'old-event', 'A', 'a@x.test', 'registered', 'invited'),
        ('old-self', 'old-event', 'B', 'b@x.test', 'confirmed', 'self_registered'),
        ('old-gone', 'old-event', 'C', 'c@x.test', 'cancelled', 'self_registered');`)
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE, CREATE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      ALTER TABLE "events" OWNER TO "${scratch!.role}"; ALTER TABLE "event_participants" OWNER TO "${scratch!.role}"; ALTER TABLE "leads" OWNER TO "${scratch!.role}";`)
    // By the owner of the tables, whom FORCE ROW LEVEL SECURITY binds too — a plain UPDATE of «events» would change nothing.
    sql(scratch!.appDb, readFileSync(path.join(ROOT, MIGRATION), "utf8"))

    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    list = await import("@/app/api/v1/events/route")
    one = await import("@/app/api/v1/events/[id]/route")
    guests = await import("@/app/api/v1/events/[id]/participants/route")
    confirmAll = await import("@/app/api/v1/events/[id]/confirm-all/route")
    calendar = await import("@/app/api/v1/events/[id]/calendar/route")
    report = await import("@/app/api/v1/events/report/route")
    open = await import("@/app/api/v1/public/events/[id]/register/route")
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({
          data: { id, name: id === ORG ? "Studiya" : "Other", slug: id, modules: { crm: true, marketing: true, sales: true }, settings: { language: "az", timezone: "Asia/Baku" } },
        })
      }
      await prisma.contact.createMany({ data: [
        { id: "c-aynur", organizationId: ORG, fullName: "Aynur", email: "Aynur@x.test" },
        { id: "c-refuses", organizationId: ORG, fullName: "Kamran", email: "kamran@x.test" },
        { id: "c-foreign", organizationId: OTHER, fullName: "Foreign", email: "foreign@x.test" },
      ] })
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: "c-refuses", channel: "email", isOptedIn: false } })
      await prisma.surveyUnsubscribe.create({ data: { organizationId: ORG, email: "left@x.test", surveyId: null, reason: "unsubscribe_page" } })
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
    vi.stubGlobal("fetch", vi.fn(fakeResend))
    as("manager")
  })

  it("the migration: a person who was only invited gives the seat back, the policy stays on", async () => {
    const rows = await bypass(() => prisma.eventParticipant.findMany({ where: { eventId: "old-event" }, select: { id: true, status: true }, orderBy: { id: "asc" } }))
    expect(rows).toEqual([{ id: "old-gone", status: "cancelled" }, { id: "old-invited", status: "invited" }, { id: "old-self", status: "confirmed" }])
    expect((await bypass(() => prisma.event.findFirst({ where: { id: "old-event" } })))?.registeredCount).toBe(1)
    const [table] = await bypass(() => prisma.$queryRaw`SELECT relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE oid = 'events'::regclass`) as Array<{ on: boolean; forced: boolean }>
    expect(table).toEqual({ on: true, forced: true })
  })

  it("without the company's own mail nothing is sent and nobody is marked invited", async () => {
    const id = await newEvent()
    const { data } = await add(id, [{ name: "Orxan", email: "orxan@x.test" }])
    expect((await eventOf(id)).invitation).toMatchObject({ mailReady: false })

    const answer = await invite(id, [data[0].id])
    expect(answer.status).toBe(422)
    expect(answer.body.code).toBe("MAIL_NOT_CONNECTED")
    expect(mail.letters).toEqual([])
    expect((await listOf(id))[0]).toMatchObject({ status: "invited", inviteStatus: "not_sent", invitedAt: null })
  })

  describe("with the company's mail connected", () => {
    beforeAll(async () => { await connectMail() })

    it("invites in the company's language and on its clock, and says what became of every guest", async () => {
      const id = await newEvent({ description: "Yeni kolleksiya" })
      const added = await add(id, [
        { name: "Aynur", contactId: "c-aynur", email: "Aynur@x.test" },
        { name: "Kamran", contactId: "c-refuses", email: "kamran@x.test" },
        { name: "Left", email: "left@x.test" },
        { name: "No mail" },
        { name: "Broken", email: "broken@x.test" },
        { name: "Aynur again", email: "aynur@X.test" },
        { name: "Not an address", email: "nobody" },
        { name: "Foreign", contactId: "c-foreign" },
      ])
      expect(added.status).toBe(201)
      expect(added.body.refused.map((row: Json) => row.code)).toEqual(["ALREADY_ON_LIST", "EMAIL_INVALID", "CONTACT_NOT_FOUND"])

      mail.refuses.add("broken@x.test")
      const answer = await invite(id, added.data.map((row: Json) => row.id), { message: "Sizi görməyə şad olarıq." })
      expect(answer.data).toEqual({ sent: 1, refused: 2, failed: 1, noEmail: 1 })

      const [letter] = mail.letters
      expect(letter.to).toBe("Aynur@x.test")
      expect(letter.from).toContain("salam@studiya.test")
      expect(letter.subject).toBe("Dəvət: Açıq qapı günü")
      expect(letter.html).toContain("Aynur")
      expect(letter.html).toContain("Sizi görməyə şad olarıq.")
      expect(letter.html).toContain("19:00")
      expect(letter.html).not.toContain("15:00")
      expect(letter.html).toContain(`https://app.test/events/${id}/register`)
      expect(letter.html).not.toContain("{{")
      expect(letter.headers["List-Unsubscribe"]).toBeTruthy()

      const state = Object.fromEntries((await listOf(id)).map((row) => [row.name, row.inviteStatus]))
      expect(state).toEqual({ Aynur: "sent", Kamran: "refused", Left: "refused", "No mail": "not_sent", Broken: "failed" })
      // Nobody has answered yet: not a seat is taken.
      expect(await eventOf(id)).toMatchObject({ registeredCount: 0 })
      // A letter the mail did not take can be sent again.
      mail.refuses.clear()
      const broken = (await listOf(id)).find((row) => row.name === "Broken")!
      expect((await invite(id, [broken.id])).data.sent).toBe(1)
    })

    it("two people pressing «send» at once write to a guest once; an unknown field sends nothing", async () => {
      const id = await newEvent()
      const { data } = await add(id, [{ name: "Orxan", email: "orxan@x.test" }])
      expect((await invite(id, [data[0].id], { message: "{{promo}}" })).body).toMatchObject({ code: "UNFILLED_FIELDS", fields: ["promo"] })
      expect(mail.letters).toEqual([])
      const both = await Promise.all([invite(id, [data[0].id]), invite(id, [data[0].id])])
      expect(both.reduce((sum, answer) => sum + answer.data.sent, 0)).toBe(1)
      expect(mail.letters).toHaveLength(1)
    })

    it("an invited guest takes no seat; the last seat goes to one person", async () => {
      const id = await newEvent({ maxParticipants: 2, isOnline: true, meetingUrl: "https://meet.test/room" })
      await add(id, [{ name: "Aynur", email: "aynur@x.test" }, { name: "B", email: "b@x.test" }, { name: "C", email: "c@x.test" }])
      const page = await read(open.GET(req(`/api/v1/public/events/${id}/register`), at(id)))
      expect(page.data).toMatchObject({ canRegister: true, isFull: false, organizer: "Studiya", timezone: "Asia/Baku" })
      // Whoever opens the page does not get the room.
      expect(JSON.stringify(page.body)).not.toContain("meet.test")

      // Invited and known: the same row, no second one, and no lead beside the contact.
      const known = await signUp(id, { name: "Aynur Məmmədova", email: "AYNUR@x.test", phone: "+994501112233" })
      expect(known.status).toBe(200)
      expect(known.data).toMatchObject({ emailed: true, meetingUrl: "https://meet.test/room" })
      const row = (await listOf(id)).filter((guest) => /aynur/i.test(guest.email))
      expect(row).toHaveLength(1)
      expect(row[0]).toMatchObject({ status: "confirmed", contactId: "c-aynur", leadId: null })

      const race = await Promise.all([
        signUp(id, { name: "Tural Əliyev", email: "tural@x.test", company: "Tural MMC" }),
        signUp(id, { name: "Səbinə", email: "sabina@x.test" }),
      ])
      expect(race.map((answer) => answer.status).sort()).toEqual([201, 400])
      expect(race.find((answer) => answer.status === 400)!.body.code).toBe("EVENT_FULL")
      expect(await eventOf(id)).toMatchObject({ registeredCount: 2 })
      expect((await signUp(id, { name: "Aynur", email: "aynur@x.test" })).body.code).toBe("ALREADY_REGISTERED")
    })

    it("a stranger who signs up becomes a lead and gets a confirmation with a calendar file", async () => {
      const id = await newEvent()
      const answer = await signUp(id, { name: "Rauf Quliyev", email: "rauf@x.test", phone: "+994551234567", company: "Rauf MMC" })
      expect(answer.status).toBe(201)
      const lead = await bypass(() => prisma.lead.findFirst({ where: { organizationId: ORG, email: "rauf@x.test" } }))
      expect(lead).toMatchObject({ contactName: "Rauf Quliyev", companyName: "Rauf MMC", source: "event", sourceDetail: "Açıq qapı günü" })
      expect((await listOf(id))[0]).toMatchObject({ leadId: lead!.id, status: "confirmed" })

      const [letter] = mail.letters
      expect(letter.subject).toBe("İştirakınız təsdiqləndi: Açıq qapı günü")
      expect(letter.attachments.map((file) => file.filename)).toEqual(["event.ics"])
      const file = Buffer.from(letter.attachments[0].content, "base64").toString("utf8")
      expect(file).toContain(`DTSTART:${DAY.replace(/-/g, "")}T150000Z`)
      // The same person at the next event is the same lead.
      const next = await newEvent({ name: "Növbəti" })
      await signUp(next, { name: "Rauf", email: "RAUF@x.test" })
      expect((await listOf(next))[0].leadId).toBe(lead!.id)
      expect(await bypass(() => prisma.lead.count({ where: { organizationId: ORG, email: { equals: "rauf@x.test", mode: "insensitive" } } }))).toBe(1)
    })

    it("a letter that does not go out is not promised, and the seat stands", async () => {
      const id = await newEvent()
      mail.refuses.add("down@x.test")
      const answer = await signUp(id, { name: "Down", email: "down@x.test" })
      expect(answer.status).toBe(201)
      expect(answer.data.emailed).toBe(false)
      expect(await eventOf(id)).toMatchObject({ registeredCount: 1 })
    })

    it("«confirm» touches only those who signed up and wait", async () => {
      const id = await newEvent()
      await add(id, [
        { name: "Waits", email: "waits@x.test", status: "registered" },
        { name: "Invited", email: "invited@x.test" },
        { name: "Declined", email: "declined@x.test", status: "cancelled" },
      ])
      const answer = await read(confirmAll.POST(req(`/api/v1/events/${id}/confirm-all`, "POST"), at(id)))
      expect(answer.data).toEqual({ confirmed: 1, emailed: 1, remaining: 0 })
      expect(Object.fromEntries((await listOf(id)).map((row) => [row.name, row.status]))).toEqual({ Waits: "confirmed", Invited: "invited", Declined: "cancelled" })
      expect(mail.letters.map((letter) => letter.to)).toEqual(["waits@x.test"])
    })
  })

  it("a time without an offset is the company's clock; the end may not precede the start", async () => {
    const id = await newEvent({ startDate: `${DAY}T19:00`, endDate: `${DAY}T21:00` })
    expect(await eventOf(id)).toMatchObject({ startDate: STARTS, endDate: `${DAY}T17:00:00.000Z` })
    const wrong = await read(one.PUT(req(`/api/v1/events/${id}`, "PUT", { endDate: `${DAY}T10:00` }), at(id)))
    expect(wrong).toMatchObject({ status: 400, body: { code: "END_BEFORE_START" } })
    const file = await (await calendar.GET(req(`/api/v1/events/${id}/calendar`), at(id))).text()
    expect(file).toContain(`DTEND:${DAY.replace(/-/g, "")}T170000Z`)
  })

  it("the report counts what the guest lists say, and an unmarked event has no attendance", async () => {
    const past = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    await bypass(() => prisma.event.deleteMany({ where: { organizationId: ORG } }))
    const marked = await newEvent({ name: "Marked", startDate: past(10) })
    await add(marked, [
      { name: "1", email: "1@x.test", status: "attended" }, { name: "2", email: "2@x.test", status: "attended" },
      { name: "3", email: "3@x.test", status: "no_show" }, { name: "4", email: "4@x.test", status: "confirmed" }, { name: "5", email: "5@x.test" },
    ])
    await one.PUT(req(`/api/v1/events/${marked}`, "PUT", { actualCost: 300, actualRevenue: 1000 }), at(marked))
    const silent = await newEvent({ name: "Silent", startDate: past(20) })
    await add(silent, [{ name: "6", email: "6@x.test", status: "confirmed" }])
    await newEvent({ name: "Long ago", startDate: past(200) })
    await newEvent({ name: "Ahead" })

    const quarter = (await read(report.GET(req("/api/v1/events/report?days=90")))).data
    expect(quarter.totals).toMatchObject({ held: 2, signedUp: 5, attended: 2, attendancePercent: 50, unmarked: 1, cost: 300, revenue: 1000, withoutMoney: 1 })
    expect(quarter.held.map((row: Json) => [row.name, row.attended])).toEqual([["Marked", 2], ["Silent", null]])
    expect(quarter.upcoming.map((row: Json) => row.name)).toEqual(["Ahead"])
    expect((await read(report.GET(req("/api/v1/events/report?days=0")))).data.totals.held).toBe(3)
  })

  it("each role does only what it may, and nobody sees another company's event", async () => {
    const id = await newEvent()
    as("sales")
    expect((await listOf(id))).toEqual([])
    expect((await read(list.POST(req("/api/v1/events", "POST", { name: "X", startDate: STARTS })))).status).toBe(403)
    expect((await add(id, [{ name: "X" }])).status).toBe(403)
    expect((await invite(id, ["x"])).status).toBe(403)
    as("manager")
    expect((await one.DELETE(req(`/api/v1/events/${id}`, "DELETE"), at(id))).status).toBe(403)

    as("admin", OTHER)
    expect((await one.GET(req(`/api/v1/events/${id}`), at(id))).status).toBe(404)
    expect((await add(id, [{ name: "X" }])).status).toBe(404)
    expect((await calendar.GET(req(`/api/v1/events/${id}/calendar`), at(id))).status).toBe(404)
    expect((await one.DELETE(req(`/api/v1/events/${id}`, "DELETE"), at(id))).status).toBe(404)
    expect((await read(report.GET(req("/api/v1/events/report?days=0")))).data.upcoming).toEqual([])

    as("admin")
    expect((await one.DELETE(req(`/api/v1/events/${id}`, "DELETE"), at(id))).status).toBe(200)
  })

  it("the sign-up page opens in the organizer's language", async () => {
    const id = await newEvent()
    const { eventLinkLocale } = await import("@/lib/events/link-locale")
    expect(await eventLinkLocale(`/events/${id}/register`)).toBe("az")
    expect(await eventLinkLocale("/events/none/register")).toBeNull()
    expect(await eventLinkLocale(`/events/${id}`)).toBeNull()
  })
})

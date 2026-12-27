/**
 * Booking a customer the CRM already has, against a real Postgres.
 *
 * Until 2026-11 the staff form on «Görüşlər və yazılış» typed every customer
 * from scratch and the effect worker filed one more lead for each meeting: the
 * same person five visits deep was five rows. The panel now searches the
 * organization's own contacts and leads, and the meeting is filed on the one
 * that was picked.
 *
 * What is proved here, on rows in a database rather than on the shape of a
 * Prisma call — the search is raw SQL over the digits of a phone number, and a
 * mock would only confirm that we sent what we meant to send:
 *  - a number typed in any format finds the customer whose number is stored in
 *    another one («0501112233» → «+994 50 111 22 33»), and so does a second
 *    number kept on the contact;
 *  - a name and an e-mail find them too, and another organization's customer
 *    never comes back;
 *  - a principal who must not see customer numbers gets no number back AND no
 *    match by number — a typeahead that confirms a number is the masking undone;
 *  - a meeting booked on a contact carries it, files NO new lead, and its task
 *    lands on that contact;
 *  - a meeting booked on a lead reuses that lead instead of making a second;
 *  - a customer id from another organization is refused and books nothing.
 *
 * Since 2026-12-13 (owner: «Да, контактом») nobody has to pick the customer: the number finds the
 * card, and a new client becomes a contact instead of one more lead. And «Müştərilər» lists them all
 * (lib/booking/clients). Also proved here:
 *  - a new client of a booking is one contact, however the second booking writes the number, and two
 *    bookings made before the follow-up ran are still one person;
 *  - at the plan's contact limit the client is written down as a lead, as before, not lost;
 *  - the leads one person left before that day, one per meeting, are one row with all their visits;
 *  - the list, its tiles, filters and search count visits by what happened, whatever time zone the
 *    database is set to, and show each person only the clients of the meetings they may see;
 *  - «Yeni müştəri» refuses a number somebody already holds — two presses at once make one card —
 *    and says who holds it only to a person who may see numbers;
 *  - a salon with Meetings and no CRM finds its own clients in the staff form.
 *
 * And what is kept besides the number (owner, 2026-12-13, mockup «Ad günləri» — «Давай»):
 *  - the birthday, the Instagram, where they heard of the business, the person they prefer and the
 *    organisation's own fields are stored, cleared, refused field by field, and none of it half-written;
 *  - a client who is still a lead becomes the contact their number belongs to, with their visits;
 *  - «Ad günləri» names each person's own clients, hides numbers from whom numbers are hidden, and a
 *    greeting is marked once for everyone;
 *  - the notice goes out once, the morning before, to those whose clients they are.
 *
 * Set BOOKING_CLIENT_LINK_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55503:5432 postgres:16
 *   BOOKING_CLIENT_LINK_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55503/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy, where BOOKING_CLIENT_LINK_DB_GATE=required turns a missing URL into
 * a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.BOOKING_CLIENT_LINK_TEST_DATABASE_URL
if (!adminUrl && process.env.BOOKING_CLIENT_LINK_DB_GATE === "required") {
  throw new Error("BOOKING_CLIENT_LINK_TEST_DATABASE_URL is required by the booking client link database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "booking-client-link-test-secret"
  const admin = process.env.BOOKING_CLIENT_LINK_TEST_DATABASE_URL
  if (!admin) return null
  const name = `booking_client_link_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  return { name, url: url.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
// The meeting's own side effects reach the outside world; the projection this
// suite is about does not, and runs in the same drain.
vi.mock("@/lib/email", () => ({ sendEmail: async () => ({ ok: true }), renderTemplate: (value: string) => value }))
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  deliverNotificationPush: async () => undefined,
}))

const ROOT = process.cwd()
const ORG = "org-booking-link"
const OTHER_ORG = "org-booking-link-other"
const MASKED_ORG = "org-booking-link-masked"
/** Meetings and nothing else: no CRM, no Sales. */
const SALON = "org-booking-link-salon"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "booking-client-link-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const get = (url: string) => new NextRequest(`http://localhost:3000${url}`, { method: "GET" })
const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost:3000${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

function signIn(org: string, role: string) {
  session.current = { user: { id: `${role}-${org}`, organizationId: org, role, email: `${role}@${org}.test`, name: role } }
}

/** Open every day, so «tomorrow» is bookable whatever day the suite runs.
 *  Days are keyed "0" (Sunday) … "6"; another key reads as a closed day. */
const ALWAYS_OPEN = Object.fromEntries(
  ["0", "1", "2", "3", "4", "5", "6"].map((day) => [day, [{ start: "09:00", end: "18:00" }]]),
)

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("booking a customer the CRM already has", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let clientsGet!: typeof import("@/app/api/v1/bookings/clients/route").GET
  let availabilityGet!: typeof import("@/app/api/v1/bookings/availability/route").GET
  let clientsPost!: typeof import("@/app/api/v1/bookings/clients/route").POST
  let cardGet!: typeof import("@/app/api/v1/bookings/clients/[type]/[id]/route").GET
  let cardPatch!: typeof import("@/app/api/v1/bookings/clients/[type]/[id]/route").PATCH
  let bookingsPost!: typeof import("@/app/api/v1/bookings/route").POST
  let drainEffects!: typeof import("@/lib/booking/effect-worker").drainBookingEffects
  let tenant!: typeof import("@/lib/rls-context").runWithTenant
  let elvinContactId = ""
  let gunelLeadId = ""
  let theirContactId = ""
  let maskedContactId = ""
  let nextKey = 0

  /** What the panel offers while `query` is typed. */
  const search = async (query: string) => {
    const res = await clientsGet(get(`/api/v1/bookings/clients?q=${encodeURIComponent(query)}`))
    const body = await res.json()
    expect(res.status, JSON.stringify(body)).toBe(200)
    return body.data.items as { type: string; id: string; name: string; phone: string | null; email: string | null }[]
  }
  const names = async (query: string) => (await search(query)).map((item) => item.name)

  /** A free time on the first day that has one, as the panel reads it. */
  async function freeSlot(pageId: string, dayOffset = 1) {
    const day = new Date(Date.now() + dayOffset * 86400_000).toISOString().slice(0, 10)
    const res = await availabilityGet(get(`/api/v1/bookings/availability?pageId=${pageId}&day=${day}`))
    const body = await res.json()
    expect(res.status, JSON.stringify(body)).toBe(200)
    const slots = body.data.days.flatMap((item: { slots: { startsAt: string }[] }) => item.slots)
    expect(slots.length, `no free slot on ${day}`).toBeGreaterThan(0)
    return slots
  }

  /** Books through the real route, as the panel does, and returns the answer. */
  async function book(pageId: string, startsAt: string, fields: Record<string, unknown>) {
    nextKey += 1
    const res = await bookingsPost(post("/api/v1/bookings", {
      pageId,
      startsAt,
      idempotencyKey: `booking-client-link-${nextKey}-${"k".repeat(16)}`,
      recoverySecret: `${"s".repeat(40)}${nextKey}`,
      locale: "az",
      ...fields,
    }))
    return { status: res.status, body: await res.json() }
  }

  const leadCount = () => bypass(() => prisma.lead.count({ where: { organizationId: ORG } }))
  /** As the cron runs it: the worker drains one tenant inside its own scope. */
  const drain = async (org: string) => { for (let pass = 0; pass < 8; pass += 1) await tenant(org, () => drainEffects(org, 20)) }

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    // `db push` writes the schema, not the migrations: a default that only the
    // migration SQL declares is missing here, and the event platform inserts
    // its aggregate head with raw SQL that relies on it.
    prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env,
      `ALTER TABLE "event_aggregate_heads" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();`)
    // Meetings are stored in UTC; what counts as «already been» must not depend on the server's zone.
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `ALTER DATABASE "${scratch!.name}" SET timezone TO 'America/New_York';`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    clientsGet = (await import("@/app/api/v1/bookings/clients/route")).GET
    clientsPost = (await import("@/app/api/v1/bookings/clients/route")).POST
    cardGet = (await import("@/app/api/v1/bookings/clients/[type]/[id]/route")).GET
    cardPatch = (await import("@/app/api/v1/bookings/clients/[type]/[id]/route")).PATCH
    availabilityGet = (await import("@/app/api/v1/bookings/availability/route")).GET
    bookingsPost = (await import("@/app/api/v1/bookings/route")).POST
    drainEffects = (await import("@/lib/booking/effect-worker")).drainBookingEffects
    tenant = (await import("@/lib/rls-context")).runWithTenant

    await bypass(async () => {
      for (const [id, slug, settings] of [
        [ORG, "booking-link", { timezone: "Asia/Baku" }],
        [OTHER_ORG, "booking-link-other", { timezone: "Asia/Baku" }],
        [MASKED_ORG, "booking-link-masked", { timezone: "Asia/Baku", hideCustomerPhoneForOperators: true }],
        [SALON, "booking-link-salon", { timezone: "Asia/Baku" }],
      ] as const) {
        await prisma.organization.create({ data: { id, name: slug, slug, modules: id === SALON ? { booking: true } : { crm: true, sales: true }, settings } })
        for (const role of ["admin", "sales", "support"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.test`, name: role, passwordHash: "-", role } })
        }
        await prisma.bookingPage.create({ data: {
          id: `page-${id}`, organizationId: id, slug: `${slug}-consult`, title: "Konsultasiya",
          durationMinutes: 30, minNoticeMinutes: 60, maxDaysAhead: 14, hostIds: [`admin-${id}`], weekly: ALWAYS_OPEN,
        } })
      }

      // The customer the receptionist knows by voice: his number is stored in
      // the international form, and he keeps a second, local one.
      elvinContactId = (await prisma.contact.create({ data: {
        organizationId: ORG, fullName: "Elvin Əliyev", phone: "+994 50 111 22 33",
        phones: ["(055) 987-65-43"], email: "elvin@client-a.example",
      } })).id
      await prisma.contact.create({ data: { organizationId: ORG, fullName: "Elvin Quliyev", phone: "+994703035510" } })
      await prisma.contact.create({ data: { organizationId: ORG, fullName: "Köhnə müştəri", phone: "+994 50 111 22 33", isActive: false } })
      gunelLeadId = (await prisma.lead.create({ data: {
        organizationId: ORG, contactName: "Günel Məmmədova", phone: "0554401802", email: "gunel@example.az", source: "instagram",
      } })).id
      await prisma.lead.create({ data: { organizationId: ORG, contactName: "Artıq müştəri", phone: "+994 50 111 22 33", status: "converted" } })
      theirContactId = (await prisma.contact.create({ data: { organizationId: OTHER_ORG, fullName: "Elvin Başqası", phone: "+994 50 111 22 33" } })).id
      maskedContactId = (await prisma.contact.create({ data: { organizationId: MASKED_ORG, fullName: "Elvin Gizli", phone: "+994 50 111 22 33" } })).id
    })
  }, 240_000)

  beforeEach(() => { signIn(ORG, "admin") })

  describe("the search under the name and the phone field", () => {
    it("finds the customer by a number typed in another format than the stored one", async () => {
      // Stored «+994 50 111 22 33»; the receptionist types what the caller says.
      expect(await names("0501112233")).toContain("Elvin Əliyev")
      expect(await names("+994 50 111 22 33")).toContain("Elvin Əliyev")
      expect(await names("994501112233")).toContain("Elvin Əliyev")
      expect(await names("50 111 22 33")).toContain("Elvin Əliyev")
    })

    it("finds them by a second number kept on the contact", async () => {
      expect(await names("0559876543")).toContain("Elvin Əliyev")
    })

    it("finds a lead by its number and by name, and tells the two kinds apart", async () => {
      const byNumber = await search("994554401802")
      expect(byNumber.map((item) => item.name)).toContain("Günel Məmmədova")
      expect(byNumber.find((item) => item.name === "Günel Məmmədova")?.type).toBe("lead")
      const byName = await search("Günel")
      expect(byName.find((item) => item.name === "Günel Məmmədova")?.id).toBe(gunelLeadId)
      expect((await search("Elvin Ə")).find((item) => item.name === "Elvin Əliyev")?.type).toBe("contact")
    })

    it("finds them by name and by e-mail, and answers nothing to one letter", async () => {
      expect(await names("elvin")).toContain("Elvin Əliyev")
      expect(await names("elvin@client-a")).toContain("Elvin Əliyev")
      expect(await search("E")).toEqual([])
    })

    it("never offers another organization's customer, an archived one, or a converted lead", async () => {
      const found = await search("0501112233")
      expect(found.map((item) => item.id)).not.toContain(theirContactId)
      expect(found.map((item) => item.name)).not.toContain("Köhnə müştəri")
      expect(found.map((item) => item.name)).not.toContain("Artıq müştəri")
    })

    it("offers at most what the panel draws, so the list never has to scroll", async () => {
      expect((await search("Elvin")).length).toBeLessThanOrEqual(5)
    })

    it("offers no leads to a role that may not read them", async () => {
      // Support answers the phone and books; the lead list is not theirs.
      signIn(ORG, "support")
      const found = await search("0501112233")
      expect(found.map((item) => item.name)).toContain("Elvin Əliyev")
      expect(found.every((item) => item.type === "contact")).toBe(true)
      expect((await search("Günel")).map((item) => item.name)).not.toContain("Günel Məmmədova")
    })

    it("hands a principal who may not see numbers neither the number nor a match by it", async () => {
      signIn(MASKED_ORG, "sales")
      const byName = await search("Elvin Gizli")
      expect(byName.map((item) => item.id)).toContain(maskedContactId)
      expect(byName[0].phone).toBeNull()
      expect(await search("0501112233")).toEqual([])
    })
  })

  describe("the meeting that comes out of it", () => {
    it("is filed on the chosen contact and does not add a lead for them", async () => {
      const before = await leadCount()
      const slot = (await freeSlot(`page-${ORG}`))[0]
      const created = await book(`page-${ORG}`, slot.startsAt, {
        name: "Elvin Əliyev", phone: "+994 50 111 22 33", email: "elvin@client-a.example",
        client: { type: "contact", id: elvinContactId },
      })
      expect(created.status, JSON.stringify(created.body)).toBe(201)

      await drain(ORG)
      const row = await bypass(() => prisma.booking.findFirstOrThrow({ where: { id: created.body.data.id } }))
      expect(row.contactId).toBe(elvinContactId)
      expect(row.leadId).toBeNull()
      expect(await leadCount()).toBe(before)

      const task = await bypass(() => prisma.task.findFirstOrThrow({ where: { organizationId: ORG, id: row.taskId! } }))
      expect(task.relatedType).toBe("contact")
      expect(task.relatedId).toBe(elvinContactId)
    })

    it("reuses the chosen lead instead of making a second one", async () => {
      const before = await leadCount()
      const slot = (await freeSlot(`page-${ORG}`, 2))[0]
      const created = await book(`page-${ORG}`, slot.startsAt, {
        name: "Günel Məmmədova", phone: "0554401802",
        client: { type: "lead", id: gunelLeadId },
      })
      expect(created.status, JSON.stringify(created.body)).toBe(201)

      await drain(ORG)
      const row = await bypass(() => prisma.booking.findFirstOrThrow({ where: { id: created.body.data.id } }))
      expect(row.leadId).toBe(gunelLeadId)
      expect(row.contactId).toBeNull()
      expect(await leadCount()).toBe(before)
    })

    const contactsOf = (org: string) => bypass(() => prisma.contact.findMany({ where: { organizationId: org }, orderBy: { createdAt: "asc" } }))
    const rowOf = (id: string) => bypass(() => prisma.booking.findFirstOrThrow({ where: { id } }))

    it("writes a new client down as a contact, not as one more lead, and their next booking finds it", async () => {
      const leadsBefore = await leadCount()
      const contactsBefore = (await contactsOf(ORG)).length
      const [first, second] = await freeSlot(`page-${ORG}`, 3)
      const created = await book(`page-${ORG}`, first.startsAt, { name: "Təzə Zəng", phone: "0 55 000 11 22" })
      // Booked before the follow-up of the first one ran, by another name and another spelling.
      const again = await book(`page-${ORG}`, second.startsAt, { name: "Zəng T.", phone: "+994 (55) 000-11-22" })
      expect([created.status, again.status], JSON.stringify([created.body, again.body])).toEqual([201, 201])

      await drain(ORG)
      const row = await rowOf(created.body.data.id)
      expect(row.leadId).toBeNull()
      expect((await rowOf(again.body.data.id)).contactId).toBe(row.contactId)
      expect(await leadCount()).toBe(leadsBefore)
      const contacts = await contactsOf(ORG)
      expect(contacts.length).toBe(contactsBefore + 1)
      // Spelled the way the WhatsApp webhook and the contact form spell one.
      expect(contacts.find((item) => item.id === row.contactId)).toMatchObject({ fullName: "Təzə Zəng", phone: "+994550001122", source: "booking" })
      const task = await bypass(() => prisma.task.findFirstOrThrow({ where: { id: row.taskId! } }))
      expect(task).toMatchObject({ relatedType: "contact", relatedId: row.contactId })
    })

    it("files a typed number on the card that already holds it — a contact's or a lead's", async () => {
      const before = [await leadCount(), (await contactsOf(ORG)).length]
      const slots = await freeSlot(`page-${ORG}`, 6)
      const known = await book(`page-${ORG}`, slots[0].startsAt, { name: "Elvin", phone: "0501112233" })
      const lead = await book(`page-${ORG}`, slots[1].startsAt, { name: "Günel", phone: "+994 55 440 18 02" })
      await drain(ORG)
      expect(await rowOf(known.body.data.id)).toMatchObject({ contactId: elvinContactId, leadId: null })
      expect(await rowOf(lead.body.data.id)).toMatchObject({ contactId: null, leadId: gunelLeadId })
      expect([await leadCount(), (await contactsOf(ORG)).length]).toEqual(before)
      // The name on the card stays the one the company knows them by.
      expect((await contactsOf(ORG)).find((item) => item.id === elvinContactId)?.fullName).toBe("Elvin Əliyev")
    })

    it("gives a WhatsApp sender known only by number the name they book under", async () => {
      const sender = await bypass(() => prisma.contact.create({ data: { organizationId: ORG, fullName: "WhatsApp +994771010101", phone: "+994771010101", source: "whatsapp" } }))
      const created = await book(`page-${ORG}`, (await freeSlot(`page-${ORG}`, 7))[0].startsAt, { name: "Aytən Rzayeva", phone: "077 101 01 01" })
      await drain(ORG)
      expect((await rowOf(created.body.data.id)).contactId).toBe(sender.id)
      expect((await contactsOf(ORG)).find((item) => item.id === sender.id)?.fullName).toBe("Aytən Rzayeva")
    })

    it("writes the client down as a lead when the plan has no room for another contact", async () => {
      const before = [await leadCount(), (await contactsOf(ORG)).length]
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { maxContacts: 1 } }))
      try {
        const created = await book(`page-${ORG}`, (await freeSlot(`page-${ORG}`, 8))[0].startsAt, { name: "Yer Yoxdur", phone: "+994 70 900 80 70" })
        await drain(ORG)
        const row = await rowOf(created.body.data.id)
        expect(row.contactId).toBeNull()
        expect(await bypass(() => prisma.lead.findFirstOrThrow({ where: { id: row.leadId! } }))).toMatchObject({ contactName: "Yer Yoxdur" })
        expect([await leadCount(), (await contactsOf(ORG)).length]).toEqual([before[0] + 1, before[1]])
      } finally {
        await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { maxContacts: -1 } }))
      }
    })

    it("refuses to file the meeting on a record the booker may not read", async () => {
      const slot = (await freeSlot(`page-${ORG}`, 5))[0]
      const before = await bypass(() => prisma.booking.count({ where: { organizationId: ORG } }))
      signIn(ORG, "support")
      const created = await book(`page-${ORG}`, slot.startsAt, {
        name: "Günel Məmmədova", phone: "0554401802",
        client: { type: "lead", id: gunelLeadId },
      })
      expect(created.status).toBe(403)
      expect(await bypass(() => prisma.booking.count({ where: { organizationId: ORG } }))).toBe(before)
    })

    it("refuses a customer id from another organization and books nothing", async () => {
      const slot = (await freeSlot(`page-${ORG}`, 4))[0]
      const before = await bypass(() => prisma.booking.count({ where: { organizationId: ORG } }))
      const created = await book(`page-${ORG}`, slot.startsAt, {
        name: "Elvin Başqası", phone: "+994 50 111 22 33",
        client: { type: "contact", id: theirContactId },
      })
      expect(created.status).toBe(404)
      expect(created.body.code).toBe("CLIENT_NOT_FOUND")
      expect(await bypass(() => prisma.booking.count({ where: { organizationId: ORG } }))).toBe(before)
    })
  })

  describe("«Müştərilər»: everyone who booked, one card each", () => {
    type Row = { type: "contact" | "lead"; id: string; name: string; phone: string | null; origin: string; visits: number; missed: number; lastVisit: string | null; nextVisit: string | null }
    type Page = { items: Row[]; matching: number; stats: { total: number; fresh: number; upcoming: number; away: number }; nextOffset: number | null; mayAdd: boolean }
    const DAY = 86_400_000
    const ids: Record<string, string> = {}
    let seq = 0

    async function list(params: Record<string, string> = {}): Promise<Page> {
      const res = await clientsGet(get(`/api/v1/bookings/clients?${new URLSearchParams({ view: "list", ...params })}`))
      const body = await res.json()
      expect(res.status, JSON.stringify(body)).toBe(200)
      return body.data
    }
    const add = async (body: Record<string, unknown>) => {
      const res = await clientsPost(post("/api/v1/bookings/clients", body))
      return { status: res.status, body: await res.json() }
    }
    const at = (type: string, id: string) => ({ params: Promise.resolve({ type, id }) })
    const card = async (type: string, id: string) => {
      const res = await cardGet(get(`/api/v1/bookings/clients/${type}/${id}`), at(type, id))
      return { status: res.status, body: await res.json() }
    }
    const edit = async (type: string, id: string, body: Record<string, unknown>) => {
      const res = await cardPatch(new NextRequest(`http://localhost:3000/api/v1/bookings/clients/${type}/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), at(type, id))
      return { status: res.status, body: await res.json() }
    }
    /** A meeting as it stands in the base, in the past or the future, whoever made it. */
    const meeting = (org: string, client: { contactId?: string; leadId?: string }, data: { hours: number; status?: string; source?: string; host?: string; name?: string; made?: number }) => bypass(() => {
      const startsAt = new Date(Date.now() + data.hours * 3_600_000)
      seq += 1
      return prisma.booking.create({ data: {
        organizationId: org, bookingPageId: `page-${org}`, hostUserId: data.host ?? `admin-${org}`, startsAt, endsAt: new Date(startsAt.getTime() + 1_800_000),
        name: data.name ?? "Müştəri", phone: "+994500000000", status: data.status ?? "confirmed", source: data.source ?? "public_link",
        cancelTokenHash: `client-list-${seq}`, snapshot: { title: "Saç kəsimi" }, createdAt: new Date(Date.now() - (data.made ?? 0) * DAY), ...client,
      } })
    })

    beforeAll(async () => {
      await bypass(async () => {
        const person = async (key: string, fullName: string, phone: string) => { ids[key] = (await prisma.contact.create({ data: { organizationId: SALON, fullName, phone, source: "whatsapp" } })).id }
        await person("nigar", "Nigar Əliyeva", "+994 55 123 45 67")
        await person("anar", "Anar Hüseynov", "0502223344")
        await person("lale", "Lalə Kərimova", "+994519091011")
        // Wrote in WhatsApp and never booked: a contact of the CRM, not a client of Meetings.
        await person("writer", "Yalnız Yazan", "+994551231230")
        ids.old = (await prisma.lead.create({ data: { organizationId: SALON, contactName: "Köhnə Lid", phone: "+994708887766", notes: "leyla ilə" } })).id
      })
      await meeting(SALON, { contactId: ids.nigar }, { hours: -24 * 10, source: "whatsapp", made: 12, status: "completed" })
      // Began an hour ago and nobody pressed «completed»: the visit took place.
      await meeting(SALON, { contactId: ids.nigar }, { hours: -1, source: "staff", made: 2, name: "Qızı Aylin" })
      await meeting(SALON, { contactId: ids.nigar }, { hours: 1, source: "staff" })
      await meeting(SALON, { contactId: ids.anar }, { hours: -48, status: "cancelled", host: `sales-${SALON}` })
      await meeting(SALON, { contactId: ids.anar }, { hours: -72, status: "no_show", host: `sales-${SALON}` })
      await meeting(SALON, { contactId: ids.lale }, { hours: -24 * 90, made: 95 })
      await meeting(SALON, { leadId: ids.old }, { hours: -24 * 5, made: 40, host: `support-${SALON}` })
    })
    beforeEach(() => { signIn(SALON, "admin") })

    it("counts what happened: visits, missed, the next booking, where the person came from first", async () => {
      const page = await list()
      const of = (id: string) => page.items.find((item) => item.id === id)
      expect(of(ids.nigar)).toMatchObject({ type: "contact", origin: "whatsapp", visits: 2, missed: 0 })
      expect(Date.parse(of(ids.nigar)!.nextVisit!)).toBeGreaterThan(Date.now())
      expect(of(ids.anar)).toMatchObject({ origin: "link", visits: 0, missed: 2, lastVisit: null, nextVisit: null })
      expect(of(ids.old)).toMatchObject({ type: "lead", name: "Köhnə Lid", visits: 1 })
      expect(of(ids.writer)).toBeUndefined()
      expect(page.stats).toEqual({ total: 4, fresh: 2, upcoming: 1, away: 1, heard: [] })
      expect((await list({ filter: "upcoming" })).items.map((item) => item.id)).toEqual([ids.nigar])
      expect((await list({ filter: "away" })).items.map((item) => item.id)).toEqual([ids.lale])
      expect((await list({ q: "055 123 45 67" })).items.map((item) => item.id)).toEqual([ids.nigar])
      expect((await list({ q: "hüseyn" })).items.map((item) => item.id)).toEqual([ids.anar])
      expect((await list({ q: "100%" })).matching).toBe(0)
    })

    it("opens the card with the visits, newest first, and says whom a visit was booked for", async () => {
      const { status, body } = await card("contact", ids.nigar)
      expect(status).toBe(200)
      expect(body.data.visitsList.map((visit: { state: string }) => visit.state)).toEqual(["upcoming", "done", "done"])
      expect(body.data.visitsList[1]).toMatchObject({ title: "Saç kəsimi", bookedAs: "Qızı Aylin" })
      expect(body.data).toMatchObject({ canEdit: true, canLink: true, note: null })
      expect((await card("contact", ids.writer)).status).toBe(404)
      expect((await card("contact", elvinContactId)).status).toBe(404)
    })

    it("shows a member of staff the clients of their own meetings, and lets them change no other", async () => {
      signIn(SALON, "sales")
      expect((await list()).items.map((item) => item.id)).toEqual([ids.anar])
      expect((await card("contact", ids.nigar)).status).toBe(404)
      expect((await edit("contact", ids.nigar, { name: "Başqa" })).status).toBe(404)
      expect((await edit("contact", ids.anar, { note: "gecikir" })).status).toBe(200)
    })

    it("shows support the client filed as a lead, without the lead's own notes or a link they may not make", async () => {
      signIn(SALON, "support")
      const { body } = await card("lead", ids.old)
      expect(body.data).toMatchObject({ name: "Köhnə Lid", note: null, canLink: false, canEdit: false })
      expect((await edit("lead", ids.old, { name: "X" })).status).toBe(403)
      expect((await search("Köhnə Lid"))).toEqual([])
    })

    it("adds a client by hand once, however many times it is pressed, and everyone in Meetings sees them until they book", async () => {
      const body = { name: " Səbinə Quliyeva ", phone: "070 333 22 11", email: "", note: "allergiya" }
      const results = await Promise.all([add(body), add({ ...body, phone: "+994 70 333 22 11" }), add(body)])
      expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409])
      const made = results.find((result) => result.status === 201)!.body.data.client
      expect(results.filter((result) => result.status === 409).map((result) => result.body)).toEqual(
        Array(2).fill({ error: "CLIENT_EXISTS", code: "CLIENT_EXISTS", existing: { type: "contact", id: made.id, name: "Səbinə Quliyeva" }, visible: true }))
      expect(await bypass(() => prisma.contact.findFirstOrThrow({ where: { id: made.id } }))).toMatchObject({ phone: "+994703332211", source: "booking", organizationId: SALON })
      expect((await card("contact", made.id)).body.data).toMatchObject({ note: "allergiya", origin: "manual", visits: 0 })
      signIn(SALON, "sales")
      expect((await list({ q: "Səbinə" })).items.map((item) => item.id)).toEqual([made.id])
      await meeting(SALON, { contactId: made.id }, { hours: 30 })
      expect((await list({ q: "Səbinə" })).items).toEqual([])
    })

    it("points at a contact the list does not show yet, so they can be booked instead of doubled", async () => {
      const answer = await add({ name: "Kimsə", phone: "055 123 12 30" })
      expect(answer.status).toBe(409)
      expect(answer.body).toMatchObject({ existing: { id: ids.writer }, visible: false })
    })

    it("changes the name, the number and the note, clears the note, and leaves a colleague's CRM note alone", async () => {
      await bypass(() => prisma.activity.create({ data: { organizationId: SALON, type: "note", contactId: ids.lale, description: "CRM qeydi" } }))
      expect((await edit("contact", ids.lale, { name: "Lalə K.", phone: "051 909 10 12", note: "Leyla" })).status).toBe(200)
      expect((await edit("contact", ids.lale, { note: "Leyla, səhər" })).status).toBe(200)
      expect((await card("contact", ids.lale)).body.data).toMatchObject({ name: "Lalə K.", phone: "+994519091012", note: "Leyla, səhər" })
      const notes = () => bypass(() => prisma.activity.findMany({ where: { contactId: ids.lale, type: "note" }, select: { description: true }, orderBy: { createdAt: "asc" } }))
      expect((await notes()).map((note: { description: string | null }) => note.description)).toEqual(["CRM qeydi", "Leyla, səhər"])
      expect((await edit("contact", ids.lale, { note: null })).status).toBe(200)
      expect((await notes()).map((note: { description: string | null }) => note.description)).toEqual(["CRM qeydi"])
      const taken = await edit("contact", ids.lale, { phone: "0502223344" })
      expect(taken.status).toBe(409)
      expect(taken.body.existing.id).toBe(ids.anar)
      expect((await edit("contact", ids.lale, { name: "  " })).status).toBe(400)
      expect((await edit("contact", ids.lale, { email: "not-an-email" })).status).toBe(400)
    })

    it("finds the salon's own clients in the staff form, without the CRM", async () => {
      expect((await search("0551234567")).map((item) => item.id)).toEqual([ids.nigar])
      expect((await names("Nigar"))).toEqual(["Nigar Əliyeva"])
    })

    it("refuses a new client at the plan's contact limit and writes nothing", async () => {
      const before = await bypass(() => prisma.contact.count({ where: { organizationId: SALON } }))
      await bypass(() => prisma.organization.update({ where: { id: SALON }, data: { maxContacts: 1 } }))
      try {
        const answer = await add({ name: "Artıq Adam", phone: "+994 99 100 10 10" })
        expect([answer.status, answer.body.code]).toEqual([409, "CONTACT_LIMIT"])
        expect(await bypass(() => prisma.contact.count({ where: { organizationId: SALON } }))).toBe(before)
      } finally {
        await bypass(() => prisma.organization.update({ where: { id: SALON }, data: { maxContacts: -1 } }))
      }
    })

    it("tells a person who may not see numbers neither the number nor who holds it", async () => {
      await meeting(MASKED_ORG, { contactId: maskedContactId }, { hours: -5, host: `sales-${MASKED_ORG}` })
      signIn(MASKED_ORG, "sales")
      const page = await list()
      expect(page.items.map((item) => [item.id, item.phone])).toEqual([[maskedContactId, null]])
      expect((await list({ q: "0501112233" })).items).toEqual([])
      const answer = await add({ name: "Yoxlama", phone: "0501112233" })
      expect(answer.status).toBe(409)
      expect(answer.body).toMatchObject({ code: "CLIENT_EXISTS", existing: null, visible: false })
    })

    describe("what is kept besides the number", () => {
      const contactRow = (id: string) => bypass(() => prisma.contact.findFirstOrThrow({ where: { id } }))
      let birthdaysGet!: typeof import("@/app/api/v1/bookings/clients/birthdays/route").GET
      let birthdaysPut!: typeof import("@/app/api/v1/bookings/clients/birthdays/route").PUT
      let greetRoute!: typeof import("@/app/api/v1/bookings/clients/[type]/[id]/greet/route")
      let notify!: typeof import("@/lib/booking/birthdays").sendBookingBirthdayNotices
      let bell!: typeof import("@/app/api/v1/notifications/route").GET
      const person = (fullName: string, phone: string | null, data: Record<string, unknown> = {}) => bypass(async () => (await prisma.contact.create({ data: { organizationId: SALON, fullName, phone, source: "booking", ...data } })).id)
      const board = async () => {
        const res = await birthdaysGet(get("/api/v1/bookings/clients/birthdays"))
        const body = await res.json()
        expect(res.status, JSON.stringify(body)).toBe(200)
        return body.data as { items: Array<{ id: string; name: string; phone: string | null; inDays: number; turns: number | null; greetedAt: string | null }>; known: boolean; text: string; textIsDefault: boolean; mayEditText: boolean }
      }
      const greet = (id: string, method: "POST" | "DELETE" = "POST") => greetRoute[method](new NextRequest(`http://localhost:3000/api/v1/bookings/clients/contact/${id}/greet`, { method }), at("contact", id))
      /** «YYYY-MM-DD» of a day counted from today in Baku. */
      const bakuDay = (days: number) => new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)

      beforeAll(async () => {
        // «Ad günləri» counts from today in Baku on the route's own clock, and these cases build on each other: the
        // people born «today» and «tomorrow» in one case are told about the next morning in another. Read afresh each
        // time, the clock put them a day off whenever midnight in Baku fell between two readings. It is held at one
        // moment for this group — the JS clock only; the database keeps its own.
        vi.useFakeTimers({ toFake: ["Date"], now: new Date() })
        ;({ GET: birthdaysGet, PUT: birthdaysPut } = await import("@/app/api/v1/bookings/clients/birthdays/route"))
        greetRoute = await import("@/app/api/v1/bookings/clients/[type]/[id]/greet/route")
        notify = (await import("@/lib/booking/birthdays")).sendBookingBirthdayNotices
        bell = (await import("@/app/api/v1/notifications/route")).GET
        await bypass(() => prisma.customField.create({ data: { organizationId: SALON, entityType: "contact", fieldName: "sach_tipi", fieldLabel: "Saç tipi", fieldType: "text" } }))
      })

      afterAll(() => {
        vi.useRealTimers()
      })

      it("is stored with the client, read back, changed and cleared one thing at a time", async () => {
        const made = await add({
          name: "Günay Səfərova", phone: "0500004567", birthday: { day: 14, month: 12, year: null }, instagram: "https://instagram.com/Gunay.S/",
          heardFrom: "friend", preferredHostUserId: `sales-${SALON}`, customFields: { sach_tipi: "Qıvrım" },
        })
        expect(made.status, JSON.stringify(made.body)).toBe(201)
        const id = made.body.data.client.id
        expect((await contactRow(id)).dateOfBirth?.toISOString()).toBe("1604-12-14T00:00:00.000Z")
        expect((await card("contact", id)).body.data).toMatchObject({
          canEditDetails: true,
          details: { birthday: { day: 14, month: 12, year: null }, instagram: "gunay.s", heardFrom: "friend", preferredHost: { id: `sales-${SALON}`, name: "sales" }, customFields: { sach_tipi: "Qıvrım" } },
        })
        expect((await list()).stats).toMatchObject({ heard: [{ from: "friend", count: 1 }] })
        expect((await edit("contact", id, { birthday: { day: 14, month: 12, year: 1990 }, heardFrom: null })).status).toBe(200)
        expect((await card("contact", id)).body.data.details).toMatchObject({ birthday: { day: 14, month: 12, year: 1990 }, instagram: "gunay.s", heardFrom: null, customFields: { sach_tipi: "Qıvrım" } })
        expect((await edit("contact", id, { birthday: null, instagram: null, preferredHostUserId: null, customFields: { sach_tipi: null } })).status).toBe(200)
        expect((await card("contact", id)).body.data.details).toEqual({ birthday: null, instagram: null, heardFrom: null, preferredHost: null, customFields: {} })
      })

      it("says which field is wrong, and writes nothing of the rest", async () => {
        const id = await person("Yoxlama Müştərisi", "+994500004568")
        for (const [body, field] of [[{ birthday: { day: 31, month: 2, year: null } }, "birthday"], [{ birthday: { day: 1, month: 1, year: 2090 } }, "birthday"], [{ instagram: "Günay Səfərova" }, "instagram"]] as const) {
          const answer = await edit("contact", id, { name: "Dəyişməməli", ...body })
          expect([answer.status, answer.body.field]).toEqual([400, field])
        }
        // Somebody else's master, and an own field that is not there.
        expect((await edit("contact", id, { name: "Dəyişməməli", preferredHostUserId: `admin-${ORG}` })).status).toBe(400)
        const own = await edit("contact", id, { name: "Dəyişməməli", customFields: { yoxdur: "x" } })
        expect(own.status).toBe(400)
        expect(own.body.ownField).toBeTruthy()
        expect(await contactRow(id)).toMatchObject({ fullName: "Yoxlama Müştərisi", dateOfBirth: null, instagram: null, preferredHostUserId: null })
      })

      it("makes a contact of a client who is still a lead, with the visits and the note, and leaves the lead in Sales", async () => {
        const lead = async (name: string, phone: string | null) => {
          const id = await bypass(async () => (await prisma.lead.create({ data: { organizationId: SALON, contactName: name, phone, notes: "ammonyaksız" } })).id)
          const made = await meeting(SALON, { leadId: id }, { hours: -24 * 6, source: "whatsapp" })
          await bypass(() => prisma.booking.update({ where: { id: made.id }, data: { version: 1 } }))
          return id
        }
        // Their birthday is half a year from today, whatever today is: the cases below count «Ad günləri» of the coming
        // week exactly, and these two stay in the organisation. With a date written here (2 March) both joined that
        // week on 23 February – 2 March of every year, and those cases were red for eight days. 1984 is a leap year,
        // so a 29 February fits.
        const far = bakuDay(180)
        const birthday = { day: Number(far.slice(8)), month: Number(far.slice(5, 7)), year: 1984 }
        for (const [name, phone] of [["Nərgiz Lid", "+994500004569"], ["Telefonsuz Lid", null]] as const) {
          const id = await lead(name, phone)
          // Nothing said — nothing made: a rename is still the lead's own.
          expect((await edit("lead", id, { birthday: null, instagram: "" })).body.data.client).toMatchObject({ type: "lead", id })
          const answer = await edit("lead", id, { birthday, heardFrom: "google" })
          expect(answer.status, JSON.stringify(answer.body)).toBe(200)
          const client = answer.body.data.client
          expect(client).toMatchObject({ type: "contact", name })
          expect((await card("contact", client.id)).body.data).toMatchObject({ type: "contact", id: client.id, visits: 1, origin: "whatsapp", note: "ammonyaksız", details: { birthday, heardFrom: "google" } })
          expect((await list({ q: name })).items).toHaveLength(1)
          expect(await bypass(() => prisma.lead.findFirstOrThrow({ where: { id } }))).toMatchObject({ contactName: name, notes: "ammonyaksız" })
        }
      })

      it("uses the contact that already has the lead's number, and at the plan's limit changes nothing at all", async () => {
        const lead = await bypass(async () => (await prisma.lead.create({ data: { organizationId: SALON, contactName: "Vüsal L.", phone: "0500004570" } })).id)
        const made = await meeting(SALON, { leadId: lead }, { hours: -24 * 4 })
        await bypass(() => prisma.booking.update({ where: { id: made.id }, data: { version: 1 } }))
        await bypass(() => prisma.organization.update({ where: { id: SALON }, data: { maxContacts: 1 } }))
        try {
          const refused = await edit("lead", lead, { phone: "0500004571", heardFrom: "google" })
          expect([refused.status, refused.body.code]).toEqual([409, "CONTACT_LIMIT"])
          expect(await bypass(() => prisma.lead.findFirstOrThrow({ where: { id: lead } }))).toMatchObject({ phone: "0500004570" })
          // A CRM contact who never booked and holds this number: they are the same person, and no new card is needed.
          const known = await person("Vüsal Quliyev", "+994500004570", { source: "whatsapp" })
          const answer = await edit("lead", lead, { heardFrom: "google" })
          expect(answer.body.data.client).toEqual({ type: "contact", id: known, name: "Vüsal Quliyev" })
          expect(await bypass(() => prisma.booking.findFirstOrThrow({ where: { id: made.id } }))).toMatchObject({ contactId: known, leadId: lead })
        } finally {
          await bypass(() => prisma.organization.update({ where: { id: SALON }, data: { maxContacts: -1 } }))
        }
      })

      it("shows the birthdays of a week to those whose clients they are, and a greeting once for everyone", async () => {
        const born = (days: number, year = 1604) => ({ dateOfBirth: new Date(`${year}${bakuDay(days).slice(4)}T00:00:00Z`) })
        // Born in a leap year: when tomorrow is 29 February, a year without one would move the birthday to 1 March.
        const sabah = await person("Sabah Doğulan", "+994500004580", born(1, 1988))
        const later = await person("Həftəyə Doğulan", null, born(7))
        await person("Keçən Doğulan", "+994500004582", born(-1))
        await person("Uzaq Doğulan", "+994500004583", born(9))
        const theirs = await person("Satışın Müştərisi", "+994500004584", born(0))
        await meeting(SALON, { contactId: theirs }, { hours: -30, host: `sales-${SALON}` })
        const week = await board()
        expect(week.items.map((item) => [item.id, item.inDays])).toEqual([[theirs, 0], [sabah, 1], [later, 7]])
        expect(week.items[1]).toMatchObject({ phone: "+994500004580", turns: Number(bakuDay(1).slice(0, 4)) - 1988, greetedAt: null })
        expect(week.items[2]).toMatchObject({ phone: null, turns: null })
        expect(week).toMatchObject({ known: true, textIsDefault: true, mayEditText: true })

        // Support sees those nobody has booked yet, not the seller's client — and cannot mark them either.
        signIn(SALON, "support")
        expect((await board()).items.map((item) => item.id)).toEqual([sabah, later])
        expect((await greet(theirs)).status).toBe(404)
        expect((await greet(sabah)).status).toBe(200)
        signIn(SALON, "admin")
        expect((await board()).items.find((item) => item.id === sabah)!.greetedAt).toBeTruthy()
        expect((await greet(sabah, "DELETE")).status).toBe(200)
        expect((await board()).items.find((item) => item.id === sabah)!.greetedAt).toBeNull()
        // Last year's greeting is not this year's.
        await bypass(() => prisma.contact.update({ where: { id: sabah }, data: { birthdayGreetedAt: new Date(Date.now() - 364 * DAY) } }))
        expect((await board()).items.find((item) => item.id === sabah)!.greetedAt).toBeNull()
        signIn(OTHER_ORG, "admin")
        expect(await board()).toMatchObject({ items: [], known: false })
        expect((await greet(sabah)).status).toBe(404)
      })

      it("wishes in the organisation's own words, written by the administrator, and can go back to ours", async () => {
        const put = async (text: unknown) => {
          const res = await birthdaysPut(new NextRequest("http://localhost:3000/api/v1/bookings/clients/birthdays", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }), { params: Promise.resolve({}) } as never)
          return { status: res.status, body: await res.json() }
        }
        expect((await put("{{name}}, təbriklər! Bu ay sizə -10%.")).body.data).toMatchObject({ text: "{{name}}, təbriklər! Bu ay sizə -10%.", textIsDefault: false })
        // The rest of the organisation's settings is not this screen's.
        expect((await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: SALON }, select: { settings: true } }))).settings).toMatchObject({ timezone: "Asia/Baku" })
        signIn(SALON, "sales")
        expect((await put("başqa")).status).toBe(403)
        signIn(SALON, "admin")
        expect((await put("x".repeat(701))).status).toBe(400)
        expect((await put("")).body.data.textIsDefault).toBe(true)
      })

      it("tells each person once, the morning before, and only about their own clients", async () => {
        const told = (org = SALON) => bypass(() => prisma.notification.findMany({ where: { organizationId: org, entityType: "booking_birthday" }, orderBy: { userId: "asc" }, select: { userId: true, title: true, message: true } }))
        const today = bakuDay(0)
        const morning = new Date(`${today}T06:30:00Z`) // 10:30 in Baku
        expect(await notify(new Date(`${today}T04:30:00Z`))).toEqual({ told: 0 }) // 08:30: too early
        expect(await notify(new Date(`${today}T09:00:00Z`))).toEqual({ told: 0 }) // 13:00: the morning is over
        expect(await told()).toEqual([])
        expect((await notify(morning)).told).toBe(3)
        expect((await notify(new Date(morning.getTime() + 300_000))).told).toBe(0)
        const rows: Array<{ userId: string | null; title: string; message: string }> = await told()
        expect(rows.map((row) => row.userId)).toEqual([`admin-${SALON}`, `sales-${SALON}`, `support-${SALON}`])
        const [admin, sales, support] = rows
        expect(admin.title).toContain("Sabah Doğulan")
        expect(admin.message).toContain("Satışın Müştərisi")
        expect(sales.message).toContain("Satışın Müştərisi")
        expect(`${support.title} ${support.message}`).not.toContain("Satışın")
        expect(`${admin.title} ${admin.message}`).not.toMatch(/\+994|Uzaq|Keçən|Həftəyə/)
        // What the person sees in the bell, not only what lies in the table.
        signIn(SALON, "sales")
        const bellBody = await (await bell(get("/api/v1/notifications"), { params: Promise.resolve({}) } as never)).json()
        expect(JSON.stringify(bellBody)).toContain("booking_birthday")
        expect(JSON.stringify(bellBody)).toContain("/meetings/clients")
      })
    })

    // Filming the guide on the demo stand, 2026-12-13: Leyla, Günel and Kənan stood in the list twice.
    // Every meeting before that day had filed a lead of its own.
    describe("a person who left a lead with every meeting", () => {
      const lead = (name: string, phone: string | null) => bypass(async () => (await prisma.lead.create({ data: { organizationId: SALON, contactName: name, phone } })).id)
      let first = "", second = "", third = ""

      beforeAll(async () => {
        first = await lead("Aytən Rəhimli", "+994 70 421 12 11")
        second = await lead("Aytən R.", "0704211211")
        third = await lead("Qızı Mələk", "994704211211")
        await meeting(SALON, { leadId: first }, { hours: -24 * 80, made: 81, source: "whatsapp", host: `support-${SALON}` })
        await meeting(SALON, { leadId: second }, { hours: -24 * 40, made: 41, host: `sales-${SALON}` })
        await meeting(SALON, { leadId: third }, { hours: -24 * 9, made: 10, status: "cancelled" })
        await meeting(SALON, { leadId: third }, { hours: 26, made: 1 })
      })

      it("is one client with all the visits, under the oldest lead, and any of the leads opens the card", async () => {
        const page = await list({ q: "70 421 12 11" })
        expect(page.matching).toBe(1)
        expect(page.items).toHaveLength(1)
        expect(page.items[0]).toMatchObject({ type: "lead", id: first, name: "Aytən Rəhimli", origin: "whatsapp", visits: 2, missed: 1 })
        expect(Date.parse(page.items[0].nextVisit!)).toBeGreaterThan(Date.now())
        // The name one of the visits was booked under finds the person too.
        expect((await list({ q: "Mələk" })).items.map((item) => item.id)).toEqual([first])
        for (const id of [first, second, third]) {
          const { status, body } = await card("lead", id)
          expect(status).toBe(200)
          expect(body.data).toMatchObject({ type: "lead", id: first })
          expect(body.data.visitsList.map((visit: { state: string }) => visit.state)).toEqual(["upcoming", "cancelled", "done", "done"])
        }
      })

      it("counts for a member of staff only the visits that are theirs", async () => {
        signIn(SALON, "sales")
        const page = await list({ q: "Aytən" })
        expect(page.items).toMatchObject([{ id: second, visits: 1, missed: 0, nextVisit: null }])
        expect((await card("lead", first)).status).toBe(404)
      })

      it("takes a corrected number as one person, not as a clash with their own older lead", async () => {
        expect((await edit("lead", third, { phone: "+994 70 421 12 12" })).status).toBe(200)
        expect((await list({ q: "0704211212" })).items).toMatchObject([{ id: first, visits: 2, missed: 1 }])
        expect((await list({ q: "0704211211" })).items).toEqual([])
      })

      it("goes under the contact as soon as one holds the number, and two contacts stay two", async () => {
        const contact = (fullName: string) => bypass(async () => (await prisma.contact.create({ data: { organizationId: SALON, fullName, phone: "+994704211212", source: "booking" } })).id)
        const own = await contact("Aytən Rəhimova")
        expect((await list({ q: "0704211212" })).items).toMatchObject([{ type: "contact", id: own, name: "Aytən Rəhimova", visits: 2, missed: 1, origin: "whatsapp" }])
        expect((await card("lead", second)).body.data).toMatchObject({ type: "contact", id: own })
        expect((await edit("lead", second, { note: "sarışın" })).status).toBe(200)
        expect((await card("contact", own)).body.data).toMatchObject({ note: "sarışın", visits: 2 })
        const other = await contact("Aytənin anası")
        expect((await list({ q: "0704211212" })).items.map((item) => [item.id, item.visits]).sort()).toEqual([[own, 2], [other, 0]].sort())
      })

      it("leaves people without a number apart, and reads a number in SQL as everywhere else", async () => {
        for (const name of ["Nömrəsiz Bir", "Nömrəsiz İki"]) await meeting(SALON, { leadId: await lead(name, null) }, { hours: -24 * 3 })
        expect((await list({ q: "Nömrəsiz" })).items).toHaveLength(2)

        const { phoneKeySql } = await import("@/lib/booking/client-match")
        const { phoneKey } = await import("@/lib/inbox/contact-link")
        const { Prisma: sql } = await import("@prisma/client")
        const written = ["+994 50 123 45 67", "050 123 45 67", "501234567", "994501234567", "0501234567", "+994 12 404 55 66", "0124045566",
          "+49 151 1234 5678", "4915112345678", "994500000123", "0505555555", "1111111111", "12345", "", "—", "994991234", "00994501234567"]
        const read: Array<{ phone: string; num: string | null }> = await bypass(() => prisma.$queryRaw(sql.sql`
          SELECT v.phone, ${phoneKeySql(sql.sql`v.phone`)} AS num FROM unnest(${written}::text[]) AS v(phone)`))
        expect(Object.fromEntries(read.map((row) => [row.phone, row.num]))).toEqual(Object.fromEntries(written.map((phone) => [phone, phoneKey(phone)])))
      })
    })
  })
})

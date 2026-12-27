/**
 * The contact's card on a real Postgres, under the tenant policy (owner 2026-12-24, mock-up «Карточки контакта и лида» —
 * «Давай, строй»): what it says to do first, how things stand with the customer, whose rights every block is read with,
 * and one history that goes back to the time he was a lead.
 *
 * Everything on our side is real: the two routes, the lead's conversion, and the migration run by a role the policy binds.
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55711:5432 postgres:16
 *   PERSON_CARD_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55711/postgres
 * CI: «Person card database gate» in `static-checks` and in the deploy.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.PERSON_CARD_TEST_DATABASE_URL
if (!adminUrl && process.env.PERSON_CARD_DB_GATE === "required") throw new Error("PERSON_CARD_TEST_DATABASE_URL is required by the person card database gate")

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "person-card-test-secret"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  const admin = process.env.PERSON_CARD_TEST_DATABASE_URL
  if (!admin) return null
  const name = `person_card_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "card-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
const portal = vi.hoisted(() => ({ user: null as Record<string, string> | null }))
vi.mock("@/lib/portal-auth", async (importOriginal) => ({ ...(await importOriginal<object>()), getPortalUser: async () => portal.user }))
const claude = vi.hoisted(() => ({ prompts: [] as string[], says: null as string | null, thinking: null as (() => Promise<unknown>) | null }))
vi.mock("@/lib/ai/gateway", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  anthropicOrRefusal: async () => ({ messages: { create: async ({ messages }: { messages: Array<{ content: string }> }) => {
    claude.prompts.push(messages[0].content)
    await claude.thinking?.()
    // As the real model answers (production, 2026-12-24): asked for bare JSON, it wraps it.
    return { content: [{ type: "text", text: claude.says ?? `\`\`\`json\n${JSON.stringify({ score: 71, conversionProb: 40, factors: { recency: 15 }, reasoning: "Uyğundur." }, null, 2)}\n\`\`\`` }] }
  } } }),
}))
vi.mock("@/lib/rate-limit", async (importOriginal) => ({ ...(await importOriginal<object>()), checkRateLimit: () => true }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-card"
const OTHER = "org-card-other"
/** No Finance, no marketing, no meetings: what is not there must not be asked about. */
const PLAIN = "org-card-plain"
const MIGRATION = "prisma/migrations/20270321090000_lead_contact_link/migration.sql"
const TENANT_TABLES = ["contacts", "leads", "audit_logs", "deals", "quotes", "invoices", "tasks", "tickets", "call_logs", "channel_messages", "social_conversations", "survey_responses", "bookings", "contracts", "loyalty_accounts", "activities", "email_logs", "ticket_categories"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string): string {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  return result.stdout
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "person-card-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

;(scratch ? describe : describe.skip)("the contact's card on a real Postgres", () => {
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let cardRoute!: typeof import("@/app/api/v1/contacts/[id]/card/route").GET
  let feedRoute!: typeof import("@/app/api/v1/contacts/[id]/timeline/route").GET
  let leadCardRoute!: typeof import("@/app/api/v1/leads/[id]/card/route").GET
  let leadFeedRoute!: typeof import("@/app/api/v1/leads/[id]/timeline/route").GET
  let convert!: typeof import("@/app/api/v1/leads/[id]/convert/route").POST
  let created = false

  const DAY = 86_400_000
  const ago = (days: number, minutes = 0) => new Date(Date.now() - days * DAY - minutes * 60_000)
  /** Said `minutes` before a message, on that message's own day of the company (Baku): the history folds a chat by the day, and between 20:00 and 24:00 UTC a few minutes back is yesterday. */
  const sameDayBefore = (at: Date, minutes: number) => new Date(Math.max(at.getTime() - minutes * 60_000, Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(at)}T00:00:00+04:00`)))
  /** A due date as a form keeps it: that day of the company's calendar (Baku), midnight UTC. `ago(4)` is five days late there from 20:00 to 24:00 UTC. */
  const dueDaysAgo = (days: number) => new Date(Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date())) - days * DAY)
  const bypass = <T,>(fn: () => Promise<T>) => rls.runWithRlsBypass(fn) as Promise<T>
  const as = (role: string, organizationId = ORG, extra: Json = {}) => { session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.com`, name: role, ...extra } } }
  const params = (id: string) => ({ params: Promise.resolve({ id }) })
  const card = async (id: string, language = "az"): Promise<{ status: number; data: Json }> => {
    const response = await cardRoute(new NextRequest(`http://localhost:3000/api/v1/contacts/${id}/card`, { headers: { cookie: `NEXT_LOCALE=${language}` } }), params(id))
    return { status: response.status, data: (await response.json()).data }
  }
  const feed = async (id: string, query = ""): Promise<{ status: number; data: Json }> => {
    const response = await feedRoute(new NextRequest(`http://localhost:3000/api/v1/contacts/${id}/timeline${query}`), params(id))
    return { status: response.status, data: (await response.json()).data }
  }
  const leadCard = async (id: string): Promise<{ status: number; data: Json }> => {
    const response = await leadCardRoute(new NextRequest(`http://localhost:3000/api/v1/leads/${id}/card`), params(id))
    return { status: response.status, data: (await response.json()).data }
  }
  const leadFeed = async (id: string, query = ""): Promise<{ status: number; data: Json }> => {
    const response = await leadFeedRoute(new NextRequest(`http://localhost:3000/api/v1/leads/${id}/timeline${query}`), params(id))
    return { status: response.status, data: (await response.json()).data }
  }
  const codes = (data: Json): string[] => data.steps.map((step: Json) => step.code)

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'card-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    created = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // As production stands before the migration: no link, two leads converted earlier — one contact is another organisation's.
    sql(scratch!.adminDb, `DROP INDEX IF EXISTS "leads_organizationId_contactId_idx"; ALTER TABLE "leads" DROP COLUMN "contactId";
      INSERT INTO "organizations" ("id","name","slug","updatedAt") VALUES ('${ORG}','Akademiya','${ORG}',now()), ('${OTHER}','Other','${OTHER}',now()), ('${PLAIN}','Plain','${PLAIN}',now());
      INSERT INTO "contacts" ("id","organizationId","fullName","phone","createdAt","updatedAt") VALUES ('c-old','${ORG}','Köhnə müştəri','+994501000001',now() - interval '20 days',now()), ('c-foreign','${OTHER}','Foreign',NULL,now(),now());
      INSERT INTO "leads" ("id","organizationId","contactName","status","convertedAt","createdAt","updatedAt") VALUES
        ('l-old','${ORG}','Köhnə müştəri','converted',now() - interval '20 days',now() - interval '40 days','2026-01-01'),
        ('l-crossed','${ORG}','Crossed','converted',now(),now(),now()), ('l-open','${ORG}','Open','new',NULL,now(),now());
      INSERT INTO "audit_logs" ("id","organizationId","action","entityType","entityId","newValue") VALUES
        ('a-1','${ORG}','convert','lead','l-old','{"status":"converted","contactId":"c-old"}'), ('a-2','${ORG}','convert','lead','l-crossed','{"contactId":"c-foreign"}'), ('a-3','${ORG}','update','lead','l-open','{"contactId":"c-old"}');`)
    sql(scratch!.adminDb, TENANT_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE, CREATE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      ALTER TABLE "leads" OWNER TO "${scratch!.role}"; ALTER TABLE "contacts" OWNER TO "${scratch!.role}"; ALTER TABLE "audit_logs" OWNER TO "${scratch!.role}";`)
    sql(scratch!.appDb, readFileSync(path.join(ROOT, MIGRATION), "utf8"))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    cardRoute = (await import("@/app/api/v1/contacts/[id]/card/route")).GET
    feedRoute = (await import("@/app/api/v1/contacts/[id]/timeline/route")).GET
    leadCardRoute = (await import("@/app/api/v1/leads/[id]/card/route")).GET
    leadFeedRoute = (await import("@/app/api/v1/leads/[id]/timeline/route")).GET
    convert = (await import("@/app/api/v1/leads/[id]/convert/route")).POST
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, sales: true, marketing: true, finance: true, support: true, omnichannel: true, booking: true, contracts: true, loyalty: true, boards: true }, settings: { language: "az", timezone: "Asia/Baku" } } })
      await prisma.organization.update({ where: { id: PLAIN }, data: { modules: { crm: true, sales: true, finance: false, marketing: false, omnichannel: false, booking: false, contracts: false, loyalty: false, support: false }, settings: { language: "az" } } })
      await prisma.organization.update({ where: { id: OTHER }, data: { modules: { crm: true, sales: true } } })
      for (const org of [ORG, PLAIN, OTHER]) await prisma.user.createMany({ data: ["admin", "manager", "sales"].map((role) => ({ id: `${role}-${org}`, organizationId: org, email: `${role}@${org}.test`, name: role === "admin" ? "Aynur" : role, passwordHash: "-", role })) })
      const pipeline = await prisma.pipeline.create({ data: { organizationId: ORG, name: "Satış", isDefault: true } })
      await prisma.pipelineStage.createMany({ data: [["LEAD", "Lead", 1], ["PROPOSAL", "Proposal", 2], ["WON", "Won", 3], ["LOST", "Lost", 4]].map(([name, displayName, sortOrder]) => ({ organizationId: ORG, pipelineId: pipeline.id, name: String(name), displayName: String(displayName), sortOrder: Number(sortOrder), isWon: name === "WON", isLost: name === "LOST" })) })

      // Şəbnəm: unhappy today, waits for an answer, owes money; everything else is there too.
      await prisma.contact.create({ data: { id: "c-sebnem", organizationId: ORG, fullName: "Şəbnəm", phone: "+994502221732", email: "sebnem@x.test", source: "instagram", createdAt: ago(100) } })
      const channel = await prisma.channelConfig.create({ data: { organizationId: ORG, channelType: "whatsapp", configName: "Nömrə" } })
      await prisma.socialConversation.create({ data: { id: "t-sebnem", organizationId: ORG, platform: "whatsapp", externalId: "994502221732", contactId: "c-sebnem", channelConfigId: channel.id, lastMessageAt: ago(0, 120) } })
      const talk = (id: string, direction: string, body: string, createdAt: Date, metadata: Json = {}) => ({ id, organizationId: ORG, conversationId: "t-sebnem", contactId: "c-sebnem", channelConfigId: channel.id, channelType: "whatsapp", direction, from: "-", to: "-", body, createdAt, metadata })
      await prisma.channelMessage.createMany({ data: [
        talk("m1", "inbound", "Salam", sameDayBefore(ago(6), 20)),
        talk("m2", "outbound", "Dekabr hesabını göndərdik.", ago(6), { authorType: "operator", authorUserId: `admin-${ORG}`, authorName: "Aynur" }),
        talk("m3", "inbound", "Buraxılan dərslər nə vaxt əvəz olunacaq?", sameDayBefore(ago(0, 120), 10)),
        talk("m4", "inbound", "Cavab gözləyirəm", ago(0, 120)),
      ] })
      const survey = await prisma.survey.create({ data: { organizationId: ORG, name: "Dekabr sorğusu", type: "nps", publicSlug: "dekabr-card" } })
      await prisma.surveyResponse.createMany({ data: [
        { organizationId: ORG, surveyId: survey.id, contactId: "c-sebnem", score: 9, completedAt: ago(57) },
        { organizationId: ORG, surveyId: survey.id, contactId: "c-sebnem", score: 3, comment: "Müəllim iki dərsə gəlmədi.", completedAt: ago(0, 200) },
      ] })
      const invoice = (id: string, data: Json) => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: id, contactId: "c-sebnem", currency: "AZN", createdAt: ago(5), ...data } })
      await invoice("INV-1", { status: "sent", totalAmount: 180, balanceDue: 180, dueDate: dueDaysAgo(4) })
      await invoice("INV-2", { status: "paid", totalAmount: 1060, paidAmount: 1060, balanceDue: 0, dueDate: ago(40), createdAt: ago(45) })
      await invoice("INV-DRAFT", { status: "draft", totalAmount: 999, balanceDue: 999, dueDate: ago(90) })
      await prisma.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "INV-2", amount: 1060, paymentDate: ago(42) } })
      await prisma.deal.create({ data: { id: "d-won", organizationId: ORG, name: "Riyaziyyat kursu", contactId: "c-sebnem", pipelineId: pipeline.id, stage: "WON", valueAmount: 1240, currency: "AZN", createdAt: ago(95), stageChangedAt: ago(90) } })
      await prisma.deal.create({ data: { id: "d-open", organizationId: ORG, name: "Yay məktəbi", contactId: "c-sebnem", pipelineId: pipeline.id, stage: "PROPOSAL", valueAmount: 960, currency: "AZN", createdAt: ago(9), assignedTo: `sales-${ORG}` } })
      await prisma.quote.create({ data: { id: "q-1", organizationId: ORG, quoteNumber: "KP-1", dealId: "d-open", status: "viewed", totalAmount: 960, currency: "AZN", sentAt: ago(5), lastViewedAt: ago(1), viewCount: 3, events: { create: { organizationId: ORG, kind: "sent", createdAt: ago(5) } } } })
      await prisma.task.createMany({ data: [
        { id: "k-late", organizationId: ORG, title: "Proqramı göndər", relatedType: "contact", relatedId: "c-sebnem", dueDate: ago(2), assignedTo: `admin-${ORG}` },
        { id: "k-next", organizationId: ORG, title: "Müəllimdən soruş", relatedType: "contact", relatedId: "c-sebnem", dueDate: new Date(Date.now() + 5 * DAY), assignedTo: `admin-${ORG}` },
      ] })
      const page = await prisma.bookingPage.create({ data: { organizationId: ORG, slug: "valideyn-card", title: "Valideyn görüşü", weekly: {}, hostIds: [`admin-${ORG}`] } })
      await prisma.booking.create({ data: { organizationId: ORG, bookingPageId: page.id, hostUserId: `admin-${ORG}`, startsAt: new Date(Date.now() + 4 * DAY), endsAt: new Date(Date.now() + 4 * DAY + 3_600_000), name: "Şəbnəm", phone: "+994502221732", contactId: "c-sebnem", cancelTokenHash: "h1" } })
      await prisma.contract.create({ data: { id: "k-1", organizationId: ORG, contractNumber: "2026-114", title: "Təhsil xidməti", status: "active", contactId: "c-sebnem", startDate: ago(100), endDate: new Date(Date.now() + 100 * DAY) } })
      await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Pulsuz dərs", pointsCost: 500 } })
      await prisma.loyaltyAccount.create({ data: { organizationId: ORG, contactId: "c-sebnem", points: 420, lifetimePoints: 420 } })

      // The old customer: what was written while he was a lead.
      await prisma.callLog.create({ data: { organizationId: ORG, leadId: "l-old", direction: "outbound", fromNumber: "1", toNumber: "2", status: "completed", duration: 360, wasAnswered: true, notes: "Qiyməti soruşdu", userId: `admin-${ORG}`, createdAt: ago(35) } })
      await prisma.task.create({ data: { organizationId: ORG, title: "Sınaq dərsinə çağır", relatedType: "lead", relatedId: "l-old", status: "completed", createdAt: ago(34) } })
      await prisma.activity.create({ data: { organizationId: ORG, type: "call", subject: "Özüm yazdım", relatedType: "lead", relatedId: "l-old", createdBy: `admin-${ORG}`, createdAt: ago(33) } })
      await prisma.contact.create({ data: { id: "c-new", organizationId: ORG, fullName: "Yeni", phone: "+994501000009" } })
      await prisma.contact.create({ data: { id: "c-plain", organizationId: PLAIN, fullName: "Plain", phone: "+994501000008" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (created) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (scratch) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
  }, 60_000)

  it("asks for the unhappy customer first, then her question, the debt, the quote and the late task", async () => {
    // Said again here: the calendar may have turned since the fixture was written.
    await bypass(() => prisma.invoice.update({ where: { id: "INV-1" }, data: { dueDate: dueDaysAgo(4) } }))
    as("admin")
    const { status, data } = await card("c-sebnem")
    expect(status).toBe(200)
    expect(codes(data)).toEqual(["review_call", "reply", "pay", "quote_ask", "task"])
    expect(data.steps[0]).toMatchObject({ previous: 9, review: { score: 3, comment: "Müəllim iki dərsə gəlmədi." } })
    expect(data.steps[1]).toMatchObject({ conversationId: "t-sebnem", channel: "whatsapp", text: "Buraxılan dərslər nə vaxt əvəz olunacaq?" })
    expect(data.steps[2].invoice).toMatchObject({ number: "INV-1", due: 180, overdueDays: 4 })
    // The draft is no claim on the customer.
    expect(data.money).toMatchObject({ currency: "AZN", total: 1240, paid: 1060, due: 180 })
    expect(data.mood.level).toBe("bad")
    expect(data.mood.reasons.map((reason: Json) => reason.code)).toEqual(expect.arrayContaining(["review_low", "waiting", "overdue"]))
    // The last thing between them is her own message two hours ago, not the answer to the survey before it.
    expect(data.lastTouch).toMatchObject({ kind: "message", inbound: true })
    expect(data.deals.map((deal: Json) => [deal.id, deal.state, deal.stageLabel])).toEqual([["d-open", "open", "Təklif"], ["d-won", "won", expect.any(String)]])
    expect(data.deals[0].stages.map((stage: Json) => stage.name)).toEqual(["LEAD", "PROPOSAL", "WON"])
    expect(data.quote).toMatchObject({ number: "KP-1", state: "waiting", viewCount: 3 })
    expect(data.meetings).toHaveLength(1)
    expect(data.contracts[0]).toMatchObject({ number: "2026-114", passed: 50 })
    expect(data.loyalty).toMatchObject({ points: 420, next: { name: "Pulsuz dərs", missing: 80 } })
    expect(data.path.at(-1)).toMatchObject({ code: "review", score: 3, tone: "bad" })
  })

  it("moves on when somebody has spoken to her, and the number rises", async () => {
    as("admin")
    const before = (await card("c-sebnem")).data.mood.score
    await bypass(() => prisma.activity.create({ data: { id: "a-talk", organizationId: ORG, type: "call", subject: "Üzr istədik", contactId: "c-sebnem", createdBy: `admin-${ORG}` } }))
    const { data } = await card("c-sebnem")
    expect(codes(data)).not.toContain("review_call")
    expect(data.lastTouch).toMatchObject({ kind: "call", by: "Aynur" })
    expect(data.mood.score).toBeGreaterThan(before)
    // A call nobody picked up is a note, not a talk.
    await bypass(async () => { await prisma.activity.delete({ where: { id: "a-talk" } }); await prisma.activity.create({ data: { id: "a-miss", organizationId: ORG, type: "note", subject: "Götürmədi", contactId: "c-sebnem", createdBy: `admin-${ORG}` } }) })
    expect(codes((await card("c-sebnem")).data)[0]).toBe("review_call")
  })

  it("shows each block with its own section's rights", async () => {
    as("sales", ORG, { hiddenModules: ["marketing", "omnichannel"] })
    const { data } = await card("c-sebnem")
    expect(data.reviews).toBeNull()
    expect(data.conversation).toBeNull()
    expect(codes(data)).not.toContain("review_call")
    expect(codes(data)).not.toContain("reply")
    // Sales reads invoices and does not write them: the debt is seen, the button to record a payment is not offered.
    expect(data.money).toMatchObject({ due: 180 })
    expect(data.can.pay).toBe(false)
    expect(codes(data)).not.toContain("pay")
    const kinds = (await feed("c-sebnem")).data.items.map((item: Json) => item.kind)
    expect(kinds).not.toContain("message")
    expect(kinds).not.toContain("review")

    as("admin", PLAIN)
    const plain = (await card("c-plain")).data
    expect([plain.money, plain.reviews, plain.conversation, plain.meetings, plain.contracts, plain.loyalty, plain.tickets]).toEqual([null, null, null, null, null, null, null])
    expect(codes(plain)).toEqual(["first_call"])
    expect(plain.mood).toBeNull()

    as("admin", OTHER)
    expect((await card("c-sebnem")).status).toBe(404)
    expect((await feed("c-sebnem")).status).toBe(404)
  })

  it("keeps one history: every kind in it, a chat of a day as one line, a page at a time", async () => {
    as("admin")
    const { data } = await feed("c-sebnem")
    const kinds = new Set(data.items.map((item: Json) => item.kind))
    for (const kind of ["message", "review", "invoice", "payment", "deal", "quote", "contract", "task", "note"]) expect(kinds, kind).toContain(kind)
    const today = data.items.filter((item: Json) => item.kind === "message")
    expect(today).toHaveLength(2)
    expect(today[0]).toMatchObject({ text: "Cavab gözləyirəm", href: "/inbox?conversation=t-sebnem", meta: { count: 2 } })
    expect(data.items.some((item: Json) => item.title === "INV-DRAFT")).toBe(false)
    expect(data.items.map((item: Json) => item.at)).toEqual(data.items.map((item: Json) => item.at).sort().reverse())
    expect(data.next).toBeNull()

    const money = (await feed("c-sebnem", "?group=money")).data.items
    expect(money.map((item: Json) => item.kind).sort()).toEqual(["invoice", "invoice", "payment"])
    expect((await feed("c-sebnem", "?group=nothing")).status).toBe(400)

    await bypass(() => prisma.activity.createMany({ data: Array.from({ length: 75 }, (_, i) => ({ id: `n-${String(i).padStart(2, "0")}`, organizationId: ORG, type: "note", subject: `Qeyd ${i}`, contactId: "c-new", createdBy: `admin-${ORG}`, createdAt: ago(1 + i / 10) })) }))
    const seen: string[] = []
    let query = "?group=note"
    for (let page = 0; page < 6; page += 1) {
      const answer = (await feed("c-new", query)).data
      seen.push(...answer.items.map((item: Json) => item.id))
      if (!answer.next) break
      query = `?group=note&before=${encodeURIComponent(answer.next)}`
    }
    expect(new Set(seen).size).toBe(75)
    expect(seen).toHaveLength(75)
  })

  it("brings the lead's history to the contact — converted before the migration and after it", async () => {
    const links = await bypass(() => prisma.lead.findMany({ where: { organizationId: ORG }, select: { id: true, contactId: true, updatedAt: true } })) as Json[]
    const link = (id: string) => links.find((row) => row.id === id)
    expect(link("l-old")).toMatchObject({ contactId: "c-old" })
    expect(link("l-old")!.updatedAt.getUTCFullYear()).toBe(2026)
    // Never across organisations, and only the conversion's own journal row names a contact.
    expect(link("l-crossed")).toMatchObject({ contactId: null })
    expect(link("l-open")).toMatchObject({ contactId: null })
    const forced = await bypass(() => prisma.$queryRawUnsafe(`SELECT relname, relrowsecurity AND relforcerowsecurity AS held FROM pg_class WHERE relname IN ('leads','contacts','audit_logs') AND relkind = 'r'`)) as Json[]
    expect(forced.every((row) => row.held)).toBe(true)

    as("admin")
    const old = (await feed("c-old")).data.items
    expect(old.map((item: Json) => [item.kind, item.lead])).toEqual([["converted", false], ["note", true], ["task", true], ["call", true]])
    expect(old.at(-1)).toMatchObject({ text: "Qiyməti soruşdu", by: "Aynur", meta: { minutes: 6, answered: true } })
    // A talk written down by hand is among the calls when they are asked for.
    expect((await feed("c-old", "?group=talk")).data.items.map((item: Json) => item.title ?? item.kind)).toEqual(["Özüm yazdım", "call"])
    const oldCard = (await card("c-old")).data
    expect(oldCard.lastTouch).toMatchObject({ kind: "call" })
    expect(oldCard.path[0]).toMatchObject({ code: "lead" })

    await bypass(() => prisma.lead.create({ data: { id: "l-now", organizationId: ORG, contactName: "Orxan", phone: "+994505550142", source: "website" } }))
    const response = await convert(new NextRequest("http://localhost:3000/api/v1/leads/l-now/convert", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dealTitle: "Excel kursu", dealValue: 4800 }) }), params("l-now"))
    expect(response.status).toBeLessThan(300)
    const converted = await bypass(() => prisma.lead.findFirst({ where: { id: "l-now" }, select: { contactId: true } })) as Json
    expect(converted.contactId).toBeTruthy()
    expect((await feed(converted.contactId)).data.items.map((item: Json) => item.kind)).toEqual(expect.arrayContaining(["converted", "deal"]))
  })

  it("leads a lead his own way: call, meeting, deal — and then to the deal that was made", async () => {
    as("admin")
    await bypass(() => prisma.lead.createMany({ data: [
      { id: "l-way", organizationId: ORG, contactName: "Nigar", phone: "+994501110011", status: "new", interest: "Rəssamlıq kursu", createdAt: ago(0, 190) },
      { id: "l-mute", organizationId: ORG, contactName: "Nömrəsiz", status: "new", createdAt: ago(1) },
    ] }))
    const first = await leadCard("l-way")
    expect(first.status).toBe(200)
    expect(first.data.steps).toEqual([{ code: "lead_call", since: expect.any(String) }])
    expect(Math.round((Date.now() - Date.parse(first.data.steps[0].since)) / 60_000)).toBe(190)
    expect(first.data).toMatchObject({ lastTouch: null, conversation: null, can: { edit: true, convert: true, meetings: true, tasks: true, remove: true } })
    // Nobody can be called without a number, so the number is what is asked for.
    expect(codes((await leadCard("l-mute")).data)).toEqual(["add_phone"])

    // Not picked up is not a talk; a talk is. After it — a meeting, and when one stands ahead, nothing.
    await bypass(() => prisma.activity.create({ data: { organizationId: ORG, type: "note", subject: "Zəng etdik, götürmədi", relatedType: "lead", relatedId: "l-way", createdAt: ago(0, 100) } }))
    expect(codes((await leadCard("l-way")).data)).toEqual(["lead_call"])
    await bypass(() => prisma.activity.create({ data: { organizationId: ORG, type: "call", subject: "Maraqlanır", relatedType: "lead", relatedId: "l-way", createdBy: `admin-${ORG}`, createdAt: ago(0, 60) } }))
    const spoken = (await leadCard("l-way")).data
    expect(codes(spoken)).toEqual(["meet"])
    expect(spoken.lastTouch).toMatchObject({ kind: "call", by: "Aynur" })
    const page = await bypass(() => prisma.bookingPage.findFirst({ where: { organizationId: ORG }, select: { id: true } })) as Json
    await bypass(() => prisma.booking.create({ data: { id: "bk-way", organizationId: ORG, bookingPageId: page.id, hostUserId: `admin-${ORG}`, leadId: "l-way", startsAt: new Date(Date.now() + 2 * DAY), endsAt: new Date(Date.now() + 2 * DAY + 1_800_000), name: "Nigar", phone: "+994501110011", status: "confirmed", cancelTokenHash: "way" } }))
    const ahead = (await leadCard("l-way")).data
    expect(codes(ahead)).toEqual([])
    expect(ahead.meetings).toHaveLength(1)

    await bypass(() => prisma.lead.update({ where: { id: "l-way" }, data: { status: "qualified" } }))
    expect((await leadCard("l-way")).data.steps).toEqual([{ code: "convert", why: "qualified" }])
    const made = await convert(new NextRequest("http://localhost:3000/api/v1/leads/l-way/convert", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dealTitle: "Rəssamlıq", dealValue: 300 }) }), params("l-way"))
    expect(made.status).toBeLessThan(300)
    const after = (await leadCard("l-way")).data
    expect(after.steps[0]).toMatchObject({ code: "open_deal", deal: { name: "Rəssamlıq" } })
    expect(after.lead.contactId).toBeTruthy()
    // The talk is one line in both histories: the lead's own and, from the day he became a customer, the contact's.
    const own = (await leadFeed("l-way", "?group=talk")).data.items as Json[]
    expect(own.map((item) => item.title)).toEqual(["Maraqlanır"])
    expect(((await feed(after.lead.contactId, "?group=talk")).data.items as Json[]).map((item) => item.title)).toContain("Maraqlanır")
  })

  it("answers a lead who wrote before it asks for anything else, and gives each part with its own right", async () => {
    await bypass(async () => {
      await prisma.lead.create({ data: { id: "l-chat", organizationId: ORG, contactName: "Elşən", phone: "+994502220022", status: "new", createdAt: ago(2) } })
      const channel = await prisma.channelConfig.findFirst({ where: { organizationId: ORG }, select: { id: true } }) as Json
      await prisma.socialConversation.create({ data: { id: "t-chat", organizationId: ORG, platform: "whatsapp", externalId: "994502220022", channelConfigId: channel.id, lastMessageAt: ago(0, 50) } })
      await prisma.channelMessage.create({ data: { organizationId: ORG, conversationId: "t-chat", leadId: "l-chat", channelConfigId: channel.id, channelType: "whatsapp", direction: "inbound", from: "994502220022", to: "1", body: "Qiymət neçədir?", status: "delivered", createdAt: ago(0, 50) } })
      await prisma.lead.create({ data: { id: "l-other", organizationId: OTHER, contactName: "Foreign", phone: "+994503330033" } })
      await prisma.lead.create({ data: { id: "l-plain", organizationId: PLAIN, contactName: "Plain", phone: "+994503330034" } })
    })
    as("admin")
    const chat = (await leadCard("l-chat")).data
    expect(chat.steps[0]).toMatchObject({ code: "reply", channel: "whatsapp", text: "Qiymət neçədir?" })
    expect(codes(chat)).toContain("lead_call")
    expect(chat.conversation).toMatchObject({ channel: "whatsapp", answerable: true })
    // Another organisation's lead is not there, by the card and by the history.
    expect((await leadCard("l-other")).status).toBe(404)
    expect((await leadFeed("l-other")).status).toBe(404)
    // Sections the organisation has not got are not empty lists: they are absent.
    as("admin", PLAIN)
    expect((await leadCard("l-plain")).data).toMatchObject({ conversation: null, meetings: null, tickets: null, can: { reply: false, meetings: false } })
  })

  it("Da Vinci's score stands until the lead is changed; the timer counts the others (owner 2026-12-25)", async () => {
    const { POST } = await import("@/app/api/v1/lead-scoring/route")
    const { recalculateOrgLeadScores } = await import("@/lib/ai/lead-scoring")
    as("admin")
    const press = async (leadId: string) => expect((await POST(new NextRequest("http://localhost:3000/api/v1/lead-scoring", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId, locale: "az" }) }))).status).toBe(200)
    const timer = () => bypass(() => recalculateOrgLeadScores(ORG))
    const stored = (id: string) => bypass(() => prisma.lead.findUniqueOrThrow({ where: { id }, select: { score: true, scoreDetails: true, lastScoredAt: true } })) as Promise<Json>
    const byDaVinci = { score: 71, scoreDetails: { aiPowered: true, conversionProb: 40, reasoning: "Uyğundur." } }
    await bypass(() => prisma.lead.createMany({ data: [
      { id: "l-stands", organizationId: ORG, contactName: "Durur", scoreDetails: { tiktokLeadId: "tt-1" } },
      { id: "l-marked", organizationId: ORG, contactName: "Qeyd" },
      { id: "l-meanwhile", organizationId: ORG, contactName: "Arada" },
      { id: "l-rules", organizationId: ORG, contactName: "Qayda" },
    ] }))

    await press("l-stands")
    await press("l-marked")
    // Somebody writes in the lead while Da Vinci is still thinking about it as it was.
    claude.thinking = () => bypass(() => prisma.lead.update({ where: { id: "l-meanwhile" }, data: { interest: "20 nəfərlik kurs" } }))
    await press("l-meanwhile")
    claude.thinking = null
    for (const id of ["l-stands", "l-marked", "l-meanwhile"]) expect(await stored(id), id).toMatchObject(byDaVinci)

    // What the salesperson marks in the inbox writes the lead and rescores nothing itself (customer-stage.ts).
    await bypass(() => prisma.lead.update({ where: { id: "l-marked" }, data: { salesCallOutcomes: ["interested"] } }))
    await timer()
    await timer()

    expect(await stored("l-stands")).toMatchObject(byDaVinci)
    // TikTok finds its own lead again by this id: a score does not take it away.
    expect((await stored("l-stands")).scoreDetails.tiktokLeadId).toBe("tt-1")
    for (const id of ["l-marked", "l-meanwhile", "l-rules"]) {
      const lead = await stored(id)
      expect(lead.scoreDetails.aiPowered, id).toBeUndefined()
      expect(lead.scoreDetails.factors, id).toBeTruthy()
      expect(lead.lastScoredAt, id).not.toBeNull()
    }
  })

  it("recalculates a lead's score by the company's own business and this customer's own deals", async () => {
    const { POST } = await import("@/app/api/v1/lead-scoring/route")
    await bypass(async () => {
      await prisma.product.createMany({ data: [{ organizationId: ORG, name: "Riyaziyyat kursu", price: 100 }, { organizationId: ORG, name: "Köhnə kurs", price: 1, isActive: false }, { organizationId: OTHER, name: "Foreign goods", price: 1 }] })
      await prisma.company.create({ data: { id: "co-lead", organizationId: ORG, name: "Nümunə Ticarət" } })
      const pipeline = await prisma.pipeline.findFirst({ where: { organizationId: ORG }, select: { id: true } }) as Json
      await prisma.deal.create({ data: { id: "d-own", organizationId: ORG, name: "Öz sövdələşməsi", companyId: "co-lead", pipelineId: pipeline.id, stage: "PROPOSAL", valueAmount: 700, currency: "AZN" } })
      await prisma.lead.create({ data: { id: "l-score", organizationId: ORG, contactName: "Rauf", companyId: "co-lead", companyName: "Nümunə Ticarət", phone: "+994504440044", interest: "10 nəfərlik kurs", estimatedValue: 1500, salesCallOutcomes: ["interested"], customerStageReason: "Yanvarda başlayacaq" } })
      await prisma.lead.create({ data: { id: "l-alone", organizationId: ORG, contactName: "Tək" } })
    })
    as("admin")
    const score = (leadId: string) => POST(new NextRequest("http://localhost:3000/api/v1/lead-scoring", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId, locale: "az" }) }))
    const answered = await score("l-score")
    expect(answered.status).toBe(200)
    expect((await answered.json()).data).toMatchObject({ scored: 1, aiPowered: true })
    const told = claude.prompts.at(-1)!
    expect(told).toContain("Akademiya")
    expect(told).toContain("Riyaziyyat kursu")
    for (const wrong of ["outsourcing", "Köhnə kurs", "Foreign goods", "$"]) expect(told, wrong).not.toContain(wrong)
    // What he asked for and what the salesperson concluded were not told at all.
    expect(told).toContain("10 nəfərlik kurs")
    expect(told).toContain("interested (Yanvarda başlayacaq)")
    expect(told).toContain("Expected amount: 1500")
    // His own deal and nobody else's: the organisation has others.
    expect(told).toContain("Deals of this customer (1):")
    expect(told).toContain("Öz sövdələşməsi: stage=PROPOSAL, value=700 AZN")
    expect(told).not.toContain("Yay məktəbi")
    expect(told).toContain("MUST be written in Azerbaijani")
    expect(await bypass(() => prisma.lead.findFirst({ where: { id: "l-score" }, select: { score: true, scoreDetails: true } }))).toMatchObject({ score: 71, scoreDetails: { aiPowered: true, reasoning: "Uyğundur." } })

    // Da Vinci answered with no score: the rules counted it, and the answer says so instead of «there is a key».
    claude.says = "Bu lidi qiymətləndirə bilmirəm."
    expect((await (await score("l-alone")).json()).data).toMatchObject({ scored: 1, aiPowered: false })
    expect(await bypass(() => prisma.lead.findFirst({ where: { id: "l-alone" }, select: { scoreDetails: true } }))).toMatchObject({ scoreDetails: { aiPowered: false } })
    claude.says = null

    await score("l-alone")
    expect(claude.prompts.at(-1)).toContain("Deals of this customer (0):")
  })

  it("says a deal's change in the reader's words, and only to whom the deal is open", async () => {
    await bypass(async () => {
      await prisma.activity.createMany({ data: [
        { organizationId: ORG, type: "note", subject: "Stage: PROPOSAL → NEGOTIATION", description: "Deal \"Yay məktəbi\" moved to NEGOTIATION", relatedType: "deal", relatedId: "d-open", contactId: "c-sebnem", createdBy: `admin-${ORG}` },
        { organizationId: ORG, type: "note", subject: "Value: 960 → 1,200", relatedType: "deal", relatedId: "d-open", contactId: "c-sebnem", createdBy: `admin-${ORG}` },
        { organizationId: ORG, type: "note", subject: "Stage: hazırlıq → özüm yazdım", relatedType: "contact", relatedId: "c-sebnem", contactId: "c-sebnem", createdBy: `admin-${ORG}` },
      ] })
    })
    const rows = async (query: string, language: string) => (await (await feedRoute(new NextRequest(`http://localhost:3000/api/v1/contacts/c-sebnem/timeline${query}`, { headers: { cookie: `NEXT_LOCALE=${language}` } }), params("c-sebnem"))).json()).data.items as Json[]
    as("admin")
    const sale = await rows("?group=sale", "az")
    expect(sale.find((item) => item.meta.change === "stage")).toMatchObject({ kind: "deal", title: "Yay məktəbi", text: null, href: "/deals/d-open", by: "Aynur", meta: { to: "Danışıqlar" } })
    expect((await rows("?group=sale", "ru")).find((item) => item.meta.change === "stage")!.meta.to).toBe("Переговоры")
    expect(sale.find((item) => item.meta.change === "value")!.meta).toMatchObject({ to: "1200", currency: "AZN" })
    // Notes are what people wrote, the one that only looks like the system's included.
    const notes = (await rows("?group=note", "az")).filter((item) => item.kind === "note").map((item) => item.title)
    expect(notes).toContain("Stage: hazırlıq → özüm yazdım")
    expect(notes.join()).not.toContain("NEGOTIATION")
    as("sales", ORG, { hiddenModules: ["sales"] })
    expect(JSON.stringify(await rows("", "az"))).not.toMatch(/NEGOTIATION|Yay məktəbi/)
  })

  it("the Service Desk: whose turn a request is, a colleague at work, and the kinds the portal shows", async () => {
    const tickets = (await import("@/app/api/v1/tickets/route")).GET
    const agents = await import("@/app/api/v1/skill-routing/agents/route")
    await bypass(async () => {
      const ticket = (id: string, organizationId: string, data: Json = {}) => prisma.ticket.create({ data: { id, organizationId, ticketNumber: id, subject: id, description: `Söz: ${id}`, status: "open", category: "delivery", ...data } })
      const said = (ticketId: string, comment: string, userId: string | null, minutes: number, isInternal = false) => prisma.ticketComment.create({ data: { ticketId, comment, userId, isInternal, createdAt: ago(0, minutes) } })
      for (const id of ["desk-new", "desk-ours", "desk-theirs", "desk-note"]) await ticket(id, ORG)
      await ticket("desk-foreign", OTHER)
      await said("desk-ours", "Baxırıq", `admin-${ORG}`, 30)
      await said("desk-ours", "Hələ gəlməyib", null, 10)
      await said("desk-theirs", "Sabah gətiririk", `admin-${ORG}`, 10)
      // A note for colleagues is not an answer: the customer still waits, and its words do not leave the team's page.
      await said("desk-note", "Kuryer gecikir, müştəriyə demə", `admin-${ORG}`, 5, true)
      const kind = (id: string, organizationId: string, data: Json = {}) => prisma.ticketCategory.create({ data: { id, organizationId, slug: id, name: id, ...data } })
      await kind("delivery", ORG, { sortOrder: 2 })
      await kind("warranty", ORG, { sortOrder: 1 })
      await kind("inner", ORG, { isPortalVisible: false })
      await kind("complaints-only", ORG, { scope: "complaint" })
      await kind("foreign", OTHER)
    })
    as("admin")
    const list = async (query: string): Promise<Record<string, Json>> => Object.fromEntries((await (await tickets(new NextRequest(`http://localhost:3000/api/v1/tickets?limit=50${query}`))).json()).data.tickets.map((row: Json) => [row.id, row]))
    const rows = await list("&turn=1")
    expect(rows["desk-foreign"]).toBeUndefined()
    expect(rows["desk-new"]).toMatchObject({ turn: "us", lastWord: "Söz: desk-new" })
    expect(rows["desk-ours"]).toMatchObject({ turn: "us", lastWord: "Hələ gəlməyib" })
    expect(rows["desk-theirs"]).toMatchObject({ turn: "them", lastWord: "Sabah gətiririk" })
    expect(rows["desk-note"]).toMatchObject({ turn: "us", lastWord: "Söz: desk-note" })
    // Whoever does not ask does not pay for it.
    expect((await list(""))["desk-new"]).not.toHaveProperty("turn")

    const put = (body: Json) => agents.PUT(new NextRequest("http://localhost:3000/api/v1/skill-routing/agents", { method: "PUT", body: JSON.stringify(body) }))
    const atWork = async (id: string) => (await bypass(() => prisma.user.findFirst({ where: { id }, select: { isAvailable: true } })) as Json).isAvailable
    expect((await put({ agentId: `manager-${ORG}`, isAvailable: false })).status).toBe(200)
    expect(await atWork(`manager-${ORG}`)).toBe(false)
    expect((await put({ agentId: `manager-${OTHER}`, isAvailable: false })).status).toBe(404)
    expect(await atWork(`manager-${OTHER}`)).toBe(true)
    as("sales")
    expect((await put({ agentId: `manager-${ORG}`, isAvailable: true })).status).toBe(403)
    expect(await atWork(`manager-${ORG}`)).toBe(false)

    portal.user = { contactId: "c-sebnem", organizationId: ORG }
    const config = await (await (await import("@/app/api/v1/public/portal-config/route")).GET()).json()
    expect(config.data.categories).toEqual([{ slug: "warranty", name: "warranty" }, { slug: "delivery", name: "delivery" }])
  }, 60_000)
})

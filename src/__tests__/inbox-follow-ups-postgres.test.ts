/**
 * «Susan müştərilər» — reminders to a customer who went silent after our answer (src/lib/inbox/follow-ups,
 * follow-ups-run) on a real Postgres, connected as an application role without BYPASSRLS, the tables under
 * the standard tenant policy and the CHECKs of the migration. The real settings route, the real pass and the
 * real sender of conversation replies; only the browser session, the push transport and the providers'
 * HTTP (Meta, Telegram) are stood in.
 *
 * Owner 2026-12-22 (plan docs/module-plans/ai-agent-sales-gaps.md, step 3 — «Давай так»). What is held here:
 *  - nothing is sent until an administrator switches the rule on, and switching it on — or ticking one more
 *    channel later — writes to nobody who was already silent;
 *  - the reminder goes after its hours of silence and not before, once however often and however many
 *    passes run, then the next step, then nothing;
 *  - only after OUR ANSWER: not when the customer has the last word, not after the AI handed over, a canned
 *    text or a campaign;
 *  - the stops: «AI rejimi», a snoozed, closed, deleted or spam conversation; «not interested»; STOP and a
 *    channel refused on the card; a closed conversation stage; a deal just closed; an answer on another
 *    channel or a call; an employee holding the conversation (a task to them instead); Meta's 24 hours;
 *    a reminder a day late;
 *  - past those hours only what is ticked on the step: the template approved for the very number the customer
 *    wrote to, in their language, twice in thirty days at most; a task to one of the people named; and neither
 *    for a silence that began before the box was ticked;
 *  - what did not go is not tried again, and says why;
 *  - a customer who answers between the claim and the send gets nothing;
 *  - the language of the customer, the customer's name, and no greeting when there is no name;
 *  - sending hours on the organization's clock; another organization and one without Omni-Channel are
 *    never written to; the old TikTok nudge steps aside for an organization whose rule covers TikTok;
 *  - what the reminders did: customers reminded, those who wrote within 48 hours after it (by the pass's own
 *    idea of a customer's message), tasks, what did not go and why — the organization's own only.
 *
 * The clock: the sender of WhatsApp replies reads the real clock for Meta's window, so this suite keeps its
 * own beside the real one — NOW is the minute the suite starts, and every message is minutes before it.
 *
 * Set INBOX_FOLLOW_UPS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   INBOX_FOLLOW_UPS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Inbox follow-ups
 * database gate»), where `INBOX_FOLLOW_UPS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.INBOX_FOLLOW_UPS_TEST_DATABASE_URL
if (!adminUrl && process.env.INBOX_FOLLOW_UPS_DB_GATE === "required") {
  throw new Error("INBOX_FOLLOW_UPS_TEST_DATABASE_URL is required by the inbox follow-ups database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64) // test value, not a credential
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "inbox-follow-ups-test-secret"
  const admin = process.env.INBOX_FOLLOW_UPS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `inbox_follow_ups_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "inbox-follow-ups-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

/** The browser session: who is signed in. Roles and rights are the real ones (lib/api-auth is not stood in). */
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })),
}))

/** The providers, stood in: what Meta and Telegram were asked to send. Any other address is refused. */
type Sent = { via: "whatsapp" | "telegram"; to: string; text: string; template?: { name: string; language: string; values: string[] } }
type GraphTemplate = { name: string; language: { code: string }; components?: Array<{ parameters: Array<{ text: string }> }> }
const network = vi.hoisted(() => ({ sent: [] as Sent[], refuse: false }))
async function fakeNetwork(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
  if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/messages")) {
    if (network.refuse) return new Response(JSON.stringify({ error: { message: "(#131026) Message undeliverable" } }), { status: 400 })
    const template = body.template as GraphTemplate | undefined
    network.sent.push({
      via: "whatsapp", to: String(body.to), text: String((body.text as { body?: string } | undefined)?.body ?? ""),
      ...(template ? { template: { name: template.name, language: template.language.code, values: (template.components ?? []).flatMap((part) => part.parameters.map((value) => value.text)) } } : {}),
    })
    return new Response(JSON.stringify({ messages: [{ id: `wamid.fu-${network.sent.length}` }] }), { status: 200 })
  }
  if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/sendMessage")) {
    network.sent.push({ via: "telegram", to: String(body.chat_id), text: String(body.text ?? "") })
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7000 + network.sent.length } }), { status: 200 })
  }
  throw new Error(`unexpected outbound request to ${url.hostname}`)
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = [
  "users", "notifications", "social_conversations", "channel_messages", "channel_configs", "inbox_follow_up_runs",
  "tasks", "contacts", "deals", "pipeline_stages", "channel_preferences", "call_logs", "audit_logs",
  "whatsapp_templates",
]

const ORG = "org-fu"
const OTHER = "org-fu-other" // has the module and a silent customer, never switched the rule on
const NO_MODULE = "org-fu-no-module" // the rule says «on», the organization has no Omni-Channel
const ADMIN = "user-fu-admin"
const AYNUR = "user-fu-aynur" // a seller who reads Russian: conversations are hers
const GONE = "user-fu-gone" // no longer works here
const KAMRAN = "user-fu-kamran" // a manager who may not see the Instagram page
const LEYLA = "user-fu-leyla" // a manager
const NO_INBOX = "user-fu-no-inbox" // Omni-Channel is hidden from this person
const WA = "cfg-fu-wa"
const WA2 = "cfg-fu-wa-2" // the company's second number, with no template of its own
const TG = "cfg-fu-tg"
const IG = "cfg-fu-ig"

/** The minute the suite starts. Every message is minutes before it; a pass is run at it unless it says otherwise. */
const NOW = new Date(Math.floor(Date.now() / 60_000) * 60_000)
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const HOUR = 60
const DAY = 24 * 60

const AZ = "{{contact.first_name}}, sualınız qaldısa, buradayam."
const RU = "{{contact.first_name}}, если остались вопросы — я на связи."
const SECOND = "Hələ də maraqlanırsınız? Yazın, davam edək."
const TEMPLATE_AZ = "Salam, {{1}}! Sorğunuzla bağlı sizə yazırıq."

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "inbox-follow-ups-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type RunRow = { step: number; kind: string; status: string; reason: string | null; channel: string; language: string | null; messageId: string | null; taskId: string | null }
type Pass = import("@/lib/inbox/follow-ups-run").FollowUpRun
type Rule = import("@/lib/inbox/follow-ups").FollowUpRule

;(scratch ? describe : describe.skip)("a customer who went silent after our answer — on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let setting!: typeof import("@/app/api/v1/settings/inbox-follow-ups/route")
  let runner!: typeof import("@/lib/inbox/follow-ups-run")
  let outcome!: typeof import("@/app/api/v1/settings/inbox-follow-ups/results/route")
  let createdDb = false
  let createdRole = false
  let seq = 0

  const bypass = <R,>(fn: () => Promise<R>): Promise<R> => rls.runWithRlsBypass(fn) as Promise<R>
  const signIn = (userId: string, role: string, organizationId = ORG) => {
    session.current = { user: { id: userId, organizationId, role, email: `${userId}@example.test`, name: userId } }
  }
  const request = (method = "GET", body?: unknown) => new NextRequest("http://localhost:3000/api/v1/settings/inbox-follow-ups", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })

  async function save(body: unknown, who: [string, string, string?] = [ADMIN, "admin"]) {
    signIn(...who)
    const res = await setting.PUT(request("PUT", body), undefined as never)
    return { status: res.status, body: await res.json() }
  }
  /** The administrator saves the rule on the real route. */
  async function rule(body: unknown): Promise<Rule> {
    const res = await save(body)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    return res.body.data.rule as Rule
  }
  const step = (afterMinutes: number, az = AZ, ru = "", en = "") => ({ afterMinutes, kind: "text", text: { az, ru, en } })
  /** The rule most cases need: one reminder after three hours, on WhatsApp and Telegram, at any hour. */
  const usual = (over: Record<string, unknown> = {}) => rule({
    enabled: true, channels: ["whatsapp", "telegram"], steps: [step(3 * HOUR, AZ, RU)], hours: { from: "00:00", to: "24:00" },
    stops: { otherChannel: true, staff: true, deal: true }, ...over,
  })
  /**
   * The channels are stamped with the real moment of saving, and every case's silence began before it. So the
   * stamp is moved back to where the case needs it — the one thing here that is written past the route.
   */
  async function switchedOn(minutesAgo: number, organizationId = ORG, withLate = true) {
    await bypass(async () => {
      const row = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { settings: true } })
      const settings = row.settings as Record<string, Record<string, unknown>>
      const stored = settings.inboxFollowUps as { channels: Record<string, string>; lateSince: string | null }
      for (const channel of Object.keys(stored.channels)) stored.channels[channel] = ago(minutesAgo).toISOString()
      if (withLate && stored.lateSince) stored.lateSince = ago(minutesAgo).toISOString()
      await prisma.organization.update({ where: { id: organizationId }, data: { settings } })
    })
  }

  /** The pass, as the tick runs it: inside the bypass, at the moment named. */
  const pass = (now: Date = NOW, hooks?: Parameters<typeof runner.runFollowUps>[1]): Promise<Pass> => bypass(() => runner.runFollowUps(now, hooks))

  const phoneOf = new Map<string, string>()
  async function conversation(id: string, opts: {
    organizationId?: string; platform?: string; assignedTo?: string | null; name?: string; contactId?: string | null; extra?: Record<string, unknown>
  } = {}) {
    const platform = opts.platform ?? "whatsapp"
    const address = platform === "whatsapp" ? `99450${String(++seq).padStart(7, "0")}` : String(880000 + ++seq)
    phoneOf.set(id, address)
    const organizationId = opts.organizationId ?? ORG
    await bypass(() => prisma.socialConversation.create({
      data: {
        id, organizationId, platform, externalId: address,
        channelConfigId: organizationId === ORG ? (platform === "telegram" ? TG : WA) : null,
        assignedTo: opts.assignedTo ?? null, contactName: opts.name ?? "", contactId: opts.contactId ?? null,
        lastMessageAt: ago(0), ...opts.extra,
      },
    }))
  }
  async function message(conversationId: string, minutesAgo: number, direction: "inbound" | "outbound", body: string, extra: Record<string, unknown> = {}) {
    await bypass(async () => {
      const owner = await prisma.socialConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { organizationId: true, platform: true, channelConfigId: true, externalId: true } })
      await prisma.channelMessage.create({
        data: {
          id: `m-fu-${++seq}`, organizationId: owner.organizationId, conversationId, channelType: owner.platform, channelConfigId: owner.channelConfigId,
          direction, body, createdAt: ago(minutesAgo), status: "delivered", metadata: {},
          from: direction === "inbound" ? owner.externalId : "business", to: direction === "inbound" ? "business" : owner.externalId,
          ...extra,
        },
      })
      await prisma.socialConversation.update({ where: { id: conversationId }, data: { lastMessageAt: ago(minutesAgo) } })
    })
  }
  const writes = (conversationId: string, minutesAgo: number, body = "3 otaqlı variant varmı?", extra: Record<string, unknown> = {}) =>
    message(conversationId, minutesAgo, "inbound", body, extra)
  const operator = (conversationId: string, minutesAgo: number, body = "Bəli, var. 120 000 AZN-dən.", extra: Record<string, unknown> = {}) =>
    message(conversationId, minutesAgo, "outbound", body, { metadata: { authorType: "operator", authorName: "Aynur" }, ...extra })
  const robot = (conversationId: string, minutesAgo: number, body = "Bəli, var.", metadata: Record<string, unknown> = { aiAutoReply: true, autoReply: true }) =>
    message(conversationId, minutesAgo, "outbound", body, { metadata })

  /** A customer who asked, got an answer `silentFor` minutes ago and has said nothing since. */
  async function silent(id: string, silentFor: number, opts: Parameters<typeof conversation>[1] & { asked?: string } = {}) {
    await conversation(id, opts)
    await writes(id, silentFor + 10, opts.asked)
    await operator(id, silentFor)
  }

  const runsOf = (conversationId: string): Promise<RunRow[]> => bypass(() => prisma.inboxFollowUpRun.findMany({
    where: { conversationId }, orderBy: { step: "asc" },
    select: { step: true, kind: true, status: true, reason: true, channel: true, language: true, messageId: true, taskId: true },
  }))
  const got = (conversationId: string) => network.sent.filter((sent) => sent.to === phoneOf.get(conversationId)).map((sent) => sent.text)
  const reminders = (conversationId: string): Promise<Array<{ id: string; body: string; status: string; metadata: Record<string, unknown> }>> =>
    bypass(() => prisma.channelMessage.findMany({
      where: { conversationId, direction: "outbound", metadata: { path: ["followUp"], equals: true } },
      orderBy: { createdAt: "asc" }, select: { id: true, body: true, status: true, metadata: true },
    }))

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'inbox-follow-ups-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The CHECKs of the migration, which `db push` does not know.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270314090000_inbox_follow_up_runs/migration.sql"), "utf8").replace(/--[^\n]*\n/g, "\n")
    const checks = [...migration.matchAll(/CONSTRAINT ("inbox_follow_up_runs_\w+_check")\s+CHECK ([\s\S]*?)(?=,\s*CONSTRAINT|\n\);)/g)]
    expect(checks.map((check) => check[1])).toEqual([
      '"inbox_follow_up_runs_step_check"', '"inbox_follow_up_runs_kind_check"', '"inbox_follow_up_runs_status_check"',
      '"inbox_follow_up_runs_reason_check"', '"inbox_follow_up_runs_settled_check"', '"inbox_follow_up_runs_sent_check"',
    ])
    sql(scratch!.adminDb, checks.map((check) => `ALTER TABLE "inbox_follow_up_runs" ADD CONSTRAINT ${check[1]} CHECK ${check[2].trim()};`).join("\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", vi.fn(fakeNetwork))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    setting = await import("@/app/api/v1/settings/inbox-follow-ups/route")
    runner = await import("@/lib/inbox/follow-ups-run")
    outcome = await import("@/app/api/v1/settings/inbox-follow-ups/results/route")

    await bypass(async () => {
      const modules = { crm: true, sales: true, omnichannel: true, settings: true }
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, modules, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: OTHER, name: OTHER, slug: OTHER, modules, settings: { language: "az" } } })
      await prisma.organization.create({
        data: {
          id: NO_MODULE, name: NO_MODULE, slug: NO_MODULE, modules: { crm: true, omnichannel: false },
          settings: { inboxFollowUps: { enabled: true, channels: { whatsapp: ago(10 * DAY).toISOString() }, steps: [step(3 * HOUR)], hours: { from: "00:00", to: "24:00" } } },
        },
      })
      const user = (id: string, role: string, organizationId = ORG, extra: Record<string, unknown> = {}) =>
        ({ id, organizationId, email: `${id}@example.test`, name: id, passwordHash: "x", role, ...extra })
      await prisma.user.createMany({ data: [
        user(ADMIN, "admin"),
        user(AYNUR, "sales", ORG, { name: "Aynur", preferredLanguage: "ru" }),
        user(GONE, "sales", ORG, { isActive: false }),
        user(KAMRAN, "manager", ORG, { name: "Kamran", hiddenChannelConfigIds: [IG] }),
        user(LEYLA, "manager", ORG, { name: "Leyla" }),
        user(NO_INBOX, "manager", ORG, { name: "Nigar", hiddenModules: ["omnichannel"] }),
      ] })
      await prisma.channelConfig.createMany({ data: [
        { id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Satış", isActive: true, phoneNumberId: "100200300", accessToken: "token-not-used", settings: {} },
        { id: TG, organizationId: ORG, channelType: "telegram", configName: "Bot", isActive: true, botToken: "777000111:AAH-follow-ups-test-bot", settings: {} },
      ] })
      const template = (name: string, language: string, bodyText: string, over: Record<string, unknown> = {}) =>
        ({ organizationId: ORG, channelConfigId: WA, name, language, bodyText, category: "MARKETING", status: "APPROVED", variables: ["1"], ...over })
      await prisma.whatsAppTemplate.createMany({ data: [
        template("still_there", "az", TEMPLATE_AZ),
        template("still_there", "ru", "Здравствуйте, {{1}}! Пишем по вашему обращению."),
        template("two_gaps", "az", "Salam, {{1}}! {{2}} hazırdır.", { variables: ["1", "2"] }),
        template("being_checked", "az", "Salam!", { status: "PENDING", variables: [] }),
        template("theirs", "az", "Salam!", { organizationId: OTHER, variables: [] }),
      ] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    network.sent.length = 0
    network.refuse = false
    phoneOf.clear()
    await bypass(async () => {
      await prisma.inboxFollowUpRun.deleteMany({})
      await prisma.channelMessage.deleteMany({})
      await prisma.callLog.deleteMany({})
      await prisma.socialConversation.deleteMany({})
      await prisma.task.deleteMany({})
      await prisma.notification.deleteMany({})
      await prisma.channelPreference.deleteMany({})
      await prisma.deal.deleteMany({})
      await prisma.contact.deleteMany({})
      await prisma.$executeRaw`UPDATE organizations SET settings = settings - 'inboxFollowUps' WHERE id IN (${ORG}, ${OTHER})`
      await prisma.channelConfig.updateMany({ where: { id: { in: [WA, TG] } }, data: { isActive: true, settings: {} } })
    })
  })

  describe("the rule", () => {
    it("is off until an administrator saves it, and only an administrator may", async () => {
      await silent("c-off", 200)
      expect(await pass()).toMatchObject({ organizations: 0, sent: 0 })
      expect(got("c-off")).toEqual([])

      signIn(AYNUR, "sales")
      const read = await setting.GET(request(), undefined as never)
      expect(read.status).toBe(403)
      expect((await save({ enabled: true, channels: ["whatsapp"], steps: [step(3 * HOUR)] }, [AYNUR, "sales"])).status).toBe(403)

      signIn(ADMIN, "admin")
      const empty = await (await setting.GET(request(), undefined as never)).json()
      expect(empty.data).toMatchObject({ rule: { enabled: false, steps: [] }, connected: ["whatsapp", "telegram"], timeZone: null })
      // Offered: what can go by itself, on the organization's own numbers, and the people the inbox is open to.
      expect(empty.data.numbers.map((number: { id: string }) => number.id)).toEqual([WA])
      expect(empty.data.templates.map((template: { name: string; language: string }) => `${template.name}:${template.language}`)).toEqual(["still_there:az", "still_there:ru"])
      expect(empty.data).toMatchObject({ pending: ["being_checked"], otherTemplates: 1 })
      expect(empty.data.people.map((person: { id: string }) => person.id).sort()).toEqual([ADMIN, AYNUR, KAMRAN, LEYLA].sort())
      expect((await save({ enabled: true, channels: ["whatsapp"], steps: [step(90)] })).body).toMatchObject({ code: "INVALID", field: "steps", problem: "after", step: 1 })
    })

    it("writes to nobody who was already silent when it is switched on", async () => {
      await silent("c-before", 200)
      const saved = await usual()
      expect(saved.enabled).toBe(true)
      expect(Object.keys(saved.channels)).toEqual(["whatsapp", "telegram"])
      // The silence is three hours old, the rule a moment: this customer is never reminded.
      expect(await pass()).toMatchObject({ organizations: 1, silent: 1, sent: 0, skipped: 0 })
      expect(got("c-before")).toEqual([])
      expect(await runsOf("c-before")).toEqual([])
    })

    it("does not reach back on a channel that was ticked later", async () => {
      await usual({ channels: ["whatsapp"] })
      await switchedOn(10 * DAY)
      await silent("c-tg-old", 200, { platform: "telegram" })
      await silent("c-wa", 200)
      const later = await rule({ channels: ["whatsapp", "telegram"] })
      expect(Date.parse(later.channels.telegram!)).toBeGreaterThan(Date.parse(later.channels.whatsapp!))
      await pass()
      expect(got("c-wa")).toHaveLength(1)
      expect(got("c-tg-old")).toEqual([])
    })

    it("leaves a neighbour's key in the settings alone", async () => {
      await usual()
      const settings = (await bypass<{ settings: unknown }>(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))).settings as Record<string, unknown>
      expect(settings.language).toBe("az")
      expect(settings.inboxFollowUps).toMatchObject({ enabled: true })
    })
  })

  describe("the reminder", () => {
    beforeEach(async () => {
      await usual()
      await switchedOn(10 * DAY)
    })

    it("goes after its hours of silence and not before — once, however often the pass comes", async () => {
      await silent("c-early", 170, { name: "Orxan Həsənov" })
      await silent("c-due", 190, { name: "Orxan Həsənov" })
      expect(await pass()).toMatchObject({ organizations: 1, silent: 2, sent: 1 })
      expect(got("c-early")).toEqual([])
      expect(got("c-due")).toEqual(["Orxan, sualınız qaldısa, buradayam."])
      expect(await runsOf("c-due")).toEqual([
        { step: 1, kind: "text", status: "sent", reason: null, channel: "whatsapp", language: "az", messageId: expect.any(String), taskId: null },
      ])
      // In the thread it is the company's automatic word — and not a mark the keyword bot counts as its own reply.
      const [row] = await reminders("c-due")
      expect(row).toMatchObject({ body: "Orxan, sualınız qaldısa, buradayam.", status: "sent" })
      expect(row.metadata).toMatchObject({ followUp: true, followUpStep: 1 })
      expect(row.metadata.autoReply).toBeUndefined()
      expect((await runsOf("c-due"))[0].messageId).toBe(row.id)

      expect(await pass()).toMatchObject({ sent: 0, silent: 1 })
      expect(await pass(new Date(NOW.getTime() + 5 * 60_000))).toMatchObject({ sent: 0 })
      expect(got("c-due")).toHaveLength(1)
    })

    it("is followed by the next step at its own time, and by nothing after the last", async () => {
      await usual({ steps: [step(3 * HOUR), step(6 * HOUR, SECOND)] })
      await switchedOn(10 * DAY)
      await silent("c-two", 190)
      await pass()
      expect(got("c-two")).toEqual(["Sualınız qaldısa, buradayam."])
      // Three hours after the first by the rule (the first left a moment after NOW, on the real clock).
      expect(await pass(new Date(NOW.getTime() + 2 * HOUR * 60_000))).toMatchObject({ sent: 0 })
      expect(await pass(new Date(NOW.getTime() + (3 * HOUR + 20) * 60_000))).toMatchObject({ sent: 1 })
      expect(got("c-two")).toEqual(["Sualınız qaldısa, buradayam.", SECOND])
      expect((await runsOf("c-two")).map((run) => [run.step, run.status])).toEqual([[1, "sent"], [2, "sent"]])
      expect(await pass(new Date(NOW.getTime() + 9 * HOUR * 60_000))).toMatchObject({ sent: 0, silent: 0 })
      expect(got("c-two")).toHaveLength(2)
    })

    it("is one message when two passes come at the same moment", async () => {
      await silent("c-race", 190)
      const runs = await Promise.all([pass(), pass(), pass()])
      expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(1)
      expect(got("c-race")).toHaveLength(1)
      expect(await runsOf("c-race")).toHaveLength(1)
    })

    it("does not go to a customer who answered between the claim and the send", async () => {
      await silent("c-answered", 190)
      const run = await pass(NOW, { claimed: () => writes("c-answered", 0, "Bəli, maraqlıdır!") })
      expect(run).toMatchObject({ sent: 0, skipped: 1 })
      expect(got("c-answered")).toEqual([])
      expect(await runsOf("c-answered")).toMatchObject([{ step: 1, status: "skipped", reason: "customer_replied", messageId: null }])
    })

    it("claims nothing for a customer who answered while the pass was on its way to them — no task either", async () => {
      // A pass works through hundreds of conversations; this customer wrote after it had listed them.
      await silent("c-meanwhile", 190)
      await silent("c-meanwhile-hers", 190, { assignedTo: AYNUR })
      const run = await pass(NOW, { found: ({ conversationId }) => writes(conversationId, 0, "Bəli, maraqlıdır!") })
      expect(run).toMatchObject({ sent: 0, tasks: 0, skipped: 0 })
      expect(network.sent).toEqual([])
      expect(await runsOf("c-meanwhile")).toEqual([])
      expect(await runsOf("c-meanwhile-hers")).toEqual([])
      expect(await bypass(() => prisma.task.count({ where: { organizationId: ORG } }))).toBe(0)
    })

    it("stops when the customer writes, and begins again after our next answer", async () => {
      await usual({ steps: [step(3 * HOUR), step(6 * HOUR, SECOND)] })
      await switchedOn(10 * DAY)
      await silent("c-back", 9 * HOUR)
      // The customer wrote after the first reminder would have gone: the last word is theirs.
      await writes("c-back", 100, "Sabah baxışa gələ bilərəm?")
      expect(await pass()).toMatchObject({ sent: 0, silent: 0 })
      expect(got("c-back")).toEqual([])
      // We answered; three hours later the first step of the NEW silence is due.
      await operator("c-back", 90, "Bəli, saat 11-də gözləyirik.")
      expect(await pass(new Date(NOW.getTime() + 60 * 60_000))).toMatchObject({ sent: 0 })
      expect(await pass(new Date(NOW.getTime() + 95 * 60_000))).toMatchObject({ sent: 1 })
      expect(got("c-back")).toEqual(["Sualınız qaldısa, buradayam."])
    })

    it("follows the AI's own answer as it follows a person's", async () => {
      await conversation("c-ai")
      await writes("c-ai", 200)
      await robot("c-ai", 195)
      await pass()
      expect(got("c-ai")).toHaveLength(1)
    })

    it("does not follow a word of ours that was no answer", async () => {
      // The AI handed the customer to a person; a keyword text; a campaign nobody signed; a send that failed.
      const cases: Array<[string, Record<string, unknown>, Record<string, unknown>?]> = [
        ["c-handoff", { aiAutoReply: true, autoReply: true, escalated: true }],
        ["c-canned", { autoReply: true, keywordAutoReply: true }],
        ["c-campaign", {}],
        ["c-failed", { authorType: "operator" }, { status: "failed" }],
      ]
      for (const [id, metadata, extra] of cases) {
        await conversation(id)
        await writes(id, 200)
        await message(id, 195, "outbound", "…", { metadata, ...extra })
      }
      // An answer, and then a campaign on top of it: our last word is the campaign.
      await silent("c-campaign-after", 195)
      await message("c-campaign-after", 190, "outbound", "Yeni kampaniya!", { metadata: {} })
      // We wrote first; the customer never said a word.
      await conversation("c-cold")
      await operator("c-cold", 200, "Salam! Yeni layihəmiz var.")

      expect(await pass()).toMatchObject({ sent: 0, skipped: 0, tasks: 0 })
      expect(network.sent).toEqual([])
      for (const id of [...cases.map(([id]) => id), "c-campaign-after", "c-cold"]) expect(await runsOf(id), id).toEqual([])
    })

    it("speaks the customer's language, and drops the greeting when there is no name", async () => {
      await bypass(() => prisma.contact.create({ data: { id: "ct-fu-leyla", organizationId: ORG, fullName: "Лейла Мамедова" } }))
      await silent("c-ru", 190, { asked: "Сколько стоит трёхкомнатная?", name: "~", contactId: "ct-fu-leyla" })
      await silent("c-phone", 190, { asked: "Сколько стоит трёхкомнатная?", name: "+994 50 111 22 33" })
      await silent("c-tg", 190, { platform: "telegram", name: "Rauf" })
      await pass()
      expect(got("c-ru")).toEqual(["Лейла, если остались вопросы — я на связи."])
      expect(got("c-phone")).toEqual(["Если остались вопросы — я на связи."])
      expect(got("c-tg")).toEqual(["Rauf, sualınız qaldısa, buradayam."])
      expect(network.sent.find((sent) => sent.to === phoneOf.get("c-tg"))?.via).toBe("telegram")
      expect((await runsOf("c-ru"))[0].language).toBe("ru")
    })

    it("does not try again what the provider refused", async () => {
      await silent("c-refused", 190)
      network.refuse = true
      expect(await pass()).toMatchObject({ sent: 0, failed: 1 })
      expect(await runsOf("c-refused")).toMatchObject([{ step: 1, status: "failed", reason: "send_failed", messageId: null }])
      network.refuse = false
      expect(await pass()).toMatchObject({ sent: 0, silent: 0 })
      expect(got("c-refused")).toEqual([])
    })
  })

  describe("what stops it", () => {
    beforeEach(async () => {
      await usual()
      await switchedOn(10 * DAY)
    })

    it("«AI rejimi» switched off — and it goes when the switch comes back within the day", async () => {
      await silent("c-switch", 190)
      await bypass(() => prisma.socialConversation.update({ where: { id: "c-switch" }, data: { autoReplyOffAt: ago(5), autoReplyOffBy: ADMIN } }))
      expect(await pass()).toMatchObject({ sent: 0 })
      expect(await runsOf("c-switch")).toEqual([])
      await bypass(() => prisma.socialConversation.update({ where: { id: "c-switch" }, data: { autoReplyOffAt: null, autoReplyOffBy: null } }))
      expect(await pass()).toMatchObject({ sent: 1 })
    })

    it("a conversation that is snoozed, closed, deleted or spam, a disconnected page and a number that answers by hand", async () => {
      await silent("c-snoozed", 190, { extra: { snoozedUntil: new Date(NOW.getTime() + DAY * 60_000) } })
      await silent("c-closed", 190, { extra: { status: "resolved" } })
      await silent("c-deleted", 190, { extra: { deletedAt: ago(5) } })
      await silent("c-spam", 190, { extra: { tags: ["Spam"] } })
      expect(await pass()).toMatchObject({ sent: 0, skipped: 0 })

      await silent("c-page", 190)
      await bypass(() => prisma.channelConfig.update({ where: { id: WA }, data: { settings: { replyHold: "always" } } }))
      expect(await pass()).toMatchObject({ sent: 0 })
      await bypass(() => prisma.channelConfig.update({ where: { id: WA }, data: { isActive: false, settings: {} } }))
      expect(await pass()).toMatchObject({ sent: 0 })
      expect(network.sent).toEqual([])
      for (const id of ["c-snoozed", "c-closed", "c-deleted", "c-spam", "c-page"]) expect(await runsOf(id), id).toEqual([])
    })

    it("a customer who said no — in words, with STOP, or on the card — and it is not looked at again", async () => {
      await silent("c-no", 190, { asked: "Maraqlı deyil, sağ olun" })
      await silent("c-stop", 190, { extra: { metadata: { whatsappOptedOut: true } } })
      await bypass(async () => {
        await prisma.contact.create({ data: { id: "ct-fu-card", organizationId: ORG, fullName: "Kamran" } })
        await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: "ct-fu-card", channel: "whatsapp", isOptedIn: false, optOutReason: "operator" } })
      })
      await silent("c-card", 190, { contactId: "ct-fu-card" })
      await silent("c-stage", 190, { extra: { customerStage: "not_sold" } })
      expect(await pass()).toMatchObject({ sent: 0, skipped: 4 })
      expect(network.sent).toEqual([])
      expect((await runsOf("c-no"))[0]).toMatchObject({ status: "skipped", reason: "customer_declined" })
      expect((await runsOf("c-stop"))[0]).toMatchObject({ status: "skipped", reason: "refused" })
      expect((await runsOf("c-card"))[0]).toMatchObject({ status: "skipped", reason: "refused" })
      expect((await runsOf("c-stage"))[0]).toMatchObject({ status: "skipped", reason: "stage_closed" })
      expect(await pass()).toMatchObject({ silent: 0, skipped: 0 })
    })

    it("a deal that has just been closed — unless another is in play, or the organization said to go on", async () => {
      await bypass(async () => {
        await prisma.contact.createMany({ data: ["won", "lost-and-open", "old"].map((n) => ({ id: `ct-fu-${n}`, organizationId: ORG, fullName: `Müştəri ${n}` })) })
        await prisma.deal.createMany({ data: [
          { id: "d-fu-won", organizationId: ORG, contactId: "ct-fu-won", name: "A", stage: "WON", stageChangedAt: ago(2 * DAY) },
          { id: "d-fu-lost", organizationId: ORG, contactId: "ct-fu-lost-and-open", name: "B", stage: "LOST", stageChangedAt: ago(DAY) },
          { id: "d-fu-open", organizationId: ORG, contactId: "ct-fu-lost-and-open", name: "C", stage: "LEAD" },
          { id: "d-fu-old", organizationId: ORG, contactId: "ct-fu-old", name: "D", stage: "WON", stageChangedAt: ago(90 * DAY), createdAt: ago(120 * DAY) },
        ] })
      })
      await silent("c-won", 190, { contactId: "ct-fu-won" })
      await silent("c-open", 190, { contactId: "ct-fu-lost-and-open" })
      await silent("c-old", 190, { contactId: "ct-fu-old" })
      expect(await pass()).toMatchObject({ sent: 2, skipped: 1 })
      expect((await runsOf("c-won"))[0]).toMatchObject({ status: "skipped", reason: "deal_closed" })
      expect(got("c-open")).toHaveLength(1)
      expect(got("c-old")).toHaveLength(1)

      await usual({ stops: { deal: false } })
      await switchedOn(10 * DAY)
      await silent("c-won-again", 190, { contactId: "ct-fu-won" })
      expect(await pass()).toMatchObject({ sent: 1 })
    })

    it("the customer answering somewhere else — another channel, or a call", async () => {
      await bypass(() => prisma.contact.createMany({ data: ["elsewhere", "called", "none"].map((n) => ({ id: `ct-fu-${n}`, organizationId: ORG, fullName: `Müştəri ${n}` })) }))
      await silent("c-elsewhere", 190, { contactId: "ct-fu-elsewhere" })
      await conversation("c-elsewhere-tg", { platform: "telegram", contactId: "ct-fu-elsewhere", extra: { status: "resolved" } })
      await writes("c-elsewhere-tg", 60, "Salam, Telegramdan yazıram")
      await silent("c-called", 190, { contactId: "ct-fu-called" })
      await bypass(() => prisma.callLog.create({
        data: { organizationId: ORG, contactId: "ct-fu-called", direction: "inbound", fromNumber: "+994501112233", toNumber: "+994123334455", status: "no-answer", createdAt: ago(30) },
      }))
      // A call before our answer, and a message on another channel before it, stop nothing.
      await silent("c-none", 190, { contactId: "ct-fu-none" })
      await conversation("c-none-tg", { platform: "telegram", contactId: "ct-fu-none", extra: { status: "resolved" } })
      await writes("c-none-tg", 400, "Köhnə mesaj")
      await bypass(() => prisma.callLog.create({
        data: { organizationId: ORG, contactId: "ct-fu-none", direction: "inbound", fromNumber: "+994501112244", toNumber: "+994123334455", status: "completed", wasAnswered: true, createdAt: ago(500) },
      }))
      expect(await pass()).toMatchObject({ sent: 1, skipped: 2 })
      expect((await runsOf("c-elsewhere"))[0]).toMatchObject({ status: "skipped", reason: "answered_elsewhere" })
      expect((await runsOf("c-called"))[0]).toMatchObject({ status: "skipped", reason: "answered_elsewhere" })
      expect(got("c-none")).toHaveLength(1)

      await usual({ stops: { otherChannel: false } })
      await switchedOn(10 * DAY)
      await silent("c-called-again", 190, { contactId: "ct-fu-called" })
      expect(await pass()).toMatchObject({ sent: 1 })
    })

    it("an employee holding the conversation: a task to them, in their language, instead of a message — once", async () => {
      await silent("c-hers", 190, { assignedTo: AYNUR, name: "Orxan Həsənov" })
      // A conversation still assigned to somebody who no longer works here is nobody's: the customer is reminded.
      await silent("c-gone", 190, { assignedTo: GONE })
      expect(await pass()).toMatchObject({ sent: 1, tasks: 1 })
      expect(got("c-hers")).toEqual([])
      expect(got("c-gone")).toHaveLength(1)
      const [run] = await runsOf("c-hers")
      expect(run).toMatchObject({ step: 1, kind: "task", status: "sent", reason: null, messageId: null, taskId: expect.any(String) })
      const tasks = await bypass<Array<{ id: string; title: string; description: string | null; assignedTo: string | null; dueDate: Date | null }>>(
        () => prisma.task.findMany({ where: { organizationId: ORG }, select: { id: true, title: true, description: true, assignedTo: true, dueDate: true } }),
      )
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({ id: run.taskId, assignedTo: AYNUR, title: "Orxan Həsənov молчит 3 ч — напишите или позвоните" })
      expect(tasks[0].description).toContain("WhatsApp")
      const bell = await bypass(() => prisma.notification.findMany({ where: { userId: AYNUR, entityType: "task" }, select: { entityId: true, message: true } }))
      expect(bell).toEqual([{ entityId: run.taskId, message: tasks[0].title }])
      // The reminders of that silence are hers now: no second task, no message later.
      expect(await pass(new Date(NOW.getTime() + 5 * HOUR * 60_000))).toMatchObject({ sent: 0, tasks: 0 })
      expect(await bypass(() => prisma.task.count({ where: { organizationId: ORG } }))).toBe(1)

      await usual({ stops: { staff: false } })
      await switchedOn(10 * DAY)
      await silent("c-hers-too", 190, { assignedTo: AYNUR })
      expect(await pass()).toMatchObject({ sent: 1, tasks: 0 })
    })

    it("Meta's twenty-four hours: free words do not go past them on WhatsApp, and Telegram has none", async () => {
      await usual({ steps: [step(23 * HOUR)] })
      await switchedOn(10 * DAY)
      // The customer wrote ten minutes before our answer: twenty-three hours and more ago.
      await silent("c-wa-late", 23 * HOUR + 5)
      await silent("c-tg-late", 23 * HOUR + 5, { platform: "telegram" })
      expect(await pass()).toMatchObject({ sent: 1, skipped: 1 })
      expect((await runsOf("c-wa-late"))[0]).toMatchObject({ status: "skipped", reason: "outside_window" })
      expect(got("c-wa-late")).toEqual([])
      expect(got("c-tg-late")).toHaveLength(1)
    })

    it("a reminder a day past its moment is dropped, not sent late", async () => {
      await silent("c-stale", 3 * HOUR + DAY + 30, { platform: "telegram" })
      expect(await pass()).toMatchObject({ sent: 0, skipped: 1 })
      expect((await runsOf("c-stale"))[0]).toMatchObject({ status: "skipped", reason: "too_late" })
      expect(network.sent).toEqual([])
    })
  })

  describe("where and when", () => {
    it("keeps to the organization's sending hours on its own clock", async () => {
      // Baku is UTC+4. Whichever half of the day it is there now, the other half is «closed».
      const minute = (NOW.getUTCHours() * 60 + NOW.getUTCMinutes() + 4 * 60) % (24 * 60)
      await usual({ hours: minute < 12 * 60 ? { from: "12:00", to: "24:00" } : { from: "00:00", to: "12:00" } })
      await switchedOn(10 * DAY)
      await silent("c-night", 190)
      expect(await pass()).toMatchObject({ organizations: 1, held: 1, sent: 0, silent: 0 })
      expect(await runsOf("c-night")).toEqual([])
      await rule({ hours: minute < 12 * 60 ? { from: "00:00", to: "12:00" } : { from: "12:00", to: "24:00" } })
      expect(await pass()).toMatchObject({ held: 0, sent: 1 })
    })

    it("never writes for another organization, or for one without Omni-Channel", async () => {
      await usual()
      await switchedOn(10 * DAY)
      await silent("c-mine", 190)
      await silent("c-theirs", 190, { organizationId: OTHER })
      await silent("c-no-module", 190, { organizationId: NO_MODULE })
      expect(await pass()).toMatchObject({ organizations: 1, sent: 1 })
      expect(got("c-mine")).toHaveLength(1)
      expect(got("c-theirs")).toEqual([])
      expect(got("c-no-module")).toEqual([])
      // What was written about this customer is the organization's own.
      const seen = await rls.runWithTenant(OTHER, () => prisma.inboxFollowUpRun.findMany({ select: { id: true } }))
      expect(seen).toEqual([])
      expect(await rls.runWithTenant(ORG, () => prisma.inboxFollowUpRun.count())).toBe(1)
    })

    it("refuses a run row that says «sent» and names nothing, or a reason on one that is with the customer", async () => {
      await silent("c-check", 190)
      const row = { organizationId: ORG, conversationId: "c-check", anchorMessageId: "m-x", channel: "whatsapp", dueAt: NOW }
      const create = (data: Record<string, unknown>) => bypass(() => prisma.inboxFollowUpRun.create({ data: { ...row, ...data } }))
      await expect(create({ step: 1, kind: "text", status: "sent", settledAt: NOW })).rejects.toThrow(/inbox_follow_up_runs_sent_check/)
      await expect(create({ step: 1, kind: "text", status: "sent", messageId: "m-y", reason: "too_late", settledAt: NOW })).rejects.toThrow(/inbox_follow_up_runs_reason_check/)
      await expect(create({ step: 1, kind: "text", status: "skipped", settledAt: NOW })).rejects.toThrow(/inbox_follow_up_runs_reason_check/)
      await expect(create({ step: 1, kind: "text", status: "claimed", settledAt: NOW })).rejects.toThrow(/inbox_follow_up_runs_settled_check/)
      await expect(create({ step: 1, kind: "fax", status: "claimed" })).rejects.toThrow(/inbox_follow_up_runs_kind_check/)
      await create({ step: 1, kind: "text", status: "claimed" })
      await expect(create({ step: 1, kind: "text", status: "claimed" })).rejects.toThrow()
    })

    it("rides every tenth minute, and a run that fails never throws", async () => {
      const tick = await import("@/lib/inbox/follow-ups-tick")
      const minutes = Array.from({ length: 60 }, (_, minute) => minute).filter((minute) => tick.isFollowUpsMinute(new Date(Date.UTC(2027, 0, 12, 6, minute))))
      expect(minutes).toEqual([7, 17, 27, 37, 47, 57])
      await usual()
      await switchedOn(10 * DAY)
      await silent("c-tick", 190)
      await bypass(() => tick.followUpsTick(NOW))
      expect(got("c-tick")).toHaveLength(1)
    })
  })

  describe("past Meta's window, only what is ticked", () => {
    const late = (afterMinutes: number, ticks: Record<string, unknown>, az = "") => ({ afterMinutes, kind: "text", text: { az, ru: "", en: "" }, late: { template: null, task: false, ...ticks } })
    const PAID = { template: "still_there" }
    /** WhatsApp only: a reminder after three hours, the paid template after two days. */
    const paidRule = async (over: Record<string, unknown> = {}) => {
      await usual({ channels: ["whatsapp"], steps: [step(3 * HOUR, AZ, RU), late(2 * DAY, PAID)], ...over })
      await switchedOn(20 * DAY)
    }
    /** The connected pages of these cases beside the usual two. */
    const page = (id: string, channelType: string) => bypass(() => prisma.channelConfig.create({
      data: { id, organizationId: ORG, channelType, configName: id, isActive: true, phoneNumberId: channelType === "whatsapp" ? "100200301" : null, accessToken: "token-not-used", settings: {} },
    }))
    const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
    const templates = (conversationId: string) => network.sent.filter((sent) => sent.to === phoneOf.get(conversationId) && sent.template).map((sent) => sent.template)
    const taskOf = async (conversationId: string) => {
      const [run] = (await runsOf(conversationId)).filter((row) => row.kind === "task")
      return run?.taskId ? bypass<{ assignedTo: string | null; title: string; description: string | null }>(() => prisma.task.findUniqueOrThrow({ where: { id: run.taskId! }, select: { assignedTo: true, title: true, description: true } })) : null
    }

    afterEach(async () => {
      await bypass(() => prisma.channelConfig.deleteMany({ where: { id: { in: [WA2, IG] } } }))
    })

    it("sends the approved template of that number, in the customer's language, once — and the thread keeps its words", async () => {
      await paidRule()
      await silent("c-paid", 2 * DAY + 5, { name: "Orxan Həsənov" })
      await silent("c-paid-ru", 2 * DAY + 5, { asked: "Есть трёхкомнатные квартиры?" })
      // The three-hour reminder went at its time; without it the first step would be a day too late.
      for (const id of ["c-paid", "c-paid-ru"]) {
        const [anchor] = await bypass<Array<{ id: string }>>(() => prisma.channelMessage.findMany({ where: { conversationId: id, direction: "outbound" }, select: { id: true } }))
        await bypass(() => prisma.inboxFollowUpRun.create({ data: {
          organizationId: ORG, conversationId: id, anchorMessageId: anchor.id, step: 1, kind: "text", status: "sent", channel: "whatsapp",
          messageId: `m-first-${id}`, dueAt: ago(2 * DAY - 3 * HOUR), createdAt: ago(2 * DAY - 3 * HOUR), settledAt: ago(2 * DAY - 3 * HOUR),
        } }))
      }
      expect(await pass()).toMatchObject({ sent: 2, skipped: 0, failed: 0 })
      expect(templates("c-paid")).toEqual([{ name: "still_there", language: "az", values: ["Orxan"] }])
      // No name — a polite word: Meta refuses an empty gap.
      expect(templates("c-paid-ru")).toEqual([{ name: "still_there", language: "ru", values: ["уважаемый клиент"] }])
      const [run] = (await runsOf("c-paid")).filter((row) => row.step === 2)
      const [row] = await reminders("c-paid")
      expect(run).toMatchObject({ kind: "template", status: "sent", reason: null, language: "az", messageId: row.id })
      expect(row.body).toBe("Salam, Orxan! Sorğunuzla bağlı sizə yazırıq.")
      expect(row.metadata).toMatchObject({ followUp: true, template: { name: "still_there", language: "az" } })
      expect(await pass()).toMatchObject({ sent: 0 })
      expect(await pass(later(DAY))).toMatchObject({ sent: 0 })
      expect(templates("c-paid")).toHaveLength(1)
    })

    it("writes for money to nobody who was silent before the box was ticked", async () => {
      await usual({ channels: ["whatsapp"], steps: [late(2 * DAY, PAID)] })
      // The channel has been on for weeks, the box for a day.
      await switchedOn(20 * DAY, ORG, false)
      await silent("c-old-silence", 2 * DAY + 5)
      expect(await pass()).toMatchObject({ sent: 0, skipped: 1 })
      expect((await runsOf("c-old-silence"))[0]).toMatchObject({ status: "skipped", reason: "outside_window" })
      expect(network.sent).toEqual([])
    })

    it("does not lose the template with a reminder that missed the window", async () => {
      await usual({ channels: ["whatsapp"], steps: [step(20 * HOUR, AZ), late(2 * DAY, PAID)] })
      await switchedOn(20 * DAY)
      // Answered ten hours after the customer wrote: at the twenty-hour step Meta takes no more words.
      const answeredLate = async (id: string, silentFor: number) => {
        await conversation(id)
        await writes(id, silentFor + 10 * HOUR)
        await operator(id, silentFor)
      }
      await answeredLate("c-answered-late", 20 * HOUR + 5)
      expect(await pass()).toMatchObject({ sent: 0, skipped: 0 })
      expect(await runsOf("c-answered-late")).toEqual([])
      await answeredLate("c-two-days", 2 * DAY + 5)
      expect(await pass()).toMatchObject({ sent: 1 })
      expect((await runsOf("c-two-days")).map((row) => [row.step, row.kind, row.status])).toEqual([[2, "template", "sent"]])
    })

    it("stops at two paid messages to one customer in thirty days", async () => {
      await usual({ channels: ["whatsapp"], steps: [late(2 * DAY, PAID)] })
      await switchedOn(60 * DAY)
      const had = (conversationId: string, minutesAgo: number, status = "sent") => bypass(() => prisma.inboxFollowUpRun.create({ data: {
        organizationId: ORG, conversationId, anchorMessageId: `older-${conversationId}-${minutesAgo}`, step: 1, kind: "template", status, channel: "whatsapp",
        ...(status === "sent" ? { messageId: `m-${conversationId}-${minutesAgo}` } : { reason: "send_failed" }),
        dueAt: ago(minutesAgo), createdAt: ago(minutesAgo), settledAt: ago(minutesAgo),
      } }))
      // One lately, one that never left and one from more than a month ago: this is the customer's second.
      await silent("c-second", 2 * DAY + 5)
      await had("c-second", 10 * DAY)
      await had("c-second", 12 * DAY, "failed")
      await had("c-second", 40 * DAY)
      await silent("c-enough", 2 * DAY + 5)
      await had("c-enough", 10 * DAY)
      await had("c-enough", 20 * DAY)
      expect(await pass()).toMatchObject({ sent: 1, skipped: 1 })
      expect(templates("c-second")).toHaveLength(1)
      expect((await runsOf("c-enough")).filter((row) => row.status === "skipped").map((row) => row.reason)).toEqual(["template_limit"])
      expect(got("c-enough")).toEqual([])
    })

    it("sends nothing from a number that has no such approved template — and a task instead when that is ticked", async () => {
      await page(WA2, "whatsapp")
      await usual({ channels: ["whatsapp"], steps: [late(2 * DAY, PAID)] })
      await switchedOn(20 * DAY)
      await silent("c-other-number", 2 * DAY + 5, { extra: { channelConfigId: WA2 } })
      expect(await pass()).toMatchObject({ sent: 0, skipped: 1 })
      expect((await runsOf("c-other-number"))[0]).toMatchObject({ status: "skipped", reason: "no_template" })

      await usual({ channels: ["whatsapp"], steps: [late(2 * DAY, { ...PAID, task: true })], taskPeople: [LEYLA] })
      await switchedOn(20 * DAY)
      await silent("c-other-number-2", 2 * DAY + 5, { extra: { channelConfigId: WA2 } })
      expect(await pass()).toMatchObject({ sent: 0, tasks: 1 })
      expect(await taskOf("c-other-number-2")).toMatchObject({ assignedTo: LEYLA, description: expect.stringContaining("yazışmadan şablon göndərin") })
      expect(network.sent).toEqual([])
    })

    it("gives the task to one of the people named — who sees that page, the least loaded first — or to the owner of the open deal", async () => {
      await page(IG, "instagram")
      await usual({ channels: ["instagram"], steps: [late(2 * DAY, { task: true })], taskPeople: [KAMRAN, AYNUR, LEYLA] })
      await switchedOn(20 * DAY)
      const instagram = (id: string, over: Parameters<typeof silent>[2] = {}) => silent(id, 2 * DAY + 5, { platform: "instagram", extra: { channelConfigId: IG }, name: "Orxan Həsənov", ...over })
      await instagram("c-ig-1")
      expect(await pass()).toMatchObject({ sent: 0, tasks: 1 })
      // Kamran is named first and may not see this page.
      expect(await taskOf("c-ig-1")).toMatchObject({ assignedTo: AYNUR, title: "Orxan Həsənov молчит 2 дн. — напишите или позвоните", description: expect.stringContaining("из приложения Instagram") })
      await instagram("c-ig-2")
      await pass()
      expect(await taskOf("c-ig-2")).toMatchObject({ assignedTo: LEYLA })

      await bypass(async () => {
        await prisma.contact.create({ data: { id: "ct-ig", organizationId: ORG, fullName: "Orxan Həsənov" } })
        await prisma.deal.create({ data: { id: "d-ig", organizationId: ORG, name: "Mənzil", stage: "LEAD", contactId: "ct-ig", assignedTo: ADMIN } })
      })
      await instagram("c-ig-3", { contactId: "ct-ig" })
      await pass()
      expect(await taskOf("c-ig-3")).toMatchObject({ assignedTo: ADMIN })
      expect(network.sent).toEqual([])
      // Handed over once: the silence is the person's now.
      expect(await pass(later(DAY))).toMatchObject({ tasks: 0, skipped: 0 })
    })

    it("refuses a template and a person the organization does not have, and lets a rule with a withdrawn one be switched off", async () => {
      // At any hour: with the rule's own 09:00–21:00 the last pass is held back from nine in the evening to nine in the morning, Baku time.
      const body = (ticks: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
        enabled: true, channels: ["whatsapp"], steps: [late(2 * DAY, ticks)], hours: { from: "00:00", to: "24:00" }, ...over,
      })
      for (const name of ["theirs", "two_gaps", "being_checked", "no_such"]) {
        expect((await save(body({ template: name }))).body, name).toMatchObject({ code: "INVALID", field: "steps", problem: "template_unknown", step: 1 })
      }
      for (const id of [GONE, NO_INBOX, "nobody"]) {
        expect((await save(body({ task: true }, { taskPeople: [id] }))).body, id).toMatchObject({ code: "INVALID", field: "taskPeople", problem: "person_unknown" })
      }
      await rule(body(PAID))
      await bypass(() => prisma.whatsAppTemplate.updateMany({ where: { name: "still_there" }, data: { status: "PAUSED" } }))
      try {
        expect((await rule({ enabled: false })).enabled).toBe(false)
        await rule(body(PAID))
        await switchedOn(20 * DAY)
        await silent("c-withdrawn", 2 * DAY + 5)
        expect(await pass()).toMatchObject({ sent: 0, skipped: 1 })
        expect((await runsOf("c-withdrawn"))[0]).toMatchObject({ reason: "no_template" })
      } finally {
        await bypass(() => prisma.whatsAppTemplate.updateMany({ where: { name: "still_there" }, data: { status: "APPROVED" } }))
      }
    })

    it("is counted with what Meta charges for it", async () => {
      await usual({ channels: ["whatsapp"], steps: [late(2 * DAY, PAID)] })
      await switchedOn(20 * DAY)
      await silent("c-cost", 2 * DAY + 5)
      await pass()
      signIn(ADMIN, "admin")
      const res = await outcome.GET(new NextRequest("http://localhost:3000/api/v1/settings/inbox-follow-ups/results"), undefined as never)
      expect((await res.json()).data).toMatchObject({ reminded: 1, messages: 1, paid: { messages: 1, usd: 0.086 } })
    })
  })

  describe("what the reminders did", () => {
    const read = async (who: [string, string, string?] = [ADMIN, "admin"]) => {
      signIn(...who)
      const res = await outcome.GET(new NextRequest("http://localhost:3000/api/v1/settings/inbox-follow-ups/results"), undefined as never)
      return { status: res.status, body: await res.json() }
    }
    /** A run as the pass leaves it, at a moment of the past the case names. */
    const ran = (conversationId: string, minutesAgo: number, data: Record<string, unknown>, organizationId = ORG) => bypass(() => prisma.inboxFollowUpRun.create({
      data: {
        organizationId, conversationId, anchorMessageId: `anchor-${conversationId}`, channel: "whatsapp", step: 1, kind: "text",
        dueAt: ago(minutesAgo), createdAt: ago(minutesAgo), settledAt: ago(minutesAgo), ...data,
      },
    }))
    const reminded = (conversationId: string, minutesAgo: number, stepNumber = 1, organizationId = ORG) =>
      ran(conversationId, minutesAgo, { status: "sent", step: stepNumber, messageId: `m-${conversationId}-${stepNumber}` }, organizationId)

    it("says nothing happened before anything did, and only to whoever reads the rule", async () => {
      expect((await read([AYNUR, "sales"])).status).toBe(403)
      const empty = await read()
      expect(empty.status).toBe(200)
      expect(empty.body.data).toEqual({
        days: 30, answerHours: 48, reminded: 0, messages: 0, answered: 0, waiting: 0, tasks: 0,
        paid: { messages: 0, usd: 0 }, notSent: { outsideWindow: 0, late: 0, noTemplate: 0, limit: 0, failed: 0 }, stopped: 0,
      })
    })

    it("counts the customers reminded, those who wrote within 48 hours after it, the tasks and what did not go", async () => {
      // Wrote five hours after the reminder.
      await silent("c-a", 3 * DAY + 3 * HOUR)
      await reminded("c-a", 3 * DAY)
      await writes("c-a", 3 * DAY - 5 * HOUR, "Bəli, göndərin.")
      // Two reminders; wrote three days after the last — that is not «after the reminder».
      await silent("c-b", 6 * DAY)
      await reminded("c-b", 5 * DAY, 1)
      await reminded("c-b", 4 * DAY, 2)
      await writes("c-b", 1 * DAY, "Salam")
      // Reminded ten hours ago, silent so far: their two days have not run out.
      await silent("c-c", 13 * HOUR)
      await reminded("c-c", 10 * HOUR)
      // The only message after it is imported history: nobody wrote.
      await silent("c-d", 21 * DAY)
      await reminded("c-d", 20 * DAY)
      await writes("c-d", 20 * DAY - HOUR, "köhnə mesaj", { historyImportedAt: ago(DAY), metadata: { historyImport: true } })
      // Older than the thirty days shown.
      await silent("c-e", 41 * DAY)
      await reminded("c-e", 40 * DAY)
      await writes("c-e", 40 * DAY - HOUR, "Bəli")
      // A task to the employee instead of a message.
      await silent("c-f", 3 * DAY)
      await ran("c-f", 2 * DAY, { status: "sent", kind: "task", taskId: "task-c-f" })
      // What did not go, and what the rule held back by itself.
      for (const [id, status, reason] of [
        ["c-g", "skipped", "outside_window"], ["c-h", "skipped", "too_late"], ["c-i", "failed", "send_failed"],
        ["c-j", "skipped", "customer_declined"], ["c-k", "skipped", "answered_elsewhere"],
        ["c-l", "skipped", "no_template"], ["c-m", "skipped", "template_limit"],
      ] as const) {
        await silent(id, 2 * DAY)
        await ran(id, DAY, { status, reason })
      }
      // Another organization's reminder and its answer.
      await silent("c-theirs", 3 * DAY, { organizationId: OTHER })
      await reminded("c-theirs", 2 * DAY, 1, OTHER)
      await writes("c-theirs", 2 * DAY - HOUR, "Bəli")

      expect((await read()).body.data).toEqual({
        days: 30, answerHours: 48, reminded: 4, messages: 5, answered: 1, waiting: 1, tasks: 1,
        paid: { messages: 0, usd: 0 }, notSent: { outsideWindow: 1, late: 1, noTemplate: 1, limit: 1, failed: 1 }, stopped: 2,
      })
      expect((await read([ADMIN, "admin", OTHER])).body.data).toMatchObject({ reminded: 1, messages: 1, answered: 1, waiting: 0, tasks: 0, stopped: 0 })
    })

    it("counts a reminder the real pass sent, and the customer's reply to it", async () => {
      await usual()
      await switchedOn(10 * DAY)
      await silent("c-real", 190, { name: "Orxan Həsənov" })
      expect(await pass()).toMatchObject({ sent: 1 })
      expect((await read()).body.data).toMatchObject({ reminded: 1, messages: 1, answered: 0, waiting: 1 })
      // The customer answers a minute from now — after the reminder, which left on the real clock.
      const fromNow = Math.ceil((Date.now() - NOW.getTime()) / 60_000) + 1
      await writes("c-real", -fromNow, "Bəli, göndərin.")
      expect((await read()).body.data).toMatchObject({ reminded: 1, messages: 1, answered: 1, waiting: 0 })
    })
  })
})

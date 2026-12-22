/**
 * «Клиент без ответа N минут» (src/lib/inbox/unanswered-alert, unanswered-alert-run) on a real
 * Postgres, connected as an application role without BYPASSRLS, the tables under the standard tenant
 * policy. The real settings route, the real pass, the real bell route, the real minute tick and the real
 * webhook of the employees' bot; only the browser session, the push transport and Telegram's HTTP are
 * stood in.
 *
 * Owner 2026-12-22 (plan docs/module-plans/ai-agent-sales-gaps.md, step 1 — «Давай так»): a customer
 * wrote, nobody answered for N minutes — the head of sales is told. What is held here:
 *  - nothing is said until an administrator switches it on, and switching it on does not announce
 *    whoever was already waiting;
 *  - the N-th minute, not the one before; one episode is announced once however often the pass runs;
 *  - a person's answer ends the wait, a new question begins a new one; the AI's answer ends it, the
 *    AI handing over, a canned reply and a failed send do not; a thank-you asks for nothing;
 *  - imported history, a public comment, spam, the trash, a snoozed and a closed conversation, and
 *    another organization are never announced;
 *  - who is told: the chosen people, else managers and administrators — each in his own language,
 *    never somebody who cannot open the inbox, never about a page hidden from him;
 *  - the second person once, M minutes after the first notice, and not when somebody answered;
 *  - more than three at once are one line; what waited through closed hours is one line at opening;
 *  - the bell row is always written, the push follows the person's and the organization's switch;
 *  - in the employees' bot the notice about one customer is a card with «Götür»: only its owner's press
 *    counts, and only while the page is open to them and the conversation is open; one press takes the
 *    conversation, the colleagues' cards say who took it.
 *
 * The pass is run on a named clock (a Tuesday in January 2027, 06:00 UTC), never on the runner's.
 *
 * Set INBOX_UNANSWERED_ALERT_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   INBOX_UNANSWERED_ALERT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Inbox unanswered
 * alert database gate»), where `INBOX_UNANSWERED_ALERT_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.INBOX_UNANSWERED_ALERT_TEST_DATABASE_URL
if (!adminUrl && process.env.INBOX_UNANSWERED_ALERT_DB_GATE === "required") {
  throw new Error("INBOX_UNANSWERED_ALERT_TEST_DATABASE_URL is required by the inbox unanswered alert database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64) // test value, not a credential
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "inbox-unanswered-alert-test-secret"
  process.env.CRON_SECRET = "inbox-unanswered-alert-cron"
  const admin = process.env.INBOX_UNANSWERED_ALERT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `inbox_unanswered_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "inbox-unanswered-fixture-only"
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
/** The push transport: what a phone would receive. Who may be sent to is decided by the real lib/notifications. */
const pushes = vi.hoisted(() => ({ sent: [] as { orgId: string; userId: string | null; title: string; url?: string }[] }))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (orgId: string, userId: string | null, payload: { title: string; url?: string }) => {
    pushes.sent.push({ orgId, userId, title: payload.title, url: payload.url })
    return { sent: 1, removed: 0 }
  }),
}))

/** Telegram, stood in: what the employees' bot was asked to send. Any other address is refused. */
const BOT_TOKEN = "888000333:AAH-the-employees-bot-of-the-alert-test"
const telegram = vi.hoisted(() => ({ calls: [] as Array<{ method: string; body: Record<string, unknown> }>, secret: "" }))
async function fakeNetwork(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.hostname !== "api.telegram.org") throw new Error(`unexpected outbound request to ${url.href}`)
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
  const method = url.pathname.split("/")[2]
  telegram.calls.push({ method, body })
  const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 })
  if (method === "getMe") return ok({ id: 888000333, is_bot: true, username: "alert_test_staff_bot" })
  if (method === "setWebhook") {
    telegram.secret = String(body.secret_token)
    return ok(true)
  }
  return ok(method === "sendMessage" ? { message_id: 1000 + telegram.calls.length } : true)
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["users", "notifications", "social_conversations", "channel_messages", "channel_configs", "business_hours"]

const ORG = "org-ua"
const OTHER = "org-ua-other" // has the module, never switched the alert on
const NO_MODULE = "org-ua-no-module" // the setting says «on», the organization has no Omni-Channel
const ADMIN = "user-ua-admin"
const HEAD = "user-ua-head" // head of sales, reads Azerbaijani
const DIRECTOR = "user-ua-director" // reads Russian
const NO_IG = "user-ua-no-instagram" // a manager the Instagram page is hidden from, reads English
const NO_INBOX = "user-ua-no-inbox" // a manager with Omni-Channel hidden
const AYNUR = "user-ua-aynur" // a seller: conversations are hers, she is not told
const OTHER_ADMIN = "user-ua-other-admin"
const WA = "cfg-ua-wa"
const IG = "cfg-ua-ig"

/** A Tuesday, 06:00 UTC. Every moment below is minutes from it. */
const T = new Date("2027-01-12T06:00:00.000Z")
const at = (minutes: number) => new Date(T.getTime() + minutes * 60_000)

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "inbox-unanswered-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type BellRow = { userId: string; entityType: string | null; entityId: string | null; title: string; message: string | null; url: string | null }
type Run = import("@/lib/inbox/unanswered-alert-run").UnansweredAlertRun

;(scratch ? describe : describe.skip)("a customer nobody answered — on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let setting!: typeof import("@/app/api/v1/settings/inbox-unanswered-alert/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let pass!: typeof import("@/lib/inbox/unanswered-alert-run")
  let createdDb = false
  let createdRole = false
  let messageSeq = 0

  const bypass = <R,>(fn: () => Promise<R>): Promise<R> => rls.runWithRlsBypass(fn) as Promise<R>
  const signIn = (userId: string, role: string, organizationId = ORG) => {
    session.current = { user: { id: userId, organizationId, role, email: `${userId}@example.test`, name: userId } }
  }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })

  /** The administrator saves the setting on the real route. */
  async function save(body: unknown, who: [string, string] = [ADMIN, "admin"]) {
    signIn(...who)
    const res = await setting.PUT(request("/api/v1/settings/inbox-unanswered-alert", "PUT", body), undefined as never)
    return { status: res.status, body: await res.json() }
  }
  async function saved(body: unknown) {
    const res = await save(body)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    return res.body.data.settings as import("@/lib/inbox/unanswered-alert").UnansweredAlertSettings
  }

  /** The pass, as the minute tick runs it: inside the bypass, on the minute named. */
  const tick = (minutes: number): Promise<Run> => bypass(() => pass.runUnansweredAlerts(at(minutes)))

  /** What this person's bell shows — read through the bell's own route under his sign-in. */
  async function bellOf(userId: string, role = "manager", organizationId = ORG): Promise<BellRow[]> {
    signIn(userId, role, organizationId)
    const res = await bell.GET(request("/api/v1/notifications"), undefined as never)
    expect(res.status).toBe(200)
    const rows = (await res.json()).data.notifications as BellRow[]
    return rows.filter((row) => row.entityType === "inbox_unanswered")
  }
  const about = (rows: BellRow[], conversationId: string) => rows.filter((row) => row.entityId === conversationId)

  async function conversation(id: string, opts: {
    organizationId?: string; platform?: string; channelConfigId?: string | null; assignedTo?: string | null; name?: string; extra?: Record<string, unknown>
  } = {}) {
    const platform = opts.platform ?? "whatsapp"
    await bypass(() => prisma.socialConversation.create({
      data: {
        id, organizationId: opts.organizationId ?? ORG, platform, externalId: id,
        channelConfigId: opts.channelConfigId === undefined ? (platform === "instagram" ? IG : WA) : opts.channelConfigId,
        assignedTo: opts.assignedTo ?? null, contactName: opts.name ?? id, lastMessageAt: at(0), ...opts.extra,
      },
    }))
  }
  async function message(conversationId: string, minutes: number, direction: "inbound" | "outbound", body: string, extra: Record<string, unknown> = {}) {
    await bypass(async () => {
      const owner = await prisma.socialConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { organizationId: true, platform: true, channelConfigId: true } })
      await prisma.channelMessage.create({
        data: {
          id: `m-ua-${++messageSeq}`, organizationId: owner.organizationId, conversationId, channelType: owner.platform, channelConfigId: owner.channelConfigId,
          direction, body, createdAt: at(minutes), status: "delivered", metadata: {},
          from: direction === "inbound" ? `customer-${conversationId}` : "business", to: direction === "inbound" ? "business" : `customer-${conversationId}`,
          ...extra,
        },
      })
      await prisma.socialConversation.update({ where: { id: conversationId }, data: { lastMessageAt: at(minutes) } })
    })
  }
  const writes = (conversationId: string, minutes: number, body = "3 otaqlı variant varmı?", extra: Record<string, unknown> = {}) =>
    message(conversationId, minutes, "inbound", body, extra)
  const operator = (conversationId: string, minutes: number, body = "Bəli, var.", extra: Record<string, unknown> = {}) =>
    message(conversationId, minutes, "outbound", body, { metadata: { authorType: "operator", authorName: "Aynur" }, ...extra })

  type Stamp = { message: string | null; level: number | null }
  async function stampOf(conversationId: string): Promise<Stamp> {
    const rows = await bypass<Stamp[]>(() => prisma.$queryRaw`
      SELECT "unansweredAlertMessageId" AS message, "unansweredAlertLevel" AS level FROM social_conversations WHERE id = ${conversationId}`)
    return rows[0]
  }
  const storedSettings = async (): Promise<Record<string, unknown>> =>
    ((await bypass<{ settings: unknown }>(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))).settings ?? {}) as Record<string, unknown>

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'inbox-unanswered-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The CHECK of the migration, which `db push` does not know.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270306090000_inbox_unanswered_alert/migration.sql"), "utf8")
    const checks = migration.replace(/--[^\n]*\n/g, "\n").match(/ALTER TABLE "social_conversations"\s+ADD CONSTRAINT[^;]+;/g) ?? []
    expect(checks).toHaveLength(1)
    sql(scratch!.adminDb, checks.join("\n"))
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    // The CHECKs of the employees' bot cards: the statuses of a card's life, and the kinds — this alert's among them.
    const cardChecks = ["20261227090000_telegram_staff_ai_draft_cards", "20270307090000_telegram_staff_unanswered_card"]
      .map((name) => readFileSync(path.join(ROOT, `prisma/migrations/${name}/migration.sql`), "utf8").replace(/--[^\n]*\n/g, "\n").split(/\n\s*\n/).filter((part) => /telegram_staff_actions_(kind|status)_check/.test(part)).join(";\n"))
    sql(scratch!.adminDb, `${cardChecks.join(";\n")};`)
    vi.stubGlobal("fetch", vi.fn(fakeNetwork))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    setting = await import("@/app/api/v1/settings/inbox-unanswered-alert/route")
    bell = await import("@/app/api/v1/notifications/route")
    pass = await import("@/lib/inbox/unanswered-alert-run")

    await bypass(async () => {
      const modules = { crm: true, sales: true, omnichannel: true, settings: true }
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, modules, settings: { language: "az", inboxFollowUp: { enabled: true } } } })
      await prisma.organization.create({ data: { id: OTHER, name: OTHER, slug: OTHER, modules, settings: { language: "az" } } })
      await prisma.organization.create({
        data: { id: NO_MODULE, name: NO_MODULE, slug: NO_MODULE, modules: { crm: true, omnichannel: false, settings: true }, settings: { inboxUnansweredAlert: { enabled: true, minutes: 2 } } },
      })
      const people: Array<[string, string, string, string, string | null, Record<string, unknown>]> = [
        [ADMIN, ORG, "admin", "Admin", null, {}],
        [HEAD, ORG, "manager", "Rəşad Məmmədov", "az", {}],
        [DIRECTOR, ORG, "manager", "Direktor", "ru", {}],
        [NO_IG, ORG, "manager", "No Instagram", "en", { hiddenChannelConfigIds: [IG] }],
        [NO_INBOX, ORG, "manager", "No inbox", "az", { hiddenModules: ["omnichannel"] }],
        [AYNUR, ORG, "sales", "Aynur Həsənova", "az", {}],
        [OTHER_ADMIN, OTHER, "admin", "Other admin", null, {}],
        ["user-ua-nomodule-admin", NO_MODULE, "admin", "No module admin", null, {}],
      ]
      for (const [id, organizationId, role, name, preferredLanguage, extra] of people) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name, role, passwordHash: "x", preferredLanguage, ...extra } })
      }
      await prisma.channelConfig.createMany({
        data: [
          { id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Satış WhatsApp", phoneNumber: "+994120000000" },
          { id: IG, organizationId: ORG, channelType: "instagram", configName: "satis.baku", pageId: "ig-ua-page" },
        ],
      })
    })
  }, 420_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    vi.unstubAllGlobals()
  }, 60_000)

  it("says nothing until an administrator switches it on", async () => {
    await conversation("c-ua-before", { name: "Əvvəl yazan" })
    await writes("c-ua-before", -30)
    await conversation("c-ua-other-org", { organizationId: OTHER, channelConfigId: null })
    await writes("c-ua-other-org", 1)
    await conversation("c-ua-no-module", { organizationId: NO_MODULE, channelConfigId: null })
    await writes("c-ua-no-module", 1)

    // Three organizations with a waiting customer: none switched on with the module — nobody is read.
    expect(await tick(20)).toEqual({ organizations: 0, scanned: 0, told: 0, second: 0, held: 0, failed: 0 })
    expect(await bypass(() => prisma.notification.count())).toBe(0)
    expect(pushes.sent).toEqual([])
  })

  it("the setting: an administrator's, with people who can open the inbox, and nothing else of the organization moved", async () => {
    signIn(ADMIN, "admin")
    const before = await setting.GET(request("/api/v1/settings/inbox-unanswered-alert"), undefined as never)
    expect(before.status).toBe(200)
    const shown = (await before.json()).data
    expect(shown.settings).toEqual({ enabled: false, enabledAt: null, minutes: 10, people: [], push: true, onlyBusinessHours: true, second: null, aiCounts: true })
    // Whoever can open the inbox can be chosen — not the manager it is hidden from, not another organization's.
    expect((shown.people as Array<{ id: string }>).map((person) => person.id).sort()).toEqual([ADMIN, AYNUR, DIRECTOR, HEAD, NO_IG].sort())

    expect((await save({ enabled: true }, [AYNUR, "sales"])).status).toBe(403)
    expect((await save({ enabled: true }, [HEAD, "manager"])).status).toBe(403)
    expect(await save({ enabled: true, minutes: 1 })).toMatchObject({ status: 400, body: { field: "minutes" } })
    expect(await save({ enabled: true, people: [OTHER_ADMIN] })).toMatchObject({ status: 400, body: { code: "PERSON_UNKNOWN", field: "people" } })
    expect(await save({ enabled: true, people: [NO_INBOX] })).toMatchObject({ status: 400, body: { code: "PERSON_UNKNOWN", field: "people" } })
    expect(await save({ enabled: true, second: { userId: OTHER_ADMIN, afterMinutes: 20 } })).toMatchObject({ status: 400, body: { code: "PERSON_UNKNOWN", field: "second" } })
    // A refused save wrote nothing.
    expect((await storedSettings()).inboxUnansweredAlert).toBeUndefined()

    const justBefore = Date.now()
    const on = await saved({ enabled: true })
    expect(on).toMatchObject({ enabled: true, minutes: 10, people: [], second: null })
    expect(Date.parse(on.enabledAt!)).toBeGreaterThanOrEqual(justBefore - 1_000)
    expect(Date.parse(on.enabledAt!)).toBeLessThanOrEqual(Date.now() + 1_000)

    // The organization's other settings are where they were.
    const stored = await storedSettings()
    expect(stored.language).toBe("az")
    expect(stored.inboxFollowUp).toEqual({ enabled: true })
    // A later save does not move the moment it was switched on.
    expect((await saved({ minutes: 10 })).enabledAt).toBe(on.enabledAt)

    // From here the clock is named: it was switched on at T.
    await bypass(() => prisma.$executeRaw`
      UPDATE organizations SET settings = jsonb_set(settings, '{inboxUnansweredAlert,enabledAt}', to_jsonb(${T.toISOString()}::text)) WHERE id = ${ORG}`)
  })

  it("the tenth minute, not the ninth — and each of the people in his own language, once", async () => {
    await conversation("c-ua-wait", { assignedTo: AYNUR, name: "Kamran Əliyev" })
    await writes("c-ua-wait", 1)
    await writes("c-ua-wait", 4, "Alo?")

    expect(await tick(10)).toMatchObject({ organizations: 1, told: 0 })
    expect(await bellOf(HEAD)).toEqual([])
    // Counted from his first unanswered message, not from the latest.
    expect(await tick(11)).toMatchObject({ told: 1, second: 0, held: 0, failed: 0 })

    const url = "/inbox?conversation=c-ua-wait"
    expect(await bellOf(HEAD)).toMatchObject([{ entityId: "c-ua-wait", url, title: "Müştəri 10 dəq cavabsızdır", message: "Kamran Əliyev · WhatsApp · Məsul: Aynur Həsənova" }])
    expect(await bellOf(DIRECTOR)).toMatchObject([{ url, title: "Клиент 10 мин без ответа", message: "Kamran Əliyev · WhatsApp · Ответственный: Aynur Həsənova" }])
    expect(await bellOf(NO_IG)).toMatchObject([{ url, title: "A customer has waited 10 min", message: "Kamran Əliyev · WhatsApp · Assigned to Aynur Həsənova" }])
    // Nobody chosen: managers and administrators; the administrator reads the organization's language.
    expect(await bellOf(ADMIN, "admin")).toMatchObject([{ url, title: "Müştəri 10 dəq cavabsızdır" }])
    // Not the seller, not the manager the inbox is hidden from, not another organization.
    expect(await bellOf(AYNUR, "sales")).toEqual([])
    expect(await bellOf(NO_INBOX)).toEqual([])
    expect(await bellOf(OTHER_ADMIN, "admin", OTHER)).toEqual([])
    expect(await bypass(() => prisma.notification.count({ where: { userId: { in: [AYNUR, NO_INBOX, OTHER_ADMIN] } } }))).toBe(0)

    // The push reached the same four, and opens the conversation.
    expect(pushes.sent.map((push) => [push.userId, push.url]).sort()).toEqual([ADMIN, HEAD, DIRECTOR, NO_IG].map((id) => [id, url]).sort())
    expect(pushes.sent.find((push) => push.userId === DIRECTOR)?.title).toBe("Клиент 10 мин без ответа")

    // The next minutes run again and say nothing new — minute 12 is one that looks back the whole way.
    expect(pass.isWidePassMinute(at(12))).toBe(true)
    for (const minute of [12, 13]) expect(await tick(minute)).toMatchObject({ told: 0, second: 0 })
    expect(await bellOf(HEAD)).toHaveLength(1)
    expect(pushes.sent).toHaveLength(4)
    // Nor the customer who wrote before it was switched on, whom the wide minute did read.
    expect(await stampOf("c-ua-before")).toEqual({ message: null, level: null })
  })

  it("what an answer is: a person's and the AI's end the wait — a hand-over, a canned reply and a failed send do not", async () => {
    await saved({ people: [HEAD] })
    pushes.sent.length = 0

    await conversation("c-ua-handoff", { name: "Leyla" })
    await writes("c-ua-handoff", 22)
    await message("c-ua-handoff", 22.5, "outbound", "Sizi menecerə yönləndirirəm.", { metadata: { autoReply: true, aiAutoReply: true, escalated: true } })
    await conversation("c-ua-canned", { name: "Orxan" })
    await writes("c-ua-canned", 23)
    await message("c-ua-canned", 23.1, "outbound", "Salam! Tezliklə cavab verəcəyik.", { metadata: { autoReply: true, chatbotRuleId: "rule-1" } })
    await conversation("c-ua-failed", { name: "Nigar", assignedTo: AYNUR })
    await writes("c-ua-failed", 24)
    await operator("c-ua-failed", 25, "Bəli, var.", { status: "failed" })

    await conversation("c-ua-answered")
    await writes("c-ua-answered", 22)
    await operator("c-ua-answered", 24)
    await conversation("c-ua-ai")
    await writes("c-ua-ai", 22)
    await message("c-ua-ai", 22.2, "outbound", "Bəli, 3 otaqlı mənzillər var.", { metadata: { autoReply: true, aiAutoReply: true } })
    await conversation("c-ua-draft")
    await writes("c-ua-draft", 22)
    await message("c-ua-draft", 25, "outbound", "Bəli, var.", { metadata: { autoReply: true, aiAutoReply: true, aiDraftApproved: true, approvedBy: AYNUR } })
    await conversation("c-ua-thanks")
    await writes("c-ua-thanks", 22, "Qiymət neçədir?")
    await operator("c-ua-thanks", 23, "120 000 AZN.")
    await writes("c-ua-thanks", 24, "Çox sağ olun!")

    await conversation("c-ua-history")
    await writes("c-ua-history", 22, "köhnə yazışma", { historyImportedAt: at(22) })
    await conversation("c-ua-comment", { platform: "instagram" })
    await writes("c-ua-comment", 22, "+", { metadata: { igComment: { id: "comment-1", mediaId: "media-1" } } })
    await conversation("c-ua-spam", { extra: { tags: ["Spam"] } })
    await writes("c-ua-spam", 22)
    await conversation("c-ua-snoozed", { extra: { snoozedUntil: at(7 * 24 * 60) } })
    await writes("c-ua-snoozed", 22)
    await conversation("c-ua-trash", { extra: { deletedAt: at(22), deletedBy: AYNUR } })
    await writes("c-ua-trash", 22)
    await conversation("c-ua-resolved", { extra: { status: "resolved", closedAt: at(22) } })
    await writes("c-ua-resolved", 22)

    const told: Record<number, number> = {}
    for (const minute of [31, 32, 33, 34, 35, 36, 37]) told[minute] = (await tick(minute)).told
    // One a minute, as each came due — so each is a notice of its own.
    expect(told).toEqual({ 31: 0, 32: 1, 33: 1, 34: 1, 35: 0, 36: 0, 37: 0 })

    const head = await bellOf(HEAD)
    expect(head.map((row) => row.entityId).sort()).toEqual(["c-ua-canned", "c-ua-failed", "c-ua-handoff", "c-ua-wait"])
    expect(about(head, "c-ua-handoff")).toMatchObject([{ title: "Müştəri 10 dəq cavabsızdır", message: "Leyla · WhatsApp · Məsul yoxdur" }])
    expect(about(head, "c-ua-failed")).toMatchObject([{ message: "Nigar · WhatsApp · Məsul: Aynur Həsənova" }])
    // Only the head of sales was chosen now: the director heard of the first customer and of nobody since.
    expect((await bellOf(DIRECTOR)).map((row) => row.entityId)).toEqual(["c-ua-wait"])
    expect(pushes.sent.map((push) => push.userId)).toEqual([HEAD, HEAD, HEAD])
    for (const quiet of ["c-ua-answered", "c-ua-ai", "c-ua-draft", "c-ua-thanks", "c-ua-history", "c-ua-comment", "c-ua-spam", "c-ua-snoozed", "c-ua-trash", "c-ua-resolved"]) {
      expect(await stampOf(quiet), quiet).toEqual({ message: null, level: null })
    }
  })

  it("an organization where the AI's answer does not count is told about the customer the AI answered", async () => {
    await saved({ aiCounts: false })
    // «c-ua-ai» has waited since minute 22; the thank-you and the answered ones still ask for nothing.
    expect(await tick(38)).toMatchObject({ told: 1 })
    expect(about(await bellOf(HEAD), "c-ua-ai")).toMatchObject([{ title: "Müştəri 16 dəq cavabsızdır" }])
    await saved({ aiCounts: true })
    await operator("c-ua-ai", 39)
  })

  it("an answer ends the wait; the next question begins a new one, announced once more", async () => {
    await operator("c-ua-wait", 40)
    await writes("c-ua-wait", 44, "Bəs ipoteka ilə olur?")
    expect(await tick(53)).toMatchObject({ told: 0 })
    expect(await tick(54)).toMatchObject({ told: 1 })
    expect(about(await bellOf(HEAD), "c-ua-wait")).toHaveLength(2)
    expect(await tick(55)).toMatchObject({ told: 0 })
  })

  it("the second person: once, M minutes after the first notice — and not when somebody answered meanwhile", async () => {
    // First notices so far: the hand-over at 32, the canned reply at 33, the failed send at 34, the new question at 54.
    await operator("c-ua-handoff", 55.2)
    await operator("c-ua-canned", 55.4)
    await saved({ second: { userId: DIRECTOR, afterMinutes: 20 } })
    pushes.sent.length = 0

    // The failed send's first notice is 22 minutes old and nobody answered: the director hears of it now.
    expect(await tick(56)).toMatchObject({ told: 0, second: 1 })
    const failed = about(await bellOf(DIRECTOR), "c-ua-failed")
    expect(failed).toMatchObject([{ url: "/inbox?conversation=c-ua-failed", title: "Ответа всё ещё нет: 32 мин", message: "Nigar · WhatsApp · Ответственный: Aynur Həsənova" }])
    expect(await stampOf("c-ua-failed")).toMatchObject({ level: 2 })
    // Those somebody answered are not his business.
    expect(about(await bellOf(DIRECTOR), "c-ua-handoff")).toEqual([])
    expect(about(await bellOf(DIRECTOR), "c-ua-canned")).toEqual([])

    // A new customer: the head of sales at the tenth minute, the director twenty minutes after that — not one before.
    await conversation("c-ua-second", { name: "Tural" })
    await writes("c-ua-second", 57)
    expect(await tick(66)).toMatchObject({ told: 0, second: 0 })
    expect(await tick(67)).toMatchObject({ told: 1, second: 0 })
    // The question announced at 54 gets its answer at 60: the director never hears of it.
    await operator("c-ua-wait", 60)
    for (const minute of [74, 75]) expect(await tick(minute)).toMatchObject({ told: 0, second: 0 })
    expect(await tick(86)).toMatchObject({ told: 0, second: 0 })
    expect(await tick(87)).toMatchObject({ told: 0, second: 1 })
    expect(about(await bellOf(DIRECTOR), "c-ua-second")).toMatchObject([{ title: "Ответа всё ещё нет: 30 мин", message: "Tural · WhatsApp · Никому не назначена" }])
    // Once each: later minutes add nothing, the head of sales is not told twice, the director not a third time.
    for (const minute of [88, 89, 92]) expect(await tick(minute)).toMatchObject({ told: 0, second: 0 })
    expect(about(await bellOf(HEAD), "c-ua-failed")).toHaveLength(1)
    expect(about(await bellOf(HEAD), "c-ua-second")).toHaveLength(1)
    expect(about(await bellOf(DIRECTOR), "c-ua-second")).toHaveLength(1)
    expect(about(await bellOf(DIRECTOR), "c-ua-wait")).toHaveLength(1) // the first notice of all, when nobody was chosen
    expect(pushes.sent.map((push) => [push.userId, push.title])).toEqual([
      [DIRECTOR, "Ответа всё ещё нет: 32 мин"], [HEAD, "Müştəri 10 dəq cavabsızdır"], [DIRECTOR, "Ответа всё ещё нет: 30 мин"],
    ])

    await saved({ second: null })
    await operator("c-ua-failed", 93)
    await operator("c-ua-second", 93)
  })

  it("five customers at once are one line — and a person counts only the pages he can open", async () => {
    await saved({ people: [HEAD, NO_IG] })
    pushes.sent.length = 0
    const burst = ["c-ua-b1", "c-ua-b2", "c-ua-b3", "c-ua-b4", "c-ua-b5"]
    for (const id of burst) {
      await conversation(id, { platform: id > "c-ua-b3" ? "instagram" : "whatsapp", name: `Müştəri ${id.slice(-2)}` })
      await writes(id, 100)
    }
    expect(await tick(110)).toMatchObject({ told: 5 })

    const head = await bellOf(HEAD)
    expect(head.filter((row) => row.entityId === "list")).toMatchObject([
      { url: "/inbox", title: "5 müştəri 10 dəqiqədən çox gözləyir", message: "Gələn qutusunda «Cavab gözləyir» siyahısını açın" },
    ])
    expect(head.filter((row) => burst.includes(row.entityId ?? ""))).toEqual([])
    // The manager Instagram is hidden from: the three WhatsApp customers, each by name; nothing about the other two.
    const noIg = (await bellOf(NO_IG)).filter((row) => row.entityId !== "c-ua-wait")
    expect(noIg.map((row) => row.entityId).sort()).toEqual(["c-ua-b1", "c-ua-b2", "c-ua-b3"])
    expect(noIg.every((row) => row.title === "A customer has waited 10 min")).toBe(true)
    expect(pushes.sent.filter((push) => push.userId === HEAD).map((push) => push.url)).toEqual(["/inbox"])
    expect(pushes.sent.filter((push) => push.userId === NO_IG)).toHaveLength(3)

    // All five are claimed: the next minute says nothing.
    expect(await tick(111)).toMatchObject({ told: 0 })
    expect((await bellOf(HEAD)).filter((row) => row.entityId === "list")).toHaveLength(1)
    for (const id of burst) await operator(id, 112)
  })

  it("nobody who may see the page — nothing is claimed, so the next person chosen is still told", async () => {
    await saved({ people: [NO_IG] })
    await conversation("c-ua-ig-only", { platform: "instagram", name: "Səbinə" })
    await writes("c-ua-ig-only", 113)
    expect(await tick(123)).toMatchObject({ told: 0 })
    expect(await stampOf("c-ua-ig-only")).toEqual({ message: null, level: null })
    expect(about(await bellOf(NO_IG), "c-ua-ig-only")).toEqual([])

    await saved({ people: [HEAD] })
    expect(await tick(124)).toMatchObject({ told: 1 })
    expect(about(await bellOf(HEAD), "c-ua-ig-only")).toMatchObject([{ title: "Müştəri 11 dəq cavabsızdır", message: "Səbinə · Instagram · Məsul yoxdur" }])
    await operator("c-ua-ig-only", 125)
  })

  it("closed hours hold a notice and do not lose it: at opening the night is one line", async () => {
    // Mon–Fri 09:00–18:00 UTC for the organization; the Instagram page keeps hours of its own, around the clock.
    const week = (start: string, end: string, days: string[]) => Object.fromEntries(
      ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, days.includes(day) ? { enabled: true, intervals: [{ start, end }] } : { enabled: false, intervals: [] }]),
    )
    const { pageBusinessHoursKey } = await import("@/lib/inbox/business-hours")
    await bypass(() => prisma.businessHours.createMany({
      data: [
        { organizationId: ORG, channelType: "all", timezone: "UTC", schedule: week("09:00", "18:00", ["mon", "tue", "wed", "thu", "fri"]) },
        { organizationId: ORG, channelType: pageBusinessHoursKey(IG), timezone: "UTC", schedule: week("00:00", "23:59", ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) },
      ],
    }))
    pushes.sent.length = 0
    // 08:10–08:18 UTC: three on WhatsApp (closed), one on the Instagram page (open).
    const night = ["c-ua-n1", "c-ua-n2", "c-ua-n3"]
    for (const [index, id] of night.entries()) {
      await conversation(id, { name: `Gecə ${id.slice(-2)}` })
      await writes(id, 130 + index * 4)
    }
    await conversation("c-ua-ig-day", { platform: "instagram", name: "Aytən" })
    await writes("c-ua-ig-day", 135)

    // 08:30: three are due and held; the Instagram customer is announced, his page being open.
    expect(await tick(150)).toMatchObject({ told: 1, held: 3 })
    expect(about(await bellOf(HEAD), "c-ua-ig-day")).toMatchObject([{ title: "Müştəri 15 dəq cavabsızdır", message: "Aytən · Instagram · Məsul yoxdur" }])
    for (const id of night) expect(await stampOf(id)).toEqual({ message: null, level: null })
    await operator("c-ua-ig-day", 151)

    // 09:00, open. The minute that looks back the whole way is 09:02 — it finds what the night held.
    expect(pass.isWidePassMinute(at(180))).toBe(false)
    expect(await tick(180)).toMatchObject({ told: 0, held: 0 })
    expect(pass.isWidePassMinute(at(182))).toBe(true)
    expect(await tick(182)).toMatchObject({ told: 3, held: 0 })
    const head = await bellOf(HEAD)
    expect(head.filter((row) => row.title.startsWith("İş vaxtından kənar"))).toMatchObject([
      { entityId: "list", url: "/inbox", title: "İş vaxtından kənar 3 müştəri yazıb" },
    ])
    expect(head.filter((row) => night.includes(row.entityId ?? ""))).toEqual([])
    expect(pushes.sent.map((push) => push.url)).toEqual(["/inbox?conversation=c-ua-ig-day", "/inbox"])
    expect(await tick(187)).toMatchObject({ told: 0 })
    for (const id of night) await operator(id, 188)
  })

  it("an organization that wants to hear at night is told at night", async () => {
    await saved({ onlyBusinessHours: false })
    await conversation("c-ua-late", { name: "Fərid" })
    await writes("c-ua-late", 780) // 19:00 UTC, after closing
    expect(await tick(790)).toMatchObject({ told: 1, held: 0 })
    expect(about(await bellOf(HEAD), "c-ua-late")).toMatchObject([{ title: "Müştəri 10 dəq cavabsızdır" }])
    await operator("c-ua-late", 791)
  })

  it("the bell row is always written; the push follows the person's switch and the organization's", async () => {
    await saved({ people: [HEAD, DIRECTOR] })
    // The head of sales switched this very kind off for himself.
    await bypass(() => prisma.userPreference.create({
      data: { userId: HEAD, organizationId: ORG, data: { notificationPreferences: { Communication: { types: { "inbox.unanswered": false } } } } },
    }))
    pushes.sent.length = 0
    await conversation("c-ua-quiet", { name: "Zaur" })
    await writes("c-ua-quiet", 800)
    expect(await tick(810)).toMatchObject({ told: 1 })
    expect(about(await bellOf(HEAD), "c-ua-quiet")).toHaveLength(1)
    expect(about(await bellOf(DIRECTOR), "c-ua-quiet")).toHaveLength(1)
    expect(pushes.sent.map((push) => push.userId)).toEqual([DIRECTOR])
    await operator("c-ua-quiet", 811)

    // The organization keeps the bell and sends no pushes at all.
    await saved({ push: false })
    pushes.sent.length = 0
    await conversation("c-ua-bell-only", { name: "Günel" })
    await writes("c-ua-bell-only", 820)
    expect(await tick(830)).toMatchObject({ told: 1 })
    expect(about(await bellOf(DIRECTOR), "c-ua-bell-only")).toHaveLength(1)
    expect(pushes.sent).toEqual([])
    await operator("c-ua-bell-only", 831)
  })

  it("in the employees' bot the notice is a card with «Götür» — one press takes the conversation", async () => {
    const { connectStaffBot } = await import("@/lib/telegram-staff/bot-config")
    const { POST: webhook } = await import("@/app/api/v1/webhooks/telegram-staff/[botId]/route")
    expect(await rls.runWithTenant(ORG, () => connectStaffBot(ORG, ADMIN, BOT_TOKEN))).toEqual({ ok: true })
    const bot: { id: string } = await bypass(() => prisma.telegramStaffBot.findFirstOrThrow({ where: { organizationId: ORG }, select: { id: true } }))
    const CHAT: Record<string, number> = { [HEAD]: 6001, [DIRECTOR]: 6002, [NO_IG]: 6003 }
    await bypass(() => prisma.telegramStaffLink.createMany({
      data: Object.entries(CHAT).map(([userId, chat]) => ({ organizationId: ORG, botId: bot.id, userId, telegramUserId: String(chat), chatId: String(chat) })),
    }))

    type Sent = { chat_id: string; text: string; reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> } }
    const sent = () => telegram.calls.filter((call) => call.method === "sendMessage").map((call) => call.body as unknown as Sent)
    const cardOf = (userId: string, conversationId: string) =>
      sent().find((message) => message.chat_id === String(CHAT[userId]) && JSON.stringify(message.reply_markup ?? "").includes(`conversation=${conversationId}`))
    const takeData = (userId: string, conversationId: string) => cardOf(userId, conversationId)!.reply_markup!.inline_keyboard[0][0].callback_data!
    const edits = (userId: string) => telegram.calls.filter((call) => call.method === "editMessageText" && call.body.chat_id === String(CHAT[userId])).map((call) => String(call.body.text))
    const toasts = () => telegram.calls.filter((call) => call.method === "answerCallbackQuery").map((call) => String(call.body.text ?? ""))
    let updateId = 100
    const press = async (userId: string, data: string) => {
      const res = await webhook(
        new NextRequest(`http://localhost:3000/api/v1/webhooks/telegram-staff/${bot.id}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": telegram.secret },
          body: JSON.stringify({ update_id: ++updateId, callback_query: { id: `cb-${updateId}`, data, from: { id: CHAT[userId] }, message: { message_id: 77, chat: { id: CHAT[userId], type: "private" } } } }),
        }),
        { params: Promise.resolve({ botId: bot.id }) },
      )
      expect(res.status).toBe(200)
    }
    const ownerOf = async (conversationId: string): Promise<string | null> =>
      (await bypass<{ assignedTo: string | null }>(() => prisma.socialConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { assignedTo: true } }))).assignedTo

    // The head of sales switched this kind off for himself (the test before): no push, so no card either.
    await saved({ people: [HEAD, DIRECTOR, NO_IG], push: true })
    telegram.calls.length = 0
    await conversation("c-ua-tg", { name: "Murad", assignedTo: AYNUR })
    await writes("c-ua-tg", 840)
    expect(await tick(850)).toMatchObject({ told: 1 })
    // The card leaves after the push, on its own: wait for both.
    await vi.waitFor(() => expect(sent()).toHaveLength(2), { timeout: 10_000 })
    expect(cardOf(HEAD, "c-ua-tg")).toBeUndefined()
    const directorCard = cardOf(DIRECTOR, "c-ua-tg")!
    expect(directorCard.text).toBe("Клиент 10 мин без ответа\nMurad · WhatsApp · Ответственный: Aynur Həsənova")
    expect(directorCard.reply_markup!.inline_keyboard.map((row) => row.map((one) => one.text))).toEqual([["Götür"], ["CRM-də aç"]])
    expect(directorCard.reply_markup!.inline_keyboard[1][0].url).toMatch(/\/inbox\?conversation=c-ua-tg$/)
    expect(cardOf(NO_IG, "c-ua-tg")!.text).toBe("A customer has waited 10 min\nMurad · WhatsApp · Assigned to Aynur Həsənova")

    // A colleague's card is not mine to press.
    await press(NO_IG, takeData(DIRECTOR, "c-ua-tg"))
    expect(toasts().at(-1)).toBe("Bu sizin kartınız deyil.")
    expect(await ownerOf("c-ua-tg")).toBe(AYNUR)

    // The page is hidden from him now: the card he already holds does not open it.
    await bypass(() => prisma.user.update({ where: { id: NO_IG }, data: { hiddenChannelConfigIds: [IG, WA] } }))
    await press(NO_IG, takeData(NO_IG, "c-ua-tg"))
    expect(toasts().at(-1)).toBe("Bu yazışmanı götürmək hüququnuz yoxdur.")
    expect(await ownerOf("c-ua-tg")).toBe(AYNUR)
    await bypass(() => prisma.user.update({ where: { id: NO_IG }, data: { hiddenChannelConfigIds: [IG] } }))

    // The director takes it: the conversation is his, his card says so, the colleague's card says who took it.
    await press(DIRECTOR, takeData(DIRECTOR, "c-ua-tg"))
    expect(toasts().at(-1)).toBe("Götürdünüz")
    expect(await ownerOf("c-ua-tg")).toBe(DIRECTOR)
    expect(edits(DIRECTOR).at(-1)).toBe(`${directorCard.text}\n\n✅ Yazışmanı götürdünüz.`)
    expect(edits(NO_IG).at(-1)).toBe("A customer has waited 10 min\nMurad · WhatsApp · Assigned to Aynur Həsənova\n\n— Direktor götürdü.")
    // Their buttons are gone with it, and a late press changes nothing.
    await press(NO_IG, takeData(NO_IG, "c-ua-tg"))
    expect(toasts().at(-1)).toBe("Bu artıq aktual deyil.")
    await press(DIRECTOR, takeData(DIRECTOR, "c-ua-tg"))
    expect(toasts().at(-1)).toBe("Bu artıq aktual deyil.")
    expect(await ownerOf("c-ua-tg")).toBe(DIRECTOR)
    // Taking is not answering: the customer still waits, and is not announced a second time for it.
    expect(await stampOf("c-ua-tg")).toMatchObject({ level: 1 })
    expect(await tick(851)).toMatchObject({ told: 0 })
    await operator("c-ua-tg", 852)

    // A conversation closed meanwhile is not taken.
    telegram.calls.length = 0
    await conversation("c-ua-tg-closed", { name: "Rəna" })
    await writes("c-ua-tg-closed", 860)
    expect(await tick(870)).toMatchObject({ told: 1 })
    await vi.waitFor(() => expect(sent()).toHaveLength(2), { timeout: 10_000 })
    await bypass(() => prisma.socialConversation.update({ where: { id: "c-ua-tg-closed" }, data: { status: "resolved", closedAt: at(871) } }))
    await press(DIRECTOR, takeData(DIRECTOR, "c-ua-tg-closed"))
    expect(toasts().at(-1)).toBe("Bu yazışma artıq bağlanıb.")
    expect(await ownerOf("c-ua-tg-closed")).toBeNull()

    // Several customers at once: a line with a link, no «Götür».
    telegram.calls.length = 0
    for (const id of ["c-ua-tg-1", "c-ua-tg-2", "c-ua-tg-3", "c-ua-tg-4"]) {
      await conversation(id)
      await writes(id, 880)
    }
    expect(await tick(890)).toMatchObject({ told: 4 })
    await vi.waitFor(() => expect(sent()).toHaveLength(2), { timeout: 10_000 })
    const line = sent().find((message) => message.chat_id === String(CHAT[DIRECTOR]))!
    expect(line.text).toBe("Клиентов без ответа дольше 10 мин: 4\nОткройте «Ждут ответа» во входящих")
    expect(JSON.stringify(line.reply_markup)).not.toContain("callback_data")
    expect(line.reply_markup!.inline_keyboard[0][0].url).toMatch(/\/inbox$/)
    for (const id of ["c-ua-tg-1", "c-ua-tg-2", "c-ua-tg-3", "c-ua-tg-4"]) await operator(id, 891)

    // The database knows this kind of card, and no other new one.
    const kinds: Array<{ kind: string }> = await bypass(() => prisma.telegramStaffAction.findMany({ where: { organizationId: ORG }, select: { kind: true }, distinct: ["kind"] }))
    expect(kinds).toEqual([{ kind: "inbox_unanswered" }])
    await expect(bypass(() => prisma.$executeRaw`UPDATE telegram_staff_actions SET kind = 'something_else' WHERE "organizationId" = ${ORG}`)).rejects.toThrow()
  })

  it("the stamp is whole or absent — the database refuses half of one", async () => {
    await expect(bypass(() => prisma.$executeRaw`UPDATE social_conversations SET "unansweredAlertLevel" = 1 WHERE id = 'c-ua-answered'`)).rejects.toThrow()
    await expect(bypass(() => prisma.$executeRaw`
      UPDATE social_conversations SET "unansweredAlertMessageId" = 'm', "unansweredAlertLevel" = 3, "unansweredAlertAt" = now() WHERE id = 'c-ua-answered'`)).rejects.toThrow()
    expect(await stampOf("c-ua-answered")).toEqual({ message: null, level: null })
  })

  it("the minute tick itself runs the pass — on the server's own clock", async () => {
    const { POST } = await import("@/app/api/cron/commitment-escalation/route")
    // Only this customer is open, written to a quarter of an hour ago by the clock on the wall.
    await bypass(async () => {
      await prisma.socialConversation.updateMany({ where: { organizationId: ORG }, data: { status: "resolved" } })
      await prisma.businessHours.deleteMany({ where: { organizationId: ORG } })
      await prisma.userPreference.deleteMany({ where: { userId: HEAD } })
    })
    await saved({ people: [HEAD], push: true, onlyBusinessHours: true, second: null })
    const hourAgo = new Date(Date.now() - 3_600_000)
    await bypass(() => prisma.$executeRaw`
      UPDATE organizations SET settings = jsonb_set(settings, '{inboxUnansweredAlert,enabledAt}', to_jsonb(${hourAgo.toISOString()}::text)) WHERE id = ${ORG}`)
    const wrote = new Date(Date.now() - 15 * 60_000)
    await bypass(async () => {
      await prisma.socialConversation.create({
        data: { id: "c-ua-tick", organizationId: ORG, platform: "whatsapp", externalId: "c-ua-tick", channelConfigId: WA, contactName: "Elçin", lastMessageAt: wrote },
      })
      await prisma.channelMessage.create({
        data: {
          id: "m-ua-tick", organizationId: ORG, conversationId: "c-ua-tick", channelType: "whatsapp", channelConfigId: WA, direction: "inbound",
          body: "Salam, qiymət?", createdAt: wrote, status: "delivered", metadata: {}, from: "customer-tick", to: "business",
        },
      })
    })
    pushes.sent.length = 0

    for (let run = 0; run < 2; run += 1) {
      const res = await POST(new NextRequest("http://localhost:3000/api/cron/commitment-escalation", { method: "POST", headers: { "x-cron-secret": "inbox-unanswered-alert-cron" } }))
      expect(res.status, await res.clone().text()).toBe(200)
    }
    expect(about(await bellOf(HEAD), "c-ua-tick")).toMatchObject([{ url: "/inbox?conversation=c-ua-tick", message: "Elçin · WhatsApp · Məsul yoxdur" }])
    expect(pushes.sent.map((push) => [push.userId, push.url])).toEqual([[HEAD, "/inbox?conversation=c-ua-tick"]])
  })
})

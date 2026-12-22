/**
 * The hourly look at the WhatsApp numbers (src/lib/whatsapp-key-watch, src/lib/esign/signing-template-upkeep,
 * src/lib/whatsapp-upkeep-tick) on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the standard tenant policy. The real watch, the real bell route, the real save route of a
 * channel and the statement production's housekeeping watch reads the result with; only the browser session,
 * the push and mail transports and Meta's HTTP are stood in.
 *
 * Owner 2026-12-22 («Сделать оба»). The key of the number every sign-in and signing code goes from expired on
 * 21.12 at 12:12 UTC and nobody was told for 28 hours; the same day it turned out the number had never held
 * the signing templates, so signing invitations had gone by e-mail only. What is held here:
 *  - working keys tell nobody; a paused number, a disconnected one and another channel are never asked about;
 *  - a key Meta stops accepting is told to that organization's working administrators — each in his own
 *    language, in his own bell, with a push and a letter — and to nobody else: not a manager, not another
 *    organization's administrator;
 *  - the reader of the platform's number is told that every customer's codes go from it;
 *  - the same hour again says nothing, the next day reminds once, and a minute Meta does not answer in
 *    changes nothing;
 *  - a key pasted into the number's form is the key the number uses, also for a number connected by Meta's
 *    button — and then «works again» is said once;
 *  - a key that runs out within the week is warned about once;
 *  - the dev-box watch's statement reads the same state: how many keys are dead, and the platform's among them;
 *  - the missing signing templates are submitted with the sender's key, and what Meta decides is told once.
 *
 * The watch is run on a named clock (a Tuesday in January 2027, 06:43 UTC), never on the runner's.
 *
 * Set WHATSAPP_KEY_WATCH_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   WHATSAPP_KEY_WATCH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («WhatsApp key watch
 * database gate»), where `WHATSAPP_KEY_WATCH_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { WHATSAPP_KEYS_SQL } from "../../scripts/backup/host-health-watch.mjs"

const adminUrl = process.env.WHATSAPP_KEY_WATCH_TEST_DATABASE_URL
if (!adminUrl && process.env.WHATSAPP_KEY_WATCH_DB_GATE === "required") {
  throw new Error("WHATSAPP_KEY_WATCH_TEST_DATABASE_URL is required by the WhatsApp key watch database gate")
}

const PLATFORM = "org-wk-platform" // stands in for the organization LeadDrive writes from
const PLATFORM_PHONE_ID = "111000111"

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64) // test value, not a credential
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "whatsapp-key-watch-test-secret"
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-wk-platform"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "111000111"
  process.env.NEXT_PUBLIC_BASE_URL = "https://crm.example.test"
  const admin = process.env.WHATSAPP_KEY_WATCH_TEST_DATABASE_URL
  if (!admin) return null
  const name = `wa_key_watch_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "wa-key-watch-fixture-only"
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
const pushes = vi.hoisted(() => ({ sent: [] as { userId: string | null; title: string }[] }))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (_orgId: string, userId: string | null, payload: { title: string }) => {
    pushes.sent.push({ userId, title: payload.title })
    return { sent: 1, removed: 0 }
  }),
}))
/** The mail transport: the letters that would leave. */
const letters = vi.hoisted(() => ({ sent: [] as { to: string; subject: string }[] }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async (input: { to: string; subject: string }) => {
    letters.sent.push({ to: input.to, subject: input.subject })
    return { success: true }
  }),
}))

/**
 * Meta, stood in: which keys it accepts, when each runs out, which templates the account holds. Any address
 * that is not Graph's is refused, so nothing here can reach a real service.
 */
const meta = vi.hoisted(() => ({
  /** key → what Meta says of it: "ok", "dead" (error 190), "down" (a 500), "silent" (no answer). */
  keys: new Map<string, "ok" | "dead" | "down" | "silent">(),
  /** key → `expires_at` of debug_token; absent — Meta refuses to say. */
  ends: new Map<string, number>(),
  held: [] as Array<{ name: string; language: string; status: string; category: string }>,
  asked: [] as Array<{ what: string; key: string }>,
  submitted: [] as Array<{ name: string; language: string; key: string }>,
}))
async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.hostname !== "graph.facebook.com") throw new Error(`unexpected outbound request to ${url.hostname}`)
  const path = url.pathname.replace(/^\/v\d+\.\d+/, "")
  const method = init?.method ?? "GET"
  const key = (new Headers(init?.headers).get("authorization") ?? "").replace(/^(Bearer|OAuth) /, "")
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  const invalid = () => json({ error: { message: "Error validating access token: Session has expired.", type: "OAuthException", code: 190, error_subcode: 463 } }, 401)

  if (path === "/debug_token") {
    const about = url.searchParams.get("input_token") ?? ""
    meta.asked.push({ what: `debug_token as ${url.searchParams.get("access_token")}`, key: about })
    const ends = meta.ends.get(about)
    return ends === undefined ? json({ error: { code: 100 } }, 400) : json({ data: { is_valid: true, expires_at: ends } })
  }
  if (path === "/app") return meta.keys.get(key) === "ok" ? json({ id: "555000111" }) : invalid()
  if (path.endsWith("/message_templates") && method === "GET") {
    if (meta.keys.get(key) !== "ok") return invalid()
    const wanted = url.searchParams.get("name") ?? ""
    return json({ data: meta.held.filter((template) => template.name.includes(wanted)) })
  }
  if (path.endsWith("/message_templates") && method === "POST") {
    if (meta.keys.get(key) !== "ok") return invalid()
    const template = JSON.parse(String(init?.body)) as { name: string; language: string; category: string }
    meta.submitted.push({ name: template.name, language: template.language, key })
    meta.held.push({ name: template.name, language: template.language, status: "PENDING", category: template.category })
    return json({ id: `tpl-${meta.submitted.length}`, status: "PENDING" })
  }
  if (path === "/555000111/uploads") return json({ id: "upload:wk-1" })
  if (path === "/upload:wk-1") return json({ h: "4:c2FtcGxl:wk" })
  // «Is this number's key accepted?» — `GET /<phone number id>`.
  if (/^\/\d+$/.test(path) && method === "GET") {
    meta.asked.push({ what: `number ${path.slice(1)}`, key })
    const verdict = meta.keys.get(key)
    if (verdict === "silent") throw new TypeError("fetch failed")
    if (verdict === "down") return json({ error: { code: 2, message: "An unexpected error has occurred." } }, 500)
    return verdict === "ok" ? json({ id: path.slice(1) }) : invalid()
  }
  throw new Error(`unexpected request to Meta: ${method} ${url.pathname}`)
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["users", "notifications", "channel_configs"]

const CLIENT = "org-wk-client"
const OTHER = "org-wk-other"
const OWNER = "user-wk-owner" // the platform organization's superadmin, reads Azerbaijani
const PLATFORM_ADMIN = "user-wk-platform-admin" // reads Russian
const PLATFORM_MANAGER = "user-wk-platform-manager" // not an administrator: never told
const PLATFORM_LEFT = "user-wk-platform-left" // an administrator who no longer works there
const CLIENT_ADMIN = "user-wk-client-admin" // reads English
const OTHER_ADMIN = "user-wk-other-admin"
const N_PLATFORM = "cfg-wk-platform" // connected by Meta's button: the key lives in `accessToken`
const N_CLIENT = "cfg-wk-client" // connected by hand: the key lives in the old `apiKey`
const N_OTHER = "cfg-wk-other"
const N_PAUSED = "cfg-wk-paused"
const N_OFF = "cfg-wk-off"
const TELEGRAM = "cfg-wk-telegram"

/** A Tuesday, 06:43 UTC — the minute of the hour the watch rides. Every moment below is hours from it. */
const T = new Date("2027-01-12T06:43:00.000Z")
const at = (hours: number) => new Date(T.getTime() + hours * 60 * 60_000)
const epoch = (moment: Date) => String(Math.floor(moment.getTime() / 1000))

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "wa-key-watch-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type BellRow = { userId: string; entityType: string | null; entityId: string | null; title: string; message: string | null; url: string | null }
type KeyWatch = { state: string; since: string; checkedAt: string; platform?: boolean; expiresAt?: string | null }

;(scratch ? describe : describe.skip)("the keys of the WhatsApp numbers — on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let watch!: typeof import("@/lib/whatsapp-key-watch")
  let templates!: typeof import("@/lib/esign/signing-template-upkeep")
  let tick!: typeof import("@/lib/whatsapp-upkeep-tick")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let channel!: typeof import("@/app/api/v1/channels/[id]/route")
  let whatsapp!: typeof import("@/lib/whatsapp")
  let createdDb = false
  let createdRole = false

  const bypass = <R,>(fn: () => Promise<R>): Promise<R> => rls.runWithRlsBypass(fn) as Promise<R>
  const signIn = (userId: string, role: string, organizationId: string) => {
    session.current = { user: { id: userId, organizationId, role, email: `${userId}@example.test`, name: userId } }
  }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })

  /** The watch, as the hourly tick runs it: inside the bypass, on the hour named. */
  const run = (hours: number) => bypass(() => watch.runWhatsAppKeyWatch(at(hours)))

  /** What this person's bell shows about WhatsApp numbers — read through the bell's own route under his sign-in. */
  async function bellOf(userId: string, role: string, organizationId: string): Promise<BellRow[]> {
    signIn(userId, role, organizationId)
    const res = await bell.GET(request("/api/v1/notifications"), undefined as never)
    expect(res.status).toBe(200)
    const rows = (await res.json()).data.notifications as BellRow[]
    return rows.filter((row) => row.entityType === "whatsapp_number")
  }
  const owner = () => bellOf(OWNER, "superadmin", PLATFORM)
  const platformAdmin = () => bellOf(PLATFORM_ADMIN, "admin", PLATFORM)
  const titles = (rows: BellRow[]) => rows.map((row) => row.title).sort()

  async function remembered(id: string): Promise<KeyWatch | null> {
    const row = await bypass<{ settings: unknown }>(() => prisma.channelConfig.findUniqueOrThrow({ where: { id }, select: { settings: true } }))
    return ((row.settings ?? {}) as Record<string, unknown>).keyWatch as KeyWatch | undefined ?? null
  }
  /** What production's housekeeping watch reads on the dev box — its own statement, on this database. */
  async function devBoxReads(): Promise<Record<string, string>> {
    const rows = await bypass<Array<{ format: string }>>(() => prisma.$queryRawUnsafe(WHATSAPP_KEYS_SQL))
    return Object.fromEntries(rows[0].format.split(" ").map((pair: string) => pair.split("=") as [string, string]))
  }
  const askedAboutNumbers = () => meta.asked.filter((call) => call.what.startsWith("number ")).map((call) => call.what.slice(7)).sort()

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'wa-key-watch-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", vi.fn(fakeMeta))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    watch = await import("@/lib/whatsapp-key-watch")
    templates = await import("@/lib/esign/signing-template-upkeep")
    tick = await import("@/lib/whatsapp-upkeep-tick")
    bell = await import("@/app/api/v1/notifications/route")
    channel = await import("@/app/api/v1/channels/[id]/route")
    whatsapp = await import("@/lib/whatsapp")

    await bypass(async () => {
      const modules = { crm: true, omnichannel: true, settings: true }
      for (const id of [PLATFORM, CLIENT, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules, settings: { language: "ru" } } })
      }
      const people: Array<[string, string, string, string | null, boolean]> = [
        [OWNER, PLATFORM, "superadmin", "az", true],
        [PLATFORM_ADMIN, PLATFORM, "admin", "ru", true],
        [PLATFORM_MANAGER, PLATFORM, "manager", "ru", true],
        [PLATFORM_LEFT, PLATFORM, "admin", "ru", false],
        [CLIENT_ADMIN, CLIENT, "admin", "en", true],
        [OTHER_ADMIN, OTHER, "admin", "ru", true],
      ]
      for (const [id, organizationId, role, preferredLanguage, isActive] of people) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id, role, passwordHash: "x", preferredLanguage, isActive } })
      }
      await prisma.channelConfig.createMany({
        data: [
          // As Meta's button leaves a number: the key in `accessToken`, the old column empty.
          { id: N_PLATFORM, organizationId: PLATFORM, channelType: "whatsapp", configName: "platform", displayName: "Sample platform number", accessToken: "platform-key-1", phoneNumberId: PLATFORM_PHONE_ID, businessAccountId: "900800700", verifyToken: "sample-verify-token", appSecret: "platform-app-secret", settings: { inboundPurpose: "conversations" } },
          // As the form leaves a number connected by hand: the key and the ids in the old columns.
          { id: N_CLIENT, organizationId: CLIENT, channelType: "whatsapp", configName: "Sample client number", apiKey: "client-key", phoneNumber: "222000222", webhookUrl: "900800701" },
          { id: N_OTHER, organizationId: OTHER, channelType: "whatsapp", configName: "Other number", accessToken: "other-key", phoneNumberId: "333000333", businessAccountId: "900800702", appSecret: "other-app-secret" },
          { id: N_PAUSED, organizationId: OTHER, channelType: "whatsapp", configName: "Paused number", accessToken: "paused-key", phoneNumberId: "444000444", settings: { cloudApiPaused: true } },
          { id: N_OFF, organizationId: OTHER, channelType: "whatsapp", configName: "Disconnected number", accessToken: "off-key", phoneNumberId: "555000555", isActive: false },
          { id: TELEGRAM, organizationId: OTHER, channelType: "telegram", configName: "Bot", botToken: "000:bot" },
        ],
      })
    })
    for (const key of ["platform-key-1", "client-key", "other-key"]) meta.keys.set(key, "ok")
    // Paused and disconnected numbers hold keys Meta would refuse: if they were asked about, somebody would be told.
    meta.keys.set("paused-key", "dead")
    meta.keys.set("off-key", "dead")
    // Meta names no end for any key yet.
  }, 420_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    vi.unstubAllGlobals()
  }, 60_000)

  it("working keys tell nobody; a paused number, a disconnected one and another channel are not asked about", async () => {
    expect(await devBoxReads()).toEqual({ wakeys: "read", checked: "", dead: "0", platformdead: "0" })

    expect(await run(0)).toEqual({ asked: 3, ok: 3, dead: 0, unknown: 0, told: 0 })
    expect(askedAboutNumbers()).toEqual(["222000222", PLATFORM_PHONE_ID, "333000333"].sort())
    // Each number is asked about with the key a send would use — the new column, or the old one.
    expect(meta.asked.find((call) => call.what === "number 222000222")?.key).toBe("client-key")

    expect(await remembered(N_PLATFORM)).toMatchObject({ state: "ok", since: T.toISOString(), checkedAt: T.toISOString(), platform: true })
    expect((await remembered(N_CLIENT))?.platform).toBeUndefined()
    expect(await remembered(N_PAUSED)).toBeNull()
    expect(await remembered(N_OFF)).toBeNull()

    for (const rows of [await owner(), await platformAdmin(), await bellOf(CLIENT_ADMIN, "admin", CLIENT), await bellOf(OTHER_ADMIN, "admin", OTHER)]) expect(rows).toEqual([])
    expect(pushes.sent).toEqual([])
    expect(await devBoxReads()).toEqual({ wakeys: "read", checked: epoch(T), dead: "0", platformdead: "0" })
  })

  it("a key Meta stops accepting is told to that organization's administrators, each in his own language, and to nobody else", async () => {
    meta.keys.set("platform-key-1", "dead")
    expect(await run(1)).toMatchObject({ asked: 3, ok: 2, dead: 1, told: 2 })

    const azerbaijani = await owner()
    expect(azerbaijani).toHaveLength(1)
    expect(azerbaijani[0].title).toBe("WhatsApp açarı işləmir")
    expect(azerbaijani[0].message).toContain("«Sample platform number»")
    // The platform's number: the reader is told what stops with it.
    expect(azerbaijani[0].message).toContain("Bütün müştərilərin giriş və imza kodları bu nömrədən gedir.")
    expect(azerbaijani[0].url).toBe("/settings/channels")
    expect(azerbaijani[0].entityId).toBe(N_PLATFORM)

    const russian = await platformAdmin()
    expect(russian).toHaveLength(1)
    expect(russian[0].title).toBe("Ключ WhatsApp перестал работать")
    expect(russian[0].message).toContain("С этого номера уходят коды входа и подписи всем клиентам.")

    // Not a manager, not somebody who left, not another organization.
    expect(await bellOf(PLATFORM_MANAGER, "manager", PLATFORM)).toEqual([])
    expect(await bellOf(PLATFORM_LEFT, "admin", PLATFORM)).toEqual([])
    expect(await bellOf(CLIENT_ADMIN, "admin", CLIENT)).toEqual([])
    expect(await bellOf(OTHER_ADMIN, "admin", OTHER)).toEqual([])

    // A dead key rings the phone and writes a letter — to the two people told.
    await vi.waitFor(() => expect(letters.sent.map((letter) => letter.to).sort()).toEqual([`${OWNER}@example.test`, `${PLATFORM_ADMIN}@example.test`].sort()))
    await vi.waitFor(() => expect(pushes.sent.map((push) => push.userId).sort()).toEqual([OWNER, PLATFORM_ADMIN].sort()))

    expect(await remembered(N_PLATFORM)).toMatchObject({ state: "dead", since: at(1).toISOString(), platform: true })
    expect(await devBoxReads()).toEqual({ wakeys: "read", checked: epoch(at(1)), dead: "1", platformdead: "1" })
  })

  it("says it once: the same hour again and the hours after tell nobody, the next day reminds once", async () => {
    await run(1)
    await run(2)
    await run(24)
    expect(await owner()).toHaveLength(1)
    expect(await platformAdmin()).toHaveLength(1)

    // A whole day dead.
    expect(await run(25)).toMatchObject({ dead: 1, told: 2 })
    expect(titles(await platformAdmin())).toEqual(["Ключ WhatsApp всё ещё не работает", "Ключ WhatsApp перестал работать"])
    await run(26)
    await run(40)
    expect(await platformAdmin()).toHaveLength(2)
    expect(await owner()).toHaveLength(2)
    // The reminder is a bell row and a letter; the phone rang once, when the key died.
    expect(pushes.sent).toHaveLength(2)
    expect((await remembered(N_PLATFORM))?.since).toBe(at(1).toISOString())
  })

  it("a minute Meta does not answer in changes nothing and tells nobody", async () => {
    const before = await remembered(N_CLIENT)
    meta.keys.set("client-key", "down")
    expect(await run(41)).toMatchObject({ unknown: 1 })
    meta.keys.set("client-key", "silent")
    expect(await run(42)).toMatchObject({ unknown: 1 })
    expect(await remembered(N_CLIENT)).toEqual(before)
    expect(await bellOf(CLIENT_ADMIN, "admin", CLIENT)).toEqual([])
    // The dead key stays dead through it, and is not announced again.
    expect((await remembered(N_PLATFORM))?.state).toBe("dead")
    expect(await platformAdmin()).toHaveLength(2)
    meta.keys.set("client-key", "ok")
  })

  it("a key pasted into the number's form is the key the number uses — also on a number connected by Meta's button", async () => {
    // The administrator does what the notice says: a new key, into the form's one key field.
    signIn(PLATFORM_ADMIN, "admin", PLATFORM)
    const saved = await channel.PUT(request(`/api/v1/channels/${N_PLATFORM}`, "PUT", { apiKey: "platform-key-2" }), { params: Promise.resolve({ id: N_PLATFORM }) })
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200)

    // What a send reads now. Before the fix the new key sat in the old column and the expired one went on being used.
    const sender = await rls.runWithTenant(PLATFORM, () => whatsapp.resolveWhatsAppConfig(PLATFORM, { channelConfigId: N_PLATFORM }))
    expect(sender?.accessToken).toBe("platform-key-2")
    // Saving the form did not erase what the watch remembers of the number.
    expect((await remembered(N_PLATFORM))?.state).toBe("dead")

    // A manager of the same organization cannot do that, and another organization's administrator cannot reach the row.
    signIn(PLATFORM_MANAGER, "manager", PLATFORM)
    expect((await channel.PUT(request(`/api/v1/channels/${N_PLATFORM}`, "PUT", { apiKey: "not-his-to-set" }), { params: Promise.resolve({ id: N_PLATFORM }) })).status).toBe(403)
    signIn(CLIENT_ADMIN, "admin", CLIENT)
    expect((await channel.PUT(request(`/api/v1/channels/${N_PLATFORM}`, "PUT", { apiKey: "not-his-to-set" }), { params: Promise.resolve({ id: N_PLATFORM }) })).status).toBe(404)
    expect((await rls.runWithTenant(PLATFORM, () => whatsapp.resolveWhatsAppConfig(PLATFORM, { channelConfigId: N_PLATFORM })))?.accessToken).toBe("platform-key-2")
  })

  it("the key works again: said once, and the dev-box watch reads no dead key", async () => {
    meta.keys.set("platform-key-2", "ok")
    meta.asked.length = 0
    expect(await run(43)).toMatchObject({ ok: 3, dead: 0, told: 2 })
    expect(meta.asked.find((call) => call.what === `number ${PLATFORM_PHONE_ID}`)?.key).toBe("platform-key-2")

    const russian = await platformAdmin()
    expect(titles(russian)).toContain("Ключ WhatsApp снова работает")
    expect(russian.find((row) => row.title === "Ключ WhatsApp снова работает")?.message).not.toContain("всем клиентам")
    await run(44)
    await run(45)
    expect(await platformAdmin()).toHaveLength(3)
    expect(await owner()).toHaveLength(3)
    expect(await remembered(N_PLATFORM)).toMatchObject({ state: "ok", since: at(43).toISOString(), platform: true })
    expect(await devBoxReads()).toEqual({ wakeys: "read", checked: epoch(at(45)), dead: "0", platformdead: "0" })
  })

  it("a client's dead key is told to the client's administrator, and counted apart from the platform's", async () => {
    meta.keys.set("client-key", "dead")
    expect(await run(46)).toMatchObject({ dead: 1, told: 1 })
    const english = await bellOf(CLIENT_ADMIN, "admin", CLIENT)
    expect(english).toHaveLength(1)
    expect(english[0].title).toBe("WhatsApp key stopped working")
    expect(english[0].message).toContain("“Sample client number”")
    expect(english[0].message).not.toContain("Every customer's")
    // The platform's people hear nothing of a client's number.
    expect(await platformAdmin()).toHaveLength(3)
    expect(await devBoxReads()).toMatchObject({ dead: "1", platformdead: "0" })
    meta.keys.set("client-key", "ok")
    await run(47)
    expect(titles(await bellOf(CLIENT_ADMIN, "admin", CLIENT))).toEqual(["WhatsApp key stopped working", "WhatsApp key works again"])
  })

  it("a key that runs out within the week is warned about once, asked as the app the key belongs to", async () => {
    // Until now Meta named no end; from here it says the other organization's key ends in five days.
    const ends = Math.floor(at(48 + 24 * 5).getTime() / 1000)
    meta.ends.set("other-key", ends)
    meta.ends.set("platform-key-2", 0) // never
    meta.asked.length = 0
    // More than a day since the end was last asked about (hour 0).
    expect(await run(48)).toMatchObject({ ok: 3, told: 1 })
    expect(meta.asked.filter((call) => call.what.startsWith("debug_token")).find((call) => call.key === "other-key")?.what).toBe("debug_token as 555000111|other-app-secret")

    const warned = await bellOf(OTHER_ADMIN, "admin", OTHER)
    expect(warned).toHaveLength(1)
    expect(warned[0].title).toBe("Ключ WhatsApp скоро истечёт")
    expect(warned[0].message).toContain("через 5 дн.")
    expect((await remembered(N_OTHER))?.expiresAt).toBe(new Date(ends * 1000).toISOString())

    // The next hours: neither asked again that day nor said again.
    meta.asked.length = 0
    await run(49)
    await run(60)
    expect(meta.asked.filter((call) => call.what.startsWith("debug_token"))).toEqual([])
    await run(73)
    expect(await bellOf(OTHER_ADMIN, "admin", OTHER)).toHaveLength(1)
    // The platform's new key was last asked about when it began to work (hour 43), so its turn came a day
    // later: Meta says it never ends, which is remembered as such and warns nobody.
    expect((await remembered(N_PLATFORM))?.expiresAt).toBeNull()
    expect(titles(await platformAdmin())).not.toContain("Ключ WhatsApp скоро истечёт")
  })

  it("the missing signing templates are submitted with the sender's key, and what Meta decides is told once", async () => {
    const before = (await platformAdmin()).length
    const first = await bypass(() => templates.runSigningTemplateUpkeep(at(74)))
    expect(first).toEqual({ submitted: 6, held: 0, told: 0 })
    expect(meta.submitted.map((template) => `${template.name}:${template.language}`).sort()).toEqual([
      "contract_sign_request:az", "contract_sign_request:en", "contract_sign_request:ru",
      "contract_signed_copy:az", "contract_signed_copy:en", "contract_signed_copy:ru",
    ])
    // With the key the number uses now — the one pasted into the form.
    expect(new Set(meta.submitted.map((template) => template.key))).toEqual(new Set(["platform-key-2"]))

    // An hour later they wait at Meta: nothing is asked for again, nobody is told.
    expect(await bypass(() => templates.runSigningTemplateUpkeep(at(75)))).toEqual({ submitted: 0, held: 6, told: 0 })
    expect(meta.submitted).toHaveLength(6)

    // Meta approves the Azerbaijani invitation and refuses the Russian copy.
    meta.held.find((template) => template.name === "contract_sign_request" && template.language === "az")!.status = "APPROVED"
    meta.held.find((template) => template.name === "contract_signed_copy" && template.language === "ru")!.status = "REJECTED"
    expect(await bypass(() => templates.runSigningTemplateUpkeep(at(76)))).toMatchObject({ submitted: 0, told: 4 })

    const russian = (await platformAdmin()).slice(0)
    expect(russian).toHaveLength(before + 2)
    expect(titles(russian)).toEqual(expect.arrayContaining(["Ссылки на подпись теперь уходят в WhatsApp", "Meta отклонила шаблон подписанного экземпляра"]))
    expect(titles(await owner())).toEqual(expect.arrayContaining(["İmza keçidləri artıq WhatsApp-da gedir", "Meta imzalanmış nüsxə şablonunu rədd etdi"]))
    // A refused template is not submitted again, and the same decision read again every hour is said once.
    await bypass(() => templates.runSigningTemplateUpkeep(at(77)))
    await bypass(() => templates.runSigningTemplateUpkeep(at(101)))
    expect(meta.submitted).toHaveLength(6)
    expect(await platformAdmin()).toHaveLength(before + 2)
    // Nobody outside the sender's organization hears of its templates.
    expect(titles(await bellOf(CLIENT_ADMIN, "admin", CLIENT))).toEqual(["WhatsApp key stopped working", "WhatsApp key works again"])
  })

  it("the hourly tick runs both under one lease, on its own minute, and never throws", async () => {
    expect(tick.isWhatsAppUpkeepMinute(new Date("2027-01-12T10:43:20.000Z"))).toBe(true)
    expect(tick.isWhatsAppUpkeepMinute(new Date("2027-01-12T10:44:00.000Z"))).toBe(false)

    const told = (await platformAdmin()).length
    await bypass(() => tick.whatsAppUpkeepTick(at(102)))
    expect((await remembered(N_PLATFORM))?.checkedAt).toBe(at(102).toISOString())
    expect(await platformAdmin()).toHaveLength(told)

    // Meta gone altogether: the tick still ends, and what was known stays.
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed") }))
    await expect(bypass(() => tick.whatsAppUpkeepTick(at(103)))).resolves.toBeUndefined()
    expect(await remembered(N_PLATFORM)).toMatchObject({ state: "ok", checkedAt: at(102).toISOString() })
    vi.stubGlobal("fetch", vi.fn(fakeMeta))
  })
})

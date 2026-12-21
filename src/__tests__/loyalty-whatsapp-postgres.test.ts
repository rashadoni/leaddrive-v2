/**
 * «Клиент видит баллы» on a real Postgres (owner 2026-12-04, mockup — «Да, делай»), connected as an application role
 * without BYPASSRLS, the tables under the standard tenant policy and the migration's CHECKs. Meta is stood in for at
 * `fetch` (every Graph call the code makes is what Meta would receive); the browser session is stubbed. Everything on
 * our side is real — the builder's settings route, the member page's route, the public card route, the every-minute
 * job, the STOP/START store and the status hook.
 *
 *  - Turning the messages on sends nothing and submits the three texts to Meta; the card shows Meta's status.
 *  - A movement is told once: after a minute of quiet, several purchases as one message, ten minutes between a
 *    member's messages, the two directions as separate messages each with its own balance, nothing from before the
 *    switch — and two overlapping runs send it once.
 *  - Who is not written to, and why it is kept: STOP (until START), turned off on the card, a text Meta has not
 *    approved; a member without a phone is skipped. START lifts only an opt-out STOP wrote.
 *  - The card link: the card by its token, «Новая ссылка» kills the old one — the page and the QR the till scans —,
 *    the member's own switch cannot override STOP, and staff opening the link is not «клиент открывал».
 *  - Meta's statuses move forward only; another organization sees and changes none of this.
 *  - (2026-12-04, «все исправь») Thousands of told movements do not hide a new one; Meta's approval and a changed
 *    language reach the job without anyone opening the builder; a send Meta plainly did not take is tried once more,
 *    one that may have gone is not.
 *
 * Set LOYALTY_WHATSAPP_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55503:5432 postgres:16
 *   LOYALTY_WHATSAPP_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55503/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Loyalty WhatsApp database gate»),
 * where `LOYALTY_WHATSAPP_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { generateKeyPairSync } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.LOYALTY_WHATSAPP_TEST_DATABASE_URL
if (!adminUrl && process.env.LOYALTY_WHATSAPP_DB_GATE === "required") {
  throw new Error("LOYALTY_WHATSAPP_TEST_DATABASE_URL is required by the loyalty WhatsApp database gate")
}

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = "loyalty-card-test-secret-0123456789"
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  const admin = process.env.LOYALTY_WHATSAPP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `loyalty_wa_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-wa-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  const forbidden = () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async (_req: unknown, scope?: string, action?: string) => {
      if (!browser.current) return unauthorized()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (scope && action && !checkPermission(browser.current.role as any, scope, action as any)) return forbidden()
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))
/** Whether the browser opening the public card is signed in to the CRM. */
const staffBrowsing = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (staffBrowsing.on ? { user: { id: "staff" } } : null)) }))

/* ─── Meta, stood in ─────────────────────────────────────────────────── */

const meta = vi.hoisted(() => ({
  sent: [] as Array<{ phoneNumberId: string; to: string; template: string; language: string; body: string[]; button: string }>,
  submitted: [] as Array<{ waba: string; name: string; category: string; language: string }>,
  /** What Meta holds per WhatsApp account: name+language → status. */
  templates: new Map<string, Map<string, { id: string; status: string; category: string }>>(),
  /** Numbers that have no WhatsApp: Meta answers 131026. */
  notOnWhatsApp: new Set<string>(),
  /** The next send to this number fails like this, once: Meta busy (503), or the connection broken mid-way. */
  failNext: new Map<string, "busy" | "broken">(),
  attempts: [] as string[],
}))

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.host !== "graph.facebook.com") throw new Error(`unexpected fetch ${url.host}`)
  const parts = url.pathname.split("/").filter(Boolean) // [v21.0, id, edge]
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  if (parts[2] === "message_templates") {
    const waba = parts[1]
    const held = meta.templates.get(waba) ?? new Map()
    meta.templates.set(waba, held)
    if ((init?.method ?? "GET") === "GET") {
      const name = url.searchParams.get("name")
      const data = [...held.entries()]
        .map(([key, value]) => ({ name: key.split("|")[0], language: key.split("|")[1], ...value }))
        .filter((row) => row.name === name)
      return json(200, { data })
    }
    const body = JSON.parse(String(init?.body)) as { name: string; language: string; category: string }
    meta.submitted.push({ waba, name: body.name, category: body.category, language: body.language })
    const row = { id: `tpl-${meta.submitted.length}`, status: "PENDING", category: body.category }
    held.set(`${body.name}|${body.language}`, row)
    return json(200, row)
  }
  if (parts[2] === "messages") {
    const body = JSON.parse(String(init?.body)) as {
      to: string
      template: { name: string; language: { code: string }; components: Array<{ type: string; parameters: Array<{ text: string }> }> }
    }
    meta.attempts.push(body.to)
    const failure = meta.failNext.get(body.to)
    if (failure) {
      meta.failNext.delete(body.to)
      if (failure === "busy") return new Response("Service Unavailable", { status: 503 })
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) })
    }
    if (meta.notOnWhatsApp.has(body.to)) return json(400, { error: { code: 131026, message: "Recipient is not a WhatsApp user" } })
    meta.sent.push({
      phoneNumberId: parts[1],
      to: body.to,
      template: body.template.name,
      language: body.template.language.code,
      body: body.template.components.find((c) => c.type === "body")!.parameters.map((p) => p.text),
      button: body.template.components.find((c) => c.type === "button")!.parameters[0].text,
    })
    return json(200, { messages: [{ id: `wamid.${meta.sent.length}` }] })
  }
  throw new Error(`unexpected Graph call ${url.pathname}`)
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270119090000_loyalty_whatsapp_card"
/** Widens the message kinds by «reward_ready» (the panel's «Напомнить в WhatsApp»): its CHECK replaces the first one. */
const REMINDERS_MIGRATION = "20270130090000_loyalty_reward_reminders"
/** Widens them again by «wallet_invite» (the panel's «Отправить ссылку» on the wallet). */
const WALLET_INVITES_MIGRATION = "20270223090000_loyalty_wallet_invites"
const RLS_TABLES = [
  "contacts", "channel_configs", "channel_preferences", "whatsapp_templates", "loyalty_accounts",
  "loyalty_transactions", "loyalty_tiers", "loyalty_rewards", "loyalty_redemptions", "loyalty_whatsapp_messages",
]

const ORG = "org-kofe"
const OTHER = "org-other"
const ADMIN = "user-kofe-admin"
const MANAGER = "user-kofe-manager"
const SALES = "user-kofe-sales"
const OUTSIDER = "user-other-admin"
const NUMBER = "cc-kofe"
const OTHER_NUMBER = "cc-other"

const A = { account: "acc-aynur", contact: "ct-aynur", phone: "+994551234547" }
const B = { account: "acc-stop", contact: "ct-stop", phone: "+994551112233" }
const C = { account: "acc-off", contact: "ct-off", phone: "+994552223344" }
const D = { account: "acc-nophone", contact: "ct-nophone", phone: null }
const E = { account: "acc-manual", contact: "ct-manual", phone: "+994553334455" }
const F = { account: "acc-busy", contact: "ct-busy", phone: "+994554445566" }
const X = { account: "acc-other", contact: "ct-other", phone: "+994701234567" }

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-wa-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}
/** The migration's CHECKs, as ALTERs on top of `db push`, which knows none of them. */
function migrationChecks(): string[] {
  const checks = new Map<string, string>()
  for (const migration of [MIGRATION, REMINDERS_MIGRATION, WALLET_INVITES_MIGRATION]) for (const [name, statement] of checksOf(migration)) checks.set(name, statement)
  if (checks.size !== 4) throw new Error(`expected the migrations' four CHECKs, found ${checks.size}`)
  return [...checks.values()]
}
function checksOf(migration: string): Array<[string, string]> {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const checks: Array<[string, string]> = []
  for (const match of text.matchAll(/CONSTRAINT "((?:loyalty_whatsapp_messages|loyalty_accounts)_\w+_check)" CHECK \(/g)) {
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    const table = match[1].startsWith("loyalty_whatsapp_messages") ? "loyalty_whatsapp_messages" : "loyalty_accounts"
    checks.push([match[1], `ALTER TABLE "${table}" ADD CONSTRAINT "${match[1]}" ${text.slice(match.index! + match[0].length - "CHECK (".length, end + 1)}`])
  }
  return checks
}

// The job is driven by the clock it is given; the scenario runs an hour ahead of the wall clock, after the
// switch (turned on for real, at the wall clock) and inside the 48-hour window.
const T0 = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3_600_000)
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

;(scratch ? describe : describe.skip)("loyalty members hear about their points on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let notices!: typeof import("@/lib/loyalty/whatsapp-notices")
  let optOut!: typeof import("@/lib/inbox/whatsapp-opt-out")
  let cardLink!: typeof import("@/lib/loyalty/card-link")
  let settingsRoute!: typeof import("@/app/api/v1/loyalty-whatsapp/route")
  let testRoute!: typeof import("@/app/api/v1/loyalty-whatsapp/test/route")
  let memberRoute!: typeof import("@/app/api/v1/loyalty-accounts/[id]/whatsapp-card/route")
  let publicRoute!: typeof import("@/app/api/v1/public/loyalty-card/[token]/route")
  let resolveRoute!: typeof import("@/app/api/v1/loyalty-accounts/resolve/route")
  let remindersRoute!: typeof import("@/app/api/v1/loyalty-overview/reminders/route")
  let invitesRoute!: typeof import("@/app/api/v1/loyalty-overview/wallet-invites/route")
  let walletConfig!: typeof import("@/lib/loyalty/wallet/config")
  let awayRoute!: typeof import("@/app/api/v1/loyalty-overview/away/route")
  let summaryRoute!: typeof import("@/app/api/v1/loyalty-overview/summary/route")
  let createdDb = false
  let createdRole = false
  let ip = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@kofe.test`, name: userId, principalType: "session" }
  }
  const call = async (handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, body?: unknown, params?: Record<string, string>) => {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${++ip % 250}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await handler(req, { params: Promise.resolve(params ?? {}) } as never)
    return { status: res.status, body: await res.json(), headers: res.headers }
  }
  const settings = () => call(settingsRoute.GET as never, "GET", "/api/v1/loyalty-whatsapp")
  const member = (id: string) => call(memberRoute.GET as never, "GET", `/api/v1/loyalty-accounts/${id}/whatsapp-card`, undefined, { id })
  const memberAct = (id: string, action: string) => call(memberRoute.POST as never, "POST", `/api/v1/loyalty-accounts/${id}/whatsapp-card`, { action }, { id })
  const card = (token: string) => call(publicRoute.GET as never, "GET", `/api/v1/public/loyalty-card/${token}`, undefined, { token })
  const cardSwitch = (token: string, on: boolean) => call(publicRoute.POST as never, "POST", `/api/v1/public/loyalty-card/${token}`, { notices: on }, { token })
  const tokenOf = (link: string) => link.slice(link.indexOf("/k/") + 3)

  /** A movement of points, as every writer leaves it: the transaction row and the account's balance. */
  async function move(orgId: string, accountId: string, delta: number, when: Date) {
    await bypass(async () => {
      await prisma.loyaltyTransaction.create({
        data: { organizationId: orgId, loyaltyAccountId: accountId, type: delta > 0 ? "earn" : "redeem", delta, createdAt: when },
      })
      await prisma.loyaltyAccount.update({
        where: { id: accountId },
        data: { points: { increment: delta }, ...(delta > 0 ? { lifetimePoints: { increment: delta } } : {}) },
      })
    })
  }
  const messages = (accountId: string) =>
    bypass(() => prisma.loyaltyWhatsAppMessage.findMany({
      where: { loyaltyAccountId: accountId },
      orderBy: { createdAt: "asc" },
      select: { kind: true, points: true, balance: true, status: true, reason: true, waMessageId: true, channelConfigId: true },
    }))
  const sentTo = (phone: string) => meta.sent.filter((row) => row.to === phone.replace(/\D/g, ""))
  const run = (now: Date) => notices.runLoyaltyWhatsAppNotices(now, { retryDelayMs: 5 })
  const till = (code: string) => call(resolveRoute.POST as never, "POST", "/api/v1/loyalty-accounts/resolve", { code })

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-wa-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(fakeMeta))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    notices = await import("@/lib/loyalty/whatsapp-notices")
    optOut = await import("@/lib/inbox/whatsapp-opt-out")
    cardLink = await import("@/lib/loyalty/card-link")
    settingsRoute = await import("@/app/api/v1/loyalty-whatsapp/route")
    testRoute = await import("@/app/api/v1/loyalty-whatsapp/test/route")
    memberRoute = await import("@/app/api/v1/loyalty-accounts/[id]/whatsapp-card/route")
    publicRoute = await import("@/app/api/v1/public/loyalty-card/[token]/route")
    resolveRoute = await import("@/app/api/v1/loyalty-accounts/resolve/route")
    remindersRoute = await import("@/app/api/v1/loyalty-overview/reminders/route")
    invitesRoute = await import("@/app/api/v1/loyalty-overview/wallet-invites/route")
    walletConfig = await import("@/lib/loyalty/wallet/config")
    awayRoute = await import("@/app/api/v1/loyalty-overview/away/route")
    summaryRoute = await import("@/app/api/v1/loyalty-overview/summary/route")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, settings: { language: "az", timezone: "Asia/Baku" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər Kafe", slug: OTHER, settings: { language: "ru", timezone: "Asia/Baku" } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "a@kofe.test", name: "Admin", passwordHash: "x", role: "admin", phone: "+994505550147" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@kofe.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "s@kofe.test", name: "Satış", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: OUTSIDER, organizationId: OTHER, email: "o@other.test", name: "Digər", passwordHash: "x", role: "admin" } })
      await prisma.channelConfig.create({
        data: { id: NUMBER, organizationId: ORG, channelType: "whatsapp", configName: "Kofe Bağı", displayName: "Kofe Bağı", isActive: true, accessToken: "kofe-token", phoneNumberId: "pn-kofe", businessAccountId: "waba-kofe" },
      })
      await prisma.channelConfig.create({
        data: { id: OTHER_NUMBER, organizationId: OTHER, channelType: "whatsapp", configName: "Digər", isActive: true, accessToken: "other-token", phoneNumberId: "pn-other", businessAccountId: "waba-other" },
      })
      await prisma.loyaltyTier.create({ data: { organizationId: ORG, code: "silver", name: "Gümüş", minLifetimePoints: 0 } })
      await prisma.loyaltyTier.create({ data: { organizationId: ORG, code: "gold", name: "Qızıl", minLifetimePoints: 1000 } })
      await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Pulsuz kofe", pointsCost: 150 } })
      for (const [orgId, m] of [[ORG, A], [ORG, B], [ORG, C], [ORG, D], [ORG, E], [ORG, F], [OTHER, X]] as const) {
        await prisma.contact.create({ data: { id: m.contact, organizationId: orgId, fullName: `Üzv ${m.account}`, phone: m.phone } })
        await prisma.loyaltyAccount.create({ data: { id: m.account, organizationId: orgId, contactId: m.contact, points: 300, lifetimePoints: 300 } })
      }
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: B.contact, channel: "whatsapp", isOptedIn: false, optOutReason: "whatsapp_inbound_stop" } })
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: E.contact, channel: "whatsapp", isOptedIn: false, optOutReason: "operator" } })
    })
    // A movement from before the messages were turned on: never told.
    await move(ORG, A.account, 50, new Date(Date.now() - 5 * 60_000))
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("turning the messages on sends nothing and submits the three texts to Meta; a reader cannot turn them on", async () => {
    as(ORG, SALES, "sales")
    expect((await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-whatsapp", { enabled: true, channelConfigId: NUMBER })).status).toBe(403)

    as(ORG, ADMIN, "admin")
    const someoneElses = await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-whatsapp", { enabled: true, channelConfigId: OTHER_NUMBER })
    expect(someoneElses).toMatchObject({ status: 422, body: { code: "NO_NUMBER" } })

    const on = await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-whatsapp", { enabled: true, channelConfigId: NUMBER })
    expect(on.status).toBe(200)
    expect(on.body.data).toMatchObject({ enabled: true, channelConfigId: NUMBER, language: "az", stats: { sent: 0, delivered: 0, stopped: 0 } })
    expect(on.body.data.templates.map((row: { status: string }) => row.status)).toEqual(["PENDING", "PENDING", "PENDING"])
    expect(meta.submitted).toEqual([
      { waba: "waba-kofe", name: "ld_loyalty_points_added", category: "UTILITY", language: "az" },
      { waba: "waba-kofe", name: "ld_loyalty_points_spent", category: "UTILITY", language: "az" },
      { waba: "waba-kofe", name: "ld_loyalty_card", category: "UTILITY", language: "az" },
    ])
    expect(meta.sent).toEqual([])

    // Turning it on again keeps the moment it was first turned on, and submits nothing twice.
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    const enabledAt = (stored.settings as { loyaltyWhatsApp: { enabledAt: string } }).loyaltyWhatsApp.enabledAt
    await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-whatsapp", { enabled: true })
    const again = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    expect((again.settings as { loyaltyWhatsApp: { enabledAt: string } }).loyaltyWhatsApp.enabledAt).toBe(enabledAt)
    expect(meta.submitted).toHaveLength(3)

    // A pending text: the test message waits for Meta.
    const pending = await call(testRoute.POST as never, "POST", "/api/v1/loyalty-whatsapp/test", {})
    expect(pending).toMatchObject({ status: 409, body: { code: "TEMPLATE_PENDING" } })

    // Meta approves; the card reads it on the next open.
    for (const row of meta.templates.get("waba-kofe")!.values()) row.status = "APPROVED"
    const approved = await settings()
    expect(approved.body.data.templates.map((row: { status: string }) => row.status)).toEqual(["APPROVED", "APPROVED", "APPROVED"])

    // The test message: to the admin's own phone, its button on a sample card that opens and is plainly a sample.
    const test = await call(testRoute.POST as never, "POST", "/api/v1/loyalty-whatsapp/test", {})
    expect(test.status).toBe(200)
    expect(test.body.data.phone).not.toContain("550147")
    expect(meta.sent).toHaveLength(1)
    expect(meta.sent[0]).toMatchObject({ phoneNumberId: "pn-kofe", to: "994505550147", template: "ld_loyalty_points_added", language: "az", body: ["Kofe Bağı", "12", "320"] })
    const sample = await card(meta.sent[0].button)
    expect(sample.status).toBe(200)
    expect(sample.body.data).toMatchObject({ sample: true, company: "Kofe Bağı", member: { number: "•••• 0000" } })
    meta.sent.length = 0
    expect(await bypass(() => prisma.loyaltyWhatsAppMessage.count())).toBe(0)
  })

  it("tells a movement once: a minute of quiet, purchases summed, ten minutes apart, each direction with its own balance", async () => {
    // The moment the switch went on, as the job reads it.
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    const enabledAt = new Date((stored.settings as { loyaltyWhatsApp: { enabledAt: string } }).loyaltyWhatsApp.enabledAt)
    expect(enabledAt.getTime()).toBeLessThan(T0.getTime())

    await move(ORG, A.account, 12, at(1))
    await move(ORG, A.account, 8, at(1.5))
    expect((await run(at(2))).sent).toBe(0) // 30 s after the last purchase: not yet
    expect(sentTo(A.phone)).toHaveLength(0)

    // Two runs at once: one of them claims the purchases, the other finds them claimed.
    const [first, second] = await Promise.all([run(at(3)), run(at(3))])
    expect(first.sent + second.sent).toBeGreaterThanOrEqual(1)
    expect(sentTo(A.phone)).toHaveLength(1)
    expect(sentTo(A.phone)[0]).toMatchObject({ template: "ld_loyalty_points_added", language: "az", body: ["Kofe Bağı", "20", "370"] })
    const link = cardLink.cardToken(A.account, 1)
    expect(sentTo(A.phone)[0].button).toBe(link)
    expect(await messages(A.account)).toEqual([
      { kind: "earned", points: 20, balance: 370, status: "sent", reason: null, waMessageId: "wamid.1", channelConfigId: NUMBER },
    ])

    // Spent two minutes later: within ten minutes of the last message it waits…
    await move(ORG, A.account, -150, at(5))
    expect((await run(at(7))).sent).toBe(0)
    expect(sentTo(A.phone)).toHaveLength(1)
    // …and goes once they are over.
    await run(at(14))
    expect(sentTo(A.phone)[1]).toMatchObject({ template: "ld_loyalty_points_spent", body: ["Kofe Bağı", "150", "220"] })

    // Earned then spent in one batch: two messages, in order, each with the balance right after it.
    await move(ORG, A.account, 30, at(20))
    await move(ORG, A.account, -100, at(21))
    await run(at(25))
    expect(sentTo(A.phone).slice(2).map((row) => [row.template, row.body[1], row.body[2]])).toEqual([
      ["ld_loyalty_points_added", "30", "250"],
      ["ld_loyalty_points_spent", "100", "150"],
    ])
    expect(await run(at(60))).toMatchObject({ sent: 0 }) // nothing is told twice
    expect(sentTo(A.phone)).toHaveLength(4)
  })

  it("keeps why a member was not written to: STOP until START, turned off on the card, no phone skipped", async () => {
    await move(ORG, B.account, 10, at(30))
    await move(ORG, D.account, 10, at(30))
    await move(ORG, E.account, 10, at(30))

    // C turns the messages off on their own card.
    const cToken = cardLink.cardToken(C.account, 1)!
    expect(await cardSwitch(cToken, false)).toMatchObject({ status: 200, body: { data: { notices: "off" } } })
    await move(ORG, C.account, 10, at(30))

    // B wrote STOP: the card's own switch cannot turn the messages back on.
    const bToken = cardLink.cardToken(B.account, 1)!
    expect(await cardSwitch(bToken, true)).toMatchObject({ status: 409, body: { code: "STOPPED" } })
    expect((await card(bToken)).body.data.notices).toBe("stopped")

    await run(at(32))
    expect(sentTo(B.phone)).toHaveLength(0)
    expect(sentTo(C.phone)).toHaveLength(0)
    expect(sentTo(E.phone!)).toHaveLength(0)
    expect((await messages(B.account)).map((row: { status: string; reason: string }) => [row.status, row.reason])).toEqual([["not_sent", "stopped"]])
    expect((await messages(C.account)).map((row: { status: string; reason: string }) => [row.status, row.reason])).toEqual([["not_sent", "turned_off"]])
    expect(await messages(D.account)).toEqual([])

    as(ORG, MANAGER, "manager")
    expect((await member(B.account)).body.data).toMatchObject({ reach: "stopped", phone: null })
    expect((await member(C.account)).body.data).toMatchObject({ reach: "turned_off" })
    expect((await member(D.account)).body.data).toMatchObject({ reach: "no_phone" })
    expect(await memberAct(B.account, "send")).toMatchObject({ status: 409, body: { code: "STOPPED" } })
    expect(await memberAct(D.account, "send")).toMatchObject({ status: 422, body: { code: "NO_PHONE" } })
    // Both who are not written to: B by STOP, E by an opt-out an operator recorded.
    expect((await settings()).body.data.stats).toMatchObject({ stopped: 2 })

    // START lifts the opt-out STOP wrote — not one an operator recorded.
    expect(optOut.isWhatsAppOptIn("Start")).toBe(true)
    expect(optOut.isWhatsAppOptIn("start the order")).toBe(false)
    expect(await rls.runWithTenant(ORG, () => optOut.recordWhatsAppOptIn(ORG, B.contact))).toBe(true)
    expect(await rls.runWithTenant(ORG, () => optOut.recordWhatsAppOptIn(ORG, E.contact))).toBe(false)
    await move(ORG, B.account, 5, at(50))
    await move(ORG, E.account, 5, at(50))
    await run(at(52))
    expect(sentTo(B.phone)).toHaveLength(1)
    expect(sentTo(E.phone!)).toHaveLength(0)
  })

  it("the card link: the card by its token, the member page sends it, «Новая ссылка» kills the old one", async () => {
    const oldToken = cardLink.cardToken(A.account, 1)!
    const view = await card(oldToken)
    expect(view.status).toBe(200)
    expect(view.headers.get("cache-control")).toContain("no-store")
    expect(view.body.data).toMatchObject({
      state: "ok", sample: false, company: "Kofe Bağı", locale: "az", points: 150, tier: "Gümüş",
      next: { name: "Qızıl" }, rewards: [{ name: "Pulsuz kofe", cost: 150 }], notices: "on",
    })
    expect(view.body.data.member.name).toBe(`Üzv ${A.account}`)
    expect(view.body.data.history.slice(0, 2).map((row: { kind: string; delta: number }) => [row.kind, row.delta])).toEqual([["redeem", -100], ["earn", 30]])
    // The QR is the link's own token — never the permanent number the till also takes typed — and only the
    // number's last four are on the card.
    const QRCode = (await import("qrcode")).default
    expect(view.body.data.qr).toBe(await QRCode.toDataURL(oldToken, { margin: 1, width: 320 }))
    expect(view.body.data.member.number).toBe(`•••• ${A.contact.slice(-4).toUpperCase()}`)
    expect(JSON.stringify(view.body)).not.toContain(A.contact)
    expect(JSON.stringify(view.body)).not.toContain(A.phone.slice(4))

    // A forged token is the same answer as a dead one.
    expect(await card(`${A.account}.1.${"A".repeat(22)}`)).toMatchObject({ status: 404, body: { state: "invalid" } })

    as(ORG, MANAGER, "manager")
    const page = await member(A.account)
    expect(page.body.data).toMatchObject({ enabled: true, reach: "ok" })
    expect(tokenOf(page.body.data.link)).toBe(oldToken)
    expect(page.body.data.openedAt).not.toBeNull()

    // Staff signed in to the CRM opening the link is not the member opening their card.
    await bypass(() => prisma.loyaltyAccount.update({ where: { id: A.account }, data: { cardOpenedAt: null } }))
    staffBrowsing.on = true
    expect((await card(oldToken)).status).toBe(200)
    expect((await member(A.account)).body.data.openedAt).toBeNull()
    staffBrowsing.on = false
    await card(oldToken)
    expect((await member(A.account)).body.data.openedAt).not.toBeNull()

    // The till takes the card's QR — and still the permanent number the loyalty app shows.
    expect(await till(oldToken)).toMatchObject({ status: 200, body: { member: { accountId: A.account, contactId: A.contact } } })
    expect(await till(A.contact)).toMatchObject({ status: 200, body: { member: { accountId: A.account } } })
    expect((await till(`${A.account}.1.${"A".repeat(22)}`)).status).toBe(404)
    expect((await till(cardLink.sampleCardToken(ORG)!)).status).toBe(404)
    expect(page.body.data.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "spent", points: 100, balance: 150, status: "sent" }),
      expect.objectContaining({ kind: "earned", points: 30, balance: 250, status: "sent" }),
    ]))

    const sent = await memberAct(A.account, "send")
    expect(sent.status).toBe(200)
    const cardMessage = sentTo(A.phone).at(-1)!
    expect(cardMessage).toMatchObject({ template: "ld_loyalty_card", body: ["Kofe Bağı", "150"], button: oldToken })
    expect(sent.body.data.messages.find((row: { kind: string }) => row.kind === "card")).toMatchObject({ status: "sent", balance: 150, points: 0 })

    as(ORG, SALES, "sales")
    expect((await memberAct(A.account, "rotate")).status).toBe(403)
    as(ORG, MANAGER, "manager")
    const rotated = await memberAct(A.account, "rotate")
    const newToken = tokenOf(rotated.body.data.link)
    expect(newToken).not.toBe(oldToken)
    expect(await card(oldToken)).toMatchObject({ status: 404, body: { state: "invalid" } })
    expect((await card(newToken)).status).toBe(200)
    // The old link cannot switch anything either, and the till no longer takes the QR it showed.
    expect((await cardSwitch(oldToken, false)).status).toBe(404)
    expect(await till(oldToken)).toMatchObject({ status: 410, body: { error: "stale_card" } })
    expect(await till(newToken)).toMatchObject({ status: 200, body: { member: { accountId: A.account } } })
    const newQr = (await card(newToken)).body.data.qr
    expect(newQr).toBe(await QRCode.toDataURL(newToken, { margin: 1, width: 320 }))
  })

  it("Meta's statuses only move forward; a number without WhatsApp is named on the member page", async () => {
    const record = (orgId: string, id: string, status: string, code?: number) =>
      rls.runWithTenant(orgId, () => notices.recordLoyaltyMessageStatus(orgId, id, status, code))
    expect(await record(ORG, "wamid.1", "delivered")).toBe(1)
    expect(await record(ORG, "wamid.1", "read")).toBe(1)
    expect(await record(ORG, "wamid.1", "delivered")).toBe(0) // a late «delivered» does not undo «read»
    expect(await record(ORG, "wamid.1", "failed", 131026)).toBe(0)
    // Another organization's webhook names the same id: nothing changes.
    expect(await record(OTHER, "wamid.2", "read")).toBe(0)
    expect(await record(ORG, "wamid.2", "failed", 131047)).toBe(1)
    expect(await record(ORG, "wamid.2", "delivered")).toBe(0)
    const rows = await bypass(() => prisma.loyaltyWhatsAppMessage.findMany({ where: { waMessageId: { in: ["wamid.1", "wamid.2"] } }, orderBy: { waMessageId: "asc" }, select: { status: true, reason: true } }))
    expect(rows).toEqual([{ status: "read", reason: null }, { status: "failed", reason: "meta_131047" }])

    // A member whose number has no WhatsApp: the message is kept as failed with Meta's code.
    meta.notOnWhatsApp.add(C.phone.replace(/\D/g, ""))
    await cardSwitch(cardLink.cardToken(C.account, 1)!, true)
    await move(ORG, C.account, 7, at(70))
    await run(at(72))
    expect((await messages(C.account)).at(-1)).toMatchObject({ status: "failed", reason: "meta_131026", points: 7 })

    // The database itself refuses a status or kind it does not know.
    await expect(bypass(() => prisma.loyaltyWhatsAppMessage.create({
      data: { organizationId: ORG, loyaltyAccountId: A.account, kind: "earned", balance: 1, status: "bounced" },
    }))).rejects.toThrow()
    await expect(bypass(() => prisma.loyaltyAccount.update({ where: { id: A.account }, data: { cardLinkVersion: 0 } }))).rejects.toThrow()
  })

  it("another organization: its own number and texts, and it sees none of this", async () => {
    // OTHER turns the messages on; its «points added» text is still at Meta.
    as(OTHER, OUTSIDER, "admin")
    const on = await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-whatsapp", { enabled: true, channelConfigId: OTHER_NUMBER })
    expect(on.status).toBe(200)
    expect(meta.submitted.filter((row) => row.waba === "waba-other").map((row) => row.language)).toEqual(["ru", "ru", "ru"])
    expect(on.body.data.stats).toEqual({ sent: 0, delivered: 0, stopped: 0 })

    await move(OTHER, X.account, 40, at(80))
    await run(at(82))
    expect(sentTo(X.phone)).toHaveLength(0)
    expect(await messages(X.account)).toEqual([
      { kind: "earned", points: 40, balance: 340, status: "not_sent", reason: "template_pending", waMessageId: null, channelConfigId: OTHER_NUMBER },
    ])

    // Meta approves; nobody opens the builder — the job reads the approval itself, from OTHER's own number,
    // in its own language.
    for (const row of meta.templates.get("waba-other")!.values()) row.status = "APPROVED"
    await move(OTHER, X.account, 5, at(95))
    await run(at(97))
    expect(sentTo(X.phone)).toEqual([expect.objectContaining({ phoneNumberId: "pn-other", language: "ru", body: ["Digər Kafe", "5", "345"] })])

    // OTHER's admin cannot read or act on ORG's member, and ORG's member page lists none of OTHER's messages.
    expect((await member(A.account)).status).toBe(404)
    expect((await memberAct(A.account, "send")).status).toBe(404)
    expect((await memberAct(A.account, "rotate")).status).toBe(404)
    const own = await rls.runWithTenant(OTHER, () => prisma.loyaltyWhatsAppMessage.findMany({ select: { loyaltyAccountId: true } }))
    expect(new Set(own.map((row: { loyaltyAccountId: string }) => row.loyaltyAccountId))).toEqual(new Set([X.account]))
    as(ORG, MANAGER, "manager")
    expect((await member(X.account)).status).toBe(404)
    // ORG's till does not take OTHER's card.
    expect((await till(cardLink.cardToken(X.account, 1)!)).status).toBe(404)
  })

  it("thousands of told movements do not hide a new one", async () => {
    // F's 2 100 movements in the window, all told already — more than one tick reads.
    await bypass(async () => {
      await prisma.loyaltyTransaction.createMany({
        data: Array.from({ length: 2_100 }, (_, i) => ({
          organizationId: ORG, loyaltyAccountId: F.account, type: "earn", delta: 1, createdAt: new Date(at(100).getTime() + i * 100),
        })),
      })
      await prisma.loyaltyAccount.update({ where: { id: F.account }, data: { whatsappNoticedThrough: at(105), whatsappNoticeSentAt: at(105) } })
    })
    await move(ORG, A.account, 9, at(110))
    const before = sentTo(A.phone).length
    await run(at(112))
    expect(sentTo(A.phone).slice(before).map((row) => [row.template, row.body[1]])).toEqual([["ld_loyalty_points_added", "9"]])
    expect(sentTo(F.phone)).toHaveLength(0)
  })

  it("a send Meta plainly did not take is tried once more; one that may have gone is not", async () => {
    const to = F.phone.replace(/\D/g, "")
    meta.failNext.set(to, "busy")
    await move(ORG, F.account, 4, at(120))
    await run(at(122))
    expect(meta.attempts.filter((number) => number === to)).toHaveLength(2)
    expect(sentTo(F.phone)).toHaveLength(1)
    expect((await messages(F.account)).at(-1)).toMatchObject({ status: "sent", points: 4 })

    meta.failNext.set(to, "broken")
    await move(ORG, F.account, 6, at(140))
    await run(at(142))
    expect(meta.attempts.filter((number) => number === to)).toHaveLength(3)
    expect(sentTo(F.phone)).toHaveLength(1)
    expect((await messages(F.account)).at(-1)).toMatchObject({ status: "failed", reason: "network", points: 6 })
  })

  it("a company that changes its language: the job submits the texts in it and sends once Meta approves", async () => {
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { ...(stored.settings as object), language: "ru" } } }))
    const submittedBefore = meta.submitted.length

    await move(ORG, A.account, 3, at(160))
    await run(at(162))
    expect(meta.submitted.slice(submittedBefore)).toEqual([
      { waba: "waba-kofe", name: "ld_loyalty_points_added", category: "UTILITY", language: "ru" },
      { waba: "waba-kofe", name: "ld_loyalty_points_spent", category: "UTILITY", language: "ru" },
      { waba: "waba-kofe", name: "ld_loyalty_card", category: "UTILITY", language: "ru" },
    ])
    expect((await messages(A.account)).at(-1)).toMatchObject({ status: "not_sent", reason: "template_pending", points: 3 })

    for (const [key, row] of meta.templates.get("waba-kofe")!) if (key.endsWith("|ru")) row.status = "APPROVED"
    await move(ORG, A.account, 4, at(180))
    const before = sentTo(A.phone).length
    await run(at(182))
    expect(sentTo(A.phone).slice(before)).toEqual([expect.objectContaining({ template: "ld_loyalty_points_added", language: "ru", body: ["Kofe Bağı", "4", expect.any(String)] })])
  })
  it("«Напомнить в WhatsApp»: who gets it and who not, once per 14 days, two presses send once, the dearest reward in stock", async () => {
    const DAY = 86_400_000
    const now = Date.now()
    await bypass(async () => {
      // Only this case's members have points.
      await prisma.loyaltyAccount.updateMany({ where: { organizationId: ORG }, data: { points: 0 } })
      // «Çay» 200 is in stock; «Tort» 350 is sold out (its only claim is taken).
      await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Çay", pointsCost: 200 } })
      const tort = await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Tort", pointsCost: 350, stockLimit: 1 } })
      const people: Array<[string, string | null, number, Record<string, unknown>]> = [
        ["r1", "+994501110001", 400, {}],
        ["r2", "+994501110002", 160, {}],
        ["r3", "+994501110003", 400, {}], // STOP
        ["r4", null, 400, {}], // no phone
        ["r5", "+994501110005", 400, { whatsappNoticesOffAt: new Date(now) }], // turned off on the card
        ["r6", "+994501110006", 100, {}], // not enough for anything
        ["r7", "+994501110007", 400, { rewardReminderAt: new Date(now - 3 * DAY) }], // reminded three days ago
      ]
      for (const [id, phone, points, extra] of people) {
        await prisma.contact.create({ data: { id: `ct-${id}`, organizationId: ORG, fullName: `Üzv ${id}`, phone } })
        await prisma.loyaltyAccount.create({ data: { id: `acc-${id}`, organizationId: ORG, contactId: `ct-${id}`, points, lifetimePoints: points, ...extra } })
      }
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: "ct-r3", channel: "whatsapp", isOptedIn: false, optOutReason: "whatsapp_inbound_stop" } })
      await prisma.loyaltyRedemption.create({ data: { organizationId: ORG, contactId: "ct-r1", loyaltyRewardId: tort.id, pointsSpent: 350, status: "pending" } })
    })

    // A reader neither sees the plan nor presses; the panel does not offer it to them.
    as(ORG, SALES, "sales")
    expect((await call(remindersRoute.GET as never, "GET", "/api/v1/loyalty-overview/reminders")).status).toBe(403)
    expect((await call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders")).status).toBe(403)
    expect((await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary")).body.data.mayRemind).toBe(false)

    // The first look submits the reminder text in the company's language; nothing goes before Meta approves it.
    as(ORG, ADMIN, "admin")
    expect((await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary")).body.data.mayRemind).toBe(true)
    const submittedBefore = meta.submitted.length
    const pending = await call(remindersRoute.GET as never, "GET", "/api/v1/loyalty-overview/reminders")
    expect(pending.status).toBe(200)
    expect(pending.body.data).toMatchObject({ refusal: "TEMPLATE_PENDING", template: { status: "PENDING" }, canClaim: 6, ready: 2 })
    expect(meta.submitted.slice(submittedBefore)).toEqual([{ waba: "waba-kofe", name: "ld_loyalty_reward_ready", category: "UTILITY", language: "ru" }])
    const sentBefore = meta.sent.length
    expect(await call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders")).toMatchObject({ status: 422, body: { code: "TEMPLATE_PENDING" } })
    expect(meta.sent.length).toBe(sentBefore)
    // Looking again does not submit it twice.
    await call(remindersRoute.GET as never, "GET", "/api/v1/loyalty-overview/reminders")
    expect(meta.submitted.filter((row) => row.name === "ld_loyalty_reward_ready")).toHaveLength(1)

    // Meta approves: two members are written to, and the plan says why the others are not.
    meta.templates.get("waba-kofe")!.get("ld_loyalty_reward_ready|ru")!.status = "APPROVED"
    const plan = await call(remindersRoute.GET as never, "GET", "/api/v1/loyalty-overview/reminders")
    expect(plan.body.data).toMatchObject({
      refusal: null,
      canClaim: 6,
      ready: 2,
      notReached: { noPhone: 1, stopped: 1, turnedOff: 1, recent: 1 },
      gapDays: 14,
    })

    // Two presses at once: each member is reminded once.
    const [first, second] = await Promise.all([
      call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders"),
      call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders"),
    ])
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(first.body.data.sent + second.body.data.sent).toBe(2)
    const reminders = meta.sent.slice(sentBefore)
    expect(reminders.map((row) => [row.to, row.template, row.language, row.body])).toEqual(
      expect.arrayContaining([
        ["994501110001", "ld_loyalty_reward_ready", "ru", ["Kofe Bağı", "400", "Çay"]],
        ["994501110002", "ld_loyalty_reward_ready", "ru", ["Kofe Bağı", "160", "Pulsuz kofe"]],
      ]),
    )
    expect(reminders).toHaveLength(2)
    expect(reminders.find((row) => row.to === "994501110001")!.button).toBe(cardLink.cardToken("acc-r1", 1))
    expect(await messages("acc-r1")).toEqual([
      { kind: "reward_ready", points: 0, balance: 400, status: "sent", reason: null, waMessageId: expect.any(String), channelConfigId: NUMBER },
    ])

    // Pressed again: nobody is due for fourteen days.
    const again = await call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders")
    expect(again).toMatchObject({ status: 200, body: { data: { sent: 0, failed: 0, left: 0 } } })
    expect(meta.sent.length).toBe(sentBefore + 2)

    // Another organization: its press reaches none of these members.
    as(OTHER, OUTSIDER, "admin")
    const theirs = await call(remindersRoute.GET as never, "GET", "/api/v1/loyalty-overview/reminders")
    expect(theirs.body.data).toMatchObject({ refusal: "NO_REWARD", canClaim: 0 })
    expect((await call(remindersRoute.POST as never, "POST", "/api/v1/loyalty-overview/reminders")).status).toBe(409)
    expect(meta.sent.length).toBe(sentBefore + 2)
  })

  it("«Показать список»: who stopped coming, the most recent first; a cancelled till purchase is not a visit", async () => {
    const DAY = 86_400_000
    const now = Date.now()
    const visit = (accountId: string, daysAgo: number, orgId = ORG) =>
      bypass(() => prisma.loyaltyTransaction.create({
        data: { organizationId: orgId, loyaltyAccountId: accountId, type: "earn", delta: 5, createdBy: ADMIN, createdAt: new Date(now - daysAgo * DAY) },
      }))
    await visit("acc-r1", 40)
    await visit("acc-r6", 35)
    await visit("acc-r2", 5)
    // r7 came 45 days ago; its purchase two days ago was cancelled — still away.
    await visit("acc-r7", 45)
    const cancelled = await visit("acc-r7", 2)
    await bypass(() => prisma.loyaltyTillPurchase.create({
      data: {
        organizationId: ORG, loyaltyAccountId: "acc-r7", contactId: "ct-r7", requestKey: "away-cancelled", amount: 5, currency: "AZN",
        paidAmount: 5, pointsEarned: 5, earnTransactionId: cancelled.id, createdBy: ADMIN, cancelledBy: ADMIN, cancelledAt: new Date(now - DAY),
      },
    }))
    // An invoice's points (referenceId) are not a visit either.
    await bypass(() => prisma.loyaltyTransaction.create({
      data: { organizationId: ORG, loyaltyAccountId: "acc-r6", type: "earn", delta: 5, referenceId: "inv-1", createdBy: ADMIN, createdAt: new Date(now - DAY) },
    }))
    await visit(X.account, 60, OTHER)

    as(ORG, SALES, "sales")
    const list = await call(awayRoute.GET as never, "GET", "/api/v1/loyalty-overview/away")
    expect(list.status).toBe(200)
    expect(list.body.data.total).toBe(3)
    expect(list.body.data.members.map((row: { accountId: string; name: string }) => [row.accountId, row.name])).toEqual([
      ["acc-r6", "Üzv r6"],
      ["acc-r1", "Üzv r1"],
      ["acc-r7", "Üzv r7"],
    ])
    expect(JSON.stringify(list.body)).not.toContain("99450111")

    as(OTHER, OUTSIDER, "admin")
    const theirs = await call(awayRoute.GET as never, "GET", "/api/v1/loyalty-overview/away")
    expect(theirs.body.data.members.map((row: { accountId: string }) => row.accountId)).toEqual([X.account])
  })

  it("«Отправить ссылку» on the wallet: only while a wallet is connected, to cards in no wallet, once per 30 days, two presses send once", async () => {
    const DAY = 86_400_000
    const now = Date.now()
    const INVITES = "/api/v1/loyalty-overview/wallet-invites"
    await bypass(async () => {
      // Everybody so far already has the card in a wallet; this case's members do not.
      await prisma.loyaltyAccount.updateMany({ where: { organizationId: ORG }, data: { walletGoogleAt: new Date(now) } })
      const people: Array<[string, string | null, number, Record<string, unknown>]> = [
        ["w1", "+994501220001", 70, {}],
        ["w2", "+994501220002", 30, { walletInviteAt: new Date(now - 40 * DAY) }], // invited 40 days ago: due again
        ["w3", "+994501220003", 50, { walletInviteAt: new Date(now - 5 * DAY) }], // invited five days ago
        ["w4", null, 50, {}], // no phone
        ["w5", "+994501220005", 50, {}], // STOP
        ["w6", "+994501220006", 50, { walletAppleAt: new Date(now) }], // already in Apple Wallet
      ]
      for (const [id, phone, points, extra] of people) {
        await prisma.contact.create({ data: { id: `ct-${id}`, organizationId: ORG, fullName: `Üzv ${id}`, phone } })
        await prisma.loyaltyAccount.create({ data: { id: `acc-${id}`, organizationId: ORG, contactId: `ct-${id}`, points, lifetimePoints: points, ...extra } })
      }
      await prisma.channelPreference.create({ data: { organizationId: ORG, contactId: "ct-w5", channel: "whatsapp", isOptedIn: false, optOutReason: "whatsapp_inbound_stop" } })
    })
    const summary = async () => (await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary")).body.data

    // No wallet connected on the server: the panel does not offer it, the press refuses.
    as(ORG, ADMIN, "admin")
    const sentBefore = meta.sent.length
    expect((await summary()).todo.notInWallet).toBeNull()
    expect((await call(invitesRoute.GET as never, "GET", INVITES)).body.data).toMatchObject({ refusal: "NO_WALLET", notInWallet: 5 })
    expect(await call(invitesRoute.POST as never, "POST", INVITES)).toMatchObject({ status: 409, body: { code: "NO_WALLET" } })

    // Google Wallet connected (Apple not), as on the production server.
    const dir = mkdtempSync(path.join(tmpdir(), "loyalty-wa-wallet-"))
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    writeFileSync(path.join(dir, "sa.json"), JSON.stringify({
      type: "service_account", project_id: "leaddrive-wallet", client_email: "wallet@leaddrive-wallet.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    }))
    Object.assign(process.env, { GOOGLE_WALLET_ISSUER_ID: "3388000000099999999", GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: path.join(dir, "sa.json") })
    walletConfig.forgetWalletFiles()
    try {
      // A reader neither sees the plan nor presses.
      as(ORG, SALES, "sales")
      expect((await call(invitesRoute.GET as never, "GET", INVITES)).status).toBe(403)
      expect((await call(invitesRoute.POST as never, "POST", INVITES)).status).toBe(403)
      expect((await summary()).todo.notInWallet).toBe(5)

      // The first look submits the invite text; nothing goes before Meta approves it.
      as(ORG, ADMIN, "admin")
      const submittedBefore = meta.submitted.length
      const pending = await call(invitesRoute.GET as never, "GET", INVITES)
      expect(pending.body.data).toMatchObject({ refusal: "TEMPLATE_PENDING", template: { status: "PENDING" }, notInWallet: 5, ready: 2 })
      expect(meta.submitted.slice(submittedBefore)).toEqual([{ waba: "waba-kofe", name: "ld_loyalty_wallet_invite", category: "UTILITY", language: "ru" }])
      expect(await call(invitesRoute.POST as never, "POST", INVITES)).toMatchObject({ status: 422, body: { code: "TEMPLATE_PENDING" } })
      expect(meta.sent.length).toBe(sentBefore)

      // Meta approves: two members are written to, and the plan says why the others are not.
      meta.templates.get("waba-kofe")!.get("ld_loyalty_wallet_invite|ru")!.status = "APPROVED"
      expect((await call(invitesRoute.GET as never, "GET", INVITES)).body.data).toEqual({
        refusal: null,
        template: { status: "APPROVED", category: expect.any(String) },
        notInWallet: 5,
        ready: 2,
        notReached: { noPhone: 1, stopped: 1, turnedOff: 0, recent: 1 },
        gapDays: 30,
        perPress: 100,
        wallets: { google: true, apple: false },
      })

      // Two presses at once: each member is invited once.
      const [first, second] = await Promise.all([
        call(invitesRoute.POST as never, "POST", INVITES),
        call(invitesRoute.POST as never, "POST", INVITES),
      ])
      expect([first.status, second.status]).toEqual([200, 200])
      expect(first.body.data.sent + second.body.data.sent).toBe(2)
      const invites = meta.sent.slice(sentBefore)
      expect(invites.map((row) => [row.to, row.template, row.language, row.body])).toEqual(
        expect.arrayContaining([
          ["994501220001", "ld_loyalty_wallet_invite", "ru", ["Kofe Bağı", "70"]],
          ["994501220002", "ld_loyalty_wallet_invite", "ru", ["Kofe Bağı", "30"]],
        ]),
      )
      expect(invites).toHaveLength(2)
      expect(invites.find((row) => row.to === "994501220001")!.button).toBe(cardLink.cardToken("acc-w1", 1))
      expect(await messages("acc-w1")).toEqual([
        { kind: "wallet_invite", points: 0, balance: 70, status: "sent", reason: null, waMessageId: expect.any(String), channelConfigId: NUMBER },
      ])

      // Pressed again: nobody is due for thirty days.
      expect(await call(invitesRoute.POST as never, "POST", INVITES)).toMatchObject({ status: 200, body: { data: { sent: 0, failed: 0, left: 0 } } })

      // Another organization's press reaches none of these members.
      as(OTHER, OUTSIDER, "admin")
      await call(invitesRoute.POST as never, "POST", INVITES)
      expect(meta.sent.length).toBe(sentBefore + 2)
    } finally {
      delete process.env.GOOGLE_WALLET_ISSUER_ID
      delete process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE
      walletConfig.forgetWalletFiles()
    }
  })
})

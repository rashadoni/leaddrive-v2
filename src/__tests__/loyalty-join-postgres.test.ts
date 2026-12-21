/**
 * The customer makes their own card at the company's join link (owner 2026-12-06, mockup «Клиент получает карту сам» —
 * «Давай») on a real Postgres, connected as an application role without BYPASSRLS, the tables under the standard tenant
 * policy and the migration's CHECKs. Meta is stood in for at `fetch` (the code a customer receives is read from what
 * Meta would get); the staff's browser session is stubbed. Everything on our side is real — the public join routes,
 * the code, the contact command, the welcome gift, the card the answer opens, the builder's switch.
 *
 *  - The link opens only while the company's switch is on; a forged token and another company's switch say nothing.
 *  - The number is confirmed by the code sent to it: a wrong code costs a try, five spend it, it works once. Only an
 *    HMAC of the number and of the code is stored.
 *  - A new number gets a contact (by the CRM's own command), a card marked as self-made and the gift for joining —
 *    once. The answer is the card's own link, and it opens the card.
 *  - One number — one card: a number that already has a card gets that card back and no second gift; a contact the
 *    staff made with that number gets its card, not a second contact; two confirmations at once end in one card.
 *  - A company's link sends a limited number of codes an hour; the plan's contact limit holds; another organization's
 *    member is never touched.
 *  - Only an administrator opens or closes the link.
 *
 * Set LOYALTY_JOIN_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55505:5432 postgres:16
 *   LOYALTY_JOIN_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55505/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Loyalty join database gate»),
 * where `LOYALTY_JOIN_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.LOYALTY_JOIN_TEST_DATABASE_URL
if (!adminUrl && process.env.LOYALTY_JOIN_DB_GATE === "required") {
  throw new Error("LOYALTY_JOIN_TEST_DATABASE_URL is required by the loyalty join database gate")
}

const SENDER_ORG = "org-leaddrive"
const SENDER_NUMBER = "pn-leaddrive"

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = "loyalty-join-test-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-leaddrive"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "pn-leaddrive"
  const admin = process.env.LOYALTY_JOIN_TEST_DATABASE_URL
  if (!admin) return null
  const name = `loyalty_join_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-join-fixture-only"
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
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => undefined) }))

/* ─── Meta, stood in ─────────────────────────────────────────────────── */

const meta = vi.hoisted(() => ({
  sent: [] as Array<{ phoneNumberId: string; to: string; template: string; code: string }>,
  notOnWhatsApp: new Set<string>(),
}))

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  // Anything else the contact command starts (webhooks, profile refresh) has nowhere to go here.
  if (url.host !== "graph.facebook.com") return json(404, {})
  const parts = url.pathname.split("/").filter(Boolean)
  if (parts[2] !== "messages") return json(404, {})
  const body = JSON.parse(String(init?.body)) as {
    to: string
    template: { name: string; components: Array<{ type: string; parameters: Array<{ text: string }> }> }
  }
  if (meta.notOnWhatsApp.has(body.to)) return json(400, { error: { code: 131026, message: "Recipient is not a WhatsApp user" } })
  meta.sent.push({
    phoneNumberId: parts[1],
    to: body.to,
    template: body.template.name,
    code: body.template.components.find((component) => component.type === "body")!.parameters[0].text,
  })
  return json(200, { messages: [{ id: `wamid.${meta.sent.length}` }] })
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270126090000_loyalty_self_join"
const RLS_TABLES = [
  "contacts", "channel_configs", "loyalty_accounts", "loyalty_transactions", "loyalty_tiers", "loyalty_earn_rules",
  "loyalty_rewards", "loyalty_redemptions", "loyalty_join_codes",
]

const ORG = "org-kofe"
const OTHER = "org-other"
const SMALL = "org-small"
const ADMIN = "user-kofe-admin"
const CASHIER = "user-kofe-cashier"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-join-schema-")), "schema.prisma")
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
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const checks: string[] = []
  for (const match of text.matchAll(/CONSTRAINT "(loyalty_join_codes_\w+_check)"\s+CHECK \(/g)) {
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    checks.push(`ALTER TABLE "loyalty_join_codes" ADD CONSTRAINT "${match[1]}" CHECK ${text.slice(match.index! + match[0].length - 1, end + 1)}`)
  }
  if (checks.length !== 3) throw new Error(`expected the migration's three CHECKs, found ${checks.length}`)
  return checks
}

;(scratch ? describe : describe.skip)("a customer makes their own card at the company's join link, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let selfJoin!: typeof import("@/lib/loyalty/self-join")
  let memberCard!: typeof import("@/lib/loyalty/member-card")
  let offerRoute!: typeof import("@/app/api/v1/public/loyalty-join/[token]/route")
  let codeRoute!: typeof import("@/app/api/v1/public/loyalty-join/[token]/code/route")
  let confirmRoute!: typeof import("@/app/api/v1/public/loyalty-join/[token]/confirm/route")
  let settingsRoute!: typeof import("@/app/api/v1/loyalty-accounts/join/settings/route")
  let createdDb = false
  let createdRole = false
  let address = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@kofe.test`, name: userId, principalType: "session" }
  }
  const tokenOf = (orgId: string) => selfJoin.joinToken(orgId)!

  /** Every call from its own address, so the per-address limit never decides a case it does not test. */
  async function call(handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, body?: unknown, params?: Record<string, string>, ip?: string) {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json", "x-real-ip": ip ?? `10.0.${Math.floor(address / 250)}.${(address++ % 250) + 1}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await handler(req, { params: Promise.resolve(params ?? {}) } as never)
    return { status: res.status, body: await res.json() }
  }
  const offer = (token: string) => call(offerRoute.GET as never, "GET", `/api/v1/public/loyalty-join/${token}`, undefined, { token })
  const askCode = (token: string, phone: string, ip?: string) =>
    call(codeRoute.POST as never, "POST", `/api/v1/public/loyalty-join/${token}/code`, { phone, locale: "az" }, { token }, ip)
  const confirm = (token: string, body: Record<string, unknown>) =>
    call(confirmRoute.POST as never, "POST", `/api/v1/public/loyalty-join/${token}/confirm`, { locale: "az", ...body }, { token })
  const setJoin = (enabled: boolean) => call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/join/settings", { enabled })
  const joinState = () => call(settingsRoute.GET as never, "GET", "/api/v1/loyalty-accounts/join/settings")
  /** The last code sent to this number — what the customer reads on their own phone. */
  const codeFor = (phone: string) => meta.sent.filter((row) => row.to === phone.replace(/\D/g, "")).at(-1)!.code
  const wrongOf = (code: string) => (code === "000000" ? "111111" : "000000")
  const contactsWith = (orgId: string, phone: string) =>
    bypass(() => prisma.contact.findMany({ where: { organizationId: orgId, phone }, select: { id: true, fullName: true, source: true } }))
  const accountOf = (contactId: string) =>
    bypass(() => prisma.loyaltyAccount.findFirst({ where: { contactId }, select: { id: true, points: true, lifetimePoints: true, selfJoinedAt: true } }))
  const earns = (accountId: string) =>
    bypass(() => prisma.loyaltyTransaction.findMany({ where: { loyaltyAccountId: accountId, type: "earn" }, select: { delta: true, referenceId: true } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-join-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(fakeMeta))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    selfJoin = await import("@/lib/loyalty/self-join")
    memberCard = await import("@/lib/loyalty/member-card")
    offerRoute = await import("@/app/api/v1/public/loyalty-join/[token]/route")
    codeRoute = await import("@/app/api/v1/public/loyalty-join/[token]/code/route")
    confirmRoute = await import("@/app/api/v1/public/loyalty-join/[token]/confirm/route")
    settingsRoute = await import("@/app/api/v1/loyalty-accounts/join/settings/route")

    await bypass(async () => {
      const settings = { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } }
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, settings } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər Kafe", slug: OTHER, settings: { ...settings, loyaltyJoin: { enabled: true } } } })
      await prisma.organization.create({ data: { id: SMALL, name: "Kiçik Kafe", slug: SMALL, maxContacts: 1, settings: { ...settings, loyaltyJoin: { enabled: true } } } })
      await prisma.organization.create({ data: { id: SENDER_ORG, name: "LeadDrive", slug: SENDER_ORG, settings: {} } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "a@kofe.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: CASHIER, organizationId: ORG, email: "l@kofe.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.channelConfig.create({
        data: { id: "cc-leaddrive", organizationId: SENDER_ORG, channelType: "whatsapp", configName: "Lead Drive CRM", isActive: true, accessToken: "leaddrive-token", phoneNumberId: SENDER_NUMBER, businessAccountId: "waba-leaddrive" },
      })
      await prisma.loyaltyEarnRule.create({ data: { organizationId: ORG, name: "Salamlama bonusu", trigger: "signup", pointsFlat: 50, isActive: true } })
      await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Pulsuz kofe", pointsCost: 100 } })
      // Staff made this customer before the link existed: a contact with a number, no card.
      await prisma.contact.create({ data: { id: "ct-known", organizationId: ORG, fullName: "Aynur Məmmədova", phone: "+994 55 444 33 22" } })
      // Another company's customer with the same number as one who joins Kofe Bağı below.
      await prisma.contact.create({ data: { id: "ct-other", organizationId: OTHER, fullName: "Digər üzv", phone: "+994501112233" } })
      await prisma.contact.create({ data: { id: "ct-small", organizationId: SMALL, fullName: "Tək müştəri", phone: "+994509990000" } })
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("only an administrator opens the link, and a closed or forged link says nothing", async () => {
    expect((await offer(tokenOf(ORG))).status).toBe(404)
    expect((await askCode(tokenOf(ORG), "050 111 22 33")).status).toBe(404)
    expect(meta.sent).toHaveLength(0)

    as(ORG, CASHIER, "manager")
    expect((await setJoin(true)).status).toBe(403)
    const seen = await joinState()
    expect(seen.status).toBe(200)
    expect(seen.body.data).toMatchObject({ enabled: false, mayChange: false, welcomePoints: 50, joined: 0 })

    as(ORG, ADMIN, "admin")
    const opened = await setJoin(true)
    expect(opened.status).toBe(200)
    expect(opened.body.data).toMatchObject({ enabled: true, mayChange: true, url: `https://app.test/k/join/${tokenOf(ORG)}` })
    expect(opened.body.data.qr).toMatch(/^data:image\/png;base64,/)
    // Set in place: the company's other settings stay.
    const org = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    expect(org.settings).toMatchObject({ language: "az", timezone: "Asia/Baku", loyaltyJoin: { enabled: true } })

    const page = await offer(tokenOf(ORG))
    expect(page.status).toBe(200)
    expect(page.body.data).toEqual({
      company: "Kofe Bağı",
      locale: "az",
      welcomePoints: 50,
      reward: { name: "Pulsuz kofe", cost: 100 },
      codeAvailable: true,
    })

    const forged = `${ORG}.AAAAAAAAAAAAAAAAAAAAAA`
    expect((await offer(forged)).status).toBe(404)
    expect((await askCode(forged, "050 111 22 33")).status).toBe(404)
    expect((await confirm(forged, { name: "Səbinə", phone: "050 111 22 33", code: "123456" })).status).toBe(404)
  })

  it("a new number: the code goes to it, a wrong code costs a try, the right one makes a contact, a card and the gift — once", async () => {
    const token = tokenOf(ORG)
    expect((await askCode(token, "12345")).body.code).toBe("BAD_PHONE")

    const sent = await askCode(token, "050 111 22 33")
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({ success: true, sentTo: "+994 50 ••• •• 33", expiresInSeconds: 600, resendInSeconds: 60 })
    expect(meta.sent.at(-1)).toMatchObject({ phoneNumberId: SENDER_NUMBER, to: "994501112233", template: "leaddrive_login_code" })
    const code = codeFor("994501112233")

    // Only HMACs are stored: neither the number nor the code is in the row.
    const row = await bypass(() => prisma.loyaltyJoinCode.findFirst({ where: { organizationId: ORG } }))
    expect(row.phoneKey).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain("1112233")
    expect(row.codeHash).not.toContain(code)

    // Asked again within the minute: refused, nothing sent.
    const again = await askCode(token, "+994 50 111 22 33")
    expect(again.status).toBe(429)
    expect(again.body.code).toBe("CODE_TOO_SOON")
    expect(meta.sent.filter((sentRow) => sentRow.to === "994501112233")).toHaveLength(1)

    expect((await confirm(token, { name: "<b>", phone: "050 111 22 33", code })).body.code).toBe("BAD_NAME")
    const wrong = await confirm(token, { name: "Səbinə", phone: "050 111 22 33", code: wrongOf(code) })
    expect(wrong.status).toBe(422)
    expect(wrong.body).toMatchObject({ code: "CODE_WRONG", attemptsLeft: 4 })
    expect(await contactsWith(ORG, "+994501112233")).toHaveLength(0)

    const joined = await confirm(token, { name: "Səbinə", phone: "050 111 22 33", code })
    expect(joined.status).toBe(200)
    expect(joined.body).toMatchObject({ success: true, existing: false, welcomePoints: 50 })

    const [contact] = await contactsWith(ORG, "+994501112233")
    expect(contact).toMatchObject({ fullName: "Səbinə", source: "loyalty" })
    const card = await accountOf(contact.id)
    expect(card).toMatchObject({ points: 50, lifetimePoints: 50 })
    expect(card.selfJoinedAt).toBeInstanceOf(Date)
    expect(await earns(card.id)).toEqual([{ delta: 50, referenceId: contact.id }])

    // The answer is the card's own link, and it opens this card.
    const opened = await rls.runWithRlsBypass(() => memberCard.loadMemberCard(joined.body.token, new Date(), { stampOpened: false }))
    expect(opened).toMatchObject({ company: "Kofe Bağı", points: 50, member: { name: "Səbinə" } })

    // The code worked once.
    expect((await confirm(token, { name: "Səbinə", phone: "050 111 22 33", code })).body.code).toBe("CODE_NONE")

    // Another company's customer with the same number is untouched.
    expect(await accountOf("ct-other")).toBeNull()
    expect(await contactsWith(OTHER, "+994501112233")).toHaveLength(1)
  })

  it("the same number again: the customer gets their own card back, and no second gift", async () => {
    const token = tokenOf(ORG)
    await bypass(() => prisma.loyaltyJoinCode.updateMany({ where: { organizationId: ORG }, data: { codeSentAt: new Date(Date.now() - 61_000) } }))
    expect((await askCode(token, "+994501112233")).status).toBe(200)
    const back = await confirm(token, { name: "Başqa ad", phone: "+994501112233", code: codeFor("994501112233") })
    expect(back.status).toBe(200)
    expect(back.body).toMatchObject({ existing: true, welcomePoints: 0 })
    const contacts = await contactsWith(ORG, "+994501112233")
    expect(contacts).toHaveLength(1)
    expect(contacts[0].fullName).toBe("Səbinə")
    const card = await accountOf(contacts[0].id)
    expect(card.points).toBe(50)
    expect(await earns(card.id)).toHaveLength(1)
  })

  it("a customer the staff already had gets the card on that contact, not a second contact", async () => {
    const token = tokenOf(ORG)
    expect((await askCode(token, "055 444 33 22")).status).toBe(200)
    const joined = await confirm(token, { name: "Aynur", phone: "055 444 33 22", code: codeFor("994554443322") })
    expect(joined.body).toMatchObject({ existing: false, welcomePoints: 50 })
    const all = await bypass(() => prisma.contact.findMany({ where: { organizationId: ORG, fullName: { in: ["Aynur", "Aynur Məmmədova"] } }, select: { id: true } }))
    expect(all).toEqual([{ id: "ct-known" }])
    expect(await accountOf("ct-known")).toMatchObject({ points: 50 })
  })

  it("five wrong codes spend it; two confirmations at once end in one card", async () => {
    const token = tokenOf(ORG)
    expect((await askCode(token, "070 222 33 44")).status).toBe(200)
    const code = codeFor("994702223344")
    for (let left = 4; left >= 0; left--) {
      const wrong = await confirm(token, { name: "Rauf", phone: "070 222 33 44", code: wrongOf(code) })
      expect(wrong.body).toMatchObject({ code: "CODE_WRONG", attemptsLeft: left })
    }
    expect((await confirm(token, { name: "Rauf", phone: "070 222 33 44", code })).body.code).toBe("CODE_LOCKED")
    expect(await contactsWith(ORG, "+994702223344")).toHaveLength(0)

    await bypass(() => prisma.loyaltyJoinCode.updateMany({ where: { organizationId: ORG }, data: { codeSentAt: new Date(Date.now() - 61_000) } }))
    expect((await askCode(token, "070 222 33 44")).status).toBe(200)
    const fresh = codeFor("994702223344")
    const both = await Promise.all([
      confirm(token, { name: "Rauf", phone: "070 222 33 44", code: fresh }),
      confirm(token, { name: "Rauf", phone: "070 222 33 44", code: fresh }),
    ])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 422])
    const contacts = await contactsWith(ORG, "+994702223344")
    expect(contacts).toHaveLength(1)
    expect(await earns((await accountOf(contacts[0].id)).id)).toHaveLength(1)
  })

  it("a number with no WhatsApp leaves no live code; the company's hourly cap holds", async () => {
    const token = tokenOf(ORG)
    meta.notOnWhatsApp.add("994773334455")
    const failed = await askCode(token, "077 333 44 55")
    expect(failed.status).toBe(502)
    expect(failed.body).toMatchObject({ code: "CODE_NOT_SENT", noWhatsApp: true })
    const key = selfJoin.joinPhoneKey(process.env.NEXTAUTH_SECRET!, ORG, "+994773334455")
    const row = await bypass(() => prisma.loyaltyJoinCode.findFirst({ where: { organizationId: ORG, phoneKey: key } }))
    expect(row).toMatchObject({ codeHash: null, codeExpiresAt: null })

    // The link has sent its hour's worth: the next number gets nothing.
    await bypass(() => prisma.loyaltyJoinCode.updateMany({ where: { id: row.id }, data: { codeSendCount: 100, codeWindowStartedAt: new Date() } }))
    const before = meta.sent.length
    const busy = await askCode(token, "050 777 66 55")
    expect(busy.status).toBe(429)
    expect(busy.body.code).toBe("BUSY")
    expect(meta.sent.length).toBe(before)
    await bypass(() => prisma.loyaltyJoinCode.updateMany({ where: { id: row.id }, data: { codeSendCount: 1 } }))
  })

  it("the plan's contact limit holds for a new number; another company's link joins its own customers only", async () => {
    const small = tokenOf(SMALL)
    expect((await askCode(small, "050 888 77 66")).status).toBe(200)
    const full = await confirm(small, { name: "Yeni", phone: "050 888 77 66", code: codeFor("994508887766") })
    expect(full.status).toBe(409)
    expect(full.body.code).toBe("FULL")
    expect(await contactsWith(SMALL, "+994508887766")).toHaveLength(0)

    // The company's existing customer still gets a card: no contact is added.
    expect((await askCode(small, "050 999 00 00")).status).toBe(200)
    const known = await confirm(small, { name: "Tək", phone: "050 999 00 00", code: codeFor("994509990000") })
    expect(known.status).toBe(200)
    expect(await accountOf("ct-small")).toMatchObject({ points: 0 })

    // A code asked at one company's link is no good at another's.
    const other = tokenOf(OTHER)
    expect((await askCode(other, "055 121 21 21")).status).toBe(200)
    const code = codeFor("994551212121")
    expect((await confirm(tokenOf(ORG), { name: "Kənar", phone: "055 121 21 21", code })).body.code).toBe("CODE_NONE")
    expect(await contactsWith(ORG, "+994551212121")).toHaveLength(0)
  })

  it("closing the link retires it at once, and the builder counts who joined themselves", async () => {
    as(ORG, ADMIN, "admin")
    const state = await joinState()
    expect(state.body.data.joined).toBe(3)
    expect((await setJoin(false)).body.data.enabled).toBe(false)
    expect((await offer(tokenOf(ORG))).status).toBe(404)
    expect((await askCode(tokenOf(ORG), "050 111 22 33")).status).toBe(404)
  })

  it("the database refuses a stored number and a live code without an end", async () => {
    await expect(
      bypass(() => prisma.loyaltyJoinCode.create({ data: { organizationId: ORG, phoneKey: "+994501112233" } })),
    ).rejects.toThrow(/loyalty_join_codes_key_check/)
    await expect(
      bypass(() => prisma.loyaltyJoinCode.create({ data: { organizationId: ORG, phoneKey: "a".repeat(64), codeHash: "x" } })),
    ).rejects.toThrow(/loyalty_join_codes_live_check/)
  })
})

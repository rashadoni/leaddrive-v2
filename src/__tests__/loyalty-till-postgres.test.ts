/**
 * The loyalty till and the card's protection on a real Postgres (owner 2026-12-06, mockup «Касса» and «Защита карты» —
 * «Давай»), connected as an application role without BYPASSRLS, the tables under the standard tenant policy and the
 * migration's CHECKs. Meta is stood in for at `fetch` (the code a customer receives is read from what Meta would get);
 * the browser session and the portal session are stubbed. Everything on our side is real — the award route, the manual
 * earn/redeem routes, the till's view, the code, the hand-over, the cancel, the settings switch and the portal claim.
 *
 *  - The till names what the customer paid: the server works the points out, keeps the amount, ignores a `points` sent
 *    beside it. Points by hand — an administrator, with a reason. A card is credited by the staff five times in 24
 *    hours, also with two tills at once; an automatic earn does not count; an administrator is not limited.
 *  - A reward is handed over with the code sent to the CUSTOMER's WhatsApp: only a hash is stored, a wrong code costs
 *    a try, five spend it, it dies in five minutes, it confirms the reward it was asked for and nothing else, and it
 *    works once — two taps hand over one reward. One code a minute, five an hour per member.
 *  - No code can reach the customer (no phone, no WhatsApp, no sender): the cashier is refused, an administrator hands
 *    over without a code and the record says so. The company's switch off: no code, recorded as `off`.
 *  - A reward claimed in the portal waits; the till hands it over without spending the points twice; an administrator
 *    cancels a claim nobody came for and the points go back once.
 *  - A reward's stock holds under two claims at once, and a cancelled claim gives its place back.
 *  - Another organization sees and does none of this; the database refuses a hand-over that does not say who and how.
 *
 * Set LOYALTY_TILL_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55504:5432 postgres:16
 *   LOYALTY_TILL_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55504/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Loyalty till database gate»),
 * where `LOYALTY_TILL_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.LOYALTY_TILL_TEST_DATABASE_URL
if (!adminUrl && process.env.LOYALTY_TILL_DB_GATE === "required") {
  throw new Error("LOYALTY_TILL_TEST_DATABASE_URL is required by the loyalty till database gate")
}

const SENDER_ORG = "org-leaddrive"
const SENDER_NUMBER = "pn-leaddrive"

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = "loyalty-till-test-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-leaddrive"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "pn-leaddrive"
  const admin = process.env.LOYALTY_TILL_TEST_DATABASE_URL
  if (!admin) return null
  const name = `loyalty_till_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-till-fixture-only"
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

/** The member signed in to the portal. */
const portal = vi.hoisted(() => ({ current: null as null | { contactId: string; organizationId: string; companyId: null; fullName: string; email: string } }))
vi.mock("@/lib/portal-auth", () => ({ getPortalUser: vi.fn(async () => portal.current) }))

/* ─── Meta, stood in ─────────────────────────────────────────────────── */

const meta = vi.hoisted(() => ({
  /** Every code message Meta would have received. */
  sent: [] as Array<{ phoneNumberId: string; to: string; template: string; code: string }>,
  /** Numbers that have no WhatsApp: Meta answers 131026. */
  notOnWhatsApp: new Set<string>(),
}))

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.host !== "graph.facebook.com") throw new Error(`unexpected fetch ${url.host}`)
  const parts = url.pathname.split("/").filter(Boolean) // [v21.0, id, edge]
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  if (parts[2] !== "messages") throw new Error(`unexpected Graph call ${url.pathname}`)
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
const MIGRATION = "20270125090000_loyalty_till_guard"
const RLS_TABLES = [
  "contacts", "channel_configs", "loyalty_accounts", "loyalty_transactions", "loyalty_tiers", "loyalty_earn_rules",
  "loyalty_rewards", "loyalty_redemptions", "loyalty_till_codes",
]

const ORG = "org-kofe"
const OTHER = "org-other"
const ADMIN = "user-kofe-admin"
const CASHIER = "user-kofe-cashier"
const SALES = "user-kofe-sales"
const SUPPORT = "user-kofe-support"
const OUTSIDER = "user-other-admin"

type Member = { contact: string; account: string | null; phone: string | null }
const A: Member = { contact: "ct-a", account: "acc-a", phone: "+994501234567" }
const B: Member = { contact: "ct-b", account: "acc-b", phone: null }
const C: Member = { contact: "ct-c", account: null, phone: "+994551112233" }
const D: Member = { contact: "ct-d", account: "acc-d", phone: "+994552223344" }
const E: Member = { contact: "ct-e", account: "acc-e", phone: "+994553334455" }
const F: Member = { contact: "ct-f", account: "acc-f", phone: "+994554445566" }
const G: Member = { contact: "ct-g", account: "acc-g", phone: "+994555556677" }
const H: Member = { contact: "ct-h", account: "acc-h", phone: "+994556667788" }
const P: Member = { contact: "ct-p", account: "acc-p", phone: "+994557778899" }
const S1: Member = { contact: "ct-s1", account: "acc-s1", phone: "+994558889900" }
const S2: Member = { contact: "ct-s2", account: "acc-s2", phone: "+994559990011" }
const X: Member = { contact: "ct-x", account: "acc-x", phone: "+994701234567" }

const KOFE = "rw-kofe" // 100 points
const DESERT = "rw-desert" // 250 points
const FINCAN = "rw-fincan" // 50 points, one in stock
const OTHER_REWARD = "rw-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-till-schema-")), "schema.prisma")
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
  for (const match of text.matchAll(/CONSTRAINT "((loyalty_transactions|loyalty_redemptions|loyalty_till_codes)_\w+_check)"\s+CHECK \(/g)) {
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    checks.push(`ALTER TABLE "${match[2]}" ADD CONSTRAINT "${match[1]}" CHECK ${text.slice(match.index! + match[0].length - 1, end + 1)}`)
  }
  if (checks.length !== 7) throw new Error(`expected the migration's seven CHECKs, found ${checks.length}`)
  return checks
}

;(scratch ? describe : describe.skip)("the loyalty till and the card's protection on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let awardRoute!: typeof import("@/app/api/v1/loyalty-accounts/award/route")
  let earnRoute!: typeof import("@/app/api/v1/loyalty-accounts/[id]/earn/route")
  let redeemRoute!: typeof import("@/app/api/v1/loyalty-accounts/[id]/redeem/route")
  let accountRoute!: typeof import("@/app/api/v1/loyalty-accounts/[id]/route")
  let tillRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/route")
  let codeRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/code/route")
  let issueRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/issue/route")
  let cancelRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/cancel/route")
  let settingsRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/settings/route")
  let portalRedeem!: typeof import("@/app/api/v1/public/portal-redeem/route")
  let portalLoyalty!: typeof import("@/app/api/v1/public/portal-loyalty/route")
  let summaryRoute!: typeof import("@/app/api/v1/loyalty-overview/summary/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@kofe.test`, name: userId, principalType: "session" }
  }
  const admin = () => as(ORG, ADMIN, "admin")
  const cashier = () => as(ORG, CASHIER, "manager")
  const call = async (handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, body?: unknown, params?: Record<string, string>) => {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await handler(req, { params: Promise.resolve(params ?? {}) } as never)
    return { status: res.status, body: await res.json() }
  }
  const award = (body: unknown) => call(awardRoute.POST as never, "POST", "/api/v1/loyalty-accounts/award", body)
  const till = (contactId: string) => call(tillRoute.GET as never, "GET", `/api/v1/loyalty-accounts/till?contactId=${contactId}`)
  const askCode = (body: unknown) => call(codeRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/code", body)
  const issue = (body: unknown) => call(issueRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/issue", body)
  const cancel = (redemptionId: string) => call(cancelRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/cancel", { redemptionId })
  const claimInPortal = async (member: Member, rewardId: string) => {
    portal.current = { contactId: member.contact, organizationId: ORG, companyId: null, fullName: "Üzv", email: "uzv@kofe.test" }
    const res = await portalRedeem.POST(new Request("http://localhost:3000/api/v1/public/portal-redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rewardId }),
    }))
    return { status: res.status, body: await res.json() }
  }

  const account = (member: Member) =>
    bypass(() => prisma.loyaltyAccount.findFirst({ where: { contactId: member.contact }, select: { id: true, points: true, lifetimePoints: true } }))
  const movements = (member: Member) =>
    bypass(async () => {
      const row = await prisma.loyaltyAccount.findFirst({ where: { contactId: member.contact }, select: { id: true } })
      return prisma.loyaltyTransaction.findMany({
        where: { loyaltyAccountId: row!.id },
        orderBy: { createdAt: "asc" },
        select: { type: true, delta: true, lifetimeDelta: true, reason: true, createdBy: true, purchaseAmount: true, purchaseCurrency: true },
      })
    })
  const redemptions = (member: Member) =>
    bypass(() => prisma.loyaltyRedemption.findMany({
      where: { contactId: member.contact },
      orderBy: { createdAt: "asc" },
      select: { id: true, loyaltyRewardId: true, status: true, origin: true, pointsSpent: true, issuedBy: true, issuedAt: true, confirmation: true, cancelledBy: true },
    }))
  const codeRow = (member: Member) =>
    bypass(() => prisma.loyaltyTillCode.findFirst({ where: { loyaltyAccountId: member.account! } }))
  /** The last code sent to this member's phone — what the customer reads on their own screen. */
  const codeFor = (member: Member) => meta.sent.filter((row) => row.to === member.phone!.replace(/\D/g, "")).at(-1)!.code
  const sentTo = (member: Member) => meta.sent.filter((row) => row.to === member.phone!.replace(/\D/g, ""))
  /** Let a minute pass for this member's code, without waiting for it. */
  const aMinuteLater = (member: Member) =>
    bypass(() => prisma.loyaltyTillCode.updateMany({ where: { loyaltyAccountId: member.account! }, data: { codeSentAt: new Date(Date.now() - 61_000) } }))
  const wrongOf = (code: string) => (code === "000000" ? "111111" : "000000")

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-till-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(fakeMeta))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    awardRoute = await import("@/app/api/v1/loyalty-accounts/award/route")
    earnRoute = await import("@/app/api/v1/loyalty-accounts/[id]/earn/route")
    redeemRoute = await import("@/app/api/v1/loyalty-accounts/[id]/redeem/route")
    accountRoute = await import("@/app/api/v1/loyalty-accounts/[id]/route")
    tillRoute = await import("@/app/api/v1/loyalty-accounts/till/route")
    codeRoute = await import("@/app/api/v1/loyalty-accounts/till/code/route")
    issueRoute = await import("@/app/api/v1/loyalty-accounts/till/issue/route")
    cancelRoute = await import("@/app/api/v1/loyalty-accounts/till/cancel/route")
    settingsRoute = await import("@/app/api/v1/loyalty-accounts/till/settings/route")
    portalRedeem = await import("@/app/api/v1/public/portal-redeem/route")
    portalLoyalty = await import("@/app/api/v1/public/portal-loyalty/route")
    summaryRoute = await import("@/app/api/v1/loyalty-overview/summary/route")

    await bypass(async () => {
      const settings = { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } }
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, settings, features: ["loyalty_portal"] } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər Kafe", slug: OTHER, settings, features: ["loyalty_portal"] } })
      await prisma.organization.create({ data: { id: SENDER_ORG, name: "LeadDrive", slug: SENDER_ORG, settings: {} } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "a@kofe.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: CASHIER, organizationId: ORG, email: "l@kofe.test", name: "Leyla", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "s@kofe.test", name: "Satış", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: SUPPORT, organizationId: ORG, email: "d@kofe.test", name: "Dəstək", passwordHash: "x", role: "support" } })
      await prisma.user.create({ data: { id: OUTSIDER, organizationId: OTHER, email: "o@other.test", name: "Digər", passwordHash: "x", role: "admin" } })
      // The codes go from LeadDrive's own number, for every company.
      await prisma.channelConfig.create({
        data: { id: "cc-leaddrive", organizationId: SENDER_ORG, channelType: "whatsapp", configName: "Lead Drive CRM", isActive: true, accessToken: "leaddrive-token", phoneNumberId: SENDER_NUMBER, businessAccountId: "waba-leaddrive" },
      })
      for (const orgId of [ORG, OTHER]) {
        await prisma.loyaltyEarnRule.create({ data: { organizationId: orgId, name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, isActive: true } })
      }
      await prisma.loyaltyReward.create({ data: { id: KOFE, organizationId: ORG, name: "Pulsuz kofe", pointsCost: 100 } })
      await prisma.loyaltyReward.create({ data: { id: DESERT, organizationId: ORG, name: "Desert", pointsCost: 250 } })
      await prisma.loyaltyReward.create({ data: { id: FINCAN, organizationId: ORG, name: "Fincan", pointsCost: 50, stockLimit: 1 } })
      await prisma.loyaltyReward.create({ data: { id: OTHER_REWARD, organizationId: OTHER, name: "Çay", pointsCost: 10 } })
      for (const [orgId, m] of [[ORG, A], [ORG, B], [ORG, C], [ORG, D], [ORG, E], [ORG, F], [ORG, G], [ORG, H], [ORG, P], [ORG, S1], [ORG, S2], [OTHER, X]] as const) {
        await prisma.contact.create({ data: { id: m.contact, organizationId: orgId, fullName: `Üzv ${m.contact}`, phone: m.phone } })
        if (m.account) await prisma.loyaltyAccount.create({ data: { id: m.account, organizationId: orgId, contactId: m.contact, points: 300, lifetimePoints: 300 } })
      }
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("the till names what the customer paid: the server works the points out and keeps the amount", async () => {
    cashier()
    // A `points` beside the amount is not the cashier's to choose.
    const paid = await award({ contactId: A.contact, purchaseAmount: 120.5, points: 9999 })
    expect(paid).toMatchObject({ status: 200, body: { awarded: 120, points: 420, purchaseAmount: 120.5, purchaseCurrency: "AZN" } })
    expect(await account(A)).toMatchObject({ points: 420, lifetimePoints: 420 })
    const [row] = await movements(A)
    expect({ ...row, purchaseAmount: Number(row.purchaseAmount) }).toEqual({
      type: "earn", delta: 120, lifetimeDelta: 120, reason: "POS purchase", createdBy: CASHIER, purchaseAmount: 120.5, purchaseCurrency: "AZN",
    })

    // A customer who had no card yet gets one with the first purchase.
    const first = await award({ contactId: C.contact, purchaseAmount: 40 })
    expect(first).toMatchObject({ status: 200, body: { awarded: 40, points: 40 } })
    expect(await account(C)).toMatchObject({ points: 40, lifetimePoints: 40 })

    // The database itself: an amount belongs to an earn, with its currency.
    const acc = await account(A)
    await expect(bypass(() => prisma.loyaltyTransaction.create({
      data: { organizationId: ORG, loyaltyAccountId: acc.id, type: "redeem", delta: -5, purchaseAmount: 10, purchaseCurrency: "AZN" },
    }))).rejects.toThrow(/loyalty_transactions_purchase_check/)
    await expect(bypass(() => prisma.loyaltyTransaction.create({
      data: { organizationId: ORG, loyaltyAccountId: acc.id, type: "earn", delta: 5, lifetimeDelta: 5, purchaseAmount: 10 },
    }))).rejects.toThrow(/loyalty_transactions_purchase_check/)
  })

  it("points by hand: an administrator, with a reason — at the till and on the member's page", async () => {
    cashier()
    expect(await award({ contactId: A.contact, points: 500, reason: "hədiyyə" })).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    for (const [route, name] of [[earnRoute, "earn"], [redeemRoute, "redeem"]] as const) {
      const refused = await call(route.POST as never, "POST", `/api/v1/loyalty-accounts/${A.account}/${name}`, { points: 50, reason: "sınaq" }, { id: A.account! })
      expect(refused, name).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    }
    // …and the member's page is told not to draw the forms.
    expect((await call(accountRoute.GET as never, "GET", `/api/v1/loyalty-accounts/${A.account}`, undefined, { id: A.account! })).body.mayAdjust).toBe(false)
    expect(await account(A)).toMatchObject({ points: 420 })

    admin()
    expect((await call(accountRoute.GET as never, "GET", `/api/v1/loyalty-accounts/${A.account}`, undefined, { id: A.account! })).body.mayAdjust).toBe(true)
    expect(await award({ contactId: A.contact, points: 30 })).toMatchObject({ status: 400, body: { code: "REASON_REQUIRED" } })
    expect(await award({ contactId: A.contact, points: 30, reason: "kassa səhvi" })).toMatchObject({ status: 200, body: { awarded: 30, points: 450 } })
    const noReason = await call(earnRoute.POST as never, "POST", `/api/v1/loyalty-accounts/${A.account}/earn`, { points: 10, reason: "  " }, { id: A.account! })
    expect(noReason).toMatchObject({ status: 400, body: { code: "REASON_REQUIRED" } })
    expect((await call(earnRoute.POST as never, "POST", `/api/v1/loyalty-accounts/${A.account}/earn`, { points: 10, reason: "bonus" }, { id: A.account! })).status).toBe(200)
    expect((await call(redeemRoute.POST as never, "POST", `/api/v1/loyalty-accounts/${A.account}/redeem`, { points: 60, reason: "səhv yazılıb" }, { id: A.account! })).status).toBe(200)
    expect(await account(A)).toMatchObject({ points: 400 })
    const byHand = (await movements(A)).slice(1)
    expect(byHand.map((row: { reason: string; createdBy: string }) => [row.reason, row.createdBy])).toEqual([
      ["kassa səhvi", ADMIN], ["bonus", ADMIN], ["səhv yazılıb", ADMIN],
    ])
    expect(byHand.every((row: { purchaseAmount: unknown }) => row.purchaseAmount === null)).toBe(true)
  })

  it("a card is credited by the staff five times in 24 hours — also with two tills at once", async () => {
    cashier()
    // An automatic earn (an invoice paid) is not the staff's doing and does not count.
    await bypass(() => prisma.loyaltyTransaction.create({
      data: { organizationId: ORG, loyaltyAccountId: D.account!, type: "earn", delta: 1, lifetimeDelta: 1, referenceId: "invoice:1", createdBy: ADMIN },
    }))
    for (let n = 1; n <= 5; n++) expect((await award({ contactId: D.contact, purchaseAmount: 10 })).status, `award ${n}`).toBe(200)
    const sixth = await award({ contactId: D.contact, purchaseAmount: 10 })
    expect(sixth).toMatchObject({ status: 403, body: { code: "AWARD_LIMIT", awardsToday: 5, awardLimit: 5 } })
    expect(await account(D)).toMatchObject({ points: 350 })
    expect((await till(D.contact)).body.guard).toMatchObject({ awardsToday: 5, awardLimit: 5, awardAllowed: false })

    // Yesterday's credits do not count today.
    await bypass(() => prisma.loyaltyTransaction.updateMany({
      where: { loyaltyAccountId: D.account!, purchaseAmount: { not: null } },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    }))
    expect((await award({ contactId: D.contact, purchaseAmount: 10 })).status).toBe(200)

    // An administrator is not limited.
    for (let n = 1; n <= 4; n++) await award({ contactId: D.contact, purchaseAmount: 10 })
    expect((await award({ contactId: D.contact, purchaseAmount: 10 })).status).toBe(403)
    admin()
    expect((await award({ contactId: D.contact, purchaseAmount: 10 })).status).toBe(200)
    expect((await till(D.contact)).body.guard.awardAllowed).toBe(true)

    // Two tills at the last allowed credit: one of them takes it.
    cashier()
    for (let n = 1; n <= 4; n++) await award({ contactId: E.contact, purchaseAmount: 10 })
    const both = await Promise.all([award({ contactId: E.contact, purchaseAmount: 10 }), award({ contactId: E.contact, purchaseAmount: 10 })])
    expect(both.map((result) => result.status).sort()).toEqual([200, 403])
    expect(await account(E)).toMatchObject({ points: 350 })
  })

  it("the till's view: what the customer can be handed, and what the protection asks for", async () => {
    // A reader (Support) sees the till's view but cannot ask for a code or hand anything over. Sales works the
    // till since 2026-12-07 («Касса делает всё»): see loyalty-till-purchase-postgres.test.ts.
    as(ORG, SUPPORT, "support")
    expect((await till(A.contact)).status).toBe(200)
    expect(await askCode({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })
    expect(await issue({ contactId: A.contact, rewardId: KOFE, withoutCode: true })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })
    expect(await award({ contactId: A.contact, purchaseAmount: 10 })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })

    cashier()
    const view = await till(A.contact)
    expect(view.status).toBe(200)
    expect(view.body.points).toBe(400)
    expect(view.body.rewards).toEqual([
      { id: FINCAN, name: "Fincan", description: null, pointsCost: 50, affordable: true, missing: 0, soldOut: false },
      { id: KOFE, name: "Pulsuz kofe", description: null, pointsCost: 100, affordable: true, missing: 0, soldOut: false },
      { id: DESERT, name: "Desert", description: null, pointsCost: 250, affordable: true, missing: 0, soldOut: false },
    ])
    expect(view.body.waiting).toEqual([])
    // The number is masked: the cashier needs to say «the code went to …47», not to read the number out.
    expect(view.body.guard).toMatchObject({ rewardCode: true, phone: "+994 50 ••• •• 67", codeAvailable: true, admin: false })
    expect(JSON.stringify(view.body)).not.toContain("1234567")

    // A customer with fewer points is told how many are missing; one without a card has nothing to spend.
    const newcomer = await till(C.contact)
    expect(newcomer.body.points).toBe(40)
    expect(newcomer.body.rewards.map((row: { missing: number }) => row.missing)).toEqual([10, 60, 210])
    expect((await till(B.contact)).body.guard.phone).toBeNull()
  })

  it("a reward is handed over with the code sent to the customer's WhatsApp — and only with it", async () => {
    cashier()
    // Without a code the cashier gets nothing, whatever the request says.
    expect(await issue({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 400, body: { code: "CODE_REQUIRED" } })
    expect(await issue({ contactId: A.contact, rewardId: KOFE, code: "123456" })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    expect(await issue({ contactId: A.contact, rewardId: KOFE, withoutCode: true })).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    expect(await redemptions(A)).toEqual([])

    const asked = await askCode({ contactId: A.contact, rewardId: KOFE })
    expect(asked).toMatchObject({ status: 200, body: { sentTo: "+994 50 ••• •• 67", expiresInSeconds: 300, resendInSeconds: 60 } })
    // It went to the customer's own number, from LeadDrive's number — and the answer to the cashier does not carry it.
    expect(sentTo(A)).toEqual([{ phoneNumberId: SENDER_NUMBER, to: "994501234567", template: "leaddrive_login_code", code: expect.stringMatching(/^\d{6}$/) }])
    const code = codeFor(A)
    expect(JSON.stringify(asked.body)).not.toContain(code)
    // Only a hash is kept.
    const stored = await codeRow(A)
    expect(stored).toMatchObject({ target: `reward:${KOFE}`, codeAttempts: 0, requestedBy: CASHIER })
    expect(stored.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(stored)).not.toContain(code)

    // A wrong code costs a try and hands nothing over.
    expect(await issue({ contactId: A.contact, rewardId: KOFE, code: wrongOf(code) })).toMatchObject({ status: 422, body: { code: "CODE_WRONG", attemptsLeft: 4 } })
    // The code confirms the reward it was asked for, not a dearer one.
    expect(await issue({ contactId: A.contact, rewardId: DESERT, code })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    expect(await account(A)).toMatchObject({ points: 400 })
    expect(await redemptions(A)).toEqual([])

    const handed = await issue({ contactId: A.contact, rewardId: KOFE, code })
    expect(handed).toMatchObject({ status: 200, body: { reward: { name: "Pulsuz kofe", pointsSpent: 100 }, points: 300, confirmation: "code" } })
    expect(await account(A)).toMatchObject({ points: 300, lifetimePoints: 460 }) // lifetime is not spent
    const [claim] = await redemptions(A)
    expect(claim).toMatchObject({ loyaltyRewardId: KOFE, status: "fulfilled", origin: "till", pointsSpent: 100, issuedBy: CASHIER, confirmation: "code" })
    expect(claim.issuedAt).toBeInstanceOf(Date)
    expect((await movements(A)).at(-1)).toMatchObject({ type: "redeem", delta: -100, lifetimeDelta: 0, reason: "Redeemed: Pulsuz kofe", createdBy: CASHIER })

    // The code worked once.
    expect(await issue({ contactId: A.contact, rewardId: KOFE, code })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    expect(await redemptions(A)).toHaveLength(1)
    expect(await account(A)).toMatchObject({ points: 300 })
  })

  it("five wrong tries spend a code, five minutes kill it, and a member is written to once a minute, five times an hour", async () => {
    cashier()
    expect((await askCode({ contactId: F.contact, rewardId: KOFE })).status).toBe(200)
    // A second tap, another till: no second message inside a minute.
    const again = await askCode({ contactId: F.contact, rewardId: KOFE })
    expect(again).toMatchObject({ status: 429, body: { code: "CODE_TOO_SOON", sentTo: "+994 55 ••• •• 66" } })
    expect(again.body.retryAfterSeconds).toBeGreaterThan(0)
    expect(sentTo(F)).toHaveLength(1)

    const first = codeFor(F)
    for (let left = 4; left >= 0; left--) {
      expect(await issue({ contactId: F.contact, rewardId: KOFE, code: wrongOf(first) })).toMatchObject({ status: 422, body: { code: "CODE_WRONG", attemptsLeft: left } })
    }
    // The right code after five wrong ones is too late.
    expect(await issue({ contactId: F.contact, rewardId: KOFE, code: first })).toMatchObject({ status: 422, body: { code: "CODE_LOCKED" } })
    expect(await redemptions(F)).toEqual([])

    // A new code: the old one is dead, the tries start over.
    await aMinuteLater(F)
    expect((await askCode({ contactId: F.contact, rewardId: KOFE })).status).toBe(200)
    const second = codeFor(F)
    expect((await codeRow(F)).codeAttempts).toBe(0)
    if (second !== first) expect((await issue({ contactId: F.contact, rewardId: KOFE, code: first })).body.code).toBe("CODE_WRONG")

    // Five minutes later it is dead.
    await bypass(() => prisma.loyaltyTillCode.updateMany({ where: { loyaltyAccountId: F.account! }, data: { codeExpiresAt: new Date(Date.now() - 1000) } }))
    expect(await issue({ contactId: F.contact, rewardId: KOFE, code: second })).toMatchObject({ status: 422, body: { code: "CODE_EXPIRED" } })

    // Five an hour, whoever asks.
    for (let n = 3; n <= 5; n++) {
      await aMinuteLater(F)
      expect((await askCode({ contactId: F.contact, rewardId: KOFE })).status, `code ${n}`).toBe(200)
    }
    await aMinuteLater(F)
    admin()
    expect(await askCode({ contactId: F.contact, rewardId: KOFE })).toMatchObject({ status: 429, body: { code: "CODE_TOO_MANY" } })
    expect(sentTo(F)).toHaveLength(5)
    expect(await account(F)).toMatchObject({ points: 300 })
    expect(await redemptions(F)).toEqual([])
  })

  it("two taps with the right code hand over one reward", async () => {
    cashier()
    expect((await askCode({ contactId: G.contact, rewardId: KOFE })).status).toBe(200)
    const code = codeFor(G)
    const both = await Promise.all([
      issue({ contactId: G.contact, rewardId: KOFE, code }),
      issue({ contactId: G.contact, rewardId: KOFE, code }),
    ])
    expect(both.map((result) => result.status).sort()).toEqual([200, 422])
    expect(both.find((result) => result.status === 422)!.body.code).toBe("CODE_NONE")
    expect(await redemptions(G)).toHaveLength(1)
    expect(await account(G)).toMatchObject({ points: 200 })
    expect((await movements(G)).filter((row: { type: string }) => row.type === "redeem")).toHaveLength(1)
  })

  it("no code can reach the customer: the cashier is refused, an administrator hands over and the record says so", async () => {
    cashier()
    // No number on the card.
    expect(await askCode({ contactId: B.contact, rewardId: KOFE })).toMatchObject({ status: 422, body: { code: "NO_PHONE" } })
    expect(await issue({ contactId: B.contact, rewardId: KOFE, withoutCode: true })).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    expect(await redemptions(B)).toEqual([])

    // The number has no WhatsApp: the code that never left does not stay valid.
    meta.notOnWhatsApp.add(H.phone!.replace(/\D/g, ""))
    expect(await askCode({ contactId: H.contact, rewardId: KOFE })).toMatchObject({ status: 502, body: { code: "CODE_NOT_SENT", noWhatsApp: true } })
    expect(await codeRow(H)).toMatchObject({ codeHash: null, codeExpiresAt: null, target: null })
    // …and the number is not written to again inside the minute.
    expect((await askCode({ contactId: H.contact, rewardId: KOFE })).status).toBe(429)

    // No sender on this host at all.
    const sender = process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID
    delete process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID
    try {
      expect((await till(A.contact)).body.guard.codeAvailable).toBe(false)
      expect(await askCode({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 503, body: { code: "CODE_UNAVAILABLE" } })
    } finally {
      process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = sender
    }

    admin()
    const handed = await issue({ contactId: B.contact, rewardId: KOFE, withoutCode: true })
    expect(handed).toMatchObject({ status: 200, body: { points: 200, confirmation: "admin" } })
    expect((await redemptions(B))[0]).toMatchObject({ status: "fulfilled", origin: "till", issuedBy: ADMIN, confirmation: "admin" })
    expect(sentTo(H)).toEqual([])
  })

  it("the company's switch: only an administrator turns the code off, and a hand-over without it is recorded as such", async () => {
    cashier()
    expect((await call(settingsRoute.GET as never, "GET", "/api/v1/loyalty-accounts/till/settings")).body.data).toMatchObject({ rewardCode: true, mayChange: false, codeAvailable: true })
    expect(await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { rewardCode: false })).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })

    admin()
    expect((await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { rewardCode: "no" })).status).toBe(400)
    const off = await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { rewardCode: false })
    expect(off).toMatchObject({ status: 200, body: { data: { rewardCode: false, mayChange: true } } })
    // Set in place: the company's other settings are where they were.
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    expect(stored.settings).toEqual({ language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" }, loyaltyGuard: { rewardCode: false } })
    // …and the other company's switch did not move.
    as(OTHER, OUTSIDER, "admin")
    expect((await call(settingsRoute.GET as never, "GET", "/api/v1/loyalty-accounts/till/settings")).body.data.rewardCode).toBe(true)

    cashier()
    expect((await till(A.contact)).body.guard.rewardCode).toBe(false)
    expect(await askCode({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 409, body: { code: "CODE_NOT_REQUIRED" } })
    const before = meta.sent.length
    expect(await issue({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 200, body: { points: 200, confirmation: "off" } })
    expect((await redemptions(A)).at(-1)).toMatchObject({ issuedBy: CASHIER, confirmation: "off" })
    expect(meta.sent).toHaveLength(before)

    admin()
    expect((await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { rewardCode: true })).body.data.rewardCode).toBe(true)
    cashier()
    expect(await issue({ contactId: A.contact, rewardId: KOFE })).toMatchObject({ status: 400, body: { code: "CODE_REQUIRED" } })
  })

  it("a reward claimed in the portal waits for the till, is handed over without spending twice, and can be cancelled once", async () => {
    const claimed = await claimInPortal(P, KOFE)
    expect(claimed).toMatchObject({ status: 200, body: { status: "pending", remainingPoints: 200 } })
    const second = await claimInPortal(P, KOFE)
    expect(second.status).toBe(200)
    expect(await account(P)).toMatchObject({ points: 100, lifetimePoints: 300 })
    const [one, two] = await redemptions(P)
    expect(one).toMatchObject({ status: "pending", origin: "portal", issuedBy: null, issuedAt: null, confirmation: null })

    // The member sees what waits for them.
    const mine = await (await portalLoyalty.GET()).json()
    expect(mine.data.waiting.map((row: { id: string; name: string; pointsSpent: number }) => [row.id, row.name, row.pointsSpent])).toEqual([
      [one.id, "Pulsuz kofe", 100], [two.id, "Pulsuz kofe", 100],
    ])

    cashier()
    const view = await till(P.contact)
    expect(view.body.waiting.map((row: { id: string; rewardName: string }) => [row.id, row.rewardName])).toEqual([[one.id, "Pulsuz kofe"], [two.id, "Pulsuz kofe"]])
    // The hand-over still needs the customer's code: somebody naming their number does not get their reward.
    expect(await issue({ contactId: P.contact, redemptionId: one.id })).toMatchObject({ status: 400, body: { code: "CODE_REQUIRED" } })
    expect((await askCode({ contactId: P.contact, redemptionId: one.id })).status).toBe(200)
    const code = codeFor(P)
    // The code for one claim does not hand over the other.
    expect(await issue({ contactId: P.contact, redemptionId: two.id, code })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    const handed = await issue({ contactId: P.contact, redemptionId: one.id, code })
    expect(handed).toMatchObject({ status: 200, body: { reward: { name: "Pulsuz kofe", pointsSpent: 100 }, points: 100, confirmation: "code" } })
    // The points were spent when it was claimed — not again now.
    expect(await account(P)).toMatchObject({ points: 100 })
    expect((await movements(P)).filter((row: { type: string }) => row.type === "redeem")).toHaveLength(2)
    expect((await redemptions(P))[0]).toMatchObject({ status: "fulfilled", origin: "portal", issuedBy: CASHIER, confirmation: "code" })
    // Handed over once.
    await aMinuteLater(P)
    expect(await askCode({ contactId: P.contact, redemptionId: one.id })).toMatchObject({ status: 409, body: { code: "NOT_WAITING" } })

    // The claim nobody came for: an administrator cancels it and the points go back — once.
    expect(await cancel(two.id)).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    admin()
    const cancelled = await Promise.all([cancel(two.id), cancel(two.id)])
    expect(cancelled.map((result) => result.status).sort()).toEqual([200, 409])
    expect(cancelled.find((result) => result.status === 200)!.body).toMatchObject({ points: 200, returned: 100 })
    expect(await account(P)).toMatchObject({ points: 200, lifetimePoints: 300 }) // the lifetime total does not grow
    expect((await redemptions(P))[1]).toMatchObject({ status: "cancelled", cancelledBy: ADMIN, issuedBy: null })
    expect((await movements(P)).at(-1)).toMatchObject({ type: "adjustment_credit", delta: 100, lifetimeDelta: 0, reason: "Reward cancelled: Pulsuz kofe", createdBy: ADMIN })
    expect((await till(P.contact)).body.waiting).toEqual([])
    // A cancelled claim cannot be handed over.
    expect(await issue({ contactId: P.contact, redemptionId: two.id, withoutCode: true })).toMatchObject({ status: 409, body: { code: "NOT_WAITING" } })
  })

  it("a reward's stock holds under two claims at once, and a cancelled claim gives its place back", async () => {
    admin()
    const both = await Promise.all([
      issue({ contactId: S1.contact, rewardId: FINCAN, withoutCode: true }),
      claimInPortal(S2, FINCAN),
    ])
    expect(both.map((result) => result.status).sort()).toEqual([200, expect.any(Number)])
    expect(both.filter((result) => result.status === 200)).toHaveLength(1)
    const [tillSide, portalSide] = both
    if (tillSide.status !== 200) expect(tillSide.body.code).toBe("SOLD_OUT")
    if (portalSide.status !== 200) expect(portalSide.body.error).toBe("out_of_stock")
    expect((await account(S1)).points + (await account(S2)).points).toBe(550) // one of them paid 50
    expect((await till(A.contact)).body.rewards.find((row: { id: string }) => row.id === FINCAN).soldOut).toBe(true)

    // Whoever got it by the portal: cancel it, and the cup is back on the shelf.
    if (portalSide.status === 200) {
      expect((await cancel(portalSide.body.redemptionId)).status).toBe(200)
      expect((await till(A.contact)).body.rewards.find((row: { id: string }) => row.id === FINCAN).soldOut).toBe(false)
    }
  })

  it("another organization sees and does none of this", async () => {
    as(OTHER, OUTSIDER, "admin")
    expect((await till(A.contact)).status).toBe(404)
    expect((await award({ contactId: A.contact, purchaseAmount: 50 })).status).toBe(404)
    expect((await askCode({ contactId: A.contact, rewardId: KOFE })).status).toBe(404)
    expect((await issue({ contactId: A.contact, rewardId: KOFE, withoutCode: true })).status).toBe(409) // no such member here
    // Their own member, our reward: not theirs to hand over.
    expect(await issue({ contactId: X.contact, rewardId: KOFE, withoutCode: true })).toMatchObject({ status: 409, body: { code: "REWARD_GONE" } })
    expect(await account(X)).toMatchObject({ points: 300 })
    // Our waiting claim is not theirs to hand over or cancel.
    const waiting = await claimInPortal(P, KOFE)
    expect(waiting.status).toBe(200)
    expect((await cancel(waiting.body.redemptionId)).status).toBe(404)
    expect(await issue({ contactId: X.contact, redemptionId: waiting.body.redemptionId, withoutCode: true })).toMatchObject({ status: 409, body: { code: "NOT_WAITING" } })
    expect((await redemptions(P)).at(-1)).toMatchObject({ status: "pending" })
    // Their own till works, with their own rule and reward.
    expect(await award({ contactId: X.contact, purchaseAmount: 25 })).toMatchObject({ status: 200, body: { awarded: 25, points: 325 } })
    expect(await issue({ contactId: X.contact, rewardId: OTHER_REWARD, withoutCode: true })).toMatchObject({ status: 200, body: { points: 315, confirmation: "admin" } })
    expect(await account(A)).toMatchObject({ points: 200 })
  })

  it("«Как идёт программа» counts what the till did — and only this company's", async () => {
    as(ORG, SALES, "sales")
    const read = await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary?days=30")
    expect(read.status).toBe(200)
    const data = read.body.data

    // Counted again here, straight from the tables, as the definition says.
    const truth = await bypass(async () => {
      const since = new Date(Date.now() - 30 * 86_400_000)
      const staffEarns = await prisma.loyaltyTransaction.findMany({
        where: { organizationId: ORG, type: "earn", referenceId: null, createdBy: { not: null }, createdAt: { gte: since } },
        select: { loyaltyAccountId: true, purchaseAmount: true, purchaseCurrency: true },
      })
      return {
        members: await prisma.loyaltyAccount.count({ where: { organizationId: ORG } }),
        came: new Set(staffEarns.map((row: { loyaltyAccountId: string }) => row.loyaltyAccountId)).size,
        azn: staffEarns.reduce((sum: number, row: { purchaseAmount: unknown; purchaseCurrency: string | null }) => sum + (row.purchaseCurrency === "AZN" ? Number(row.purchaseAmount ?? 0) : 0), 0),
        purchases: staffEarns.filter((row: { purchaseAmount: unknown }) => row.purchaseAmount !== null).length,
        given: await prisma.loyaltyRedemption.count({ where: { organizationId: ORG, status: "fulfilled" } }),
        withoutCode: await prisma.loyaltyRedemption.count({ where: { organizationId: ORG, status: "fulfilled", confirmation: "admin" } }),
        waiting: await prisma.loyaltyRedemption.count({ where: { organizationId: ORG, status: "pending" } }),
      }
    })
    expect(truth.came).toBeGreaterThan(3)
    expect(data.members.total).toBe(truth.members)
    expect(data.came.now).toBe(truth.came)
    expect(data.sales.now).toEqual([{ currency: "AZN", amount: Math.round(truth.azn * 100) / 100, purchases: truth.purchases }])
    expect(data.rewards).toMatchObject({ now: truth.given, withoutCode: truth.withoutCode })
    expect(data.todo.waiting).toBe(truth.waiting)
    // A card the staff credited five times today deserves a look, with who did it by name.
    expect(data.busyCards.length).toBeGreaterThan(0)
    expect(data.busyCards[0].credits).toBeGreaterThanOrEqual(5)
    expect(data.busyCards[0].by.every((name: string) => ["Leyla", "Rəşad"].includes(name))).toBe(true)
    // Events in words: members by name, the staff by name, a hand-over says how.
    expect(data.events.length).toBeGreaterThan(5)
    expect(data.events.every((event: { member: { name: string } }) => event.member.name.startsWith("Üzv"))).toBe(true)
    expect(data.events.some((event: { kind: string; confirmation: string | null }) => event.kind === "reward" && ["code", "admin", "off", "portal"].includes(event.confirmation ?? ""))).toBe(true)
    // Nothing of the other company: its member, its purchase of 25, its reward.
    expect(JSON.stringify(data)).not.toContain(X.contact)
    expect(JSON.stringify(data)).not.toContain(X.account)
  })

  it("the database refuses a hand-over that does not say who and how, and a live code that confirms nothing", async () => {
    const base = { organizationId: ORG, contactId: A.contact, loyaltyRewardId: KOFE, pointsSpent: 100 }
    const create = (data: Record<string, unknown>) => bypass(() => prisma.loyaltyRedemption.create({ data: { ...base, ...data } as never }))
    await expect(create({ status: "fulfilled", issuedAt: new Date(), issuedBy: CASHIER })).rejects.toThrow(/loyalty_redemptions_issue_check/)
    await expect(create({ status: "pending", issuedAt: new Date(), issuedBy: CASHIER, confirmation: "code" })).rejects.toThrow(/loyalty_redemptions_issue_check/)
    await expect(create({ status: "fulfilled", issuedAt: new Date(), issuedBy: CASHIER, confirmation: "magic" })).rejects.toThrow(/loyalty_redemptions_confirmation_check/)
    await expect(create({ status: "fulfilled", origin: "street" })).rejects.toThrow(/loyalty_redemptions_origin_check/)
    await expect(create({ status: "pending", cancelledAt: new Date(), cancelledBy: ADMIN })).rejects.toThrow(/loyalty_redemptions_cancel_check/)
    await expect(bypass(() => prisma.loyaltyTillCode.updateMany({
      where: { loyaltyAccountId: A.account! },
      data: { codeHash: "x".repeat(64), target: null, codeExpiresAt: new Date() },
    }))).rejects.toThrow(/loyalty_till_codes_live_check/)
    // One code row per member.
    await expect(bypass(() => prisma.loyaltyTillCode.create({ data: { organizationId: ORG, loyaltyAccountId: A.account! } }))).rejects.toThrow(/Unique constraint/)
  })
})

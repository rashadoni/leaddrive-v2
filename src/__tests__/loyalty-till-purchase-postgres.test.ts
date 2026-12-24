/**
 * A purchase at the loyalty till on a real Postgres (owner 2026-12-07, mockup «Касса делает всё» — «Давай»),
 * connected as an application role without BYPASSRLS, the tables under the standard tenant policy and both
 * migrations' CHECKs. Meta is stood in for at `fetch` (the code the customer receives is read from what Meta would
 * get); the browser session is stubbed. Everything on our side is real — the quote, the purchase, the code, the
 * cancel, the operations list, the rate setting, the customer search and the program panel.
 *
 *  - The cashier names the bill; the server takes the promo code off it, lets points pay part at the company's rate,
 *    and credits points for what the customer actually paid. Without a rate, points do not pay at the till.
 *  - Paying with points spends the customer's points: confirmed by the code sent to the customer's WhatsApp (a code
 *    for 200 points pays 200, nothing else), an administrator without it.
 *  - One purchase per request key: a second tap, two taps at once, a retry — one purchase, one credit.
 *  - The Sales role works the till; Support reads it. The rate is set by whoever writes loyalty.
 *  - Cancelled within 30 minutes by its cashier or an administrator: the points go back, the earned ones go out, the
 *    promo code's use is given back; not when the customer already spent what it earned. A cancelled purchase is no
 *    visit and no sale on the program panel.
 *  - Someone the company hides customers' phones from finds a customer by the card, not by the number.
 *  - Another organization sees and does none of this; the database refuses a purchase whose money does not add up.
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
  process.env.NEXTAUTH_SECRET = "loyalty-till-purchase-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-leaddrive"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "pn-leaddrive"
  const admin = process.env.LOYALTY_TILL_TEST_DATABASE_URL
  if (!admin) return null
  const name = `loyalty_till_buy_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-till-purchase-fixture-only"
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

const meta = vi.hoisted(() => ({ sent: [] as Array<{ phoneNumberId: string; to: string; template: string; code: string }> }))

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  if (url.host !== "graph.facebook.com") throw new Error(`unexpected fetch ${url.host}`)
  const parts = url.pathname.split("/").filter(Boolean)
  if (parts[2] !== "messages") throw new Error(`unexpected Graph call ${url.pathname}`)
  const body = JSON.parse(String(init?.body)) as {
    to: string
    template: { name: string; components: Array<{ type: string; parameters: Array<{ text: string }> }> }
  }
  meta.sent.push({
    phoneNumberId: parts[1],
    to: body.to,
    template: body.template.name,
    code: body.template.components.find((component) => component.type === "body")!.parameters[0].text,
  })
  return new Response(JSON.stringify({ messages: [{ id: `wamid.${meta.sent.length}` }] }), { status: 200, headers: { "content-type": "application/json" } })
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATIONS = {
  "20270125090000_loyalty_till_guard": { tables: "loyalty_transactions|loyalty_redemptions|loyalty_till_codes", count: 7 },
  "20270127090000_loyalty_till_purchase": { tables: "loyalty_till_purchases", count: 4 },
} as const
const RLS_TABLES = [
  "contacts", "channel_configs", "loyalty_accounts", "loyalty_transactions", "loyalty_tiers", "loyalty_earn_rules",
  "loyalty_rewards", "loyalty_redemptions", "loyalty_till_codes", "loyalty_till_purchases", "promo_codes",
  "promo_code_redemptions", "field_permissions",
]

const ORG = "org-kofe"
const OTHER = "org-other"
const ADMIN = "user-kofe-admin"
const MANAGER = "user-kofe-manager"
const SALES = "user-kofe-sales"
const SALES2 = "user-kofe-sales-2"
const SUPPORT = "user-kofe-support"
const OUTSIDER = "user-other-admin"

type Member = { contact: string; account: string | null; phone: string | null; points: number }
const A: Member = { contact: "ct-aynur7Q4KD2XA", account: "acc-a", phone: "+994501234567", points: 300 }
const B: Member = { contact: "ct-b", account: "acc-b", phone: "+994551112233", points: 300 }
const N: Member = { contact: "ct-n", account: null, phone: "+994552223344", points: 0 }
const Q: Member = { contact: "ct-q", account: "acc-q", phone: "+994553334455", points: 0 }
const L: Member = { contact: "ct-l", account: "acc-l", phone: "+994554445566", points: 0 }
const X: Member = { contact: "ct-x", account: "acc-x", phone: "+994701234567", points: 300 }

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-till-buy-schema-")), "schema.prisma")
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
/** The migrations' CHECKs, as ALTERs on top of `db push`, which knows none of them. */
function migrationChecks(): string[] {
  const checks: string[] = []
  for (const [migration, { tables, count }] of Object.entries(MIGRATIONS)) {
    const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
    let found = 0
    for (const match of text.matchAll(new RegExp(`CONSTRAINT "((${tables})_\\w+_check)"\\s+CHECK \\(`, "g"))) {
      let depth = 0
      let end = match.index! + match[0].length - 1
      for (; end < text.length; end++) {
        if (text[end] === "(") depth++
        else if (text[end] === ")" && --depth === 0) break
      }
      checks.push(`ALTER TABLE "${match[2]}" ADD CONSTRAINT "${match[1]}" CHECK ${text.slice(match.index! + match[0].length - 1, end + 1)}`)
      found++
    }
    if (found !== count) throw new Error(`expected ${count} CHECKs in ${migration}, found ${found}`)
  }
  return checks
}

;(scratch ? describe : describe.skip)("a purchase at the loyalty till on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let quoteRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/quote/route")
  let purchaseRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/purchase/route")
  let cancelRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/purchase/[id]/cancel/route")
  let operationsRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/operations/route")
  let codeRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/code/route")
  let settingsRoute!: typeof import("@/app/api/v1/loyalty-accounts/till/settings/route")
  let resolveRoute!: typeof import("@/app/api/v1/loyalty-accounts/resolve/route")
  let redeemRoute!: typeof import("@/app/api/v1/loyalty-accounts/[id]/redeem/route")
  let summaryRoute!: typeof import("@/app/api/v1/loyalty-overview/summary/route")
  let overviewRoute!: typeof import("@/app/api/v1/loyalty-overview/route")
  let createdDb = false
  let createdRole = false
  let keys = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@kofe.test`, name: userId, principalType: "session" }
  }
  const call = async (handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, body?: unknown, params?: Record<string, string>) => {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await handler(req, { params: Promise.resolve(params ?? {}) } as never)
    return { status: res.status, body: await res.json() }
  }
  const key = () => `till-key-${++keys}-${Date.now()}`
  const quote = (body: unknown) => call(quoteRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/quote", body)
  const buy = (body: Record<string, unknown>) => call(purchaseRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/purchase", { requestKey: key(), ...body })
  const undo = (id: string) => call(cancelRoute.POST as never, "POST", `/api/v1/loyalty-accounts/till/purchase/${id}/cancel`, undefined, { id })
  const operations = (days = 1) => call(operationsRoute.GET as never, "GET", `/api/v1/loyalty-accounts/till/operations?days=${days}`)
  const askCode = (body: unknown) => call(codeRoute.POST as never, "POST", "/api/v1/loyalty-accounts/till/code", body)
  const setRate = (pointValue: unknown) => call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { pointValue })
  const find = (code: string) => call(resolveRoute.POST as never, "POST", "/api/v1/loyalty-accounts/resolve", { code })

  const account = (member: Member) =>
    bypass(() => prisma.loyaltyAccount.findFirst({ where: { contactId: member.contact }, select: { id: true, points: true, lifetimePoints: true } }))
  const movements = (member: Member) =>
    bypass(async () => {
      const row = await prisma.loyaltyAccount.findFirst({ where: { contactId: member.contact }, select: { id: true } })
      const rows = await prisma.loyaltyTransaction.findMany({
        where: { loyaltyAccountId: row!.id },
        orderBy: { createdAt: "asc" },
        select: { type: true, delta: true, lifetimeDelta: true, reason: true, createdBy: true, purchaseAmount: true, purchaseCurrency: true },
      })
      // Rows written in one transaction can share a timestamp: their order is by type, not by time.
      return rows
        .map((one: { purchaseAmount: unknown }) => ({ ...one, purchaseAmount: one.purchaseAmount === null ? null : Number(one.purchaseAmount) }))
    })
  const byType = <T extends { type: string }>(rows: T[]) => [...rows].sort((a, b) => a.type.localeCompare(b.type))
  const purchaseRow = (id: string) => bypass(() => prisma.loyaltyTillPurchase.findFirst({ where: { id } }))
  const promoUses = (member: Member) =>
    bypass(() => prisma.promoCodeRedemption.findMany({ where: { contactId: member.contact }, select: { referenceType: true, referenceId: true, discountApplied: true } }))
  const codeFor = (member: Member) => meta.sent.filter((row) => row.to === member.phone!.replace(/\D/g, "")).at(-1)!.code

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-till-purchase-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(fakeMeta))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    quoteRoute = await import("@/app/api/v1/loyalty-accounts/till/quote/route")
    purchaseRoute = await import("@/app/api/v1/loyalty-accounts/till/purchase/route")
    cancelRoute = await import("@/app/api/v1/loyalty-accounts/till/purchase/[id]/cancel/route")
    operationsRoute = await import("@/app/api/v1/loyalty-accounts/till/operations/route")
    codeRoute = await import("@/app/api/v1/loyalty-accounts/till/code/route")
    settingsRoute = await import("@/app/api/v1/loyalty-accounts/till/settings/route")
    resolveRoute = await import("@/app/api/v1/loyalty-accounts/resolve/route")
    redeemRoute = await import("@/app/api/v1/loyalty-accounts/[id]/redeem/route")
    summaryRoute = await import("@/app/api/v1/loyalty-overview/summary/route")
    overviewRoute = await import("@/app/api/v1/loyalty-overview/route")

    await bypass(async () => {
      const settings = { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } }
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, settings } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər Kafe", slug: OTHER, settings } })
      await prisma.organization.create({ data: { id: SENDER_ORG, name: "LeadDrive", slug: SENDER_ORG, settings: {} } })
      for (const [id, orgId, name, role] of [
        [ADMIN, ORG, "Rəşad", "admin"],
        [MANAGER, ORG, "Leyla", "manager"],
        [SALES, ORG, "Aynur", "sales"],
        [SALES2, ORG, "Kamran", "sales"],
        [SUPPORT, ORG, "Dəstək", "support"],
        [OUTSIDER, OTHER, "Digər", "admin"],
      ] as const) {
        await prisma.user.create({ data: { id, organizationId: orgId, email: `${id}@kofe.test`, name, passwordHash: "x", role } })
      }
      await prisma.channelConfig.create({
        data: { id: "cc-leaddrive", organizationId: SENDER_ORG, channelType: "whatsapp", configName: "Lead Drive CRM", isActive: true, accessToken: "leaddrive-token", phoneNumberId: SENDER_NUMBER, businessAccountId: "waba-leaddrive" },
      })
      for (const orgId of [ORG, OTHER]) {
        await prisma.loyaltyEarnRule.create({ data: { organizationId: orgId, name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, isActive: true } })
      }
      // KOFE10: ten percent, once per customer.
      await prisma.promoCode.create({ data: { id: "promo-kofe10", organizationId: ORG, code: "KOFE10", discountType: "percentage", discountValue: 10, perCustomerLimit: 1 } })
      await prisma.promoCode.create({ data: { id: "promo-other", organizationId: OTHER, code: "OTHER5", discountType: "percentage", discountValue: 5 } })
      for (const [orgId, m] of [[ORG, A], [ORG, B], [ORG, N], [ORG, Q], [ORG, L], [OTHER, X]] as const) {
        await prisma.contact.create({ data: { id: m.contact, organizationId: orgId, fullName: `Üzv ${m.contact}`, phone: m.phone } })
        if (m.account) await prisma.loyaltyAccount.create({ data: { id: m.account, organizationId: orgId, contactId: m.contact, points: m.points, lifetimePoints: m.points } })
      }
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("the rate «1 балл = 0,01 ₼» is set by whoever writes loyalty; without it points do not pay at the till", async () => {
    as(ORG, SALES, "sales")
    expect((await quote({ contactId: A.contact, amount: 10, pointsToSpend: 100 })).body).toMatchObject({ pointValue: null, pointsMax: 0, pointsProblem: "no_rate", pay: 10 })
    expect(await buy({ contactId: A.contact, amount: 10, pointsToSpend: 100, withoutCode: true })).toMatchObject({ status: 403 })
    // A cashier does not set the rate.
    expect((await setRate("0.01")).status).toBe(403)

    as(ORG, MANAGER, "manager")
    expect(await setRate("abc")).toMatchObject({ status: 400, body: { code: "BAD_RATE" } })
    expect(await setRate("0")).toMatchObject({ status: 400, body: { code: "BAD_RATE" } })
    // «0,01» as a person types it.
    expect(await setRate("0,01")).toMatchObject({ status: 200, body: { data: { pointValue: "0.01", currency: "AZN", mayChangeRate: true } } })
    const stored = await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))
    // The rest of the settings stay.
    expect(stored.settings).toMatchObject({ timezone: "Asia/Baku", loyaltyTill: { pointValue: "0.01" } })
    // The card's protection is still an administrator's.
    expect((await call(settingsRoute.PUT as never, "PUT", "/api/v1/loyalty-accounts/till/settings", { rewardCode: false })).status).toBe(403)
  })

  it("the quote: the promo code off the bill, points at the rate, points earned on what is paid — and nothing written", async () => {
    as(ORG, SALES, "sales")
    const seen = await quote({ contactId: A.contact, amount: 48.5, promoCode: " kofe10 ", pointsToSpend: 200 })
    expect(seen).toMatchObject({
      status: 200,
      body: {
        currency: "AZN", pointValue: "0.01", balance: 300, amount: 48.5,
        promo: { status: "ok", code: "KOFE10", discount: 4.85 },
        promoDiscount: 4.85, pointsMax: 300, pointsSpent: 200, pointsValue: 2, pay: 41.65,
        earn: { points: 41 }, pointsNeedCode: true,
      },
    })
    // More points than the balance: refused, not quietly made smaller.
    expect((await quote({ contactId: A.contact, amount: 48.5, pointsToSpend: 301 })).body).toMatchObject({ pointsProblem: "too_many", pointsSpent: 0, pay: 48.5 })
    // More than the bill: the most a purchase of 1 ₼ takes is 100 points.
    expect((await quote({ contactId: A.contact, amount: 1, pointsToSpend: 150 })).body).toMatchObject({ pointsMax: 100, pointsProblem: "too_many" })
    expect((await quote({ contactId: A.contact, amount: 48.5, promoCode: "YOXDUR" })).body.promo).toMatchObject({ status: "refused", reason: "not_found" })
    expect(await quote({ contactId: A.contact, amount: -3 })).toMatchObject({ status: 400, body: { code: "BAD_AMOUNT" } })

    // Support reads loyalty but does not work the till.
    as(ORG, SUPPORT, "support")
    expect(await quote({ contactId: A.contact, amount: 10 })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })
    expect(await buy({ contactId: A.contact, amount: 10 })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })
    expect(await askCode({ contactId: A.contact, pointsPayment: 100 })).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })

    expect(await account(A)).toMatchObject({ points: 300, lifetimePoints: 300 })
    expect(await bypass(() => prisma.loyaltyTillPurchase.count())).toBe(0)
    expect(await promoUses(A)).toEqual([])
  })

  it("paying with points takes the customer's code — the code for 200 points pays exactly 200", async () => {
    as(ORG, SALES, "sales")
    const bill = { contactId: A.contact, amount: 48.5, promoCode: "KOFE10", pointsToSpend: 200 }
    expect(await buy(bill)).toMatchObject({ status: 400, body: { code: "CODE_REQUIRED" } })
    expect(await buy({ ...bill, withoutCode: true })).toMatchObject({ status: 403, body: { code: "ADMIN_ONLY" } })
    expect(await buy({ ...bill, code: "123456" })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })

    // Not more points than the customer has.
    expect(await askCode({ contactId: A.contact, pointsPayment: 400 })).toMatchObject({ status: 409, body: { code: "INSUFFICIENT", available: 300, needed: 400 } })
    expect(await askCode({ contactId: A.contact, pointsPayment: 200 })).toMatchObject({ status: 200, body: { sentTo: "+994 50 ••• •• 67" } })
    expect(meta.sent.at(-1)).toMatchObject({ phoneNumberId: SENDER_NUMBER, to: "994501234567", template: "leaddrive_login_code" })
    const code = codeFor(A)
    // The code for 200 does not pay 150.
    expect(await buy({ ...bill, pointsToSpend: 150, code })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    // A wrong code costs a try and leaves nothing written.
    expect(await buy({ ...bill, code: code === "000000" ? "111111" : "000000" })).toMatchObject({ status: 422, body: { code: "CODE_WRONG", attemptsLeft: 4 } })
    expect(await account(A)).toMatchObject({ points: 300 })

    const requestKey = key()
    const done = await buy({ ...bill, code, requestKey })
    expect(done).toMatchObject({
      status: 200,
      body: {
        repeated: false, balance: 141,
        purchase: { amount: 48.5, currency: "AZN", promoCode: "KOFE10", promoDiscount: 4.85, pointsSpent: 200, pointsValue: 2, paidAmount: 41.65, pointsEarned: 41, confirmation: "code" },
      },
    })
    expect(await account(A)).toMatchObject({ points: 141, lifetimePoints: 341 })
    // Points are earned on what was paid, not on the bill.
    expect(byType(await movements(A))).toEqual([
      { type: "earn", delta: 41, lifetimeDelta: 41, reason: "POS purchase", createdBy: SALES, purchaseAmount: 41.65, purchaseCurrency: "AZN" },
      { type: "redeem", delta: -200, lifetimeDelta: 0, reason: "Paid with points at the till", createdBy: SALES, purchaseAmount: null, purchaseCurrency: null },
    ])
    const id = done.body.purchase.id
    expect(await promoUses(A)).toEqual([{ referenceType: "order", referenceId: id, discountApplied: expect.anything() }])
    const row = await purchaseRow(id)
    expect(row).toMatchObject({ createdBy: SALES, requestKey, confirmation: "code", promoCodeId: "promo-kofe10", cancelledAt: null })
    expect(row.earnTransactionId).toBeTruthy()
    expect(row.spendTransactionId).toBeTruthy()

    // The code confirmed this one purchase.
    expect(await buy({ ...bill, pointsToSpend: 100, promoCode: null, code })).toMatchObject({ status: 422, body: { code: "CODE_NONE" } })
    // The same tap again is the same purchase: nothing more is written.
    expect(await buy({ ...bill, code, requestKey })).toMatchObject({ status: 200, body: { repeated: true, balance: 141, purchase: { id } } })
    expect(await movements(A)).toHaveLength(2)
    // KOFE10 is once per customer.
    expect((await quote({ contactId: A.contact, amount: 20, promoCode: "KOFE10" })).body.promo).toMatchObject({ status: "refused", reason: "per_customer_limit_exceeded" })
    expect(await buy({ contactId: A.contact, amount: 20, promoCode: "KOFE10" })).toMatchObject({ status: 422, body: { code: "PROMO_REFUSED" } })
  })

  it("an administrator takes points without the code, and the record says so; a company without the code needs none", async () => {
    as(ORG, ADMIN, "admin")
    const tooMany = await buy({ contactId: B.contact, amount: 5, pointsToSpend: 500, withoutCode: true })
    expect(tooMany).toMatchObject({ status: 422, body: { code: "POINTS_TOO_MANY", pointsMax: 300 } })
    const taken = await buy({ contactId: B.contact, amount: 5, pointsToSpend: 300, withoutCode: true })
    // 300 points at 0,01 pay 3 ₼ of 5; 2 ₼ paid earns 2 points.
    expect(taken).toMatchObject({ status: 200, body: { balance: 2, purchase: { pointsSpent: 300, pointsValue: 3, paidAmount: 2, pointsEarned: 2, confirmation: "admin" } } })

    // Points that pay the whole bill: nothing paid, nothing earned.
    await bypass(() => prisma.organization.update({
      where: { id: ORG },
      data: { settings: { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" }, loyaltyTill: { pointValue: "0.01" }, loyaltyGuard: { rewardCode: false } } },
    }))
    as(ORG, SALES, "sales")
    expect((await quote({ contactId: Q.contact, amount: 3, pointsToSpend: 1 })).body).toMatchObject({ pointsNeedCode: false, pointsProblem: "too_many" })
    await bypass(() => prisma.loyaltyAccount.update({ where: { id: Q.account! }, data: { points: 300, lifetimePoints: 300 } }))
    const free = await buy({ contactId: Q.contact, amount: 3, pointsToSpend: 300 })
    expect(free).toMatchObject({ status: 200, body: { balance: 0, purchase: { pointsSpent: 300, pointsValue: 3, paidAmount: 0, pointsEarned: 0, confirmation: "off" } } })
    expect((await movements(Q)).map((row: { type: string }) => row.type)).toEqual(["redeem"])
    await bypass(() => prisma.organization.update({
      where: { id: ORG },
      data: { settings: { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" }, loyaltyTill: { pointValue: "0.01" } } },
    }))
  })

  it("two taps at once are one purchase and one credit; a customer without a card gets one", async () => {
    as(ORG, SALES, "sales")
    const requestKey = key()
    const both = await Promise.all([
      buy({ contactId: N.contact, amount: 12.4, requestKey }),
      buy({ contactId: N.contact, amount: 12.4, requestKey }),
    ])
    expect(both.map((one) => one.status)).toEqual([200, 200])
    expect(both.map((one) => one.body.repeated).sort()).toEqual([false, true])
    expect(new Set(both.map((one) => one.body.purchase.id)).size).toBe(1)
    expect(await account(N)).toMatchObject({ points: 12, lifetimePoints: 12 })
    expect(await movements(N)).toHaveLength(1)
    expect(await bypass(() => prisma.loyaltyTillPurchase.count({ where: { contactId: N.contact } }))).toBe(1)
  })

  it("a purchase is cancelled within 30 minutes by its cashier or an administrator — points back, promo back, row kept", async () => {
    as(ORG, SALES, "sales")
    // A week of the till, not «today»: the purchase was made by an earlier case, and with midnight in Baku between the
    // two it was yesterday's — not in today's list, and nothing here is about the day.
    const purchase = (await operations(7)).body.operations.find((row: { contactId: string; kind: string }) => row.kind === "purchase" && row.contactId === A.contact)
    expect(purchase).toMatchObject({ customer: `Üzv ${A.contact}`, cashier: "Aynur", cashierId: SALES, paidAmount: 41.65, pointsSpent: 200, pointsEarned: 41, cancelledAt: null })

    // Another cashier — not theirs; Support — not the till's staff; another company — not there.
    as(ORG, SALES2, "sales")
    expect(await undo(purchase.id)).toMatchObject({ status: 403, body: { code: "NOT_YOURS" } })
    as(ORG, SUPPORT, "support")
    expect(await undo(purchase.id)).toMatchObject({ status: 403, body: { code: "NOT_TILL_STAFF" } })
    as(OTHER, OUTSIDER, "admin")
    expect(await undo(purchase.id)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } })

    as(ORG, SALES, "sales")
    const both = await Promise.all([undo(purchase.id), undo(purchase.id)])
    expect(both.map((one) => one.status).sort()).toEqual([200, 409])
    expect(both.find((one) => one.status === 200)!.body).toMatchObject({ balance: 300, purchase: { cancelledAt: expect.any(String) } })
    expect(both.find((one) => one.status === 409)!.body.code).toBe("CANCELLED")
    // The points are where they were; the lifetime total keeps what was earned (it never goes down).
    expect(await account(A)).toMatchObject({ points: 300, lifetimePoints: 341 })
    expect(byType((await movements(A)).filter((row: { type: string }) => row.type.startsWith("adjustment")))).toEqual([
      { type: "adjustment_credit", delta: 200, lifetimeDelta: 0, reason: "Till purchase cancelled: points paid back", createdBy: SALES, purchaseAmount: null, purchaseCurrency: null },
      { type: "adjustment_debit", delta: -41, lifetimeDelta: 0, reason: "Till purchase cancelled", createdBy: SALES, purchaseAmount: null, purchaseCurrency: null },
    ])
    // The promo code's use is given back.
    expect(await promoUses(A)).toEqual([])
    expect((await quote({ contactId: A.contact, amount: 20, promoCode: "KOFE10" })).body.promo).toMatchObject({ status: "ok" })
    expect(await purchaseRow(purchase.id)).toMatchObject({ cancelledBy: SALES, promoRedemptionId: null, pointsSpent: 200, pointsEarned: 41 })
    // The list says who cancelled it.
    const listed = (await operations(7)).body.operations.find((row: { id: string }) => row.id === purchase.id)
    expect(listed).toMatchObject({ cancelledBy: "Aynur", cancelledAt: expect.any(String) })
    // The panel says what these were — the till's payment with points and its cancellation, not points moved by hand
    // with the server's English reason in quotes (found filming the loyalty guides, 2026-12-07).
    const events = (await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary?days=30")).body.data.events as Array<{ kind: string; member: { contactId: string }; points: number }>
    const mine = events.filter((event) => event.member.contactId === A.contact)
    expect(mine.filter((event) => event.kind === "till_cancel").map((event) => event.points).sort((a, b) => a - b)).toEqual([-41, 200])
    expect(mine.filter((event) => event.kind === "till_points").map((event) => event.points)).toEqual([-200])
    expect(mine.filter((event) => event.kind === "debit_by_hand" || event.kind === "credit_by_hand")).toEqual([])
    // «Points in detail» names the customer of each latest movement, not the account id's last eight characters.
    const recent = (await call(overviewRoute.GET as never, "GET", "/api/v1/loyalty-overview")).body.recentTransactions as Array<{ memberName: string | null }>
    expect(recent.slice(0, 2).map((row) => row.memberName)).toEqual([`Üzv ${A.contact}`, `Üzv ${A.contact}`])

    // An administrator cancels another cashier's purchase.
    const bought = await buy({ contactId: B.contact, amount: 7 })
    expect(bought.status).toBe(200)
    as(ORG, ADMIN, "admin")
    expect((await undo(bought.body.purchase.id)).status).toBe(200)

    // Thirty minutes on, nobody does.
    as(ORG, SALES, "sales")
    const late = await buy({ contactId: B.contact, amount: 6 })
    await bypass(() => prisma.loyaltyTillPurchase.update({ where: { id: late.body.purchase.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } }))
    expect(await undo(late.body.purchase.id)).toMatchObject({ status: 409, body: { code: "TOO_LATE" } })
    as(ORG, ADMIN, "admin")
    expect(await undo(late.body.purchase.id)).toMatchObject({ status: 409, body: { code: "TOO_LATE" } })
  })

  it("a purchase whose earned points the customer already spent is not cancelled", async () => {
    as(ORG, SALES, "sales")
    const bought = await buy({ contactId: L.contact, amount: 50 })
    expect(bought).toMatchObject({ status: 200, body: { balance: 50, purchase: { pointsEarned: 50 } } })
    as(ORG, ADMIN, "admin")
    expect((await call(redeemRoute.POST as never, "POST", `/api/v1/loyalty-accounts/${L.account}/redeem`, { points: 30, reason: "hədiyyə" }, { id: L.account! })).status).toBe(200)
    as(ORG, SALES, "sales")
    expect(await undo(bought.body.purchase.id)).toMatchObject({ status: 409, body: { code: "POINTS_SPENT", missing: 30 } })
    expect(await account(L)).toMatchObject({ points: 20 })
    expect(await purchaseRow(bought.body.purchase.id)).toMatchObject({ cancelledAt: null })
  })

  it("the card's daily limit holds for purchases — cancelled ones still count", async () => {
    as(ORG, SALES, "sales")
    // L: one purchase above, and four more.
    for (let n = 2; n <= 5; n++) expect((await buy({ contactId: L.contact, amount: 1 })).status, `purchase ${n}`).toBe(200)
    expect(await buy({ contactId: L.contact, amount: 1 })).toMatchObject({ status: 403, body: { code: "AWARD_LIMIT", awardsToday: 5 } })
    as(ORG, ADMIN, "admin")
    expect((await buy({ contactId: L.contact, amount: 1 })).status).toBe(200)
  })

  it("«Сегодня на кассе» and «Операции» list purchases and their cancellations, newest first", async () => {
    as(ORG, SUPPORT, "support")
    const read = await operations(7)
    expect(read).toMatchObject({ status: 200, body: { me: SUPPORT, mayOperate: false, admin: false } })
    const rows = read.body.operations as Array<{ id: string; kind: string; at: string; cancelledAt: string | null; customer: string }>
    expect(rows.length).toBeGreaterThan(8)
    expect([...rows].sort((a, b) => b.at.localeCompare(a.at))).toEqual(rows)
    expect(rows.filter((row) => row.kind === "purchase" && row.cancelledAt)).toHaveLength(2)
    expect(rows.every((row) => row.customer.startsWith("Üzv"))).toBe(true)
    // «Сегодня на кассе» is the same list from the start of the company's day — the start its own answer names, so
    // this holds whichever side of midnight in Baku the purchases above were made on.
    const today = await operations()
    expect(today.body.days).toBe(1)
    expect(today.body.operations.map((row: { id: string }) => row.id)).toEqual(rows.filter((row) => row.at >= today.body.since).map((row) => row.id))
    // Nothing of the other company.
    as(OTHER, OUTSIDER, "admin")
    expect((await operations(30)).body.operations).toEqual([])
  })

  it("the program panel counts a cancelled purchase as no visit and no sale", async () => {
    as(ORG, SALES, "sales")
    const data = (await call(summaryRoute.GET as never, "GET", "/api/v1/loyalty-overview/summary?days=30")).body.data
    const truth = await bypass(async () => {
      const kept = await prisma.loyaltyTransaction.findMany({
        where: {
          organizationId: ORG, type: "earn", referenceId: null, createdBy: { not: null },
          OR: [{ tillPurchaseEarn: { is: null } }, { tillPurchaseEarn: { is: { cancelledAt: null } } }],
        },
        select: { loyaltyAccountId: true, purchaseAmount: true },
      })
      const all = await prisma.loyaltyTransaction.count({ where: { organizationId: ORG, type: "earn", purchaseAmount: { not: null } } })
      return {
        came: new Set(kept.map((row: { loyaltyAccountId: string }) => row.loyaltyAccountId)).size,
        purchases: kept.filter((row: { purchaseAmount: unknown }) => row.purchaseAmount !== null).length,
        azn: kept.reduce((sum: number, row: { purchaseAmount: unknown }) => sum + Number(row.purchaseAmount ?? 0), 0),
        all,
      }
    })
    // Two of the earns belong to cancelled purchases: A's 41,65 and B's 7.
    expect(truth.all - truth.purchases).toBe(2)
    expect(data.sales.now).toEqual([{ currency: "AZN", amount: Math.round(truth.azn * 100) / 100, purchases: truth.purchases }])
    expect(data.came.now).toBe(truth.came)
  })

  it("someone the company hides customers' phones from finds the customer by the card, not by the number", async () => {
    as(ORG, SALES, "sales")
    const byPhone = await find("050 123 45 67")
    expect(byPhone).toMatchObject({ status: 200, body: { mayOperate: true, member: { contactId: A.contact, cardTail: "D2XA", phone: "+994 50 ••• •• 67", pointValue: "0.01" } } })

    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "contact", fieldName: "phone", access: "hidden" } }))
    as(ORG, MANAGER, "manager")
    expect(await find("050 123 45 67")).toMatchObject({ status: 422, body: { error: "phone_search_off" } })
    const byCard = await find("7Q4KD2XA")
    expect(byCard).toMatchObject({ status: 200, body: { member: { contactId: A.contact, phone: null, cardTail: "D2XA" } } })
    expect(JSON.stringify(byCard.body)).not.toContain("1234567")
    // As the card prints it and the till's hint says: in two halves.
    expect(await find("7Q4K D2XA")).toMatchObject({ status: 200, body: { member: { contactId: A.contact } } })
  })

  it("another organization quotes, buys and cancels nothing of ours; the database refuses money that does not add up", async () => {
    as(OTHER, OUTSIDER, "admin")
    expect((await quote({ contactId: A.contact, amount: 10 })).status).toBe(404)
    expect((await buy({ contactId: A.contact, amount: 10 })).status).toBe(404)
    // Our promo code is not theirs.
    expect((await quote({ contactId: X.contact, amount: 10, promoCode: "KOFE10" })).body.promo).toMatchObject({ status: "refused", reason: "not_found" })
    expect(await buy({ contactId: X.contact, amount: 10, promoCode: "OTHER5" })).toMatchObject({ status: 200, body: { purchase: { promoDiscount: 0.5, paidAmount: 9.5, pointsEarned: 9 } } })

    const base = { organizationId: ORG, loyaltyAccountId: A.account!, contactId: A.contact, currency: "AZN", createdBy: SALES }
    const create = (data: Record<string, unknown>) => bypass(() => prisma.loyaltyTillPurchase.create({ data: { requestKey: key(), ...base, ...data } as never }))
    await expect(create({ amount: 10, paidAmount: 9 })).rejects.toThrow(/loyalty_till_purchases_amounts_check/)
    await expect(create({ amount: 10, paidAmount: 9, pointsSpent: 100, pointsValue: 1 })).rejects.toThrow(/loyalty_till_purchases_points_check/)
    await expect(create({ amount: 10, paidAmount: 9, promoDiscount: 1 })).rejects.toThrow(/loyalty_till_purchases_promo_check/)
    await expect(create({ amount: 10, paidAmount: 10, cancelledAt: new Date() })).rejects.toThrow(/loyalty_till_purchases_cancel_check/)
    const fine = await create({ amount: 10, paidAmount: 10, requestKey: "same-key-1" })
    expect(fine.id).toBeTruthy()
    await expect(create({ amount: 10, paidAmount: 10, requestKey: "same-key-1" })).rejects.toThrow(/Unique constraint/)
  })
})

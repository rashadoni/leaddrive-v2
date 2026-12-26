/**
 * A company registers itself for a trial, without a manager (owner 2026-12-22: «не откладывай, даю добро»; mockup
 * docs/mockups/trial-and-pos — «Давай»), on a real Postgres connected as an application role without BYPASSRLS, the
 * tenant tables under the standard policy and `trial_signups` under its own, with the migration's CHECKs. Meta is
 * stood in for at `fetch` (the code a person receives is read from what Meta would get); the browser session is
 * stubbed. Everything on our side is real — the public routes, the bot check, the code, the creation of the company
 * (`provisionTenant`), the lead in LeadDrive's own CRM, the company's own routes, the platform administrator's.
 *
 *  - The registrations' table belongs to no company: outside the bypass nothing of it is read or written.
 *  - A request without a solved bot check sends nothing; a filled honeypot and a forged check get the answer a sent
 *    code gets; one solved check lets one number in.
 *  - The code goes to the number in WhatsApp: only an HMAC of the number's key and of the code is stored, a wrong code
 *    costs a try, the right one works once and gives a ticket.
 *  - The ticket, an e-mail and a password make the company: the plan, the trial's limits, what the person ticked in
 *    the menu and nothing more, fourteen days in its settings, an administrator who signs in with that password —
 *    and a lead in LeadDrive's own CRM.
 *  - One number — one company; two presses of the last button — one company; an e-mail already used — none.
 *  - The day's cap sends people to the request form and tells the owner once.
 *  - The company sees its trial, only its administrator asks for a plan, the asking gives three more days once, and
 *    the data comes out as Excel.
 *  - The owner sees the trial, adds seven days, moves it to a plan; thirty days after the end the company is marked
 *    for deletion, once, and «+7 days» brings it back.
 *
 * Set TRIAL_SIGNUP_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55511:5432 postgres:16
 *   TRIAL_SIGNUP_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55511/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Trial sign-up database gate»),
 * where `TRIAL_SIGNUP_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.TRIAL_SIGNUP_TEST_DATABASE_URL
if (!adminUrl && process.env.TRIAL_SIGNUP_DB_GATE === "required") {
  throw new Error("TRIAL_SIGNUP_TEST_DATABASE_URL is required by the trial sign-up database gate")
}

/** LeadDrive's own organization: the code's sender and the CRM a registration becomes a lead in. */
const OWN_ORG = "org-leaddrive"
const SENDER_NUMBER = "pn-leaddrive"
const OWNER = "user-owner"
const OWNER_EMAIL = "owner@leaddrive.test"

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = "trial-signup-test-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-leaddrive"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "pn-leaddrive"
  process.env.DEMO_LEAD_ORGANIZATION_ID = "org-leaddrive"
  const admin = process.env.TRIAL_SIGNUP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `trial_signup_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "trial-signup-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }))
/** What reached the bell: the owner hears of a trial through it. */
const bell = vi.hoisted(() => ({ said: [] as Array<{ organizationId: string; userId?: string; title: string; message: string }> }))
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn(async (notice: { organizationId: string; userId?: string; title: string; message: string }) => {
    bell.said.push({ organizationId: notice.organizationId, userId: notice.userId, title: notice.title, message: notice.message })
  }),
}))

/* ─── Meta, stood in ─────────────────────────────────────────────────── */

const meta = vi.hoisted(() => ({
  sent: [] as Array<{ phoneNumberId: string; to: string; template: string; code: string }>,
  notOnWhatsApp: new Set<string>(),
}))

async function fakeMeta(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  // Anything else the commands start (webhooks, DNS, profile refresh) has nowhere to go here.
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
const MIGRATION = "20270305100000_self_trial"
const RLS_TABLES = ["users", "contacts", "companies", "leads", "deals", "activities", "plan_requests", "channel_configs", "pipelines", "pipeline_stages", "mtm_settings", "mtm_agents"]

const DAY = 24 * 60 * 60_000

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "trial-signup-schema-")), "schema.prisma")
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
/** What the migration puts on the table beyond its columns — the CHECKs and the policy — as it is written there. */
function migrationRules(): string {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
  const from = text.indexOf("-- The number is never stored as its key")
  if (from < 0) throw new Error("the migration's CHECKs and policy were not found")
  const rules = text.slice(from)
  if ((rules.match(/_check" CHECK \(/g) ?? []).length !== 2 || !rules.includes("FORCE ROW LEVEL SECURITY")) throw new Error("the migration's rules have changed shape")
  return rules
}

/** Personnel's own rule in the database: the switch gives every working person of the company a card. */
function personnelTriggers(): string {
  const text = readFileSync(path.join(ROOT, "prisma/migrations/20261013220000_mtm_attendance_automatic_participation/migration.sql"), "utf8")
  const from = text.indexOf("CREATE FUNCTION mtm_attendance_provision_user("), to = text.indexOf("CREATE FUNCTION mtm_attendance_agent_identity_guard()")
  if (from < 0 || to < from) throw new Error("the migration's switch trigger was not found")
  return text.slice(from, to)
}

/** A bot check solved the way the page solves it: issued five seconds ago, the number found by trying. */
async function solvedCheck() {
  const { issueDemoFormChallenge } = await import("@/lib/demo-center/form-challenge")
  const challenge = issueDemoFormChallenge(Date.now() - 5_000)
  for (let number = 0; number <= challenge.maxNumber; number += 1) {
    if (createHash("sha256").update(`${challenge.salt}${number}`, "utf8").digest("hex") === challenge.challenge) return { ...challenge, number }
  }
  throw new Error("the bot check has no solution")
}

;(scratch ? describe : describe.skip)("a company registers itself for a trial, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let trial!: typeof import("@/lib/trial/trial")
  let ownerTrials!: typeof import("@/lib/trial/owner-trials")
  let codeRoute!: typeof import("@/app/api/v1/public/trial/code/route")
  let verifyRoute!: typeof import("@/app/api/v1/public/trial/verify/route")
  let finishRoute!: typeof import("@/app/api/v1/public/trial/finish/route")
  let trialRoute!: typeof import("@/app/api/v1/trial/route")
  let askRoute!: typeof import("@/app/api/v1/trial/plan-request/route")
  let exportRoute!: typeof import("@/app/api/v1/trial/export/route")
  let adminRoute!: typeof import("@/app/api/v1/admin/trials/[id]/route")
  let createdDb = false
  let createdRole = false
  let address = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@test`, name: userId, principalType: "session" }
  }

  /** Every call from its own address, so the per-address limit never decides a case it does not test. */
  async function call(handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, body?: unknown, params?: Record<string, string>) {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json", "x-real-ip": `10.1.${Math.floor(address / 250)}.${(address++ % 250) + 1}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const res = await handler(req, { params: Promise.resolve(params ?? {}) } as never)
    const type = res.headers.get("content-type") ?? ""
    return { status: res.status, body: type.includes("json") ? await res.json() : null, raw: res }
  }
  const askCode = async (fields: Record<string, unknown>, check?: unknown) =>
    call(codeRoute.POST as never, "POST", "/api/v1/public/trial/code", { locale: "az", challenge: check === undefined ? await solvedCheck() : check, ...fields })
  const verify = (phone: string, code: string) => call(verifyRoute.POST as never, "POST", "/api/v1/public/trial/verify", { phone, code })
  const finish = (ticket: string, email: string, password: string, from?: string) => call(finishRoute.POST as never, "POST", "/api/v1/public/trial/finish", { ticket, email, password, ...(from ? { from } : {}) })
  const ownTrial = () => call(trialRoute.GET as never, "GET", "/api/v1/trial")
  const askPlan = (plan: unknown) => call(askRoute.POST as never, "POST", "/api/v1/trial/plan-request", { plan })
  const ownerDoes = (id: string, body: unknown) => call(adminRoute.POST as never, "POST", `/api/v1/admin/trials/${id}`, body, { id })

  /** The last code sent to this number — what the person reads on their own phone. */
  const codeFor = (phone: string) => meta.sent.filter((row) => row.to === phone.replace(/\D/g, "")).at(-1)!.code
  const wrongOf = (code: string) => (code === "000000" ? "111111" : "000000")
  const signupOf = (phone: string) => bypass(() => prisma.trialSignup.findFirst({ where: { phone } }))
  const orgNamed = (name: string) => bypass(() => prisma.organization.findMany({ where: { name } }))
  const orgById = (id: string) => bypass(() => prisma.organization.findUnique({ where: { id } }))
  const setTrial = (id: string, state: { startedAt: Date; endsAt: Date; graceAt?: Date } | null) =>
    bypass(async () => {
      const row = await prisma.organization.findUnique({ where: { id }, select: { settings: true } })
      const iso = state ? { startedAt: state.startedAt.toISOString(), endsAt: state.endsAt.toISOString(), ...(state.graceAt ? { graceAt: state.graceAt.toISOString() } : {}) } : null
      await prisma.organization.update({ where: { id }, data: { settings: trial.settingsWithTrial(row.settings, iso) } })
    })
  async function until<T>(read: () => Promise<T | null | undefined>, what: string): Promise<T> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const value = await read()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`never happened: ${what}`)
  }
  const PASSWORD = "numune-parol-2027" // gitleaks:allow — a made-up password of a made-up person, used only by this test
  const FIRST = { company: "«Nümunə Ticarət» MMC", name: "Aysel Məmmədova", phone: "050 000 00 01", e164: "+994500000001", email: "aysel@numune.test" }
  let firstOrg!: { id: string }
  let firstAdmin!: { id: string }
  let second!: { organization: { id: string }; admin: { id: string } }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'trial-signup-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), migrationRules(), personnelTriggers()].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(fakeMeta))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    trial = await import("@/lib/trial/trial")
    ownerTrials = await import("@/lib/trial/owner-trials")
    codeRoute = await import("@/app/api/v1/public/trial/code/route")
    verifyRoute = await import("@/app/api/v1/public/trial/verify/route")
    finishRoute = await import("@/app/api/v1/public/trial/finish/route")
    trialRoute = await import("@/app/api/v1/trial/route")
    askRoute = await import("@/app/api/v1/trial/plan-request/route")
    exportRoute = await import("@/app/api/v1/trial/export/route")
    adminRoute = await import("@/app/api/v1/admin/trials/[id]/route")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: OWN_ORG, name: "LeadDrive", slug: OWN_ORG, settings: { language: "az", timezone: "Asia/Baku" } } })
      await prisma.user.create({ data: { id: OWNER, organizationId: OWN_ORG, email: OWNER_EMAIL, name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.channelConfig.create({
        data: { id: "cc-leaddrive", organizationId: OWN_ORG, channelType: "whatsapp", configName: "Lead Drive CRM", isActive: true, accessToken: "leaddrive-token", phoneNumberId: SENDER_NUMBER, businessAccountId: "waba-leaddrive", settings: { displayPhoneNumber: "+994 50 000 00 99" } },
      })
    })
  }, 420_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("the registrations belong to no company: outside the bypass nothing of them is read or written, and the CHECKs hold", async () => {
    const key = "a".repeat(64)
    await bypass(() => prisma.trialSignup.create({ data: { id: "ts-probe", phoneKey: key, phone: "+994500000000", companyName: "Sınaq", personName: "Sınaq" } }))
    // No scope at all, and a company's own scope: the row is not there for either.
    expect(await prisma.trialSignup.findMany().catch(() => [])).toEqual([])
    expect(await rls.runWithTenant(OWN_ORG, () => prisma.trialSignup.findMany())).toEqual([])
    await expect(rls.runWithTenant(OWN_ORG, () => prisma.trialSignup.create({ data: { phoneKey: "b".repeat(64), phone: "+994500000000", companyName: "X Y", personName: "X Y" } }))).rejects.toThrow()
    // The key is an HMAC, never the number; a company is named only together with the moment it was made.
    await expect(bypass(() => prisma.trialSignup.create({ data: { phoneKey: "+994500000000", phone: "+994500000000", companyName: "X Y", personName: "X Y" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.trialSignup.update({ where: { id: "ts-probe" }, data: { madeOrganizationId: OWN_ORG } }))).rejects.toThrow()
    await bypass(() => prisma.trialSignup.delete({ where: { id: "ts-probe" } }))
  })

  it("without a solved bot check nothing is sent, and a script cannot tell which check stopped it", async () => {
    const fields = { company: FIRST.company, name: FIRST.name, phone: FIRST.phone }
    // The check did not load: the person is asked to try again.
    const none = await askCode(fields, null)
    expect(none.status).toBe(400)
    expect(none.body.code).toBe("CHECK_AGAIN")
    // A forged one, an unsolved one and a filled honeypot get the answer a sent code gets.
    const solved = await solvedCheck()
    for (const body of [
      { ...fields, challenge: { ...solved, signature: "0".repeat(64) } },
      { ...fields, challenge: { ...solved, number: solved.number === 0 ? 1 : 0 } },
      { ...fields, challenge: solved, website: "https://spam.example" },
    ]) {
      const dropped = await call(codeRoute.POST as never, "POST", "/api/v1/public/trial/code", { locale: "az", ...body })
      expect(dropped.status).toBe(200)
      expect(dropped.body).toMatchObject({ success: true, sentTo: "" })
    }
    expect(meta.sent).toHaveLength(0)
    expect(await bypass(() => prisma.trialSignup.count())).toBe(0)
  })

  it("what a person types wrong is named by its field, before anything is sent", async () => {
    expect((await askCode({ company: "X", name: FIRST.name, phone: FIRST.phone })).body).toMatchObject({ code: "BAD_COMPANY", field: "company" })
    expect((await askCode({ company: FIRST.company, name: "<b>A</b>", phone: FIRST.phone })).body).toMatchObject({ code: "BAD_NAME", field: "name" })
    expect((await askCode({ company: FIRST.company, name: FIRST.name, phone: "12345" })).body).toMatchObject({ code: "BAD_PHONE", field: "phone" })
    expect(meta.sent).toHaveLength(0)
  })

  it("a new number: the code goes to it in WhatsApp, a wrong one costs a try, the right one works once", async () => {
    const asked = await askCode({ company: FIRST.company, name: FIRST.name, phone: FIRST.phone, wants: ["sales", "docs"] })
    expect(asked.status).toBe(200)
    expect(asked.body).toMatchObject({ success: true, sentTo: "+994 50 ••• •• 01", expiresInSeconds: 600, resendInSeconds: 60 })
    expect(meta.sent).toEqual([{ phoneNumberId: SENDER_NUMBER, to: "994500000001", template: "leaddrive_login_code", code: expect.stringMatching(/^\d{6}$/) }])

    const code = codeFor(FIRST.e164)
    const row = await signupOf(FIRST.e164)
    // The row is found by an HMAC of the number, and keeps an HMAC of the code — never the code.
    expect(row.phoneKey).toMatch(/^[0-9a-f]{64}$/)
    expect(row.phoneKey).not.toContain("994500000001")
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain(code)
    expect(row).toMatchObject({ companyName: FIRST.company, personName: FIRST.name, wants: ["sales", "docs"], locale: "az", madeOrganizationId: null })

    // One code a minute to a number.
    const again = await askCode({ company: FIRST.company, name: FIRST.name, phone: FIRST.phone })
    expect(again.status).toBe(429)
    expect(again.body.code).toBe("CODE_TOO_SOON")
    expect(meta.sent).toHaveLength(1)

    const wrong = await verify(FIRST.phone, wrongOf(code))
    expect(wrong.status).toBe(400)
    expect(wrong.body).toMatchObject({ code: "CODE_WRONG", field: "code", attemptsLeft: 4 })
    const right = await verify(FIRST.phone, code)
    expect(right.status).toBe(200)
    expect(right.body.ticket).toEqual(expect.any(String))
    // Spent: the same code gives no second ticket.
    expect((await verify(FIRST.phone, code)).status).toBe(400)

    // What the last step refuses, it refuses before a company exists.
    const ticket = right.body.ticket as string
    expect((await finish(ticket, "not-an-email", PASSWORD)).body).toMatchObject({ code: "BAD_EMAIL", field: "email" })
    expect((await finish(ticket, FIRST.email, "qisa1")).body).toMatchObject({ code: "PASSWORD_SHORT", field: "password" })
    expect((await finish(ticket, FIRST.email, "yalnizherflerdir")).body).toMatchObject({ code: "PASSWORD_WEAK", field: "password" })
    const taken = await finish(ticket, OWNER_EMAIL, PASSWORD)
    expect(taken.status).toBe(409)
    expect(taken.body).toMatchObject({ code: "EMAIL_TAKEN", field: "email" })
    expect((await finish(`${ticket}x`, FIRST.email, PASSWORD)).status).toBe(401)
    expect(await orgNamed(FIRST.company)).toHaveLength(0)

    const made = await finish(ticket, FIRST.email, PASSWORD)
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    expect(made.body).toEqual({ success: true, email: FIRST.email })
  }, 120_000)

  it("the company is the trial's: the plan, its limits, what was ticked and nothing more, fourteen days, an administrator who signs in", async () => {
    const organizations = await orgNamed(FIRST.company)
    expect(organizations).toHaveLength(1)
    const organization = organizations[0]
    firstOrg = organization
    expect(organization).toMatchObject({ plan: "professional", maxUsers: 5, maxContacts: 500, isActive: true, provisionedBy: "self-signup", addons: ["ai"] })
    expect(organization.slug).toMatch(/^numune-ticaret-mmc-[0-9a-f]{6}$/)

    // Sales and contracts were ticked: the inbox, WhatsApp, finance, bookings and Social Monitoring were not.
    const features = organization.features as string[]
    expect(features).toEqual(expect.arrayContaining(["crm", "sales", "contracts", "settings"]))
    for (const closed of ["omnichannel", "whatsapp", "social", "finance", "booking", "marketing", "support"]) expect(features, closed).not.toContain(closed)

    const state = trial.readTrialState(organization.settings)!
    expect(Date.parse(state.endsAt) - Date.parse(state.startedAt)).toBe(14 * DAY)
    expect(Math.abs(Date.parse(state.startedAt) - Date.now())).toBeLessThan(120_000)
    expect(organization.settings).toMatchObject({ language: "az", timezone: "Asia/Baku" })
    // A company created from today on starts with «AI müştərini xatırlayır» on (lib/inbox/ai-memory);
    // the ones that existed before keep it off until their administrator switches it.
    expect(organization.settings).toMatchObject({ inboxAiMemory: { enabled: true } })
    // While it is on the trial, the platform's AI key gives it the trial's month whatever its own limit says.
    expect(trial.trialAiLimit(organization.settings, null)).toBe(trial.TRIAL_AI_MONTHLY_USD)
    expect(trial.trialAiLimit({ ...organization.settings, aiMonthlyBudgetUsd: 500 }, 500)).toBe(trial.TRIAL_AI_MONTHLY_USD)

    const people = await bypass(() => prisma.user.findMany({ where: { organizationId: organization.id } }))
    expect(people).toHaveLength(1)
    firstAdmin = people[0]
    expect(people[0]).toMatchObject({ email: FIRST.email, name: FIRST.name, role: "admin", phone: FIRST.e164, preferredLanguage: "az", isActive: true })
    const bcrypt = (await import("bcryptjs")).default
    expect(await bcrypt.compare(PASSWORD, people[0].passwordHash)).toBe(true)
    expect(await bcrypt.compare("another-password-1", people[0].passwordHash)).toBe(false)

    // A stranger's sign-up writes nothing to the operator's own list of clients on the server's disk.
    expect(readFileSync(path.join(ROOT, "clients/registry.json"), "utf8")).not.toContain(organization.slug)

    // The company was really made, not just a row: it has its sales pipeline with stages.
    const stages = await bypass(() => prisma.pipelineStage.count({ where: { organizationId: organization.id } }))
    expect(stages).toBeGreaterThan(0)

    const row = await signupOf(FIRST.e164)
    expect(row).toMatchObject({ madeOrganizationId: organization.id, finishingAt: null, codeHash: null })
    expect(row.finishedAt).toBeInstanceOf(Date)
  })

  it("the owner hears at once: the registration is a lead in LeadDrive's own CRM", async () => {
    const row = await until(async () => { const found = await signupOf(FIRST.e164); return found.ownerLeadId ? found : null }, "the lead of the registration")
    const lead = await bypass(() => prisma.lead.findUnique({ where: { id: row.ownerLeadId } }))
    expect(lead).toMatchObject({ organizationId: OWN_ORG, contactName: FIRST.name, companyName: FIRST.company, email: FIRST.email, source: "trial" })
    // A number the lead's own rule refuses (a landline, a foreign one — here an invented one) costs the
    // owner nothing: the lead is made without it, and the number WhatsApp confirmed is in the note.
    expect(lead.phone).toBeNull()
    expect(lead.notes).toContain("WhatsApp: +994500000001")
    expect(lead.notes).toContain("satış, müqavilələr")
    // No lead of it anywhere else — and none in the new company's own CRM.
    expect(await bypass(() => prisma.lead.count({ where: { organizationId: firstOrg.id } }))).toBe(0)
  })

  it("one number — one company, said only to whoever holds the phone", async () => {
    const row = await signupOf(FIRST.e164)
    // Past the one-a-minute wait, as on a later day.
    await bypass(() => prisma.trialSignup.update({ where: { id: row.id }, data: { codeSentAt: new Date(Date.now() - 5 * 60_000) } }))
    const before = meta.sent.length
    const asked = await askCode({ company: "Başqa Şirkət", name: "Başqa Ad", phone: FIRST.phone })
    // The first step answers a known number exactly as a new one.
    expect(asked.status).toBe(200)
    expect(asked.body).toMatchObject({ success: true, sentTo: "+994 50 ••• •• 01" })
    expect(meta.sent).toHaveLength(before + 1)
    const used = await verify(FIRST.phone, codeFor(FIRST.e164))
    expect(used.status).toBe(409)
    expect(used.body.code).toBe("NUMBER_USED")
    expect(await orgNamed("Başqa Şirkət")).toHaveLength(0)
    // What the number registered as stays as it was.
    expect(await signupOf(FIRST.e164)).toMatchObject({ companyName: FIRST.company, personName: FIRST.name, madeOrganizationId: firstOrg.id })
  })

  it("two presses of the last button make one company", async () => {
    const input = { company: "«Nümunə Dizayn» MMC", name: "Kamran Əliyev", phone: "+994 50 100 00 02", email: "kamran@numune.test", wants: ["chat", "tasks"] }
    expect((await askCode({ company: input.company, name: input.name, phone: input.phone, wants: input.wants })).status).toBe(200)
    const ticket = (await verify(input.phone, codeFor("+994501000002"))).body.ticket as string
    const both = await Promise.all([finish(ticket, input.email, PASSWORD), finish(ticket, input.email, PASSWORD)])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    const organizations = await orgNamed(input.company)
    expect(organizations).toHaveLength(1)
    expect(await bypass(() => prisma.user.count({ where: { email: input.email } }))).toBe(1)
    // Messages were ticked: the inbox and its channels add-on are in, contracts are not.
    expect(organizations[0].features).toEqual(expect.arrayContaining(["omnichannel", "whatsapp", "boards"]))
    expect(organizations[0].features).not.toContain("contracts")
    expect(organizations[0].addons).toEqual(["ai", "channels"])
    second = { organization: organizations[0], admin: await bypass(() => prisma.user.findFirst({ where: { organizationId: organizations[0].id } })) }
    // One company — one lead for the owner, with the number on it.
    const row = await until(async () => { const found = await signupOf("+994501000002"); return found.ownerLeadId ? found : null }, "the lead of the second registration")
    const leads = await bypass(() => prisma.lead.findMany({ where: { organizationId: OWN_ORG, companyName: input.company } }))
    expect(leads).toHaveLength(1)
    expect(leads[0]).toMatchObject({ id: row.ownerLeadId, contactName: input.name, source: "trial", phone: "+994501000002" })
  }, 120_000)

  it("a company that came for Personnel alone gets Personnel: no CRM, the section on, and employees beyond the five users", async () => {
    const input = { company: "«Nümunə Mebel» MMC", name: "Leyla Nümunəli", phone: "+994 50 100 00 09", email: "leyla@numune.test" }
    expect((await askCode({ company: input.company, name: input.name, phone: input.phone, wants: ["hr"] })).status).toBe(200)
    const ticket = (await verify(input.phone, codeFor("+994501000009"))).body.ticket as string
    expect((await finish(ticket, input.email, PASSWORD, "staffdrive")).status).toBe(200)
    const made = (await orgNamed(input.company))[0]
    expect(made.settings).toMatchObject({ cameFrom: "staffdrive" })
    expect(made).toMatchObject({ features: ["personnel", "settings"], addons: [], maxUsers: 5 })
    const admin = await bypass(() => prisma.user.findFirst({ where: { organizationId: made.id } }))
    expect(await bypass(() => prisma.mtmSetting.findMany({ where: { organizationId: made.id }, select: { key: true, value: true } }))).toEqual([{ key: "attendanceEnabled", value: true }])
    // «Управление клиентами» reads the same company as having Personnel and no other module.
    const { readTenantModules } = await import("@/lib/tenant-module-access")
    const switched = readTenantModules(made)
    expect(switched.capabilities).toMatchObject({ personnel: true, "route-field": false })
    expect(switched.features.filter((id) => id !== "personnel")).toEqual(["settings"])
    // The administrator got their card from the database, one.
    expect(await bypass(() => prisma.mtmAgent.findMany({ where: { organizationId: made.id }, select: { userId: true, role: true, attendanceParticipant: true } }))).toEqual([{ userId: admin.id, role: "EMPLOYEE", attendanceParticipant: true }])

    // What the person sees: Personnel and the settings, and they start in the section.
    const { accessibleNavItems } = await import("@/lib/nav-items")
    const { resolveTenantLandingPath } = await import("@/lib/tenant-landing")
    const { featuresToModuleRecord } = await import("@/lib/tenant-capabilities")
    const session = { plan: made.plan, role: "admin", addons: made.addons, modules: featuresToModuleRecord(made.features) }
    expect([...new Set(accessibleNavItems({ ...session, orgSettings: { attendanceEnabled: true } }).map((item) => item.group))]).toEqual(["Personnel", "Settings"])
    expect(resolveTenantLandingPath(session)).toBe("/mtm/attendance")

    // Seven employees on a plan of five users, each added the way HR adds them.
    const { createAttendanceEmployee } = await import("@/lib/mtm/attendance-employee-create")
    const { checkUserLimit } = await import("@/lib/plan-limits")
    for (let n = 1; n <= 7; n += 1) {
      await rls.runWithTenant(made.id, () => createAttendanceEmployee({ organizationId: made.id, userId: admin.id, principalType: "session" }, { name: `Nümunə İşçi ${n}`, phone: `+99450200000${n}`, position: "Dülgər" }))
    }
    expect(await rls.runWithTenant(made.id, () => checkUserLimit(made.id))).toEqual({ allowed: true })

    as(made.id, admin.id, "admin")
    expect((await ownTrial()).body.data.trial.counts).toMatchObject({ employees: 7, contacts: 0, leads: 0, deals: 0 })
    const file = await call(exportRoute.GET as never, "GET", "/api/v1/trial/export?lang=az")
    expect(file.status).toBe(200)
    const book = new (await import("exceljs")).default.Workbook()
    await book.xlsx.load(await file.raw.arrayBuffer())
    const sheet = book.getWorksheet("Əməkdaşlar")!
    expect(sheet.rowCount).toBe(8)
    expect(JSON.stringify(sheet.getRow(2).values)).toContain("Dülgər")
    expect((await ownerTrials.readOwnerTrials()).find((row) => row.id === made.id)).toMatchObject({ employees: 7, leads: 0, line: "staffdrive" })
    // The owner reads what the company came for.
    const row = await until(async () => { const found = await signupOf("+994501000009"); return found.ownerLeadId ? found : null }, "the lead of the Personnel registration")
    expect((await bypass(() => prisma.lead.findUnique({ where: { id: row.ownerLeadId } }))).notes).toContain("kadr uçotu")
    // The next cases count the companies on a trial: this one becomes a client.
    await setTrial(made.id, null)
  }, 180_000)

  it("a client made by hand in the administration starts Personnel the same way, beside a route manager's card too", async () => {
    const { provisionTenant } = await import("@/lib/tenant-provisioning")
    // A client made by hand is written to the operator's list on disk: put back as it was.
    const registry = path.join(ROOT, "clients/registry.json"), listed = readFileSync(registry, "utf8")
    try { for (const [slug, features] of [["numune-kadr", ["personnel", "settings"]], ["numune-sahe", ["personnel", "mtm", "settings"]]] as const) {
      const made = await bypass(() => provisionTenant({ companyName: slug, slug, plan: "professional", adminName: "Nümunə Rəhbər", adminEmail: `${slug}@numune.test`, features: [...features], channels: [], provisionedBy: "test" }))
      const id = made.organization.id
      expect(await bypass(() => prisma.mtmSetting.count({ where: { organizationId: id, key: "attendanceEnabled", value: { equals: true } } })), slug).toBe(1)
      expect(await bypass(() => prisma.mtmAgent.count({ where: { organizationId: id } })), slug).toBe(1)
    } } finally { writeFileSync(registry, listed) }
  }, 120_000)

  it("a press after a request that made the company and died before saying so finds that company", async () => {
    const input = { company: "«Nümunə Logistika» MMC", name: "Fərid Qasımov", phone: "+994 50 100 00 08", email: "ferid@numune.test" }
    expect((await askCode({ company: input.company, name: input.name, phone: input.phone })).status).toBe(200)
    const ticket = (await verify(input.phone, codeFor("+994501000008"))).body.ticket as string
    expect((await finish(ticket, input.email, PASSWORD)).status).toBe(200)
    const made = (await orgNamed(input.company))[0]
    // As if the request died right after the company, its administrator and its pipeline were written
    // (one transaction): the set-up that follows never ran, and the number does not yet say which
    // company it made.
    await bypass(async () => {
      await prisma.trialSignup.updateMany({ where: { phone: "+994501000008" }, data: { madeOrganizationId: null, finishedAt: null } })
      await prisma.tenantProvisioningStep.deleteMany({ where: { organizationId: made.id } })
      await prisma.tenantProvisioningRun.deleteMany({ where: { organizationId: made.id } })
    })
    const again = await finish(ticket, input.email, PASSWORD)
    expect(again.status, JSON.stringify(again.body)).toBe(200)
    expect(again.body).toEqual({ success: true, email: input.email })
    expect(await orgNamed(input.company)).toHaveLength(1)
    expect(await signupOf("+994501000008")).toMatchObject({ madeOrganizationId: made.id, finishingAt: null })
    // And the company is whole: the set-up the first request never reached was done by the second.
    expect(await bypass(() => prisma.tenantProvisioningRun.findFirst({ where: { organizationId: made.id }, select: { status: true } }))).toMatchObject({ status: "completed" })
    // It is a company like any other from here on; the cases below count trials without it.
    await bypass(async () => {
      await prisma.organization.update({ where: { id: made.id }, data: { settings: trial.settingsWithTrial(made.settings, null) } })
    })
  }, 120_000)

  it("one solved check lets one number in", async () => {
    const check = await solvedCheck()
    expect((await askCode({ company: "«Nümunə Servis» MMC", name: "Leyla Həsənova", phone: "050 000 00 03" }, check)).status).toBe(200)
    const before = meta.sent.length
    const other = await askCode({ company: "«Nümunə Market» MMC", name: "Orxan Quliyev", phone: "050 000 00 04" }, check)
    expect(other.status).toBe(200)
    expect(other.body.sentTo).toBe("")
    expect(meta.sent).toHaveLength(before)
    expect(await signupOf("+994500000004")).toBeNull()
  })

  it("a number without WhatsApp is told so, and its code is not left valid", async () => {
    meta.notOnWhatsApp.add("994500000005")
    const asked = await askCode({ company: "«Nümunə Tikinti» MMC", name: "Nigar Rzayeva", phone: "050 000 00 05" })
    expect(asked.status).toBe(502)
    expect(asked.body).toMatchObject({ code: "CODE_NOT_SENT", noWhatsApp: true })
    expect(await signupOf("+994500000005")).toMatchObject({ codeHash: null, codeExpiresAt: null })
  })

  it("the day's cap sends people to the request form and tells the owner once", async () => {
    const madeToday = await bypass(() => prisma.trialSignup.count({ where: { finishedAt: { not: null } } }))
    const fill = trial.TRIALS_PER_DAY - madeToday
    await bypass(() => prisma.trialSignup.createMany({
      data: Array.from({ length: fill }, (_, index) => ({
        id: `ts-fill-${index}`, phoneKey: createHash("sha256").update(`fill-${index}`).digest("hex"), phone: `+99450999${String(index).padStart(4, "0")}`,
        companyName: "Dolu", personName: "Dolu", madeOrganizationId: `org-fill-${index}`, finishedAt: new Date(),
      })),
    }))
    const capNotices = () => bell.said.filter((notice) => notice.title.includes("hədd"))
    const before = meta.sent.length
    for (const phone of ["050 000 00 06", "050 000 00 07"]) {
      const full = await askCode({ company: "«Nümunə Əczaçılıq» MMC", name: "Tural İsmayılov", phone })
      expect(full.status).toBe(503)
      expect(full.body.code).toBe("FULL")
    }
    expect(meta.sent).toHaveLength(before)
    await until(async () => (capNotices().length ? true : null), "the owner told of the cap")
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(capNotices()).toHaveLength(1)
    expect(capNotices()[0]).toMatchObject({ organizationId: OWN_ORG, userId: OWNER })
    expect(capNotices()[0].message).toContain(String(trial.TRIALS_PER_DAY))
    await bypass(() => prisma.trialSignup.deleteMany({ where: { id: { startsWith: "ts-fill-" } } }))
  })

  it("the company sees its trial; only its administrator asks for a plan", async () => {
    await bypass(() => prisma.user.create({ data: { id: "user-first-manager", organizationId: firstOrg.id, email: "menecer@numune.test", name: "Menecer", passwordHash: "x", role: "manager" } }))
    as(firstOrg.id, "user-first-manager", "manager")
    const seen = await ownTrial()
    expect(seen.status).toBe(200)
    expect(seen.body.data.mayAsk).toBe(false)
    expect(seen.body.data.trial).toMatchObject({ company: FIRST.company, day: 1, of: 14, daysLeft: 14, ended: false, asked: null, counts: { contacts: 0, leads: 0, deals: 0, people: 2 } })
    // Where to write to LeadDrive: the number the code came from.
    expect(seen.body.data.contact).toEqual({ whatsapp: "994500000099", email: expect.stringContaining("@") })
    expect((await askPlan("professional")).status).toBe(403)
    expect((await call(exportRoute.GET as never, "GET", "/api/v1/trial/export")).status).toBe(403)
    expect(await bypass(() => prisma.planRequest.count({ where: { organizationId: firstOrg.id } }))).toBe(0)

    as(firstOrg.id, firstAdmin.id, "admin")
    expect((await ownTrial()).body.data.mayAsk).toBe(true)
    expect((await askPlan("platinum")).status).toBe(400)
    const asked = await askPlan("professional")
    expect(asked.status).toBe(200)
    // Fourteen days are left: nothing is added.
    expect(asked.body.data).toMatchObject({ plan: "professional", extended: false })
    const requests = await bypass(() => prisma.planRequest.findMany({ where: { organizationId: firstOrg.id } }))
    expect(requests).toEqual([expect.objectContaining({ requestedPlan: "professional", status: "pending", contactName: FIRST.name, contactEmail: FIRST.email, contactPhone: FIRST.e164 })])
    expect((await ownTrial()).body.data.trial.asked).toMatchObject({ plan: "professional" })

    // The owner hears of it: a note on the registration's lead and a line in the bell.
    const told = await until(async () => bell.said.find((notice) => notice.title.includes("tarif") && notice.message.includes(FIRST.company)), "the owner told of the plan request")
    expect(told).toMatchObject({ organizationId: OWN_ORG, userId: OWNER })
    expect(told.message).toContain("professional")
    const row = await signupOf(FIRST.e164)
    const note = await until(() => bypass(() => prisma.activity.findFirst({ where: { organizationId: OWN_ORG, relatedType: "lead", relatedId: row.ownerLeadId } })), "the note on the lead")
    expect(note.subject).toContain("professional")
  })

  it("asking for a plan gives three more days, once, to a trial that has less than that left", async () => {
    as(firstOrg.id, firstAdmin.id, "admin")
    const now = Date.now()
    await setTrial(firstOrg.id, { startedAt: new Date(now - 13 * DAY), endsAt: new Date(now + DAY / 2) })
    const asked = await askPlan("enterprise")
    expect(asked.body.data).toMatchObject({ plan: "enterprise", extended: true })
    expect(Math.abs(Date.parse(asked.body.data.endsAt) - (now + 3 * DAY))).toBeLessThan(60_000)
    const state = trial.readTrialState((await orgById(firstOrg.id)).settings)!
    expect(state.endsAt).toBe(asked.body.data.endsAt)
    expect(state.graceAt).toEqual(expect.any(String))
    // Asking again changes the plan in the one request, and what else the settings held stays.
    expect(await bypass(() => prisma.planRequest.findMany({ where: { organizationId: firstOrg.id }, select: { requestedPlan: true, status: true } }))).toEqual([{ requestedPlan: "enterprise", status: "pending" }])
    expect((await orgById(firstOrg.id)).settings).toMatchObject({ language: "az", timezone: "Asia/Baku" })

    // The days are given once: an ended trial that asks again stays ended.
    await setTrial(firstOrg.id, { startedAt: new Date(now - 20 * DAY), endsAt: new Date(now - DAY), graceAt: new Date(now - 4 * DAY) })
    const later = await askPlan("starter")
    expect(later.body.data).toMatchObject({ plan: "starter", extended: false })
    expect(Date.parse(trial.readTrialState((await orgById(firstOrg.id)).settings)!.endsAt)).toBeLessThan(now)
    const seen = await ownTrial()
    expect(seen.body.data.trial).toMatchObject({ ended: true, daysLeft: 0, asked: { plan: "starter" } })
    // What the proxy closes on: the same date, read the way the session reads it.
    expect(trial.trialEnded(trial.readTrialState((await orgById(firstOrg.id)).settings)?.endsAt)).toBe(true)
  })

  it("an ended trial still gives its data out: one Excel file with what the company typed in", async () => {
    await bypass(async () => {
      const company = await prisma.company.create({ data: { organizationId: firstOrg.id, name: "«Nümunə Müştəri» MMC", voen: "1234567890" } })
      await prisma.contact.create({ data: { organizationId: firstOrg.id, fullName: "Səbinə Quliyeva", phone: "+994500000008", email: "sebine@numune.test", companyId: company.id } })
      await prisma.lead.create({ data: { organizationId: firstOrg.id, contactName: "Elçin Nağıyev", status: "new" } })
    })
    as(firstOrg.id, firstAdmin.id, "admin")
    const answer = await call(exportRoute.GET as never, "GET", "/api/v1/trial/export?lang=az")
    expect(answer.status).toBe(200)
    expect(answer.raw.headers.get("content-type")).toContain("spreadsheetml")
    const ExcelJS = (await import("exceljs")).default
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await answer.raw.arrayBuffer())
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Kontaktlar", "Şirkətlər", "Lidlər", "Sövdələşmələr"])
    const contacts = workbook.getWorksheet("Kontaktlar")!
    expect(contacts.getRow(2).values).toEqual(expect.arrayContaining(["Səbinə Quliyeva", "«Nümunə Müştəri» MMC", "sebine@numune.test", "+994500000008"]))
    expect(workbook.getWorksheet("Şirkətlər")!.getRow(2).values).toEqual(expect.arrayContaining(["«Nümunə Müştəri» MMC", "1234567890"]))
    expect(workbook.getWorksheet("Lidlər")!.getRow(2).values).toEqual(expect.arrayContaining(["Elçin Nağıyev"]))
    // Another company's file has none of it.
    as(second.organization.id, second.admin.id, "admin")
    const other = await call(exportRoute.GET as never, "GET", "/api/v1/trial/export?lang=ru")
    const theirs = new ExcelJS.Workbook()
    await theirs.xlsx.load(await other.raw.arrayBuffer())
    expect(theirs.worksheets.map((sheet) => sheet.name)).toEqual(["Контакты", "Компании", "Лиды", "Сделки"])
    expect(theirs.getWorksheet("Контакты")!.rowCount).toBe(1)
  })

  it("a company that is on no trial has none to see, ask about or take out", async () => {
    as(OWN_ORG, OWNER, "admin")
    expect((await ownTrial()).body.data.trial).toBeNull()
    expect((await askPlan("professional")).status).toBe(409)
    expect((await call(exportRoute.GET as never, "GET", "/api/v1/trial/export")).status).toBe(409)
  })

  it("the owner sees each trial as a row, and only the platform's administrator acts on it", async () => {
    const rows = await ownerTrials.readOwnerTrials()
    expect(rows.map((row) => row.name).sort()).toEqual([FIRST.company, "«Nümunə Dizayn» MMC"].sort())
    const first = rows.find((row) => row.id === firstOrg.id)!
    expect(first).toMatchObject({ ended: true, asked: "starter", leads: 1, contacts: 1, person: FIRST.name, phone: FIRST.e164, leaving: false })
    const fresh = rows.find((row) => row.id === second.organization.id)!
    expect(fresh).toMatchObject({ day: 1, of: 14, daysLeft: 14, ended: false, extended: false, asked: null, leads: 0 })

    // The company's own administrator is nobody here.
    as(firstOrg.id, firstAdmin.id, "admin")
    expect((await ownerDoes(firstOrg.id, { action: "extend" })).status).toBe(403)
    expect(trial.trialEnded(trial.readTrialState((await orgById(firstOrg.id)).settings)?.endsAt)).toBe(true)

    as(OWN_ORG, OWNER, "superadmin")
    expect((await ownerDoes(firstOrg.id, { action: "delete" })).status).toBe(400)
    expect((await ownerDoes("org-nobody", { action: "extend" })).status).toBe(404)
    expect((await ownerDoes(OWN_ORG, { action: "extend" })).status).toBe(409)
    const now = Date.now()
    const extended = await ownerDoes(firstOrg.id, { action: "extend" })
    expect(extended.status).toBe(200)
    // Over already: seven days from now, not from the end that has passed.
    expect(Math.abs(Date.parse(extended.body.data.endsAt) - (now + 7 * DAY))).toBeLessThan(60_000)
    as(firstOrg.id, firstAdmin.id, "admin")
    expect((await ownTrial()).body.data.trial).toMatchObject({ ended: false, daysLeft: 7 })
  })

  it("moved to a plan, the company is a client: the plan and its limits, no trial, its request answered", async () => {
    as(OWN_ORG, OWNER, "superadmin")
    expect((await ownerDoes(firstOrg.id, { action: "plan", plan: "platinum" })).status).toBe(400)
    const moved = await ownerDoes(firstOrg.id, { action: "plan", plan: "professional" })
    expect(moved.status).toBe(200)
    const organization = await orgById(firstOrg.id)
    expect(organization).toMatchObject({ plan: "professional", maxUsers: 25, maxContacts: 10000, isActive: true, deletionScheduledAt: null })
    expect(trial.readTrialState(organization.settings)).toBeNull()
    expect(organization.settings).toMatchObject({ language: "az", timezone: "Asia/Baku" })
    // With the trial gone, so is the trial's AI limit.
    expect(trial.trialAiLimit(organization.settings, null)).toBeNull()
    // What it had in its menu stays as the person chose.
    expect(organization.features).toEqual(expect.arrayContaining(["crm", "sales", "contracts"]))
    expect(await bypass(() => prisma.planRequest.findMany({ where: { organizationId: firstOrg.id }, select: { status: true } }))).toEqual([{ status: "approved" }])
    expect((await ownerTrials.readOwnerTrials()).map((row) => row.id)).toEqual([second.organization.id])
    expect((await ownerDoes(firstOrg.id, { action: "plan", plan: "starter" })).status).toBe(409)
    as(firstOrg.id, firstAdmin.id, "admin")
    expect((await ownTrial()).body.data.trial).toBeNull()
  })

  it("whoever sells is nudged on the third day and two days before the end — each once", async () => {
    const id = second.organization.id
    const now = new Date()
    await setTrial(id, { startedAt: new Date(now.getTime() - 2 * DAY - 60_000), endsAt: new Date(now.getTime() + 12 * DAY - 60_000) })
    await bypass(() => prisma.lead.create({ data: { organizationId: id, contactName: "Sınaq lidi", status: "new" } }))
    const nudges = () => bell.said.filter((notice) => notice.title.startsWith("Sınaq, ") && notice.title.includes("«Nümunə Dizayn» MMC"))
    expect(await ownerTrials.runTrialUpkeep(now)).toEqual({ nudged: 1, marked: 0 })
    expect(nudges()).toHaveLength(1)
    expect(nudges()[0]).toMatchObject({ organizationId: OWN_ORG, userId: OWNER, title: "Sınaq, 3-ci gün · «Nümunə Dizayn» MMC" })
    expect(nudges()[0].message).toContain("Lidlər: 1")
    // An hour later it is still the third day: nothing more is said.
    expect(await ownerTrials.runTrialUpkeep(new Date(now.getTime() + 60 * 60_000))).toEqual({ nudged: 0, marked: 0 })
    expect(nudges()).toHaveLength(1)

    // Two days before the end, and nobody has signed in for a week: the other message.
    await setTrial(id, { startedAt: new Date(now.getTime() - 12 * DAY - 60_000), endsAt: new Date(now.getTime() + 2 * DAY - 60_000) })
    await bypass(() => prisma.user.updateMany({ where: { organizationId: id }, data: { lastLogin: new Date(now.getTime() - 8 * DAY) } }))
    expect(await ownerTrials.runTrialUpkeep(now)).toEqual({ nudged: 1, marked: 0 })
    expect(nudges()).toHaveLength(2)
    expect(nudges()[1].message).toContain("8 gün girmir")
    expect(await ownerTrials.runTrialUpkeep(new Date(now.getTime() + 60 * 60_000))).toEqual({ nudged: 0, marked: 0 })
  })

  it("thirty days after the end the company is marked for deletion, once, and «+7 days» brings it back", async () => {
    const id = second.organization.id
    const now = new Date()
    // Twenty-nine days after the end: kept.
    await setTrial(id, { startedAt: new Date(now.getTime() - 43 * DAY), endsAt: new Date(now.getTime() - 29 * DAY) })
    await bypass(() => prisma.trialSignup.updateMany({ where: { madeOrganizationId: id }, data: { finishedAt: new Date(now.getTime() - 43 * DAY) } }))
    expect((await ownerTrials.runTrialUpkeep(now)).marked).toBe(0)
    expect(await orgById(id)).toMatchObject({ isActive: true, deletionScheduledAt: null })

    await setTrial(id, { startedAt: new Date(now.getTime() - 45 * DAY), endsAt: new Date(now.getTime() - 31 * DAY) })
    await bypass(() => prisma.trialSignup.updateMany({ where: { madeOrganizationId: id }, data: { finishedAt: new Date(now.getTime() - 45 * DAY) } }))
    expect((await ownerTrials.runTrialUpkeep(now)).marked).toBe(1)
    const marked = await orgById(id)
    expect(marked.isActive).toBe(false)
    expect(marked.deletionScheduledAt).toBeInstanceOf(Date)
    // Nothing of it was deleted: the people and the data are there.
    expect(await bypass(() => prisma.user.count({ where: { organizationId: id } }))).toBe(1)
    expect(await bypass(() => prisma.lead.count({ where: { organizationId: id } }))).toBe(1)
    expect((await ownerTrials.runTrialUpkeep(now)).marked).toBe(0)
    expect((await ownerTrials.readOwnerTrials(now)).find((row) => row.id === id)).toMatchObject({ ended: true, leaving: true })

    as(OWN_ORG, OWNER, "superadmin")
    expect((await ownerDoes(id, { action: "extend" })).status).toBe(200)
    expect(await orgById(id)).toMatchObject({ isActive: true, deletionScheduledAt: null })
    expect((await ownerTrials.readOwnerTrials()).find((row) => row.id === id)).toMatchObject({ ended: false, leaving: false, daysLeft: 7 })
    // And the upkeep looks at it again when its time comes, not before.
    expect((await ownerTrials.runTrialUpkeep()).marked).toBe(0)
    expect(await bypass(() => prisma.trialSignup.findFirst({ where: { madeOrganizationId: id }, select: { markedAt: true } }))).toEqual({ markedAt: null })
  })
})

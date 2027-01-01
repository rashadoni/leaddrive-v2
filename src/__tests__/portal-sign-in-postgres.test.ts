/**
 * Who can sign in to the customer portal, on a real Postgres under the tenant policy (src/lib/portal-access.ts):
 * a contact's new e-mail ends the old sign-in, only an administrator keeps or opens the access, and another company
 * that wrote the same address into its contacts does not stand in front of the customer's own.
 *
 * Real: the contact route and its command, the four portal routes, the passwords, the sessions, the login limiter.
 * Replaced: who is signed in to the CRM, the mail provider, and the recipient's mail allowance (ten minutes long).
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
import bcrypt from "bcryptjs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.PERSON_CARD_TEST_DATABASE_URL
if (!adminUrl && process.env.PERSON_CARD_DB_GATE === "required") throw new Error("PERSON_CARD_TEST_DATABASE_URL is required by the person card database gate")

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "portal-sign-in-test-secret"
  const admin = process.env.PERSON_CARD_TEST_DATABASE_URL
  if (!admin) return null
  const name = `portal_sign_in_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "portal-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})

const crm = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => crm.session }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
const browser = vi.hoisted(() => ({ token: "" }))
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === "portal-token" && browser.token ? { value: browser.token } : undefined) }),
}))
const post = vi.hoisted(() => ({ letters: [] as Array<{ to: string; subject: string; text: string; organizationId: string }> }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendEmail: async (letter: { to: string; subject: string; text: string; organizationId: string }) => { post.letters.push(letter); return { success: true } },
}))
vi.mock("@/lib/public-abuse-guard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  consumePublicRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0, unavailable: false }),
  reservePublicAction: async () => ({ allowed: true, retryAfterSeconds: 0, unavailable: false }),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const SHOP = "org-portal-shop"
const RIVAL = "org-portal-rival"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string): void {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "portal-sign-in-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

;(scratch ? describe : describe.skip)("signing in to the customer portal on a real Postgres", () => {
  type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let contactRoute!: typeof import("@/app/api/v1/contacts/[id]/route")
  let login!: typeof import("@/app/api/v1/public/portal-auth/route").POST
  let register!: typeof import("@/app/api/v1/public/portal-auth/register/route").POST
  let forgot!: typeof import("@/app/api/v1/public/portal-auth/forgot-password/route").POST
  let setPassword!: typeof import("@/app/api/v1/public/portal-auth/set-password/route").POST
  let getPortalUser!: typeof import("@/lib/portal-auth").getPortalUser
  let created = false
  let n = 0

  const PASSWORD = "Customer-pass-2027" // gitleaks:allow — synthetic
  const bypass = <T,>(fn: () => Promise<T>) => rls.runWithRlsBypass(fn) as Promise<T>
  const as = (role: string) => { crm.session = { user: { id: `${role}-1`, organizationId: SHOP, role, email: `${role}@example.com`, name: role } } }
  const ask = (handler: (req: NextRequest) => Promise<Response>, body: Json, headers: Record<string, string> = {}) =>
    handler(new NextRequest("http://localhost:3000/api/v1/public/portal-auth", { method: "POST", body: JSON.stringify(body), headers }))
  const edit = async (id: string, body: Json) =>
    (await contactRoute.PUT(new NextRequest(`http://localhost:3000/api/v1/contacts/${id}`, { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })).status
  const row = (id: string) => bypass(async () => await prisma.contact.findUniqueOrThrow({
    where: { id }, select: { email: true, phone: true, portalAccessEnabled: true, portalPasswordHash: true, portalVerificationToken: true },
  }))
  const customer = async (data: Json = {}) => {
    const id = `c-${++n}`
    const email = (data.email as string) ?? `${id}@customer.test`
    const { password = PASSWORD, ...rest } = data
    await bypass(async () => await prisma.contact.create({ data: {
      id, organizationId: SHOP, fullName: `Customer ${n}`, email, portalAccessEnabled: true,
      portalPasswordHash: password ? await bcrypt.hash(password as string, 4) : null, ...rest,
    } }))
    return { id, email }
  }
  const linkIn = (letter: { text: string }) => decodeURIComponent(/token=([^&\s]+)/.exec(letter.text)![1])
  const enter = async (email: string, password = PASSWORD, headers: Record<string, string> = {}) => {
    const response = await ask(login, { email, password }, headers)
    const body = await response.json()
    return { status: response.status, token: body.token as string | undefined, contactId: body.data?.contactId as string | undefined, cookies: response.headers.getSetCookie() }
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'portal-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    created = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `INSERT INTO "organizations" ("id","name","slug","updatedAt") VALUES ('${SHOP}','Mağaza','${SHOP}',now()), ('${RIVAL}','Rəqib','${RIVAL}',now());
      ${["contacts", "audit_logs", "field_permissions"].map(tenantPolicy).join("\n")}
      GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)
    ;({ prisma } = await import("@/lib/prisma"))
    rls = await import("@/lib/rls-context")
    contactRoute = await import("@/app/api/v1/contacts/[id]/route")
    login = (await import("@/app/api/v1/public/portal-auth/route")).POST
    register = (await import("@/app/api/v1/public/portal-auth/register/route")).POST
    forgot = (await import("@/app/api/v1/public/portal-auth/forgot-password/route")).POST
    setPassword = (await import("@/app/api/v1/public/portal-auth/set-password/route")).POST
    ;({ getPortalUser } = await import("@/lib/portal-auth"))
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (!created) return
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(() => { post.letters = []; browser.token = ""; as("sales") })

  it("an employee who writes his own e-mail on the card does not become the customer", async () => {
    const { id, email } = await customer()
    const before = await enter(email)
    expect(before).toMatchObject({ status: 200, contactId: id })
    browser.token = before.token!
    expect(await getPortalUser()).toMatchObject({ contactId: id })
    await ask(forgot, { email })
    const oldLink = linkIn(post.letters[0])
    post.letters = []

    // The form sends the switch with every save, as it stood.
    expect(await edit(id, { email: "seller@shop.test", portalAccessEnabled: true })).toBe(200)

    expect(await row(id)).toMatchObject({ email: "seller@shop.test", portalAccessEnabled: false, portalPasswordHash: null, portalVerificationToken: null })
    expect(await getPortalUser()).toBeNull()
    expect((await enter(email)).status).toBe(401)
    expect((await enter("seller@shop.test")).status).toBe(401)
    expect((await ask(setPassword, { token: oldLink, password: "New-pass-2027", confirmPassword: "New-pass-2027" })).status).toBe(400)

    // Neither a reset nor a first registration reaches the new address, and he cannot switch the portal on himself.
    expect(await edit(id, { portalAccessEnabled: true })).toBe(403)
    expect(await edit(id, { phone: "+994500000003", portalAccessEnabled: true })).toBe(200)
    expect((await row(id)).portalAccessEnabled).toBe(false)
    await ask(forgot, { email: "seller@shop.test" })
    await ask(register, { email: "seller@shop.test" })
    expect(post.letters).toEqual([])
  })

  it("an administrator who corrects the address keeps the access open, and the new address gets a new password", async () => {
    const { id, email } = await customer()
    as("admin")
    expect(await edit(id, { email: "right@customer.test" })).toBe(200)
    expect(await row(id)).toMatchObject({ portalAccessEnabled: true, portalPasswordHash: null })
    expect((await enter(email)).status).toBe(401)

    await ask(register, { email: "right@customer.test" })
    expect(post.letters.map((letter) => letter.to)).toEqual(["right@customer.test"])
    expect((await ask(setPassword, { token: linkIn(post.letters[0]), password: "New-pass-2027", confirmPassword: "New-pass-2027" })).status).toBe(200)
    expect(await enter("right@customer.test", "New-pass-2027")).toMatchObject({ status: 200, contactId: id })
  })

  it("a save that leaves the address as it is ends nothing", async () => {
    const { id, email } = await customer()
    expect(await edit(id, { email, phone: "+994500000001" })).toBe(200)
    expect(await edit(id, { phone: "+994500000002" })).toBe(200)
    expect(await row(id)).toMatchObject({ phone: "+994500000002", portalAccessEnabled: true })
    expect(await enter(email)).toMatchObject({ status: 200, contactId: id })
    expect(await edit("no-such-contact", { email: "x@y.test" })).toBe(404)
  })

  it("a link asked for while the address was being changed does not open the card", async () => {
    const { id } = await customer()
    const stale = await bypass(async () => await prisma.contact.findUniqueOrThrow({ where: { id } }))
    as("admin")
    await edit(id, { email: "moved@customer.test" })
    const { issuePortalPasswordLink } = await import("@/lib/portal-password-link")
    expect(await rls.runWithTenant(SHOP, () => issuePortalPasswordLink(stale))).toEqual({ ok: false, reason: "delivery_failed" })
    expect(post.letters).toEqual([])
    expect((await row(id)).portalVerificationToken).toBeNull()
  })

  it.each([["before", -1], ["after", 1]])("a rival that wrote the same customer into its contacts %s does not take the sign-in", async (_when, side) => {
    const email = `shared-${side}@customer.test`
    const at = (day: number) => new Date(Date.UTC(2026, 5, 15 + day))
    const own = await customer({ email, createdAt: at(0) })
    const rival = await customer({ email, organizationId: RIVAL, password: "Rival-pass-2027", createdAt: at(side as number) })

    expect(await enter(email)).toMatchObject({ status: 200, contactId: own.id })
    expect(await enter(email, "Rival-pass-2027")).toMatchObject({ status: 200, contactId: rival.id })
    expect((await enter(email, "neither")).status).toBe(401)

    // Each company writes under its own name; the customer's own link changes only his own account.
    await ask(forgot, { email })
    expect(post.letters.map((letter) => letter.organizationId).sort()).toEqual([RIVAL, SHOP].sort())
    const link = linkIn(post.letters.find((letter) => letter.organizationId === SHOP)!)
    expect((await ask(setPassword, { token: link, password: "New-pass-2027", confirmPassword: "New-pass-2027" })).status).toBe(200)
    expect(await bcrypt.compare("New-pass-2027", (await row(own.id)).portalPasswordHash!)).toBe(true)
    expect(await bcrypt.compare("Rival-pass-2027", (await row(rival.id)).portalPasswordHash!)).toBe(true)
  })

  it("a first registration is answered by the company that has no password yet, not stopped by the one that has", async () => {
    const email = "first@customer.test"
    await customer({ email, organizationId: RIVAL, createdAt: new Date("2026-01-01") })
    await customer({ email, password: null })
    await ask(register, { email })
    expect(post.letters.map((letter) => letter.organizationId)).toEqual([SHOP])
  })

  it("six wrong passwords end the same way for a customer and for a stranger", async () => {
    const { email } = await customer()
    const tries = async (who: string) => { const out: number[] = []; for (let i = 0; i < 6; i += 1) out.push((await enter(who, "wrong")).status); return out }
    const known = await tries(email)
    expect(known).toEqual([401, 401, 401, 401, 401, 429])
    expect(await tries("stranger@nowhere.test")).toEqual(known)
  })

  const from = (address: string, more: Record<string, string> = {}) => ({ "x-real-ip": address, ...more })

  it("a stranger who spends his tries does not keep the customer out", async () => {
    const { id, email } = await customer()
    for (let i = 0; i < 5; i += 1) expect((await enter(email, "wrong", from("198.51.100.1"))).status).toBe(401)
    expect((await enter(email, PASSWORD, from("198.51.100.1"))).status).toBe(429)
    expect(await enter(email, PASSWORD, from("203.0.113.1"))).toMatchObject({ status: 200, contactId: id })
    // Rotating inside one IPv6 network is still one stranger.
    const tries: number[] = []
    for (let i = 1; i <= 6; i += 1) tries.push((await enter(email, "wrong", from(`2001:db8:0:7::${i}`))).status)
    expect(tries).toEqual([401, 401, 401, 401, 401, 429])
  })

  it("guessing from many networks meets a wall that the customer's own browser is not behind", async () => {
    const { id, email } = await customer()
    const own = (await enter(email, PASSWORD, from("203.0.113.1"))).cookies.find((cookie) => cookie.startsWith("portal-device="))!
    expect(own).toMatch(/HttpOnly/i)
    const cookie = own.split(";")[0]
    const tries: number[] = []
    for (let i = 1; i <= 20; i += 1) tries.push((await enter(email, "wrong", from(`198.51.100.${i}`))).status)
    expect(tries.slice(0, 19)).toEqual(Array(19).fill(401))
    expect(tries[19]).toBe(429)
    expect((await enter(email, PASSWORD, from("203.0.113.1"))).status).toBe(429)
    expect(await enter(email, PASSWORD, from("203.0.113.1", { cookie }))).toMatchObject({ status: 200, contactId: id })

    // It is this customer's browser only, it cannot be invented, and it guesses no faster than anybody.
    const other = await customer()
    for (let i = 1; i <= 20; i += 1) await enter(other.email, "wrong", from(`192.0.2.${i}`))
    expect((await enter(other.email, PASSWORD, from("203.0.113.2", { cookie }))).status).toBe(429)
    expect((await enter(email, PASSWORD, from("203.0.113.2", { cookie: "portal-device=abc.def" }))).status).toBe(429)
    const guesses: number[] = []
    for (let i = 0; i < 5; i += 1) guesses.push((await enter(email, "wrong", from("203.0.113.1", { cookie }))).status)
    expect(guesses).toEqual([401, 401, 401, 401, 429])
  })

  it("another site's page signs nobody in, by password or by link; the portal's own page and the mobile app do", async () => {
    const { email } = await customer()
    await ask(forgot, { email })
    const link = linkIn(post.letters[0])
    const words = { token: link, password: "New-pass-2027", confirmPassword: "New-pass-2027" }
    for (const headers of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.test" }, { origin: "null" }] as Record<string, string>[]) {
      const answer = await enter(email, PASSWORD, headers)
      expect([answer.status, answer.cookies]).toEqual([403, []])
      expect((await ask(setPassword, words, headers)).status).toBe(403)
    }
    expect((await enter(email, PASSWORD, { "sec-fetch-site": "same-origin", origin: "http://localhost:3000" })).status).toBe(200)
    expect((await enter(email, PASSWORD, { host: "portal.test", origin: "https://portal.test" })).status).toBe(200)
    expect((await enter(email)).status).toBe(200)
  })

  it("the link is checked by a header, never by the address", async () => {
    const { email } = await customer()
    await ask(forgot, { email })
    const link = linkIn(post.letters[0])
    const { GET } = await import("@/app/api/v1/public/portal-auth/set-password/route")
    const at = "http://localhost:3000/api/v1/public/portal-auth/set-password"
    expect((await GET(new NextRequest(`${at}?token=${link}`))).status).toBe(400)
    const answer = await GET(new NextRequest(at, { headers: { "x-portal-link": link } }))
    expect(await answer.json()).toMatchObject({ success: true, data: { email, mode: "reset" } })
  })
})

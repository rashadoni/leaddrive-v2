/**
 * The platform administration's own sign-in (src/lib/platform-admin) on a real Postgres, as an
 * application role without BYPASSRLS, over the migration itself — the real routes and the real WebAuthn
 * verification; the «finger» is a software key that signs what a browser would (fixtures/soft-authenticator).
 *
 *  - The first device gets in only by a link made in the old administration plus the code from a letter;
 *    five wrong codes end it, and a second link is not given once a device is in.
 *  - It also gets in from the sign-in page itself: the administrator's own password, whatever other
 *    companies the same e-mail has accounts in, and the letter after it — never once a device is in.
 *  - A finger opens a session and the administration answers to it; the same answer sent twice, one made
 *    for another site, one without the finger and one from an unknown device open nothing.
 *  - A change is taken only from a page of the administration's own address, and leaves a journal line.
 *  - Another device needs the letter AND a fresh finger; a removed one signs in no more and what was open
 *    on it stops answering at once; the last one cannot be removed.
 *  - A paper code works once, after the letter only, and its session can do nothing but add a device —
 *    which removes every earlier one. Two uses of one code at the same moment: one session.
 *  - 30 minutes without work or 12 hours end a session.
 *  - The old password closes only after two devices have signed in and paper exists; from then on the CRM
 *    session of the same person is an ordinary administrator's.
 *  - «Открыть CRM» of a client: a reason first, a ticket that works once, an administrator's session of
 *    that one company for half an hour — and it ends the moment the visit, the device or its session does.
 *    The visitor's row can never sign in by itself, and nobody at the client manages it.
 *  - The journal cannot be changed or removed, and no tenant context reads any of the six tables.
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   PLATFORM_ADMIN_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped; `PLATFORM_ADMIN_DB_GATE=required` (CI) makes that a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, type NextResponse } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import bcrypt from "bcryptjs"
import { SoftAuthenticator } from "./fixtures/soft-authenticator"

const adminUrl = process.env.PLATFORM_ADMIN_TEST_DATABASE_URL
if (!adminUrl && process.env.PLATFORM_ADMIN_DB_GATE === "required") {
  throw new Error("PLATFORM_ADMIN_TEST_DATABASE_URL is required by the platform sign-in database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.PLATFORM_ADMIN_TEST_DATABASE_URL
  if (!admin) return null
  const name = `platform_admin_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "platform-admin-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_SECRET = "platform-admin-test-secret-not-a-real-one"
  return { name, role, adminDb: db.toString() }
})

const outside = vi.hoisted(() => ({
  letters: [] as { to: string; subject: string; html: string; organizationId?: string; oneTimeLink?: boolean }[],
  telegram: [] as { chatId: string; text: string }[],
  nextAuth: null as any, // eslint-disable-line @typescript-eslint/no-explicit-any -- next-auth's own config
  crm: null as null | { orgId: string; userId: string; role: string; email: string; name: string; platformVisit?: unknown },
}))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (letter: (typeof outside.letters)[number]) => { outside.letters.push(letter); return { success: true } }) }))
vi.mock("@/lib/telegram-staff/bot-api", () => ({ sendMessage: vi.fn(async (_token: string, chatId: string, text: string) => { outside.telegram.push({ chatId, text }) }) }))
vi.mock("@/lib/telegram-staff/bot-config", () => ({ decryptBotToken: vi.fn(() => "token") }))
vi.mock("next-auth", () => ({ default: vi.fn((config: unknown) => { outside.nextAuth = config; return { handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() } }) }))
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((config: unknown) => config) }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (outside.crm ? { user: { ...outside.crm, id: outside.crm.userId, organizationId: outside.crm.orgId } } : null)) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "prisma/migrations/20270214090000_platform_admin_sign_in/migration.sql"
const VISITS = "prisma/migrations/20270214100000_platform_visits/migration.sql"
const TABLES = ["platform_visits", "platform_admins", "platform_passkeys", "platform_sessions", "platform_sign_in_steps", "platform_recovery_codes", "platform_events"]
const ORIGIN = "https://admin.leaddrivecrm.org"
const RP = "admin.leaddrivecrm.org"
const ORG = "org-platform"
const CLIENT = "org-client"
const OWNER = "user-platform-owner"
const OWNER_ELSEWHERE = "user-owner-elsewhere"
const STAFF = "user-platform-staff"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "platform-admin-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

/** One browser: its cookies, its device, the address it comes from. */
class Browser {
  cookies = new Map<string, string>()
  constructor(readonly device: SoftAuthenticator, readonly ua: string, readonly ip: string) {}
  request(url: string, method: string, body?: unknown, headers: Record<string, string> = {}): NextRequest {
    return new NextRequest(`${ORIGIN}${url}`, {
      method,
      headers: {
        "x-platform-admin": "1", "user-agent": this.ua, "x-real-ip": this.ip, origin: ORIGIN,
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }
  async send(handler: (req: NextRequest, ctx?: never) => Promise<Response>, url: string, method: string, body?: unknown, params?: Record<string, string>, headers?: Record<string, string>) {
    const response = await handler(this.request(url, method, body, headers), (params ? { params: Promise.resolve(params) } : undefined) as never) as NextResponse
    for (const cookie of response.cookies?.getAll?.() ?? []) {
      if (cookie.value) this.cookies.set(cookie.name, cookie.value)
      else this.cookies.delete(cookie.name)
    }
    return { status: response.status, body: await response.json().catch(() => null), response }
  }
}

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36"

;(scratch ? describe : describe.skip)("the platform administration's own sign-in — on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let secrets!: typeof import("@/lib/platform-admin/secrets")
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers of different shapes
  const routes = {} as Record<"setup" | "first" | "finger" | "fingerCheck" | "letter" | "letterCheck" | "paper" | "devices" | "devicesCheck" | "device" | "paperCodes" | "password" | "alerts" | "signOut" | "touch" | "modules" | "visits" | "leave" | "users" | "user", Record<string, any>>
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the app's prisma is untyped, so are its rows
  const bypass = (fn: () => Promise<any>): Promise<any> => rls.runWithRlsBypass(fn)
  let address = 0 // each browser from its own: the per-address minute limit is not what these cases are about
  const mac = () => new Browser(new SoftAuthenticator(ORIGIN, RP), MAC, `198.51.100.${++address}`)
  /** The letters' own limits are one case's business; everywhere else a minute has passed. */
  const anHourPasses = () => bypass(() => prisma.platformSignInStep.updateMany({ data: { mailSentAt: new Date(Date.now() - 2 * 3_600_000) } }))
  // Alerts are letters too, and they leave after the answer: the code is in the newest letter that has one.
  const lastCode = () => outside.letters.map((letter) => /letter-spacing:4px">(\d{6})</.exec(letter.html)?.[1]).filter(Boolean).at(-1)!
  const changeModules = (browser: Browser, headers?: Record<string, string>) =>
    browser.send(routes.modules.PATCH, `/api/v1/admin/tenants/${CLIENT}/modules`, "PATCH", { ids: ["booking"], enabled: true }, { id: CLIENT }, headers)
  const mayWork = async (browser: Browser) => (await browser.send(routes.touch.POST, "/api/v1/platform/touch", "POST", {})).status === 200

  async function letter(browser: Browser, setup?: string) {
    await anHourPasses()
    const sent = await browser.send(routes.letter.POST, "/api/v1/platform/device-code", "POST", setup ? { setup } : {})
    expect(sent.status).toBe(200)
    return browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: lastCode() })
  }
  async function addDevice(browser: Browser, device = browser.device, kind: "this" | "phone" = "this", replaces?: string) {
    const start = await browser.send(routes.devices.POST, "/api/v1/platform/devices", "POST", { kind })
    if (start.status !== 200) return start
    return browser.send(routes.devicesCheck.POST, "/api/v1/platform/devices/check", "POST", { kind, replaces, response: device.create(start.body.options.challenge) })
  }
  async function signIn(browser: Browser, options: Parameters<SoftAuthenticator["get"]>[1] = {}) {
    const start = await browser.send(routes.finger.POST, "/api/v1/platform/finger", "POST", {})
    return browser.send(routes.fingerCheck.POST, "/api/v1/platform/finger/check", "POST", { response: browser.device.get(start.body.options.challenge, options) })
  }
  async function setupLink(): Promise<{ status: number; token?: string }> {
    outside.crm = { orgId: ORG, userId: OWNER, role: "superadmin", email: "owner@example.test", name: "Rəşad" }
    const response = await routes.setup.POST(new NextRequest("https://app.leaddrivecrm.org/api/v1/admin/platform-sign-in", { method: "POST" })) as NextResponse
    outside.crm = null
    const body = await response.json()
    return { status: response.status, token: body.url?.split("#")[1] }
  }
  /** A Mac with the first device in and signed in. */
  async function firstMac(): Promise<Browser> {
    const browser = mac()
    await letter(browser, (await setupLink()).token)
    expect((await addDevice(browser)).status).toBe(200)
    return browser
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'platform-admin-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what the schema would make of it: policies, checks and the journal's triggers.
    sql(scratch!.adminDb, TABLES.map((table) => `DROP TABLE "${table}" CASCADE;`).join("\n"))
    sql(scratch!.adminDb, `ALTER TABLE "users" DROP COLUMN "platformSupport"`)
    for (const file of [MIGRATION, VISITS]) sql(scratch!.adminDb, readFileSync(path.join(ROOT, file), "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    secrets = await import("@/lib/platform-admin/secrets")
    routes.setup = await import("@/app/api/v1/admin/platform-sign-in/route")
    routes.first = await import("@/app/api/v1/platform/first-sign-in/route")
    routes.finger = await import("@/app/api/v1/platform/finger/route")
    routes.fingerCheck = await import("@/app/api/v1/platform/finger/check/route")
    routes.letter = await import("@/app/api/v1/platform/device-code/route")
    routes.letterCheck = await import("@/app/api/v1/platform/device-code/check/route")
    routes.paper = await import("@/app/api/v1/platform/paper/route")
    routes.devices = await import("@/app/api/v1/platform/devices/route")
    routes.devicesCheck = await import("@/app/api/v1/platform/devices/check/route")
    routes.device = await import("@/app/api/v1/platform/devices/[id]/route")
    routes.paperCodes = await import("@/app/api/v1/platform/paper-codes/route")
    routes.password = await import("@/app/api/v1/platform/password-sign-in/route")
    routes.alerts = await import("@/app/api/v1/platform/alerts/route")
    routes.signOut = await import("@/app/api/v1/platform/sign-out/route")
    routes.touch = await import("@/app/api/v1/platform/touch/route")
    routes.modules = await import("@/app/api/v1/admin/tenants/[id]/modules/route")

    routes.visits = await import("@/app/api/v1/platform/visits/route")
    routes.leave = await import("@/app/api/v1/platform-visit/leave/route")
    routes.users = await import("@/app/api/v1/users/route")
    routes.user = await import("@/app/api/v1/users/[id]/route")
    await vi.importActual("@/lib/auth")

    await bypass(async () => {
      for (const id of [ORG, CLIENT]) await prisma.organization.create({ data: { id, name: id, slug: id } })
      const person = (id: string, organizationId: string, role: string, email: string) =>
        prisma.user.create({ data: { id, organizationId, role, email, name: id, passwordHash: "x" } })
      await person(OWNER, ORG, "superadmin", "owner@example.test")
      await person(STAFF, ORG, "admin", "staff@example.test")
      await person(OWNER_ELSEWHERE, CLIENT, "admin", "owner@example.test")
      const bot = await prisma.telegramStaffBot.create({ data: { organizationId: CLIENT, tokenCiphertext: "x", telegramBotId: "1", botUsername: "bot", webhookSecretHash: "s", isActive: true } as never })
      await prisma.telegramStaffLink.create({ data: { organizationId: CLIENT, botId: bot.id, userId: OWNER_ELSEWHERE, telegramUserId: "77", chatId: "77" } as never })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  }, 60_000)

  beforeEach(async () => {
    outside.letters.length = 0
    outside.telegram.length = 0
    outside.crm = null
    await bypass(() => prisma.user.deleteMany({ where: { platformSupport: true } }))
    await bypass(() => prisma.organization.updateMany({ where: { id: CLIENT }, data: { isActive: true } }))
    await bypass(() => prisma.platformAdmin.deleteMany({}))
    await bypass(() => prisma.platformSignInStep.deleteMany({}))
  })

  it("lets the first device in by the old administration's link and the letter, once", async () => {
    const browser = mac()
    expect((await addDevice(browser)).body).toEqual({ code: "CODE_FIRST" })

    const link = await setupLink()
    expect(link.token).toBeTruthy()
    const sent = await browser.send(routes.letter.POST, "/api/v1/platform/device-code", "POST", { setup: link.token })
    expect(sent.status).toBe(200)
    expect(outside.letters).toHaveLength(1)
    expect(outside.letters[0]).toMatchObject({ to: "owner@example.test", oneTimeLink: true })
    // His company's staff read its mail log: the letter does not touch the company at all.
    expect(outside.letters[0].organizationId).toBeUndefined()

    expect((await addDevice(browser)).body).toEqual({ code: "CODE_FIRST" })
    const wrong = lastCode() === "000000" ? "000001" : "000000"
    expect((await browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: wrong })).body).toEqual({ code: "WRONG_CODE" })
    expect((await browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: lastCode() })).status).toBe(200)
    expect((await addDevice(browser)).body).toMatchObject({ ok: true, first: true })
    expect(await mayWork(browser)).toBe(true)

    expect((await setupLink()).status).toBe(409)
    const second = mac()
    expect((await second.send(routes.letter.POST, "/api/v1/platform/device-code", "POST", { setup: link.token })).body).toEqual({ code: "EXPIRED" })
  })

  it("starts the first device from the sign-in page by the administrator's own password, not another company's", async () => {
    const page = await import("@/lib/platform-admin/devices")
    const setPassword = (id: string, password: string) => bypass(async () => prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 4) } }))
    await setPassword(OWNER, "leaddrive-fixture")
    await setPassword(OWNER_ELSEWHERE, "elsewhere-fixture")
    await setPassword(STAFF, "staff-fixture")
    const first = (browser: Browser, email: string, password: string) =>
      browser.send(routes.first.POST, "/api/v1/platform/first-sign-in", "POST", { email, password })
    expect(await page.firstSignInOpen()).toBe(true)

    const browser = mac()
    // The same e-mail's account in another company, and a colleague's: neither is the administrator's.
    expect((await first(browser, "owner@example.test", "elsewhere-fixture")).body).toEqual({ code: "WRONG_PASSWORD" })
    expect((await first(browser, "staff@example.test", "staff-fixture")).body).toEqual({ code: "WRONG_PASSWORD" })
    expect(outside.letters).toHaveLength(0)

    const started = await first(browser, " Owner@Example.test ", "leaddrive-fixture")
    expect(started.status).toBe(200)
    expect(outside.letters.at(-1)).toMatchObject({ to: "owner@example.test", oneTimeLink: true })
    // The password alone opens nothing and adds nothing.
    expect(await mayWork(browser)).toBe(false)
    expect((await addDevice(browser)).body).toEqual({ code: "CODE_FIRST" })
    expect((await browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: lastCode() })).status).toBe(200)
    expect((await addDevice(browser)).body).toMatchObject({ ok: true, first: true })
    expect(await mayWork(browser)).toBe(true)

    expect(await page.firstSignInOpen()).toBe(false)
    expect((await first(mac(), "owner@example.test", "leaddrive-fixture")).body).toEqual({ code: "ALREADY_SET_UP" })
    const refused = await bypass(() => prisma.platformEvent.count({ where: { kind: "sign_in_refused", detail: { path: ["reason"], equals: "password" } } }))
    expect(refused).toBe(2)
  })

  it("stops the guessing of that password, and asks an account with a second factor to go the old way", async () => {
    const first = (browser: Browser, password: string) =>
      browser.send(routes.first.POST, "/api/v1/platform/first-sign-in", "POST", { email: "owner@example.test", password })
    await bypass(async () => prisma.user.update({ where: { id: OWNER }, data: { passwordHash: await bcrypt.hash("leaddrive-fixture", 4), totpEnabled: true } }))
    expect((await first(mac(), "leaddrive-fixture")).body).toEqual({ code: "SECOND_FACTOR" })
    await bypass(() => prisma.user.update({ where: { id: OWNER }, data: { totpEnabled: false } }))

    const guesser = mac()
    const tries = await Promise.all(Array.from({ length: 8 }, (_, i) => first(guesser, `guess-${i}`)))
    expect(tries.filter((answer) => answer.body.code === "WRONG_PASSWORD")).toHaveLength(5)
    for (let i = 0; i < 20; i++) await first(mac(), `guess-${i}`) // each from its own address
    expect((await first(mac(), "leaddrive-fixture")).body).toEqual({ code: "TOO_MANY" })

    await bypass(() => prisma.platformAdmin.upsert({ where: { userId: OWNER }, create: { userId: OWNER, passwordSignInOffAt: new Date() }, update: { passwordSignInOffAt: new Date() } }))
    expect((await first(mac(), "leaddrive-fixture")).body).toEqual({ code: "ALREADY_SET_UP" })
  })

  it("ends a letter after five wrong codes, however fast they come, and does not send letters without end", async () => {
    const browser = mac()
    const link = await setupLink()
    await browser.send(routes.letter.POST, "/api/v1/platform/device-code", "POST", { setup: link.token })
    const right = lastCode()
    const wrong = right === "000000" ? "000001" : "000000"
    const tries = await Promise.all(Array.from({ length: 9 }, () => browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: wrong })))
    expect(tries.filter((answer) => answer.body.code === "WRONG_CODE")).toHaveLength(5)
    expect((await browser.send(routes.letterCheck.POST, "/api/v1/platform/device-code/check", "POST", { code: right })).body).toEqual({ code: "TOO_MANY" })
    expect((await browser.send(routes.letter.POST, "/api/v1/platform/device-code", "POST", { setup: link.token })).body).toEqual({ code: "TOO_MANY" })
    expect(outside.letters).toHaveLength(1)
  })

  it("opens by a finger and by nothing that only looks like one", async () => {
    const browser = await firstMac()
    await browser.send(routes.signOut.POST, "/api/v1/platform/sign-out", "POST", {})
    expect(await mayWork(browser)).toBe(false)
    expect((await changeModules(browser)).status).toBe(401)

    expect((await signIn(browser, { origin: "https://admin.leaddrivecrm.org.example.com" })).body).toEqual({ code: "REFUSED" })
    expect((await signIn(browser, { rpId: "leaddrivecrm.org" })).body).toEqual({ code: "REFUSED" })
    expect((await signIn(browser, { userVerified: false })).body).toEqual({ code: "REFUSED" })
    expect((await signIn(mac())).body).toEqual({ code: "UNKNOWN_DEVICE" })
    expect(await mayWork(browser)).toBe(false)

    const start = await browser.send(routes.finger.POST, "/api/v1/platform/finger", "POST", {})
    const answer = { response: browser.device.get(start.body.options.challenge) }
    const step = new Map(browser.cookies)
    const [one, two] = await Promise.all([0, 1].map(() => {
      const copy = new Browser(browser.device, browser.ua, browser.ip)
      copy.cookies = new Map(step)
      return copy.send(routes.fingerCheck.POST, "/api/v1/platform/finger/check", "POST", answer)
    }))
    expect([one.status, two.status].sort()).toEqual([200, 401])
    const cookie = (one.status === 200 ? one : two).response.headers.get("set-cookie")!
    expect(cookie).toMatch(/__Host-ld-platform=[^;]+;.*HttpOnly/i)
    expect(cookie).toMatch(/Secure/i)
    expect(cookie).toMatch(/SameSite=strict/i)

    expect((await signIn(browser)).status).toBe(200)
    expect((await changeModules(browser)).status).toBe(200)
  })

  it("takes a change only from its own pages, and writes it down", async () => {
    const browser = await firstMac()
    for (const origin of ["https://zeytun.leaddrivecrm.org", "https://evil.example", "null"]) {
      expect((await changeModules(browser, { origin })).body).toMatchObject({ code: "WRONG_ORIGIN" })
      expect((await browser.send(routes.paperCodes.POST, "/api/v1/platform/paper-codes", "POST", {}, undefined, { origin })).body).toEqual({ code: "WRONG_ORIGIN" })
    }
    const before = await bypass(() => prisma.platformEvent.count({ where: { kind: "changed" } }))
    expect((await changeModules(browser)).status).toBe(200)
    const line = await bypass(() => prisma.platformEvent.findFirst({ where: { kind: "changed" }, orderBy: { at: "desc" } }))
    expect(await bypass(() => prisma.platformEvent.count({ where: { kind: "changed" } }))).toBe(before + 1)
    expect(line).toMatchObject({ userId: OWNER, ip: browser.ip, device: "Mac · Chrome", detail: { path: `/api/v1/admin/tenants/${CLIENT}/modules` } })
  })

  it("answers nowhere but on its own address", async () => {
    const browser = await firstMac()
    for (const header of ["", "0"]) {
      expect((await browser.send(routes.finger.POST, "/api/v1/platform/finger", "POST", {}, undefined, { "x-platform-admin": header })).status).toBe(404)
    }
    // A device's cookie carried to the CRM's address is nobody there.
    expect((await changeModules(browser, { "x-platform-admin": "" })).status).toBe(401)
  })

  it("adds a phone with the letter and a fresh finger, and cuts a lost Mac off at once", async () => {
    const browser = await firstMac()
    const phone = new SoftAuthenticator(ORIGIN, RP)
    expect((await addDevice(browser, phone, "phone")).body).toEqual({ code: "CODE_FIRST" })
    await letter(browser)
    await bypass(() => prisma.platformSession.updateMany({ data: { verifiedAt: new Date(Date.now() - 11 * 60_000) } }))
    expect((await addDevice(browser, phone, "phone")).body).toEqual({ code: "FINGER_AGAIN" })
    expect((await signIn(browser)).status).toBe(200)
    expect((await addDevice(browser, phone, "phone")).body).toMatchObject({ ok: true, first: false })

    const pocket = new Browser(phone, "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/158.0.0.0 Mobile Safari/537.36", "203.0.113.5")
    expect((await signIn(pocket)).status).toBe(200)
    const devices = (await pocket.send(routes.devices.GET, "/api/v1/platform/devices", "GET")).body.devices as { id: string; label: string }[]
    expect(devices.map((device) => device.label)).toEqual(["Mac · Chrome", "Телефон"])

    expect(await mayWork(browser)).toBe(true)
    expect((await pocket.send(routes.device.DELETE, `/api/v1/platform/devices/${devices[0].id}`, "DELETE", undefined, { id: devices[0].id })).body).toEqual({ ok: true, self: false })
    expect(await mayWork(browser)).toBe(false)
    expect((await changeModules(browser)).status).toBe(401)
    expect((await signIn(browser)).body).toEqual({ code: "REMOVED_DEVICE" })
    expect((await pocket.send(routes.device.DELETE, `/api/v1/platform/devices/${devices[1].id}`, "DELETE", undefined, { id: devices[1].id })).body).toEqual({ code: "LAST_DEVICE" })
    expect(await mayWork(pocket)).toBe(true)
  })

  it("opens with paper when everything is lost — once, after the letter, and only to add a device", async () => {
    const old = await firstMac()
    const codes = (await old.send(routes.paperCodes.POST, "/api/v1/platform/paper-codes", "POST", {})).body.codes as string[]
    expect(new Set(codes).size).toBe(8)
    const stored = await bypass(() => prisma.platformRecoveryCode.findMany({ select: { codeHash: true } }))
    expect(JSON.stringify(stored)).not.toContain(codes[0].replace(/-/g, ""))

    const fresh = mac()
    const paper = (browser: Browser, code: string) => browser.send(routes.paper.POST, "/api/v1/platform/paper", "POST", { code })
    expect((await paper(fresh, codes[0])).body).toEqual({ code: "EXPIRED" })
    await letter(fresh)
    expect((await paper(fresh, "AAAA-AAAA-AAAA")).body).toEqual({ code: "WRONG_CODE" })

    const twin = new Browser(fresh.device, fresh.ua, fresh.ip)
    twin.cookies = new Map(fresh.cookies)
    const both = await Promise.all([paper(fresh, codes[0].toLowerCase().replace(/-/g, " ")), paper(twin, codes[0])])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 400])
    const winner = both[0].status === 200 ? fresh : twin
    expect(both.find((answer) => answer.status === 200)!.body).toEqual({ ok: true, left: 7 })

    expect(await mayWork(winner)).toBe(false)
    expect((await changeModules(winner)).status).toBe(401)
    expect((await winner.send(routes.paperCodes.POST, "/api/v1/platform/paper-codes", "POST", {})).status).toBe(401)
    expect(await mayWork(old)).toBe(true)
    expect((await addDevice(winner)).body).toMatchObject({ ok: true })
    expect(await mayWork(winner)).toBe(true)
    expect(await mayWork(old)).toBe(false)
    expect((await signIn(old)).body).toEqual({ code: "REMOVED_DEVICE" })
  })

  it("closes by itself: half an hour without work, twelve hours at most", async () => {
    const browser = await firstMac()
    const age = (data: Record<string, Date>) => bypass(() => prisma.platformSession.updateMany({ where: { endedAt: null }, data }))
    await age({ lastSeenAt: new Date(Date.now() - 29 * 60_000) })
    expect(await mayWork(browser)).toBe(true) // and this counted as work
    const seen = await bypass(() => prisma.platformSession.findFirst({ where: { endedAt: null }, select: { lastSeenAt: true } }))
    expect(Date.now() - seen!.lastSeenAt.getTime()).toBeLessThan(60_000)
    await age({ lastSeenAt: new Date(Date.now() - 31 * 60_000) })
    expect(await mayWork(browser)).toBe(false)
    expect((await signIn(browser)).status).toBe(200)
    await age({ expiresAt: new Date(Date.now() - 1000) })
    expect(await mayWork(browser)).toBe(false)
  })

  it("closes the old password only when the new way is proven, and then the CRM session is an ordinary one", async () => {
    const { crmSessionRole } = await import("@/lib/platform-admin/password-sign-in")
    const browser = await firstMac()
    const password = (open: boolean) => browser.send(routes.password.PUT, "/api/v1/platform/password-sign-in", "PUT", { open })
    expect((await password(false)).body).toEqual({ code: "NOT_PROVEN" })
    await browser.send(routes.paperCodes.POST, "/api/v1/platform/paper-codes", "POST", {})
    const phone = new SoftAuthenticator(ORIGIN, RP)
    await letter(browser)
    await addDevice(browser, phone, "phone")
    expect((await password(false)).body).toEqual({ code: "NOT_PROVEN" }) // two devices, neither has signed in yet
    await signIn(browser)
    expect((await password(false)).body).toEqual({ code: "NOT_PROVEN" })
    await signIn(new Browser(phone, "Android", "203.0.113.5"))
    expect(await crmSessionRole(OWNER, "superadmin")).toBe("superadmin")
    expect((await password(false)).status).toBe(200)
    expect(await crmSessionRole(OWNER, "superadmin")).toBe("admin")
    expect(await crmSessionRole(STAFF, "admin")).toBe("admin")
    expect((await changeModules(browser)).status).toBe(200) // the finger's own session is untouched
    expect((await password(true)).status).toBe(200)
    expect(await crmSessionRole(OWNER, "superadmin")).toBe("superadmin")
  })

  it("tells the chosen Telegram about a sign-in, and a letter until one is chosen", async () => {
    const browser = await firstMac()
    await vi.waitFor(() => expect(outside.letters.at(-1)?.subject).toContain("добавлено устройство"))
    outside.letters.length = 0
    await signIn(new Browser(browser.device, MAC, "192.0.2.44"))
    await vi.waitFor(() => expect(outside.letters.map((letter) => letter.subject)).toEqual(["LeadDrive: вход в управление"]))
    const alerts = (userId: string | null) => browser.send(routes.alerts.PUT, "/api/v1/platform/alerts", "PUT", { userId })
    expect((await alerts(STAFF)).body).toEqual({ code: "NOT_FOUND" })
    expect((await alerts(OWNER_ELSEWHERE)).status).toBe(200)
    expect(outside.telegram).toHaveLength(1)
    await signIn(new Browser(browser.device, MAC, "192.0.2.44"))
    await vi.waitFor(() => expect(outside.telegram).toHaveLength(2))
    expect(outside.telegram[1]).toMatchObject({ chatId: "77", text: expect.stringContaining("192.0.2.44") })
    expect(outside.letters).toHaveLength(1)
  })

  describe("«Открыть CRM» of a client", () => {
    const open = (browser: Browser, body: unknown = { organizationId: CLIENT, reason: "Клиент попросил помочь" }) =>
      browser.send(routes.visits.POST, "/api/v1/platform/visits", "POST", body)
    const provider = () => outside.nextAuth.providers.find((one: { id?: string }) => one.id === "platform-visit")
    type Token = Record<string, unknown> | null
    const jwt = (args: Record<string, unknown>): Promise<Token> => outside.nextAuth.callbacks.jwt(args)
    const again = (token: Token) => jwt({ token: { ...token }, user: undefined })
    async function enter(url: string): Promise<Token> {
      const visitor = await provider().authorize({ ticket: url.split("#")[1] })
      return visitor && jwt({ token: { sub: visitor.id, email: visitor.email }, user: visitor, account: { provider: "platform-visit" } })
    }

    it("takes a reason and gives an administrator's session of that company alone, for half an hour", async () => {
      const browser = await firstMac()
      for (const body of [{ organizationId: CLIENT }, { organizationId: CLIENT, reason: "  x " }, { organizationId: CLIENT, reason: "я".repeat(201) }]) {
        expect((await open(browser, body)).body).toEqual({ code: "REASON_REQUIRED" })
      }
      expect((await open(mac())).status).toBe(401)
      const { url } = (await open(browser)).body
      expect(url).toMatch(/^https?:\/\/[^/]+\/login\/visit#[\w-]{40,}$/)
      const token = await enter(url)
      expect(token).toMatchObject({ role: "admin", organizationId: CLIENT, name: "LeadDrive dəstəyi" })
      const { session } = await outside.nextAuth.callbacks.session({ session: { user: {} }, token }).then((session: unknown) => ({ session })) as { session: { user: { role: string; platformVisit: { until: string } } } }
      expect(session.user.role).toBe("admin")
      const left = Date.parse(session.user.platformVisit.until) - Date.now()
      expect(left).toBeGreaterThan(29 * 60_000)
      expect(left).toBeLessThanOrEqual(30 * 60_000)
      expect(await again(token)).toMatchObject({ role: "admin", organizationId: CLIENT })
      // The ticket was for one time.
      expect(await provider().authorize({ ticket: url.split("#")[1] })).toBeNull()
      const line = await bypass(() => prisma.platformEvent.findFirst({ where: { kind: "visit_opened" }, orderBy: { at: "desc" } }))
      expect(line).toMatchObject({ userId: OWNER, detail: { organizationId: CLIENT, company: CLIENT, reason: "Клиент попросил помочь" } })
    })

    it("opens nothing with a ticket that is late, made up, or taken twice at once", async () => {
      const browser = await firstMac()
      for (const ticket of ["", "made-up", undefined, "x".repeat(500)]) expect(await provider().authorize({ ticket })).toBeNull()
      const twice = (await open(browser)).body.url.split("#")[1]
      const both = await Promise.all([provider().authorize({ ticket: twice }), provider().authorize({ ticket: twice })])
      expect(both.filter(Boolean)).toHaveLength(1)
      const late = (await open(browser)).body.url.split("#")[1]
      await bypass(() => prisma.platformVisit.updateMany({ where: { ticketUsedAt: null }, data: { createdAt: new Date(Date.now() - 61_000), expiresAt: new Date(Date.now() + 60_000) } }))
      expect(await provider().authorize({ ticket: late })).toBeNull()
    })

    it("ends with «Выйти от клиента», with its half hour, with the sign-out and with the device", async () => {
      const browser = await firstMac()
      const visit = async () => {
        const token = await enter((await open(browser)).body.url)
        expect(await again(token)).not.toBeNull()
        return token!
      }
      let token = await visit()
      outside.crm = { orgId: CLIENT, userId: token.sub as string, role: "admin", email: "", name: "", platformVisit: { id: token.platformVisitId, until: token.platformVisitUntil } }
      const left = await routes.leave.POST(new NextRequest("https://app.leaddrivecrm.org/api/v1/platform-visit/leave", { method: "POST" })) as Response
      expect(await left.json()).toEqual({ back: `${ORIGIN}/admin/tenants/${CLIENT}` })
      outside.crm = null
      expect(await again(token)).toBeNull()

      token = await visit()
      // One clock reading for both ends: two `Date.now()` a millisecond apart made the visit 30 min + 1 ms,
      // and `platform_visits_length_check` refused the row (static-checks, 2026-12-21).
      const lapsed = Date.now()
      await bypass(() => prisma.platformVisit.updateMany({ where: { endedAt: null }, data: { createdAt: new Date(lapsed - 31 * 60_000), expiresAt: new Date(lapsed - 60_000) } }))
      expect(await again(token)).toBeNull()

      token = await visit()
      await bypass(() => prisma.platformPasskey.updateMany({ data: { revokedAt: new Date() } }))
      expect(await again(token)).toBeNull()
      await bypass(() => prisma.platformPasskey.updateMany({ data: { revokedAt: null } }))

      token = await visit()
      await browser.send(routes.signOut.POST, "/api/v1/platform/sign-out", "POST", {})
      expect(await again(token)).toBeNull()
    })

    it("keeps the visitor's row nobody's: no sign-in of its own, not in the people list, not managed by the client", async () => {
      const browser = await firstMac()
      const token = await enter((await open(browser)).body.url)
      await enter((await open(browser)).body.url)
      const rows = await bypass(() => prisma.user.findMany({ where: { platformSupport: true } }))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ organizationId: CLIENT, isActive: false, passwordHash: "none" })
      const id = rows[0].id

      const person = { id, name: "x", email: "x" }
      for (const provider of ["credentials", undefined]) {
        expect(await jwt({ token: { sub: id }, user: person, ...(provider ? { account: { provider } } : {}) })).toBeNull()
      }
      expect(await again({ ...token, platformVisitId: undefined })).toBeNull()
      // A visit in somebody else's token is worth nothing, not even his own session.
      expect(await again({ ...token, sub: OWNER_ELSEWHERE })).toBeNull()

      outside.crm = { orgId: CLIENT, userId: OWNER_ELSEWHERE, role: "admin", email: "owner@example.test", name: "x" }
      const url = `https://app.leaddrivecrm.org/api/v1/users/${id}`
      const params = { params: Promise.resolve({ id }) }
      const activate = await routes.user.PUT(new NextRequest(url, { method: "PUT", body: JSON.stringify({ isActive: true }), headers: { "content-type": "application/json" } }), params) as Response
      expect(activate.status).toBe(403)
      const removed = await routes.user.DELETE(new NextRequest(url, { method: "DELETE" }), params) as Response
      expect(removed.status).toBe(403)
      const list = await (await routes.users.GET(new NextRequest("https://app.leaddrivecrm.org/api/v1/users"), { params: Promise.resolve({}) }) as Response).json()
      expect(list.data.map((one: { id: string }) => one.id)).toEqual([OWNER_ELSEWHERE])
      outside.crm = null
      for (const data of [{ isActive: true }, { passwordHash: "x" }, { role: "superadmin" }]) {
        await expect(bypass(() => prisma.user.update({ where: { id }, data }))).rejects.toThrow()
      }
    })

    it("does not go into a client that is switched off", async () => {
      const browser = await firstMac()
      const token = await enter((await open(browser)).body.url)
      await bypass(() => prisma.organization.update({ where: { id: CLIENT }, data: { isActive: false } }))
      expect((await open(browser)).body).toEqual({ code: "CLIENT_OFF" })
      expect(await again(token)).toBeNull()
      expect((await open(browser, { organizationId: "nobody", reason: "Проверить" })).status).toBe(404)
    })
  })

  it("keeps the journal as written and every table out of a tenant's reach", async () => {
    await firstMac()
    const event = await bypass(() => prisma.platformEvent.findFirst({ orderBy: { at: "desc" } }))
    await expect(bypass(() => prisma.platformEvent.update({ where: { id: event!.id }, data: { kind: "signed_out" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.platformEvent.deleteMany({}))).rejects.toThrow()
    for (const table of TABLES) {
      const all = await bypass(() => prisma.$queryRawUnsafe(`SELECT count(*) AS n FROM "${table}"`))
      const tenant = await rls.runWithTenant(ORG, async () => await prisma.$queryRawUnsafe(`SELECT count(*) AS n FROM "${table}"`))
      if (!["platform_recovery_codes", "platform_visits"].includes(table)) expect(Number(all[0].n), table).toBeGreaterThan(0)
      expect(Number(tenant[0].n), table).toBe(0)
    }
    expect(secrets.readRecoveryCode("2345-6789-ABC")).toBeNull()
  })
})

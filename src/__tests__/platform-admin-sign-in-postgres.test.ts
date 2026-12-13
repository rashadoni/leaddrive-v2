/**
 * The platform administration's own sign-in (src/lib/platform-admin) on a real Postgres, as an
 * application role without BYPASSRLS, over the migration itself — the real routes and the real WebAuthn
 * verification; the «finger» is a software key that signs what a browser would (fixtures/soft-authenticator).
 *
 *  - The first device gets in only by a link made in the old administration plus the code from a letter;
 *    five wrong codes end it, and a second link is not given once a device is in.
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
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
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
  crm: null as null | { orgId: string; userId: string; role: string; email: string; name: string },
}))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (letter: (typeof outside.letters)[number]) => { outside.letters.push(letter); return { success: true } }) }))
vi.mock("@/lib/telegram-staff/bot-api", () => ({ sendMessage: vi.fn(async (_token: string, chatId: string, text: string) => { outside.telegram.push({ chatId, text }) }) }))
vi.mock("@/lib/telegram-staff/bot-config", () => ({ decryptBotToken: vi.fn(() => "token") }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (outside.crm ? { user: outside.crm } : null)) }))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(async () => outside.crm ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 })),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "prisma/migrations/20270214090000_platform_admin_sign_in/migration.sql"
const TABLES = ["platform_admins", "platform_passkeys", "platform_sessions", "platform_sign_in_steps", "platform_recovery_codes", "platform_events"]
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
  const routes = {} as Record<"setup" | "finger" | "fingerCheck" | "letter" | "letterCheck" | "paper" | "devices" | "devicesCheck" | "device" | "paperCodes" | "password" | "alerts" | "signOut" | "touch" | "modules", Record<string, any>>
  let createdDb = false
  let createdRole = false

  const bypass = <T,>(fn: () => Promise<T>): Promise<T> => rls.runWithRlsBypass(fn) as Promise<T>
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
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, MIGRATION), "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    secrets = await import("@/lib/platform-admin/secrets")
    routes.setup = await import("@/app/api/v1/admin/platform-sign-in/route")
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

  it("keeps the journal as written and every table out of a tenant's reach", async () => {
    await firstMac()
    const event = await bypass(() => prisma.platformEvent.findFirst({ orderBy: { at: "desc" } }))
    await expect(bypass(() => prisma.platformEvent.update({ where: { id: event!.id }, data: { kind: "signed_out" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.platformEvent.deleteMany({}))).rejects.toThrow()
    for (const table of TABLES) {
      const all = await bypass(() => prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}"`))
      const tenant = await rls.runWithTenant(ORG, async () => await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}"`))
      if (table !== "platform_recovery_codes") expect(Number(all[0].n), table).toBeGreaterThan(0)
      expect(Number(tenant[0].n), table).toBe(0)
    }
    expect(secrets.readRecoveryCode("2345-6789-ABC")).toBeNull()
  })
})

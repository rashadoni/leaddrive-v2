/**
 * «Maliyyə parametrləri» (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй») on a real Postgres: the real
 * routes, the application connected as a role without BYPASSRLS, and the migration's own table of Telegram groups.
 *
 * What a company chooses is what its customer gets: the logo and the colour in the letter, on the page of the link and in
 * the PDF, the letter in the company's own words. Two presses at once both stay. The company's bot is added to a group, the
 * group is chosen by its name, notices go there — and nowhere once the bot is out of it; another organization sees none of
 * it. Telegram answers on `fetch`; the mail server and the session are stand-ins.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection. CI runs it in «Finance open items database gate».
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { FinanceSettingsData, FinanceTelegram } from "@/lib/finance/settings-screen"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const SITE = "https://app.example.test"
const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `finance_settings_${process.pid}`
  const role = `finance_settings_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "finance-settings-fixture-only"
  process.env.DATABASE_URL = own.toString()
  process.env.NEXT_PUBLIC_APP_URL = process.env.NEXTAUTH_URL = "https://app.example.test"
  process.env.NEXTAUTH_SECRET = "finance-settings-test-secret-0123456789" // gitleaks:allow — not a key
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: adminDb.toString() }
})

vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return {
    ...actual,
    runtimePublicUploadDirectory: (subdir: string) => nodePath.join(process.env.SETTINGS_UPLOAD_ROOT!, subdir),
    runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(process.env.SETTINGS_UPLOAD_ROOT!, "private", subdir),
  }
})
if (scratch) process.env.SETTINGS_UPLOAD_ROOT = mkdtempSync(path.join(tmpdir(), "finance-settings-uploads-"))

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => {} }))
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; html: string; pdf: Buffer }>, answer: { success: true } as { success: boolean; error?: string } }))
vi.mock("@/lib/email", async (original) => {
  const fs = await import("node:fs")
  return {
    ...(await original<object>()),
    sendEmail: async (letter: { to: string; subject: string; html: string; attachments?: Array<{ path: string }> }) => {
      // The file is there only while the letter is handed over.
      mail.sent.push({ to: letter.to, subject: letter.subject, html: letter.html, pdf: letter.attachments?.[0] ? fs.readFileSync(letter.attachments[0].path) : Buffer.alloc(0) })
      return mail.answer
    },
  }
})

const ROOT = process.cwd()
const ORG = "org-set"
const OTHER = "org-set-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const TABLES = ["invoices", "payment_orders", "notifications", "telegram_staff_bots", "tenant_data_keys"]
// Neither is a credential: no such bots exist.
const TOKEN = "777000444:AAH-the-company-bot-of-the-settings-test"
const NEXT_TOKEN = "777000555:AAH-another-bot-of-the-settings-test-xx"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)
function schemaWithoutEmbeddings(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "finance-settings-schema-")), "schema.prisma")
  writeFileSync(file, readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** A 3×3 picture with a transparent middle. */
function png(r: number, g: number, b: number): Buffer {
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind, "ascii"), data])
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([size, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(3, 0)
  head.writeUInt32BE(3, 4)
  head.set([8, 6, 0, 0, 0], 8)
  const row = Buffer.from([0, r, g, b, 255, 0, 0, 0, 0, r, g, b, 255])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat([row, row, row]))), chunk("IEND", Buffer.alloc(0))])
}
const dataUrl = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`
/** Each picture with transparency goes into a PDF with one soft mask. */
const picturesIn = (pdf: Buffer) => (pdf.toString("latin1").match(/\/SMask \d+ 0 R/g) ?? []).length

;(scratch ? describe : describe.skip)("«Maliyyə parametrləri» on a real Postgres", () => {
  type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>
  type Name = "page" | "number" | "groups" | "group" | "notices" | "test" | "read" | "save" | "trial" | "logo" | "publicLogo" | "publicInvoice" | "send" | "bot" | "submit" | "hook"
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let route!: Record<Name, Handler>
  let createdDb = false
  let createdRole = false
  const telegram = { sent: [] as Array<{ token: string; chat: string; text: string }>, secret: "", refuse: null as string | null }

  const as = (role: "admin" | "manager" | "sales" | "viewer", organizationId = ORG) => { session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@${organizationId}.test`, name: role } } }
  const ask = (name: Name, method = "GET", { params = {}, body, query = "", headers = {} }: { params?: Record<string, string>; body?: unknown; query?: string; headers?: Record<string, string> } = {}) =>
    route[name](new NextRequest(`http://localhost:3000/api/x${query}`, { method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve(params) })
  const call = async (...of: Parameters<typeof ask>) => {
    const response = await ask(...of)
    return { status: response.status, body: await response.json().catch(() => null) as { data?: any; code?: string } | null } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const bypass = <T,>(fn: () => Promise<T>): Promise<T> => rls.runWithRlsBypass(fn) as Promise<T>
  const settingsOf = async (id = ORG) => ((await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id }, select: { settings: true } }))) as { settings: Record<string, Record<string, unknown>> }).settings
  const save = (body: Record<string, unknown>) => call("save", "PUT", { body })
  const page = async () => (await call("page")).body!.data as FinanceSettingsData
  const onDisk = (file: unknown) => path.join(process.env.SETTINGS_UPLOAD_ROOT!, "private", "company-marks", String(file))
  const invoice = (id: string, over: Record<string, unknown> = {}) => bypass(() => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: `T-${id}`, title: "Xidmət", status: "draft", currency: "AZN", totalAmount: "2360", balanceDue: "2360", dueDate: new Date("2027-01-12T00:00:00.000Z"), documentLanguage: "az", ...over } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'finance-settings-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECK, keys and policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "telegram_staff_groups"`)
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270420090000_telegram_staff_groups/migration.sql"), "utf8"))
    sql(scratch!.adminDb, TABLES.map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.hostname !== "api.telegram.org") throw new Error(`unexpected outbound request to ${url.host}`)
      const [, botPart, method] = url.pathname.split("/")
      const token = botPart.replace(/^bot/, "")
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 })
      if (method === "getMe") return ok({ id: Number(token.split(":")[0]), is_bot: true, username: token === TOKEN ? "numune_bot" : "yeni_bot" })
      if (method === "setWebhook") { telegram.secret = String(body.secret_token); return ok(true) }
      if (method !== "sendMessage") return ok(true)
      if (telegram.refuse) return new Response(JSON.stringify({ ok: false, error_code: 403, description: telegram.refuse }), { status: 403 })
      telegram.sent.push({ token, chat: String(body.chat_id), text: String(body.text) })
      return ok({ message_id: 1 })
    })
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    const at = async (load: Promise<object>) => (await load) as Record<string, never>
    const [screen, number, group, notices, test, own, trial, logo, publicLogo, publicInvoice, send, bot, submit, hook] = await Promise.all([
      at(import("@/app/api/finance/settings/route")), at(import("@/app/api/finance/settings/number/route")), at(import("@/app/api/finance/settings/telegram/route")), at(import("@/app/api/finance/payment-orders/notification-settings/route")), at(import("@/app/api/finance/payment-orders/notification-settings/test/route")),
      at(import("@/app/api/v1/settings/invoice/route")), at(import("@/app/api/v1/settings/invoice/trial-letter/route")), at(import("@/app/api/v1/invoices/logo/route")), at(import("@/app/api/v1/public/invoice-logo/[token]/route")), at(import("@/app/api/v1/public/invoices/[token]/route")),
      at(import("@/app/api/v1/invoices/[id]/send/route")), at(import("@/app/api/v1/settings/telegram-bot/route")), at(import("@/app/api/finance/payment-orders/[id]/submit/route")), at(import("@/app/api/v1/webhooks/telegram-staff/[botId]/route")),
    ])
    route = {
      page: screen.GET, number: number.GET, groups: group.GET, group: group.POST, notices: notices.PUT, test: test.POST, read: own.GET, save: own.PUT, trial: trial.POST,
      logo: logo.GET, publicLogo: publicLogo.GET, publicInvoice: publicInvoice.GET, send: send.POST, bot: bot.PUT, submit: submit.POST, hook: hook.POST,
    }
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true, finance: true, ai: true } } })
        for (const role of ["admin", "manager", "sales", "viewer"]) await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.test`, name: role, role, passwordHash: "x" } })
      }
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    as("admin")
    mail.sent.length = 0; mail.answer = { success: true }
    telegram.sent.length = 0; telegram.refuse = null
    await bypass(async () => {
      await prisma.invoice.deleteMany({})
      await prisma.paymentOrder.deleteMany({})
      await prisma.telegramStaffBot.deleteMany({})
      for (const id of [ORG, OTHER]) await prisma.organization.update({ where: { id }, data: { settings: { language: "az", timezone: "Asia/Baku", invoice: { companyName: "«Nümunə Servis» MMC", companyVoen: "1701234561", bankAccount: "AZ02NMBK00000000001944000123", numberPrefix: "INV-", defaultCurrency: "AZN" } } } })
    })
  })

  describe("the invoice", () => {
    it("the logo and the colour a company chose stand in the letter, on the customer's page and in the PDF; the link opens this one picture", async () => {
      const LOGO = png(20, 120, 60)
      const put = await save({ companyLogoUrl: dataUrl(LOGO), accentColor: "sea" })
      expect(put.status, JSON.stringify(put.body)).toBe(200)
      expect(put.body!.data.companyLogoUrl).toMatch(/^\/api\/v1\/invoices\/logo\?v=[0-9a-f]{10}$/)
      const stored = (await settingsOf()).invoice
      // The rest of the invoice's settings is as it was: only what was named has changed.
      expect(stored).toMatchObject({ companyName: "«Nümunə Servis» MMC", numberPrefix: "INV-", accentColor: "sea" })
      expect(JSON.stringify(stored)).not.toContain("data:")
      expect(readFileSync(onDisk(stored.companyLogoFile)).subarray(1, 4).toString()).not.toBe("PNG")
      // Whoever sees invoices sees it, and not only the administrator.
      as("sales")
      expect(Buffer.from(await (await ask("logo")).arrayBuffer()).equals(LOGO)).toBe(true)

      await invoice("logo")
      as("manager")
      expect((await call("send", "POST", { params: { id: "logo" }, body: { recipientEmail: "client@co.test" } })).status).toBe(200)
      const [letter] = mail.sent
      expect(letter.html).toContain("background:#0b6f6a")
      expect(picturesIn(letter.pdf)).toBe(1)
      const link = new URL(/<img src="([^"]+)"/.exec(letter.html)![1])
      expect(link.origin).toBe(SITE)
      const token = decodeURIComponent(link.pathname.split("/").pop()!)

      session.current = null
      const opened = await ask("publicLogo", "GET", { params: { token } })
      expect([opened.status, opened.headers.get("content-type")]).toEqual([200, "image/png"])
      expect(Buffer.from(await opened.arrayBuffer()).equals(LOGO)).toBe(true)
      expect((await ask("publicLogo", "GET", { params: { token: token.replace(ORG, OTHER) } })).status).toBe(404)
      const row = (await bypass(() => prisma.invoice.findUniqueOrThrow({ where: { id: "logo" } }))) as { viewToken: string; status: string }
      expect(row.status).toBe("sent")
      expect((await call("publicInvoice", "GET", { params: { token: row.viewToken } })).body!.data).toMatchObject({ seller: { name: "«Nümunə Servis» MMC", color: "#0b6f6a", logo: link.pathname } })

      // Another picture: the old file is gone, and the link of the letter already sent shows the new one.
      as("admin")
      const NEXT = png(200, 20, 20)
      expect((await save({ companyLogoUrl: dataUrl(NEXT) })).status).toBe(200)
      expect(existsSync(onDisk(stored.companyLogoFile))).toBe(false)
      expect(Buffer.from(await (await ask("publicLogo", "GET", { params: { token } })).arrayBuffer()).equals(NEXT)).toBe(true)
      expect((await save({ companyLogoUrl: "" })).status).toBe(200)
      expect((await ask("publicLogo", "GET", { params: { token } })).status).toBe(404)
    })

    it("two saves at once both stay, and only an administrator saves", async () => {
      const both = await Promise.all([save({ footerNote: "Nömrəni yazın" }), save({ letters: { ru: "Счёт {{number}}, сумма {{sum}}." } }), save({ defaultPaymentTerms: "net15" })])
      expect(both.map((one) => one.status)).toEqual([200, 200, 200])
      expect((await settingsOf()).invoice).toMatchObject({ footerNote: "Nömrəni yazın", letters: { ru: "Счёт {{number}}, сумма {{sum}}." }, defaultPaymentTerms: "net15", companyVoen: "1701234561" })
      as("manager")
      expect((await save({ footerNote: "x" })).status).toBe(403)
      expect((await page()).may).toEqual({ invoice: false, notices: true })
      as("viewer")
      expect((await page()).may).toEqual({ invoice: false, notices: false })
      as("sales")
      expect((await call("page")).status).toBe(403)
    })

    it("another beginning of the number counts from one; the one in use goes on", async () => {
      const year = new Date().getUTCFullYear()
      await invoice("n", { invoiceNumber: `INV-${year}-00041` })
      const next = async (prefix: string) => (await call("number", "GET", { query: `?prefix=${encodeURIComponent(prefix)}` })).body!.data.number as string
      expect(await next("INV-")).toMatch(/^INV-\d{4}-00042$/)
      expect(await next("NS-")).toMatch(/^NS-\d{4}-00001$/)
      expect((await page()).invoice.number).toMatch(/^INV-\d{4}-00042$/)
      // Asked, not taken.
      expect((await settingsOf()).invoice.numberPrefix).toBe("INV-")
    })

    it("a company with nothing written is asked first; who may not change sees no picture of the stamp", async () => {
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "ru" } } }))
      expect(await page()).toMatchObject({ empty: true, language: "ru", invoice: { vat: { payer: null }, pictures: { hasStamp: false } }, telegram: { state: "none", bot: null } })
      expect((await save({ companyVoen: "1701234561", companyStampUrl: dataUrl(png(1, 2, 3)), taxRegime: "vat", defaultTaxRate: 0.18 })).status).toBe(200)
      expect(await page()).toMatchObject({ empty: false, invoice: { vat: { payer: true, rate: 18 }, pictures: { stamp: expect.stringContaining("/marks/stamp?v="), hasStamp: true } } })
      as("manager")
      expect((await page()).invoice.pictures).toMatchObject({ stamp: "", hasStamp: true })
    })
  })

  describe("the letter", () => {
    it("goes in the company's words, in the language of the invoice; a place nobody fills is refused before it is saved", async () => {
      expect(await save({ letters: { az: "Hörmətli müştəri! {{number}} — {{summa}}" } })).toMatchObject({ status: 400, body: { code: "LETTER_PLACE" } })
      expect((await settingsOf()).invoice.letters).toBeUndefined()
      expect((await save({ letters: { az: "Hörmətli müştəri!\n\n{{company}}: hesab {{number}}, {{sum}}, {{due}}." } })).status).toBe(200)
      await invoice("own"); await invoice("ru", { documentLanguage: "ru" })
      for (const id of ["own", "ru"]) expect((await call("send", "POST", { params: { id }, body: { recipientEmail: "client@co.test" } })).status).toBe(200)
      const plain = mail.sent.map((one) => one.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "))
      expect(plain[0]).toContain("Hörmətli müştəri! «Nümunə Servis» MMC: hesab T-own, 2 360,00 ₼, 12 yanvar 2027.")
      expect(plain[1]).toContain("«Nümunə Servis» MMC отправляет вам счёт T-ru. Сумма: 2 360,00 ₼, оплатить до: 12 января 2027")
      expect(mail.sent[0].pdf.subarray(0, 5).toString()).toBe("%PDF-")
    })

    it("«Özümə göndər» sends what is on the screen, only to the person who pressed, and saves nothing", async () => {
      const before = await settingsOf()
      const sent = await call("trial", "POST", { body: { language: "en", text: "Hello from {{company}}: {{number}}" } })
      expect(sent).toMatchObject({ status: 200, body: { data: { to: `admin@${ORG}.test` } } })
      expect(mail.sent.map((one) => one.to)).toEqual([`admin@${ORG}.test`])
      expect(mail.sent[0].html).toContain("Hello from «Nümunə Servis» MMC: INV-")
      expect((await call("trial", "POST", { body: { language: "en", text: "x", to: "stranger@co.test" } })).status).toBe(400)
      mail.answer = { success: false, error: "SMTP not configured" }
      expect(await call("trial", "POST", { body: { language: "az", text: "Salam" } })).toMatchObject({ status: 422, body: { code: "MAIL_NOT_CONNECTED" } })
      as("manager")
      expect((await call("trial", "POST", { body: { language: "az", text: "Salam" } })).status).toBe(403)
      expect(await settingsOf()).toEqual(before)
    })
  })

  describe("the notices", () => {
    const press = (body: Record<string, unknown>) => call("notices", "PUT", { body })

    it("two presses at once both stay, and what was not pressed is as it was", async () => {
      as("manager")
      const both = await Promise.all([press({ overdue: { enabled: true, channels: ["inApp"] } }), press({ billPayments: { enabled: false, channels: [] } }), press({ advance: { daysBeforeDeadline: 3 } }), press({ recipientEmail: "maliyye@co.test" })])
      expect(both.map((one) => one.status)).toEqual([200, 200, 200, 200])
      expect((await page()).notices).toEqual({ rows: { overdue: ["inApp"], advance: ["inApp", "telegram"], answers: ["inApp", "telegram"], paymentOrders: ["inApp", "telegram"], billPayments: [] }, days: 3, email: "maliyye@co.test" })
      expect(await press({ recipientEmail: "nobody" })).toMatchObject({ status: 400, body: { code: "invalid_email" } })
      as("viewer")
      expect((await press({ overdue: { enabled: false } })).status).toBe(403)
      // Another key of the settings is nobody's business here.
      expect((await settingsOf()).invoice.companyVoen).toBe("1701234561")
    })

    describe("the company's group in Telegram", () => {
      let update = 0
      const deliver = async (body: Record<string, unknown>) => {
        const bot = (await bypass(() => prisma.telegramStaffBot.findFirstOrThrow({ where: { organizationId: ORG } }))) as { id: string }
        expect((await ask("hook", "POST", { params: { botId: bot.id }, body: { update_id: ++update, ...body }, headers: { "x-telegram-bot-api-secret-token": telegram.secret } })).status).toBe(200)
      }
      const added = (chat: number, title: string, status = "member") => deliver({ my_chat_member: { chat: { id: chat, type: "group", title }, from: { id: 5, username: "aytan" }, new_chat_member: { status } } })
      const state = async () => (await call("groups")).body!.data as FinanceTelegram
      const submit = async (id: string) => {
        await bypass(() => prisma.paymentOrder.create({ data: { id, organizationId: ORG, orderNumber: id, counterpartyName: "«Texno Anbar» MMC", amount: 5900, purpose: "Printer", status: "draft" } }))
        as("manager")
        expect((await call("submit", "POST", { params: { id } })).status).toBe(200)
        as("admin")
      }
      const connect = async (token = TOKEN) => { const done = await call("bot", "PUT", { body: { token } }); expect(done.status, JSON.stringify(done.body)).toBe(200) }
      beforeEach(async () => { update = 0; await connect() })

      it("is found by itself, chosen by its name and told so; the notices go there through the company's own bot", async () => {
        expect(await state()).toEqual({ state: "none", bot: "numune_bot", group: null, groups: [] })
        await added(-1001, "Nümunə maliyyə")
        // Words said in the group are neither answered nor kept.
        await deliver({ message: { message_id: 1, text: "salam", chat: { id: -1001, type: "group", title: "Nümunə maliyyə" }, from: { id: 5 } } })
        expect(telegram.sent).toEqual([])
        const { groups } = await state()
        expect(groups).toEqual([{ id: expect.any(String), title: "Nümunə maliyyə", addedBy: "@aytan" }])
        // Not chosen yet: nothing goes there.
        await submit("po-1")
        expect(telegram.sent).toEqual([])

        as("manager")
        expect((await call("group", "POST", { body: { group: groups[0].id } })).body!.data).toMatchObject({ state: "connected", group: "Nümunə maliyyə" })
        expect(telegram.sent).toEqual([{ token: TOKEN, chat: "-1001", text: expect.stringContaining("✅") }])
        await submit("po-2")
        expect(telegram.sent).toHaveLength(2)
        expect(telegram.sent[1]).toMatchObject({ token: TOKEN, chat: "-1001", text: expect.stringContaining("«Texno Anbar» MMC") })
        expect((await call("test", "POST")).status).toBe(200)
        // The bot's key is in no answer of the page.
        expect(JSON.stringify([await page(), await state()])).not.toMatch(/AAH-|777000444/)

        expect((await call("group", "POST", { body: { group: null } })).body!.data).toMatchObject({ state: "none", group: null })
        telegram.sent.length = 0
        await submit("po-3")
        expect(telegram.sent).toEqual([])
      })

      it("a group that does not take the message is not chosen", async () => {
        await added(-1002, "Bağlı qrup")
        const [group] = (await state()).groups
        telegram.refuse = "Forbidden: bot can't send messages"
        expect(await call("group", "POST", { body: { group: group.id } })).toMatchObject({ status: 502, body: { code: "TELEGRAM_REJECTED" } })
        expect(await state()).toMatchObject({ state: "none", group: null })
      })

      it("out of the group — the page says so and nothing is sent; the group grown into another keeps working", async () => {
        await added(-1003, "Maliyyə")
        expect((await call("group", "POST", { body: { group: (await state()).groups[0].id } })).status).toBe(200)
        // Telegram gives a grown group another number.
        await deliver({ message: { message_id: 2, chat: { id: -1003, type: "group", title: "Maliyyə" }, migrate_to_chat_id: -1009003 } })
        telegram.sent.length = 0
        await submit("po-4")
        expect(telegram.sent.map((one) => one.chat)).toEqual(["-1009003"])
        await deliver({ my_chat_member: { chat: { id: -1009003, type: "supergroup", title: "Maliyyə" }, from: { id: 5 }, new_chat_member: { status: "kicked" } } })
        expect(await state()).toMatchObject({ state: "lost", group: null, groups: [] })
        telegram.sent.length = 0
        await submit("po-5")
        expect(telegram.sent).toEqual([])
        // Added again: the same group is the chosen one, with nothing to press.
        await deliver({ my_chat_member: { chat: { id: -1009003, type: "supergroup", title: "Maliyyə 2" }, from: { id: 5 }, new_chat_member: { status: "member" } } })
        expect(await state()).toMatchObject({ state: "connected", group: "Maliyyə 2" })
        // Another bot is in none of the old one's groups.
        await connect(NEXT_TOKEN)
        expect(await state()).toMatchObject({ state: "lost", bot: "yeni_bot", groups: [] })
      })

      it("another organization sees none of it and cannot take the group; a person's own chat is no group", async () => {
        await added(-1004, "Nümunə maliyyə")
        const [group] = (await state()).groups
        as("admin", OTHER)
        expect(await state()).toEqual({ state: "none", bot: null, group: null, groups: [] })
        expect(await call("group", "POST", { body: { group: group.id } })).toMatchObject({ status: 404, body: { code: "GROUP_UNKNOWN" } })
        expect(telegram.sent).toEqual([])
        const seen = await rls.runWithTenant(OTHER, async () => prisma.telegramStaffGroup.count({}))
        expect(seen).toBe(0)
        const bot = (await bypass(() => prisma.telegramStaffBot.findFirstOrThrow({ where: { organizationId: ORG } }))) as { id: string }
        await expect(bypass(() => prisma.telegramStaffGroup.create({ data: { organizationId: ORG, botId: bot.id, chatId: "5001", title: "Aytən" } }))).rejects.toThrow(/telegram_staff_groups_chatId_check/)
      })
    })
  })
})

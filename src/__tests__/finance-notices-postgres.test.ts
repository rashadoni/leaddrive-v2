/**
 * A finance notice reaches the people it was written for, in their language, on a real Postgres.
 *
 * Found on 2026-12-13: the notifier wrote its bell rows with the entity types `bill`, `payment_order` and `finance`,
 * and none of the three stood in ENTITY_TO_MODULE — the table filled up and the bell showed them to nobody, the
 * administrator who had ticked «In-app» included. The Telegram message and the letter were one English text for every
 * organization.
 *
 * The real routes run under the tenant policy for three organizations — Azerbaijani, English, and one that never chose
 * a language (the application default, Russian): a payment order is submitted and executed, a bill is paid, the finance job
 * runs. What is read is what people get:
 *  - the bell itself — `GET /api/v1/notifications` as the administrator, and as colleagues who must not see it;
 *  - the messages that leave for api.telegram.org, and the letters handed to `sendEmail` — in the organization's language,
 *    while the bell is in the administrator's own;
 *  - the push, and that a person switches one kind off in their settings.
 * Who receives an organization's Telegram is finance-telegram-recipient-postgres; when the job tells of a bill, and that it
 * does so once, is finance-due-notices-postgres.
 *
 * Runs on FINANCE_TELEGRAM_TEST_DATABASE_URL, in the same CI step as that gate.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Locale } from "@/i18n/routing"
import { APP_URL } from "@/lib/domains"

const adminUrl = process.env.FINANCE_TELEGRAM_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_TELEGRAM_DB_GATE === "required") {
  throw new Error("FINANCE_TELEGRAM_TEST_DATABASE_URL is required by the finance notices database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "finance-notices-test-secret"
  const admin = process.env.FINANCE_TELEGRAM_TEST_DATABASE_URL
  if (!admin) return null
  const name = `finance_notices_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "finance-notices-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

// What leaves the CRM is stood in and recorded; who it is for, its language and the bell are real.
type Letter = { to: string; subject: string; html: string }
const sendEmail = vi.hoisted(() => vi.fn(async (_letter: unknown) => ({ success: true })))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail }))
type Push = { title: string; body: string; url: string; tag: string }
const sendPushToUser = vi.hoisted(() => vi.fn(async (_orgId: string, _userId: string, _push: unknown) => {}))
vi.mock("@/lib/push-send", () => ({ sendPushToUser }))
const telegram: Array<{ bot: string; text: string }> = []

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["users", "notifications", "bills", "bill_payments", "payment_orders", "payment_registry_entries", "invoices", "currencies", "contracts", "user_preferences"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "finance-notices-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** An organization's language, and the one its administrator reads in. No such bots exist: the tokens are made up. */
const ORGS: Array<{ language: Locale; settings: Record<string, unknown>; own: Locale; bot: string; chat: string }> = [
  { language: "az", settings: { language: "az" }, own: "en", bot: "111111111:finance-bot-of-the-az-organization", chat: "-1001111111111" },
  { language: "en", settings: { language: "en" }, own: "ru", bot: "222222222:finance-bot-of-the-en-organization", chat: "-1002222222222" },
  { language: "ru", settings: {}, own: "az", bot: "333333333:finance-bot-of-the-ru-organization", chat: "-1003333333333" },
]
const CHANNELS = { enabled: true, channels: ["telegram", "email", "inApp"] }

/** What each notice must say, written out — not taken from the code that says it. */
const BELL: Record<Locale, Record<string, [title: string, message: string]>> = {
  az: {
    pending: ["Ödəniş tapşırığı təsdiq gözləyir", "PO-1: 12 500 AZN — Nur <Group> & Co"],
    executed: ["Ödəniş tapşırığı icra olundu", "PO-1: 12 500 AZN — Nur <Group> & Co"],
    paid: ["Hesabın ödənişi qeyd edildi", "B-1: 99,50 AZN. Qalıq: 1 100,50 AZN"],
    overdueBills: ["Gecikmiş ödənişlər", "Sayı: 1, cəmi 1 500 AZN"],
    overdueInvoices: ["Gecikmiş hesab-fakturalar", "Sayı: 1, cəmi 700 AZN"],
    deadlines: ["Yaxınlaşan ödəniş tarixləri", "ödənilməli: 1, ödəniş gözlənilir: 1"],
  },
  ru: {
    pending: ["Платёжное поручение ждёт согласования", "PO-1: 12 500 AZN — Nur <Group> & Co"],
    executed: ["Платёжное поручение исполнено", "PO-1: 12 500 AZN — Nur <Group> & Co"],
    paid: ["Оплата входящего счёта записана", "B-1: 99,50 AZN. Осталось: 1 100,50 AZN"],
    overdueBills: ["Просроченные платежи", "Счетов: 1, на сумму 1 500 AZN"],
    overdueInvoices: ["Просроченные счета", "Счетов: 1, на сумму 700 AZN"],
    deadlines: ["Приближаются сроки оплаты", "к оплате: 1, ждём оплаты: 1"],
  },
  en: {
    pending: ["Payment order pending", "PO-1: 12,500 AZN — Nur <Group> & Co"],
    executed: ["Payment order executed", "PO-1: 12,500 AZN — Nur <Group> & Co"],
    paid: ["Bill payment recorded", "B-1: 99.50 AZN. Remaining: 1,100.50 AZN"],
    overdueBills: ["Overdue payments", "1 bill(s) for 1,500 AZN"],
    overdueInvoices: ["Overdue invoices", "1 invoice(s) for 700 AZN"],
    deadlines: ["Upcoming deadlines", "to pay: 1, awaiting payment: 1"],
  },
}

/** The same for the chat and the letter, in the organization's language. */
const SENT: Record<Locale, Record<string, string>> = {
  az: {
    open: "CRM-də aç", decide: "Təsdiqlə və ya rədd et", order: "12 500 AZN",
    pending: "Ödəniş tapşırığı təsdiq gözləyir", executed: "Ödəniş tapşırığı icra olundu",
    paid: "Hesabın ödənişi qeyd edildi", paidSubject: "Hesabın ödənişi qeyd edildi: B-1 — 99,50 AZN", paidLines: "💰 Ödənilib: <b>99,50 AZN</b>\n📊 Qalıq: 1 100,50 AZN",
    overdueBills: "Gecikmiş ödənişlər: 1, cəmi 1 500 AZN", overdueBill: "<b>1 500 AZN</b> (son tarix 5 dek 2026)", overdueInvoices: "Gecikmiş hesab-fakturalar: 1, cəmi 700 AZN",
    deadlines: "Yaxınlaşan ödəniş tarixləri (7 gün)", deadlinesSubject: "Yaxınlaşan ödəniş tarixləri — ödənilməli: 1, ödəniş gözlənilir: 1", toPay: "Ödənilməli: 1, 300 AZN", awaiting: "Ödəniş gözlənilir: 1, 80,25 AZN",
    contracts: "Müddəti bitmiş müqavilələr: 1", connected: "Maliyyə bildirişləri bu çata qoşulub",
  },
  ru: {
    open: "Открыть в CRM", decide: "Согласовать или отклонить", order: "12 500 AZN",
    pending: "Платёжное поручение ждёт согласования", executed: "Платёжное поручение исполнено",
    paid: "Оплата входящего счёта записана", paidSubject: "Оплата входящего счёта записана: B-1 — 99,50 AZN", paidLines: "💰 Оплачено: <b>99,50 AZN</b>\n📊 Осталось: 1 100,50 AZN",
    overdueBills: "Просроченные платежи: 1, на сумму 1 500 AZN", overdueBill: "<b>1 500 AZN</b> (срок 5 дек. 2026 г.)", overdueInvoices: "Просроченные счета: 1, на сумму 700 AZN",
    deadlines: "Приближаются сроки оплаты (7 дней)", deadlinesSubject: "Приближаются сроки оплаты — к оплате: 1, ждём оплаты: 1", toPay: "К оплате: 1, 300 AZN", awaiting: "Ждём оплаты: 1, 80,25 AZN",
    contracts: "Истёк срок договоров: 1", connected: "Финансовые уведомления подключены к этому чату",
  },
  en: {
    open: "Open in the CRM", decide: "Approve or reject", order: "12,500 AZN",
    pending: "Payment order pending", executed: "Payment order executed",
    paid: "Bill payment recorded", paidSubject: "Bill payment recorded: B-1 — 99.50 AZN", paidLines: "💰 Paid: <b>99.50 AZN</b>\n📊 Remaining: 1,100.50 AZN",
    overdueBills: "Overdue payments: 1, 1,500 AZN in total", overdueBill: "<b>1,500 AZN</b> (due Dec 5, 2026)", overdueInvoices: "Overdue invoices: 1, 700 AZN in total",
    deadlines: "Upcoming deadlines (7 days)", deadlinesSubject: "Upcoming deadlines — to pay: 1, awaiting payment: 1", toPay: "To pay: 1, 300 AZN", awaiting: "Awaiting payment: 1, 80.25 AZN",
    contracts: "Contracts that expired: 1", connected: "Finance notifications are connected to this chat",
  },
}

;(scratch ? describe : describe.skip)("finance notices on a real Postgres", () => {
  type BellRow = { title: string; message: string; type: string; entityType: string; url: string | null }
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const orgId = (language: Locale) => `org-fin-${language}`
  const person = (who: string, language: Locale) => `${who}-fin-${language}`
  const signIn = (language: Locale, who = "admin", role = who) => {
    session.current = { user: { id: person(who, language), organizationId: orgId(language), role, email: `${who}@${orgId(language)}.test`, name: who } }
  }
  const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  })
  const params = (id: string) => ({ params: Promise.resolve({ id }) })

  /** The bell as this person opens it: the route's answer, never the table. */
  async function bell(language: Locale, who = "admin", role = who): Promise<BellRow[]> {
    const { GET } = await import("@/app/api/v1/notifications/route")
    signIn(language, who, role)
    const response = await GET(request("/api/v1/notifications"))
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(body.data.total).toBe(body.data.notifications.length)
    return body.data.notifications.map((row: BellRow) => ({ title: row.title, message: row.message, type: row.type, entityType: row.entityType, url: row.url }))
  }
  const said = (rows: BellRow[]) => rows.map((row) => [row.title, row.message])
  const letters = () => sendEmail.mock.calls.map(([letter]) => letter as Letter)
  const pushes = () => sendPushToUser.mock.calls.map(([, userId, push]) => ({ userId, ...(push as Push) }))

  async function paymentOrder(language: Locale, status: "draft" | "approved") {
    return bypass(() => prisma.paymentOrder.create({
      data: { id: `po-${language}`, organizationId: orgId(language), orderNumber: "PO-1", counterpartyName: "Nur <Group> & Co", amount: 12_500, purpose: "İcarə <dekabr>", status },
    }))
  }
  async function submit(language: Locale) {
    const { POST } = await import("@/app/api/finance/payment-orders/[id]/submit/route")
    await paymentOrder(language, "draft")
    signIn(language, "manager")
    const response = await POST(request(`/api/finance/payment-orders/po-${language}/submit`, "POST"), params(`po-${language}`))
    expect(response.status, await response.clone().text()).toBe(200)
  }
  async function execute(language: Locale) {
    const { POST } = await import("@/app/api/finance/payment-orders/[id]/execute/route")
    await bypass(() => prisma.paymentOrder.update({ where: { id: `po-${language}` }, data: { status: "approved" } }))
    signIn(language, "manager")
    const response = await POST(request(`/api/finance/payment-orders/po-${language}/execute`, "POST"), params(`po-${language}`))
    expect(response.status, await response.clone().text()).toBe(200)
  }
  const bill = (language: Locale, billNumber: string, amount: string, dueDate: Date | null) => bypass(() => prisma.bill.create({
    data: { id: `${billNumber}-${language}`, organizationId: orgId(language), billNumber, vendorName: "Landlord LLC", title: "Rent", status: "pending", totalAmount: amount, balanceDue: amount, dueDate },
  }))
  const invoice = (language: Locale, invoiceNumber: string, amount: string, dueDate: Date) => bypass(() => prisma.invoice.create({
    data: { organizationId: orgId(language), invoiceNumber, title: "Services", recipientName: "Kamran", status: "sent", totalAmount: amount, balanceDue: amount, dueDate },
  }))
  const LATE = new Date("2026-12-05T00:00:00.000Z")
  /** The job's morning run, the one of the day that tells: 09:05 in Baku. */
  const MORNING = new Date("2026-12-14T05:05:00.000Z")
  const SOON = new Date("2026-12-17T00:00:00.000Z")
  async function runFinanceJob() {
    const { runFinanceDeadlineJob } = await import("@/lib/cron/finance-deadline-job")
    expect(await runFinanceDeadlineJob(MORNING)).toMatchObject({ status: "completed", value: { failedOrganizations: 0 } })
  }

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'finance-notices-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const sendMessage = String(input).match(/^https:\/\/api\.telegram\.org\/bot([^/]+)\/sendMessage$/)
      if (!sendMessage) throw new Error(`unexpected outbound request to ${String(input)}`)
      telegram.push({ bot: sendMessage[1], text: (JSON.parse(String(init?.body)) as { text: string }).text })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")

    await bypass(async () => {
      for (const { language, own } of ORGS) {
        const organizationId = orgId(language)
        await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, modules: { crm: true, sales: true, finance: true } } })
        for (const [who, role, preferredLanguage, isActive] of [["admin", "admin", own, true], ["left", "admin", null, false], ["manager", "manager", null, true], ["sales", "sales", null, true]] as const) {
          await prisma.user.create({ data: { id: person(who, language), organizationId, email: `${who}@${organizationId}.test`, name: who, passwordHash: "-", role, preferredLanguage, isActive } })
        }
      }
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  beforeEach(async () => {
    telegram.length = 0
    sendEmail.mockClear()
    sendPushToUser.mockClear()
    await bypass(async () => {
      for (const { language, settings, bot, chat } of ORGS) {
        const financeNotifications = {
          recipientEmail: `money@${orgId(language)}.test`, telegramBotToken: bot, telegramChatId: chat,
          overdue: CHANNELS, advance: { ...CHANNELS, daysBeforeDeadline: 7 }, answers: CHANNELS, paymentOrders: CHANNELS, billPayments: CHANNELS,
        }
        await prisma.organization.update({ where: { id: orgId(language) }, data: { settings: { ...settings, invoice: { defaultCurrency: "AZN" }, financeNotifications } } })
      }
      await prisma.notification.deleteMany({})
      await prisma.userPreference.deleteMany({})
      await prisma.paymentRegistryEntry.deleteMany({})
      await prisma.billPayment.deleteMany({})
      await prisma.bill.deleteMany({})
      await prisma.invoice.deleteMany({})
      await prisma.paymentOrder.deleteMany({})
      await prisma.contract.deleteMany({})
      await prisma.systemJobLease.deleteMany({})
    })
  })

  describe.each(ORGS)("an organization in $language, its administrator reads in $own", ({ language, own }) => {
    it("the administrator reads a payment order in the bell, when it waits and when it is executed", async () => {
      await submit(language)
      expect(said(await bell(language))).toEqual([BELL[own].pending])

      await execute(language)
      expect(await bell(language)).toEqual([
        { title: BELL[own].executed[0], message: BELL[own].executed[1], type: "success", entityType: "payment_order", url: `/finance/pay/order-po-${language}` },
        { title: BELL[own].pending[0], message: BELL[own].pending[1], type: "info", entityType: "payment_order", url: `/finance/pay/order-po-${language}` },
      ])
      // The other organizations', and the rep who reads invoices but not the treasury, hear nothing of it.
      for (const other of ORGS.filter((org) => org.language !== language)) expect(await bell(other.language)).toEqual([])
      expect(await bell(language, "sales")).toEqual([])
      expect(await bypass(() => prisma.notification.count({ where: { userId: person("left", language) } }))).toBe(0)
    })

    it("the chat and the letter about it are in the organization's language, and a «<» in a name does not break them", async () => {
      await submit(language)
      await execute(language)
      const says = SENT[language]
      expect(telegram).toEqual([
        { bot: ORGS.find((org) => org.language === language)!.bot, text: `🔔 <b>${says.pending}</b>\n\n📋 PO-1\n🏢 Nur &lt;Group&gt; &amp; Co\n💰 <b>${says.order}</b>\n📝 İcarə &lt;dekabr&gt;\n\n📎 <a href="${APP_URL}/finance/pay/order-po-${language}">${says.decide}</a>` },
        { bot: ORGS.find((org) => org.language === language)!.bot, text: `✅ <b>${says.executed}</b>\n\n📋 PO-1\n🏢 Nur &lt;Group&gt; &amp; Co\n💰 <b>${says.order}</b>\n📝 İcarə &lt;dekabr&gt;\n\n📎 <a href="${APP_URL}/finance/pay/order-po-${language}">${says.open}</a>` },
      ])
      expect(letters().map((letter) => [letter.to, letter.subject])).toEqual([
        [`money@${orgId(language)}.test`, `${says.pending}: PO-1 — ${says.order}`],
        [`money@${orgId(language)}.test`, `${says.executed}: PO-1 — ${says.order}`],
      ])
      expect(letters()[0].html).toBe(`<h2>${says.pending}</h2><ul><li>PO-1</li><li>Nur &lt;Group&gt; &amp; Co</li><li><b>${says.order}</b></li><li>İcarə &lt;dekabr&gt;</li></ul><p><a href="${APP_URL}/finance/pay/order-po-${language}">${says.decide}</a></p>`)
    })

    it("a payment of a bill", async () => {
      const { POST } = await import("@/app/api/finance/payables/[id]/payments/route")
      await bill(language, "B-1", "1200", null)
      signIn(language, "manager")
      const response = await POST(request(`/api/finance/payables/B-1-${language}/payments`, "POST", { amount: "99.50", currency: "AZN" }), params(`B-1-${language}`))
      expect(response.status, await response.clone().text()).toBe(201)

      expect(await bell(language)).toEqual([
        { title: BELL[own].paid[0], message: BELL[own].paid[1], type: "success", entityType: "bill", url: `/finance/pay/bill-B-1-${language}` },
      ])
      const says = SENT[language]
      expect(telegram.map((message) => message.text)).toEqual([
        `💸 <b>${says.paid}</b>\n\n📋 B-1 — Landlord LLC\n${says.paidLines}\n\n📎 <a href="${APP_URL}/finance/pay/bill-B-1-${language}">${says.open}</a>`,
      ])
      expect(letters().map((letter) => letter.subject)).toEqual([says.paidSubject])
    })

    it("what is overdue, and what is due within the week", async () => {
      await bill(language, "B-1", "1500", LATE)
      await invoice(language, "INV-1", "700", LATE)
      await bill(language, "B-2", "300", SOON)
      await invoice(language, "INV-2", "80.25", SOON)
      await runFinanceJob()

      const rows = await bell(language)
      expect(rows.map((row) => [row.entityType, row.type, row.url, row.title, row.message])).toEqual([
        ["finance", "info", "/finance/pay", ...BELL[own].deadlines],
        ["invoice", "warning", "/invoices", ...BELL[own].overdueInvoices],
        ["bill", "warning", "/finance/pay", ...BELL[own].overdueBills],
      ])
      const says = SENT[language]
      expect(telegram).toHaveLength(3)
      expect(telegram[0].text).toBe(`🔴 <b>${says.overdueBills}</b>\n\n• B-1 — Landlord LLC: ${says.overdueBill}\n\n📎 <a href="${APP_URL}/finance/pay">${says.open}</a>`)
      expect(telegram[1].text).toContain(`🔴 <b>${says.overdueInvoices}</b>`)
      expect(telegram[1].text).toContain(`${APP_URL}/invoices?view=customers`)
      expect(telegram[2].text).toContain(`⏰ <b>${says.deadlines}</b>\n\n<b>${says.toPay}</b>\n• B-2 — Landlord LLC: `)
      expect(telegram[2].text).toContain(`<b>${says.awaiting}</b>\n• INV-2 — Kamran: `)
      expect(letters().map((letter) => letter.subject)).toEqual([says.overdueBills, says.overdueInvoices, says.deadlinesSubject])
    })

    it("the job's message about contracts, and the test message", async () => {
      await bypass(() => prisma.contract.create({
        data: { organizationId: orgId(language), contractNumber: "C-1", title: "Lease", status: "active", endDate: LATE },
      }))
      await runFinanceJob()
      const says = SENT[language]
      expect(telegram.map((message) => message.text)).toEqual([
        `📋 <b>${says.contracts}</b>\n\n📎 <a href="${APP_URL}/contracts">${says.open}</a>`,
      ])

      const { POST } = await import("@/app/api/finance/payment-orders/notification-settings/test/route")
      signIn(language, "manager")
      expect((await POST(request("/api/finance/payment-orders/notification-settings/test", "POST"))).status).toBe(200)
      expect(telegram.at(-1)!.text).toBe(`✅ <b>${says.connected}</b>`)
    })
  })

  /** The organization's saved finance notification settings, replaced; undefined — it never opened the page. */
  const saved = (language: Locale, financeNotifications?: Record<string, unknown>) => bypass(() => prisma.organization.update({
    where: { id: orgId(language) }, data: { settings: { language, ...(financeNotifications ? { financeNotifications } : {}) } },
  }))

  it("an organization that never opened the settings hears it in the bell, and sees that ticked on the page", async () => {
    await saved("az")
    await submit("az")
    await execute("az")
    expect(said(await bell("az"))).toEqual([BELL.en.executed, BELL.en.pending])
    expect([telegram, letters()]).toEqual([[], []])

    const { GET } = await import("@/app/api/finance/payment-orders/notification-settings/route")
    signIn("az")
    const { data } = await (await GET(request("/api/finance/payment-orders/notification-settings"))).json()
    for (const category of ["overdue", "advance", "answers", "paymentOrders", "billPayments"]) {
      expect([category, data[category].enabled, data[category].channels]).toEqual([category, true, ["inApp", "telegram"]])
    }
  })

  it("what an organization saved stays: Telegram alone rings no bell, and a category switched off is silent", async () => {
    const { bot, chat } = ORGS[0]
    const chatOnly = { enabled: true, channels: ["telegram"] }
    await saved("az", { telegramBotToken: bot, telegramChatId: chat, paymentOrders: chatOnly })
    await submit("az")
    expect([await bell("az"), telegram.length]).toEqual([[], 1])

    await saved("az", { telegramBotToken: bot, telegramChatId: chat, paymentOrders: { enabled: false, channels: ["inApp", "telegram"] } })
    await execute("az")
    expect([await bell("az"), telegram.length]).toEqual([[], 1])
  })

  it("settings that could not be read ring nobody: the organization may have switched the bell off", async () => {
    const { notifyPaymentOrderPending } = await import("@/lib/finance/telegram-notify")
    const order = { id: "po-az", orderNumber: "PO-1", counterpartyName: "Nur", amount: 1, currency: "AZN", purpose: "" }
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const read = vi.spyOn(prisma.organization, "findUnique").mockRejectedValueOnce(new Error("connection lost"))
    await bypass(() => notifyPaymentOrderPending(order, orgId("az")))
    expect(read).toHaveBeenCalledTimes(1)
    read.mockRestore()
    logged.mockRestore()
    expect([await bell("az"), telegram, letters()]).toEqual([[], [], []])
  })

  it("a person switches one kind off, and the rest still come to their phone", async () => {
    const { GET, PUT } = await import("@/app/api/v1/users/me/notification-preferences/route")
    signIn("az")
    const shown = await (await GET(request("/api/v1/users/me/notification-preferences"))).json()
    const finance = shown.data.sections.find((section: { key: string }) => section.key === "Finance")
    const kinds = ["bill.overdue", "bill.payment_recorded", "finance.deadlines", "payment_order.pending", "payment_order.executed"]
    expect(finance.types.map((type: { key: string }) => type.key)).toEqual(expect.arrayContaining(kinds))

    const saved = await PUT(request("/api/v1/users/me/notification-preferences", "PUT", { section: "Finance", push: true, types: { "payment_order.pending": false } }))
    expect(saved.status, await saved.clone().text()).toBe(200)
    await submit("az")
    await execute("az")

    await vi.waitFor(() => expect(pushes()).toEqual([
      { userId: person("admin", "az"), title: BELL.en.executed[0], body: BELL.en.executed[1], url: "/finance/pay/order-po-az", tag: "ld-payment_order-po-az" },
    ]))
    // The switch is the push's: the bell keeps both.
    expect(said(await bell("az"))).toEqual([BELL.en.executed, BELL.en.pending])
  })

  it("the section is off until somebody turns it on: a bell row, and no push", async () => {
    await submit("en")
    expect(said(await bell("en"))).toEqual([BELL.ru.pending])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(sendPushToUser).not.toHaveBeenCalled()
  })
})

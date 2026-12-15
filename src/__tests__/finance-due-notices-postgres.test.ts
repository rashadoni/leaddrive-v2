/**
 * What went overdue and what is coming due is told by the finance job itself, once a bill or an invoice, on a real
 * Postgres (src/lib/finance/due-notices.ts).
 *
 * Until 2026-12-13 the lists were sent by a route nothing called: an organization ticked «Overdue» and «Advance
 * warning» in «Payment notifications» and received a bare number in Telegram at best. The real job runs here under the
 * tenant policy, at the hours production runs it, and what is read is what leaves — the messages to api.telegram.org,
 * the letters, the administrator's bell:
 *  - the job twice, and twice at once: one notice a bill and an invoice;
 *  - a bill the Finance overview has already turned to `overdue` (it does so when somebody opens it) is told of too;
 *  - another organization's bills, and those of one without the Finance module, reach nobody;
 *  - sums in two currencies are never added up;
 *  - the due day itself is not late. The scratch database speaks Europe/Berlin, as production does: a date sent to raw
 *    SQL without its zone moves by an hour or two, and on that day is the difference between «today» and «late»;
 *  - the migration marks the old debts as told, under FORCE ROW LEVEL SECURITY.
 * The words in three languages are finance-notices-postgres.
 *
 * Runs on FINANCE_TELEGRAM_TEST_DATABASE_URL, in the same CI step as the other two finance gates.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.FINANCE_TELEGRAM_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_TELEGRAM_DB_GATE === "required") {
  throw new Error("FINANCE_TELEGRAM_TEST_DATABASE_URL is required by the finance due notices database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "finance-due-notices-test-secret"
  const admin = process.env.FINANCE_TELEGRAM_TEST_DATABASE_URL
  if (!admin) return null
  const name = `finance_due_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "finance-due-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
type Letter = { to: string; subject: string; html: string }
const sendEmail = vi.hoisted(() => vi.fn(async (_letter: unknown) => ({ success: true })))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail }))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: vi.fn(async () => {}) }))
const telegram: Array<{ chat: string; text: string }> = []

const ROOT = process.cwd()
const MIGRATION = path.join(ROOT, "prisma/migrations/20270215090000_finance_due_notices/migration.sql")
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["users", "notifications", "bills", "invoices", "companies", "contacts", "contracts", "currencies", "user_preferences"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "finance-due-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

// Made-up bots: neither exists. C has no Finance module — and the same settings, left from when it had one.
const A = { id: "org-due-a", bot: "111111111:finance-bot-of-organization-a-tests", chat: "-1001111111111", finance: true }
const B = { id: "org-due-b", bot: "222222222:finance-bot-of-organization-b-tests", chat: "-1002222222222", finance: true }
const C = { id: "org-due-c", bot: "333333333:finance-bot-of-organization-c-tests", chat: "-1003333333333", finance: false }
const ORGS = [A, B, C]
type Org = (typeof ORGS)[number]
const EVERYWHERE = { enabled: true, channels: ["telegram", "email", "inApp"] }

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
/** The job's morning run in winter: 06:05 on the production host, 09:05 in Baku. */
const morning = (value: string) => new Date(`${value}T05:05:00.000Z`)

;(scratch ? describe : describe.skip)("overdue and coming payments told by the finance job, on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let runJob!: typeof import("@/lib/cron/finance-deadline-job").runFinanceDeadlineJob
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const letters = () => sendEmail.mock.calls.map(([letter]) => letter as Letter)
  const toChat = (org: Org) => telegram.filter((message) => message.chat === org.chat).map((message) => message.text)
  const toMail = (org: Org) => letters().filter((letter) => letter.to === `money@${org.id}.test`)
  /** How many times a bill or an invoice was named in an organization's chat. */
  const named = (org: Org, number: string) => toChat(org).join("\n").split(`${number} —`).length - 1
  const signIn = (org: Org) => {
    session.current = { user: { id: `admin-${org.id}`, organizationId: org.id, role: "admin", email: `admin@${org.id}.test`, name: "admin" } }
  }

  /** The administrator's bell: the route's answer, never the table. */
  async function bell(org: Org): Promise<string[]> {
    const { GET } = await import("@/app/api/v1/notifications/route")
    signIn(org)
    const response = await GET(new NextRequest("http://localhost:3000/api/v1/notifications"))
    expect(response.status).toBe(200)
    const rows = (await response.json()).data.notifications as Array<{ title: string; message: string }>
    return rows.map((row) => `${row.title}: ${row.message}`)
  }

  async function run(now: Date) {
    const result = await runJob(now)
    expect(result).toMatchObject({ status: "completed", value: { failedOrganizations: 0 } })
    if (result.status !== "completed") throw new Error("the job did not run")
    return result.value
  }

  type Row = { amount?: string; currency?: string; status?: string; due: string }
  const bill = (org: Org, billNumber: string, { amount = "100", currency = "AZN", status = "pending", due }: Row) => bypass(() => prisma.bill.create({
    data: { organizationId: org.id, billNumber, vendorName: "Landlord LLC", title: "Rent", status, totalAmount: amount, balanceDue: status === "paid" ? "0" : amount, currency, dueDate: day(due) },
  }))
  const invoice = (org: Org, invoiceNumber: string, { amount = "100", currency = "AZN", status = "sent", due }: Row) => bypass(() => prisma.invoice.create({
    data: { organizationId: org.id, invoiceNumber, title: "Services", recipientName: "Kamran", status, totalAmount: amount, balanceDue: status === "paid" ? "0" : amount, currency, dueDate: day(due) },
  }))
  const settingsOf = (org: Org, change: Record<string, unknown> = {}) => ({
    language: "ru",
    financeNotifications: {
      recipientEmail: `money@${org.id}.test`, telegramBotToken: org.bot, telegramChatId: org.chat,
      overdue: EVERYWHERE, advance: { ...EVERYWHERE, daysBeforeDeadline: 7 }, ...change,
    },
  })
  const choose = (org: Org, change: Record<string, unknown>) => bypass(() => prisma.organization.update({ where: { id: org.id }, data: { settings: settingsOf(org, change) } }))

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'finance-due-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    sql(adminUrl!, `ALTER DATABASE "${scratch!.name}" SET timezone TO 'Europe/Berlin'`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!/^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/.test(String(input))) throw new Error(`unexpected outbound request to ${String(input)}`)
      const body = JSON.parse(String(init?.body)) as { chat_id: unknown; text: string }
      telegram.push({ chat: String(body.chat_id), text: body.text })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    runJob = (await import("@/lib/cron/finance-deadline-job")).runFinanceDeadlineJob
    await bypass(async () => {
      for (const org of ORGS) {
        await prisma.organization.create({ data: { id: org.id, name: org.id, slug: org.id, modules: { crm: true, sales: true, finance: org.finance } } })
        await prisma.user.create({ data: { id: `admin-${org.id}`, organizationId: org.id, email: `admin@${org.id}.test`, name: "admin", passwordHash: "-", role: "admin" } })
      }
    })
    const zone = (await bypass(() => prisma.$queryRaw`SELECT current_setting('TimeZone') AS zone`)) as Array<{ zone: string }>
    expect(zone[0].zone).toBe("Europe/Berlin")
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
    await bypass(async () => {
      for (const org of ORGS) await prisma.organization.update({ where: { id: org.id }, data: { settings: settingsOf(org) } })
      await prisma.notification.deleteMany({})
      await prisma.bill.deleteMany({})
      await prisma.invoice.deleteMany({})
      await prisma.systemJobLease.deleteMany({})
    })
  })

  it("the job twice: one notice a bill and an invoice, two currencies side by side, nobody else's", async () => {
    await bill(A, "B-1", { amount: "1500", due: "2026-12-10" })
    await bill(A, "B-2", { amount: "200.50", currency: "USD", due: "2026-12-11" })
    await invoice(A, "INV-1", { amount: "700", due: "2026-12-12" })
    await bill(B, "B-9", { amount: "40", due: "2026-12-12" })
    await bill(C, "B-8", { amount: "60", due: "2026-12-12" })

    expect(await run(morning("2026-12-15"))).toMatchObject({ toldOverdue: 4, toldDueSoon: 0 })

    expect(toChat(A)).toHaveLength(2)
    expect(toChat(A)[0]).toContain("🔴 <b>Просроченные платежи: 2, на сумму 1 500 AZN, 200,50 USD</b>")
    expect(toChat(A)[0]).toContain("• B-1 — Landlord LLC: <b>1 500 AZN</b> (срок 10 дек. 2026")
    expect(toChat(A)[0]).toContain("• B-2 — Landlord LLC: <b>200,50 USD</b> (срок 11 дек. 2026")
    expect(toChat(A)[1]).toContain("🔴 <b>Просроченные счета: 1, на сумму 700 AZN</b>")
    expect(toMail(A).map((letter) => letter.subject)).toEqual(["Просроченные платежи: 2, на сумму 1 500 AZN, 200,50 USD", "Просроченные счета: 1, на сумму 700 AZN"])
    expect(await bell(A)).toEqual(["Просроченные счета: Счетов: 1, на сумму 700 AZN", "Просроченные платежи: Счетов: 2, на сумму 1 500 AZN, 200,50 USD"])
    // B hears of its own bill alone; C has no Finance, and its settings are left from when it did.
    expect(toChat(B)).toHaveLength(1)
    expect(toChat(B)[0]).toContain("B-9")
    expect(await bell(B)).toEqual(["Просроченные платежи: Счетов: 1, на сумму 40 AZN"])
    expect([toChat(C), toMail(C), await bypass(() => prisma.notification.count({ where: { organizationId: C.id } }))]).toEqual([[], [], 0])

    for (const again of [morning("2026-12-15"), morning("2026-12-16"), morning("2027-01-20")]) {
      expect(await run(again)).toMatchObject({ toldOverdue: 0, toldDueSoon: 0 })
    }
    expect(telegram).toHaveLength(3)
    expect(letters()).toHaveLength(3)
    expect(await bell(A)).toHaveLength(2)
  })

  it("two runs at once take a bill once", async () => {
    const { sendDueNotices } = await import("@/lib/finance/due-notices")
    const numbers = Array.from({ length: 8 }, (_, n) => `B-${n + 1}`)
    for (const number of numbers) await bill(A, number, { due: "2026-12-10" })
    await invoice(A, "INV-1", { due: "2026-12-18" })

    // Past the job's lease on purpose: what is tried is the mark on the row.
    const told = await Promise.all(Array.from({ length: 4 }, () => bypass(() => sendDueNotices({ id: A.id, settings: settingsOf(A) }, morning("2026-12-15")))))

    expect(told.reduce((sum, one) => sum + one.overdue, 0)).toBe(8)
    expect(told.reduce((sum, one) => sum + one.dueSoon, 0)).toBe(1)
    for (const number of [...numbers, "INV-1"]) expect([number, named(A, number)]).toEqual([number, 1])
  })

  it("a bill the Finance overview has already turned to «overdue» is told of all the same", async () => {
    await bill(A, "B-1", { due: "2026-12-10" })
    await invoice(A, "INV-1", { due: "2026-12-10" })
    vi.useFakeTimers({ toFake: ["Date"], now: day("2026-12-14") })
    try {
      const { GET } = await import("@/app/api/finance/dashboard/route")
      signIn(A)
      expect((await GET(new NextRequest("http://localhost:3000/api/finance/dashboard?year=2026"))).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
    expect(await bypass(() => prisma.bill.findFirst({ where: { billNumber: "B-1" }, select: { status: true } }))).toEqual({ status: "overdue" })

    const summary = await run(morning("2026-12-15"))
    expect(summary).toMatchObject({ overdueBills: 0, overdueInvoices: 0, toldOverdue: 2 })
    expect([named(A, "B-1"), named(A, "INV-1")]).toEqual([1, 1])
  })

  it("an organization that never opened the settings finds the lists in the bell", async () => {
    await bypass(() => prisma.organization.update({ where: { id: A.id }, data: { settings: { language: "ru" } } }))
    await bill(A, "B-1", { amount: "1500", due: "2026-12-10" })
    await invoice(A, "INV-1", { amount: "700", due: "2026-12-18" })
    expect(await run(morning("2026-12-15"))).toMatchObject({ toldOverdue: 1, toldDueSoon: 1 })
    expect(await bell(A)).toEqual(["Приближаются сроки оплаты: ждём оплаты: 1", "Просроченные платежи: Счетов: 1, на сумму 1 500 AZN"])
    expect([telegram, letters()]).toEqual([[], []])
  })

  it("the due day is still in time: late is the next morning", async () => {
    await bill(A, "B-1", { due: "2026-12-15" })
    await choose(A, { advance: { enabled: false, channels: ["telegram"], daysBeforeDeadline: 7 } })
    await run(morning("2026-12-15"))
    expect(telegram).toEqual([])
    await run(morning("2026-12-16"))
    expect(named(A, "B-1")).toBe(1)
    expect(toChat(A)[0]).toContain("Просроченные платежи: 1")
  })

  it.each([
    ["winter", "2026-12-15", "+01:00"],
    ["summer", "2027-07-15", "+02:00"],
  ])("of the day's four runs in %s one speaks, in the morning", async (_season, date, hostZone) => {
    await bill(A, "B-1", { due: "2026-12-01" })
    const spoke: string[] = []
    for (const at of ["00:05", "06:05", "12:05", "18:05"]) {
      await run(new Date(`${date}T${at}:00${hostZone}`))
      if (telegram.length > spoke.length) spoke.push(at)
      // Every next run finds something new, so silence is the hour's doing and not the mark's.
      await bill(A, `B-after-${at}`, { due: "2026-12-01" })
    }
    expect(spoke).toEqual(["06:05"])
  })

  it("what is coming due is told once within the chosen days, then once more when it is late", async () => {
    await choose(A, { advance: { ...EVERYWHERE, daysBeforeDeadline: 3 } })
    await bill(A, "B-today", { due: "2026-12-15" })
    await bill(A, "B-near", { amount: "300", due: "2026-12-18" })
    await bill(A, "B-far", { due: "2026-12-19" })
    await bill(A, "B-paid", { due: "2026-12-16", status: "paid" })
    await bill(A, "B-draft", { due: "2026-12-16", status: "draft" })
    await invoice(A, "INV-near", { amount: "80.25", currency: "USD", due: "2026-12-16" })
    await invoice(A, "INV-draft", { due: "2026-12-16", status: "draft" })
    await invoice(A, "INV-cancelled", { due: "2026-12-16", status: "cancelled" })

    expect(await run(morning("2026-12-15"))).toMatchObject({ toldOverdue: 0, toldDueSoon: 3 })
    expect(toChat(A)).toHaveLength(1)
    expect(toChat(A)[0]).toContain("⏰ <b>Приближаются сроки оплаты (3 дня)</b>")
    expect(toChat(A)[0]).toContain("<b>К оплате: 2, 400 AZN</b>")
    expect(toChat(A)[0]).toContain("<b>Ждём оплаты: 1, 80,25 USD</b>")
    for (const silent of ["B-far", "B-paid", "B-draft", "INV-draft", "INV-cancelled"]) expect(toChat(A)[0]).not.toContain(silent)
    expect(await bell(A)).toEqual(["Приближаются сроки оплаты: к оплате: 2, ждём оплаты: 1"])

    // The same morning again, then every morning until all is late.
    await run(morning("2026-12-15"))
    for (const date of ["16", "17", "18", "19", "20", "21"]) await run(morning(`2026-12-${date}`))
    const messages = toChat(A)
    const coming = messages.filter((text) => text.includes("⏰")).join("\n")
    const late = messages.filter((text) => text.includes("🔴")).join("\n")
    for (const number of ["B-today", "B-near", "B-far", "INV-near"]) {
      expect([number, coming.split(`${number} —`).length - 1, late.split(`${number} —`).length - 1]).toEqual([number, 1, 1])
    }
  })

  it("a due date moved to another day is a new one", async () => {
    await invoice(A, "INV-1", { due: "2026-12-10" })
    await run(morning("2026-12-15"))
    expect(named(A, "INV-1")).toBe(1)
    await bypass(() => prisma.invoice.updateMany({ where: { invoiceNumber: "INV-1" }, data: { dueDate: day("2026-12-20"), status: "sent" } }))
    await run(morning("2026-12-16"))
    expect(toChat(A).at(-1)).toContain("⏰")
    await run(morning("2026-12-21"))
    expect(toChat(A).at(-1)).toContain("🔴")
    await run(morning("2026-12-22"))
    expect(named(A, "INV-1")).toBe(3)
  })

  it("with nowhere to send, nothing is counted as told; a channel turned on later hears what is late by then", async () => {
    // Saved as Telegram alone, and no bot of its own.
    const chatOnly = { enabled: true, channels: ["telegram"] }
    await bypass(() => prisma.organization.update({
      where: { id: A.id }, data: { settings: { language: "ru", financeNotifications: { overdue: chatOnly, advance: { ...chatOnly, daysBeforeDeadline: 7 } } } },
    }))
    await bill(A, "B-1", { due: "2026-12-10" })
    expect(await run(morning("2026-12-15"))).toMatchObject({ overdueBills: 1, toldOverdue: 0 })
    expect(await bell(A)).toEqual([])
    expect(await bypass(() => prisma.bill.findFirst({ select: { status: true, overdueToldFor: true } }))).toEqual({ status: "overdue", overdueToldFor: null })

    await choose(A, {})
    await run(morning("2026-12-16"))
    expect(named(A, "B-1")).toBe(1)
  })

  it("the migration takes the old debts as told, and nothing else", async () => {
    const old = "2020-01-10"
    await bill(A, "B-old", { due: old })
    await bill(A, "B-old-draft", { due: old, status: "draft" })
    await bill(B, "B-old-b", { due: old, status: "overdue" })
    await invoice(A, "INV-old", { due: old, status: "overdue" })
    await invoice(A, "INV-ahead", { due: "2099-01-10" })
    // As production runs it: by the tables' owner, which FORCE ROW LEVEL SECURITY holds as well.
    const tables = ["bills", "invoices"]
    sql(scratch!.adminDb, tables.map((table) => `ALTER TABLE "${table}" DROP COLUMN "overdueToldFor", DROP COLUMN "dueSoonToldFor", OWNER TO "${scratch!.role}";`).join("\n"))
    sql(scratch!.appDb, readFileSync(MIGRATION, "utf8"))

    const bills = await bypass(() => prisma.bill.findMany({ select: { billNumber: true, overdueToldFor: true, dueSoonToldFor: true }, orderBy: { billNumber: "asc" } }))
    expect(bills).toEqual([
      { billNumber: "B-old", overdueToldFor: day(old), dueSoonToldFor: null },
      { billNumber: "B-old-b", overdueToldFor: day(old), dueSoonToldFor: null },
      { billNumber: "B-old-draft", overdueToldFor: null, dueSoonToldFor: null },
    ])
    const invoices = await bypass(() => prisma.invoice.findMany({ select: { invoiceNumber: true, overdueToldFor: true }, orderBy: { invoiceNumber: "asc" } }))
    expect(invoices).toEqual([{ invoiceNumber: "INV-ahead", overdueToldFor: null }, { invoiceNumber: "INV-old", overdueToldFor: day(old) }])
    const policy = await bypass(() => prisma.$queryRaw`SELECT relname::text AS name, relrowsecurity AS on, relforcerowsecurity AS forced FROM pg_class WHERE relname IN ('bills', 'invoices') ORDER BY relname`)
    expect(policy).toEqual(tables.map((name) => ({ name, on: true, forced: true })))

    await run(morning("2026-12-15"))
    expect(telegram).toEqual([])
  })
})

/**
 * The «Finance» panel on a real Postgres under row-level security (src/lib/finance/panel.ts), through its own route.
 *
 *  - Its three figures are the overview's own: the same request to the overview answers the same numbers.
 *  - What waits is sent short. 250 bank lines and 9 overdue invoices are a count and six rows each, the most overdue first.
 *  - The bank lines one press settles are named, and that press — the «Bank» tab's own route — settles exactly them.
 *  - «ƏDV» is there only for a company the tab is on for, with the questions of its first open month.
 *  - Another organization and a role without Finance see nothing.
 *
 * Shares the database and the gate of finance-open-items-postgres.test.ts («Finance open items database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `finance_panel_${process.pid}`
  const role = `finance_panel_app_${process.pid}`
  const password = `pw${process.pid}x${Date.now()}`
  const adminScratch = new URL(admin)
  adminScratch.pathname = `/${name}`
  const app = new URL(adminScratch)
  app.username = role
  app.password = password
  process.env.DATABASE_URL = app.toString()
  return { name, role, password, adminScratch: adminScratch.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-panel"
const OTHER = "org-panel-other"
const OFF = "org-panel-off"
const OURS = "1400000001"
const CUSTOMER = "1900000049"

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const stripped = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "panel-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const signIn = (role: string, organizationId = ORG) => {
  session.current = { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.com`, name: role } }
}
const get = (url: string) => new NextRequest(`http://localhost:3000${url}`)

describe.skipIf(!scratch)("the «Finance» panel on a real Postgres under row-level security", () => {
  let app!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let panel!: typeof import("@/app/api/finance/panel/route").GET
  let overview!: typeof import("@/app/api/finance/dashboard/route").GET
  let sure!: typeof import("@/app/api/finance/bank/lines/sure/route").POST
  // The panel counts days on the organization's own day (Baku, as no zone is set here: finance/today.ts), not on UTC.
  // From 20:00 to 24:00 UTC Baku is already a day ahead, and a fixture built on the UTC day read every invoice one day
  // later than the test expected (static-checks-db on #2269, 2026-12-21 20:32 UTC).
  //
  // The routes read the clock themselves, a minute or two after the fixture was dated: a run that midnight in Baku fell
  // into read every invoice a day later all the same. So the clock they read is held at the moment the fixture is built
  // on, for the whole file — the JS clock only; the database keeps its own, and nothing here compares the two.
  const builtAt = new Date()
  const bakuDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit" }).format(builtAt)
  const today = new Date(`${bakuDay}T00:00:00.000Z`)
  const days = (n: number) => new Date(today.getTime() + n * 86_400_000)
  // The scratch organization has no currency of its own set, so the figures are asked for in manats by name.
  const read = async (query = "?currency=AZN") => {
    const res = await panel(get(`/api/finance/panel${query}`))
    expect(res.status).toBe(200)
    return (await res.json()).data as import("@/lib/finance/panel-types").FinancePanel
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: builtAt })
    const control = adminUrl!
    sql(control, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(control, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    prismaCli(["db", "execute", "--url", scratch!.adminScratch, "--file", path.join(ROOT, "prisma/migrations/20260825170000_tenant_isolation_from_migrations/migration.sql")], process.env)
    sql(control, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(control, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)

    app = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    panel = (await import("@/app/api/finance/panel/route")).GET
    overview = (await import("@/app/api/finance/dashboard/route")).GET
    sure = (await import("@/app/api/finance/bank/lines/sure/route")).POST

    await bypass(async () => {
      for (const id of [ORG, OTHER, OFF]) await app.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, finance: true }, features: id === ORG ? ["vat_declaration"] : [] } })
      for (const organizationId of [ORG, OFF]) {
        const p = organizationId === ORG ? "" : "off-"
        await app.company.create({ data: { id: `${p}co`, organizationId, name: "Müştəri MMC", voen: "1900000049" } })
        // Nine overdue (the ninth a hundred days late), one due later, one paid, one in dollars.
        await app.invoice.createMany({ data: [
          ...Array.from({ length: 9 }, (_, i) => ({ id: `${p}late-${i}`, organizationId, invoiceNumber: `${p}INV-${i}`, title: "x", companyId: `${p}co`, totalAmount: 100 + i, balanceDue: 100 + i, status: "sent", issueDate: days(-130), dueDate: days(i === 8 ? -100 : -1 - i) })),
          { id: `${p}fine`, organizationId, invoiceNumber: `${p}INV-F`, title: "x", totalAmount: 500, balanceDue: 500, status: "sent", issueDate: days(-3), dueDate: days(20) },
          { id: `${p}paid`, organizationId, invoiceNumber: `${p}INV-P`, title: "x", totalAmount: 700, balanceDue: 0, paidAmount: 700, status: "paid", issueDate: days(-40), dueDate: days(-10) },
          { id: `${p}usd`, organizationId, invoiceNumber: `${p}INV-U`, title: "x", totalAmount: 50, balanceDue: 50, currency: "USD", status: "sent", issueDate: days(-40), dueDate: days(-5) },
        ] })
        await app.bill.createMany({ data: [
          { id: `${p}b-late`, organizationId, billNumber: `${p}B-1`, vendorName: "Satıcı", title: "x", totalAmount: 300, balanceDue: 300, status: "pending", issueDate: days(-20), dueDate: days(-2) },
          { id: `${p}b-soon`, organizationId, billNumber: `${p}B-2`, vendorName: "Satıcı", title: "x", totalAmount: 200, balanceDue: 200, status: "pending", issueDate: days(-5), dueDate: days(3) },
          { id: `${p}b-far`, organizationId, billNumber: `${p}B-3`, vendorName: "Satıcı", title: "x", totalAmount: 900, balanceDue: 900, status: "pending", issueDate: days(-5), dueDate: days(30) },
        ] })
      }
      await app.bankAccount.create({ data: { id: "acc", organizationId: ORG, accountName: "Əsas", bankName: "Bank", accountNumber: "AZ21NABZ00000000137010001944" } })
      await app.bankStatement.create({ data: { id: "st", organizationId: ORG, bankAccountId: "acc", fileName: "s", fileKey: "k", format: "mt940", currency: "AZN", lineCount: 250, addedCount: 250, closingBalance: 48210.5, periodTo: days(-4) } })
      await app.bankStatementLine.createMany({ data: [
        // Two name an open invoice by its number, its VÖEN and its sum: the CRM is sure of them.
        ...[0, 1].map((i) => ({ id: `sure-${i}`, organizationId: ORG, bankAccountId: "acc", statementId: "st", lineKey: `s${i}`, direction: "in", bookedAt: days(-6), amount: 100 + i, currency: "AZN", counterpartyName: "Müştəri MMC", counterpartyTaxId: "1900000049", purpose: `INV-${i} üzrə ödəniş` })),
        ...Array.from({ length: 248 }, (_, i) => ({ id: `line-${i}`, organizationId: ORG, bankAccountId: "acc", statementId: "st", lineKey: `l${i}`, direction: "out", bookedAt: days(-5), amount: 7.5, currency: "AZN", purpose: "Xidmət haqqı" })),
      ] })
      await app.fund.createMany({ data: [{ organizationId: ORG, name: "Vergi", currentBalance: 1200, currency: "AZN" }, { organizationId: ORG, name: "Ehtiyat", currentBalance: 40, currency: "USD" }] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await app?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)
  beforeEach(() => signIn("manager"))

  it("answers the overview's own three figures", async () => {
    const data = await read()
    const seen = (await (await overview(get("/api/finance/dashboard?currency=AZN"))).json()).data
    expect([data.currency, [...data.currencies].sort()]).toEqual(["AZN", ["AZN", "USD"]])
    expect(data.receivables).toEqual({ total: seen.kpis.arTotal.amount, overdueTotal: seen.kpis.arTotal.overdueAmount, overdueCount: seen.kpis.arTotal.overdueCount })
    expect(data.receivables).toEqual({ total: 1436, overdueTotal: 936, overdueCount: 9 })
    expect(data.payables).toEqual({ total: 1400, overdueTotal: 300, overdueCount: 1, dueSoon: 2 })
    expect(data.cash).toMatchObject({ amount: 48210.5, unknown: 0 })
    expect((await read("?currency=usd")).receivables).toEqual({ total: 50, overdueTotal: 50, overdueCount: 1 })
  })

  it("sends what waits short, the most overdue first", async () => {
    const { attention, tiles } = await read()
    expect(attention.map((group) => [group.kind, group.count, group.rows.length])).toEqual([["late", 10, 6], ["pay", 2, 2], ["bank", 250, 6]])
    const late = attention[0].rows as Extract<import("@/lib/finance/panel-types").AttentionRow, { kind: "late" }>[]
    expect(late.slice(0, 3).map((row) => [row.id, row.days, row.name])).toEqual([["late-8", 100, "Müştəri MMC"], ["late-7", 8, "Müştəri MMC"], ["late-6", 7, "Müştəri MMC"]])
    expect(attention[1].rows.map((row) => [row.id, "days" in row && row.days])).toEqual([["b-late", -2], ["b-soon", 3]])
    expect(tiles).toMatchObject({ bank: { waiting: 250, accounts: 1 }, funds: { count: 2, total: 1200 }, pay: { toAgree: 0, monthly: 0 }, eqaime: { count: 0, readAt: null } })
  })

  it("names the bank lines one press settles, and the press settles exactly them", async () => {
    const bank = (await read()).attention.find((group) => group.kind === "bank")!
    expect(bank.sure.sort()).toEqual(["sure-0", "sure-1"])
    // What needs a person's word is shown before what one press settles.
    expect(bank.rows.every((row) => row.kind === "bank" && !row.sure)).toBe(true)
    const res = await sure(new NextRequest("http://localhost:3000/api/finance/bank/lines/sure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lineIds: bank.sure }) }))
    expect((await res.json()).data).toMatchObject({ done: 2 })
    const after = await read()
    expect(after.attention.map((group) => [group.kind, group.count, group.sure.length])).toEqual([["late", 8, 0], ["pay", 2, 0], ["bank", 248, 0]])
    expect(after.receivables.total).toBe(1436 - 100 - 101)
  })

  it("has «ƏDV» only where the tab is on, with nothing to ask before it is set up", async () => {
    expect((await read()).tiles.vat).toEqual({ month: null, sum: 0, state: null, questions: 0, due: null, setUp: false })
    signIn("admin", OFF)
    const off = await read()
    expect(off.tiles.vat).toBeNull()
    expect(off.attention.map((group) => [group.kind, group.count])).toEqual([["late", 10], ["pay", 2]])
  })

  it("another organization and a role without Finance see nothing", async () => {
    signIn("admin", OTHER)
    const other = await read()
    expect([other.attention, other.receivables.total, other.cash, other.tiles.bank.waiting]).toEqual([[], 0, null, 0])
    signIn("sales")
    expect((await panel(get("/api/finance/panel"))).status).toBe(403)
  })
})

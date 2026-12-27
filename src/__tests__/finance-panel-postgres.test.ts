/**
 * The «Finance» panel on a real Postgres under row-level security (src/lib/finance/panel.ts), through its own route.
 *
 *  - Its figures are the overview's own: the same request to the overview answers the same numbers.
 *  - What waits is a row a kind: 250 bank lines and 10 overdue invoices are two rows with their counts and sums.
 *  - The press that confirms what the CRM found — the route of «Bank» — settles exactly those lines.
 *  - A month of the panel and the list of «Bank» it opens are one sum, and a bank line nobody answered is money in both.
 *  - The cash desk is what a person counted plus what was paid in cash after that.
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
  let bank!: typeof import("@/app/api/finance/bank/route").GET
  let desk!: typeof import("@/app/api/finance/bank/cash/route").PUT
  let money!: typeof import("@/app/api/finance/money/route").GET
  let year!: typeof import("@/app/api/finance/money/year/route").GET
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
    bank = (await import("@/app/api/finance/bank/route")).GET
    desk = (await import("@/app/api/finance/bank/cash/route")).PUT
    money = (await import("@/app/api/finance/money/route")).GET
    year = (await import("@/app/api/finance/money/year/route")).GET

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

  const list = async (query: string) => (await (await money(get(`/api/finance/money?${query}`))).json()).data as import("@/lib/finance/money/store").MoneyList
  const send = (body: unknown) => new NextRequest("http://localhost:3000/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

  it("answers the overview's own figures, every currency apart", async () => {
    const data = await read()
    const seen = (await (await overview(get("/api/finance/dashboard?currency=AZN"))).json()).data
    expect(data.figures).toEqual({ currency: "AZN", cash: 48210.5, owed: { total: seen.kpis.arTotal.amount, late: seen.kpis.arTotal.overdueAmount }, owe: { total: seen.kpis.apTotal.amount, late: seen.kpis.apTotal.overdueAmount } })
    expect(data.figures).toMatchObject({ owed: { total: 1436, late: 936 }, owe: { total: 1400, late: 300 } })
    expect(data.others).toEqual([{ currency: "USD", cash: null, owed: { total: 50, late: 50 }, owe: { total: 0, late: 0 } }])
    expect(data.statement).toEqual({ on: days(-4).toISOString().slice(0, 10), unknown: 0, desk: false })
    expect((await read("?currency=usd")).figures).toMatchObject({ currency: "USD", cash: null, owed: { total: 50, late: 50 } })
  })

  it("says what waits in a row a kind, with whose is the largest", async () => {
    const { todo, tiles, empty } = await read()
    expect(todo).toEqual([
      { kind: "bank", count: 250, sure: 2 },
      // two who owe — not ten invoices; manats and dollars are two sums
      { kind: "late", count: 2, sums: [{ currency: "AZN", amount: 936 }, { currency: "USD", amount: 50 }], top: "Müştəri MMC" },
      { kind: "pay", count: 2, late: 1, sums: [{ currency: "AZN", amount: 300 }], top: "Satıcı" },
    ])
    expect(tiles).toMatchObject({ receivables: { open: 11 }, payables: { open: 3 }, bank: { accounts: 1, desk: false }, funds: { count: 2, sums: [{ currency: "AZN", amount: 1200 }, { currency: "USD", amount: 40 }] }, eqaime: { count: 0, unchecked: 0, readAt: null } })
    expect(empty).toBe(false)
  })

  it("a month of the panel is the sum of the payments it opens, and an unanswered bank line is money in both", async () => {
    const month = days(-5).toISOString().slice(0, 7)
    const shown = await list(`period=${month}&currency=AZN&side=out&limit=1000`)
    expect(shown.figures.went).toBe(248 * 7.5)
    expect([shown.total, shown.rows.length, shown.rows[0]]).toEqual([248, 248, expect.objectContaining({ state: "new", category: "bank:new", account: "acc", amount: -7.5, undo: null, line: { id: expect.stringContaining("line-"), sure: false } })])
    const twelve = (await (await year(get(`/api/finance/money/year?year=${month.slice(0, 4)}&currency=AZN`))).json()).data as import("@/lib/finance/money/store").MoneyYearAnswer
    const index = Number(month.slice(5)) - 1
    expect(twelve.months[index].went).toBe(shown.figures.went)
    expect(twelve.months[index].came).toBe(shown.figures.came)
    expect(twelve.went.find((row) => row.category === "bank:new")!.months[index]).toBe(248 * 7.5)
    expect((await list(`period=${month}&currency=AZN&search=yoxdur`)).total).toBe(0)
  })

  it("confirming what the CRM found settles exactly that", async () => {
    const found = ((await (await bank(get("/api/finance/bank"))).json()).data.lines as { id: string; sure: boolean }[]).filter((line) => line.sure).map((line) => line.id)
    expect(found.sort()).toEqual(["sure-0", "sure-1"])
    expect((await (await sure(send({ lineIds: found }))).json()).data).toMatchObject({ done: 2, confirmed: expect.arrayContaining(found), skipped: [] })
    const after = await read()
    expect(after.todo.slice(0, 2)).toEqual([{ kind: "bank", count: 248, sure: 0 }, expect.objectContaining({ kind: "late", count: 2, sums: [{ currency: "AZN", amount: 735 }, { currency: "USD", amount: 50 }] })])
    // The money was in the statement's balance already: the debt is less, the account is the same.
    expect(after.figures).toMatchObject({ cash: 48210.5, owed: { total: 1436 - 100 - 101 } })
  })

  it("the cash desk is what was counted, plus what was paid in cash after it", async () => {
    signIn("viewer")
    expect((await desk(send({ amount: 1, currency: "AZN" }))).status).toBe(403)
    signIn("manager")
    for (const bad of [{ amount: -1, currency: "AZN" }, { amount: 5, currency: "XYZ" }, { amount: "5", currency: "AZN" }]) expect((await desk(send(bad))).status, JSON.stringify(bad)).toBe(400)
    expect((await desk(send({ amount: 120.5, currency: "azn" }))).status).toBe(200)
    expect(await read()).toMatchObject({ figures: { cash: 48210.5 + 120.5 }, statement: { desk: true }, tiles: { bank: { desk: true } } })
    await bypass(() => app.invoicePayment.create({ data: { organizationId: ORG, invoiceId: "late-2", amount: 40, currency: "AZN", paymentMethod: "cash", paymentDate: today } }))
    expect((await read()).figures.cash).toBe(48210.5 + 160.5)
    const cash = await list(`period=${bakuDay.slice(0, 7)}&account=cash`)
    expect([cash.figures, cash.rows.map((row) => [row.state, row.doc?.number])]).toEqual([{ came: 40, went: 0, left: 40 }, [["cash", "INV-2"]]])
    // Counted again: the forty are in the drawer already.
    expect((await desk(send({ amount: 160.5, currency: "AZN" }))).status).toBe(200)
  })

  it("has «ƏDV» only where the tab is on, with nothing to ask before it is set up", async () => {
    expect((await read()).tiles.vat).toEqual({ month: null, sum: 0, state: null, questions: 0, due: null, setUp: false })
    signIn("admin", OFF)
    const off = await read()
    expect(off.tiles.vat).toBeNull()
    expect(off.todo.map((item) => [item.kind, item.count])).toEqual([["late", 2], ["pay", 2]])
  })

  it("another organization and a role without Finance see nothing", async () => {
    signIn("admin", OTHER)
    const other = await read()
    expect([other.todo, other.figures.owed.total, other.figures.cash, other.tiles.bank.accounts, other.empty]).toEqual([[], 0, null, 0, true])
    expect((await list(`period=${days(-5).toISOString().slice(0, 7)}`)).total).toBe(0)
    signIn("sales")
    expect((await panel(get("/api/finance/panel"))).status).toBe(403)
    expect((await money(get("/api/finance/money"))).status).toBe(403)
    expect((await year(get("/api/finance/money/year"))).status).toBe(403)
  })
})

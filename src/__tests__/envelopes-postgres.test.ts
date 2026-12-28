/**
 * «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй») on a real Postgres: the real routes, the
 * application connected as a role without BYPASSRLS, the fund's ledger under the guards of the pilot migration (the event,
 * the balance and the projection agree at COMMIT) and this screen's own migration with its CHECKs, keys and policy.
 *
 * One press, one line of the bank and one payment move an envelope once, however many requests meet; what is free is what
 * «Bank» says there is less what is set aside; a payment taken back returns what the envelope gave; the day that comes is
 * told of once; and another organization sees none of it. The mail server, the push and the session are stand-ins.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection. CI runs it in «Finance open items database gate».
 */
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { EnvelopeBoard, EnvelopeCard } from "@/lib/finance/envelopes/types"
import { fundGuards } from "./helpers/fund-guards"

const adminUrl = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
if (!adminUrl && process.env.FINANCE_OPEN_ITEMS_DB_GATE === "required") throw new Error("FINANCE_OPEN_ITEMS_TEST_DATABASE_URL is required by the finance open items database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.FINANCE_OPEN_ITEMS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `envelopes_${process.pid}`
  const role = `envelopes_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "envelopes-fixture-only"
  process.env.DATABASE_URL = own.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail: async () => ({ success: true }) }))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => {} }))

const ROOT = process.cwd()
const ORG = "org-env"
const OTHER = "org-env-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATIONS = ["20270418090000_fund_envelopes", "20270419090000_fund_plan_paid_from"].map((name) => path.join(ROOT, `prisma/migrations/${name}/migration.sql`))
const DAY = 86_400_000
const TABLES = ["funds", "fund_transactions", "fund_rules", "invoices", "invoice_payments", "bills", "bill_payments", "payment_orders", "payment_registry_entries", "bank_accounts", "bank_statements", "bank_statement_lines", "e_qaime_invoices", "notifications"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)
function schemaWithoutEmbeddings(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "envelopes-schema-")), "schema.prisma")
  writeFileSync(file, readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

;(scratch ? describe : describe.skip)("«Ayrılmış pul» on a real Postgres", () => {
  type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>
  type Name = "board" | "create" | "card" | "change" | "close" | "move" | "undo" | "rule" | "asks" | "answer" | "pay" | "unpay" | "payList" | "panel" | "invoicePay" | "bell"
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let actions!: typeof import("@/lib/finance/envelopes/actions")
  let store!: typeof import("@/lib/finance/envelopes/store")
  let notice!: typeof import("@/lib/finance/envelopes/notice")
  let rules!: typeof import("@/lib/finance/fund-rules")
  let route!: Record<Name, Handler>
  let createdDb = false
  let createdRole = false

  const iso = (days: number) => new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)
  const due = (days: number) => new Date(`${iso(days)}T00:00:00.000Z`)
  const as = (role: "admin" | "manager" | "viewer", organizationId = ORG) => { session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.az`, name: role } } }
  const call = async (name: Name, method = "GET", params: Record<string, string> = {}, body?: unknown) => {
    const response = await route[name](new NextRequest(`http://localhost:3000/api/finance/envelopes`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), { params: Promise.resolve(params) })
    return { status: response.status, body: await response.json().catch(() => null) as { data?: any; code?: string; details?: { left?: number } } | null } // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const inOrg = <T,>(fn: () => Promise<T>, org = ORG): Promise<T> => rls.runWithTenant(org, fn) as Promise<T>
  const bypass = <T,>(fn: () => Promise<T>): Promise<T> => rls.runWithRlsBypass(fn) as Promise<T>
  const board = async () => (await call("board")).body!.data as EnvelopeBoard
  const card = async (id: string) => (await call("card", "GET", { id })).body!.data as EnvelopeCard
  const sumOf = async (id: string) => (await board()).envelopes.find((one) => one.id === id)?.sum
  const actor = (role: "admin" | "manager") => ({ orgId: ORG, userId: `${role}-${ORG}`, admin: role === "admin" })
  const form = (over: Record<string, unknown> = {}) => ({ name: "Vergilər", kind: "tax", goal: 5000, dueOn: iso(20), repeats: true, currency: "AZN", how: "share", percent: 15, monthly: null, requestKey: randomUUID(), ...over })
  const make = async (over: Record<string, unknown> = {}) => { const made = await call("create", "POST", {}, form(over)); expect(made.status, JSON.stringify(made.body)).toBe(201); return made.body!.data.id as string }
  /** A fund of the days before this screen: opened a month ago, with no plan beside it. */
  const old = (id: string, name: string, over: Record<string, unknown> = {}) => inOrg(() => prisma.fund.create({ data: { id, organizationId: ORG, name, currency: "AZN", createdAt: due(-30), ...over } }))
  const put = (id: string, amount: number, over: Record<string, unknown> = {}) => call("move", "POST", { id }, { direction: "in", amount, requestKey: randomUUID(), ...over })
  const take = (id: string, amount: number, over: Record<string, unknown> = {}) => call("move", "POST", { id }, { direction: "out", amount, requestKey: randomUUID(), ...over })
  const line = (id: string, over: Record<string, unknown> = {}) => bypass(() => prisma.bankStatementLine.create({ data: { id, organizationId: ORG, bankAccountId: "acc", statementId: "st", lineKey: id, bookedAt: due(-2), direction: "out", amount: 700, currency: "AZN", counterpartyName: "Dövlət Vergi Xidməti", status: "done", outcome: "other", category: "tax", ...over } }))
  /** Whether the event, the row and the active projection of every fund still name one balance. */
  const agree = () => inOrg(async () => {
    const funds: { id: string; currentBalance: unknown; balanceProjections: { balance: unknown; status: string }[] }[] = await prisma.fund.findMany({ where: { organizationId: ORG }, select: { id: true, currentBalance: true, balanceProjections: { where: { status: "active" }, select: { balance: true, status: true } } } })
    for (const fund of funds) expect(fund.balanceProjections.map((one) => String(one.balance)), fund.id).toEqual([String(fund.currentBalance)])
  })

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'envelopes-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECKs, keys and policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "fund_plans"; ALTER TABLE "bank_statement_lines" DROP COLUMN "fundKeptAt";
      ALTER TABLE "fund_rules" DROP COLUMN "activeSince"; DROP INDEX "invoices_recurring_run_key"; ALTER TABLE "invoices" DROP COLUMN "recurringRunAt";`)
    // A payment's share comes once by the partial key of this one, which `db push` does not know.
    sql(scratch!.adminDb, readFileSync(path.join(ROOT, "prisma/migrations/20270222090000_fund_rules_recurring_invoices/migration.sql"), "utf8"))
    for (const file of MIGRATIONS) sql(scratch!.adminDb, readFileSync(file, "utf8"))
    sql(scratch!.adminDb, fundGuards())
    sql(scratch!.adminDb, TABLES.map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    actions = await import("@/lib/finance/envelopes/actions")
    store = await import("@/lib/finance/envelopes/store")
    notice = await import("@/lib/finance/envelopes/notice")
    rules = await import("@/lib/finance/fund-rules")
    const at = async (load: Promise<object>) => (await load) as Record<string, never>
    const [base, one, move, undo, rule, asks, answer, pay, unpay, payList, panel, invoicePay, bell] = await Promise.all([
      at(import("@/app/api/finance/envelopes/route")), at(import("@/app/api/finance/envelopes/[id]/route")), at(import("@/app/api/finance/envelopes/[id]/move/route")), at(import("@/app/api/finance/envelopes/[id]/undo/route")), at(import("@/app/api/finance/envelopes/[id]/rule/route")),
      at(import("@/app/api/finance/envelopes/asks/route")), at(import("@/app/api/finance/envelopes/asks/[lineId]/route")), at(import("@/app/api/finance/pay/[id]/payments/route")), at(import("@/app/api/finance/pay/[id]/payments/[paymentId]/route")), at(import("@/app/api/finance/pay/route")),
      at(import("@/app/api/finance/panel/route")), at(import("@/app/api/v1/invoices/[id]/payments/route")), at(import("@/app/api/v1/notifications/route")),
    ])
    route = {
      board: base.GET, create: base.POST, card: one.GET, change: one.PUT, close: one.DELETE, move: move.POST, undo: undo.POST, rule: rule.POST, asks: asks.GET, answer: answer.POST, pay: pay.POST, unpay: unpay.DELETE, payList: payList.GET, panel: panel.GET, invoicePay: invoicePay.POST, bell: bell.GET,
    }
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true }, settings: { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } })
        for (const role of ["admin", "manager", "viewer"]) await prisma.user.create({ data: { id: `${role}-${key}`, organizationId: key, email: `${role}@${key}.az`, name: role, role, passwordHash: "x", preferredLanguage: "az" } })
      }
      await prisma.bankAccount.create({ data: { id: "acc", organizationId: ORG, accountName: "Əsas hesab", bankName: "Bank", currency: "AZN" } })
      await prisma.bankStatement.create({ data: { id: "st", organizationId: ORG, bankAccountId: "acc", fileName: "x", fileKey: "x", format: "mt940", currency: "AZN", periodTo: due(-1), closingBalance: 10000, lineCount: 0, addedCount: 0 } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    as("manager")
    // The ledger keeps every movement: an envelope of the case before is closed, not deleted.
    const open: { id: string }[] = await bypass(() => prisma.fund.findMany({ where: { isActive: true }, select: { id: true } }))
    for (const { id } of open) await inOrg(() => actions.closeEnvelope(actor("admin"), id))
    await bypass(async () => {
      await prisma.bankStatementLine.deleteMany({})
      await prisma.bill.deleteMany({})
      await prisma.paymentOrder.deleteMany({})
      await prisma.invoice.deleteMany({})
      await prisma.eQaimeInvoice.deleteMany({})
      await prisma.notification.deleteMany({})
    })
  })

  describe("writing one", () => {
    it("a new envelope is a fund with a plan and one rule, and the same press twice is one", async () => {
      const body = form()
      const both = await Promise.all([call("create", "POST", {}, body), call("create", "POST", {}, body)])
      expect(both.map((one) => one.status)).toEqual([201, 201])
      expect(new Set(both.map((one) => one.body!.data.id))).toEqual(new Set([body.requestKey]))
      const [one, ...rest] = (await board()).envelopes
      expect(rest).toEqual([])
      expect(one).toEqual({ id: body.requestKey, name: "Vergilər", kind: "tax", currency: "AZN", sum: 0, goal: 5000, paid: 0, due: iso(20), dueOn: iso(20), repeats: true, rules: [{ id: expect.any(String), share: 0.15, monthly: null, active: true }] })
      await agree()
    })

    it("refuses with a code the screen can say, and writes nothing", async () => {
      for (const [over, code] of [[{ name: "  " }, "NAME_REQUIRED"], [{ goal: 0 }, "GOAL_INVALID"], [{ dueOn: "2027-02-30" }, "DAY_INVALID"], [{ percent: 101 }, "SHARE_INVALID"], [{ how: "monthly", percent: null }, "MONTHLY_INVALID"]] as const) {
        expect(await call("create", "POST", {}, form(over)), code).toMatchObject({ status: 400, body: { code } })
      }
      as("viewer")
      expect((await call("create", "POST", {}, form())).status).toBe(403)
      expect((await board()).envelopes).toEqual([])
    })

    it("another way to fill turns the first one off, and back on it counts from now", async () => {
      const id = await make()
      expect((await call("change", "PUT", { id }, form({ how: "monthly", percent: null, monthly: 300, requestKey: undefined, currency: undefined, name: "Vergi", dueOn: null }))).status).toBe(200)
      let one = (await card(id)).envelope
      expect(one).toMatchObject({ name: "Vergi", dueOn: null, repeats: false })
      expect(one.rules.filter((rule) => rule.active)).toEqual([{ id: expect.any(String), share: null, monthly: 300, active: true }])
      expect(one.rules).toHaveLength(2)
      const share = one.rules.find((rule) => rule.share)!
      expect((await call("rule", "POST", { id }, { ruleId: share.id, active: true })).status).toBe(200)
      one = (await card(id)).envelope
      expect(one.rules.every((rule) => rule.active)).toBe(true)
      // Edited again to a share: of the two that work one stays.
      expect((await call("change", "PUT", { id }, form({ percent: 12.5, requestKey: undefined, currency: undefined }))).status).toBe(200)
      expect((await card(id)).envelope.rules.filter((rule) => rule.active)).toEqual([{ id: share.id, share: 0.125, monthly: null, active: true }])
    })

    it("a fund of the days before is read by its name and takes a plan", async () => {
      await old("old-tax", "Tax Reserve", { targetAmount: 900 })
      expect((await board()).envelopes[0]).toMatchObject({ kind: "tax", goal: 900, due: null, repeats: false, rules: [] })
      expect((await call("change", "PUT", { id: "old-tax" }, form({ how: "hand", percent: null, requestKey: undefined, currency: undefined, kind: "reserve", name: "Ehtiyat" }))).status).toBe(200)
      expect((await board()).envelopes[0]).toMatchObject({ kind: "reserve", name: "Ehtiyat", goal: 5000, due: iso(20) })
      await agree()
    })

    it("the database itself refuses a kind nobody knows, and a month that repeats without a day", async () => {
      await old("old-check", "Başqa")
      const plan = (data: Record<string, unknown>) => inOrg(() => prisma.fundPlan.create({ data: { fundId: "old-check", organizationId: ORG, kind: "tax", ...data } }))
      await expect(plan({ kind: "yacht" })).rejects.toThrow(/fund_plans_kind_check/)
      await expect(plan({ repeats: true })).rejects.toThrow(/fund_plans_repeats_check/)
      await expect(plan({ organizationId: OTHER })).rejects.toThrow()
    })
  })

  describe("the money", () => {
    it("free is what «Bank» says there is, less what is set aside, on the screen and on the panel", async () => {
      const id = await make()
      expect((await put(id, 2500.5)).status).toBe(200)
      expect((await board()).money).toEqual([{ currency: "AZN", cash: 10000, on: iso(-1), unknown: 0, desk: false, setAside: 2500.5, free: 7499.5 }])
      expect((await call("panel")).body!.data.free).toEqual({ setAside: 2500.5, left: 7499.5 })
      await agree()
    })

    it("sets aside no more than is free and takes no more than there is; an account it cannot see leaves it to the person", async () => {
      const id = await make()
      expect(await put(id, 10000.01)).toMatchObject({ status: 409, body: { code: "NOT_ENOUGH_FREE", details: { left: 10000 } } })
      expect((await put(id, 10000)).status).toBe(200)
      expect(await take(id, 10000.01)).toMatchObject({ status: 409, body: { code: "NOT_ENOUGH", details: { left: 10000 } } })
      expect(await put(id, 0)).toMatchObject({ status: 400, body: { code: "AMOUNT_INVALID" } })
      await bypass(() => prisma.bankAccount.create({ data: { id: "acc-2", organizationId: ORG, accountName: "Yeni hesab", bankName: "Bank", currency: "AZN" } }))
      expect((await put(id, 500)).status).toBe(200)
      expect((await board()).money[0]).toMatchObject({ unknown: 1, free: -500 })
      await bypass(() => prisma.bankAccount.delete({ where: { id: "acc-2" } }))
    })

    it("one press moves it once, however many requests meet", async () => {
      const id = await make()
      const requestKey = randomUUID()
      const answers = await Promise.all([1, 2, 3].map(() => put(id, 400, { requestKey })))
      expect(answers.map((one) => one.status)).toEqual([200, 200, 200])
      expect(new Set(answers.map((one) => one.body!.data.moveId)).size).toBe(1)
      expect(await sumOf(id)).toBe(400)
      // The second press finds nothing left to move, and is still the same press.
      const [all, back] = [randomUUID(), randomUUID()]
      expect((await Promise.all([1, 2].map(() => put(id, 9600, { requestKey: all })))).map((one) => one.status)).toEqual([200, 200])
      expect((await Promise.all([1, 2].map(() => take(id, 9600, { requestKey: back })))).map((one) => one.status)).toEqual([200, 200])
      expect((await put(id, 9600, { requestKey: all })).status).toBe(200)
      await Promise.all([put(id, 10), put(id, 20), take(id, 5)])
      expect(await sumOf(id)).toBe(425)
      await agree()
    })

    it("is taken back by whoever moved it within ten minutes, by an administrator later, and then nothing is told of it", async () => {
      const id = await make()
      const { moveId } = (await put(id, 400)).body!.data
      expect((await board()).moves).toEqual([{ id: moveId, envelopeId: id, on: iso(0), amount: 400, how: { kind: "hand", by: "manager", mine: true } }])
      const late = new Date(Date.now() + 11 * 60_000)
      await expect(inOrg(() => actions.undoMove(actor("manager"), id, moveId, late))).rejects.toMatchObject({ code: "UNDO_LATE" })
      await expect(inOrg(() => actions.undoMove({ ...actor("manager"), userId: "somebody" }, id, moveId))).rejects.toMatchObject({ code: "UNDO_LATE" })
      const twice = await Promise.all([call("undo", "POST", { id }, { moveId }), call("undo", "POST", { id }, { moveId })])
      expect(twice.map((one) => one.status)).toEqual([200, 200])
      expect(await board()).toMatchObject({ moves: [], envelopes: [{ sum: 0 }] })
      const second = (await put(id, 50)).body!.data.moveId as string
      await inOrg(() => actions.undoMove(actor("admin"), id, second, late))
      expect(await sumOf(id)).toBe(0)
      await agree()
    })

    it("closed, its money is free again and it is only read", async () => {
      const id = await make()
      await put(id, 600)
      as("manager")
      expect((await call("close", "DELETE", { id })).status).toBe(403)
      as("admin")
      expect((await call("close", "DELETE", { id })).status).toBe(200)
      const now = await board()
      expect(now.money[0]).toMatchObject({ setAside: 0, free: 10000 })
      expect(now.closed.map((one) => one.id)).toContain(id)
      expect(await card(id)).toMatchObject({ open: false, moves: [{ amount: 600 }] })
      expect(await put(id, 10)).toMatchObject({ status: 409, body: { code: "CLOSED" } })
      expect(await call("change", "PUT", { id }, form({ requestKey: undefined, currency: undefined }))).toMatchObject({ status: 409, body: { code: "CLOSED" } })
    })
  })

  describe("how it fills", () => {
    it("its share of a customer's payment comes by itself, and the screen says of whose", async () => {
      const id = await make({ percent: 15 })
      as("admin")
      await bypass(() => prisma.invoice.create({ data: { id: "inv-1", organizationId: ORG, invoiceNumber: "INV-1", title: "Xidmət", status: "sent", totalAmount: 1000, balanceDue: 1000, currency: "AZN", recipientName: "«Sahil Kafe» MMC", issueDate: due(-5), dueDate: due(5) } }))
      expect((await call("invoicePay", "POST", { id: "inv-1" }, { amount: 900, currency: "AZN" })).status).toBe(201)
      await inOrg(() => rules.runFundRules(ORG))
      const one = await card(id)
      expect(one.envelope.sum).toBe(135)
      expect(one.moves).toEqual([{ id: expect.any(String), envelopeId: id, on: iso(0), amount: 135, how: { kind: "share", who: "«Sahil Kafe» MMC", sum: 900, percent: 15, number: "INV-1" } }])
      expect(one.thisMonth).toEqual({ sum: 135, count: 1 })
      // A company that was paid once knows no month of its own yet: thirty days at the least.
      expect(one.pace).toEqual({ perDay: 30, monthly: 900 })
      await agree()
    })
  })

  describe("what the bank sent", () => {
    it("asks about a tax that left after the envelope was there, and takes it once", async () => {
      await old("f-tax", "Vergilər")
      await put("f-tax", 1000)
      await line("l-tax")
      await line("l-new", { status: "new", category: null, outcome: null })
      await line("l-own", { category: "transfer", counterpartyName: "Vergi hesabımız" })
      await line("l-in", { direction: "in" })
      await line("l-old", { bookedAt: due(-31) })
      await line("l-fee", { category: "fee", counterpartyName: "Bank" })
      const asked = (await call("asks")).body!.data
      expect(asked).toEqual([{ lineId: "l-tax", envelopeId: "f-tax", envelope: "Vergilər", sum: 700, take: 700, currency: "AZN", on: iso(-2), who: "Dövlət Vergi Xidməti", category: "tax", what: null }])
      const both = await Promise.all([call("answer", "POST", { lineId: "l-tax" }, { answer: "take" }), call("answer", "POST", { lineId: "l-tax" }, { answer: "take" })])
      expect(both.some((one) => one.status === 200)).toBe(true)
      expect(await sumOf("f-tax")).toBe(300)
      expect((await call("asks")).body!.data).toEqual([])
      expect(await call("answer", "POST", { lineId: "l-tax" }, { answer: "take" })).toMatchObject({ status: 409, body: { code: "MOVED" } })
      // Taken back, it is asked again, and again it can be taken.
      const { moveId } = both.find((one) => one.status === 200)!.body!.data
      expect((await call("undo", "POST", { id: "f-tax" }, { moveId })).status).toBe(200)
      expect((await call("asks")).body!.data).toHaveLength(1)
      expect((await call("answer", "POST", { lineId: "l-tax" }, { answer: "take" })).status).toBe(200)
      expect(await sumOf("f-tax")).toBe(300)
      expect((await board()).moves[0]).toMatchObject({ amount: -700, how: { kind: "bank", who: "Dövlət Vergi Xidməti", category: "tax", on: iso(-2) } })
      await agree()
    })

    it("«let it lie» is not asked again until taken back; an envelope that holds less gives what it has", async () => {
      await old("f-tax2", "Vergilər")
      await put("f-tax2", 250)
      await line("l-tax2")
      expect((await call("asks")).body!.data[0]).toMatchObject({ sum: 700, take: 250 })
      expect((await call("answer", "POST", { lineId: "l-tax2" }, { answer: "keep" })).status).toBe(200)
      expect((await board()).asks).toEqual([])
      expect((await call("answer", "POST", { lineId: "l-tax2" }, { answer: "again" })).status).toBe(200)
      expect((await board()).asks).toHaveLength(1)
      as("viewer")
      expect((await call("answer", "POST", { lineId: "l-tax2" }, { answer: "take" })).status).toBe(403)
    })
  })

  describe("«Biz ödəyirik»", () => {
    const bill = (id: string, over: Record<string, unknown> = {}) => bypass(() => prisma.bill.create({ data: { id, organizationId: ORG, billNumber: id.toUpperCase(), vendorName: "«Texno Anbar» MMC", title: "Yeni printer", status: "pending", totalAmount: 500, balanceDue: 500, currency: "AZN", issueDate: due(-10), dueDate: due(5), ...over } }))
    const pay = (key: string, over: Record<string, unknown> = {}) => call("pay", "POST", { id: key }, { place: "acc", date: iso(0), ...over })
    const until = async (id: string, sum: number) => { for (let turn = 0; turn < 40 && (await sumOf(id)) !== sum; turn++) await new Promise((resolve) => setTimeout(resolve, 50)); expect(await sumOf(id)).toBe(sum) }

    it("a payment is taken from its envelope, the bank's line of it is not asked about, and taken back it returns", async () => {
      await old("f-prn", "Yeni printer")
      await put("f-prn", 600)
      await bill("prn")
      expect((await call("payList")).body!.data.envelopes).toEqual([{ id: "f-prn", name: "Yeni printer", kind: "other", currency: "AZN", sum: 600, due: null }])
      const paid = await pay("bill-prn", { envelope: "f-prn" })
      expect(paid.body!.data).toEqual({ paymentId: expect.any(String), taken: { name: "Yeni printer", amount: 500, left: 100 } })
      expect(await sumOf("f-prn")).toBe(100)
      const { paymentId } = paid.body!.data
      await line("l-prn", { amount: 500, category: null, outcome: "bill_payment", billPaymentId: paymentId, counterpartyName: "Texno Anbar", bookedAt: due(0) })
      expect((await board()).asks).toEqual([])
      expect((await board()).moves[0]).toMatchObject({ amount: -500, how: { kind: "paid", who: "«Texno Anbar» MMC", what: "Yeni printer", href: "/finance/pay/bill-prn" } })
      as("admin")
      expect((await call("unpay", "DELETE", { id: "bill-prn", paymentId })).status).toBe(200)
      await until("f-prn", 600)
      expect(await inOrg(() => actions.giveBackUndone(ORG))).toBe(0)
      await agree()
    })

    it("the envelope gives what it holds, and never stands in the payment's way", async () => {
      await old("f-small", "Yeni printer")
      await put("f-small", 120)
      await bill("small")
      expect((await pay("bill-small", { envelope: "f-small" })).body!.data.taken).toEqual({ name: "Yeni printer", amount: 120, left: 0 })
      await bill("none")
      const answer = await pay("bill-none", { envelope: "nobody" })
      expect(answer.status).toBeLessThan(300)
      expect(answer.body!.data.taken).toBeNull()
      const left = await bypass(() => prisma.bill.findUnique({ where: { id: "none" }, select: { status: true } }) as Promise<{ status: string }>)
      expect(left.status).toBe("paid")
    })

    it("what is bought is not saved for again; taken back it is; given a new sum the count begins anew", async () => {
      const id = await make({ name: "Yeni printer", kind: "purchase", goal: 500, dueOn: iso(9), repeats: false, how: "hand", percent: null })
      const view = async () => (await board()).envelopes.find((one) => one.id === id)!
      await put(id, 200)
      await bill("bought")
      expect(await view()).toMatchObject({ sum: 200, paid: 0 })
      // The envelope held less than the bill: the printer is bought all the same.
      const paid = await pay("bill-bought", { envelope: id })
      expect(paid.body!.data.taken).toMatchObject({ amount: 200, left: 0 })
      expect(await view()).toMatchObject({ sum: 0, paid: 500, goal: 500, due: iso(9) })
      expect((await card(id)).envelope).toMatchObject({ sum: 0, paid: 500 })
      const again = { ...form({ name: "Yeni printer", kind: "purchase", goal: 500, dueOn: iso(9), repeats: false, how: "hand", percent: null }), currency: undefined, requestKey: undefined }
      expect((await call("change", "PUT", { id }, { ...again, name: "Printer" })).status).toBe(200)
      expect(await view()).toMatchObject({ name: "Printer", paid: 500 })
      expect((await call("change", "PUT", { id }, { ...again, goal: 900 })).status).toBe(200)
      expect(await view()).toMatchObject({ goal: 900, paid: 0 })
      as("admin")
      expect((await call("unpay", "DELETE", { id: "bill-bought", paymentId: paid.body!.data.paymentId })).status).toBe(200)
      await until(id, 200)
      expect(await view()).toMatchObject({ sum: 200, paid: 0 })
    })

    it("half of it paid, a corrected sum is still the same purchase", async () => {
      const id = await make({ name: "Yeni printer", kind: "purchase", goal: 1000, dueOn: iso(9), repeats: false, how: "hand", percent: null })
      await put(id, 700)
      await bill("half")
      await pay("bill-half", { envelope: id })
      const body = { ...form({ name: "Yeni printer", kind: "purchase", goal: 1200, dueOn: iso(12), repeats: false, how: "hand", percent: null }), currency: undefined, requestKey: undefined }
      expect((await call("change", "PUT", { id }, body)).status).toBe(200)
      expect((await board()).envelopes.find((one) => one.id === id)).toMatchObject({ goal: 1200, sum: 200, paid: 500, due: iso(12) })
    })

    it("a monthly one that was paid before its day waits for the next month", async () => {
      const id = await make({ name: "Maaş", kind: "salary", goal: 700, dueOn: iso(3), repeats: true, how: "hand", percent: null })
      await put(id, 700)
      await line("l-pay", { amount: 690, category: "salary", counterpartyName: "Əməkdaşlar", bookedAt: due(0) })
      const [ask] = (await board()).asks
      expect(ask).toMatchObject({ envelopeId: id, take: 690 })
      expect((await call("answer", "POST", { lineId: "l-pay" }, { answer: "take" })).status).toBe(200)
      const after = (await board()).envelopes.find((one) => one.id === id)!
      expect(after).toMatchObject({ sum: 10, paid: 0, dueOn: iso(3) })
      expect(after.due! > iso(27)).toBe(true)
    })

    it("an order of the old kind gives and returns the same way", async () => {
      await old("f-pay", "Maaş")
      await put("f-pay", 1000)
      await bypass(() => prisma.paymentOrder.create({ data: { id: "po", organizationId: ORG, orderNumber: "PO", counterpartyName: "Əməkdaşlar", amount: 700, currency: "AZN", purpose: "Əmək haqqı", status: "approved", createdBy: `manager-${ORG}` } }))
      const paid = await pay("order-po", { envelope: "f-pay" })
      expect(paid.body!.data.taken).toEqual({ name: "Maaş", amount: 700, left: 300 })
      as("admin")
      expect((await call("unpay", "DELETE", { id: "order-po", paymentId: paid.body!.data.paymentId })).status).toBe(200)
      await until("f-pay", 1000)
    })
  })

  describe("what the CRM says itself", () => {
    const noon = () => new Date(`${iso(0)}T06:00:00.000Z`)
    const org = () => bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { id: true, settings: true } }) as Promise<{ id: string; settings: unknown }>)

    it("a week before the day it tells the administrator how much is missing, once", async () => {
      const id = await make({ dueOn: iso(5), how: "hand", percent: null })
      await put(id, 1500)
      const company = await org()
      const tell = (now: Date) => inOrg(() => notice.tellOfShortEnvelopes(company, now))
      expect(await tell(new Date(noon().getTime() - 3 * 3_600_000))).toBe(0)
      const both = await Promise.all([tell(noon()), tell(noon())])
      expect(both.sort()).toEqual([0, 1])
      expect(await tell(noon())).toBe(0)
      as("admin")
      const rows = (await call("bell")).body!.data.notifications as { title: string; message: string; url: string }[]
      expect(rows.map((row) => [row.title, row.message.replace(/\s+/g, " "), row.url])).toEqual([["«Vergilər» üçün ayrılan pul çatmır", "3 500 AZN çatmır, 5 gün qalıb", `/finance/funds/${id}`]])
    })

    it("one that is full, one with a far day and one with none say nothing", async () => {
      const full = await make({ goal: 100, dueOn: iso(5), how: "hand", percent: null })
      await put(full, 100)
      await make({ name: "Uzaq", dueOn: iso(30), how: "hand", percent: null })
      await make({ name: "Günsüz", dueOn: null, repeats: false, how: "hand", percent: null })
      expect(await inOrg(async () => notice.tellOfShortEnvelopes(await org(), noon()))).toBe(0)
    })

    it("names the VAT of the month behind until the 20th, by the e-qaimə, and what salaries take", async () => {
      const eqaime = (id: string, direction: string, day: string, vatAmount: number, over: Record<string, unknown> = {}) => bypass(() => prisma.eQaimeInvoice.create({ data: {
        id, organizationId: ORG, ownVoen: "1701234561", ownName: "Biz", direction, portalId: id, serialNumber: id, kind: "defaultInvoice", status: "approved", issuedAt: new Date(`${day}T08:00:00.000Z`), counterpartyVoen: "1405660273", counterpartyName: "«Texno Anbar» MMC", netAmount: 1000, vatAmount, totalAmount: 1000 + vatAmount, items: [], ...over,
      } }))
      await eqaime("s1", "outbox", "2026-11-10", 1800)
      await eqaime("b1", "inbox", "2026-11-12", 300)
      await eqaime("s2", "outbox", "2026-12-03", 900)
      for (const [id, day] of [["w1", "2026-09-05"], ["w2", "2026-10-05"], ["w3", "2026-11-05"]]) await line(id, { category: "salary", counterpartyName: "Əməkdaşlar", amount: 4000, bookedAt: new Date(`${day}T00:00:00.000Z`) })
      const hints = async (at: string) => (await inOrg(() => store.loadEnvelopeBoard(ORG, null, new Date(at)))).hints
      expect(await hints("2026-12-10T08:00:00Z")).toEqual({ tax: { sum: 1500, month: "2026-11", due: "2026-12-20" }, salary: { sum: 4000, day: 5, due: "2027-01-05" } })
      expect((await hints("2026-12-21T08:00:00Z")).tax).toEqual({ sum: 900, month: "2026-12", due: "2027-01-20" })
    })
  })

  it("another organization sees none of it and moves nothing", async () => {
    const id = await make()
    await put(id, 100)
    as("admin", OTHER)
    expect(await board()).toMatchObject({ envelopes: [], closed: [], moves: [], asks: [] })
    expect((await call("card", "GET", { id })).status).toBe(404)
    expect((await take(id, 10)).status).toBe(404)
    expect((await call("change", "PUT", { id }, form({ requestKey: undefined, currency: undefined }))).status).toBe(404)
    expect((await call("close", "DELETE", { id })).status).toBe(404)
    // The same id asked for as a new one: theirs is not touched, and nobody else's is answered as one's own.
    expect(await call("create", "POST", {}, form({ requestKey: id }))).toMatchObject({ status: 409, body: { code: "MOVED" } })
    as("manager")
    expect(await sumOf(id)).toBe(100)
  })
})

/**
 * «Biz ödəyirik» (owner 2026-12-27, docs/mockups/we-pay) on a real Postgres under the tenant policy and the CHECKs of its
 * own migration: one list of bills, orders and new e-qaimə that owes what «Kreditor» owes; a consent that is asked,
 * answered and asked again; no payment without it; one sum that never leaves twice; a monthly payment that makes one bill
 * a day of it however many runs meet it; and another organization that sees none of it.
 *
 * Real handlers, RLS wrappers, bell and database; the mail server, the push and the session are stand-ins.
 *
 * FINANCE_OPEN_ITEMS_TEST_DATABASE_URL — an admin connection; without it the suite is skipped. CI runs it in the gate
 * «Finance open items database gate» of pr-checks and of the deploy, where a missing URL is a failure.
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
  const name = `we_pay_${process.pid}`
  const role = `we_pay_role_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const own = new URL(adminDb)
  own.username = role
  own.password = "we-pay-fixture-only"
  process.env.DATABASE_URL = own.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail: async () => ({ success: true }) }))
vi.mock("@/lib/push-send", () => ({ sendPushToUser: async () => {} }))

const ROOT = process.cwd()
const ORG = "org-pay"
const OTHER = "org-pay-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20270408090000_we_pay/migration.sql")
const DAY = 86_400_000
const TABLES = ["bills", "bill_payments", "payment_orders", "payment_registry_entries", "companies", "bank_accounts", "e_qaime_invoices", "notifications"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "we-pay-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("«Biz ödəyirik» on a real Postgres", () => {
  type Handler<C = unknown> = (request: NextRequest, context: C) => Promise<Response>
  type Routes = Record<"list" | "add" | "card" | "change" | "consent" | "pay" | "back" | "move" | "agreeMany" | "payMany" | "rule" | "monthly" | "monthlyOne" | "file" | "requisites" | "stats" | "byHand" | "bell", Handler<{ params: Promise<Record<string, string>> }>>
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let issue!: typeof import("@/lib/finance/pay/monthly").issueMonthlyBills
  let loadAsked!: typeof import("@/lib/finance/pay/store").loadAsked
  let route!: Routes
  let createdDb = false
  let createdRole = false

  /** A day of the organization counted from today, as a due date is kept. */
  const iso = (days: number) => new Date(Date.now() + 4 * 3_600_000 + days * DAY).toISOString().slice(0, 10)
  const due = (days: number) => new Date(`${iso(days)}T00:00:00.000Z`)
  const as = (role: "admin" | "manager" | "viewer", organizationId = ORG) => { session.current = { user: { id: `${role}-${organizationId}`, organizationId, role, email: `${role}@example.az`, name: role } } }
  const call = async (name: keyof Routes, method = "GET", params: Record<string, string> = {}, body?: unknown, query = "") => {
    const response = await route[name](new NextRequest(`http://localhost:3000/api/finance/pay${query}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), { params: Promise.resolve(params) })
    return { status: response.status, body: await response.json().catch(() => null) }
  }
  type Row = { key: string; group: string; balance: number; bucket: number; late: number | null; own: boolean; source: string; consent: { state: string; by: string | null; reason: string | null }; payment: { confirmed: boolean } | null }
  const list = async (query = "") => (await call("list", "GET", {}, undefined, query)).body.data as { rows: Row[]; dues: { currency: string; total: number; count: number; late: number }[]; money: { cash: number | null; left: number | null }; rule: number | null; accounts: { id: string; amount: number | null }[]; requisites: Record<string, { account: string | null }>; approver: string | null; empty: boolean; earlier: boolean }
  const rowOf = async (key: string) => (await list()).rows.find((row) => row.key === key)
  const rule = (from: number | null) => bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", invoice: { defaultCurrency: "AZN" }, payApproval: { from } } } }))
  const form = (over: Record<string, unknown> = {}) => ({ vendorId: "c-pay", vendorName: "«Mərkəz Plaza» MMC", title: "Ofis kirayəsi", amount: "2400", currency: "AZN", dueDate: iso(3), ...over })
  const add = async (over: Record<string, unknown> = {}) => { const made = await call("add", "POST", {}, form(over)); expect(made.status, JSON.stringify(made.body)).toBe(201); return made.body.data.key as string }
  const money = (over: Record<string, unknown> = {}) => ({ place: "acc", date: iso(0), ...over })
  const bell = async (role: "admin" | "manager") => { as(role); return ((await call("bell")).body.data.notifications as { title: string; url: string }[]).map((row) => [row.title, row.url]) }

  async function bill(id: string, over: Record<string, unknown> = {}) {
    const total = Number(over.totalAmount ?? 100)
    await bypass(() => prisma.bill.create({ data: { id, organizationId: ORG, billNumber: id.toUpperCase(), vendorName: "«Mərkəz Plaza» MMC", vendorId: "c-pay", title: `İş ${id}`, status: "pending", totalAmount: total, balanceDue: total, currency: "AZN", issueDate: due(-20), dueDate: due(20), createdBy: `manager-${ORG}`, ...over } }))
    return `bill-${id}`
  }
  async function order(id: string, over: Record<string, unknown> = {}) {
    await bypass(() => prisma.paymentOrder.create({ data: { id, organizationId: ORG, orderNumber: id.toUpperCase(), counterpartyName: "Əmək haqqı", amount: 700, currency: "AZN", purpose: "Dekabr", status: "approved", createdBy: `manager-${ORG}`, ...over } }))
    return `order-${id}`
  }
  const eqaime = (id: string, over: Record<string, unknown> = {}) => bypass(() => prisma.eQaimeInvoice.create({ data: {
    id, organizationId: ORG, ownVoen: "1701234561", ownName: "Biz", direction: "inbox", portalId: id, serialNumber: `MT${id}`, kind: "defaultInvoice", status: "approved", issuedAt: due(-2), counterpartyVoen: "1405660273", counterpartyName: "«Texno Anbar» MMC",
    netAmount: 200, vatAmount: 36, totalAmount: 236, items: [{ name: "Kağız", quantity: "4", unit: "qutu", cost: "200" }], ...over,
  } }))

  beforeAll(async () => {
    // The routes read the clock themselves, seconds after a case has counted its days from today: at Baku's midnight those
    // would be two different days. The suite stands at noon of the day it began in; the database keeps its own clock.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10)}T08:00:00.000Z`) })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'we-pay-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration itself, not what `db push` made of the schema: its CHECKs, keys and policy are what is tested.
    sql(scratch!.adminDb, `DROP TABLE "monthly_bills"; ALTER TABLE "bills" DROP COLUMN "approvalAskedAt", DROP COLUMN "approvedAt", DROP COLUMN "approvedBy", DROP COLUMN "refusedAt", DROP COLUMN "refusedBy", DROP COLUMN "refusalReason", DROP COLUMN "monthlyBillId", DROP COLUMN "monthlyOn";
ALTER TABLE "bill_payments" DROP COLUMN "bankAccountId"; ALTER TABLE "e_qaime_invoices" DROP COLUMN "payHiddenAt";`)
    sql(scratch!.adminDb, readFileSync(MIGRATION, "utf8"))
    sql(scratch!.adminDb, TABLES.map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    issue = (await import("@/lib/finance/pay/monthly")).issueMonthlyBills
    loadAsked = (await import("@/lib/finance/pay/store")).loadAsked
    const at = async (load: Promise<object>) => (await load) as Record<string, never>
    const [base, one, consent, payments, back, move, agreeMany, payMany, ruleRoute, monthly, monthlyOne, file, requisites, stats, byHand, bellRoute] = await Promise.all([
      at(import("@/app/api/finance/pay/route")), at(import("@/app/api/finance/pay/[id]/route")), at(import("@/app/api/finance/pay/[id]/consent/route")), at(import("@/app/api/finance/pay/[id]/payments/route")), at(import("@/app/api/finance/pay/[id]/payments/[paymentId]/route")),
      at(import("@/app/api/finance/pay/[id]/move/route")), at(import("@/app/api/finance/pay/consent/route")), at(import("@/app/api/finance/pay/payments/route")), at(import("@/app/api/finance/pay/rule/route")), at(import("@/app/api/finance/pay/monthly/route")), at(import("@/app/api/finance/pay/monthly/[id]/route")),
      at(import("@/app/api/finance/pay/export/route")), at(import("@/app/api/finance/pay/requisites/[id]/route")), at(import("@/app/api/finance/payables/stats/route")), at(import("@/app/api/finance/payables/[id]/payments/route")), at(import("@/app/api/v1/notifications/route")),
    ])
    route = { list: base.GET, add: base.POST, card: one.GET, change: one.PUT, consent: consent.POST, pay: payments.POST, back: back.DELETE, move: move.POST, agreeMany: agreeMany.POST, payMany: payMany.POST, rule: ruleRoute.PUT, monthly: monthly.GET, monthlyOne: monthlyOne.PUT, file: file.GET, requisites: requisites.PUT, stats: stats.GET, byHand: byHand.POST, bell: bellRoute.GET }
    await bypass(async () => {
      for (const key of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id: key, name: `Tenant ${key}`, slug: key, modules: { crm: true, finance: true }, settings: { language: "az", invoice: { defaultCurrency: "AZN" } } } })
        for (const role of ["admin", "manager", "viewer"]) await prisma.user.create({ data: { id: `${role}-${key}`, organizationId: key, email: `${role}@${key}.az`, name: role, role, passwordHash: "x", preferredLanguage: "az" } })
      }
      await prisma.company.create({ data: { id: "c-pay", organizationId: ORG, name: "«Mərkəz Plaza» MMC", voen: "1701445512", bankAccount: "AZ21NABZ00000000137010001944", bankName: "Nümunə Bank", phone: "+994505550131" } })
      await prisma.bankAccount.createMany({ data: [{ id: "acc", organizationId: ORG, accountName: "Əsas hesab", bankName: "Bank", currency: "AZN" }, { id: "acc-usd", organizationId: ORG, accountName: "Dollar", bankName: "Bank", currency: "USD" }] })
    })
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  beforeEach(async () => {
    as("manager")
    await bypass(async () => {
      await prisma.bankStatementLine.deleteMany({})
      await prisma.bankStatement.deleteMany({})
      await prisma.paymentRegistryEntry.deleteMany({})
      await prisma.eQaimeInvoice.deleteMany({})
      await prisma.bill.deleteMany({})
      await prisma.monthlyBill.deleteMany({})
      await prisma.paymentOrder.deleteMany({})
      await prisma.notification.deleteMany({})
    })
    await rule(null)
  })

  it("one list of bills, orders and new e-qaimə; what is owed is what «Kreditor» names", async () => {
    await bill("late", { dueDate: due(-3), totalAmount: 1000, paidAmount: 400, balanceDue: 600, status: "partially_paid" })
    await bill("today", { dueDate: due(0) })
    await bill("far", { dueDate: due(40) })
    await bill("usd", { currency: "USD", totalAmount: 320 })
    await bill("draft", { status: "draft" })
    await bill("off", { status: "cancelled" })
    await bill("no", { refusedAt: new Date(), refusedBy: `admin-${ORG}`, refusalReason: "Büdcədə yoxdur" })
    await order("salary")
    await order("waits", { status: "pending_approval", amount: 50 })
    await eqaime("e1")
    await eqaime("e-old", { issuedAt: due(-90) })
    await eqaime("e-sold", { direction: "outbox" })
    await eqaime("e-dead", { status: "cancelled" })
    const board = await list()
    expect(Object.fromEntries(board.rows.map((row) => [row.key, row.group]))).toEqual({
      "bill-late": "late", "bill-today": "week", "bill-far": "later", "bill-usd": "later", "bill-draft": "new", "bill-off": "off", "bill-no": "no", "order-salary": "week", "order-waits": "ask", "eqaime-e1": "new",
    })
    expect(board.dues.map((one) => [one.currency, one.total, one.count, one.late])).toEqual([["AZN", 1550, 5, 600], ["USD", 320, 1, 0]])
    const kreditor = await call("stats", "GET", {}, undefined, "?currency=AZN")
    expect([kreditor.body.data.total, kreditor.body.data.overdueTotal]).toEqual([1550, 600])
    expect(board.requisites["c-pay"].account).toBe("AZ21NABZ00000000137010001944")
    as("admin", OTHER)
    expect((await list()).rows).toEqual([])
    expect((await call("card", "GET", { id: "bill-late" })).status).toBe(404)
    expect((await call("pay", "POST", { id: "bill-late" }, money())).status).toBe(404)
    expect((await call("consent", "POST", { id: "bill-late" }, { answer: "yes" })).status).toBe(404)
  })

  it("a sum over the rule waits for a consent: it is asked, answered by another person, and only then paid", async () => {
    as("admin")
    expect((await call("rule", "PUT", {}, { from: 1000 })).status).toBe(200)
    as("manager")
    expect((await call("rule", "PUT", {}, { from: null })).status).toBe(403)
    const small = await add({ amount: "999.99", number: "S-1" })
    const big = await add({ number: "B-1" })
    // Three days ahead is this week or the next one: it depends on the day the suite runs.
    expect([(await rowOf(small))!.group, (await rowOf(big))!.group, (await rowOf(big))!.own]).toEqual([expect.stringMatching(/week|later/), "ask", true])
    expect(await bell("admin")).toEqual([["Ödəniş razılığınızı gözləyir", `/finance/pay/${big}`]])
    as("manager")
    expect((await call("pay", "POST", { id: big }, money())).body.code).toBe("NEEDS_APPROVAL")
    // The API of before this screen asks the same.
    expect((await call("byHand", "POST", { id: big.slice(5) }, { amount: "2400" })).body.code).toBe("NEEDS_APPROVAL")
    // The panel's tile names as many as the list has in the group.
    expect(await bypass(() => loadAsked(ORG, new Date()))).toHaveLength(1)
    const own = await call("consent", "POST", { id: big }, { answer: "yes" })
    expect([own.status, own.body.code]).toEqual([403, "OWN"])
    expect((await call("consent", "POST", { id: big }, { answer: "remind" })).body.code).toBe("TOO_SOON")
    as("viewer")
    expect((await call("consent", "POST", { id: big }, { answer: "yes" })).status).toBe(403)
    as("admin")
    expect((await call("consent", "POST", { id: big }, { answer: "yes" })).status).toBe(200)
    expect((await rowOf(big))!.consent).toMatchObject({ state: "given", by: "admin" })
    expect(await bell("manager")).toEqual([["Ödənişə razılıq verildi", `/finance/pay/${big}`]])
    as("manager")
    const paid = await call("pay", "POST", { id: big }, money({ amount: 2400 }))
    expect(paid.status).toBe(201)
    expect((await rowOf(big))!.group).toBe("paid")
    const [row, register] = await bypass(() => Promise.all([prisma.billPayment.findFirst({ where: { billId: big.slice(5) } }), prisma.paymentRegistryEntry.findMany({ where: { organizationId: ORG } })]))
    expect([row!.bankAccountId, Number(row!.amount), register.length]).toEqual(["acc", 2400, 1])
    // Taking it back is an administrator's.
    expect((await call("back", "DELETE", { id: big, paymentId: paid.body.data.paymentId })).status).toBe(403)
    as("admin")
    expect((await call("back", "DELETE", { id: big, paymentId: paid.body.data.paymentId })).status).toBe(200)
    expect(await rowOf(big)).toMatchObject({ balance: 2400, consent: { state: "given" } })
    expect(await bypass(() => prisma.paymentRegistryEntry.count({ where: { organizationId: ORG } }))).toBe(0)
  })

  it("what was agreed to is what was seen: a bigger sum is asked again, a smaller one is not", async () => {
    await rule(1000)
    const key = await add({ number: "A-1" })
    as("admin")
    await call("consent", "POST", { id: key }, { answer: "yes" })
    as("manager")
    expect((await call("change", "PUT", { id: key }, form({ number: "A-1", amount: "2000" }))).status).toBe(200)
    expect((await rowOf(key))!.consent.state).toBe("given")
    expect((await call("change", "PUT", { id: key }, form({ number: "A-1", amount: "2000.01" }))).status).toBe(200)
    expect((await rowOf(key))!.group).toBe("ask")
    as("admin")
    // An administrator's own payment, and one they raise, carry their consent.
    await call("consent", "POST", { id: key }, { answer: "yes" })
    await call("change", "PUT", { id: key }, form({ number: "A-1", amount: "9000" }))
    expect((await rowOf(key))!.consent.state).toBe("given")
    expect((await rowOf(await add({ number: "A-2", amount: "5000" })))!.consent).toMatchObject({ state: "given", by: "admin" })
  })

  it("a refusal needs a reason, takes the bill out of the debts, and is asked again when it is put right", async () => {
    await rule(0)
    const key = await add({ number: "R-1" })
    as("admin")
    expect((await call("consent", "POST", { id: key }, { answer: "no", reason: "  " })).body.code).toBe("REASON_NEEDED")
    expect((await call("consent", "POST", { id: key }, { answer: "no", reason: "Bahadır" })).status).toBe(200)
    expect((await list()).dues).toEqual([])
    expect(await bell("manager")).toEqual([["Ödənişdən imtina edildi", `/finance/pay/${key}`]])
    expect((await call("pay", "POST", { id: key }, money())).body.code).toBe("NEEDS_APPROVAL")
    await call("change", "PUT", { id: key }, form({ number: "R-1", amount: "2100" }))
    expect(await rowOf(key)).toMatchObject({ group: "ask", balance: 2100, consent: { reason: null } })
    as("admin")
    await call("consent", "POST", { id: key }, { answer: "no", reason: "Yenə bahadır" })
    expect((await call("consent", "POST", { id: key }, { answer: "back" })).status).toBe(200)
    expect((await rowOf(key))!.group).toBe("ask")
    // An administrator who pays has agreed.
    expect((await call("pay", "POST", { id: key }, money())).status).toBe(201)
    expect(await rowOf(key)).toMatchObject({ group: "paid", consent: { state: "given", by: "admin" } })
  })

  it("one sum leaves once: two presses at once, and a payment of more than is left", async () => {
    const key = await bill("twice", { totalAmount: 300, balanceDue: 300 })
    const both = await Promise.all([call("pay", "POST", { id: key }, money()), call("pay", "POST", { id: key }, money())])
    expect(both.map((one) => one.status).sort()).toEqual([201, 409])
    expect(both.find((one) => one.status === 409)!.body.code).toBe("BILL_PAID")
    const part = await bill("part", { totalAmount: 300, balanceDue: 300 })
    expect((await call("pay", "POST", { id: part }, money({ amount: "100.25" }))).status).toBe(201)
    expect((await call("pay", "POST", { id: part }, money({ amount: 200 }))).body).toMatchObject({ code: "OVER_BALANCE", details: { left: 199.75 } })
    expect((await call("pay", "POST", { id: part }, money({ place: "acc-usd", amount: 1 }))).body.code).toBe("ACCOUNT_CURRENCY")
    expect((await call("pay", "POST", { id: part }, money({ place: "cash", amount: 99.75 }))).status).toBe(201)
    expect((await rowOf(part))!.balance).toBe(100)
    expect(await bypass(() => prisma.billPayment.findMany({ where: { billId: "part" }, orderBy: { amount: "asc" }, select: { paymentMethod: true, bankAccountId: true } }))).toEqual([{ paymentMethod: "cash", bankAccountId: null }, { paymentMethod: "bank_transfer", bankAccountId: "acc" }])
  })

  it("an order of the old kind beside a bill is answered as the bill, and closed by its answer or its money", async () => {
    const asked = await bill("asked", { totalAmount: 500, balanceDue: 500 })
    await order("o-asked", { billId: "asked", status: "pending_approval", amount: 500 })
    const agreed = await bill("agreed", { totalAmount: 200, balanceDue: 200 })
    await order("o-agreed", { billId: "agreed", approvedBy: `admin-${ORG}`, approvedAt: due(-1), amount: 200 })
    expect((await list()).rows.map((row) => row.key).sort()).toEqual(["bill-agreed", "bill-asked"])
    expect(await bypass(() => loadAsked(ORG, new Date()))).toHaveLength(1)
    expect([(await rowOf(asked))!.group, (await rowOf(agreed))!.consent]).toMatchObject(["ask", { state: "given", by: "admin" }])
    as("admin")
    await call("consent", "POST", { id: asked }, { answer: "yes" })
    as("manager")
    expect((await call("pay", "POST", { id: agreed }, money())).status).toBe(201)
    const orders = await bypass(() => prisma.paymentOrder.findMany({ orderBy: { id: "asc" }, select: { id: true, status: true } }))
    expect(orders).toEqual([{ id: "o-agreed", status: "cancelled" }, { id: "o-asked", status: "cancelled" }])
    expect(await rowOf(asked)).toMatchObject({ group: expect.stringMatching(/later|week/), consent: { state: "given" } })
    expect((await bypass(() => prisma.bill.findUnique({ where: { id: "agreed" } })))!.approvedBy).toBe(`admin-${ORG}`)
  })

  it("an order with no bill is agreed to, paid whole and taken back", async () => {
    const key = await order("po", { status: "pending_approval" })
    expect((await call("consent", "POST", { id: key }, { answer: "yes" })).body.code).toBe("OWN")
    expect((await call("pay", "POST", { id: key }, money())).body.code).toBe("NEEDS_APPROVAL")
    as("admin")
    await call("consent", "POST", { id: key }, { answer: "no", reason: "Səhvdir" })
    expect((await rowOf(key))!.group).toBe("no")
    as("manager")
    expect((await call("change", "PUT", { id: key }, form({ vendorId: null, vendorName: "Əmək haqqı", title: "Dekabr, düzəliş", amount: 650 }))).status).toBe(200)
    expect(await rowOf(key)).toMatchObject({ group: "ask", balance: 650 })
    as("admin")
    expect((await call("agreeMany", "POST", {}, { keys: [key, "bill-gone"] })).body.data).toEqual({ done: [{ key }], failed: [{ key: "bill-gone", code: "NOT_FOUND" }] })
    as("manager")
    expect((await call("pay", "POST", { id: key }, money({ amount: 100 }))).body.code).toBe("WHOLE_ONLY")
    const paid = await call("pay", "POST", { id: key }, money({ amount: 650 }))
    expect(paid.status).toBe(201)
    expect((await rowOf(key))!.group).toBe("paid")
    expect((await call("card", "GET", { id: key })).body.data.payments).toMatchObject([{ amount: 650, account: "Əsas hesab" }])
    as("admin")
    expect((await call("back", "DELETE", { id: key, paymentId: paid.body.data.paymentId })).status).toBe(200)
    expect((await rowOf(key))!.group).toBe("week")
    expect(await bypass(() => prisma.paymentRegistryEntry.count({ where: { organizationId: ORG } }))).toBe(0)
  })

  it("an e-qaimə is checked into one payment, asked about when it is there already, and taken off when it needs none", async () => {
    await eqaime("e1")
    const made = await call("add", "POST", {}, form({ eqaimeId: "e1", vendorId: null, vendorName: "«Texno Anbar» MMC", title: "Kağız", amount: 236, number: "MTe1" }))
    expect(made.status).toBe(201)
    expect((await list()).rows.map((row) => [row.key, row.source])).toEqual([[made.body.data.key, "eqaime"]])
    expect((await call("add", "POST", {}, form({ eqaimeId: "e1", number: "again" }))).body.code).toBe("BILL_EXISTS")
    await eqaime("e2", { serialNumber: "MTe2" })
    await bypass(() => prisma.bill.create({ data: { id: "hand", organizationId: ORG, billNumber: "15", vendorName: "«Texno Anbar» MMC", title: "Kağız", status: "pending", totalAmount: 236, balanceDue: 236, currency: "AZN", issueDate: due(-4) } }))
    const again = form({ eqaimeId: "e2", vendorId: null, vendorName: "«Texno Anbar» MMC", amount: 236, number: "MTe2" })
    const similar = await call("add", "POST", {}, again)
    expect([similar.status, similar.body.code, similar.body.details.bills[0].id]).toEqual([409, "SIMILAR_BILL", "hand"])
    expect((await call("move", "POST", { id: "eqaime-e2" }, { to: "hide" })).status).toBe(200)
    expect((await list()).rows.map((row) => row.key)).not.toContain("eqaime-e2")
    expect((await call("move", "POST", { id: "eqaime-e2" }, { to: "show" })).status).toBe(200)
    expect((await call("add", "POST", {}, { ...again, evenIfSimilar: true })).status).toBe(201)
  })

  it("a draft is no debt until it is taken into work; a cancelled one comes back", async () => {
    await rule(1000)
    const key = await add({ draft: true, number: null })
    expect((await bypass(() => prisma.bill.findUnique({ where: { id: key.slice(5) } })))!.billNumber).toBe("Ö-1")
    expect((await list()).dues).toEqual([])
    expect(await bell("admin")).toEqual([])
    as("manager")
    await call("change", "PUT", { id: key }, form())
    expect((await rowOf(key))!.group).toBe("ask")
    expect(await bell("admin")).toHaveLength(1)
    as("manager")
    expect((await call("move", "POST", { id: key }, { to: "cancel" })).status).toBe(200)
    expect((await rowOf(key))!.group).toBe("off")
    expect((await call("move", "POST", { id: key }, { to: "restore" })).status).toBe(200)
    expect((await rowOf(key))!.group).toBe("ask")
    // The next one is numbered after it.
    expect((await bypass(async () => prisma.bill.findUnique({ where: { id: (await add({ number: "" })).slice(5) } })))!.billNumber).toBe("Ö-2")
  })

  it("a form opened before somebody else's change is not written over it", async () => {
    const key = await add({ number: "V-1" })
    const { version } = (await call("card", "GET", { id: key })).body.data
    expect((await call("pay", "POST", { id: key }, money({ amount: 400 }))).status).toBe(201)
    expect((await call("change", "PUT", { id: key }, form({ number: "V-1", amount: "3000", version }))).body.code).toBe("MOVED")
    const fresh = (await call("card", "GET", { id: key })).body.data.version
    expect((await call("change", "PUT", { id: key }, form({ number: "V-1", amount: "3000", version: fresh }))).status).toBe(200)
    expect((await call("change", "PUT", { id: key }, form({ number: "V-1", amount: "399" }))).body.code).toBe("TOTAL_BELOW_PAID")
    await add({ number: "V-2" })
    expect((await call("change", "PUT", { id: key }, form({ number: "V-2", amount: "3000" }))).body.code).toBe("NUMBER_TAKEN")
  })

  it("the money on the accounts: the statement, less what was paid after it and is in none yet", async () => {
    await bypass(async () => {
      await prisma.bankStatement.create({ data: { id: "st", organizationId: ORG, bankAccountId: "acc", fileName: "x", fileKey: "x", format: "mt940", currency: "AZN", periodTo: due(-5), closingBalance: 5000, lineCount: 0, addedCount: 0 } })
    })
    const before = await bill("b4", { dueDate: due(1), totalAmount: 300, balanceDue: 300 })
    const key = await bill("b1", { dueDate: due(1), totalAmount: 1200, balanceDue: 1200 })
    await bill("b2", { dueDate: due(15), totalAmount: 4000, balanceDue: 4000 })
    expect((await list()).money).toMatchObject({ cash: 5000, left: -500 })
    await call("pay", "POST", { id: before }, money({ date: iso(-6) }))
    // Paid before the statement ended: it is in the statement already.
    expect((await list()).money.cash).toBe(5000)
    const paid = await call("pay", "POST", { id: key }, money({ date: iso(-1) }))
    expect((await list()).money).toMatchObject({ cash: 3800, left: -200 })
    // The next statement shows it: it is no longer taken off by hand, and the payment is confirmed.
    await bypass(async () => {
      await prisma.bankStatement.create({ data: { id: "st2", organizationId: ORG, bankAccountId: "acc", fileName: "y", fileKey: "y", format: "mt940", currency: "AZN", periodTo: due(-1), closingBalance: 3800, lineCount: 1, addedCount: 1 } })
      await prisma.bankStatementLine.create({ data: { id: "line", organizationId: ORG, bankAccountId: "acc", statementId: "st2", lineKey: "k", bookedAt: due(-1), direction: "out", amount: 1200, currency: "AZN", status: "done", outcome: "bill_payment", billPaymentId: paid.body.data.paymentId } })
    })
    expect((await list()).money.cash).toBe(3800)
    expect((await rowOf(key))!.payment).toMatchObject({ confirmed: true })
    expect((await call("card", "GET", { id: key })).body.data).toMatchObject({ payments: [{ confirmed: { account: "Əsas hesab" } }], supplier: { last: { amount: 300 } }, requisites: { voen: "1701445512" } })
  })

  it("several at once: each is written on its own, and the bank's list names where the money goes", async () => {
    const [one, two] = [await bill("m1", { dueDate: due(0) }), await bill("m2", { dueDate: due(0), totalAmount: 50, balanceDue: 50 })]
    await call("pay", "POST", { id: two }, money())
    const response = await route.file(new NextRequest(`http://localhost:3000/api/finance/pay/export?for=bank&lang=az&keys=${one}`), { params: Promise.resolve({}) })
    const { default: ExcelJS } = await import("exceljs")
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await response.arrayBuffer())
    expect((book.worksheets[0].getRow(2).values as unknown[]).slice(1)).toEqual(["«Mərkəz Plaza» MMC", "1701445512", "AZ21NABZ00000000137010001944", "Nümunə Bank", "", "", 100, "AZN", "M1, İş m1"])
    expect((await call("payMany", "POST", {}, { keys: [one, two], place: "acc", date: iso(0) })).body.data).toMatchObject({ done: [{ key: one }], failed: [{ key: two, code: "BILL_PAID" }] })
    expect((await call("requisites", "PUT", { id: "c-pay" }, { bankAccount: "AZ21NABZ00000000137010001945" })).body.code).toBe("IBAN_INVALID")
    as("viewer")
    expect((await call("requisites", "PUT", { id: "c-pay" }, { bankAccount: "" })).status).toBe(403)
  })

  it("every month: a day makes one bill however many runs meet it; a pause owes nothing", async () => {
    // The first is written by hand and repeated: the next one comes a week before its own day.
    const first = await add({ monthly: true, title: "Ofis kirayəsi", dueDate: iso(3), number: "01" })
    const rules = async () => (await call("monthly")).body.data as { id: string; title: string; nextOn: string; isActive: boolean; amount: number }[]
    const [made] = await rules()
    expect(made).toMatchObject({ title: "Ofis kirayəsi", amount: 2400, isActive: true })
    expect((await rowOf(first))!.source).toBe("monthly")
    const near = new Date(new Date(`${made.nextOn}T08:00:00.000Z`).getTime() - 7 * DAY)
    expect(await bypass(() => issue(ORG, new Date(near.getTime() - DAY)))).toEqual([])
    const runs = await Promise.all([bypass(() => issue(ORG, near)), bypass(() => issue(ORG, near))])
    expect(runs.flat()).toHaveLength(1)
    expect(await bypass(() => issue(ORG, near))).toEqual([])
    const [bill2] = runs.flat()
    expect(bill2).toMatchObject({ billNumber: `${made.nextOn.slice(5, 7)}/${made.nextOn.slice(0, 4)}`, vendorId: "c-pay", status: "pending", currency: "AZN" })
    expect(bill2.title.startsWith("Ofis kirayəsi, ")).toBe(true)
    // Another rule of the same supplier in the same month takes a number of its own.
    await bypass(() => prisma.monthlyBill.create({ data: { id: "parking", organizationId: ORG, vendorId: "c-pay", vendorName: "«Mərkəz Plaza» MMC", title: "Dayanacaq", amount: 100, currency: "AZN", dayOfMonth: Number(made.nextOn.slice(8)), nextOn: new Date(`${made.nextOn}T00:00:00.000Z`) } }))
    expect((await bypass(() => issue(ORG, near))).map((one) => one.billNumber)).toEqual([`${bill2.billNumber}-2`])
    // Stopped for half a year and switched on again: the months between are not owed.
    expect((await call("monthlyOne", "PUT", { id: "parking" }, { isActive: false })).status).toBe(200)
    await bypass(() => prisma.monthlyBill.update({ where: { id: "parking" }, data: { nextOn: due(-180) } }))
    await bypass(() => prisma.bill.deleteMany({ where: { monthlyBillId: "parking" } }))
    const on = await call("monthlyOne", "PUT", { id: "parking" }, { isActive: true, amount: "120" })
    expect(on.status).toBe(200)
    expect(on.body.data.nextOn >= iso(0)).toBe(true)
    expect(await bypass(() => prisma.bill.count({ where: { monthlyBillId: "parking" } }))).toBeLessThanOrEqual(1)
    as("admin", OTHER)
    expect(await rules()).toEqual([])
    expect((await call("monthlyOne", "PUT", { id: "parking" }, { amount: 1 })).status).toBe(404)
  })

  it("the database itself refuses a consent with two answers, a refusal without a word and a monthly nothing", async () => {
    await bill("ck")
    const set = (columns: string) => bypass(() => prisma.$executeRawUnsafe(`UPDATE "bills" SET ${columns} WHERE "id" = 'ck'`))
    await expect(set(`"approvedAt" = now(), "refusedAt" = now(), "refusedBy" = 'x', "refusalReason" = 'y'`)).rejects.toThrow(/bills_one_answer_check/)
    await expect(set(`"refusedAt" = now(), "refusedBy" = 'x', "refusalReason" = '  '`)).rejects.toThrow(/bills_refusal_said_check/)
    await expect(set(`"refusedAt" = now(), "refusedBy" = 'x', "refusalReason" = NULL`)).rejects.toThrow(/bills_refusal_said_check/)
    await expect(bypass(() => prisma.monthlyBill.create({ data: { organizationId: ORG, vendorName: "x", title: "x", amount: 0, currency: "AZN", dayOfMonth: 1, nextOn: due(1) } }))).rejects.toThrow(/monthly_bills_amount_check/)
  })
})

/**
 * Finance → «ƏDV» on a real Postgres under row-level security: the tab's own routes over invoices, bank lines and
 * payments that are really there (src/lib/finance/vat).
 *
 *  - The tab answers nothing until the superadmin switches `vat_declaration` on.
 *  - A month: VAT in the money received − VAT paid to suppliers, by the figures of the tables.
 *  - Money from the bank and a VAT transfer without an invoice are questions; an answer changes the sum and can be
 *    taken back.
 *  - A month is marked as sent once, in order and only when ready; an invoice cancelled later gives its VAT back in the
 *    next month, and a payment found later makes the sent month «changed».
 *  - Two payments of one invoice pressed at once never exceed its VAT; another organization sees and changes nothing.
 *
 * Shares the database and the gate of e-qaime-postgres.test.ts (E_QAIME_TEST_DATABASE_URL, «E-qaimə database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const adminUrl = process.env.E_QAIME_TEST_DATABASE_URL
if (!adminUrl && process.env.E_QAIME_DB_GATE === "required") throw new Error("E_QAIME_TEST_DATABASE_URL is required by the e-qaimə database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.E_QAIME_TEST_DATABASE_URL
  if (!admin) return null
  const name = `finance_vat_${process.pid}`
  const role = `finance_vat_app_${process.pid}`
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
const ORG = "org-vat"
const OTHER = "org-vat-other"
const OFF = "org-vat-off"
const OURS = "1400000001"
const CUSTOMER = "1900000049"

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const stripped = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "vat-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
/** The tables exactly as the migration makes them, over the ones pushed from the schema. */
const migration = () => `DROP TABLE "vat_profiles", "vat_payments", "vat_answers", "vat_months_sent" CASCADE;\n${readFileSync(path.join(ROOT, "prisma/migrations/20270302090000_vat_declaration/migration.sql"), "utf8")}`

const signIn = (role: string, organizationId = ORG) => {
  session.current = { user: { id: `user-${role}`, organizationId, role, email: `${role}@example.com`, name: role } }
}
const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000/api/finance/vat${url}`, {
  method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
})

describe.skipIf(!scratch)("«ƏDV» on a real Postgres under row-level security", () => {
  let app!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let tab!: typeof import("@/app/api/finance/vat/route").GET
  let profile!: typeof import("@/app/api/finance/vat/profile/route").PUT
  let payments!: typeof import("@/app/api/finance/vat/payments/route").POST
  let payment!: typeof import("@/app/api/finance/vat/payments/[id]/route").PUT
  let answers!: typeof import("@/app/api/finance/vat/answers/route").PUT
  let sent!: typeof import("@/app/api/finance/vat/sent/route")
  let file!: typeof import("@/app/api/finance/vat/export/route").GET

  const read = async (month: string) => {
    const res = await tab(request("GET", `?own=${OURS}&month=${month}`))
    expect(res.status).toBe(200)
    return (await res.json()).data as import("@/lib/finance/vat/types").VatView
  }
  const pay = (invoiceId: string, day: string, vat: number) => payments(request("POST", "/payments", { ownVoen: OURS, invoiceId, day, vat }))
  const answer = (body: Record<string, unknown>) => answers(request("PUT", "/answers", { ownVoen: OURS, ...body }))
  const mark = (month: string) => sent.POST(request("POST", "/sent", { ownVoen: OURS, month, registrationNo: "2611100000471" }))
  const codeOf = async (res: Response) => [res.status, (await res.json()).code]

  const invoice = (id: string, direction: "inbox" | "outbox", day: string, net: number, over: Record<string, unknown> = {}) => ({
    id, organizationId: ORG, ownVoen: OURS, ownName: "Nümunə MMC", direction, portalId: id, serialNumber: `MT2609${id.toUpperCase()}`, kind: "defaultInvoice", status: "approved",
    issuedAt: new Date(`${day}T08:00:00.000Z`), counterpartyVoen: direction === "inbox" ? "1700000011" : CUSTOMER, counterpartyName: direction === "inbox" ? "Satıcı MMC" : "Müştəri MMC",
    netAmount: net, vatAmount: net * 0.18, totalAmount: net * 1.18, items: [{ name: "x", unit: "xidmət", productType: "service", cost: String(net), vat18: String(net) }], ...over,
  })

  beforeAll(async () => {
    const control = adminUrl!
    sql(control, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(control, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    sql(scratch!.adminScratch, organizationForeignKeys())
    prismaCli(["db", "execute", "--url", scratch!.adminScratch, "--file", path.join(ROOT, "prisma/migrations/20260825170000_tenant_isolation_from_migrations/migration.sql")], process.env)
    sql(scratch!.adminScratch, migration())
    sql(control, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(control, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)

    app = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    tab = (await import("@/app/api/finance/vat/route")).GET
    profile = (await import("@/app/api/finance/vat/profile/route")).PUT
    payments = (await import("@/app/api/finance/vat/payments/route")).POST
    payment = (await import("@/app/api/finance/vat/payments/[id]/route")).PUT
    answers = (await import("@/app/api/finance/vat/answers/route")).PUT
    sent = await import("@/app/api/finance/vat/sent/route")
    file = (await import("@/app/api/finance/vat/export/route")).GET

    await bypass(async () => {
      for (const id of [ORG, OTHER, OFF]) await app.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, finance: true }, features: id === OFF ? [] : ["vat_declaration"] } })
      await app.eQaimeInvoice.createMany({ data: [
        invoice("rent", "inbox", "2026-09-05", 1000),
        invoice("server", "inbox", "2026-09-10", 500),
        // Read before anyone approved it on the portal.
        invoice("office", "inbox", "2026-09-12", 100, { status: "onApproval" }),
        invoice("sale", "outbox", "2026-09-03", 5000),
        // 2 October by Baku, 30 September by UTC would be another month: the day is Baku's.
        invoice("late", "outbox", "2026-09-30", 700, { issuedAt: new Date("2026-09-30T21:30:00.000Z") }),
      ] })
      await app.company.create({ data: { id: "co-c", organizationId: ORG, name: "Müştəri MMC", voen: CUSTOMER } })
      await app.invoice.create({ data: {
        id: "inv-1", organizationId: ORG, invoiceNumber: "INV-1", title: "x", companyId: "co-c", subtotal: 5000, taxRate: 0.18, taxAmount: 900, totalAmount: 5900, issueDate: new Date("2026-09-03"), status: "partially_paid",
        payments: { create: [{ id: "ip-1", organizationId: ORG, amount: 2950, paymentDate: new Date("2026-09-15") }] },
      } })
      await app.bankAccount.create({ data: { id: "acc", organizationId: ORG, accountName: "Əsas", bankName: "Bank" } })
      await app.bankStatement.create({ data: { id: "st", organizationId: ORG, bankAccountId: "acc", fileName: "s", fileKey: "k", format: "mt940", currency: "AZN", lineCount: 3, addedCount: 3 } })
      const line = (id: string, direction: string, day: string, amount: number, over: Record<string, unknown>) => ({ id, organizationId: ORG, bankAccountId: "acc", statementId: "st", lineKey: id, direction, bookedAt: new Date(`${day}T00:00:00.000Z`), amount, currency: "AZN", ...over })
      await app.bankStatementLine.createMany({ data: [
        line("in-1", "in", "2026-09-20", 1000, { counterpartyName: "Yeni MMC", counterpartyTaxId: "1300000033", purpose: "Avans" }),
        line("vat-1", "out", "2026-09-21", 90, { counterpartyName: "Satıcı MMC", counterpartyTaxId: "1700000011", purpose: "ƏDV MT2609SERVER" }),
        line("rent-1", "out", "2026-09-21", 500, { counterpartyName: "Satıcı MMC", purpose: "İcarə, xidmət haqqı" }),
      ] })
    })
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)
  beforeEach(() => signIn("manager"))

  it("answers nothing to a company it was not switched on for", async () => {
    signIn("admin", OFF)
    expect(await codeOf(await tab(request("GET", "")))).toEqual([404, "VAT_OFF"])
    expect(await codeOf(await profile(request("PUT", "/profile", { ownVoen: OURS, startMonth: "2026-09", openingDebt: 0 })))).toEqual([404, "VAT_OFF"])
  })

  it("starts from a month and a company that has e-invoices", async () => {
    expect((await read("2026-09")).profile).toBeNull()
    expect(await codeOf(await profile(request("PUT", "/profile", { ownVoen: "1111111111", startMonth: "2026-09", openingDebt: 0 })))).toEqual([409, "COMPANY_UNKNOWN"])
    expect((await profile(request("PUT", "/profile", { ownVoen: OURS, startMonth: "2026-09", openingDebt: 0 }))).status).toBe(200)
  })

  it("counts September: half of 5 900 received, and asks what only a person knows", async () => {
    const { month } = await read("2026-09")
    // 2 950 recorded by hand on an invoice of 5 900 is 2 500 without VAT.
    expect(month!.lines["301"]).toEqual({ supplied: 500000, received: 250000, vat: 45000 })
    expect(month!.lines["307.1"].after).toBe(250000)
    expect(month!.lines["326"].vat).toBe(45000)
    expect(month!.questions.map((q) => q.kind).sort()).toEqual(["payment", "receipt", "special"])
    expect(month!.questions.find((q) => q.kind === "payment")).toMatchObject({ vat: 9000, likely: { id: "server" } })
    expect(month!.state).toBe("questions")
    expect((await read("2026-10")).month!.lines["301.1.2.6"].supplied).toBe(70000)
  })

  it("an answer changes the sum and can be taken back", async () => {
    await answer({ on: "receipt", id: "bank:in-1", answer: "sale_net" })
    const with1000 = (await read("2026-09")).month!
    expect(with1000.lines["301.1.2.7"].received).toBe(100000)
    expect(with1000.lines["326"].vat).toBe(63000)
    await answer({ on: "receipt", id: "bank:in-1", answer: "not_sale" })
    const off = (await read("2026-09")).month!
    expect([off.lines["326"].vat, off.said]).toEqual([45000, [expect.objectContaining({ id: "bank:in-1", answer: "not_sale" })]])
    await answer({ on: "receipt", id: "bank:in-1", answer: null })
    expect((await read("2026-09")).month!.questions.some((q) => q.kind === "receipt")).toBe(true)
    await answer({ on: "receipt", id: "bank:in-1", answer: "sale_gross" })
    expect((await read("2026-09")).month!.lines["301.1.2.7"].received).toBe(84746)
    await answer({ on: "receipt", id: "bank:in-1", answer: "sale_net" })
  })

  it("ties the bank's VAT transfer to its invoice once, and takes payments by hand up to the invoice's VAT", async () => {
    const tie = () => payments(request("POST", "/payments", { ownVoen: OURS, invoiceId: "server", bankLineId: "vat-1" }))
    expect((await tie()).status).toBe(201)
    expect((await tie()).status).toBe(409)
    // 180 on the invoice: of two halves and one more pressed at once, two fit.
    const three = await Promise.all([pay("rent", "2026-09-25", 9000), pay("rent", "2026-09-25", 9000), pay("rent", "2026-09-25", 9000)])
    expect(three.map((res) => res.status).sort()).toEqual([201, 201, 409])
    expect(await codeOf(await pay("rent", "2099-01-01", 1))).toEqual([409, "DAY_AHEAD"])
    expect((await pay("rent", "2026-02-31", 1)).status).toBe(400)
    expect((await pay("office", "2026-09-26", 1800)).status).toBe(201)
    const { month } = await read("2026-09")
    expect(month!.lines["308"]).toEqual({ paid: 150000, vat: 27000 })
    expect(month!.questions.map((q) => q.kind).sort()).toEqual(["awaiting", "special"])
  })

  it("a payment entered by mistake is taken back", async () => {
    const extra = (await read("2026-09")).month!.purchases.find((p) => p.id === "office")!.payments[0]
    expect((await payment(request("PUT", `/payments/${extra.id}`), { params: Promise.resolve({ id: extra.id }) })).status).toBe(200)
    expect((await read("2026-09")).month!.questions.map((q) => q.kind)).toEqual(["special"])
  })

  it("a line of the bank that is a payment already written down is that payment: no second receipt and no question", async () => {
    const line = (id: string, over: Record<string, unknown>) => bypass(() => app.bankStatementLine.create({ data: {
      id, organizationId: ORG, bankAccountId: "acc", statementId: "st", lineKey: id, direction: "in", bookedAt: new Date("2026-09-17T00:00:00.000Z"), amount: 2950, currency: "AZN", ...over,
    } }))
    const seen = async () => {
      const month = (await read("2026-09")).month!
      return { received: month.lines["301"].received, asked: month.questions.filter((q) => q.kind === "receipt").map((q) => q.id), lines: month.receipts.filter((r) => r.source === "bank").map((r) => r.id) }
    }
    const before = await seen()
    // Somebody else's money of the same sum in the same week: the sum alone hides nothing, a person is asked.
    await line("in-3", { counterpartyName: "Başqa MMC", counterpartyTaxId: "1300000077", purpose: "Xidmət haqqı" })
    expect((await seen()).asked).toEqual(["bank:in-3"])
    await bypass(() => app.bankStatementLine.delete({ where: { id: "in-3" } }))
    // The bank names the customer and the invoice: this is the payment of 15 September, and it came without VAT.
    await line("in-2", { counterpartyName: "Müştəri MMC", counterpartyTaxId: CUSTOMER, purpose: "INV-1 üzrə ödəniş" })
    const same = await seen()
    expect(same).toEqual({ received: before.received + 45000, asked: [], lines: before.lines })
    // Confirmed in «Bank», it changes nothing more.
    await bypass(() => app.bankStatementLine.update({ where: { id: "in-2" }, data: { status: "done", outcome: "linked_invoice_payment", invoicePaymentId: "ip-1" } }))
    expect(await seen()).toEqual(same)
    await bypass(() => app.bankStatementLine.delete({ where: { id: "in-2" } }))
    expect(await seen()).toEqual(before)
    // One transfer divided between this payment and money to be given back: the payment is the receipt, the rest is no sale.
    const divided = async (category: string) => {
      await line("in-4", { amount: 3950, counterpartyName: "Müştəri MMC", counterpartyTaxId: CUSTOMER, status: "done", outcome: "split" })
      await bypass(async () => {
        const entry = await app.paymentRegistryEntry.create({ data: { organizationId: ORG, direction: "incoming", amount: 1000, currency: "AZN", counterpartyName: "Müştəri MMC", sourceType: "bank_line", sourceId: "in-4", category: `bank:${category}`, paymentDate: new Date("2026-09-17T00:00:00.000Z") } })
        await app.bankLinePart.createMany({ data: [{ organizationId: ORG, lineId: "in-4", kind: "linked_invoice_payment", invoicePaymentId: "ip-1", amount: 2950 }, { organizationId: ORG, lineId: "in-4", kind: "other", category, registryEntryId: entry.id, amount: 1000 }] })
      })
      const found = await seen()
      await bypass(async () => { await app.bankStatementLine.delete({ where: { id: "in-4" } }); await app.paymentRegistryEntry.deleteMany({ where: { sourceId: "in-4" } }) })
      return found
    }
    expect(await divided("surplus")).toEqual(same)
    // An advance is money received: it stands in the month, or a person is asked what it was for.
    const ahead = await divided("advance")
    expect([...ahead.asked, ...ahead.lines]).toContain("bank:in-4")
    expect(await seen()).toEqual(before)
  })

  it("is marked as sent once, in order, and only when ready", async () => {
    expect(await codeOf(await mark("2026-09"))).toEqual([409, "MONTH_NOT_READY"])
    await answer({ on: "special", month: "2026-10", answer: [] })
    expect(await codeOf(await mark("2026-10"))).toEqual([409, "EARLIER_MONTH_OPEN"])
    await answer({ on: "special", month: "2026-09", answer: ["import"] })
    expect(await codeOf(await mark("2026-09"))).toEqual([409, "MONTH_NOT_READY"])
    await answer({ on: "special", month: "2026-09", answer: [] })
    const ready = (await read("2026-09")).month!
    expect([ready.state, ready.lines["326"].vat]).toEqual(["ready", 63000 - 27000])
    const twice = await Promise.all([mark("2026-09"), mark("2026-09")])
    expect(twice.map((res) => res.status).sort()).toEqual([200, 409])
    expect((await read("2026-09")).month).toMatchObject({ state: "sent", declared: { registrationNo: "2611100000471", corrections: 0 } })
    expect(await codeOf(await profile(request("PUT", "/profile", { ownVoen: OURS, startMonth: "2026-08", openingDebt: 0 })))).toEqual([409, "MONTHS_SENT"])
    // Who did it stays with the month, the payments and the answers.
    const authors = await bypass(async () => [await app.vatMonthSent.findMany({ select: { sentBy: true } }), await app.vatPayment.findMany({ select: { createdBy: true } }), await app.vatAnswer.findMany({ select: { answeredBy: true } })])
    expect(new Set(authors.flat().flatMap((row: Record<string, unknown>) => Object.values(row)))).toEqual(new Set(["user-manager"]))
  })

  it("an invoice cancelled later gives its VAT back in October; September stands", async () => {
    await bypass(() => app.eQaimeInvoice.update({ where: { id: "rent" }, data: { status: "canceled" } }))
    expect((await read("2026-09")).month).toMatchObject({ state: "sent", lines: { "308": { vat: 27000 } } })
    const october = (await read("2026-10")).month!
    expect(october.lines["324"]).toEqual({ paid: 100000, vat: 18000 })
    await bypass(() => app.eQaimeInvoice.update({ where: { id: "rent" }, data: { status: "approved" } }))
  })

  it("money of September found later calls for a corrected declaration", async () => {
    await bypass(() => app.invoicePayment.create({ data: { id: "ip-2", organizationId: ORG, invoiceId: "inv-1", amount: 826, paymentDate: new Date("2026-09-29") } }))
    const { month } = await read("2026-09")
    expect([month!.state, month!.lines["326"].vat, month!.declared!.lines["326"].vat]).toEqual(["moved", 36000 + 12600, 36000])
    expect((await mark("2026-09")).status).toBe(200)
    expect((await read("2026-09")).month).toMatchObject({ state: "sent", declared: { corrections: 1 } })
    expect((await sent.PUT(request("PUT", "/sent", { ownVoen: OURS, month: "2026-09" }))).status).toBe(200)
    expect((await read("2026-09")).month!.state).toBe("ready")
  })

  it("the Excel file says the same sums, in the reader's language", async () => {
    const res = await file(new NextRequest(`http://localhost:3000/api/finance/vat/export?own=${OURS}&month=2026-09`, { headers: { cookie: "NEXT_LOCALE=ru" } }))
    expect(res.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer)
    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Строки декларации", "Зачёт", "Поступления"])
    const rows = (workbook.worksheets[0].getSheetValues() as unknown[][]).filter(Boolean)
    expect(rows.find((row) => row[1] === "326")).toEqual([undefined, "326", "К уплате в бюджет", 486])
  })

  it("another organization, a viewer and a seller change nothing", async () => {
    signIn("admin", OTHER)
    const foreign = (await (await tab(request("GET", `?own=${OURS}`))).json()).data
    expect([foreign.companies, foreign.profile]).toEqual([[], null])
    expect(await codeOf(await pay("server", "2026-09-25", 1))).toEqual([409, "NO_PROFILE"])
    expect(await bypass(() => app.vatPayment.count({ where: { organizationId: OTHER } }))).toBe(0)
    signIn("viewer")
    expect((await tab(request("GET", ""))).status).toBe(200)
    expect((await mark("2026-09")).status).toBe(403)
    signIn("sales")
    expect((await tab(request("GET", ""))).status).toBe(403)
  })

  it("goes with its organization", async () => {
    await bypass(() => app.organization.delete({ where: { id: ORG } }))
    expect(await bypass(() => app.vatPayment.count())).toBe(0)
  })
})

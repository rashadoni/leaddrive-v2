/**
 * Stage 2 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): the supplier confirms an order at their own link, and a bill is paid only when it agrees with what was
 * ordered and what has arrived, or somebody else than the receiver has said why. The real routes, sessions of real roles.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"

const scratch = scratchDatabase("procurement_papers")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const bell = vi.hoisted(() => ({ told: [] as { userId: string; kind: string; title: string }[] }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async (one: { userId: string; kind: string; title: string }) => { bell.told.push(one) } }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async () => ({ success: true })) }))

const as = (role: string, org = BUYER) => { session.current = sessionOf(role, org) }
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })

describe.skipIf(!scratch)("an order, its goods and its bill on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let order!: typeof import("@/app/api/v1/procurement/orders/[id]/route")
  let actions!: typeof import("@/app/api/v1/procurement/orders/[id]/actions/route")
  let receive!: typeof import("@/app/api/v1/procurement/orders/[id]/receive/route")
  let link!: typeof import("@/app/api/v1/procurement/orders/[id]/link/route")
  let page!: typeof import("@/app/api/v1/public/supplier-orders/[token]/route")
  let pageFiles!: typeof import("@/app/api/v1/public/supplier-orders/[token]/files/route")
  let pay!: typeof import("@/app/api/finance/pay/route")
  let card!: typeof import("@/app/api/finance/pay/[id]/route")
  let payments!: typeof import("@/app/api/finance/pay/[id]/payments/route")
  let oldPayments!: typeof import("@/app/api/finance/payables/[id]/payments/route")
  let papers!: typeof import("@/app/api/finance/payables/orders/[orderId]/route")
  let tie!: typeof import("@/app/api/finance/payables/[id]/order/route")
  const inOrg = <T>(run: () => Promise<T>, org = BUYER) => rls.runWithTenant(org, run)

  let count = 0
  const makeOrder = async (more: Record<string, unknown> = {}, org = BUYER) => {
    const at = ++count
    return inOrg(() => prisma.purchaseOrder.create({
      data: {
        id: `po-${at}`, organizationId: org, seq: 100 + at, supplierId: `sup-${org}`, status: "sent", sentAt: new Date(), currency: "AZN", totalAmount: 1000, createdById: personId("procurement", org), expectedDeliveryAt: new Date("2027-01-20T00:00:00Z"), ...more,
        items: { create: [{ organizationId: org, id: `po-${at}-a`, name: "Stul", unit: "ədəd", quantity: 10, unitPrice: 60, total: 600, sortOrder: 0 }, { organizationId: org, id: `po-${at}-b`, name: "Masa", unit: "ədəd", quantity: 4, unitPrice: 100, total: 400, sortOrder: 1 }] },
      },
    }), org)
  }
  const tokenOf = async (id: string) => ((await answer(await link.POST(call("/link", "POST"), ctx({ id })))).body.data.link as string).split("/").pop()!
  const look = async (token: string) => answer(await page.GET(call("/page", "GET"), ctx({ token })))
  const say = async (token: string, body: unknown) => answer(await page.POST(call("/page", "POST", body), ctx({ token })))
  const bring = async (id: string, items: [string, number][]) => answer(await receive.POST(call("/receive", "POST", { items: items.map(([itemId, quantity]) => ({ itemId, quantity })) }), ctx({ id })))
  const bill = async (orderId: string | null, amount: number, number: string, more: Record<string, unknown> = {}) => answer(await pay.POST(call("/pay", "POST", { vendorId: `sup-${BUYER}`, vendorName: "Nümunə Mebel MMC", title: "Mebel", amount, currency: "AZN", number, purchaseOrderId: orderId, ...more })))
  const payIt = async (key: string, amount: number | null = null) => answer(await payments.POST(call("/payments", "POST", { amount, place: "cash", date: "2026-12-29" }), ctx({ id: key })))
  const allow = async (key: string, reason: string) => answer(await tie.PUT(call("/order", "PUT", { allow: reason }), ctx({ id: key.slice(5) })))

  beforeAll(async () => {
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ;[order, actions, receive, link, page, pageFiles, pay, card, payments, oldPayments, papers, tie] = await Promise.all([
      import("@/app/api/v1/procurement/orders/[id]/route"), import("@/app/api/v1/procurement/orders/[id]/actions/route"), import("@/app/api/v1/procurement/orders/[id]/receive/route"), import("@/app/api/v1/procurement/orders/[id]/link/route"),
      import("@/app/api/v1/public/supplier-orders/[token]/route"), import("@/app/api/v1/public/supplier-orders/[token]/files/route"), import("@/app/api/finance/pay/route"), import("@/app/api/finance/pay/[id]/route"),
      import("@/app/api/finance/pay/[id]/payments/route"), import("@/app/api/finance/payables/[id]/payments/route"), import("@/app/api/finance/payables/orders/[orderId]/route"), import("@/app/api/finance/payables/[id]/order/route"),
    ])
    await seedCompanies(prisma, rls.runWithRlsBypass, { finance: true })
    for (const org of [BUYER, OTHER]) await rls.runWithRlsBypass(() => prisma.company.create({ data: { id: `sup-${org}`, organizationId: org, name: "Nümunə Mebel MMC", category: "supplier", phone: "+994501112233" } }))
    await rls.runWithRlsBypass(() => prisma.company.create({ data: { id: "sup-else", organizationId: BUYER, name: "Başqa MMC", category: "supplier" } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) }, 60_000)
  beforeEach(() => { bell.told = []; as("procurement") })

  it("the supplier reads their own order at the link — no customer, no deal — asks for another day, and the buyer agrees with one press", async () => {
    const made = await makeOrder({ note: "Lift var" })
    const token = await tokenOf(made.id)
    expect(await tokenOf(made.id)).toBe(token)
    session.current = null
    const seen = await look(token)
    expect(seen.body.data).toMatchObject({ state: "open", supplier: "Nümunə Mebel MMC", day: "2027-01-20", total: 1000, note: "Lift var", answer: null, items: [{ name: "Stul", quantity: 10, price: 60 }, { name: "Masa" }] })
    expect(Object.keys(seen.body.data).sort()).toEqual(["answer", "buyer", "currency", "day", "files", "items", "lang", "note", "number", "shippedAt", "state", "supplier", "today", "total"])
    expect((await inOrg(() => prisma.purchaseOrder.findUniqueOrThrow({ where: { id: made.id } }))).supplierOpenedAt).not.toBeNull()
    expect((await say(token, { action: "other_day", day: "2020-01-01" })).body.code).toBe("DAY")
    expect((await say(token, { action: "refuse" })).body.code).toBe("REASON")
    expect((await say(token, { action: "other_day", day: "2027-01-25", note: "Yol bağlıdır", contact: "Leyla" })).status).toBe(200)
    expect(bell.told).toMatchObject([{ userId: personId("procurement"), kind: "procurement.supplier.other_day" }])
    as("procurement")
    const mine = (await answer(await order.GET(call("/o", "GET"), ctx({ id: made.id })))).body.data
    expect(mine).toMatchObject({ supplierAnswer: "other_day", supplierContact: "Leyla", supplierNote: "Yol bağlıdır", linked: true, status: "sent" })
    expect(JSON.stringify(mine)).not.toContain(token)
    expect((await answer(await order.PATCH(call("/o", "PATCH", { expectedDeliveryAt: mine.supplierDay, deliveryNote: "Razıyıq" }), ctx({ id: made.id })))).status).toBe(200)
    expect((await look(token)).body.data).toMatchObject({ day: "2027-01-25", answer: { what: "confirmed" } })
    expect((await say(token, { action: "ship" })).status).toBe(200)
    expect(await inOrg(() => prisma.purchaseOrder.findUniqueOrThrow({ where: { id: made.id } }))).toMatchObject({ status: "in_transit", supplierAnswer: "confirmed" })
    expect((await say(token, { action: "ship" })).status).toBe(200)
  })

  it("a file of the supplier stays with the order; a cancelled order takes no answer; another supplier or another company gets nothing by the old link", async () => {
    const made = await makeOrder()
    const token = await tokenOf(made.id)
    const form = new FormData()
    form.append("file", new File([Buffer.from("%PDF-1.4\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF")], "faktura.pdf", { type: "application/pdf" }))
    expect((await answer(await pageFiles.POST(call("/files", "POST", form), ctx({ token })))).status).toBe(201)
    expect((await look(token)).body.data.files).toMatchObject([{ name: "faktura.pdf" }])
    as("sales")
    expect((await answer(await order.GET(call("/o", "GET"), ctx({ id: made.id })))).body.data?.files ?? []).toEqual([])
    as("procurement", OTHER)
    expect((await answer(await link.POST(call("/link", "POST"), ctx({ id: made.id })))).status).toBe(404)
    as("procurement")
    expect((await answer(await actions.POST(call("/a", "POST", { action: "cancel", comment: "Lazım deyil" }), ctx({ id: made.id })))).status).toBe(200)
    expect((await look(token)).body.data.state).toBe("cancelled")
    expect(await say(token, { action: "confirm" })).toMatchObject({ status: 409, body: { code: "CLOSED" } })
    // An order that went back to a draft and to another supplier: its former link opens nothing.
    const other = await makeOrder(), old = await tokenOf(other.id)
    await inOrg(() => prisma.purchaseOrder.update({ where: { id: other.id }, data: { status: "rejected" } }))
    expect((await look(old)).status).toBe(404)
    expect((await answer(await order.PATCH(call("/o", "PATCH", { supplierId: "sup-else" }), ctx({ id: other.id })))).status).toBe(200)
    await inOrg(() => prisma.purchaseOrder.update({ where: { id: other.id }, data: { status: "sent" } }))
    expect((await look(old)).status).toBe(404)
    for (const bad of ["", "x", "0".repeat(64)]) expect((await look(bad)).status).toBe(404)
  })

  it("a bill that agrees is paid; one ahead of the goods waits for a reason, and not from the one who took them in", async () => {
    const made = await makeOrder()
    as("manager")
    const first = await bill(made.id, 600, "F-1")
    expect(first.status).toBe(201)
    const key = first.body.data.key as string
    expect((await answer(await card.GET(call("/c", "GET"), ctx({ id: key })))).body.data.purchase).toMatchObject({ ordered: 1000, received: 0, billed: 600, check: { problem: "early", excess: 600, blocked: true }, ok: null })
    expect(await payIt(key)).toMatchObject({ status: 409, body: { code: "ORDER_MISMATCH" } })
    expect(await answer(await oldPayments.POST(call("/p", "POST", { amount: 600, paymentDate: "2026-12-29" }), ctx({ id: key.slice(5) })))).toMatchObject({ status: 409, body: { code: "ORDER_MISMATCH" } })
    expect((await bring(made.id, [[`${made.id}-a`, 10]])).status).toBe(200)
    expect((await payIt(key)).status).toBe(201)

    // The second bill is for goods not there yet. The manager received the first part: somebody else says why it may be paid.
    const second = (await bill(made.id, 400, "F-2")).body.data.key as string
    expect((await payIt(second)).body.code).toBe("ORDER_MISMATCH")
    expect((await allow(second, "  ")).body.code).toBe("REASON_NEEDED")
    expect(await allow(second, "Danışmışıq")).toMatchObject({ status: 403, body: { code: "RECEIVED_BY_YOU" } })
    as("finance")
    expect((await allow(second, "Qabaqcadan ödəniş")).status).toBe(200)
    expect((await payIt(second)).status).toBe(201)
    // And a third is more than was ever ordered.
    const third = (await bill(made.id, 50, "F-3")).body.data.key as string
    const all = (await answer(await papers.GET(call("/p", "GET"), ctx({ orderId: made.id })))).body.data
    expect(all.order).toMatchObject({ ordered: 1000, received: 600, billed: 1050, paid: 1000 })
    expect(all.bills.map((one: { number: string; problem: string; excess: number; blocked: boolean }) => [one.number, one.problem, one.excess, one.blocked])).toEqual([["F-1", null, 0, false], ["F-2", "early", 400, false], ["F-3", "over", 50, true]])
    expect((await payIt(third)).body.code).toBe("ORDER_MISMATCH")
  })

  it("the word holds for the excess it was given for; a bill entered before is tied by one press, only of the same supplier and company", async () => {
    const made = await makeOrder()
    as("finance")
    const key = (await bill(null, 300, "G-1")).body.data.key as string
    expect((await answer(await papers.GET(call("/p", "GET"), ctx({ orderId: made.id })))).body.data.likely).toMatchObject([{ kind: "bill", number: "G-1", total: 300 }])
    const put = async (orderId: string | null, id = key) => answer(await tie.PUT(call("/order", "PUT", { orderId }), ctx({ id: id.slice(5) })))
    expect((await put(made.id)).status).toBe(200)
    expect((await allow(key, "Qabaqcadan ödəniş")).status).toBe(200)
    const row = await inOrg(() => prisma.bill.findUniqueOrThrow({ where: { id: key.slice(5) } }))
    expect((await answer(await card.PUT(call("/c", "PUT", { vendorId: `sup-${BUYER}`, vendorName: "Nümunə Mebel MMC", title: "Mebel", amount: 500, currency: "AZN", version: row.updatedAt.toISOString() }), ctx({ id: key })))).status).toBe(200)
    expect((await payIt(key)).body.code).toBe("ORDER_MISMATCH")
    // Untied, it is an ordinary bill again.
    expect((await put(null)).status).toBe(200)
    expect((await payIt(key, 100)).status).toBe(201)
    const foreign = await makeOrder({}, OTHER)
    expect((await put(foreign.id)).body.code).toBe("ORDER_NOT_FOUND")
    const elses = await makeOrder({ supplierId: "sup-else" })
    expect((await put(elses.id)).body.code).toBe("OTHER_SUPPLIER")
    expect((await bill(elses.id, 10, "G-2")).body.code).toBe("OTHER_SUPPLIER")
    expect(await inOrg(() => prisma.bill.count({ where: { billNumber: "G-2" } }))).toBe(0)
    as("procurement")
    expect((await answer(await papers.GET(call("/p", "GET"), ctx({ orderId: made.id })))).status).toBe(403)
  })
})

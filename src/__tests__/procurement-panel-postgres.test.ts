/**
 * Stage 7 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): «Panel» of «Təchizat» — what waits for whom, what is counted as spent and as saved, and what is not shown.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"
import { lastMonths, savingOf } from "@/lib/procurement/panel/rules"

const scratch = scratchDatabase("procurement_panel")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
const as = (role: string, org = BUYER) => { session.current = sessionOf(role, org) }

describe("the rules of the panel", () => {
  const lines = [{ requestItemId: "a", quantity: 10, unitPrice: 8 }], offer = (unitPrice: number, quantity = 10, currency = "AZN") => ({ currency, items: [{ requestItemId: "a", quantity, unitPrice }] })
  it("saves against the average of whole offers in the same currency, and says when it is dearer", () => {
    expect(savingOf({ currency: "AZN", lines }, [offer(8), offer(12), offer(1, 9), offer(1, 10, "USD")])).toBe(20)
    expect(savingOf({ currency: "AZN", lines: [{ ...lines[0], unitPrice: 12 }] }, [offer(8), offer(12)])).toBe(-20)
    expect([savingOf({ currency: "AZN", lines }, [offer(8)]), savingOf({ currency: "AZN", lines: [{ ...lines[0], requestItemId: null }] }, [offer(8), offer(9)]), savingOf({ currency: "AZN", lines: [] }, [offer(8), offer(9)])]).toEqual([null, null, null])
    expect(lastMonths("2027-01-31", 3)).toEqual(["2026-11", "2026-12", "2027-01"])
  })
})

describe.skipIf(!scratch)("the panel on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma, rls!: typeof import("@/lib/rls-context"), route!: typeof import("@/app/api/v1/procurement/panel/route")
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(BUYER, run)
  const read = async (days = 90) => (await answer(await route.GET(call(`/p?days=${days}`, "GET"))))
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000)
  let seq = 0
  const order = (over: Record<string, unknown>, lines: { requestItemId?: string; quantity: number; unitPrice: number }[] = [{ quantity: 1, unitPrice: 100 }]) => inOrg(() => prisma.purchaseOrder.create({ data: { organizationId: BUYER, seq: ++seq, supplierId: "Alfa", currency: "AZN", status: "sent", totalAmount: lines.reduce((sum, one) => sum + one.quantity * one.unitPrice, 0), ...over, items: { create: lines.map((one) => ({ organizationId: BUYER, name: "x", ...one, total: one.quantity * one.unitPrice })) } } }))
  const waits = (body: { data: { waits: { kind: string; count: number; href: string }[] } }) => Object.fromEntries(body.data.waits.map((one) => [one.kind, one]))

  beforeAll(async () => {
    buildDatabase(scratch!); prisma = (await import("@/lib/prisma")).prisma; rls = await import("@/lib/rls-context"); route = await import("@/app/api/v1/procurement/panel/route")
    await seedCompanies(prisma, rls.runWithRlsBypass)
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } }))
    for (const name of ["Alfa", "Beta"]) await inOrg(() => prisma.company.create({ data: { id: name, organizationId: BUYER, name: `${name} MMC`, category: "supplier" } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) })

  it("begins with the first steps, and says nothing waits", async () => {
    as("procurement"); const { body } = await read(); expect(body.data).toMatchObject({ waits: [], begun: { request: false, order: false }, mayWrite: true, money: { spent: 0, saved: null, orders: 0 } })
  })

  it("says to each what they can do themselves, and counts money by one rule", async () => {
    const chain = (role: string) => ({ create: [{ organizationId: BUYER, revision: 1, stepNo: 1, approverRole: role, status: "pending" }] })
    const mine = await order({ status: "pending_approval", createdById: personId("procurement"), approvals: chain("manager") })
    await order({ status: "sent", expectedDeliveryAt: ago(3) }); await order({ status: "in_transit", expectedDeliveryAt: ago(-3) }); await order({ status: "approved" }); await order({ status: "sent", supplierAnswer: "other_day", supplierAnsweredAt: ago(1), supplierDay: ago(-9), expectedDeliveryAt: ago(-5) })
    await order({ status: "received", currency: "USD", createdAt: ago(5) }); await order({ status: "received", createdAt: ago(120), category: "Ofis" }); await order({ status: "cancelled" })
    const request = await inOrg(() => prisma.purchaseRequest.create({ data: { organizationId: BUYER, seq: 1, title: "Kağız", status: "ordered", items: { create: [{ organizationId: BUYER, name: "Kağız", quantity: 10 }] } }, include: { items: true } })) as { id: string; items: { id: string }[] }, itemId = request.items[0].id
    for (const [supplierId, unitPrice] of [["Alfa", 8], ["Beta", 12]] as const) await inOrg(() => prisma.supplierQuote.create({ data: { organizationId: BUYER, requestId: request.id, supplierId, currency: "AZN", items: { create: [{ organizationId: BUYER, requestItemId: itemId, quantity: 10, unitPrice }] } } }))
    await order({ status: "received", requestId: request.id, supplierId: "Beta", category: "ofis" }, [{ requestItemId: itemId, quantity: 10, unitPrice: 8 }])
    await inOrg(() => prisma.purchaseRequest.create({ data: { organizationId: BUYER, seq: 2, title: "Stul", status: "submitted" } }))

    as("procurement"); const buyer = await read(), own = waits(buyer.body)
    expect(own.approve).toBeUndefined() // Their own order: somebody else approves it.
    expect(own).toMatchObject({ late: { count: 1 }, answer: { count: 1 }, send: { count: 1 }, take: { count: 1 } }); expect(own.late.href).toMatch(/^\/procurement\/orders\/[^?]+$/)
    expect(buyer.body.data.coming.map((one: { late: boolean }) => one.late)).toEqual([true, false, false]); expect(buyer.body.data.doing).toMatchObject({ onWay: 3, requests: 1 })
    // 100×4 on their way or approved + 80 received; the dollar order is named apart, the pending and the cancelled are not spent.
    expect(buyer.body.data.money).toMatchObject({ spent: 480, before: 100, orders: 5, other: [{ currency: "USD", total: 100 }], saved: { sum: 20, orders: 1 }, suppliers: [{ id: "Alfa", total: 400 }, { id: "Beta", total: 80 }] })
    expect((await read(365)).body.data.money).toMatchObject({ spent: 580, months: expect.any(Array), categories: expect.arrayContaining([expect.objectContaining({ total: 180 })]) }); expect((await read(365)).body.data.money.months).toHaveLength(12); expect((await read(7)).body.data.money.days).toBe(90)

    as("manager"); expect(waits((await read()).body).approve).toMatchObject({ count: 1, href: `/procurement/orders/${(mine as { id: string }).id}` })
    as("sales"); const sales = await read(); if (sales.status === 200) { expect(sales.body.data.money).toBeNull(); expect(waits(sales.body).late).toBeUndefined() } else expect(sales.status).toBe(403)
    as("admin", OTHER); expect((await read()).body.data).toMatchObject({ waits: [], coming: [], money: { spent: 0 } })
  }, 60_000)
})

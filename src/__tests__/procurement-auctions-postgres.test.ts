/**
 * Stage 6 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): a reverse auction from the letters to the order. Two bids at once, the last minutes, what a supplier is
 * never told, and what the base keeps. The real routes and the real job.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { saidToPeople } from "./helpers/said-to-people"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"

const scratch = scratchDatabase("procurement_auctions")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const world = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string }[], told: [] as { userId: string; kind: string }[] }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async (one: { userId: string; kind: string }) => { world.told.push(one) } }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async (one: { to: string; subject: string; html: string }) => { world.letters.push(one); return { success: true } }) }))
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async () => null }))

let who: Record<string, unknown> | null = null
const as = (role: string | null, org = BUYER) => { who = role ? sessionOf(role, org) : null; session.current = who }
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
const SUPPLIERS = ["Alfa", "Beta", "Qamma"]

describe.skipIf(!scratch)("a reverse auction on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma, rls!: typeof import("@/lib/rls-context")
  let requests!: typeof import("@/app/api/v1/procurement/requests/route"), request!: typeof import("@/app/api/v1/procurement/requests/[id]/route"), inquiries!: typeof import("@/app/api/v1/procurement/requests/[id]/inquiries/route"), orders!: typeof import("@/app/api/v1/procurement/orders/route"), actions!: typeof import("@/app/api/v1/procurement/orders/[id]/actions/route")
  let auctions!: typeof import("@/app/api/v1/procurement/auctions/route"), auction!: typeof import("@/app/api/v1/procurement/auctions/[id]/route"), page!: typeof import("@/app/api/v1/public/supplier-offers/[token]/route"), settings!: typeof import("@/app/api/v1/procurement/settings/route"), job!: typeof import("@/lib/procurement/inquiry/job")
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(BUYER, run)
  const makeRequest = async () => { as("procurement"); return (await answer(await requests.POST(call("/r", "POST", { title: "Ofis", items: [{ name: "Stul", quantity: 10 }, { name: "Masa", quantity: 4 }], submit: true })))).body.data.id as string }
  const announce = async (requestId: string, over: Record<string, unknown> = {}) => answer(await auctions.POST(call("/a", "POST", { requestId, title: "Ofis mebeli", startAt: null, minutes: 60, stepPct: 2, suppliers: SUPPLIERS.map((name) => ({ supplierId: name, email: `${name}@s.example` })), lang: "az", ...over })))
  const read = async (id: string) => (await answer(await auction.GET(call("/a", "GET"), ctx({ id })))).body?.data
  const act = async (id: string, body: unknown) => answer(await auction.PATCH(call("/a", "PATCH", body), ctx({ id })))
  const row = (id: string) => inOrg(() => prisma.procurementAuction.findUniqueOrThrow({ where: { id } }))
  const tokens = async (id: string) => { const inquiryId = (await row(id)).inquiryId; const rows = await inOrg(() => prisma.supplierInquiryInvite.findMany({ where: { inquiryId } })) as { supplierId: string; token: string }[]; return (name: string) => rows.find((one) => one.supplierId === name)!.token }
  const outside = async <T>(run: () => Promise<T>): Promise<T> => { session.current = null; try { return await run() } finally { session.current = who } }
  const say = (token: string, body: unknown) => outside(async () => answer(await page.POST(call("/p", "POST", body), ctx({ token }))))
  const look = (token: string) => outside(async () => (await answer(await page.GET(call("/p", "GET"), ctx({ token })))).body.data)
  const first = async (token: string, requestId: string, prices: (number | string | null)[]) => { const items = await inOrg(() => prisma.purchaseRequestItem.findMany({ where: { requestId }, orderBy: { sortOrder: "asc" } })) as { id: string }[]; return say(token, { action: "bid", items: items.map((item, index) => ({ requestItemId: item.id, unitPrice: prices[index] })) }) }
  const dueIn = async (id: string, minutes: number) => { const inquiryId = (await row(id)).inquiryId; await inOrg(() => prisma.supplierInquiry.update({ where: { id: inquiryId }, data: { dueAt: new Date(Date.now() + minutes * 60_000) } })) }

  beforeAll(async () => {
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma; rls = await import("@/lib/rls-context")
    ;[requests, request, inquiries, orders, actions, auctions, auction, page, settings, job] = await Promise.all([import("@/app/api/v1/procurement/requests/route"), import("@/app/api/v1/procurement/requests/[id]/route"), import("@/app/api/v1/procurement/requests/[id]/inquiries/route"), import("@/app/api/v1/procurement/orders/route"), import("@/app/api/v1/procurement/orders/[id]/actions/route"), import("@/app/api/v1/procurement/auctions/route"), import("@/app/api/v1/procurement/auctions/[id]/route"), import("@/app/api/v1/public/supplier-offers/[token]/route"), import("@/app/api/v1/procurement/settings/route"), import("@/lib/procurement/inquiry/job")])
    await seedCompanies(prisma, rls.runWithRlsBypass)
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } }))
    for (const name of SUPPLIERS) await inOrg(() => prisma.company.create({ data: { id: name, organizationId: BUYER, name: `${name} MMC`, category: "supplier" } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) })
  beforeEach(() => { world.letters = []; world.told = []; as("procurement") })

  it("goes down step by step, tells nobody whose price leads, and ends in one order", async () => {
    as("admin"); await settings.PATCH(call("/s", "PATCH", { tenderFrom: 500 }))
    const requestId = await makeRequest()
    expect((await announce(requestId, { suppliers: [{ supplierId: "Alfa" }] })).body.code).toBe("TWO_SUPPLIERS"); expect((await announce(requestId, { startAt: "2020-01-01T00:00:00Z" })).body.code).toBe("START_PASSED")
    const { status, body } = await announce(requestId), id = body.data.id; expect(status).toBe(201)
    expect(world.letters.map((one) => one.to).sort()).toEqual(SUPPLIERS.map((name) => `${name}@s.example`)); expect(world.letters[0].subject).toContain("auksiona dəvət")
    expect((await answer(await orders.POST(call("/o", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Stul", quantity: 1, unitPrice: 1 }] })))).body.code).toBe("AUCTION_RUNS")
    expect((await answer(await inquiries.POST(call("/i", "POST", { suppliers: [{ supplierId: "Alfa" }], dueDay: "2099-01-01" }), ctx({ id: requestId })))).status).toBe(409)
    const token = await tokens(id)
    as("admin"); expect((await answer(await page.POST(call("/p", "POST", { action: "bid", total: 1 }), ctx({ token: token("Alfa") })))).body.code).toBe("STAFF"); as("procurement")
    expect((await say(token("Alfa"), { action: "answer", currency: "AZN", items: [] })).status).not.toBe(200)
    expect((await first(token("Alfa"), requestId, [50, null])).body.code).toBe("ALL_LINES"); expect((await first(token("Alfa"), requestId, [50, "beş"])).body.code).toBe("PRICE")
    expect((await first(token("Alfa"), requestId, ["60,00", 100])).status).toBe(200) // 1000
    expect((await first(token("Beta"), requestId, [70, 100])).status).toBe(200) // 1100: a first word may be above the lowest
    expect((await look(token("Beta"))).auction).toMatchObject({ stage: "running", best: 1000, next: 980, own: { total: 1100, leads: false, bids: 1 }, result: null })
    expect(JSON.stringify(await look(token("Beta")))).not.toMatch(/Alfa/)
    expect((await say(token("Beta"), { action: "bid", total: 980.01 })).body.code).toBe("TOO_HIGH"); expect((await say(token("Beta"), { action: "decline" })).body.code).toBe("ORDERED")
    // Two at once for the same step: one of them is the lowest, the other is told to go lower.
    const pair = await Promise.all([say(token("Beta"), { action: "bid", total: 980 }), say(token("Alfa"), { action: "bid", total: 980 })])
    expect(pair.map((one) => one.status).sort()).toEqual([200, 409])
    expect((await say(token("Beta"), { action: "bid", total: "900" })).status).toBe(200); expect((await say(token("Alfa"), { action: "bid", total: "850,50" })).status).toBe(200)
    const live = await read(id)
    expect(live).toMatchObject({ stage: "running", best: 850.5, saved: 149.5, suppliers: [{ name: "Alfa MMC", place: 1, first: 1000 }, { name: "Beta MMC", place: 2, total: 900 }, { name: "Qamma MMC", place: null, bids: 0 }] })
    expect((await act(id, { act: "decide", inviteId: live.suppliers[0].inviteId })).body.code).toBe("STAGE")
    as("sales"); const blind = await read(id); if (blind) { expect(blind).toMatchObject({ best: null, saved: null, history: [] }); expect(saidToPeople(blind)).not.toMatch(/850|900|supplier\/offer/) }
    as("admin", OTHER); expect(await read(id)).toBeUndefined(); as("procurement")

    // A new leader in the last minutes prolongs it; somebody who does not lead does not.
    await dueIn(id, 2); expect((await first(token("Qamma"), requestId, [500, 500])).status).toBe(200); expect((await row(id)).extended).toBe(0)
    expect((await say(token("Beta"), { action: "bid", total: 800 })).status).toBe(200); expect((await row(id)).extended).toBe(1); expect(new Date((await read(id)).endsAt).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000)
    const bid = await inOrg(() => prisma.procurementAuctionBid.findFirstOrThrow({ where: { auctionId: id } }))
    await expect(inOrg(() => prisma.procurementAuctionBid.update({ where: { id: bid.id }, data: { total: 1 } }))).rejects.toThrow(/PROCUREMENT_AUCTION_KEPT/); await expect(inOrg(() => prisma.procurementAuctionBid.delete({ where: { id: bid.id } }))).rejects.toThrow(/PROCUREMENT_AUCTION_KEPT/)

    await dueIn(id, -1); expect((await say(token("Alfa"), { action: "bid", total: 1 })).body.code).toBe("ENDED"); expect((await look(token("Beta"))).auction).toMatchObject({ stage: "ended", own: { leads: true } })
    await rls.runWithRlsBypass(() => job.runSupplierInquiries()); await rls.runWithRlsBypass(() => job.runSupplierInquiries())
    expect(world.told.filter((one) => one.kind === "procurement.auction.ended")).toEqual([expect.objectContaining({ userId: personId("procurement") })])
    const done = await read(id), of = (name: string) => done.suppliers.find((one: { name: string }) => one.name === `${name} MMC`).inviteId
    expect((await act(id, { act: "decide", inviteId: of("Alfa") })).body.code).toBe("REASON_NEEDED")
    await inOrg(() => prisma.procurementSupplier.create({ data: { organizationId: BUYER, supplierId: "Beta", decision: "closed", decisionReason: "x", decidedAt: new Date() } })); expect((await act(id, { act: "decide", inviteId: of("Beta") })).body.code).toBe("SUPPLIER_CLOSED"); await inOrg(() => prisma.procurementSupplier.deleteMany({}))
    world.letters = []
    expect((await Promise.all([act(id, { act: "decide", inviteId: of("Beta") }), act(id, { act: "decide", inviteId: of("Beta") })])).map((one) => one.status).sort()).toEqual([200, 409])
    expect(Object.fromEntries(world.letters.map((one) => [one.to[0], /siz seçildiniz/.test(one.subject)]))).toEqual({ A: false, B: true, Q: false })
    const made = await inOrg(() => prisma.purchaseOrder.findMany({ where: { requestId }, include: { items: { orderBy: { sortOrder: "asc" } } } })) as { id: string; supplierId: string; totalAmount: unknown; items: { unitPrice: unknown }[] }[]
    // 1100 → 800: every line comes down as the supplier's own prices stood to each other, and never above what was bid.
    expect(made).toHaveLength(1); expect(made[0].supplierId).toBe("Beta"); expect(Number(made[0].totalAmount)).toBeLessThanOrEqual(800); expect(Number(made[0].totalAmount)).toBeGreaterThan(799.99); expect(made[0].items.map((item) => Number(item.unitPrice))).toEqual([50.909, 72.7272])
    expect((await look(token("Beta"))).auction.result).toBe("won"); expect((await look(token("Alfa"))).auction.result).toBe("lost"); expect((await read(id))).toMatchObject({ stage: "decided", order: { id: made[0].id } })
    expect((await answer(await request.GET(call("/r", "GET"), ctx({ id: requestId })))).body.data).toMatchObject({ auction: { stage: "decided" }, quotes: [{}, {}, {}] })
    // An auction is a competition: the order goes for approval without a word about a tender.
    expect((await answer(await actions.POST(call("/s", "POST", { action: "submit" }), ctx({ id: made[0].id })))).status).toBe(200)
  }, 90_000)

  it("waits for its hour, is cancelled with a reason, and holds nothing when nobody came", async () => {
    const requestId = await makeRequest(), id = (await announce(requestId, { startAt: new Date(Date.now() + 3_600_000).toISOString() })).body.data.id, token = await tokens(id)
    expect((await read(id)).stage).toBe("before"); expect((await first(token("Alfa"), requestId, [1, 1])).body.code).toBe("NOT_STARTED")
    expect((await act(id, { act: "cancel", reason: " " })).body.code).toBe("REASON_NEEDED"); world.letters = []; expect((await act(id, { act: "cancel", reason: "Plan dəyişdi" })).status).toBe(200); expect(world.letters).toHaveLength(3)
    expect((await look(token("Alfa"))).auction.stage).toBe("cancelled"); expect((await first(token("Alfa"), requestId, [1, 1])).body.code).toBe("ENDED")
    const next = (await announce(requestId)).body.data.id; expect((await announce(requestId)).status).toBe(409)
    await dueIn(next, -1); expect((await read(next)).stage).toBe("empty")
    await rls.runWithRlsBypass(() => job.runSupplierInquiries())
    expect((await answer(await orders.POST(call("/o", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Stul", quantity: 1, unitPrice: 1 }] })))).status).toBe(201)
    as("viewer"); expect((await act(next, { act: "cancel", reason: "x" })).status).toBe(403)
  }, 60_000)
})

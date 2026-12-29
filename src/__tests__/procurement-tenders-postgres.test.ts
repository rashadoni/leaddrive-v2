/**
 * Stage 4 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): a sealed tender from the letters to the orders. What is checked first of all is that before its last
 * minute no route gives a price to anybody, and that the base itself opens no envelope early. The real routes and the real job.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { saidToPeople } from "./helpers/said-to-people"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"

const scratch = scratchDatabase("procurement_tenders")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const post = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string }[], told: [] as { userId: string; kind: string }[] }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async (one: { userId: string; kind: string }) => { post.told.push(one) } }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async (one: { to: string; subject: string; html: string }) => { post.letters.push(one); return { success: true } }) }))
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async (_org: string, code: string) => (code === "USD" ? { rate: "1.7", day: "2026-12-29", source: "bank" } : null) }))

const as = (role: string | null, org = BUYER) => { session.current = role ? sessionOf(role, org) : null }
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Baku" })
const SUPPLIERS = ["Alfa", "Beta", "Qamma"]
const CRITERIA = [{ id: "price", kind: "price", name: "Qiymət", weight: 60 }, { id: "lead", kind: "lead", name: "Müddət", weight: 15 }, { id: "q", kind: "people", name: "Keyfiyyət", weight: 25 }]

describe.skipIf(!scratch)("a sealed tender on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let requests!: typeof import("@/app/api/v1/procurement/requests/route"), request!: typeof import("@/app/api/v1/procurement/requests/[id]/route")
  let inquiries!: typeof import("@/app/api/v1/procurement/requests/[id]/inquiries/route")
  let tenders!: typeof import("@/app/api/v1/procurement/tenders/route"), tender!: typeof import("@/app/api/v1/procurement/tenders/[id]/route"), protocol!: typeof import("@/app/api/v1/procurement/tenders/[id]/protocol/route")
  let orders!: typeof import("@/app/api/v1/procurement/orders/route"), actions!: typeof import("@/app/api/v1/procurement/orders/[id]/actions/route"), order!: typeof import("@/app/api/v1/procurement/orders/[id]/route")
  let settings!: typeof import("@/app/api/v1/procurement/settings/route"), files!: typeof import("@/app/api/v1/procurement/files/[id]/route")
  let page!: typeof import("@/app/api/v1/public/supplier-offers/[token]/route"), pageFile!: typeof import("@/app/api/v1/public/supplier-offers/[token]/files/[fileId]/route")
  let job!: typeof import("@/lib/procurement/inquiry/job")
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(BUYER, run)

  const makeRequest = async (items = [{ name: "Stul", quantity: 10 }, { name: "Masa", quantity: 4 }]) => { as("procurement"); return (await answer(await requests.POST(call("/requests", "POST", { title: "Ofis mebeli", items, submit: true })))).body.data.id as string }
  const itemsOf = (id: string) => inOrg(() => prisma.purchaseRequestItem.findMany({ where: { requestId: id }, orderBy: { sortOrder: "asc" }, select: { id: true } })) as Promise<{ id: string }[]>
  const announce = async (requestId: string, over: Record<string, unknown> = {}) => {
    const items = await itemsOf(requestId)
    return answer(await tenders.POST(call("/tenders", "POST", { requestId, title: "Ofis mebeli 2027", pauseDays: 0, lots: items.map((item, index) => ({ id: `lot-${index + 1}`, name: `Hissə ${index + 1}`, itemIds: [item.id] })), criteria: CRITERIA, suppliers: SUPPLIERS.map((name) => ({ supplierId: name, email: `${name}@s.example` })), dueDay: day(5), lang: "az", ...over })))
  }
  const read = async (id: string) => (await answer(await tender.GET(call("/tender", "GET"), ctx({ id })))).body?.data
  const act = async (id: string, body: unknown) => answer(await tender.PATCH(call("/tender", "PATCH", body), ctx({ id })))
  const tokens = async (id: string) => { const rows = await inOrg(async () => prisma.supplierInquiryInvite.findMany({ where: { inquiryId: (await prisma.procurementTender.findUniqueOrThrow({ where: { id } })).inquiryId } })) as { supplierId: string; token: string }[]; return new Map(rows.map((row) => [row.supplierId, row.token])) }
  const say = async (token: string, body: unknown) => { const kept = session.current; session.current = null; const out = await answer(await page.POST(call("/page", "POST", body), ctx({ token }))); session.current = kept; return out }
  const look = async (token: string) => { const kept = session.current; session.current = null; const out = (await answer(await page.GET(call("/page", "GET"), ctx({ token })))).body.data; session.current = kept; return out }
  const bid = async (token: string, requestId: string, prices: (number | null)[], more: Record<string, unknown> = {}) => { const items = await itemsOf(requestId); return say(token, { action: "answer", currency: "AZN", leadTimeDays: 5, contactName: "Rauf", items: items.flatMap((item, index) => (prices[index] === null ? [] : [{ requestItemId: item.id, unitPrice: prices[index] }])), ...more }) }
  /** The last minute has passed: the asking is moved, nothing else. */
  const pass = (id: string) => inOrg(async () => { const row = await prisma.procurementTender.findUniqueOrThrow({ where: { id } }); await prisma.supplierInquiry.update({ where: { id: row.inquiryId }, data: { dueAt: new Date(Date.now() - 1000) } }) })

  beforeAll(async () => {
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ;[requests, request, inquiries, tenders, tender, protocol, orders, order, actions, settings, files, page, pageFile, job] = await Promise.all([
      import("@/app/api/v1/procurement/requests/route"), import("@/app/api/v1/procurement/requests/[id]/route"), import("@/app/api/v1/procurement/requests/[id]/inquiries/route"), import("@/app/api/v1/procurement/tenders/route"), import("@/app/api/v1/procurement/tenders/[id]/route"), import("@/app/api/v1/procurement/tenders/[id]/protocol/route"),
      import("@/app/api/v1/procurement/orders/route"), import("@/app/api/v1/procurement/orders/[id]/route"), import("@/app/api/v1/procurement/orders/[id]/actions/route"), import("@/app/api/v1/procurement/settings/route"), import("@/app/api/v1/procurement/files/[id]/route"), import("@/app/api/v1/public/supplier-offers/[token]/route"), import("@/app/api/v1/public/supplier-offers/[token]/files/[fileId]/route"), import("@/lib/procurement/inquiry/job"),
    ])
    await seedCompanies(prisma, rls.runWithRlsBypass)
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } }))
    for (const name of SUPPLIERS) await inOrg(() => prisma.company.create({ data: { id: name, organizationId: BUYER, name: `${name} MMC`, category: "supplier" } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) })
  beforeEach(() => { post.letters = []; post.told = [] })

  it("keeps every price closed until the last minute, whoever asks and by whatever way", async () => {
    const requestId = await makeRequest()
    expect((await announce(requestId, { suppliers: [{ supplierId: "Alfa" }] })).body.code).toBe("TWO_SUPPLIERS")
    expect((await announce(requestId, { criteria: [{ ...CRITERIA[0], weight: 90 }] })).body.code).toBe("WEIGHTS")
    const { status, body } = await announce(requestId)
    expect(status).toBe(201); const id = body.data.id
    expect(post.letters.map((one) => one.to).sort()).toEqual(SUPPLIERS.map((name) => `${name}@s.example`)); expect(post.letters[0].subject).toContain("TN-0001")
    // Beside a tender nothing else is asked and nothing is ordered.
    expect((await answer(await inquiries.POST(call("/i", "POST", { suppliers: [{ supplierId: "Alfa" }], dueDay: day(3) }), ctx({ id: requestId })))).status).toBe(409)
    expect((await answer(await orders.POST(call("/orders", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Stul", quantity: 1, unitPrice: 1 }] })))).body.code).toBe("TENDER_RUNS")

    const token = await tokens(id)
    post.letters = []
    expect((await bid(token.get("Alfa")!, requestId, [7777, 8888])).status).toBe(200)
    const receipt = post.letters[0], alfa = (await look(token.get("Alfa")!))
    // The supplier has the seal; their prices are not shown to whoever holds the link, the company included.
    expect(receipt.to).toBe("Alfa@s.example"); expect(receipt.html).toContain(alfa.tender.sealed.seal); expect(saidToPeople(receipt.html)).not.toContain("7777")
    expect(alfa.answer).toBeNull(); expect(saidToPeople(alfa)).not.toMatch(/7777|8888/)
    as("admin")
    const staff = await answer(await page.POST(call("/page", "POST", { action: "answer", currency: "AZN", items: [{ requestItemId: (await itemsOf(requestId))[0].id, unitPrice: 1 }] }), ctx({ token: token.get("Beta")! })))
    expect(staff).toMatchObject({ status: 403, body: { code: "STAFF" } })

    const inviteId = (await inOrg(() => prisma.supplierInquiryInvite.findUniqueOrThrow({ where: { token: token.get("Alfa")! } }))).id
    const file = await inOrg(() => prisma.procurementFile.create({ data: { organizationId: BUYER, inviteId, fileName: `${"a".repeat(32)}.pdf`, originalName: "qiymet.pdf", fileSize: 1, mimeType: "application/pdf" } }))
    expect((await files.GET(call("/file", "GET"), ctx({ id: file.id }))).status).toBe(404)
    expect((await pageFile.GET(call("/file", "GET"), ctx({ token: token.get("Alfa")!, fileId: file.id }))).status).toBe(404)
    await inOrg(() => prisma.procurementFile.delete({ where: { id: file.id } }))

    for (const role of ["admin", "manager", "procurement", "finance"]) {
      as(role)
      const card = await read(id), own = (await answer(await request.GET(call("/r", "GET"), ctx({ id: requestId })))).body
      expect(card).toMatchObject({ stage: "collecting", bids: [], lots: [{ rows: [] }, { rows: [] }] })
      expect(card.invites.find((one: { supplier: { id: string } }) => one.supplier.id === "Alfa")).toMatchObject({ state: "answered", link: null })
      expect(saidToPeople([card, own])).not.toMatch(/7777|8888/)
    }
    as("procurement")
    expect((await act(id, { act: "open" })).body.code).toBe("STAGE")
    const paper = await protocol.GET(call("/p", "GET"), ctx({ id })); expect(paper.status).toBe(200)
    // The base refuses it as well, whatever the code around it does.
    const row = await inOrg(() => prisma.procurementTenderBid.findFirstOrThrow({ where: { tenderId: id } }))
    expect(row.sealed).not.toContain("7777")
    await expect(inOrg(() => prisma.procurementTenderBid.update({ where: { id: row.id }, data: { openedAt: new Date(), offer: { items: [] } } }))).rejects.toThrow(/PROCUREMENT_TENDER_KEPT/)
    as("viewer"); expect((await act(id, { act: "cancel", reason: "x" })).status).toBe(403)
    as("admin", OTHER); expect(await read(id)).toBeUndefined(); expect((await act(id, { act: "cancel", reason: "x" })).status).toBe(404)
    as("procurement"); expect((await act(id, { act: "cancel", reason: "Plan dəyişdi" })).status).toBe(200)
    expect(await look(token.get("Alfa")!)).toMatchObject({ state: "cancelled", tender: { stage: "cancelled" } })
    expect((await answer(await orders.POST(call("/orders", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Stul", quantity: 1, unitPrice: 1 }] })))).status).toBe(201)
  }, 90_000)

  it("goes from questions through the opening, the points and the pause to one order per winner", async () => {
    const requestId = await makeRequest(), id = (await announce(requestId, { pauseDays: 3 })).body.data.id, token = await tokens(id)
    // A question is read by all, its author by nobody; an answer is not rewritten.
    expect((await say(token.get("Beta")!, { action: "ask", text: "Çatdırılma daxildir?" })).status).toBe(200)
    expect(post.told).toContainEqual(expect.objectContaining({ userId: personId("procurement"), kind: "procurement.tender.question" }))
    expect((await look(token.get("Alfa")!)).tender.questions).toEqual([])
    const [question] = (await read(id)).questions
    expect(JSON.stringify(question)).not.toMatch(/Beta/)
    expect((await act(id, { act: "answer", questionId: question.id, text: "Bəli" })).status).toBe(200)
    expect((await act(id, { act: "answer", questionId: question.id, text: "Xeyr" })).body.code).toBe("ANSWERED")
    await expect(inOrg(() => prisma.procurementTenderQuestion.update({ where: { id: question.id }, data: { answer: "Xeyr" } }))).rejects.toThrow(/PROCUREMENT_TENDER_KEPT/)
    expect((await look(token.get("Alfa")!)).tender.questions).toMatchObject([{ question: "Çatdırılma daxildir?", answer: "Bəli", own: false }])
    expect((await act(id, { act: "extend", dueDay: day(2) })).body.code).toBe("DUE_EARLIER")
    expect((await act(id, { act: "extend", dueDay: day(8) })).status).toBe(200)

    // Alfa: cheap chairs, dear tables. Beta in dollars. Qamma has no tables. Alfa sends twice: the last one counts.
    await bid(token.get("Alfa")!, requestId, [999, 999]); await bid(token.get("Alfa")!, requestId, [50, 300], { leadTimeDays: 9 })
    await bid(token.get("Beta")!, requestId, [40, 100], { currency: "USD", leadTimeDays: 4 }); await bid(token.get("Qamma")!, requestId, [49, null], { leadTimeDays: null })
    await pass(id)
    expect((await bid(token.get("Qamma")!, requestId, [1, 1])).body.code).toBe("ENDED")
    post.told = []
    await rls.runWithRlsBypass(() => job.runSupplierInquiries()); await rls.runWithRlsBypass(() => job.runSupplierInquiries())
    expect(post.told.filter((one) => one.kind === "procurement.tender.ended")).toHaveLength(1)
    expect((await read(id)).stage).toBe("waiting"); expect((await look(token.get("Alfa")!)).tender).toMatchObject({ stage: "waiting" })

    expect((await act(id, { act: "open" })).status).toBe(200)
    const opened = await read(id), named = (name: string) => opened.bids.find((one: { supplier: string }) => one.supplier === `${name} MMC`).id
    expect(opened.bids).toHaveLength(3)
    const rows = (lot: number, card = opened) => card.lots[lot].rows.map((one: { supplier: string; sum: number; whyNot: string | null }) => [one.supplier.split(" ")[0], one.sum, one.whyNot])
    expect(rows(0).sort()).toEqual([["Alfa", 500, null], ["Beta", 680, null], ["Qamma", 490, null]])
    expect(rows(1).sort()).toEqual([["Alfa", 1200, null], ["Beta", 680, null]])
    await expect(inOrg(() => prisma.procurementTenderBid.updateMany({ where: { tenderId: id }, data: { offer: { items: [] } } }))).rejects.toThrow(/PROCUREMENT_TENDER_KEPT/)
    as("sales"); const blind = await read(id); if (blind) expect(blind.bids).toEqual([])
    as("procurement")

    const decide = (first: string | null, reason: string | null = null) => act(id, { act: "decide", awards: [{ lotId: "lot-1", bidId: first && named(first), reason }, { lotId: "lot-2", bidId: named("Beta"), reason: null }] })
    expect((await decide("Qamma")).body.code).toBe("NOT_JUDGED")
    for (const [name, stars] of [["Alfa", 5], ["Beta", 4], ["Qamma", 1]] as const) expect((await act(id, { act: "stars", bidId: named(name), criterionId: "q", stars })).status).toBe(200)
    const judged = await read(id)
    // Alfa: 60×490/500 + 15×5/10 + 25 = 58.8 + 7.5 + 25; Qamma named no days and has one star.
    expect(judged.lots[0].rows.map((one: { supplier: string; total: number; best: boolean }) => [one.supplier.split(" ")[0], one.total, one.best])).toEqual([["Alfa", 91.3, true], ["Beta", 78.24, false], ["Qamma", 65, false]])
    expect((await decide("Qamma")).body.code).toBe("REASON_NEEDED")
    expect((await act(id, { act: "out", bidId: named("Qamma"), reason: "Nümunə gətirmədi" })).status).toBe(200)
    expect((await decide("Qamma", "x")).body.code).toBe("NOT_COMPARED")
    post.letters = []
    expect((await decide("Alfa")).status).toBe(200)
    expect(Object.fromEntries(post.letters.map((one) => [one.to[0], /siz seçildiniz/.test(one.subject)]))).toEqual({ A: true, B: true, Q: false })
    expect(await look(token.get("Alfa")!)).toMatchObject({ tender: { result: "won", wonLots: ["Hissə 1"] }, answer: { items: [{ unitPrice: 50 }, { unitPrice: 300 }] } })
    expect((await look(token.get("Qamma")!)).tender).toMatchObject({ result: "lost", wonLots: [] })
    expect((await act(id, { act: "order" })).body.code).toBe("PAUSE")
    expect((await act(id, { act: "withdraw", reason: "Səhv" })).status).toBe(200); expect((await decide("Alfa")).status).toBe(200)
    await inOrg(() => prisma.procurementTender.update({ where: { id }, data: { pauseUntil: new Date(Date.now() - 1000), decidedAt: new Date(Date.now() - 2000) } }))
    post.told = []
    await rls.runWithRlsBypass(() => job.runSupplierInquiries()); await rls.runWithRlsBypass(() => job.runSupplierInquiries())
    expect(post.told.filter((one) => one.kind === "procurement.tender.pause_over")).toHaveLength(1)
    const pair = await Promise.all([act(id, { act: "order" }), act(id, { act: "order" })])
    expect(pair.map((one) => one.status).sort()).toEqual([200, 409])
    const made = await inOrg(() => prisma.purchaseOrder.findMany({ where: { requestId }, orderBy: { seq: "asc" }, include: { items: true } })) as { supplierId: string; currency: string; totalAmount: unknown; status: string; items: { name: string }[] }[]
    expect(made.map((one) => [one.supplierId, one.currency, Number(one.totalAmount), one.status, one.items.map((item) => item.name)]).sort()).toEqual([["Alfa", "AZN", 500, "draft", ["Stul"]], ["Beta", "USD", 400, "draft", ["Masa"]]])
    const done = await read(id)
    expect(done.stage).toBe("done"); expect(done.events.map((one: { kind: string }) => one.kind).reverse()).toEqual(["created", "question", "answered", "extended", "bid", "bid_changed", "bid", "bid", "ended", "opened", "out", "decided", "withdrawn", "decided", "pause_over", "ordered", "ordered"])
    await expect(inOrg(() => prisma.procurementTenderEvent.updateMany({ where: { tenderId: id }, data: { kind: "x" } }))).rejects.toThrow(/PROCUREMENT_TENDER_KEPT/)
    const paper = await protocol.GET(call("/p?lang=az", "GET"), ctx({ id })); expect(Buffer.from(await paper.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF")
  }, 90_000)

  it("ends empty when nobody answers, and a large order without a tender goes only with a reason", async () => {
    const requestId = await makeRequest([{ name: "Lift", quantity: 1 }]), id = (await announce(requestId)).body.data.id, token = await tokens(id)
    await bid(token.get("Alfa")!, requestId, [5]); await say(token.get("Alfa")!, { action: "decline", reason: "Vaxt yoxdur" })
    await pass(id); await rls.runWithRlsBypass(() => job.runSupplierInquiries())
    expect((await read(id)).stage).toBe("empty")
    as("procurement"); expect((await answer(await settings.PATCH(call("/s", "PATCH", { tenderFrom: 1000 })))).status).toBe(403)
    as("admin"); expect((await answer(await settings.PATCH(call("/s", "PATCH", { tenderFrom: 1000 })))).status).toBe(200)
    as("procurement")
    const own = (await answer(await orders.POST(call("/orders", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Lift", quantity: 1, unitPrice: 5000 }] })))).body.data.id
    const send = async (more = {}) => answer(await actions.POST(call("/a", "POST", { action: "submit", ...more }), ctx({ id: own })))
    expect((await send()).body.code).toBe("TENDER_NEEDED"); expect((await send({ tenderReason: "Yalnız bir istehsalçı var" })).status).toBe(200)
    expect((await answer(await order.GET(call("/o", "GET"), ctx({ id: own })))).body.data.events).toContainEqual(expect.objectContaining({ type: "no_tender", data: { reason: "Yalnız bir istehsalçı var" } }))
    const small = (await answer(await orders.POST(call("/orders", "POST", { supplierId: "Alfa", requestId, items: [{ name: "Lift", quantity: 1, unitPrice: 999 }] })))).body.data.id
    expect((await answer(await actions.POST(call("/a", "POST", { action: "submit" }), ctx({ id: small })))).status).toBe(200)
  }, 60_000)
})

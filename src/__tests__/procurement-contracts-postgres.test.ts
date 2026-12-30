/**
 * Stage 8 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by helpers/procurement-db): questions before a purchase (RFI), questions inside a tender
 * (RFP), and the contract that «Müqavilələr» gets from a tender, an auction and an order by itself. The real routes and the real job.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { saidToPeople } from "./helpers/said-to-people"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"

const scratch = scratchDatabase("procurement_contracts")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const post = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string }[], told: [] as { userId: string; kind: string; entityType: string; entityId: string; message: string }[] }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async (one: (typeof post.told)[number]) => { post.told.push(one) } }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async (one: { to: string; subject: string; html: string }) => { post.letters.push(one); return { success: true } }) }))

const as = (role: string | null, org = BUYER) => { session.current = role ? sessionOf(role, org) : null }
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Baku" })
const OURS = { companyName: "Buyer MMC", companyVoen: "1234567891", signerName: "Aynur Quliyeva", signerTitle: "Direktor", companyAddress: "Bakı", defaultCurrency: "AZN" }
const FULL = { voen: "9876543211", director: "Rauf Məmmədov", address: "Bakı, Nizami 1" }

describe.skipIf(!scratch)("questions to suppliers and the contract of a purchase on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma, rls!: typeof import("@/lib/rls-context")
  let requests!: typeof import("@/app/api/v1/procurement/requests/route"), tenders!: typeof import("@/app/api/v1/procurement/tenders/route"), tender!: typeof import("@/app/api/v1/procurement/tenders/[id]/route")
  let page!: typeof import("@/app/api/v1/public/supplier-offers/[token]/route"), orders!: typeof import("@/app/api/v1/procurement/orders/route"), order!: typeof import("@/app/api/v1/procurement/orders/[id]/route"), orderContract!: typeof import("@/app/api/v1/procurement/orders/[id]/contract/route")
  let info!: typeof import("@/app/api/v1/procurement/info/route"), infoOne!: typeof import("@/app/api/v1/procurement/info/[id]/route"), infoPage!: typeof import("@/app/api/v1/public/supplier-info/[token]/route")
  let inbox!: typeof import("@/app/api/v1/contracts/requests/route"), inboxOne!: typeof import("@/app/api/v1/contracts/requests/[id]/route"), wizard!: typeof import("@/app/api/v1/contracts/wizard/route"), contract!: typeof import("@/app/api/v1/contracts/[id]/route"), invoice!: typeof import("@/app/api/v1/contracts/[id]/create-invoice/route")
  let job!: typeof import("@/lib/procurement/inquiry/job")
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(BUYER, run)
  const tick = () => rls.runWithRlsBypass(() => job.runSupplierInquiries())
  const outside = async <T>(run: () => Promise<T>) => { const kept = session.current; session.current = null; const out = await run(); session.current = kept; return out }

  const makeTender = async (over: Record<string, unknown> = {}) => {
    as("procurement")
    const requestId = (await answer(await requests.POST(call("/requests", "POST", { title: "Ofis mebeli", items: [{ name: "Stul", quantity: 10 }, { name: "Masa", quantity: 4 }], submit: true })))).body.data.id as string
    const items = await inOrg(() => prisma.purchaseRequestItem.findMany({ where: { requestId }, orderBy: { sortOrder: "asc" }, select: { id: true } })) as { id: string }[]
    const made = await answer(await tenders.POST(call("/tenders", "POST", { requestId, title: "Ofis mebeli 2027", pauseDays: 0, lots: [{ id: "lot-1", name: "Hamısı", itemIds: items.map((item) => item.id) }], criteria: [{ id: "price", kind: "price", name: "Qiymət", weight: 100 }], suppliers: ["Alfa", "Beta"].map((name) => ({ supplierId: name, email: `${name}@s.example` })), dueDay: day(5), lang: "az", ...over })))
    const id = made.body?.data?.id as string
    const tokens = id ? new Map(((await inOrg(async () => prisma.supplierInquiryInvite.findMany({ where: { inquiryId: (await prisma.procurementTender.findUniqueOrThrow({ where: { id } })).inquiryId } }))) as { supplierId: string; token: string }[]).map((row) => [row.supplierId, row.token])) : new Map<string, string>()
    return { ...made, id, items, tokens }
  }
  const bid = (token: string, items: { id: string }[], prices: number[], more: Record<string, unknown> = {}) => outside(async () => answer(await page.POST(call("/page", "POST", { action: "answer", currency: "AZN", leadTimeDays: 5, items: items.map((item, index) => ({ requestItemId: item.id, unitPrice: prices[index] })), ...more }), ctx({ token }))))
  const act = async (id: string, body: unknown) => answer(await tender.PATCH(call("/t", "PATCH", body), ctx({ id })))
  const read = async (id: string) => (await answer(await tender.GET(call("/t", "GET"), ctx({ id })))).body.data
  const openIt = async (id: string) => { await inOrg(async () => { const row = await prisma.procurementTender.findUniqueOrThrow({ where: { id } }); await prisma.supplierInquiry.update({ where: { id: row.inquiryId }, data: { dueAt: new Date(Date.now() - 1000) } }) }); expect((await act(id, { act: "open" })).status).toBe(200) }
  const winner = async (id: string, supplier: string) => { const card = await read(id), row = card.lots[0].rows.find((one: { supplier: string }) => one.supplier.startsWith(supplier)); return act(id, { act: "decide", awards: [{ lotId: "lot-1", bidId: row.bidId, reason: row.best ? null : "Keyfiyyət" }] }) }
  const waiting = async () => ((await answer(await inbox.GET(call("/c", "GET"), undefined as never))).body.data.requests as { requestId: string; number: string; contract: unknown; dropped: string | null; lacks: string[] }[])
  const setCompany = (id: string, data: Record<string, unknown>) => inOrg(() => prisma.company.update({ where: { id }, data }))

  beforeAll(async () => {
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ;[requests, tenders, tender, page, orders, order, orderContract, info, infoOne, infoPage] = await Promise.all([
      import("@/app/api/v1/procurement/requests/route"), import("@/app/api/v1/procurement/tenders/route"), import("@/app/api/v1/procurement/tenders/[id]/route"), import("@/app/api/v1/public/supplier-offers/[token]/route"), import("@/app/api/v1/procurement/orders/route"), import("@/app/api/v1/procurement/orders/[id]/route"), import("@/app/api/v1/procurement/orders/[id]/contract/route"),
      import("@/app/api/v1/procurement/info/route"), import("@/app/api/v1/procurement/info/[id]/route"), import("@/app/api/v1/public/supplier-info/[token]/route"),
    ])
    ;[inbox, inboxOne, wizard, contract, invoice, job] = await Promise.all([import("@/app/api/v1/contracts/requests/route"), import("@/app/api/v1/contracts/requests/[id]/route"), import("@/app/api/v1/contracts/wizard/route"), import("@/app/api/v1/contracts/[id]/route"), import("@/app/api/v1/contracts/[id]/create-invoice/route"), import("@/lib/procurement/inquiry/job")])
    await seedCompanies(prisma, rls.runWithRlsBypass, { contracts: true, finance: true })
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", language: "az", invoice: OURS } } }))
    for (const name of ["Alfa", "Beta", "Qamma"]) await inOrg(() => prisma.company.create({ data: { id: name, organizationId: BUYER, name: `${name} MMC`, category: "supplier", ...(name === "Beta" ? {} : FULL) } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) })
  beforeEach(() => { post.letters = []; post.told = [] })

  it("asks suppliers before a purchase, stands their answers side by side and takes them into a tender", async () => {
    as("procurement")
    const ask = { title: "Kondisionerlər", questions: [{ text: "Zəmanət verirsiniz?", kind: "yes_no", must: true }, { text: "Oxşar işiniz?", kind: "text", must: false }], suppliers: ["Alfa", "Beta"].map((supplierId) => ({ supplierId, email: `${supplierId}@s.example` })), dueDay: day(4), lang: "az" }
    expect((await answer(await info.POST(call("/i", "POST", { ...ask, questions: [ask.questions[0], ask.questions[0]] }), undefined as never))).body.code).toBe("QUESTIONS")
    const made = await answer(await info.POST(call("/i", "POST", ask), undefined as never))
    expect(made).toMatchObject({ status: 201, body: { data: { invited: 2, emailed: 2 } } })
    const id = made.body.data.id as string, card = async () => (await answer(await infoOne.GET(call("/i", "GET"), ctx({ id })))).body.data
    expect(post.letters[0].subject).toContain("Kondisionerlər"); expect(post.letters[0].html).toContain("Qiymət yazmaq lazım deyil")
    const invites = await inOrg(() => prisma.procurementInfoInvite.findMany({ where: { infoId: id } })) as { id: string; supplierId: string; token: string }[], alfa = invites.find((one) => one.supplierId === "Alfa")!, beta = invites.find((one) => one.supplierId === "Beta")!
    const say = (token: string, body: unknown) => outside(async () => answer(await infoPage.POST(call("/p", "POST", body), ctx({ token })))), look = (token: string) => outside(async () => answer(await infoPage.GET(call("/p", "GET"), ctx({ token }))))
    expect((await look(alfa.token)).body.data).toMatchObject({ state: "open", title: "Kondisionerlər", supplier: "Alfa MMC", answer: null })
    expect(saidToPeople((await look(alfa.token)).body)).not.toContain("Beta")
    expect((await look("0".repeat(64))).status).toBe(404)
    expect((await say(alfa.token, { action: "answer", answers: { q2: "Bank" } })).body).toMatchObject({ code: "ANSWER", questionId: "q1" })
    expect((await say(alfa.token, { action: "answer", answers: { q1: "maybe" } })).body.code).toBe("ANSWER")
    expect((await say(alfa.token, { action: "answer", answers: { q1: "yes", q2: "Bank", q9: "?" }, contactName: "Rauf" })).status).toBe(200)
    expect(post.told).toMatchObject([{ userId: personId("procurement"), kind: "procurement.info.answered", entityId: id }])
    // Changed before the end — the same answer, nobody is told twice.
    expect((await say(alfa.token, { action: "answer", answers: { q1: "no" } })).status).toBe(200)
    expect(post.told).toHaveLength(1)
    expect((await card()).invites.find((one: { supplier: { id: string } }) => one.supplier.id === "Alfa")).toMatchObject({ state: "answered", answers: { q1: "no" }, link: null })
    expect((await answer(await infoOne.PATCH(call("/i", "PATCH", { act: "fits", inviteId: alfa.id, fits: true }), ctx({ id })))).status).toBe(200)
    as("viewer"); expect((await answer(await infoOne.PATCH(call("/i", "PATCH", { act: "close" }), ctx({ id })))).status).toBe(403)
    as("admin", OTHER); expect((await infoOne.GET(call("/i", "GET"), ctx({ id }))).status).toBe(404)
    as("procurement")
    await inOrg(() => prisma.procurementInfoRequest.update({ where: { id }, data: { dueAt: new Date(Date.now() - 1000) } }))
    expect((await say(beta.token, { action: "answer", answers: { q1: "yes" } })).body.code).toBe("ENDED")
    post.told = []; await tick(); await tick()
    expect(post.told.filter((one) => one.kind === "procurement.info.ended")).toHaveLength(1)
    expect((await answer(await infoOne.PATCH(call("/i", "PATCH", { act: "extend", dueDay: day(6) }), ctx({ id })))).status).toBe(200)
    expect(await card()).toMatchObject({ state: "open" })
    expect((await say(beta.token, { action: "decline", reason: "Yoxdur" })).status).toBe(200)
  }, 90_000)

  it("keeps the answers to a tender's own questions in the envelope with the price", async () => {
    const questions = [{ text: "Zəmanət neçə aydır?", kind: "text", must: true }, { text: "Çatdırılma daxildir?", kind: "yes_no", must: false }]
    const { id, items, tokens } = await makeTender({ questions })
    expect((await bid(tokens.get("Alfa")!, items, [50, 100])).body).toMatchObject({ code: "ANSWER", itemId: "q1" })
    expect((await bid(tokens.get("Alfa")!, items, [50, 100], { answers: { q1: "Gizli iyirmi dörd", q2: "yes" } })).status).toBe(200)
    expect(await read(id)).toMatchObject({ asked: [{ id: "q1" }, { id: "q2" }], bids: [] })
    expect(saidToPeople(await read(id))).not.toContain("iyirmi dörd")
    await openIt(id)
    expect((await read(id)).bids[0].answers).toEqual({ q1: "Gizli iyirmi dörd", q2: "yes" })
  }, 60_000)

  it("makes the winner's contract by itself, on our side as the buyer, and invoices nobody by it", async () => {
    const { id, items, tokens } = await makeTender()
    await bid(tokens.get("Alfa")!, items, [50, 100.5], { terms: "30 gün sonra" }); await openIt(id)
    expect((await winner(id, "Alfa")).status).toBe(200)
    const award = (await read(id)).lots[0].award
    expect(award.contract.contract).toMatchObject({ status: "draft" })
    const contractId = award.contract.contract.id as string
    // Told to those who work contracts, with the contract to open.
    expect(post.told).toContainEqual(expect.objectContaining({ userId: personId("manager"), kind: "contract.requested", entityType: "contract", entityId: contractId }))
    as("admin")
    const own = (await answer(await contract.GET(call("/c", "GET"), ctx({ id: contractId })))).body.data
    expect(own).toMatchObject({ side: "buy", title: "Ofis mebeli 2027", companyId: "Alfa", valueAmount: 902, currency: "AZN", origin: { source: "tender", number: expect.stringMatching(/^TN-/), href: `/procurement/tenders/${id}` } })
    expect(own.renderedBody).toMatch(/Alfa MMC[^]*Malgöndərən[^]*Buyer MMC[^]*Alıcı/); expect(own.renderedBody).toContain("Stul, Masa"); expect(own.notes).toContain("30 gün sonra")
    const paper = await inOrg(() => prisma.contractDocument.findFirstOrThrow({ where: { contractId }, include: { lines: { orderBy: { position: "asc" } } } })) as { totalAmount: unknown; lines: { name: string; quantity: unknown }[] }
    expect(Number(paper.totalAmount)).toBe(902); expect(paper.lines.map((line) => [line.name, Number(line.quantity)])).toEqual([["Stul", 10], ["Masa", 4]])
    await inOrg(() => prisma.contract.update({ where: { id: contractId }, data: { status: "active" } }))
    expect((await answer(await invoice.POST(call("/c", "POST", {}), ctx({ id: contractId })))).body.code).toBe("PURCHASE_CONTRACT")
    // The order comes after it and stands on the same contract; the job asks for nothing twice.
    as("procurement")
    const { body } = await act(id, { act: "order" }); await tick()
    expect((await answer(await order.GET(call("/o", "GET"), ctx({ id: body.data.orders[0] })))).body.data.contract.contract.id).toBe(contractId)
    expect(await inOrg(() => prisma.contract.count({ where: { companyId: "Alfa" } }))).toBe(1)
  }, 60_000)

  it("waits for the pause, names what is lacking, and takes a draft back with the decision", async () => {
    const { id, items, tokens } = await makeTender({ pauseDays: 3 })
    await bid(tokens.get("Beta")!, items, [10, 10]); await openIt(id)
    await winner(id, "Beta"); await tick()
    expect((await waiting()).filter((one) => !one.contract)).toEqual([])
    const over = () => inOrg(() => prisma.procurementTender.update({ where: { id }, data: { pauseUntil: new Date(Date.now() - 1000) } }))
    await over(); post.told = []; await tick(); await tick()
    // Beta's card has no VÖEN and no director: the contract waits and says so, once.
    const [row] = (await waiting()).filter((one) => !one.contract)
    expect(row.lacks).toEqual(expect.arrayContaining(["counterparty_voen", "counterparty_represented"]))
    expect(post.told.filter((one) => one.kind === "contract.requested" && one.userId === personId("admin"))).toMatchObject([{ entityType: "contract_request" }])
    expect((await read(id)).lots[0].award.contract).toMatchObject({ contract: null, lacks: row.lacks })
    // The wizard opens with what was agreed; whoever may only read contracts makes none.
    as("manager")
    expect((await answer(await wizard.GET(call(`http://localhost:3000/w?request=${row.requestId}`, "GET"), undefined as never))).body.data).toMatchObject({ company: { id: "Beta" }, request: { side: "buy", draft: { starter: "supply", typed: { we_supply: false } } } })
    as("viewer"); expect((await inboxOne.POST(call("/c", "POST", { act: "make" }), ctx({ id: row.requestId }))).status).toBe(403)
    as("manager"); await setCompany("Beta", FULL)
    const done = (await answer(await inboxOne.POST(call("/c", "POST", { act: "make" }), ctx({ id: row.requestId })))).body.data
    expect(done.contractId).toBeTruthy()
    expect((await answer(await wizard.GET(call(`http://localhost:3000/w?request=${row.requestId}`, "GET"), undefined as never))).status).toBe(404)
    as("admin", OTHER); expect(((await answer(await inbox.GET(call("/c", "GET"), undefined as never))).body.data.requests)).toEqual([])
    // Taken back while it is a draft; once people have moved it, the decision stands.
    as("procurement")
    expect((await act(id, { act: "withdraw", reason: "Səhv" })).status).toBe(200)
    expect(await inOrg(() => prisma.contract.findUniqueOrThrow({ where: { id: done.contractId } }))).toMatchObject({ status: "cancelled", closeNote: "Səhv" })
    await winner(id, "Beta"); await over(); await tick()
    const second = (await read(id)).lots[0].award.contract.contract.id
    expect(second).not.toBe(done.contractId)
    await inOrg(() => prisma.contract.update({ where: { id: second }, data: { status: "active" } }))
    expect((await act(id, { act: "withdraw", reason: "Səhv" })).body.code).toBe("CONTRACT_GOES")
  }, 90_000)

  it("gives an order its contract by a press, once, and lets it be said that none is needed", async () => {
    as("procurement")
    const id = (await answer(await orders.POST(call("/o", "POST", { supplierId: "Qamma", items: [{ name: "Kağız", quantity: 3, unitPrice: 7 }] })))).body.data.id as string
    const press = async () => (await answer(await orderContract.POST(call("/o", "POST"), ctx({ id })))).body.data.contract
    const [one, two] = await Promise.all([press(), press()]), stands = await press()
    expect(stands.contract).toMatchObject({ status: "draft" }); expect([one, two].filter((own) => own.contract).every((own) => own.contract.id === stands.contract.id)).toBe(true)
    expect(await inOrg(() => prisma.contract.count({ where: { companyId: "Qamma" } }))).toBe(1)
    await setCompany("Qamma", { voen: null })
    const other = (await answer(await orders.POST(call("/o", "POST", { supplierId: "Qamma", items: [{ name: "Qələm", quantity: 1, unitPrice: 2 }] })))).body.data.id as string
    const asked = (await answer(await orderContract.POST(call("/o", "POST"), ctx({ id: other })))).body.data.contract
    expect(asked).toMatchObject({ contract: null, lacks: ["counterparty_voen"] })
    as("admin")
    expect((await inboxOne.POST(call("/c", "POST", { act: "drop", reason: "" }), ctx({ id: asked.requestId }))).status).toBe(400)
    expect((await inboxOne.POST(call("/c", "POST", { act: "drop", reason: "Kiçik alış" }), ctx({ id: asked.requestId }))).status).toBe(200)
    expect((await answer(await order.GET(call("/o", "GET"), ctx({ id: other })))).body.data.contract.dropped).toBe("Kiçik alış")
    // Without «Müqavilələr» nothing is asked and purchasing works as before.
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: BUYER }, data: { modules: { crm: true, sales: true, procurement: true, settings: true, contracts: false } } }))
    as("procurement"); expect((await orderContract.POST(call("/o", "POST"), ctx({ id: other }))).status).toBe(409)
    const { id: plain, items, tokens } = await makeTender(); await bid(tokens.get("Alfa")!, items, [1, 1]); await openIt(plain)
    expect((await winner(plain, "Alfa")).status).toBe(200); expect((await read(plain)).lots[0].award.contract).toBeNull()
  }, 90_000)
})

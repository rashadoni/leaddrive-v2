/**
 * Stage 5 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): the papers of a supplier through their own link, the check and the decision, what a closed or an
 * unapproved supplier may not get, the stars, and an order by agreed prices. The real routes; the registry and the mail are doubles.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"

const scratch = scratchDatabase("procurement_supplier_card")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const world = vi.hoisted(() => ({ letters: [] as { to: string; subject: string; html: string }[], told: [] as { userId: string; kind: string; entityId?: string }[], asked: 0, facts: null as unknown }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async (one: { userId: string; kind: string }) => { world.told.push(one) } }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async (one: { to: string; subject: string; html: string }) => { world.letters.push(one); return { success: true } }) }))
vi.mock("@/lib/runtime-paths", async (original) => { const nodePath = await import("node:path"); return { ...(await original<typeof import("@/lib/runtime-paths")>()), runtimePrivateUploadDirectory: (folder: string) => nodePath.join(process.env.SUPPLIER_PAPERS_ROOT!, folder) } })
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async () => null }))
vi.mock("@/lib/companies/az-taxpayer-check", async (original) => ({ ...(await original<typeof import("@/lib/companies/az-taxpayer-check")>()), checkTaxpayer: async () => { world.asked += 1; return world.facts } }))

const as = (role: string | null, org = BUYER) => { session.current = role ? sessionOf(role, org) : null }
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Baku" })
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
const facts = (debt: number) => ({ voen: "1234567890", card: { voen: "1234567890", name: "ALFA MMC", legalForm: null, legalAddress: null, director: "Rauf", active: true, vatPayer: true }, risky: { listed: false, since: null }, changes: [], debt: { amount: debt, asOf: "2026-12-28" } })

describe.skipIf(!scratch)("the card of a supplier on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma, rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/procurement/suppliers/route"), card!: typeof import("@/app/api/v1/procurement/suppliers/[id]/route"), own!: typeof import("@/app/api/v1/procurement/suppliers/[id]/papers/route"), byPrice!: typeof import("@/app/api/v1/procurement/suppliers/[id]/order/route")
  let requests!: typeof import("@/app/api/v1/procurement/requests/route"), request!: typeof import("@/app/api/v1/procurement/requests/[id]/route"), inquiries!: typeof import("@/app/api/v1/procurement/requests/[id]/inquiries/route")
  let orders!: typeof import("@/app/api/v1/procurement/orders/route"), order!: typeof import("@/app/api/v1/procurement/orders/[id]/route"), actions!: typeof import("@/app/api/v1/procurement/orders/[id]/actions/route"), quality!: typeof import("@/app/api/v1/procurement/orders/[id]/quality/route"), receive!: typeof import("@/app/api/v1/procurement/orders/[id]/receive/route")
  let settings!: typeof import("@/app/api/v1/procurement/settings/route"), files!: typeof import("@/app/api/v1/procurement/files/[id]/route"), page!: typeof import("@/app/api/v1/public/supplier-papers/[token]/route"), job!: typeof import("@/lib/procurement/supplier-card/job")
  const uploads = mkdtempSync(path.join(tmpdir(), "supplier-papers-"))
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(BUYER, run)
  const read = async (id: string) => (await answer(await card.GET(call("/s", "GET"), ctx({ id })))).body?.data
  const act = async (id: string, body: unknown) => answer(await card.PATCH(call("/s", "PATCH", body), ctx({ id })))
  const form = (fields: Record<string, string>, bytes: Buffer = PDF, name = "sened.pdf") => { const data = new FormData(); for (const [key, value] of Object.entries(fields)) data.append(key, value); data.append("file", new File([new Uint8Array(bytes)], name)); return new NextRequest("https://app.test/x", { method: "POST", body: data }) }
  const visit = async (token: string) => { const kept = session.current; session.current = null; const out = await answer(await page.GET(call("/p", "GET"), ctx({ token }))); session.current = kept; return out }
  const send = async (token: string, fields: Record<string, string>, bytes?: Buffer, name?: string) => { const kept = session.current; session.current = null; const out = await answer(await page.POST(form(fields, bytes, name), ctx({ token }))); session.current = kept; return out }
  const supplier = (id: string, more: object = {}) => inOrg(() => prisma.company.create({ data: { id, organizationId: BUYER, name: `${id} MMC`, category: "supplier", email: `${id}@s.example`, ...more } }))
  const draft = async (supplierId: string, unitPrice = 10, more: object = {}) => (await answer(await orders.POST(call("/o", "POST", { supplierId, items: [{ name: "Kağız", unit: "qutu", quantity: 2, unitPrice }], ...more })))).body.data.id as string
  const submit = async (id: string) => answer(await actions.POST(call("/a", "POST", { action: "submit" }), ctx({ id })))

  beforeAll(async () => {
    process.env.SUPPLIER_PAPERS_ROOT = uploads
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma; rls = await import("@/lib/rls-context")
    ;[list, card, own, byPrice, requests, request, inquiries, orders, order, actions, quality, receive, settings, files, page, job] = await Promise.all([
      import("@/app/api/v1/procurement/suppliers/route"), import("@/app/api/v1/procurement/suppliers/[id]/route"), import("@/app/api/v1/procurement/suppliers/[id]/papers/route"), import("@/app/api/v1/procurement/suppliers/[id]/order/route"),
      import("@/app/api/v1/procurement/requests/route"), import("@/app/api/v1/procurement/requests/[id]/route"), import("@/app/api/v1/procurement/requests/[id]/inquiries/route"), import("@/app/api/v1/procurement/orders/route"), import("@/app/api/v1/procurement/orders/[id]/route"), import("@/app/api/v1/procurement/orders/[id]/actions/route"), import("@/app/api/v1/procurement/orders/[id]/quality/route"), import("@/app/api/v1/procurement/orders/[id]/receive/route"),
      import("@/app/api/v1/procurement/settings/route"), import("@/app/api/v1/procurement/files/[id]/route"), import("@/app/api/v1/public/supplier-papers/[token]/route"), import("@/lib/procurement/supplier-card/job"),
    ])
    await seedCompanies(prisma, rls.runWithRlsBypass)
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } }))
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch); rmSync(uploads, { recursive: true, force: true }) })
  beforeEach(() => { world.letters = []; world.told = []; as("procurement") })

  it("asks for papers, takes them at the supplier's link, checks the company and decides", async () => {
    await supplier("Alfa", { voen: "1234567890" })
    expect(await read("Alfa")).toMatchObject({ group: "new", doubts: ["noCheck"], papers: [], papersLink: null, block: null })
    const asked = await act("Alfa", { act: "ask_papers", papers: [{ kind: "registration" }, { kind: "licence" }, { kind: "other", name: "Etibarnamə" }], lang: "az" })
    expect(asked.body.data).toEqual({ emailed: true }); expect(world.letters[0]).toMatchObject({ to: "Alfa@s.example" }); expect(world.letters[0].html).toContain("Etibarnamə")
    expect((await act("Alfa", { act: "ask_papers", papers: [{ kind: "other" }] })).body.code).toBe("PAPER_NAME")
    const token = /papers\/([0-9a-f]{64})/.exec((await read("Alfa")).papersLink)![1]
    expect((await visit("0".repeat(64))).status).toBe(404); expect((await visit("short")).status).toBe(404)
    const seen = (await visit(token)).body.data
    expect(seen.papers.map((one: { kind: string; asked: boolean }) => [one.kind, one.asked])).toEqual([["registration", true], ["licence", true], ["other", true]])
    const id = (kind: string) => seen.papers.find((one: { kind: string }) => one.kind === kind).id
    expect((await send(token, { paperId: id("licence"), validUntil: day(-1) })).body.code).toBe("DAY")
    expect((await send(token, { paperId: id("licence"), validUntil: "" }, Buffer.from("<html>"), "x.pdf")).body.code).toBe("FILE_TYPE")
    expect((await send(token, { paperId: "foreign", validUntil: "" })).status).toBe(404)
    expect((await send(token, { paperId: id("licence"), validUntil: day(10) })).status).toBe(201); expect(world.told).toEqual([])
    expect((await send(token, { paperId: id("registration"), validUntil: "" })).status).toBe(201); expect((await send(token, { paperId: id("other"), validUntil: "" })).status).toBe(201)
    // Said once, when nothing is waited for any more.
    expect(world.told).toEqual([expect.objectContaining({ userId: personId("procurement"), kind: "procurement.paper.sent", entityId: "Alfa" })])

    const got = await read("Alfa"), paper = (kind: string) => got.papers.find((one: { kind: string }) => one.kind === kind)
    expect(got).toMatchObject({ group: "papers" }); expect(got.papers.map((one: { state: string }) => one.state)).toEqual(["fresh", "fresh", "fresh"])
    const kept = readdirSync(path.join(uploads, "procurement-files", BUYER)); expect(kept).toHaveLength(3); expect(readFileSync(path.join(uploads, "procurement-files", BUYER, kept[0])).includes("%PDF")).toBe(false)
    const file = paper("licence").files[0].id
    expect((await files.GET(call("/f", "GET"), ctx({ id: file }))).status).toBe(200)
    as("sales"); expect((await files.GET(call("/f", "GET"), ctx({ id: file }))).status).toBe(404); const blind = await read("Alfa"); if (blind) expect(blind).toMatchObject({ papers: [], check: null, papersLink: null })
    as("admin", OTHER); expect(await read("Alfa")).toBeUndefined(); expect((await files.GET(call("/f", "GET"), ctx({ id: file }))).status).toBe(404); expect((await act("Alfa", { act: "decide", decision: "closed", reason: "x" })).status).toBe(404)
    as("procurement")

    expect((await act("Alfa", { act: "accept_paper", paperId: paper("licence").id })).status).toBe(200); expect((await act("Alfa", { act: "accept_paper", paperId: paper("registration").id })).status).toBe(200)
    world.letters = []; expect((await act("Alfa", { act: "refuse_paper", paperId: paper("other").id, reason: "Oxunmur" })).body.data).toEqual({ emailed: true }); expect(world.letters[0].html).toContain("Oxunmur")
    expect((await send(token, { paperId: paper("licence").id, validUntil: "" })).body.code).toBe("ACCEPTED")
    expect((await visit(token)).body.data.papers.find((one: { kind: string }) => one.kind === "other")).toMatchObject({ asked: true, state: "refused", refusedReason: "Oxunmur" })
    // The registry is asked once a day; a debt is a doubt, and a «yes» over a doubt needs a reason.
    world.facts = facts(150); expect((await act("Alfa", { act: "check" })).status).toBe(200); expect((await act("Alfa", { act: "check" })).status).toBe(200); expect(world.asked).toBe(1)
    expect(await read("Alfa")).toMatchObject({ group: "decide", doubts: ["tax", "papers"], check: { questions: 1 } })
    expect((await act("Alfa", { act: "decide", decision: "approved" })).body.code).toBe("REASON_NEEDED")
    expect((await act("Alfa", { act: "decide", decision: "approved", reason: "Köhnə tərəfdaş" })).status).toBe(200)
    expect(await read("Alfa")).toMatchObject({ group: "approved", decision: "approved", decidedBy: expect.any(String) })
    // The licence runs out in ten days: purchasing hears of it once, in the morning.
    const morning = new Date(`${day(0)}T06:00:00Z`)
    expect(await rls.runWithRlsBypass(() => job.tellPapersExpiring(new Date(morning.getTime() + 12 * 3_600_000)))).toBe(0)
    expect(await rls.runWithRlsBypass(() => job.tellPapersExpiring(morning))).toBe(1); expect(await rls.runWithRlsBypass(() => job.tellPapersExpiring(morning))).toBe(0)
    // One put in by hand is looked at already.
    expect((await own.POST(form({ kind: "bank", validUntil: "" }), ctx({ id: "Alfa" }))).status).toBe(201)
    const bank = (await read("Alfa")).papers.find((one: { kind: string }) => one.kind === "bank"); expect(bank).toMatchObject({ state: "ok", bySupplier: false })
    expect((await visit(token)).body.data.papers.some((one: { kind: string }) => one.kind === "bank")).toBe(false)
    expect((await act("Alfa", { act: "drop_paper", paperId: bank.id })).status).toBe(200); expect(readdirSync(path.join(uploads, "procurement-files", BUYER))).toHaveLength(3); expect(existsSync(uploads)).toBe(true)
  }, 90_000)

  it("gives no order to a closed supplier, and to an unapproved one only where the company allows it", async () => {
    await supplier("Beta"); await supplier("Qamma")
    expect((await act("Beta", { act: "decide", decision: "closed" })).body.code).toBe("REASON_NEEDED")
    await expect(inOrg(() => prisma.procurementSupplier.create({ data: { organizationId: BUYER, supplierId: "Qamma", decision: "closed", decidedAt: new Date() } }))).rejects.toThrow(/decision_check/)
    const id = await draft("Beta")
    expect((await act("Beta", { act: "decide", decision: "closed", reason: "Mal gəlmədi" })).status).toBe(200)
    expect((await submit(id)).body.code).toBe("SUPPLIER_CLOSED"); expect((await answer(await order.GET(call("/o", "GET"), ctx({ id })))).body.data.supplierBlock).toBe("SUPPLIER_CLOSED")
    const requestId = (await answer(await requests.POST(call("/r", "POST", { title: "Kağız", items: [{ name: "Kağız", quantity: 2, unit: "qutu" }], submit: true })))).body.data.id
    expect((await answer(await inquiries.POST(call("/i", "POST", { suppliers: [{ supplierId: "Beta" }], dueDay: day(3) }), ctx({ id: requestId })))).body.code).toBe("SUPPLIER_CLOSED")
    const other = await draft("Qamma")
    expect((await answer(await settings.PATCH(call("/s", "PATCH", { onlyApprovedSuppliers: true })))).status).toBe(403)
    as("admin"); expect((await answer(await settings.PATCH(call("/s", "PATCH", { onlyApprovedSuppliers: true })))).status).toBe(200); as("procurement")
    expect((await submit(other)).body.code).toBe("SUPPLIER_NOT_APPROVED")
    expect((await act("Qamma", { act: "decide", decision: "approved", reason: "Birinci sifariş" })).status).toBe(200); expect((await submit(other)).status).toBe(200)
    expect((await act("Beta", { act: "decide", decision: null })).status).toBe(200); expect((await submit(id)).body.code).toBe("SUPPLIER_NOT_APPROVED")
    as("admin"); await settings.PATCH(call("/s", "PATCH", { onlyApprovedSuppliers: false })); as("procurement"); expect((await submit(id)).status).toBe(200)
  }, 60_000)

  it("orders a whole request by agreed prices once, and counts stars from what happened", async () => {
    await supplier("Delta"); await supplier("Eta")
    const agree = (name: string, price: number, more: object = {}) => act("Delta", { act: "agree_price", name, unit: "qutu", price, currency: "AZN", validUntil: day(30), ...more })
    expect((await agree("Kağız", 5, { validUntil: day(-1) })).body.code).toBe("PRICE_DAY")
    await agree("Kağız", 5); await agree("KAĞIZ", 4.5); await agree("Qələm", 1)
    expect((await read("Delta")).prices.map((one: { name: string; price: number }) => [one.name, one.price]).sort()).toEqual([["KAĞIZ", 4.5], ["Qələm", 1]])
    as("sales"); expect((await agree("x", 1)).status).toBe(403); as("procurement")
    const make = async (items: object[]) => (await answer(await requests.POST(call("/r", "POST", { title: "Ofis", items, submit: true })))).body.data.id as string
    const whole = await make([{ name: "kağız", quantity: 10, unit: "qutu" }, { name: "Qələm", quantity: 3, unit: "qutu" }]), part = await make([{ name: "Kağız", quantity: 10, unit: "qutu" }, { name: "Stul", quantity: 1 }])
    const agreed = async (id: string) => (await answer(await request.GET(call("/r", "GET"), ctx({ id })))).body.data.agreed
    expect(await agreed(whole)).toEqual([{ supplierId: "Delta", supplier: "Delta MMC", currency: "AZN", totalAmount: 48 }]); expect(await agreed(part)).toEqual([])
    const press = (body: object) => byPrice.POST(call("/o", "POST", body), ctx({ id: "Delta" })).then(answer)
    expect((await press({ requestId: part })).body.code).toBe("PRICES_CHANGED")
    expect((await Promise.all([press({ requestId: whole }), press({ requestId: whole })])).map((one) => one.status).sort()).toEqual([201, 409])
    const made = await inOrg(() => prisma.purchaseOrder.findFirstOrThrow({ where: { requestId: whole }, include: { items: true } })); expect(Number(made.totalAmount)).toBe(48); expect(made.items.every((item: { requestItemId: string | null }) => item.requestItemId)).toBe(true)
    const pen = (await read("Delta")).prices.find((one: { name: string }) => one.name === "Qələm")
    expect((await press({ lines: [{ priceId: pen.id, quantity: 7 }] })).status).toBe(201)
    expect((await act("Delta", { act: "drop_price", priceId: pen.id })).status).toBe(200); expect((await press({ lines: [{ priceId: pen.id, quantity: 7 }] })).body.code).toBe("PRICES_CHANGED")

    // Three orders of Eta: in time and good, in time and bad, late.
    const came = async (expected: number, mark?: number) => {
      const id = await draft("Eta", 10, { expectedDeliveryAt: `${day(expected)}T00:00:00.000Z` })
      expect((await answer(await quality.POST(call("/q", "POST", { mark: 3 }), ctx({ id })))).body.code).toBe("NOT_RECEIVED")
      await inOrg(() => prisma.purchaseOrder.update({ where: { id }, data: { status: "sent" } }))
      const line = await inOrg(() => prisma.purchaseOrderItem.findFirstOrThrow({ where: { orderId: id } }))
      expect((await answer(await receive.POST(call("/rc", "POST", { items: [{ itemId: line.id, quantity: 2 }] }), ctx({ id })))).status).toBe(200)
      if (mark) expect((await answer(await quality.POST(call("/q", "POST", { mark }), ctx({ id })))).status).toBe(200)
    }
    await came(1, 3); expect((await read("Eta")).rating.stars).toBeNull()
    await came(0, 1); await came(-2)
    // Beside Delta they asked a tenth more for the same line.
    const quoted = await make([{ name: "Lampa", quantity: 1 }]), item = await inOrg(() => prisma.purchaseRequestItem.findFirstOrThrow({ where: { requestId: quoted } }))
    for (const [supplierId, unitPrice] of [["Delta", 100], ["Eta", 110]] as const) await inOrg(() => prisma.supplierQuote.create({ data: { organizationId: BUYER, requestId: quoted, supplierId, items: { create: [{ organizationId: BUYER, requestItemId: item.id, quantity: 1, unitPrice }] } } }))
    expect((await read("Eta")).rating).toEqual({ onTime: { good: 2, of: 3 }, price: { above: 10, of: 1 }, quality: { good: 1, of: 2 }, stars: 3.6 })
    const rows = (await answer(await list.GET(call("/s", "GET")))).body.data.suppliers as { id: string; stars: number | null; group: string; orders: number }[]
    expect(rows.find((one) => one.id === "Eta")).toMatchObject({ stars: 3.6, group: "new", orders: 3 })
  }, 60_000)
})

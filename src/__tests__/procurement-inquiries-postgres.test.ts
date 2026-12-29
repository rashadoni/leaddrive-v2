/**
 * Suppliers asked for prices (docs/module-plans/procurement-merge.md, stage 1) on a real Postgres: the real routes of the buyer and
 * of the supplier's link, the minute job, the bell; the mailer and the session are the only stand-ins. Also the two rules of
 * approval of the same stage (the scratch base — CREATE DATABASE — is made by helpers/procurement-db): a sum in a foreign currency, and one person per step.
 */
import { mkdtempSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const scratch = await vi.hoisted(async () => (await import("./helpers/procurement-db")).scratchDatabase("procurement_inquiries"))
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string }[], fail: false }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (input: { to: string; subject: string; html: string }) => { if (mail.fail) return { success: false }; mail.sent.push({ to: input.to, subject: input.subject, html: input.html }); return { success: true } }) }))
vi.mock("@/lib/push-send", async (original) => ({ ...(await original<typeof import("@/lib/push-send")>()), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => undefined) }))
vi.mock("@/lib/rate-limit", async (original) => ({ ...(await original<typeof import("@/lib/rate-limit")>()), checkRateLimit: () => true }))
const files = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (original) => ({ ...(await original<typeof import("@/lib/runtime-paths")>()), runtimePrivateUploadDirectory: (sub: string) => `${files.root}/${sub}` }))
const rates = vi.hoisted(() => ({ rate: null as string | null }))
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async () => (rates.rate ? { rate: rates.rate, day: "2026-12-29", source: "bank" } : null) }))

import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, seedCompanies, sessionOf } from "./helpers/procurement-db"

const HOUR = 3_600_000
const day = (shift: number) => new Date(Date.now() + shift * 24 * HOUR).toLocaleDateString("en-CA", { timeZone: "Asia/Baku" })

describe.skipIf(!scratch)("suppliers asked for prices", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let R!: Record<"requests" | "request" | "inquiries" | "inquiry" | "invite" | "requestFiles" | "file" | "offer" | "offerFiles" | "offerFile" | "orders" | "actions" | "order" | "bell" | "settings", Record<string, (...args: never[]) => Promise<Response>>>
  let job!: typeof import("@/lib/procurement/inquiry/job").runSupplierInquiries
  const suppliers: string[] = []
  const as = (role: string, org = BUYER) => { session.current = sessionOf(role, org) }
  const stranger = () => { session.current = null }
  const run = async (route: keyof typeof R, method: string, url: string, params: Record<string, string> = {}, body?: unknown) =>
    answer(await (R[route][method] as unknown as (req: Request, ctx: unknown) => Promise<Response>)(call(url, method, body), { params: Promise.resolve(params) }))

  /** A request of two lines, sent to purchasing. */
  const newRequest = async () => {
    as("procurement")
    const made = await run("requests", "POST", "/api/v1/procurement/requests", {}, { title: "Chairs", submit: true, items: [{ name: "Chair", quantity: 10, unit: "pcs" }, { name: "Table", quantity: 2, unit: "pcs", note: "oak" }] })
    expect(made.status).toBe(201)
    const id = made.body.data.id as string
    const read = await run("request", "GET", `/r/${id}`, { id })
    if (read.body.data.status === "draft") await run("request", "PATCH", `/r/${id}`, { id }, { status: "submitted" })
    return { id, items: read.body.data.items as { id: string; name: string }[] }
  }
  const ask = (id: string, who: { supplierId: string; email?: string | null }[], over: Record<string, unknown> = {}) => run("inquiries", "POST", `/r/${id}/inquiries`, { id }, { suppliers: who, dueDay: day(3), message: "To our warehouse", lang: "ru", ...over })
  const tokens = async (requestId: string) => {
    as("procurement")
    const read = await run("inquiries", "GET", `/r/${requestId}/inquiries`, { id: requestId })
    return (read.body.data.inquiries[0].invites as { id: string; link: string; supplier: { id: string } }[]).map((one) => ({ id: one.id, supplierId: one.supplier.id, token: /offer\/([0-9a-f]{64})/.exec(one.link)![1] }))
  }
  const bellOf = async (role: string) => { as(role); return ((await run("bell", "GET", "/api/v1/notifications?limit=50")).body.data.notifications as { title: string; message: string }[]).map((one) => `${one.title} | ${one.message}`) }

  beforeAll(async () => {
    files.root = mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "procurement-files-"))
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    job = (await import("@/lib/procurement/inquiry/job")).runSupplierInquiries
    const load = {
      requests: import("@/app/api/v1/procurement/requests/route"), request: import("@/app/api/v1/procurement/requests/[id]/route"), inquiries: import("@/app/api/v1/procurement/requests/[id]/inquiries/route"),
      inquiry: import("@/app/api/v1/procurement/inquiries/[id]/route"), invite: import("@/app/api/v1/procurement/inquiries/[id]/invites/[inviteId]/route"), requestFiles: import("@/app/api/v1/procurement/requests/[id]/files/route"),
      file: import("@/app/api/v1/procurement/files/[id]/route"), offer: import("@/app/api/v1/public/supplier-offers/[token]/route"), offerFiles: import("@/app/api/v1/public/supplier-offers/[token]/files/route"),
      offerFile: import("@/app/api/v1/public/supplier-offers/[token]/files/[fileId]/route"), orders: import("@/app/api/v1/procurement/orders/route"), actions: import("@/app/api/v1/procurement/orders/[id]/actions/route"),
      order: import("@/app/api/v1/procurement/orders/[id]/route"), bell: import("@/app/api/v1/notifications/route"), settings: import("@/app/api/v1/procurement/settings/route"),
    }
    R = Object.fromEntries(await Promise.all(Object.entries(load).map(async ([key, value]) => [key, await value]))) as unknown as typeof R
    await seedCompanies(prisma, bypass)
    for (const [index, name] of ["Alpha", "Beta", "Gamma"].entries()) suppliers.push((await bypass(() => prisma.company.create({ data: { organizationId: BUYER, name, category: "supplier", email: index < 2 ? `${name.toLowerCase()}@s.example` : null } }))).id)
  }, 240_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) }, 60_000)
  beforeEach(() => { mail.sent = []; mail.fail = false; rates.rate = null })

  it("asks two by letter and one by a link, and only once each", async () => {
    const request = await newRequest()
    as("sales"); expect((await ask(request.id, [{ supplierId: suppliers[0] }])).status).toBe(403)
    as("procurement"); expect((await ask(request.id, [{ supplierId: suppliers[0] }], { dueDay: day(-1) })).body.code).toBe("DUE_PASSED")
    const made = await ask(request.id, suppliers.map((supplierId) => ({ supplierId })))
    expect(made).toMatchObject({ status: 201, body: { data: { invited: 3, emailed: 2 } } })
    expect(mail.sent.map((one) => one.to).sort()).toEqual(["alpha@s.example", "beta@s.example"])
    expect(mail.sent[0].subject).toContain("Buyer MMC"); expect(mail.sent[0].html).toContain("/supplier/offer/"); expect(mail.sent[0].html).toContain("To our warehouse")
    expect((await ask(request.id, [{ supplierId: suppliers[0] }])).body.code).toBe("ALREADY_ASKED")
    const read = await run("inquiries", "GET", "/r", { id: request.id })
    expect(read.body.data.inquiries).toHaveLength(1)
    expect(read.body.data.inquiries[0].invites.map((one: { state: string }) => one.state)).toEqual(["sent", "sent", "by_hand"])
    // Sales follows the purchase and does not get the links.
    as("sales"); expect((await run("inquiries", "GET", "/r", { id: request.id })).body.data.inquiries[0].invites[0].link).toBeNull()
    as("admin", OTHER); expect((await run("inquiries", "GET", "/r", { id: request.id })).status).toBe(404)
  })

  it("shows a stranger what is asked and takes the prices into the comparison", async () => {
    const request = await newRequest()
    await ask(request.id, suppliers.map((supplierId) => ({ supplierId })))
    const [a, b, c] = await tokens(request.id)
    stranger()
    const page = await run("offer", "GET", "/o", { token: a.token })
    expect(page.body.data).toMatchObject({ state: "open", supplier: "Alpha", message: "To our warehouse", lang: "ru", answer: null, buyer: { name: "Buyer MMC" } })
    expect(JSON.stringify(page.body)).not.toContain("Beta")
    expect((await run("offer", "GET", "/o", { token: "0".repeat(64) })).status).toBe(404)
    expect(await run("offer", "POST", "/o", { token: a.token }, { action: "answer", items: [] })).toMatchObject({ status: 400, body: { code: "NO_PRICE" } })
    expect(await run("offer", "POST", "/o", { token: a.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: "abc" }] })).toMatchObject({ status: 400, body: { code: "PRICE", itemId: request.items[0].id } })
    const good = { action: "answer", contactName: "Aynur", leadTimeDays: 7, terms: "On delivery", items: [{ requestItemId: request.items[0].id, unitPrice: "12,50" }, { requestItemId: request.items[1].id, unitPrice: "1 200,00" }] }
    expect((await run("offer", "POST", "/o", { token: a.token }, good)).status).toBe(200)
    expect((await run("offer", "POST", "/o", { token: b.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 11 }] })).status).toBe(200)
    // Changed until the last day: the same quote, not a second one.
    expect((await run("offer", "POST", "/o", { token: a.token }, { ...good, items: [good.items[0], { ...good.items[1], unitPrice: "1.150,00" }] })).status).toBe(200)
    expect((await run("offer", "POST", "/o", { token: c.token }, { action: "decline", reason: "No such goods" })).status).toBe(200)
    as("procurement")
    const card = (await run("request", "GET", "/r", { id: request.id })).body.data
    expect(card.quotes.map((quote: { supplier: { name: string }; items: { unitPrice: string }[] }) => [quote.supplier.name, quote.items.map((line) => Number(line.unitPrice))]).sort()).toEqual([["Alpha", [12.5, 1150]], ["Beta", [11]]])
    expect(card.status).toBe("in_progress")
    const said = await bellOf("procurement")
    expect(said.filter((one) => one.startsWith("Alpha qiymətlərini göndərdi"))).toHaveLength(1)
    expect(said.filter((one) => one.startsWith("Alpha qiymətlərini dəyişdi"))).toHaveLength(1)
    expect(said.filter((one) => one.startsWith("Bütün təchizatçılar cavab verdi"))).toHaveLength(1)
    expect(said.join()).toContain("3 təchizatçıdan 2")
  })

  it("does not let an ordered offer be changed, nor an answer in after the end", async () => {
    const request = await newRequest()
    await ask(request.id, [{ supplierId: suppliers[0] }, { supplierId: suppliers[1] }])
    const [a, b] = await tokens(request.id)
    stranger(); await run("offer", "POST", "/o", { token: a.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 5 }] })
    as("procurement")
    const quoteId = (await run("request", "GET", "/r", { id: request.id })).body.data.quotes[0].id
    expect((await run("orders", "POST", "/orders", {}, { quoteId })).status).toBe(201)
    stranger()
    expect(await run("offer", "POST", "/o", { token: a.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 9 }] })).toMatchObject({ status: 409, body: { code: "ORDERED" } })
    expect((await run("offer", "POST", "/o", { token: a.token }, { action: "decline" })).body.code).toBe("ORDERED")
    expect((await run("offer", "GET", "/o", { token: a.token })).body.data.ordered).toBe(true)
    await bypass(() => prisma.supplierInquiry.updateMany({ where: { requestId: request.id }, data: { dueAt: new Date(Date.now() - 1000) } }))
    expect((await run("offer", "POST", "/o", { token: b.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 4 }] })).body.code).toBe("ENDED")
    // The job closes it once and says how many answered; a new day opens it again.
    const passes = await Promise.all([bypass(() => job(new Date())), bypass(() => job(new Date()))])
    expect(passes.reduce((sum, one) => sum + one.closed, 0)).toBe(1)
    expect((await bellOf("procurement")).filter((one) => one.startsWith("Qiymət toplanması bitdi"))).toHaveLength(1)
    const inquiryId = (await run("inquiries", "GET", "/r", { id: request.id })).body.data.inquiries[0].id
    expect((await run("inquiry", "PATCH", "/i", { id: inquiryId }, { dueDay: day(2) })).status).toBe(200)
    stranger(); expect((await run("offer", "POST", "/o", { token: b.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 4 }] })).status).toBe(200)
  })

  it("reminds the silent by day, once, and not who answered", async () => {
    const request = await newRequest()
    await ask(request.id, [{ supplierId: suppliers[0] }, { supplierId: suppliers[1] }], { dueDay: day(4) })
    const [a, b] = await tokens(request.id)
    stranger(); await run("offer", "POST", "/o", { token: a.token }, { action: "answer", items: [{ requestItemId: request.items[0].id, unitPrice: 5 }] })
    mail.sent = []
    const noon = new Date(`${day(3)}T08:00:00Z`), night = new Date(`${day(3)}T00:30:00Z`)
    await bypass(() => job(night)); expect(mail.sent.filter((one) => one.to.startsWith("beta"))).toHaveLength(0)
    await Promise.all([bypass(() => job(noon)), bypass(() => job(noon))])
    expect(mail.sent.filter((one) => one.html.includes(b.token))).toHaveLength(1)
    expect(mail.sent.filter((one) => one.html.includes(a.token))).toHaveLength(0)
    as("procurement")
    const inquiryId = (await run("inquiries", "GET", "/r", { id: request.id })).body.data.inquiries[0].id
    expect((await run("invite", "POST", "/i", { id: inquiryId, inviteId: a.id }, {})).body.code).toBe("ANSWERED")
    await bypass(() => prisma.supplierInquiryInvite.update({ where: { id: b.id }, data: { remindedAt: null } }))
    expect((await run("invite", "POST", "/i", { id: inquiryId, inviteId: b.id }, {})).status).toBe(200)
    expect((await run("invite", "POST", "/i", { id: inquiryId, inviteId: b.id }, {})).body.code).toBe("TOO_SOON")
    mail.fail = true
    expect((await run("invite", "POST", "/i", { id: inquiryId, inviteId: b.id }, { email: "new@s.example" })).body.code).toBe("EMAIL_FAILED")
  })

  it("keeps files sealed: the drawing for every supplier, a supplier's own only for them and for who sees prices", async () => {
    const request = await newRequest()
    await ask(request.id, [{ supplierId: suppliers[0] }, { supplierId: suppliers[1] }])
    const [a, b] = await tokens(request.id)
    const pdf = (name: string, text = "%PDF-1.4 secret-price\n%%EOF") => { const form = new FormData(); form.append("file", new File([text], name, { type: "application/pdf" })); return form }
    as("procurement")
    const drawing = await run("requestFiles", "POST", "/f", { id: request.id }, pdf("çertyoj.pdf"))
    expect(drawing.status).toBe(201)
    expect((await run("requestFiles", "POST", "/f", { id: request.id }, pdf("x.pdf", "<html>"))).body.code).toBe("FILE_TYPE")
    stranger()
    const own = await run("offerFiles", "POST", "/f", { token: a.token }, pdf("prices.pdf"))
    expect(own.status).toBe(201)
    const open = async (token: string, fileId: string) => (R.offerFile.GET as unknown as (req: Request, ctx: unknown) => Promise<Response>)(call("/f", "GET"), { params: Promise.resolve({ token, fileId }) })
    expect(await (await open(b.token, drawing.body.data.id)).text()).toContain("secret-price")
    expect((await open(b.token, own.body.data.id)).status).toBe(404)
    expect((await open(a.token, own.body.data.id)).status).toBe(200)
    const row = await bypass(() => prisma.procurementFile.findUniqueOrThrow({ where: { id: own.body.data.id } }))
    expect((await import("node:fs")).readFileSync(`${files.root}/procurement-files/${BUYER}/${row.fileName}`).includes("secret-price")).toBe(false)
    const staff = async (role: string, id: string) => { as(role); return (await (R.file.GET as unknown as (req: Request, ctx: unknown) => Promise<Response>)(call("/f", "GET"), { params: Promise.resolve({ id }) })).status }
    expect([await staff("sales", drawing.body.data.id), await staff("sales", own.body.data.id), await staff("procurement", own.body.data.id)]).toEqual([200, 404, 200])
  })

  it("refuses a second open asking, a bad token and an answer that is also a refusal in the database itself", async () => {
    const request = await newRequest()
    await ask(request.id, [{ supplierId: suppliers[0] }])
    const [a] = await tokens(request.id)
    await expect(bypass(() => prisma.supplierInquiry.create({ data: { organizationId: BUYER, requestId: request.id, dueAt: new Date() } }))).rejects.toThrow()
    await expect(bypass(() => prisma.supplierInquiryInvite.update({ where: { id: a.id }, data: { token: "short" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.supplierInquiryInvite.update({ where: { id: a.id }, data: { answeredAt: new Date(), declinedAt: new Date() } }))).rejects.toThrow()
  })

  describe("approval", () => {
    const newOrder = async (currency: string, unitPrice: number) => {
      as("procurement")
      return (await run("orders", "POST", "/orders", {}, { supplierId: suppliers[0], currency, items: [{ name: "Thing", quantity: 1, unitPrice }] })).body.data.id as string
    }
    const act = (role: string, id: string, action: string) => { as(role); return run("actions", "POST", "/a", { id }, { action }) }
    const steps = async (id: string) => { as("admin"); return ((await run("order", "GET", "/o", { id })).body.data.approvals as { approverRole: string }[]).map((one) => one.approverRole) }

    beforeAll(async () => {
      as("admin")
      expect((await run("settings", "PUT", "/s", {}, { approvalRules: [{ minAmount: 0, maxAmount: 1000, approvers: [{ role: "manager" }] }, { minAmount: 1000, maxAmount: null, approvers: [{ role: "manager" }, { role: "finance" }] }] })).status).toBe(200)
      await bypass(() => prisma.organization.update({ where: { id: BUYER }, data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" }, procurement: { approvalRules: [{ minAmount: 0, maxAmount: 1000, approvers: [{ role: "manager" }] }, { minAmount: 1000, maxAmount: null, approvers: [{ role: "manager" }, { role: "finance" }] }] } } } }))
    })

    it("weighs a foreign sum by the rate of the day, and by the strictest band when no rate is known", async () => {
      const manats = await newOrder("AZN", 900); await act("procurement", manats, "submit"); expect(await steps(manats)).toEqual(["manager"])
      rates.rate = "1.7"
      const dollars = await newOrder("USD", 900); await act("procurement", dollars, "submit"); expect(await steps(dollars)).toEqual(["manager", "finance"])
      const few = await newOrder("USD", 100); await act("procurement", few, "submit"); expect(await steps(few)).toEqual(["manager"])
      rates.rate = null
      const unknown = await newOrder("USD", 1); await act("procurement", unknown, "submit"); expect(await steps(unknown)).toEqual(["manager", "finance"])
    })

    it("does not take two steps from one person while somebody else can sign", async () => {
      const id = await newOrder("AZN", 5000)
      await act("procurement", id, "submit")
      expect((await act("admin", id, "approve")).status).toBe(200)
      expect(await act("admin", id, "approve")).toMatchObject({ status: 403, body: { code: "SAME_PERSON" } })
      as("admin"); expect((await run("order", "GET", "/o", { id })).body.data.anotherPerson).toBe(true)
      expect((await act("finance", id, "approve")).status).toBe(200)
      as("finance"); expect((await run("order", "GET", "/o", { id })).body.data.status).toBe("approved")
      // Alone in the company, the administrator may sign twice.
      const second = await newOrder("AZN", 5000)
      await act("procurement", second, "submit"); await act("admin", second, "approve")
      const others = { organizationId: BUYER, id: { notIn: [personId("admin"), personId("procurement"), personId("sales"), personId("viewer")] } }
      await bypass(() => prisma.user.updateMany({ where: others, data: { isActive: false } }))
      expect((await act("admin", second, "approve")).status).toBe(200)
      await bypass(() => prisma.user.updateMany({ where: others, data: { isActive: true } }))
    })
  })
})

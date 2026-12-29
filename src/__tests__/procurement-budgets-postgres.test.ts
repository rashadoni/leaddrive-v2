/**
 * Stage 3 of docs/module-plans/procurement-merge.md on a real Postgres (the scratch base — CREATE DATABASE — is made by
 * helpers/procurement-db): a budget of a department, the orders that take from it, a reason when it is not enough, two orders for
 * the last money at once, the rest carried over, and a file of budgets. The real routes, sessions of real roles.
 */
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { BUYER, OTHER, answer, buildDatabase, call, dropDatabase, personId, scratchDatabase, seedCompanies, sessionOf } from "./helpers/procurement-db"
import { nextPeriod, periodOf } from "@/lib/procurement/budget/rules"

const scratch = scratchDatabase("procurement_budgets")
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/notifications", async (original) => ({ ...(await original<typeof import("@/lib/notifications")>()), createNotification: async () => {} }))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail: vi.fn(async () => ({ success: true })) }))

const rates = vi.hoisted(() => ({ usd: "1.7" as string | null }))
vi.mock("@/lib/erp/currency-rates-store", () => ({ rateOn: async () => (rates.usd ? { rate: rates.usd, day: "2026-12-29", source: "bank" } : null) }))

const as = (role: string, org = BUYER) => { session.current = sessionOf(role, org) }
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

describe.skipIf(!scratch)("budgets of purchasing on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let budgets!: typeof import("@/app/api/v1/procurement/budgets/route")
  let one!: typeof import("@/app/api/v1/procurement/budgets/[id]/route")
  let hint!: typeof import("@/app/api/v1/procurement/budgets/hint/route")
  let file!: typeof import("@/app/api/v1/procurement/budgets/file/route")
  let departments!: typeof import("@/app/api/v1/procurement/departments/route")
  let requests!: typeof import("@/app/api/v1/procurement/requests/route")
  let orders!: typeof import("@/app/api/v1/procurement/orders/route")
  let order!: typeof import("@/app/api/v1/procurement/orders/[id]/route")
  let actions!: typeof import("@/app/api/v1/procurement/orders/[id]/actions/route")
  let receive!: typeof import("@/app/api/v1/procurement/orders/[id]/receive/route")
  let today = "", period = { start: "", end: "" }

  const make = async (body: unknown) => answer(await budgets.POST(call("/budgets", "POST", body)))
  const read = async (id: string) => (await answer(await one.GET(call("/budget", "GET"), ctx(id)))).body?.data
  const change = async (id: string, body: unknown) => answer(await one.PATCH(call("/budget", "PATCH", body), ctx(id)))
  const department = async (name: string) => (await answer(await departments.POST(call("/departments", "POST", { name })))).body.data.id as string
  /** A request of the department, and the order made for it: the purpose goes with it by itself. */
  const orderFor = async (departmentId: string | null, price: number, category: string | null = null, currency = "AZN") => {
    as("procurement")
    const request = (await answer(await requests.POST(call("/requests", "POST", { title: "Stullar", items: [{ name: "Stul", quantity: 10 }], submit: true, departmentId, category })))).body.data.id
    const made = await answer(await orders.POST(call("/orders", "POST", { supplierId: `sup-${BUYER}`, requestId: request, currency, items: [{ name: "Stul", quantity: 10, unitPrice: price }] }))); if (made.status !== 201) throw new Error(JSON.stringify(made)); return made.body.data.id as string
  }
  const act = async (id: string, action: string, more: Record<string, unknown> = {}, role = "procurement") => { as(role); return answer(await actions.POST(call("/actions", "POST", { action, ...more }), ctx(id))) }
  const send = async (body: string, apply = false) => {
    const form = new FormData(); form.set("file", new File([body], "budgets.csv", { type: "text/csv" })); if (apply) form.set("apply", "1")
    return answer(await file.POST(new NextRequest("http://localhost/api/v1/procurement/budgets/file", { method: "POST", body: form })))
  }

  beforeAll(async () => {
    buildDatabase(scratch!)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ;[budgets, one, hint, file, departments, requests, orders, order, actions, receive] = await Promise.all([
      import("@/app/api/v1/procurement/budgets/route"), import("@/app/api/v1/procurement/budgets/[id]/route"), import("@/app/api/v1/procurement/budgets/hint/route"), import("@/app/api/v1/procurement/budgets/file/route"), import("@/app/api/v1/procurement/departments/route"),
      import("@/app/api/v1/procurement/requests/route"), import("@/app/api/v1/procurement/orders/route"), import("@/app/api/v1/procurement/orders/[id]/route"), import("@/app/api/v1/procurement/orders/[id]/actions/route"), import("@/app/api/v1/procurement/orders/[id]/receive/route"),
    ])
    await seedCompanies(prisma, rls.runWithRlsBypass)
    await rls.runWithRlsBypass(() => prisma.organization.updateMany({ data: { settings: { timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } }))
    await rls.runWithTenant(BUYER, () => prisma.company.create({ data: { id: `sup-${BUYER}`, organizationId: BUYER, name: "Nümunə Mebel MMC", category: "supplier" } }))
    as("manager")
    today = (await answer(await budgets.GET(call("/budgets", "GET")))).body.data.today
    period = periodOf("year", today)
  }, 180_000)
  afterAll(async () => { await prisma?.$disconnect(); if (scratch) dropDatabase(scratch) })

  it("takes an order from the budget of its department, step by step, and gives the money back when it is refused", async () => {
    as("procurement")
    expect((await answer(await departments.POST(call("/departments", "POST", { name: "Ofis" })))).status).toBe(403)
    as("manager")
    const office = await department("Ofis")
    expect(await department("  ofis ")).toBe(office)
    const { status, body } = await make({ departmentId: office, category: "", ...period, amount: 1000 })
    expect(status).toBe(201)
    const id = body.data.id
    expect((await make({ departmentId: office, category: "", ...periodOf("month", today), amount: 5 })).body.code).toBe("OVERLAP")

    const first = await orderFor(office, 40)
    as("manager"); expect(await read(id)).toMatchObject({ asked: 0, free: 1000 })
    expect((await act(first, "submit")).status).toBe(200)
    as("manager"); expect(await read(id)).toMatchObject({ asked: 400, promised: 0, spent: 0, free: 600, state: "ok" })
    expect((await act(first, "approve", {}, "manager")).status).toBe(200)
    expect((await act(first, "send")).status).toBe(200)
    as("manager"); expect(await read(id)).toMatchObject({ asked: 0, promised: 400, spent: 0, free: 600 })
    as("procurement")
    const [line] = (await answer(await order.GET(call("/order", "GET"), ctx(first)))).body.data.items
    expect((await answer(await receive.POST(call("/receive", "POST", { items: [{ itemId: line.id, quantity: 4 }] }), ctx(first)))).status).toBe(200)
    as("manager"); expect(await read(id)).toMatchObject({ promised: 240, spent: 160, free: 600 })

    // Not enough: nothing is sent until somebody says why; the approver reads it on the order.
    const second = await orderFor(office, 70)
    const refused = await act(second, "submit")
    expect(refused).toMatchObject({ status: 409, body: { code: "BUDGET_OVER", budget: { over: 100, free: 600, name: "Ofis" } } })
    as("manager"); expect((await answer(await order.GET(call("/order", "GET"), ctx(second)))).body.data).toMatchObject({ status: "draft", budget: { free: 600, sum: 700 } })
    expect((await act(second, "submit", { budgetReason: "Stullar sınıb" })).status).toBe(200)
    as("manager")
    expect((await answer(await order.GET(call("/order", "GET"), ctx(second)))).body.data.overBudget).toEqual({ sum: 100, reason: "Stullar sınıb" })
    const over = await read(id)
    expect(over).toMatchObject({ asked: 700, free: -100, state: "over" })
    expect(over.events[0]).toMatchObject({ kind: "over", amount: 100, reason: "Stullar sınıb", by: "procurement", order: { id: second } })
    expect((await change(id, { act: "close" })).body.code).toBe("ORDERS_WAIT")
    expect((await act(second, "reject", { comment: "Baha" }, "manager")).status).toBe(200)
    expect(await read(id)).toMatchObject({ asked: 0, free: 600 })

    // Sales sees whether there is money, not how much.
    as("sales")
    const seen = (await answer(await hint.GET(call(`/hint?department=${office}`, "GET")))).body.data.hint
    expect(seen).toEqual({ state: "ok", usedPct: 40, category: "" })
    expect((await answer(await budgets.GET(call("/budgets", "GET")))).status).toBe(403)
  }, 60_000)

  it("lets one of two orders for the last money through, and only warns where so asked", async () => {
    as("manager")
    const shop = await department("Mağaza"), id = (await make({ departmentId: shop, category: "", ...period, amount: 500 })).body.data.id
    const own = (await make({ departmentId: shop, category: "Mebel", ...period, amount: 100, onOver: "warn" })).body.data.id
    const pair = [await orderFor(shop, 40), await orderFor(shop, 40)]
    as("procurement")
    const said = await Promise.all(pair.map(async (one) => answer(await actions.POST(call("/actions", "POST", { action: "submit" }), ctx(one)))))
    expect(said.map((one) => one.status).sort()).toEqual([200, 409])
    // The budget of the kind itself comes first, whatever the case of its letters.
    const furniture = await orderFor(shop, 30, "mebel")
    expect((await act(furniture, "submit")).status).toBe(200)
    as("manager")
    expect(await read(own)).toMatchObject({ asked: 300, free: -200, state: "over", events: [{ kind: "over", reason: null }, { kind: "created" }] })
    expect(await read(id)).toMatchObject({ asked: 400, free: 100 })
    // Dollars are taken from it in manats; without a rate the order is named, not counted as nothing.
    expect((await act(await orderFor(shop, 5, null, "USD"), "submit")).status).toBe(200)
    rates.usd = null
    expect((await act(await orderFor(shop, 5, null, "USD"), "submit")).status).toBe(200)
    rates.usd = "1.7"
    as("manager"); expect(await read(id)).toMatchObject({ asked: 485, unknown: 1 })
    // No department — no budget, as before.
    const free = await orderFor(null, 9000)
    expect((await act(free, "submit")).status).toBe(200)
    expect(await rls.runWithTenant(BUYER, () => prisma.purchaseOrder.findUnique({ where: { id: free }, select: { budgetId: true } }))).toEqual({ budgetId: null })
  }, 60_000)

  it("changes the sum only with a reason, carries the rest over and keeps another company out", async () => {
    as("finance")
    const plant = await department("Sex"), id = (await make({ departmentId: plant, category: "", ...period, amount: 1000 })).body.data.id
    expect((await change(id, { act: "amount", amount: 1200, reason: " " })).body.code).toBe("REASON_NEEDED")
    expect((await change(id, { act: "amount", amount: 1200, reason: "Yeni xətt" })).status).toBe(200)
    const spent = await orderFor(plant, 50)
    await act(spent, "submit"); await act(spent, "approve", {}, "manager")
    as("finance")
    const { body } = await change(id, { act: "carry" }), next = nextPeriod(period.start, period.end)
    expect(await read(id)).toMatchObject({ status: "closed", amount: 500, promised: 500, free: 0 })
    expect(await read(body.data.id)).toMatchObject({ ...next, amount: 700, free: 700, state: "ahead", events: [{ kind: "carried_in", amount: 700 }] })
    expect((await change(id, { act: "amount", amount: 1, reason: "x" })).body.code).toBe("CLOSED")
    expect((await change(id, { act: "reopen" })).status).toBe(200)

    as("procurement"); expect((await change(id, { act: "close" })).status).toBe(403)
    as("admin", OTHER)
    expect((await answer(await one.GET(call("/budget", "GET"), ctx(id)))).status).toBe(404)
    expect((await change(id, { act: "close" })).status).toBe(404)
    expect((await make({ departmentId: plant, category: "", ...period, amount: 10 })).body.code).toBe("DEPARTMENT_NOT_FOUND")
    expect((await answer(await budgets.GET(call("/budgets?all=1", "GET")))).body.data).toMatchObject({ budgets: [], departments: [] })
    expect(personId("admin")).not.toBe(personId("admin", OTHER))
  }, 60_000)

  it("reads a file line by line before anything is written", async () => {
    as("admin", OTHER)
    const rows = `Şöbə;Növ;Başlanğıc;Son;Büdcə\nOfis;;01.01.2027;31.03.2027;12 500,50\nOfis;Mebel;2027-01-01;;800\n;;01.01.2027;;5\nOfis;;01.02.2027;28.02.2027;70\nSex;;sabah;;70\n`
    const seen = await send(rows)
    expect(seen.body.data.rows.map((row: { problem: string | null }) => row.problem)).toEqual([null, null, "department", "overlap", "period"])
    expect((await answer(await budgets.GET(call("/budgets?all=1", "GET")))).body.data.budgets).toEqual([])
    expect((await send(rows, true)).body.data).toEqual({ made: 2 })
    const board = (await answer(await budgets.GET(call("/budgets?all=1", "GET")))).body.data
    expect(board.departments.map((one: { name: string }) => one.name)).toEqual(["Ofis"])
    expect(board.budgets.map((one: { category: string; amount: number; end: string }) => [one.category, one.amount, one.end]).sort()).toEqual([["", 12500.5, "2027-03-31"], ["Mebel", 800, "2027-12-31"]])
    expect((await send("a;b\n1;2\n")).body.code).toBe("COLUMNS")
    const out = await file.GET(new NextRequest("http://localhost/api/v1/procurement/budgets/file?lang=az"))
    const { readSpreadsheet } = await import("@/lib/imports/spreadsheet")
    const sheet = await readSpreadsheet("b.xlsx", Buffer.from(await out.arrayBuffer()))
    expect(sheet.rows).toHaveLength(2)
    // The file the page gives is a file the page takes.
    expect(sheet.headers.slice(0, 5)).toEqual(["Şöbə", "Növ", "Başlanğıc", "Son", "Büdcə"])
  }, 60_000)
})

/**
 * «Kassa» — the cash desk on a real Postgres (docs/module-plans/trial-and-pos.md, stage 1).
 *
 * The real routes, the real permission gate and the tables as production has them: the migration's
 * own rules (one open shift per cashier, a receipt paid whole and never rewritten, tenant isolation
 * under FORCE RLS) are taken from the migration file itself, so the file and this test cannot part.
 *
 * What it proves:
 *   - the module and the person decide who is let in: a company without the cash desk, a person it
 *     is hidden from, a viewer who may only look;
 *   - a shift is opened once per cashier, and numbers go in order within the company;
 *   - the till shows only goods that can be sold at it; a barcode stands for one product, and the
 *     same code belongs to another company's product without either seeing the other;
 *   - the money of a receipt is counted by the server from the catalog — VAT inside the price, the
 *     change, a split between cash and card — and a repeat of the press is the same receipt;
 *   - a return is a receipt of its own, never more than was sold and is left, back the way the money
 *     came; a cashier returns a receipt of their own shift, a manager any;
 *   - the drawer's expected money is opening + cash sales − cash returns, and the close writes the
 *     counted money beside it;
 *   - with the loyalty programme the sale earns the customer points by the loyalty till's rules and
 *     a whole return takes them back; without the programme a customer cannot stand on a receipt;
 *   - another company sees none of it.
 *
 * Needs a database it may create and drop: `POS_TEST_DATABASE_URL`. Without it the suite is skipped,
 * except in CI, where `POS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.POS_TEST_DATABASE_URL
if (!adminUrl && process.env.POS_DB_GATE === "required") {
  throw new Error("POS_TEST_DATABASE_URL is required by the cash desk database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.POS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `pos_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "pos-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const API = "http://localhost:3000/api/v1/pos"
const ORG = "org-magaza"
const OTHER = "org-magaza-other"
const PLAIN = "org-without-desk"
/** The neighbours' tables this suite writes to, under the standard policy as on production. */
const RLS_TABLES = ["users", "products", "contacts", "loyalty_accounts", "loyalty_transactions", "loyalty_earn_rules", "loyalty_till_purchases", "loyalty_tiers"]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "pos-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

/** What the migration puts on the tables beyond their columns, as it is written there. */
function migrationRules(): string {
  const text = readFileSync(path.join(ROOT, "prisma/migrations/20270307090200_pos_cash_desk/migration.sql"), "utf8")
  const from = text.indexOf("-- What the rows may say, whoever writes them")
  if (from < 0) throw new Error("the migration's rules were not found")
  const rules = text.slice(from)
  if ((rules.match(/CREATE POLICY tenant_isolation/g) ?? []).length !== 3 || !rules.includes("pos_sales_keep_receipt_trigger")) throw new Error("the migration's rules have changed shape")
  return rules
}

const PEOPLE: [string, string, string[]][] = [
  // id, role, modules hidden in the person's card
  ["admin", "admin", []],
  ["rauf", "manager", []],
  ["leyla", "sales", []],
  ["aysel", "sales", []],
  ["nigar", "viewer", []],
  // The cash desk is not given to them.
  ["sevda", "sales", ["pos"]],
]

;(scratch ? describe : describe.skip)("the cash desk on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  const routes = {
    till: null as unknown as typeof import("@/app/api/v1/pos/till/route"),
    shift: null as unknown as typeof import("@/app/api/v1/pos/shift/route"),
    close: null as unknown as typeof import("@/app/api/v1/pos/shift/close/route"),
    shifts: null as unknown as typeof import("@/app/api/v1/pos/shifts/route"),
    catalog: null as unknown as typeof import("@/app/api/v1/pos/catalog/route"),
    barcodes: null as unknown as typeof import("@/app/api/v1/pos/barcodes/route"),
    sales: null as unknown as typeof import("@/app/api/v1/pos/sales/route"),
    sale: null as unknown as typeof import("@/app/api/v1/pos/sales/[id]/route"),
    refund: null as unknown as typeof import("@/app/api/v1/pos/sales/[id]/refund/route"),
  }
  let createdDb = false
  let createdRole = false
  let runtime = ""
  let logs = ""
  let key = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (person: string, orgId = ORG) => {
    const [, role, hiddenModules] = PEOPLE.find(([id]) => id === person)!
    session.current = { user: { id: `${person}-${orgId}`, organizationId: orgId, role, hiddenModules, email: `${person}@${orgId}.example`, name: person } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`${API}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response> | Response): Promise<{ status: number; body: any; text: string }> => {
    const answer = await res
    const text = await answer.text()
    return { status: answer.status, body: JSON.parse(text), text }
  }
  const nextKey = () => `test-key-${++key}-${Date.now()}`
  const product = (name: string, orgId = ORG) => `p-${name}-${orgId}`
  const sell = (person: string, lines: Array<[string, number]>, payment: Record<string, unknown> = { method: "cash" }, extra: Record<string, unknown> = {}, orgId = ORG) => {
    as(person, orgId)
    return call(routes.sales.POST(req("/sales", "POST", { requestKey: nextKey(), lines: lines.map(([name, quantity]) => ({ productId: product(name, orgId), quantity })), payment, ...extra })))
  }
  const giveBack = (person: string, saleId: string, body: Record<string, unknown>) => {
    as(person)
    return call(routes.refund.POST(req(`/sales/${saleId}/refund`, "POST", { requestKey: nextKey(), ...body }), ctx({ id: saleId })))
  }
  const openShift = (person: string, openingCash: unknown = "200", orgId = ORG) => {
    as(person, orgId)
    return call(routes.shift.POST(req("/shift", "POST", { openingCash })))
  }

  beforeAll(async () => {
    // The runtime guard refuses /tmp, as it should in production.
    runtime = mkdtempSync(path.join(homedir(), ".pos-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".pos-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'pos-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `${migrationRules()}\n${RLS_TABLES.map(tenantPolicy).join("\n")}`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    routes.till = await import("@/app/api/v1/pos/till/route")
    routes.shift = await import("@/app/api/v1/pos/shift/route")
    routes.close = await import("@/app/api/v1/pos/shift/close/route")
    routes.shifts = await import("@/app/api/v1/pos/shifts/route")
    routes.catalog = await import("@/app/api/v1/pos/catalog/route")
    routes.barcodes = await import("@/app/api/v1/pos/barcodes/route")
    routes.sales = await import("@/app/api/v1/pos/sales/route")
    routes.sale = await import("@/app/api/v1/pos/sales/[id]/route")
    routes.refund = await import("@/app/api/v1/pos/sales/[id]/refund/route")

    const base = { crm: true, sales: true, settings: true }
    await bypass(async () => {
      for (const id of [ORG, OTHER, PLAIN]) {
        await prisma.organization.create({
          data: {
            id, name: `Tenant ${id}`, slug: id,
            settings: { invoice: { defaultCurrency: "AZN", defaultTaxRate: 0.18, companyName: "«Nümunə Mağaza» MMC", companyVoen: "1234567890", companyAddress: "Bakı ş., Nümunə küç. 1" } },
            // The first shop also runs the loyalty programme; the second sells without one.
            modules: { ...base, ...(id === PLAIN ? {} : { pos: true }), ...(id === ORG ? { loyalty: true } : {}) },
          },
        })
        for (const [person, role, hiddenModules] of PEOPLE) {
          await prisma.user.create({ data: { id: `${person}-${id}`, organizationId: id, email: `${person}@${id}.example`, name: person, passwordHash: "x", role, hiddenModules } })
        }
        const goods: Array<[string, string, number, Record<string, unknown>]> = [
          ["paper", "Ofis kağızı A4", 8.5, { sku: "OK-A4" }],
          ["coffee", "Qəhvə 250 q", 12.9, {}],
          ["notebook", "Dəftər A5", 2.4, {}],
          ["cartridge", "Printer kartrici", 38, {}],
          ["cheese", "Pendir", 14, { unit: "kq" }],
          // None of these stands at the till: paid monthly, off sale, priced by agreement, without a price.
          ["subscription", "Aylıq abunə", 30, { billingPeriod: "month" }],
          ["retired", "Köhnə mal", 5, { isActive: false }],
          ["bespoke", "Fərdi sifariş", 0, { priceMode: "on_request" }],
          ["free", "Qiymətsiz mal", 0, {}],
        ]
        for (const [slug, name, price, more] of goods) {
          await prisma.product.create({ data: { id: product(slug, id), organizationId: id, name, price, currency: "AZN", billingPeriod: "once", ...more } })
        }
      }
      await prisma.contact.create({ data: { id: "contact-leyla", organizationId: ORG, fullName: "Leyla Həsənova", phone: "+994500000001" } })
      await prisma.contact.create({ data: { id: "contact-other", organizationId: OTHER, fullName: "Başqa Müştəri", phone: "+994500000002" } })
      await prisma.loyaltyEarnRule.create({ data: { organizationId: ORG, name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, isActive: true } })
    })
  }, 420_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const folder of [runtime, logs]) if (folder) rmSync(folder, { recursive: true, force: true })
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("lets in whom the company and the person's card let in", async () => {
    as("admin", PLAIN)
    expect((await call(routes.till.GET(req("/till")))).status).toBe(403)
    as("sevda")
    expect((await call(routes.till.GET(req("/till")))).status).toBe(403)
    // A viewer looks and does not sell.
    as("nigar")
    const looked = await call(routes.till.GET(req("/till")))
    expect(looked.status, looked.text).toBe(200)
    expect(looked.body.data).toMatchObject({ maySell: false, answersForDesk: false, shift: null, context: { currency: "AZN", vatPct: 18, company: { name: "«Nümunə Mağaza» MMC", voen: "1234567890" } } })
    expect((await openShift("nigar")).status).toBe(403)
    as("leyla")
    expect((await call(routes.till.GET(req("/till")))).body.data).toMatchObject({ maySell: true, answersForDesk: false, loyalty: true })
    as("rauf")
    expect((await call(routes.till.GET(req("/till")))).body.data).toMatchObject({ maySell: true, answersForDesk: true })
    // The second shop has no loyalty programme: no customer stands at its till.
    as("leyla", OTHER)
    expect((await call(routes.till.GET(req("/till")))).body.data.loyalty).toBe(false)
    session.current = null
    expect((await call(routes.till.GET(req("/till")))).status).toBe(401)
  })

  it("opens one shift per cashier, numbered in order within the company", async () => {
    expect((await openShift("leyla", "iki yüz")).body.code).toBe("BAD_AMOUNT")
    expect((await openShift("leyla", -5)).body.code).toBe("BAD_AMOUNT")
    const first = await openShift("leyla", "200")
    expect(first.status, first.text).toBe(201)
    expect(first.body.data).toMatchObject({ already: false, shift: { number: 1, openingCash: 200, currency: "AZN", openedByName: "leyla", closedAt: null } })
    // A second press, and two at once: the same shift.
    const again = await Promise.all([openShift("leyla", "999"), openShift("leyla", "999")])
    expect(again.map((answer) => answer.status)).toEqual([200, 200])
    expect(again.map((answer) => answer.body.data.shift.id)).toEqual([first.body.data.shift.id, first.body.data.shift.id])
    expect((await openShift("aysel", "50,50")).body.data.shift).toMatchObject({ number: 2, openingCash: 50.5 })
    // Another company counts its own shifts.
    expect((await openShift("leyla", 0, OTHER)).body.data.shift).toMatchObject({ number: 1, openingCash: 0 })
    // The database holds it too: a second open shift of the same cashier is refused whoever writes it.
    await expect(bypass(() => prisma.posShift.create({
      data: { organizationId: ORG, number: 99, currency: "AZN", openedById: `leyla-${ORG}`, openedByName: "leyla", openingCash: 0 },
    }))).rejects.toThrow()
  })

  it("shows the till only goods that can be sold at it, and finds them by name, article and barcode", async () => {
    as("leyla")
    const all = await call(routes.catalog.GET(req("/catalog")))
    expect(all.status, all.text).toBe(200)
    expect(all.body.data.items.map((item: { name: string }) => item.name)).toEqual(["Dəftər A5", "Ofis kağızı A4", "Pendir", "Printer kartrici", "Qəhvə 250 q"])
    expect(all.body.data).toMatchObject({ total: 5, sellable: 5 })
    expect(all.body.data.items.find((item: { name: string }) => item.name === "Pendir")).toMatchObject({ price: 14, unit: "kq", barcodes: [] })
    const named = async (q: string) => (await call(routes.catalog.GET(req(`/catalog?q=${encodeURIComponent(q)}`)))).body.data.items.map((item: { name: string }) => item.name)
    expect(await named("qəhvə")).toEqual(["Qəhvə 250 q"])
    expect(await named("ok-a4")).toEqual(["Ofis kağızı A4"])
    expect(await named("abunə")).toEqual([])
    // An underscore is a character, not «any character».
    expect(await named("_")).toEqual([])

    const give = (person: string, slug: string, code: unknown, orgId = ORG) => {
      as(person, orgId)
      return call(routes.barcodes.POST(req("/barcodes", "POST", { productId: product(slug, orgId), code })))
    }
    expect((await give("nigar", "paper", "4760000000017")).status).toBe(403)
    expect((await give("leyla", "paper", "12")).body.code).toBe("BAD_BARCODE")
    expect((await give("leyla", "paper", "4760 0000")).body.code).toBe("BAD_BARCODE")
    const kept = await give("leyla", "paper", "4760000000017")
    expect(kept.status, kept.text).toBe(200)
    expect(kept.body.data.item).toMatchObject({ id: product("paper"), barcodes: ["4760000000017"] })
    // The same press again changes nothing; a second code of the same product is kept beside the first.
    expect((await give("leyla", "paper", "4760000000017")).status).toBe(200)
    expect((await give("leyla", "paper", "PAPER-A4")).body.data.item.barcodes).toEqual(["4760000000017", "PAPER-A4"])
    // One code — one product: another product is refused, by the name of the one that has it.
    const taken = await give("leyla", "coffee", "4760000000017")
    expect(taken.status).toBe(409)
    expect(taken.body).toMatchObject({ code: "BARCODE_TAKEN", productName: "Ofis kağızı A4" })
    expect((await give("leyla", "paper", "4760000000017", OTHER)).status).toBe(200)

    as("leyla")
    const scanned = await call(routes.catalog.GET(req("/catalog?barcode=4760000000017")))
    expect(scanned.body.data.item).toMatchObject({ id: product("paper"), name: "Ofis kağızı A4", price: 8.5 })
    expect((await call(routes.catalog.GET(req("/catalog?barcode=0000000000000")))).body.code).toBe("UNKNOWN_BARCODE")
    expect(await named("47600")).toEqual(["Ofis kağızı A4"])
    // The other company's scan finds its own product, never this one's.
    as("leyla", OTHER)
    expect((await call(routes.catalog.GET(req("/catalog?barcode=4760000000017")))).body.data.item.id).toBe(product("paper", OTHER))
    expect((await call(routes.catalog.GET(req("/catalog?barcode=PAPER-A4")))).status).toBe(404)
  })

  let firstSale = ""

  it("counts the receipt's money from the catalog: VAT inside, the change, one receipt per press", async () => {
    as("leyla")
    const requestKey = nextKey()
    const body = {
      requestKey,
      // Whatever the screen says a thing costs, the catalog's price is the price.
      lines: [{ productId: product("paper"), quantity: 2, price: 0.01, total: 0.02 }, { productId: product("coffee"), quantity: 1 }, { productId: product("notebook"), quantity: 3 }, { productId: product("cartridge"), quantity: 1 }],
      payment: { method: "cash", cashGiven: "100" },
      total: 1,
    }
    const sold = await call(routes.sales.POST(req("/sales", "POST", body)))
    expect(sold.status, sold.text).toBe(201)
    const receipt = sold.body.data.receipt
    firstSale = receipt.id
    expect(receipt).toMatchObject({
      number: 1, kind: "sale", shiftNumber: 1, currency: "AZN", total: 75.1, vatPct: 18, vatAmount: 11.46,
      cashAmount: 75.1, cardAmount: 0, cashGiven: 100, change: 24.9, cashierName: "leyla", returned: 0, contactId: null,
    })
    expect(receipt.lines).toEqual([
      { productId: product("paper"), name: "Ofis kağızı A4", unit: null, price: 8.5, quantity: 2, total: 17 },
      { productId: product("coffee"), name: "Qəhvə 250 q", unit: null, price: 12.9, quantity: 1, total: 12.9 },
      { productId: product("notebook"), name: "Dəftər A5", unit: null, price: 2.4, quantity: 3, total: 7.2 },
      { productId: product("cartridge"), name: "Printer kartrici", unit: null, price: 38, quantity: 1, total: 38 },
    ])
    // The same press again, and two at once: the same receipt, one row.
    const repeats = await Promise.all([call(routes.sales.POST(req("/sales", "POST", body))), call(routes.sales.POST(req("/sales", "POST", body)))])
    expect(repeats.map((answer) => [answer.status, answer.body.data.repeated, answer.body.data.receipt.id])).toEqual([[200, true, firstSale], [200, true, firstSale]])
    expect(await bypass(() => prisma.posSale.count({ where: { organizationId: ORG } }))).toBe(1)

    // A weighed line, the card, and a split between the two.
    const weighed = await sell("leyla", [["cheese", 0.35]], { method: "card" })
    expect(weighed.body.data.receipt).toMatchObject({ number: 2, total: 4.9, cashAmount: 0, cardAmount: 4.9, cashGiven: null, change: 0, vatAmount: 0.75 })
    const split = await sell("leyla", [["cartridge", 1], ["coffee", 1]], { method: "split", cardPart: "30", cashGiven: "25" })
    expect(split.body.data.receipt).toMatchObject({ number: 3, total: 50.9, cardAmount: 30, cashAmount: 20.9, cashGiven: 25, change: 4.1 })

    // What stops a sale stops all of it.
    const before = await bypass(() => prisma.posSale.count())
    expect((await sell("leyla", [["paper", 1]], { method: "cash", cashGiven: "5" })).body.code).toBe("PAYMENT_CASH_SHORT")
    expect((await sell("leyla", [["paper", 1]], { method: "split", cardPart: "8,50" })).body.code).toBe("PAYMENT_SPLIT_WHOLE")
    expect((await sell("leyla", [["paper", 1]], { method: "barter" })).body.code).toBe("PAYMENT_BAD_METHOD")
    expect((await sell("leyla", [], { method: "cash" })).body.code).toBe("CART_EMPTY")
    expect((await sell("leyla", [["paper", 0]], { method: "cash" })).body.code).toBe("CART_BAD_QUANTITY")
    expect((await sell("leyla", [["paper", 1.2345]], { method: "cash" })).body.code).toBe("CART_BAD_QUANTITY")
    for (const slug of ["subscription", "retired", "bespoke", "free"]) {
      const refused = await sell("leyla", [["paper", 1], [slug, 1]], { method: "cash" })
      expect([refused.status, refused.body.code, refused.body.productId], slug).toEqual([409, "CART_UNKNOWN_PRODUCT", product(slug)])
    }
    as("leyla")
    expect((await call(routes.sales.POST(req("/sales", "POST", { requestKey: "x", lines: [{ productId: product("paper"), quantity: 1 }], payment: { method: "cash" } })))).body.code).toBe("BAD_REQUEST_KEY")
    // A manager without an open shift sells nothing; a viewer never.
    expect((await sell("rauf", [["paper", 1]])).body.code).toBe("NO_OPEN_SHIFT")
    expect((await sell("nigar", [["paper", 1]])).status).toBe(403)
    expect(await bypass(() => prisma.posSale.count())).toBe(before)

    // Two cashiers at once: each receipt its own number, none skipped.
    const both = await Promise.all([sell("leyla", [["notebook", 1]]), sell("leyla", [["notebook", 2]]), sell("leyla", [["notebook", 3]])])
    expect(both.map((answer) => answer.status)).toEqual([201, 201, 201])
    expect(both.map((answer) => answer.body.data.receipt.number).sort()).toEqual([4, 5, 6])
  })

  it("keeps a receipt as it was rung up, whoever writes to the table", async () => {
    await expect(bypass(() => prisma.posSale.update({ where: { id: firstSale }, data: { total: 1, cashAmount: 1 } }))).rejects.toThrow(/not rewritten/)
    await expect(bypass(() => prisma.posSale.update({ where: { id: firstSale }, data: { lines: [{ productId: "x", name: "x", unit: null, price: 1, quantity: 1, total: 1 }] } }))).rejects.toThrow(/not rewritten/)
    await expect(bypass(() => prisma.posSale.delete({ where: { id: firstSale } }))).rejects.toThrow(/not deleted/)
    // Paid whole, or not written at all.
    const row = (over: Record<string, unknown>) => bypass(() => prisma.posSale.create({
      data: {
        organizationId: ORG, shiftId: "s", number: 900 + ++key, kind: "sale", lines: [{ productId: "x" }], currency: "AZN", total: 10, vatPct: 18, vatAmount: 1.53,
        cashAmount: 10, cardAmount: 0, cashierId: "c", cashierName: "c", requestKey: nextKey(), ...over,
      },
    }))
    await expect(row({ cashAmount: 4 })).rejects.toThrow()
    await expect(row({ cashAmount: 12, cardAmount: -2 })).rejects.toThrow()
    await expect(row({ kind: "gift" })).rejects.toThrow()
    await expect(row({ kind: "refund" })).rejects.toThrow()
    await expect(row({ refundOfId: firstSale })).rejects.toThrow()
    await expect(row({ lines: [] })).rejects.toThrow()
    await expect(row({ cashGiven: 5 })).rejects.toThrow()
    await expect(bypass(() => prisma.posBarcode.create({ data: { organizationId: ORG, code: "a b", productId: product("paper") } }))).rejects.toThrow()
  })

  it("takes a return by the receipt: its own receipt, never more than is left, back the way the money came", async () => {
    // Without a reason nothing is returned.
    expect((await giveBack("leyla", firstSale, { reason: " " })).body.code).toBe("REASON_REQUIRED")
    const part = await giveBack("leyla", firstSale, { reason: "Dəftər cırıqdır", lines: [{ productId: product("notebook"), quantity: 1 }] })
    expect(part.status, part.text).toBe(201)
    expect(part.body.data.receipt).toMatchObject({
      number: 7, kind: "refund", refundOfId: firstSale, refundOfNumber: 1, shiftNumber: 1, total: 2.4, cashAmount: 2.4, cardAmount: 0, vatAmount: 0.37, reason: "Dəftər cırıqdır",
      lines: [{ productId: product("notebook"), quantity: 1, total: 2.4 }],
    })
    // More than is left of a line, a thing the receipt never had, nothing at all.
    expect((await giveBack("leyla", firstSale, { reason: "Səhv", lines: [{ productId: product("notebook"), quantity: 3 }] })).body.code).toBe("RETURN_MORE_THAN_SOLD")
    expect((await giveBack("leyla", firstSale, { reason: "Səhv", lines: [{ productId: product("cheese"), quantity: 1 }] })).body.code).toBe("RETURN_NOT_ON_RECEIPT")
    expect((await giveBack("leyla", firstSale, { reason: "Səhv", lines: [] })).body.code).toBe("RETURN_EMPTY")
    // Another cashier's shift is not this receipt's; a viewer returns nothing; a manager needs a drawer of his own.
    expect((await giveBack("aysel", firstSale, { reason: "Müştəri qaytardı" })).body.code).toBe("NOT_YOUR_SHIFT")
    expect((await giveBack("nigar", firstSale, { reason: "Müştəri qaytardı" })).status).toBe(403)
    expect((await giveBack("rauf", firstSale, { reason: "Müştəri qaytardı" })).body.code).toBe("NO_OPEN_SHIFT")

    as("leyla")
    const read = await call(routes.sale.GET(req(`/sales/${firstSale}`), ctx({ id: firstSale })))
    expect(read.body.data.receipt).toMatchObject({ number: 1, returned: 2.4 })
    // Everything that is left: the rest of the money to the qəpik.
    const rest = await giveBack("leyla", firstSale, { reason: "Müştəri fikrini dəyişdi" })
    expect(rest.status, rest.text).toBe(201)
    expect(rest.body.data.receipt).toMatchObject({ number: 8, total: 72.7, cashAmount: 72.7 })
    expect(rest.body.data.receipt.lines.map((line: { productId: string; quantity: number }) => [line.productId, line.quantity])).toEqual([
      [product("paper"), 2], [product("coffee"), 1], [product("notebook"), 2], [product("cartridge"), 1],
    ])
    expect((await giveBack("leyla", firstSale, { reason: "Yenə" })).body.code).toBe("RETURN_EMPTY")
    // A return is not returned.
    expect((await giveBack("leyla", rest.body.data.receipt.id, { reason: "Geri" })).body.code).toBe("NOT_A_SALE")
    expect((await giveBack("leyla", "no-such-receipt", { reason: "Geri" })).status).toBe(404)

    // Paid 30 by card and 20,90 in cash: a return of 38 gives the cash back first, the rest to the card.
    as("leyla")
    const shift = await call(routes.shift.GET(req("/shift")))
    const split = shift.body.data.receipts.find((row: { number: number }) => row.number === 3)
    const manager = await openShift("rauf", "0")
    expect(manager.body.data.shift.number).toBe(3)
    const byManager = await giveBack("rauf", split.id, { reason: "Kartric işləmir", lines: [{ productId: product("cartridge"), quantity: 1 }] })
    expect(byManager.status, byManager.text).toBe(201)
    // The money left the manager's drawer, so the return is in the manager's shift.
    expect(byManager.body.data.receipt).toMatchObject({ kind: "refund", total: 38, cashAmount: 20.9, cardAmount: 17.1, shiftNumber: 3, cashierName: "rauf" })
    const tail = await giveBack("rauf", split.id, { reason: "Qəhvə də" })
    expect(tail.body.data.receipt).toMatchObject({ total: 12.9, cashAmount: 0, cardAmount: 12.9 })
  })

  it("says what the drawer should hold, and closes the shift with the count beside it", async () => {
    as("leyla")
    const open = await call(routes.shift.GET(req("/shift")))
    expect(open.status, open.text).toBe(200)
    // Sales: 75,10 + 4,90 + 50,90 + 2,40 + 4,80 + 7,20 = 145,30; cash: all but the card's 4,90 and 30.
    expect(open.body.data.figures).toMatchObject({
      receipts: 6, returns: 2, sales: 145.3, cash: 110.4, card: 34.9, cashReceipts: 5, cardReceipts: 2, cashReturns: 75.1, cardReturns: 0, expectedCash: 235.3,
    })
    expect(open.body.data.receipts.map((row: { number: number }) => row.number)).toEqual([8, 7, 6, 5, 4, 3, 2, 1])
    // Another cashier's shift is not opened by its id; the manager opens any.
    as("aysel")
    expect((await call(routes.shift.GET(req(`/shift?id=${open.body.data.shift.id}`)))).status).toBe(404)
    as("rauf")
    expect((await call(routes.shift.GET(req(`/shift?id=${open.body.data.shift.id}`)))).body.data.figures.sales).toBe(145.3)
    as("aysel")
    expect((await call(routes.sale.GET(req(`/sales/${firstSale}`), ctx({ id: firstSale })))).status).toBe(404)

    const close = (person: string, body: unknown) => {
      as(person)
      return call(routes.close.POST(req("/shift/close", "POST", body)))
    }
    expect((await close("leyla", { countedCash: "çox" })).body.code).toBe("BAD_AMOUNT")
    expect((await close("nigar", { countedCash: "1" })).status).toBe(403)
    const closed = await close("leyla", { countedCash: "230,30", note: "5 manat çatışmır" })
    expect(closed.status, closed.text).toBe(200)
    expect(closed.body.data.shift).toMatchObject({ number: 1, expectedCash: 235.3, countedCash: 230.3, closeNote: "5 manat çatışmır", closedByName: "leyla" })
    expect(closed.body.data.shift.closedAt).toBeTruthy()
    expect((await close("leyla", { countedCash: "0" })).body.code).toBe("NO_OPEN_SHIFT")
    expect((await sell("leyla", [["paper", 1]])).body.code).toBe("NO_OPEN_SHIFT")
    // Half a close is not a close.
    await expect(bypass(() => prisma.posShift.update({ where: { id: closed.body.data.shift.id }, data: { countedCash: null } }))).rejects.toThrow()

    // The next shift is the next number; the cashier sees her own shifts, the manager everybody's.
    expect((await openShift("leyla", "230,30")).body.data.shift.number).toBe(4)
    as("leyla")
    const mine = await call(routes.shifts.GET(req("/shifts")))
    expect(mine.body.data).toMatchObject({ everybody: false })
    expect(mine.body.data.shifts.map((row: { number: number }) => row.number)).toEqual([4, 1])
    expect(mine.body.data.shifts[1]).toMatchObject({ countedCash: 230.3, expectedCash: 235.3, figures: { sales: 145.3 } })
    as("rauf")
    expect((await call(routes.shifts.GET(req("/shifts")))).body.data.shifts.map((row: { number: number }) => row.number)).toEqual([4, 3, 2, 1])
  })

  it("gives the customer points by the loyalty till's rules, and takes them back with a whole return", async () => {
    // A customer of another company, and a customer where there is no programme, stand on no receipt.
    const stranger = await sell("leyla", [["paper", 1]], { method: "cash" }, { contactId: "contact-other" })
    expect([stranger.status, stranger.body.code]).toEqual([404, "UNKNOWN_CUSTOMER"])
    const noProgramme = await sell("leyla", [["paper", 1]], { method: "cash" }, { contactId: "contact-other" }, OTHER)
    expect([noProgramme.status, noProgramme.body.code]).toEqual([403, "LOYALTY_OFF"])
    expect(await bypass(() => prisma.posSale.count({ where: { contactId: { not: null } } }))).toBe(0)

    const sold = await sell("leyla", [["paper", 2], ["coffee", 1], ["notebook", 3], ["cartridge", 1]], { method: "card" }, { contactId: "contact-leyla" })
    expect(sold.status, sold.text).toBe(201)
    expect(sold.body.data.receipt).toMatchObject({ total: 75.1, contactId: "contact-leyla", customerName: "Leyla Həsənova", pointsEarned: 75 })
    expect(sold.body.data.points).toEqual({ earned: 75, balance: 75 })
    const account = await bypass(() => prisma.loyaltyAccount.findFirst({ where: { organizationId: ORG, contactId: "contact-leyla" }, select: { points: true } }))
    expect(account.points).toBe(75)
    // The loyalty till wrote the purchase once, under the receipt's own key.
    const purchases = await bypass(() => prisma.loyaltyTillPurchase.findMany({ where: { organizationId: ORG }, select: { requestKey: true, pointsEarned: true } }))
    expect(purchases).toEqual([{ requestKey: `pos:${sold.body.data.receipt.id}`, pointsEarned: 75 }])

    // A part of it back leaves the points; the rest of it takes them back.
    const part = await giveBack("leyla", sold.body.data.receipt.id, { reason: "Kağız artıqdır", lines: [{ productId: product("paper"), quantity: 1 }] })
    expect(part.body.data).toMatchObject({ points: null, receipt: { total: 8.5, cashAmount: 0, cardAmount: 8.5, customerName: "Leyla Həsənova" } })
    const whole = await giveBack("leyla", sold.body.data.receipt.id, { reason: "Hamısını qaytarır" })
    expect(whole.status, whole.text).toBe(201)
    expect(whole.body.data.points).toBe("taken_back")
    const after = await bypass(() => prisma.loyaltyAccount.findFirst({ where: { organizationId: ORG, contactId: "contact-leyla" }, select: { points: true } }))
    expect(after.points).toBe(0)
  })

  it("shows another company none of it", async () => {
    as("admin", OTHER)
    expect((await call(routes.sale.GET(req(`/sales/${firstSale}`), ctx({ id: firstSale })))).status).toBe(404)
    expect((await call(routes.shifts.GET(req("/shifts")))).body.data.shifts.map((row: { number: number }) => row.number)).toEqual([1])
    await openShift("admin", "0", OTHER)
    as("admin", OTHER)
    const foreign = await call(routes.refund.POST(req(`/sales/${firstSale}/refund`, "POST", { requestKey: nextKey(), reason: "Özgə çek" }), ctx({ id: firstSale })))
    expect(foreign.status).toBe(404)
    // A product of the first company is not a product of the second.
    as("admin", OTHER)
    const cross = await call(routes.sales.POST(req("/sales", "POST", { requestKey: nextKey(), lines: [{ productId: product("paper", ORG), quantity: 1 }], payment: { method: "cash" } })))
    expect(cross.body.code).toBe("CART_UNKNOWN_PRODUCT")
    // The policy itself, with no route in the way.
    const seen = await rls.runWithTenant(OTHER, async () => ({
      sales: await prisma.posSale.count(), shifts: await prisma.posShift.count(), barcodes: await prisma.posBarcode.count(),
    }))
    expect(seen).toEqual({ sales: 0, shifts: 2, barcodes: 1 })
    const none = await rls.runWithTenant("org-nobody", async () => ({ sales: await prisma.posSale.count(), shifts: await prisma.posShift.count(), barcodes: await prisma.posBarcode.count() }))
    expect(none).toEqual({ sales: 0, shifts: 0, barcodes: 0 })
  })
})

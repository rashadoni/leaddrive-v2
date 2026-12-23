/**
 * «Продукты и услуги» and a quote in blocks on a real Postgres, connected as an application role without BYPASSRLS,
 * the tables under the standard tenant policy and the migration's CHECKs — the real product, quote and PDF routes,
 * only the browser session stubbed (owner 2026-12-05, mockup «Продукты и КП с подпиской», «Давай»).
 *
 *  - A product whose price depends on the quantity is saved with its steps, and its one-unit price is the first
 *    step whatever the request carried; without steps it is refused and nothing is written.
 *  - «По договорённости» has no price, no steps, and stands outside a quote's totals; a rename leaves the steps alone.
 *  - A quote of a monthly subscription, a one-time setup and an optional line «by agreement» is written in blocks:
 *    the stepped line costs what its quantity reached, not what the request said; «by agreement» is counted nowhere;
 *    the quote's total is the one-time part plus the subscription over its term, with the VAT on top.
 *  - Changing the quantity moves the line to the next step; a quote of the old shape computes as it always did.
 *  - Whoever builds quotes reads the catalog (the salesperson's product search); changing it stays the
 *    administrator's; a role that sells nothing does not see prices.
 *  - The PDF route prints the quote it was given; another organization sees neither the product nor the quote, and
 *    cannot put this organization's product into its own quote.
 *  - An accepted quote hands its contract the price protocol (Əlavə №1) in the contract's two sections — the
 *    subscription «monthly», the setup «one-time», «by agreement» left out, discounts inside the prices — and the
 *    contract's last day from the term. Once the protocol is signed and the contract is in force, the monthly job
 *    makes nothing inside the free trial, one draft invoice of the subscription after it, and no second one.
 *  - A quote without a number gets the next `KP-<year>-NNN`; the customer's «yes» is one step from the draft, with what
 *    is on the screen; the contract it makes is numbered as the wizard numbers (`<year>-NNN`), named after what was
 *    sold and to whom, finds its counterparty by the quote's customer name, and the quote links it for good.
 *  - A deal's amount from its lines counts a monthly product over twelve months, as a quote does.
 *  - The database itself refuses what the routes never write: steps missing from a stepped product, a price on a
 *    line «by agreement», a term of zero months.
 *  - The optional block takes a discount as the others do (owner 2026-12-07, his first quote): saved, shown on the
 *    customer's page as each option's price before and after it, copied into a new version; «by agreement» gets
 *    none; no total of the quote moves, and the contract an accepted quote makes still takes no option.
 *
 * Set PRODUCT_OFFER_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   PRODUCT_OFFER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Product offer and quote blocks
 * database gate»), where `PRODUCT_OFFER_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.PRODUCT_OFFER_TEST_DATABASE_URL
if (!adminUrl && process.env.PRODUCT_OFFER_DB_GATE === "required") {
  throw new Error("PRODUCT_OFFER_TEST_DATABASE_URL is required by the product offer and quote blocks database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.PRODUCT_OFFER_TEST_DATABASE_URL
  if (!admin) return null
  const name = `product_offer_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "product-offer-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  // The role's right to the route is checked as the real requireAuth does it: by the permission table.
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  const forbidden = () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async (_req: unknown, scope?: string, action?: string) => {
      if (!browser.current) return unauthorized()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (scope && action && !checkPermission(browser.current.role as any, scope, action as any)) return forbidden()
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270120090000_product_offer_quote_blocks"
const OPTIONAL_DISCOUNT_MIGRATION = "20270128090000_quote_optional_discount"
const RLS_TABLES = ["products", "quotes", "audit_logs"]

const ORG = "org-offer"
const OTHER = "org-offer-other"
const ADMIN = "user-offer-admin"
const MANAGER = "user-offer-manager"
const SELLER = "user-offer-seller"
const DESK = "user-offer-desk"
const OUTSIDER = "user-offer-outsider"
const ROLE_OF: Record<string, string> = { [ADMIN]: "admin", [MANAGER]: "manager", [SELLER]: "sales", [DESK]: "ticketing", [OUTSIDER]: "admin" }
const CAMERA_STEPS = [
  { from: 1, price: 25 },
  { from: 6, price: 20 },
  { from: 21, price: 15 },
]

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "product-offer-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}
/** The migrations' own `ADD CONSTRAINT` statements, as written: `db push` makes the columns and knows no CHECK. */
function migrationChecks(migration = MIGRATION, expected = 3): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const statements = text.split(";").map((statement) => statement.trim()).filter((statement) => /ADD CONSTRAINT/.test(statement))
  if (statements.length !== expected) throw new Error(`expected ${migration}'s ${expected} ADD CONSTRAINT statements, found ${statements.length}`)
  return statements
}

;(scratch ? describe : describe.skip)("products that say how they are sold, and a quote in blocks, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let products!: typeof import("@/app/api/v1/products/route")
  let product!: typeof import("@/app/api/v1/products/[id]/route")
  let quotes!: typeof import("@/app/api/v1/quotes/route")
  let quote!: typeof import("@/app/api/v1/quotes/[id]/route")
  let pdf!: typeof import("@/app/api/v1/quotes/[id]/pdf/route")
  let dealLines!: typeof import("@/app/api/v1/deals/[id]/line-items/route")
  let billing!: typeof import("@/lib/clm/contract-billing")
  let versions!: typeof import("@/app/api/v1/quotes/[id]/versions/route")
  let clientLink!: typeof import("@/lib/cpq/client-link")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string) => {
    browser.current = { orgId, userId, role: ROLE_OF[userId], email: `${userId}@offer.test`, name: userId, principalType: "session" }
  }
  const request = (url: string, method: string, body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) })
  const params = (id: string) => ({ params: Promise.resolve({ id }) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const answer = async (res: Response): Promise<{ status: number; body: any }> => ({ status: res.status, body: await res.json() })
  const createProduct = async (body: unknown) => answer(await products.POST(request("/api/v1/products", "POST", body), undefined as never))
  const changeProduct = async (id: string, body: unknown) => answer(await product.PUT(request(`/api/v1/products/${id}`, "PUT", body), params(id)))
  const createQuote = async (body: unknown) => answer(await quotes.POST(request("/api/v1/quotes", "POST", body), undefined as never))
  const changeQuote = async (id: string, body: unknown) => answer(await quote.PATCH(request(`/api/v1/quotes/${id}`, "PATCH", body), params(id)))
  /** `work` with the routes' clock held at `moment`: what a route stamps by its own clock is then a moment the test knows. */
  const heldAt = async <T>(moment: Date, work: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ["Date"], now: moment })
    try {
      return await work()
    } finally {
      vi.useRealTimers()
    }
  }
  /** A quote's lines as the table holds them, numbers as numbers. */
  const storedLines = async (quoteId: string) =>
    (
      await bypass(() => prisma.quoteLineItem.findMany({ where: { quoteId }, orderBy: { sortOrder: "asc" } }))
    ).map((line: Record<string, unknown>) => ({
      name: line.productName,
      block: line.billingPeriod,
      unit: line.unit,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      lineTotal: Number(line.lineTotal),
      optional: line.optional,
      priceOnRequest: line.priceOnRequest,
    }))
  const storedQuote = async (id: string) => {
    const row = await bypass(() => prisma.quote.findUnique({ where: { id } }))
    return { subtotal: Number(row.subtotal), total: Number(row.totalAmount), vatPct: row.vatPct === null ? null : Number(row.vatPct), termMonths: row.termMonths, trialDays: row.trialDays }
  }

  let cameraId = ""
  let setupId = ""
  let integrationId = ""
  let quoteId = ""

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'product-offer-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...[...migrationChecks(), ...migrationChecks(OPTIONAL_DISCOUNT_MIGRATION, 1)].map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    products = await import("@/app/api/v1/products/route")
    product = await import("@/app/api/v1/products/[id]/route")
    quotes = await import("@/app/api/v1/quotes/route")
    quote = await import("@/app/api/v1/quotes/[id]/route")
    pdf = await import("@/app/api/v1/quotes/[id]/pdf/route")
    dealLines = await import("@/app/api/v1/deals/[id]/line-items/route")
    billing = await import("@/lib/clm/contract-billing")
    versions = await import("@/app/api/v1/quotes/[id]/versions/route")
    clientLink = await import("@/lib/cpq/client-link")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Nümunə Analitika", slug: ORG, modules: { crm: true, sales: true } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər şirkət", slug: OTHER, modules: { crm: true, sales: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "a@offer.test", name: "Rəhbər", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@offer.test", name: "Aytən Quliyeva", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: SELLER, organizationId: ORG, email: "s@offer.test", name: "Satıcı", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: DESK, organizationId: ORG, email: "d@offer.test", name: "Dəstək", passwordHash: "x", role: "ticketing" } })
      await prisma.user.create({ data: { id: OUTSIDER, organizationId: OTHER, email: "o@offer.test", name: "Digər", passwordHash: "x", role: "admin" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("a stepped product is saved with its steps, and one unit costs the first step whatever the request said", async () => {
    as(ORG, ADMIN)
    const { status, body } = await createProduct({
      name: "Müştəri analitikası — abunə",
      currency: "AZN",
      price: 999, // the form would never send this; the route must not keep it
      billingPeriod: "month",
      unit: "kamera",
      priceMode: "tiered",
      priceTiers: [CAMERA_STEPS[2], CAMERA_STEPS[0], CAMERA_STEPS[1]],
    })
    expect(status).toBe(201)
    cameraId = body.data.id
    const row = await bypass(() => prisma.product.findUnique({ where: { id: cameraId } }))
    expect({ price: Number(row.price), mode: row.priceMode, steps: row.priceTiers, period: row.billingPeriod, unit: row.unit, type: row.productType }).toEqual({
      price: 25,
      mode: "tiered",
      steps: CAMERA_STEPS,
      period: "month",
      unit: "kamera",
      type: "subscription",
    })
  })

  it("a stepped product without steps is refused by name, and nothing is written", async () => {
    as(ORG, ADMIN)
    const before = await bypass(() => prisma.product.count())
    const { status, body } = await createProduct({ name: "Pilləsiz", currency: "AZN", priceMode: "tiered", billingPeriod: "month" })
    expect(status).toBe(400)
    expect(body.error).toBe("TIERS_EMPTY")
    expect(await bypass(() => prisma.product.count())).toBe(before)
  })

  it("«by agreement» keeps no price and no steps and is an option; a rename leaves a stepped product's steps alone", async () => {
    as(ORG, ADMIN)
    const setup = await createProduct({ name: "Quraşdırma və sazlama", currency: "AZN", price: 150, billingPeriod: "once", unit: "filial" })
    expect(setup.status).toBe(201)
    setupId = setup.body.data.id

    const integration = await createProduct({ name: "1C inteqrasiyası", currency: "AZN", price: 500, billingPeriod: "once", priceMode: "tiered", priceTiers: [{ from: 1, price: 500 }] })
    integrationId = integration.body.data.id
    const turned = await changeProduct(integrationId, { priceMode: "on_request" })
    expect(turned.status).toBe(200)
    const row = await bypass(() => prisma.product.findUnique({ where: { id: integrationId } }))
    expect({ price: Number(row.price), mode: row.priceMode, steps: row.priceTiers, optional: row.optionalInQuote }).toEqual({ price: 0, mode: "on_request", steps: null, optional: true })

    expect((await changeProduct(cameraId, { name: "Müştəri analitikası" })).status).toBe(200)
    const camera = await bypass(() => prisma.product.findUnique({ where: { id: cameraId } }))
    expect({ name: camera.name, price: Number(camera.price), steps: camera.priceTiers }).toEqual({ name: "Müştəri analitikası", price: 25, steps: CAMERA_STEPS })
  })

  it("whoever builds quotes reads the catalog; changing it stays the administrator's; a role that sells nothing does not see prices", async () => {
    const list = async () => answer(await products.GET(request("/api/v1/products?active=1&search=analitika&limit=20", "GET"), undefined as never))
    // the salesperson's quote editor loads the catalog with exactly this request
    as(ORG, SELLER)
    const sellers = await list()
    expect(sellers.status).toBe(200)
    expect(sellers.body.data.map((row: { id: string }) => row.id)).toEqual([cameraId])
    expect((await product.GET(request(`/api/v1/products/${cameraId}`, "GET"), params(cameraId))).status).toBe(200)
    expect((await changeProduct(cameraId, { price: 1, priceMode: "fixed" })).status).toBe(403)
    expect((await createProduct({ name: "Satıcının məhsulu", price: 1 })).status).toBe(403)

    as(ORG, MANAGER)
    expect((await list()).status).toBe(200)
    expect((await changeProduct(cameraId, { name: "Dəyişdi" })).status).toBe(403)

    // the ticket desk reads no quote, deal, contract or invoice — nothing that takes a line from the catalog
    as(ORG, DESK)
    expect((await list()).status).toBe(403)

    // and nothing a refused request carried was written
    const camera = await bypass(() => prisma.product.findUnique({ where: { id: cameraId } }))
    expect({ name: camera.name, mode: camera.priceMode, price: Number(camera.price) }).toEqual({ name: "Müştəri analitikası", mode: "tiered", price: 25 })
    expect(await bypass(() => prisma.product.count({ where: { name: "Satıcının məhsulu" } }))).toBe(0)
  })

  it("a quote stands in blocks: the step the quantity reached, «by agreement» outside every total, the term on top", async () => {
    as(ORG, SELLER)
    const { status, body } = await createQuote({
      quoteNumber: "Q-OFFER-1",
      currency: "AZN",
      customerName: "«Nümunə Market» MMC",
      vatPct: 18,
      termMonths: 12,
      trialDays: 14,
      lineItems: [
        // 8 cameras reach the «from 6» step — 20, not the 25 the request carries
        { productId: cameraId, productName: "Müştəri analitikası", productType: "subscription", quantity: 8, unitPrice: 25, billingPeriod: "month", unit: "kamera", priceTiers: CAMERA_STEPS },
        { productId: setupId, productName: "Quraşdırma və sazlama", productType: "service", quantity: 1, unitPrice: 150, billingPeriod: "once", unit: "filial" },
        // a price and a discount on a line «by agreement» are not kept
        { productId: integrationId, productName: "1C inteqrasiyası", quantity: 1, unitPrice: 500, lineDiscountPct: 10, billingPeriod: "once", priceOnRequest: true },
      ],
    })
    expect(status, JSON.stringify(body)).toBe(201)
    quoteId = body.quote.id
    expect(await storedLines(quoteId)).toEqual([
      { name: "Müştəri analitikası", block: "month", unit: "kamera", quantity: 8, unitPrice: 20, lineTotal: 160, optional: false, priceOnRequest: false },
      { name: "Quraşdırma və sazlama", block: "once", unit: "filial", quantity: 1, unitPrice: 150, lineTotal: 150, optional: false, priceOnRequest: false },
      { name: "1C inteqrasiyası", block: "once", unit: null, quantity: 1, unitPrice: 0, lineTotal: 0, optional: true, priceOnRequest: true },
    ])
    // once: 150 + 18 % = 177; a month: 160 + 18 % = 188.80; twelve months: 177 + 188.80 × 12
    expect(await storedQuote(quoteId)).toEqual({ subtotal: 310, total: 2442.6, vatPct: 18, termMonths: 12, trialDays: 14 })

    // The sum over the term is not the customer's unless the seller ticks it (owner 2026-12-11).
    const shown = async () => (await bypass(() => prisma.quote.findUnique({ where: { id: quoteId } }))).showTermTotal
    expect(await shown()).toBe(false)
    expect((await changeQuote(quoteId, { showTermTotal: true })).status).toBe(200)
    expect(await shown()).toBe(true)
    expect((await changeQuote(quoteId, { showTermTotal: false })).status).toBe(200)
    expect(await shown()).toBe(false)
  })

  it("more cameras move the line to the next step, and a discount on the subscription is the subscription's alone", async () => {
    as(ORG, SELLER)
    const { status } = await changeQuote(quoteId, {
      monthlyDiscountPct: 10,
      lineItems: [
        { productId: cameraId, productName: "Müştəri analitikası", productType: "subscription", quantity: 21, unitPrice: 20, billingPeriod: "month", unit: "kamera", priceTiers: CAMERA_STEPS },
        { productId: setupId, productName: "Quraşdırma və sazlama", productType: "service", quantity: 1, unitPrice: 150, billingPeriod: "once", unit: "filial" },
      ],
    })
    expect(status).toBe(200)
    expect((await storedLines(quoteId))[0]).toMatchObject({ quantity: 21, unitPrice: 15, lineTotal: 315 })
    // a month: 315 − 10 % = 283.50, + 18 % = 334.53; once stays 177; twelve months: 177 + 334.53 × 12
    expect(await storedQuote(quoteId)).toMatchObject({ total: 4191.36, termMonths: 12 })

    // no term named: the quote is counted for its first twelve months, and the term stays empty
    expect((await changeQuote(quoteId, { termMonths: null })).status).toBe(200)
    expect(await storedQuote(quoteId)).toMatchObject({ total: 4191.36, termMonths: null })
  })

  it("a quote of the old shape — lines and one discount, nothing else — computes as it always did", async () => {
    as(ORG, MANAGER)
    const { status, body } = await createQuote({
      quoteNumber: "Q-OFFER-OLD",
      discountAmount: 50,
      lineItems: [
        { productName: "Lisenziya", quantity: 3, unitPrice: 100 },
        { productName: "Məsləhət", productType: "service", quantity: 2.5, unitPrice: 40, lineDiscountPct: 10 },
      ],
    })
    expect(status).toBe(201)
    // 300 + (100 − 10 %) = 390, − 50 = 340; no VAT, no term, nothing recurring
    expect(await storedQuote(body.quote.id)).toEqual({ subtotal: 390, total: 340, vatPct: null, termMonths: null, trialDays: null })
    expect((await storedLines(body.quote.id)).map((line: { block: string }) => line.block)).toEqual(["once", "once"])
  })

  it("the PDF route prints the quote in blocks, in the organization's own hands only", async () => {
    as(ORG, MANAGER)
    const res = await pdf.GET(request(`/api/v1/quotes/${quoteId}/pdf?lang=ru`, "GET"), params(quoteId))
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/pdf")
    const bytes = Buffer.from(await res.arrayBuffer())
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-")
    expect(bytes.length).toBeGreaterThan(10_000)

    as(OTHER, OUTSIDER)
    expect((await pdf.GET(request(`/api/v1/quotes/${quoteId}/pdf`, "GET"), params(quoteId))).status).toBe(404)
  })

  it("another organization sees neither the product nor the quote, and cannot sell this organization's product", async () => {
    as(OTHER, OUTSIDER)
    const list = await answer(await products.GET(request("/api/v1/products", "GET"), undefined as never))
    expect(list.body.data).toEqual([])
    expect((await product.GET(request(`/api/v1/products/${cameraId}`, "GET"), params(cameraId))).status).toBe(404)
    expect((await changeProduct(cameraId, { priceMode: "fixed", price: 1 })).status).toBe(404)
    expect((await quote.GET(request(`/api/v1/quotes/${quoteId}`, "GET"), params(quoteId))).status).toBe(404)
    const theirs = await createQuote({ quoteNumber: "Q-THEIRS", lineItems: [{ productId: cameraId, productName: "Kamera", quantity: 1, unitPrice: 1 }] })
    expect(theirs.status).toBe(400)
    // and the product is as its organization left it
    const camera = await bypass(() => prisma.product.findUnique({ where: { id: cameraId } }))
    expect({ mode: camera.priceMode, price: Number(camera.price) }).toEqual({ mode: "tiered", price: 25 })
  })

  it("an accepted quote gives its contract the price protocol in sections and the term; the monthly invoice waits for the trial's end", async () => {
    as(ORG, SELLER)
    // the quote as the earlier cases left it: 21 cameras at 15 a month with 10 % off, setup 150 once, VAT 18 %, 14 days free
    expect((await changeQuote(quoteId, { termMonths: 12 })).status).toBe(200)
    // The route stamps the contract with the day and the year of its own clock. Held while the route runs, that moment
    // is one the test knows; read a moment after instead, it was the next day whenever midnight UTC fell in between.
    const accepted = new Date()
    vi.useFakeTimers({ toFake: ["Date"], now: accepted })
    try {
      for (const status of ["sent", "viewed", "accepted"]) {
        const step = await changeQuote(quoteId, { status })
        expect(step.status, `${status}: ${JSON.stringify(step.body)}`).toBe(200)
      }
    } finally {
      vi.useRealTimers()
    }
    const contract = await bypass(() => prisma.contract.findFirst({ where: { organizationId: ORG, spawnedFromQuoteId: quoteId } }))
    expect(contract).not.toBeNull()
    // numbered as the contract wizard numbers, named after what was sold and to whom (owner 2026-12-05)
    expect(contract.contractNumber).toBe(`${accepted.getUTCFullYear()}-001`)
    expect(contract.title).toBe("Müştəri analitikası, Quraşdırma və sazlama — «Nümunə Market» MMC")
    const day = new Date(Date.UTC(accepted.getUTCFullYear(), accepted.getUTCMonth(), accepted.getUTCDate()))
    expect(contract.startDate.toISOString()).toBe(day.toISOString())
    const lastDay = new Date(Date.UTC(day.getUTCFullYear() + 1, day.getUTCMonth(), day.getUTCDate()) - 86_400_000)
    // (a 29 February start would end on 27 February; this test does not run on one often enough to special-case)
    if (!(day.getUTCMonth() === 1 && day.getUTCDate() === 29)) expect(contract.endDate.toISOString()).toBe(lastDay.toISOString())

    const docs = await bypass(() => prisma.contractDocument.findMany({ where: { contractId: contract.id }, include: { lines: { orderBy: { position: "asc" } } } }))
    expect(docs).toHaveLength(1)
    const protocol = docs[0]
    expect({ kind: protocol.kind, number: protocol.number, status: protocol.status, currency: protocol.currency, vatRate: Number(protocol.vatRate) }).toEqual({
      kind: "price_protocol",
      number: 1,
      status: "draft",
      currency: "AZN",
      vatRate: 0.18,
    })
    expect(protocol.lines.map((line: Record<string, unknown>) => [line.name, line.section, Number(line.quantity), Number(line.unitPrice), Number(line.amount)])).toEqual([
      // 21 × 15 = 315 − 10 % = 283.50 a month, inside the price
      ["Müştəri analitikası", "monthly", 21, 13.5, 283.5],
      ["Quraşdırma və sazlama", "one_time", 1, 150, 150],
    ])
    expect({ subtotal: Number(protocol.subtotal), total: Number(protocol.totalAmount) }).toEqual({ subtotal: 433.5, total: 511.53 })
    expect(protocol.billingDay).toBeGreaterThanOrEqual(1)
    expect(protocol.billingDay).toBeLessThanOrEqual(28)

    // signed and in force — as the contract card's «Signed on paper» leaves them
    await bypass(async () => {
      await prisma.contractDocument.update({ where: { id: protocol.id }, data: { status: "signed", signedAt: accepted } })
      await prisma.contract.update({ where: { id: contract.id }, data: { status: "active", signedAt: accepted } })
    })
    const invoices = () => bypass(() => prisma.invoice.findMany({ where: { organizationId: ORG, contractId: contract.id } }))
    const inTrial = new Date(day.getTime() + 7 * 86_400_000 + 12 * 3_600_000)
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, inTrial))).toBe(0)
    expect(await invoices()).toHaveLength(0)

    const trialEnd = new Date(day.getTime() + 14 * 86_400_000)
    const firstDay = trialEnd.getUTCDate() > 28 ? new Date(Date.UTC(trialEnd.getUTCFullYear(), trialEnd.getUTCMonth() + 1, 1)) : trialEnd
    const afterTrial = new Date(firstDay.getTime() + 12 * 3_600_000)
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, afterTrial))).toBe(1)
    const [invoice] = await invoices()
    // the subscription alone: 283.50 + 18 % VAT
    expect({ status: invoice.status, total: Number(invoice.totalAmount) }).toEqual({ status: "draft", total: 334.53 })
    expect(await bypass(() => billing.issueMonthlyContractInvoices(ORG, afterTrial))).toBe(0)
    expect(await invoices()).toHaveLength(1)
  })

  it("a quote without a number is numbered by the CRM; «yes» from the draft is one step; the contract finds its counterparty", async () => {
    const company = await bypass(() => prisma.company.create({ data: { organizationId: ORG, name: "Bakı Optika MMC" } }))
    as(ORG, SELLER)
    // The CRM numbers the two quotes and the contract by the year of its own clock, read on each of the three requests.
    // Held at one moment while they run, that year is one the test knows; read once at the top instead, it was last
    // year's whenever 1 January UTC began before any of the three.
    const made = new Date()
    const year = made.getUTCFullYear()
    // The contract takes the year's next number — the second, after the earlier case's contract, unless the year
    // turned between the two cases: then that one is last year's and this one is the year's first.
    const numbered = await bypass(() => prisma.contract.count({ where: { organizationId: ORG, contractNumber: { startsWith: `${year}-` } } }))
    const contractNumber = `${year}-${String(numbered + 1).padStart(3, "0")}`
    const first = await heldAt(made, () =>
      createQuote({ currency: "AZN", lineItems: [{ productId: setupId, productName: "Quraşdırma və sazlama", quantity: 1, unitPrice: 150, billingPeriod: "once" }] }),
    )
    const second = await heldAt(made, () => createQuote({ currency: "AZN" }))
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    expect([first.body.quote.quoteNumber, second.body.quote.quoteNumber]).toEqual([`KP-${year}-001`, `KP-${year}-002`])
    // a number typed by hand is the manager's: taken — refused, nothing renumbered
    expect((await createQuote({ quoteNumber: `KP-${year}-001` })).status).toBe(409)

    // the customer said yes to what is on the screen: the unsaved lines and name go with the step
    const id = first.body.quote.id
    const yes = await heldAt(made, () =>
      changeQuote(id, {
        status: "accepted",
        customerName: "bakı optika mmc",
        lineItems: [
          { productId: cameraId, productName: "Müştəri analitikası", quantity: 6, unitPrice: 25, billingPeriod: "month", unit: "kamera", priceTiers: CAMERA_STEPS },
          { productId: setupId, productName: "Quraşdırma və sazlama", quantity: 1, unitPrice: 150, billingPeriod: "once" },
        ],
      }),
    )
    expect(yes.status, JSON.stringify(yes.body)).toBe(200)
    expect(yes.body.spawnedContract.contractNumber).toBe(contractNumber)
    const contract = await bypass(() => prisma.contract.findFirst({ where: { organizationId: ORG, spawnedFromQuoteId: id } }))
    expect({ title: contract.title, companyId: contract.companyId }).toEqual({ title: "Müştəri analitikası, Quraşdırma və sazlama — bakı optika mmc", companyId: company.id })
    const lines = await bypass(() => prisma.contractDocumentLine.findMany({ where: { document: { contractId: contract.id } }, orderBy: { position: "asc" } }))
    expect(lines.map((line: { name: string; amount: unknown }) => [line.name, Number(line.amount)])).toEqual([["Müştəri analitikası", 120], ["Quraşdırma və sazlama", 150]])

    // the quote links its contract for good, not only in the answer to the step
    const read = await answer(await quote.GET(request(`/api/v1/quotes/${id}`, "GET"), params(id)))
    expect(read.body.quote.spawnedContract).toMatchObject({ id: contract.id, contractNumber })
    // a name that is two companies, or none, is nobody's: no counterparty is guessed
    await bypass(() => prisma.company.create({ data: { organizationId: ORG, name: "Bakı Optika MMC" } }))
    const twin = await changeQuote(second.body.quote.id, { status: "accepted", customerName: "Bakı Optika MMC" })
    expect(twin.status).toBe(200)
    const twinContract = await bypass(() => prisma.contract.findFirst({ where: { organizationId: ORG, spawnedFromQuoteId: second.body.quote.id } }))
    expect(twinContract.companyId).toBeNull()
  })

  it("a deal's amount counts a monthly product over twelve months and a one-time one once", async () => {
    as(ORG, MANAGER)
    const deal = await bypass(() => prisma.deal.create({ data: { organizationId: ORG, name: "Nümunə Market — analitika", currency: "AZN" } }))
    const put = async (lines: unknown[]) => answer(await dealLines.PUT(request(`/api/v1/deals/${deal.id}/line-items`, "PUT", { lines }), params(deal.id)))
    const saved = await put([
      { productId: cameraId, name: "Müştəri analitikası", quantity: 8, unitPrice: 20, discountPct: 0 },
      { productId: setupId, name: "Quraşdırma və sazlama", quantity: 1, unitPrice: 150, discountPct: 0 },
    ])
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    // 8 × 20 = 160 a month × 12 + 150 once
    expect(saved.body.data.total).toBe(2070)
    expect(saved.body.data.byPeriod).toEqual({ once: 150, month: 160, year: 0 })
    expect(saved.body.data.lines.map((line: { billingPeriod: string | null; unit: string | null; priceTiers: unknown }) => [line.billingPeriod, line.unit, line.priceTiers])).toEqual([
      ["month", "kamera", CAMERA_STEPS],
      ["once", "filial", null],
    ])
    const row = await bypass(() => prisma.deal.findUnique({ where: { id: deal.id } }))
    expect(Number(row.valueAmount)).toBe(2070)
  })

  it("the database refuses what no route writes", async () => {
    as(ORG, ADMIN)
    const refused = async (write: () => Promise<unknown>, constraint: string) => {
      const failure = await bypass(write).then(
        () => null,
        (error: unknown) => String(error),
      )
      expect(failure, constraint).not.toBeNull()
      expect(failure).toContain(constraint)
    }
    await refused(() => prisma.product.create({ data: { organizationId: ORG, name: "Pilləsiz", priceMode: "tiered" } }), "products_price_tiers_check")
    await refused(() => prisma.product.create({ data: { organizationId: ORG, name: "Həftəlik", billingPeriod: "week" } }), "products_billing_period_check")
    await refused(
      () => prisma.quoteLineItem.create({ data: { quoteId, productName: "Qiymətli razılaşma", unitPrice: "10", lineTotal: "10", optional: true, priceOnRequest: true } }),
      "quote_line_items_price_on_request_check",
    )
    await refused(() => prisma.quote.update({ where: { id: quoteId }, data: { termMonths: 0 } }), "quotes_term_months_check")
    await refused(() => prisma.quote.update({ where: { id: quoteId }, data: { vatPct: "101" } }), "quotes_vat_pct_check")
  })
  it("the optional block takes a discount: saved, on the customer's page per option, in a new version — and no total or contract moves", async () => {
    as(ORG, SELLER)
    // His first quote (2026-12-07): a monthly subscription, and as options 1C integration 250 and setup 30 × 150.
    const lineItems = [
      { productId: cameraId, productName: "Müştəri analitikası", productType: "subscription", quantity: 8, unitPrice: 20, billingPeriod: "month", unit: "kamera", priceTiers: CAMERA_STEPS },
      { productName: "1C inteqrasiyası", productType: "service", quantity: 1, unitPrice: 250, billingPeriod: "once", unit: "filial", optional: true },
      { productName: "İmplementasiya Visitor analytics", productType: "service", quantity: 30, unitPrice: 150, billingPeriod: "once", unit: "filial", optional: true },
      { productId: integrationId, productName: "Xüsusi hesabatlar", billingPeriod: "once", unitPrice: 0, priceOnRequest: true },
    ]
    const created = await createQuote({ quoteNumber: "Q-OFFER-OPT", currency: "AZN", customerName: "Fanumsec müştərisi", lineItems })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.quote.id as string
    const plain = await storedQuote(id)
    // 160 a month for twelve months; the options are in no total.
    expect(plain).toMatchObject({ subtotal: 160, total: 1920 })

    // A percent outside 0–100 is refused and nothing is written.
    expect((await changeQuote(id, { optionalDiscountPct: 101 })).status).toBe(400)
    const changed = await changeQuote(id, { optionalDiscountPct: 10 })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const row = await bypass(() => prisma.quote.findUnique({ where: { id } }))
    expect(Number(row.optionalDiscountPct)).toBe(10)
    // The quote's two numbers are what they were: options stay outside every sum.
    expect(await storedQuote(id)).toEqual(plain)
    // The card's GET hands the screen the saved percent.
    const card = await answer(await quote.GET(request(`/api/v1/quotes/${id}`, "GET"), params(id)))
    expect(Number(card.body.quote.optionalDiscountPct)).toBe(10)

    // The customer's page: each priced option before and after the discount, «by agreement» without one.
    expect((await changeQuote(id, { status: "sent" })).status).toBe(200)
    const page = await clientLink.loadClientQuote(row.trackingToken, { countOpen: false })
    expect(page.state).toBe("ok")
    if (page.state !== "ok") return
    expect(page.view.optionalDiscountPct).toBe(10)
    expect(page.view.optional.map((line) => [line.name, line.fullTotal, line.total, line.onRequest])).toEqual([
      ["1C inteqrasiyası", 250, 225, false],
      ["İmplementasiya Visitor analytics", 4500, 4050, false],
      ["Xüsusi hesabatlar", null, 0, true],
    ])
    expect(page.view.total).toBe(1920)
    // The PDF the customer downloads from the same link is made.
    const file = await clientLink.clientQuotePdf(row.trackingToken, "az")
    expect(Buffer.from(file!.pdf).subarray(0, 5).toString("latin1")).toBe("%PDF-")

    // A new version carries the discount over.
    const next = await answer(await versions.POST(request(`/api/v1/quotes/${id}/versions`, "POST"), params(id)))
    expect(next.status, JSON.stringify(next.body)).toBe(201)
    const copy = await bypass(() => prisma.quote.findUnique({ where: { id: next.body.data.id } }))
    expect({ pct: Number(copy.optionalDiscountPct), total: Number(copy.totalAmount) }).toEqual({ pct: 10, total: 1920 })

    // «No» clears it.
    expect((await changeQuote(next.body.data.id, { optionalDiscountPct: null })).status).toBe(200)
    expect((await bypass(() => prisma.quote.findUnique({ where: { id: next.body.data.id } }))).optionalDiscountPct).toBeNull()

    // Accepted: the contract's protocol takes the subscription alone — no option, discounted or not.
    for (const status of ["sent", "accepted"]) expect((await changeQuote(next.body.data.id, { status })).status, status).toBe(200)
    const contract = await bypass(() => prisma.contract.findFirst({ where: { organizationId: ORG, spawnedFromQuoteId: next.body.data.id } }))
    expect(Number(contract.valueAmount)).toBe(1920)
    const [protocol] = await bypass(() => prisma.contractDocument.findMany({ where: { contractId: contract.id }, include: { lines: true } }))
    expect(protocol.lines.map((line: Record<string, unknown>) => line.name)).toEqual(["Müştəri analitikası"])

    // And the database refuses a percent the routes never write.
    await bypass(async () => {
      const failure = await prisma.quote.update({ where: { id }, data: { optionalDiscountPct: "101" } }).then(() => null, (error: unknown) => String(error))
      expect(failure).toContain("quotes_optional_discount_pct_check")
    })
  })
})

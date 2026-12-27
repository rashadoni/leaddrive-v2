/**
 * Orders a field agent takes on his phone (owner, 2026-12-14: «будут выбирать
 * клиента и записывать заказ… активно выборочно, не для всех агентов») — on a
 * real Postgres, through the real handlers, under the tenant policy: the
 * client from 1C's list, the products from 1C's snapshot, one order for two
 * sends, the office's list and card, and the agent hearing the decision.
 *
 * The migration itself is applied for its CHECKs. Stand-ins: who is calling,
 * the tenant's plan, and the order line's grant (which names the snapshot).
 *
 *   docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55533:5432 postgres:16
 *   MTM_AGENT_ORDERS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55533/postgres
 * CI runs it in `static-checks` and in the deploy («MTM planogram database
 * gate»); MTM_AGENT_ORDERS_DB_GATE=required turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { payload, row } from "./fixtures/zeytun-balances"

const adminUrl = process.env.MTM_AGENT_ORDERS_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_AGENT_ORDERS_DB_GATE === "required") {
  throw new Error("MTM_AGENT_ORDERS_TEST_DATABASE_URL is required by the agent orders database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.MTM_AGENT_ORDERS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_agent_orders_${process.pid}`
  const role = `mtm_agent_orders_app_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb)
  app.username = role
  app.password = "agent-orders-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const caller = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const browser = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const line = vi.hoisted(() => ({ grants: new Map<string, unknown>() }))
const pushed = vi.hoisted(() => ({ calls: [] as Array<{ agentIds: string[]; title: string; body: string }> }))

vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  const mock = makeMobileAuthMock()
  mock.resolveMobileAuth.mockImplementation(async () => caller.current)
  mock.getMobileAuth.mockImplementation(() => caller.current)
  return mock
})
vi.mock("@/lib/api-auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api-auth")>(),
  getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
  getSession: vi.fn(async () => browser.current),
  requireAuth: vi.fn(async () => browser.current ?? new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
  isAuthError: (value: unknown) => value instanceof Response,
}))
vi.mock("@/lib/voice-agent/pharmacy/zeytun-line-host", () => ({
  lineRegistry: () => ({ forOrganization: async (orgId: string) => ({ loadConfig: async () => line.grants.get(orgId) ?? null }) }),
}))
vi.mock("@/lib/mtm/push-notify", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/mtm/push-notify")>(),
  notifyAgents: async (input: { agentIds: string[]; title: string; body: string }) => { pushed.calls.push(input); return { sent: 1 } },
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270218090000_agent_orders/migration.sql"), "utf8")
const RULES_MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270324090000_agent_order_rules/migration.sql"), "utf8")
const FEED = "org-1c-source"
const SCOPE = "a".repeat(64)
const ORG = "org-agent-orders"
const OTHER = "org-agent-orders-no-1c"
const ELVIN = "agent-orders-elvin"
const AYSEL = "agent-orders-aysel"
const LEAD = "agent-orders-lead"
const SOLO = "agent-orders-solo"
const VITAMIN = "11111111-1111-4111-8111-111111111111"
const GEL = "22222222-2222-4222-8222-222222222222"
const GONE = "33333333-3333-4333-8333-333333333333"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mtm-agent-orders-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((text) => !/Unsupported\("vector/.test(text)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
const TENANT_TABLES = ["pharmacy_phone_orders", "pharmacy_phone_order_lines", "companies", "products", "mtm_agents", "mtm_visits", "mtm_customers", "mtm_notifications", "notifications",
  "mtm_settings", "mtm_routes", "mtm_route_points", "mtm_photos"]

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a handler's answer, read field by field
const pgDescribe = scratch ? describe : describe.skip

pgDescribe("an agent's order on a real Postgres, under the tenant policy", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  const route = {
    orders: () => import("@/app/api/v1/mtm/mobile/orders/route"),
    clients: () => import("@/app/api/v1/mtm/mobile/orders/clients/route"),
    products: () => import("@/app/api/v1/mtm/mobile/orders/products/route"),
    office: () => import("@/app/api/v1/pharmacy-orders/route"),
    card: () => import("@/app/api/v1/pharmacy-orders/[id]/route"),
    picker: () => import("@/app/api/v1/pharmacy-orders/[id]/catalog/route"),
    agent: () => import("@/app/api/v1/mtm/agents/[id]/route"),
    settings: () => import("@/app/api/v1/mtm/settings/route"),
    bell: () => import("@/app/api/v1/notifications/route"),
  }

  beforeAll(async () => {
    const cache = mkdtempSync(path.join(tmpdir(), "mtm-agent-orders-1c-"))
    chmodSync(cache, 0o700)
    process.env.ZEYTUN_CACHE_DIR = cache
    const { ZeytunSnapshotStore } = await import("@/lib/voice-agent/pharmacy/zeytun-snapshot-store")
    const goods = (guid: string, number: string, name: string, az: string, price: number, stock: number) =>
      ({ ...row(), Номенклатура: { ...row().Номенклатура, Guid: guid, Номер: number, Наименование: name, НаименованиеАз: az, РекламнаяАкция: false }, Цена: price, Количество: stock })
    const bytes = Buffer.from(payload([
      goods(VITAMIN, "SN-1", "C vitamini № 20", "C vitamini № 20", 3.4, 100),
      goods(GEL, "SN-2", "Гель для душа 400 мл", "Duş geli 400 ml", 5.9, 4),
    ]))
    await new ZeytunSnapshotStore(cache, FEED, SCOPE).save({ payload: bytes, version: createHash("sha256").update(bytes).digest("hex"),
      context: { organizationId: FEED, observedAt: new Date().toISOString(), source: "live" } })
    line.grants.set(ORG, { version: 1, enabled: true, purpose: "zeytun_line", id: randomUUID(), organizationId: ORG, channelConfigId: "channel-1",
      issuedAt: "2026-12-01T00:00:00.000Z", approvalReference: "test", approvedSource: { organizationId: FEED, scopeKey: SCOPE }, orderOrganizationId: ORG })

    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'agent-orders-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The migration's own CHECKs; its columns the push has made.
    sql(scratch!.adminDb, [...`${MIGRATION}\n${RULES_MIGRATION}`.matchAll(/ADD CONSTRAINT ("\w+_check")\s+(CHECK \([\s\S]*?\));\n/g)]
      .map(([, name, check]) => `ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT ${name} ${check};`).join("\n"))
    sql(scratch!.adminDb, TENANT_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, features: ["pharmacy_phone_orders"], modules: { mtm: true, "route-field": true, sales: true, core: true }, settings: { language: "az" } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.test`, name: "Admin", passwordHash: "-", role: "admin" } })
      }
      await prisma.user.create({ data: { id: "user-lead", organizationId: ORG, email: "lead@example.test", name: "Nigar", passwordHash: "-", role: "manager", preferredLanguage: "ru" } })
      await prisma.mtmAgent.create({ data: { id: LEAD, organizationId: ORG, name: "Nigar", role: "MANAGER", userId: "user-lead" } })
      await prisma.mtmAgent.create({ data: { id: ELVIN, organizationId: ORG, name: "Elvin", managerId: LEAD, appLanguage: "az" } })
      await prisma.mtmAgent.create({ data: { id: AYSEL, organizationId: ORG, name: "Aysel" } })
      await prisma.mtmAgent.create({ data: { id: SOLO, organizationId: OTHER, name: "Solo", canTakeOrders: true } })
      const listed = (id: string, name: string, over: Json = {}) => prisma.company.create({ data: { id, organizationId: ORG, name, externalSource: "zeytun_1c", externalId: randomUUID(), ...over } })
      await listed("client-92", "92 Yasamal", { city: "Bakı", address: "Şərifzadə 12" })
      await listed("client-xetai", "7 Xətai", { city: "Bakı" })
      await listed("client-closed", "8 Yasamal", { externalRemovedAt: new Date() })
      await prisma.company.create({ data: { id: "client-crm-only", organizationId: ORG, name: "Yasamal MMC" } })
      await prisma.company.create({ data: { id: "client-elsewhere", organizationId: OTHER, name: "Yasamal 100% Market" } })
      await prisma.mtmCustomer.create({ data: { id: "store-star", organizationId: ORG, name: "Market «Ulduz»", objectType: "STORE" } })
      await prisma.mtmVisit.create({ data: { id: "visit-star", organizationId: ORG, agentId: ELVIN, customerId: "store-star", checkInAt: new Date() } })
      await prisma.product.create({ data: { id: "productcrem", organizationId: OTHER, name: "Uşaq kremi 75 ml", price: 4.2, unit: "ədəd" } })
      await prisma.product.create({ data: { id: "productservice", organizationId: OTHER, name: "Krem abunəsi", price: 9, billingPeriod: "month" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (!scratch) return
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
  }, 60_000)

  function asUser(userId: string, role: string, orgId = ORG) {
    caller.current = null
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  function asPhone(agentId: string, orgId = ORG) {
    browser.current = null
    caller.current = { orgId, agentId, userId: "", role: "AGENT", email: "a@example.test", name: agentId, tenantCapabilities: { routeField: true, workforceHrm: true } }
  }
  async function call(load: () => Promise<unknown>, method: string, url: string, body?: unknown, params?: Record<string, string>): Promise<{ status: number; body: Json }> {
    const handler = ((await load()) as Record<string, (req: NextRequest, ctx?: unknown) => Promise<Response>>)[method]
    const response = await handler(new NextRequest(`http://localhost:3000/api/v1${url}`, { method,
      headers: { ...(caller.current ? { Authorization: "Bearer mobile" } : {}), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve(params ?? {}) })
    return { status: response.status, body: await response.json() as Json }
  }
  const page = () => call(route.orders, "GET", "/mtm/mobile/orders")
  const send = (over: Json = {}) => call(route.orders, "POST", "/mtm/mobile/orders", { clientOrderId: randomUUID(), companyId: "client-92", takenAt: new Date().toISOString(),
    lines: [{ externalId: VITAMIN, name: "C vitamini № 20", quantity: 4 }], ...over })

  it("is there only for the agent whose card has «Sifariş» on", async () => {
    asPhone(ELVIN)
    expect((await page()).body.data.enabled).toBe(false)
    expect((await call(route.clients, "GET", "/mtm/mobile/orders/clients")).status).toBe(403)
    expect((await call(route.products, "GET", "/mtm/mobile/orders/products?q=vitamin")).status).toBe(403)
    const refused = await send()
    expect([refused.status, refused.body.code]).toEqual([403, "MTM_ORDER_DISABLED"])
    expect(await bypass(() => prisma.pharmacyPhoneOrder.count())).toBe(0)

    asUser(`admin-${ORG}`, "admin")
    const switched = await call(route.agent, "PUT", `/mtm/agents/${ELVIN}`, { canTakeOrders: true }, { id: ELVIN })
    expect(switched.status, JSON.stringify(switched.body)).toBe(200)
    asPhone(ELVIN)
    expect((await page()).body.data).toMatchObject({ enabled: true, from1c: true, orders: [], storeClients: {}, products: [] })
    asPhone(AYSEL)
    expect((await page()).body.data.enabled).toBe(false)
  })

  it("finds the client in 1C's list however it is typed, and nobody else", async () => {
    asPhone(ELVIN)
    const names = async (q: string) => (await call(route.clients, "GET", `/mtm/mobile/orders/clients?q=${encodeURIComponent(q)}`)).body.data.clients.map((client: Json) => client.name)
    expect(await names("yasamal 92")).toEqual(["92 Yasamal"])
    expect(await names("xetai")).toEqual(["7 Xətai"])
    // Gone from 1C, the CRM's own company, another organization: an order for them could not be written to 1C.
    expect(await names("yasamal")).toEqual(["92 Yasamal"])
    expect(await names("")).toEqual(["7 Xətai", "92 Yasamal"])
  })

  it("shows 1C's price and what is left", async () => {
    asPhone(ELVIN)
    const found = await call(route.products, "GET", "/mtm/mobile/orders/products?q=dus%20geli")
    expect(found.body.data).toMatchObject({ currency: "AZN", products: [{ id: GEL, name: "Duş geli 400 ml", price: "5.90", stock: { quantity: 4, orMore: false } }] })
    const vitamin = await call(route.products, "GET", "/mtm/mobile/orders/products?q=vitamin")
    expect(vitamin.body.data.products[0]).toMatchObject({ id: VITAMIN, price: "3.40", stock: { quantity: 100, orMore: true } })
  })

  let orderId = ""
  it("is one order however many times the phone sends it, priced by 1C", async () => {
    asPhone(ELVIN)
    const clientOrderId = randomUUID()
    const lines = [{ externalId: VITAMIN, name: "C vitamini № 20", quantity: 4 }, { externalId: GEL, name: "Duş geli", quantity: 5 }, { externalId: GEL, name: "Duş geli", quantity: 1 }]
    const [first, second] = await Promise.all([send({ clientOrderId, visitId: "visit-star", lines }), send({ clientOrderId, visitId: "visit-star", lines })])
    expect([first.status, second.status].sort()).toEqual([200, 201])
    const again = await send({ clientOrderId, visitId: "visit-star", lines })
    expect(again.status).toBe(200)
    expect(again.body.data.order).toMatchObject({ clientOrderId, status: "review", client: "92 Yasamal", visitId: "visit-star", total: "49.00", currency: "AZN",
      lines: [{ quantity: 4, price: "3.40", total: "13.60", found: true }, { quantity: 6, price: "5.90", total: "35.40", found: true }] })
    orderId = again.body.data.order.id
    const rows = await bypass(() => prisma.pharmacyPhoneOrder.findMany({}))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: "agent", number: 1001, agentId: ELVIN, visitId: "visit-star", mtmCustomerId: "store-star", pharmacyIdentification: "agent_selected", status: "pending_review" })

    const mine = (await page()).body.data
    expect(mine.orders.map((order: Json) => order.id)).toEqual([orderId])
    // The next order from this store starts with the same client, and the familiar products are there without coverage.
    expect(mine.storeClients).toEqual({ "store-star": { id: "client-92", name: "92 Yasamal", address: "Bakı, Şərifzadə 12" } })
    expect(mine.products.map((product: Json) => product.id).sort()).toEqual([VITAMIN, GEL].sort())
  })

  it("tells the agent's manager, who sees it among the orders", async () => {
    asUser("user-lead", "manager")
    const bell = await call(route.bell, "GET", "/notifications")
    const rows: Json[] = bell.body.data?.notifications ?? bell.body.data ?? bell.body.notifications
    const notice = rows.find((row) => row.entityType === "phone_order")
    expect(notice).toMatchObject({ title: "Новый заказ от агента TS-1001", message: "Elvin · 92 Yasamal · 49.00 AZN", entityId: orderId })
    const list = await call(route.office, "GET", "/pharmacy-orders?source=agent")
    expect(list.body.data).toMatchObject([{ id: orderId, label: "TS-1001", source: "agent", agentName: "Elvin", pharmacyName: "92 Yasamal", total: "49.00" }])
    expect((await call(route.office, "GET", "/pharmacy-orders?source=phone")).body.data).toEqual([])
    const card = (await call(route.card, "GET", `/pharmacy-orders/${orderId}`, undefined, { id: orderId })).body.data
    expect(card).toMatchObject({ source: "agent", agentName: "Elvin", storeName: "Market «Ulduz»", callerPhone: "", callerPhoneMasked: "", catalog: { from1c: true },
      pharmacy: { identification: "agent_selected", company: { id: "client-92" } } })
    expect(card.pharmacy.guid).toBeTruthy()
    expect((await call(route.picker, "GET", `/pharmacy-orders/${orderId}/catalog?q=vitamin`, undefined, { id: orderId })).body.data.items[0]).toMatchObject({ externalId: VITAMIN })
  })

  it("comes back to the agent when the manager decides", async () => {
    asUser("user-lead", "manager")
    const confirmed = await call(route.card, "PATCH", `/pharmacy-orders/${orderId}`, { action: "confirm", revision: 1 }, { id: orderId })
    expect(confirmed.body.data, JSON.stringify(confirmed.body)).toMatchObject({ status: "confirmed" })
    await vi.waitFor(async () => {
      const notice = await bypass(() => prisma.mtmNotification.findFirst({ where: { agentId: ELVIN } }))
      expect(notice).toMatchObject({ title: "Sifariş TS-1001 təsdiqləndi", body: "92 Yasamal" })
    })
    expect(pushed.calls.at(-1)).toMatchObject({ agentIds: [ELVIN], title: "Sifariş TS-1001 təsdiqləndi", body: "" })
    asPhone(ELVIN)
    expect((await page()).body.data.orders[0].status).toBe("confirmed")

    const other = (await send({ companyId: "client-xetai" })).body.data.order
    asUser("user-lead", "manager")
    await call(route.card, "PATCH", `/pharmacy-orders/${other.id}`, { action: "reject", revision: 1, reason: "Borc var" }, { id: other.id })
    asPhone(ELVIN)
    expect((await page()).body.data.orders.find((order: Json) => order.id === other.id)).toMatchObject({ status: "rejected", rejectReason: "Borc var" })
  })

  it("keeps a line whose product has left the catalog, by its name, and waits for the visit", async () => {
    asPhone(ELVIN)
    const kept = (await send({ lines: [{ externalId: GONE, name: "Uşaq kremi 75 ml", quantity: 2 }, { externalId: VITAMIN, name: "C vitamini", quantity: 1 }] })).body.data.order
    expect(kept).toMatchObject({ total: "3.40", lines: [{ name: "Uşaq kremi 75 ml", found: false, quantity: 2, price: null }, { found: true }] })
    // A visit the server has not heard of is still on its way; a day later the order goes without it.
    expect((await send({ visitId: "visit-unknown" })).body.code).toBe("MTM_ORDER_VISIT_NOT_FOUND")
    const late = await send({ visitId: "visit-unknown", takenAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString() })
    expect([late.status, late.body.data.order.visitId]).toEqual([201, null])
  })

  it("refuses a client who is not on the list, and an order of nothing", async () => {
    asPhone(ELVIN)
    for (const companyId of ["client-closed", "client-crm-only", "client-elsewhere"]) expect((await send({ companyId })).body.code).toBe("MTM_ORDER_CLIENT_GONE")
    expect((await send({ lines: [] })).status).toBe(400)
    expect((await send({ lines: [{ externalId: VITAMIN, name: "C", quantity: 0 }] })).status).toBe(400)
  })

  it("works without 1C: the organization's own companies and goods", async () => {
    asPhone(SOLO, OTHER)
    expect((await page()).body.data).toMatchObject({ enabled: true, from1c: false, orders: [] })
    // «%» is the sign itself, not «anything».
    const clients = await call(route.clients, "GET", `/mtm/mobile/orders/clients?q=${encodeURIComponent("100%")}`)
    expect(clients.body.data.clients.map((client: Json) => client.name)).toEqual(["Yasamal 100% Market"])
    const products = await call(route.products, "GET", "/mtm/mobile/orders/products?q=krem")
    // A subscription is not something an agent leaves in a shop.
    expect(products.body.data.products).toEqual([{ id: "productcrem", name: "Uşaq kremi 75 ml", price: "4.20", per: "ədəd", stock: null }])
    const order = (await send({ companyId: "client-elsewhere", lines: [{ externalId: "productcrem", name: "Krem", quantity: 3 }] })).body.data.order
    expect(order).toMatchObject({ total: "12.60", lines: [{ unit: "ədəd", found: true }] })
    asUser(`admin-${OTHER}`, "admin", OTHER)
    const card = (await call(route.card, "GET", `/pharmacy-orders/${order.id}`, undefined, { id: order.id })).body.data
    expect(card).toMatchObject({ catalog: { from1c: false }, pharmacy: { guid: null } })
    expect((await call(route.picker, "GET", `/pharmacy-orders/${order.id}/catalog?q=krem`, undefined, { id: order.id })).body.data.items).toHaveLength(1)
    // Another organization's order is not there.
    expect((await call(route.card, "GET", `/pharmacy-orders/${orderId}`, undefined, { id: orderId })).status).toBe(404)
  })
  describe("«Sifariş qaydaları»: what an order needs, set by the company to «Yoxdur / Var / Məcburi»", () => {
    // The pin of a shop, a check-in 14 m from it, and one 1.2 km away.
    const PIN = { latitude: 40.4093, longitude: 49.8671 }
    const NEAR = { latitude: 40.4094, longitude: 49.8672 }
    const FAR = { latitude: 40.4203, longitude: 49.8671 }
    const rules = async (body: Record<string, string>) => {
      asUser(`admin-${ORG}`, "admin")
      const saved = await call(route.settings, "PUT", "/mtm/settings", body)
      expect(saved.status, JSON.stringify(saved.body)).toBe(200)
      asPhone(ELVIN)
    }
    const orders = () => bypass(() => prisma.pharmacyPhoneOrder.count({ where: { organizationId: ORG } }))

    beforeAll(async () => {
      const { dateInputValueInTimezone } = await import("@/lib/timezone")
      const today = new Date(`${dateInputValueInTimezone(new Date(), "Asia/Baku")}T00:00:00.000Z`)
      const checkIn = (id: string, customerId: string, at: { latitude: number; longitude: number }) => prisma.mtmVisit.create({ data: {
        id, organizationId: ORG, agentId: ELVIN, customerId, checkInAt: new Date(Date.now() - 10 * 60_000), checkInLat: at.latitude, checkInLng: at.longitude,
        checkInCustomerLat: PIN.latitude, checkInCustomerLng: PIN.longitude, checkInGeofenceRadius: 100 } })
      await bypass(async () => {
        await prisma.mtmCustomer.create({ data: { id: "store-pin", organizationId: ORG, name: "Aptek «Nümunə»", objectType: "PHARMACY", latitude: PIN.latitude, longitude: PIN.longitude, geofenceRadius: 100 } })
        await prisma.mtmCustomer.create({ data: { id: "store-off-route", organizationId: ORG, name: "Market «Örnək»", objectType: "STORE", latitude: PIN.latitude, longitude: PIN.longitude } })
        await checkIn("visit-at", "store-pin", NEAR)
        await checkIn("visit-far", "store-pin", FAR)
        await checkIn("visit-off-route", "store-off-route", NEAR)
        await prisma.mtmPhoto.create({ data: { organizationId: ORG, agentId: ELVIN, visitId: "visit-at", url: "/uploads/mtm/shelf-1.jpg", category: "shelf" } })
        // Today's route has the pharmacy; a cancelled one of today has the market, which does not count.
        const route = await prisma.mtmRoute.create({ data: { organizationId: ORG, agentId: ELVIN, date: today, status: "PLANNED" } })
        await prisma.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: route.id, customerId: "store-pin" } })
        const cancelled = await prisma.mtmRoute.create({ data: { organizationId: ORG, agentId: ELVIN, date: today, status: "CANCELLED" } })
        await prisma.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: cancelled.id, customerId: "store-off-route" } })
      })
    })

    it("are «Yoxdur» for a company that never chose, and the phone is told them", async () => {
      asPhone(ELVIN)
      expect((await page()).body.data.rules).toEqual({ atClient: "off", routeDay: "off", shelfPhoto: "off" })
      const order = await send()
      expect(order.status).toBe(201)
      expect(await bypass(() => prisma.pharmacyPhoneOrder.findUnique({ where: { id: order.body.data.order.id }, select: { fieldCheck: true } }))).toEqual({ fieldCheck: null })
    })

    it("«Məcburi» at the client: no order outside a visit, from a visit begun far away, or from a phone that stood far away", async () => {
      await rules({ agentOrderAtClient: "required" })
      expect((await page()).body.data.rules.atClient).toBe("required")
      const before = await orders()
      for (const over of [{}, { visitId: "visit-far" }, { visitId: "visit-at", point: { ...FAR, accuracyMeters: 8 } }]) {
        const refused = await send(over)
        expect([refused.status, refused.body.code], JSON.stringify(over)).toEqual([422, "MTM_ORDER_NOT_AT_CLIENT"])
      }
      // An order written an hour before the visit began is not the visit's.
      const early = await send({ visitId: "visit-at", takenAt: new Date(Date.now() - 70 * 60_000).toISOString() })
      expect(early.body.code).toBe("MTM_ORDER_NOT_AT_CLIENT")
      expect(await orders()).toBe(before)

      const taken = await send({ visitId: "visit-at", point: { ...NEAR, accuracyMeters: 6 } })
      expect(taken.status, JSON.stringify(taken.body)).toBe(201)
      const row = await bypass(() => prisma.pharmacyPhoneOrder.findUnique({ where: { id: taken.body.data.order.id } }))
      expect(row).toMatchObject({ agentLatitude: NEAR.latitude, agentLongitude: NEAR.longitude, agentAccuracyMeters: 6, visitId: "visit-at" })
      expect(row?.fieldCheck).toMatchObject({ place: "at_client", radiusMeters: 100, onRoute: true, photos: 1, missed: [],
        rules: { atClient: "required", routeDay: "off", shelfPhoto: "off" } })
      expect((row?.fieldCheck as Json).distanceMeters).toBeLessThan(20)
    })

    it("«Məcburi» on the route day: a visit whose client is not on today's route gives no order", async () => {
      await rules({ agentOrderAtClient: "off", agentOrderRouteDay: "required" })
      const refused = await send({ visitId: "visit-off-route" })
      expect([refused.status, refused.body.code]).toEqual([422, "MTM_ORDER_NOT_ON_ROUTE"])
      expect((await send({ visitId: "visit-at" })).status).toBe(201)
    })

    it("«Məcburi» shelf photo: a visit with no photo gives no order", async () => {
      await rules({ agentOrderRouteDay: "off", agentOrderShelfPhoto: "required" })
      const refused = await send({ visitId: "visit-far" })
      expect([refused.status, refused.body.code]).toEqual([422, "MTM_ORDER_SHELF_PHOTO_REQUIRED"])
      expect((await send({ visitId: "visit-at" })).status).toBe(201)
    })

    it("«Var»: the order goes, and the manager sees on it what was not done, with the visit's photos", async () => {
      await rules({ agentOrderAtClient: "ask", agentOrderRouteDay: "ask", agentOrderShelfPhoto: "ask" })
      const far = await send({ visitId: "visit-far" })
      expect(far.status).toBe(201)
      const near = await send({ visitId: "visit-at" })
      asUser("user-lead", "manager")
      const card = (id: string) => call(route.card, "GET", `/pharmacy-orders/${id}`, undefined, { id }).then((answer) => answer.body.data)
      const farCard = await card(far.body.data.order.id)
      expect(farCard.field.check).toMatchObject({ place: "outside", onRoute: true, photos: 0, missed: ["atClient", "shelfPhoto"] })
      expect(farCard.field.check.distanceMeters).toBeGreaterThan(1_000)
      expect(farCard.field).toMatchObject({ visit: { id: "visit-far" }, photos: [], point: null })
      const nearCard = await card(near.body.data.order.id)
      expect(nearCard.field.check).toMatchObject({ place: "at_client", missed: [] })
      expect(nearCard.field.photos).toMatchObject([{ url: "/uploads/mtm/shelf-1.jpg" }])
      // Nobody's GPS reaches the bigger list. Its times are left out of the search: «16:06:40.420Z» is no latitude.
      const list = JSON.stringify((await call(route.office, "GET", "/pharmacy-orders?source=agent")).body.data)
      expect(list.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "")).not.toContain("40.42")
      await rules({ agentOrderAtClient: "off", agentOrderRouteDay: "off", agentOrderShelfPhoto: "off" })
    })

    it("refuses a level that is none of the three, and a position off the globe", async () => {
      asUser(`admin-${ORG}`, "admin")
      const wrong = await call(route.settings, "PUT", "/mtm/settings", { agentOrderShelfPhoto: "always" })
      expect([wrong.status, wrong.body.key]).toEqual([400, "agentOrderShelfPhoto"])
      asPhone(ELVIN)
      expect((await send({ point: { latitude: 95, longitude: 49.8 } })).status).toBe(400)
      // A latitude without its longitude is not a position: the migration's CHECK refuses it.
      await expect(bypass(() => prisma.pharmacyPhoneOrder.updateMany({ where: { organizationId: ORG, agentLatitude: null }, data: { agentLatitude: 40.4 } }))).rejects.toThrow()
    })
  })
})

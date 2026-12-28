/**
 * «Merçendayzinq» (owner, 2026-12-28, for Zeytun): stock, stands and vinyls of
 * a pharmacy on a real Postgres, through the real handlers, under the tenant
 * policy and with the migration itself: the office lists products and stands,
 * the phone gets its own pharmacies, answers in any order, and the office reads
 * the last word with its photo. Stand-ins: who is calling and the tenant's plan.
 *
 *   docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55571:5432 postgres:16
 *   MTM_MERCH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55571/postgres
 * CI runs it with «MTM planogram database gate» in `static-checks` and in the deploy.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import sharp from "sharp"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MTM_MERCH_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_MERCH_DB_GATE === "required") {
  throw new Error("MTM_MERCH_TEST_DATABASE_URL is required by the MTM planogram database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_MERCH_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_merch_${process.pid}`
  const role = `mtm_merch_app_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb)
  app.username = role
  app.password = "merch-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const caller = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const browser = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const files = vi.hoisted(() => ({ root: "" }))

vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  const mock = makeMobileAuthMock()
  mock.resolveMobileAuth.mockImplementation(async () => caller.current)
  mock.getMobileAuth.mockImplementation(() => caller.current)
  return mock
})
vi.mock("@/lib/api-auth", () => ({
  getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
  getSession: vi.fn(async () => browser.current),
  requireAuth: vi.fn(async () => browser.current ?? new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
  isAuthError: (value: unknown) => value instanceof Response,
}))
vi.mock("@/lib/tenant-capability-access", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null,
}))
vi.mock("@/lib/runtime-paths", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/runtime-paths")>(),
  runtimePublicUploadDirectory: (name: string) => path.join(files.root, name),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270423090000_mtm_merchandising/migration.sql"), "utf8")
const TABLES = ["mtm_merch_vinyl_checks", "mtm_merch_stand_checks", "mtm_merch_stands", "mtm_merch_stock_counts", "mtm_merch_products"]
const BASE = "http://localhost:3000/api/v1/mtm"
const ORG = "org-merch"
const OTHER = "org-merch-elsewhere"
const ELVIN = "agent-merch-elvin"
const AYSEL = "agent-merch-aysel"
const LEAD = "agent-merch-lead"
const NUMUNE = "pharmacy-numune"
const STAR = "pharmacy-star"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mtm-merch-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
const OTHER_TABLES = ["mtm_customers", "mtm_agents", "mtm_visits", "mtm_photos", "mtm_settings", "mtm_customer_agent_assignments", "mtm_audit_logs", "products"]

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a handler's answer, read field by field

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("merchandising on a real Postgres, under the tenant policy", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  const route = {
    board: () => import("@/app/api/v1/mtm/merch/route"),
    products: () => import("@/app/api/v1/mtm/merch/products/route"),
    product: () => import("@/app/api/v1/mtm/merch/products/[id]/route"),
    catalog: () => import("@/app/api/v1/mtm/merch/catalog/route"),
    stores: () => import("@/app/api/v1/mtm/merch/stores/route"),
    stands: () => import("@/app/api/v1/mtm/merch/stands/route"),
    stand: () => import("@/app/api/v1/mtm/merch/stands/[id]/route"),
    file: () => import("@/app/api/v1/mtm/merch/export/route"),
    phone: () => import("@/app/api/v1/mtm/mobile/merch/route"),
    report: () => import("@/app/api/v1/mtm/mobile/merch/reports/route"),
    photo: () => import("@/app/api/v1/mtm/photos/route"),
  }

  beforeAll(async () => {
    files.root = mkdtempSync(path.join(tmpdir(), "mtm-merch-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'merch-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, TABLES.map((table) => `DROP TABLE "${table}" CASCADE;`).join(""))
    sql(scratch!.adminDb, MIGRATION)
    sql(scratch!.adminDb, OTHER_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { mtm: true, "route-field": true }, settings: { language: "az" } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.test`, name: "Admin", passwordHash: "-", role: "admin" } })
      }
      await prisma.user.create({ data: { id: "user-lead", organizationId: ORG, email: "lead@example.test", name: "Lead", passwordHash: "-", role: "manager" } })
      await prisma.user.create({ data: { id: "user-elvin", organizationId: ORG, email: "elvin@example.test", name: "Elvin", passwordHash: "-", role: "manager" } })
      await prisma.mtmAgent.create({ data: { id: LEAD, organizationId: ORG, name: "Lead", role: "MANAGER", userId: "user-lead" } })
      await prisma.mtmAgent.create({ data: { id: ELVIN, organizationId: ORG, name: "Elvin", userId: "user-elvin", managerId: LEAD } })
      await prisma.mtmAgent.create({ data: { id: AYSEL, organizationId: ORG, name: "Aysel" } })
      const store = (id: string, name: string, objectType: "PHARMACY" | "CLINIC", organizationId = ORG) => prisma.mtmCustomer.create({ data: { id, organizationId, name, objectType } })
      await store(NUMUNE, "Aptek Nümunə", "PHARMACY")
      await store(STAR, "Aptek Ulduz", "PHARMACY")
      await store("clinic", "Klinika", "CLINIC")
      await store("pharmacy-foreign", "Aptek Özgə", "PHARMACY", OTHER)
      await prisma.mtmCustomerAgentAssignment.createMany({
        data: [[NUMUNE, ELVIN], ["clinic", ELVIN], [STAR, AYSEL]].map(([customerId, agentId]) => ({ organizationId: ORG, customerId, agentId, effectiveFrom: new Date("2026-01-01") })),
      })
      for (const [name, organizationId] of [["Vitarel C 1000", ORG], ["Vitarel D3", ORG], ["Vitarel C Foreign", OTHER]]) {
        await prisma.product.create({ data: { organizationId, name, price: 5, currency: "AZN", priceMode: "fixed", isActive: true } })
      }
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
  const asAdmin = (orgId = ORG) => asUser(`admin-${orgId}`, "admin", orgId)
  function asPhone(agentId: string) {
    browser.current = null
    caller.current = { orgId: ORG, agentId, userId: "", role: "AGENT", email: "a@example.test", name: agentId, tenantCapabilities: { routeField: true, workforceHrm: true } }
  }
  async function raw(load: () => Promise<unknown>, method: string, url: string, body?: unknown, params?: Record<string, string>) {
    const handler = ((await load()) as Record<string, (req: NextRequest, ctx?: unknown) => Promise<Response>>)[method]
    const form = body instanceof FormData
    return handler(new NextRequest(`${BASE}${url}`, {
      method,
      headers: { ...(caller.current ? { Authorization: "Bearer mobile" } : {}), ...(form ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    }), { params: Promise.resolve(params ?? {}) })
  }
  async function call(load: () => Promise<unknown>, method: string, url: string, body?: unknown, params?: Record<string, string>): Promise<{ status: number; body: Json }> {
    const response = await raw(load, method, url, body, params)
    return { status: response.status, body: await response.json() as Json }
  }
  const board = async () => (await call(route.board, "GET", "/merch")).body.data
  const visit = (id: string, agentId: string, customerId: string, over: Record<string, unknown> = {}) =>
    bypass(() => prisma.mtmVisit.create({ data: { id, organizationId: ORG, agentId, customerId, checkInAt: new Date(Date.now() - 3_600_000), ...over } }))
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const send = (body: unknown) => call(route.report, "POST", "/mobile/merch/reports", body)
  const ids = { c: "", d3: "", floor: "", till: "" }

  it("is closed until the company turns it on, and to a field agent's web login always", async () => {
    asAdmin()
    expect((await call(route.board, "GET", "/merch")).body.code).toBe("MTM_MERCH_DISABLED")
    asPhone(ELVIN)
    expect((await call(route.phone, "GET", "/mobile/merch")).body.data).toMatchObject({ enabled: false, products: [], stores: [] })
    expect((await send({ part: "stock", visitId: "any", madeAt: ago(1), items: [] })).status).toBe(403)
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: ORG, key: "merchandisingEnabled", value: true } }))
    asUser("user-elvin", "manager")
    expect((await call(route.board, "GET", "/merch")).body.code).toBe("MTM_MERCH_MANAGER_REQUIRED")
    asAdmin()
    expect(await board()).toMatchObject({ mayManage: true, levels: { stock: "ask", stands: "ask", vinyl: "ask" }, products: [], stock: [], stands: [], vinyls: [] })
  })

  it("takes products out of the company's own catalog, once each, with their history", async () => {
    asAdmin()
    const found = (await call(route.catalog, "GET", "/merch/catalog?q=vitarel")).body.data
    expect(found).toMatchObject({ from1c: false, available: true })
    expect(found.items.map((item: Json) => item.name)).toEqual(["Vitarel C 1000", "Vitarel D3"])
    const externalIds = found.items.map((item: Json) => item.externalId)
    expect((await call(route.products, "POST", "/merch/products", { brand: "Vitarel", category: "Vitaminlər", externalIds })).body.data.added).toBe(2)
    expect((await call(route.products, "POST", "/merch/products", { brand: "Vitarel", category: "Vitaminlər", externalIds })).status).toBe(201)
    let products = (await board()).products
    expect(products.map((product: Json) => product.name)).toEqual(["Vitarel C 1000", "Vitarel D3"])
    ids.c = products[0].id
    ids.d3 = products[1].id
    await call(route.product, "DELETE", `/merch/products/${ids.d3}`, undefined, { id: ids.d3 })
    expect((await board()).products).toHaveLength(1)
    await call(route.products, "POST", "/merch/products", { brand: "Vitarel", externalIds: [externalIds[1]] })
    products = (await board()).products
    expect(products.map((product: Json) => product.id)).toContain(ids.d3)
    expect((await call(route.product, "PATCH", `/merch/products/${ids.d3}`, { brand: " " }, { id: ids.d3 })).status).toBe(400)
    // A team's manager reads the list; the company's administrator keeps it.
    asUser("user-lead", "manager")
    expect((await board()).mayManage).toBe(false)
    expect((await call(route.products, "POST", "/merch/products", { brand: "X", name: "Y" })).body.code).toBe("MTM_MERCH_WHOLE_FIELD_REQUIRED")
  })

  it("gives stands to pharmacies in reach only", async () => {
    asAdmin()
    const give = (customerIds: string[], name = "Döşəmə stendi") => call(route.stands, "POST", "/merch/stands", { customerIds, name, givenOn: "2026-10-12" })
    expect((await give([NUMUNE, "pharmacy-foreign"])).body.code).toBe("MTM_MERCH_STORE_GONE")
    expect((await give(["clinic"])).body.code).toBe("MTM_MERCH_STORE_GONE")
    expect((await call(route.stands, "POST", "/merch/stands", { customerIds: [NUMUNE], name: "A", givenOn: "2026-02-31" })).status).toBe(400)
    expect((await give([NUMUNE, STAR])).body.data.given).toBe(2)
    asUser("user-lead", "manager")
    expect((await call(route.stores, "GET", "/merch/stores?q=apt")).body.data.map((row: Json) => row.id)).toEqual([NUMUNE])
    expect((await give([STAR])).body.code).toBe("MTM_MERCH_STORE_GONE")
    expect((await give([NUMUNE], "Kassa stendi")).status).toBe(201)
    const own = (await board()).stands
    expect(own.map((stand: Json) => [stand.name, stand.customerId, stand.check])).toEqual([["Kassa stendi", NUMUNE, null], ["Döşəmə stendi", NUMUNE, null]])
    ids.till = own[0].id
    ids.floor = own[1].id
  })

  it("sends the phone its own pharmacies with everything a visit without coverage needs", async () => {
    asPhone(ELVIN)
    const { data } = (await call(route.phone, "GET", "/mobile/merch")).body
    expect(data.enabled).toBe(true)
    expect(data.products.map((product: Json) => product.name)).toEqual(["Vitarel C 1000", "Vitarel D3"])
    // The clinic is not asked about, another agent's pharmacy is not told of.
    expect(data.stores).toEqual([{ id: NUMUNE, last: {}, stands: expect.arrayContaining([{ id: ids.floor, name: "Döşəmə stendi", givenOn: "2026-10-12" }]) }])
    expect(data.stores[0].stands).toHaveLength(2)
  })

  it("keeps the later answer whichever arrives last, and tells «not checked» from «none left»", async () => {
    await visit("visit-1", ELVIN, NUMUNE)
    asPhone(ELVIN)
    const stock = (madeAt: string, items: Json[]) => send({ part: "stock", visitId: "visit-1", madeAt, items })
    expect((await stock(ago(10), [{ productId: ids.c, quantity: 12 }, { productId: ids.d3, quantity: 8 }, { productId: "gone", quantity: 1 }])).body.data.saved).toBe(2)
    expect((await stock(ago(5), [{ productId: ids.c, quantity: 0 }])).body.data.saved).toBe(1)
    expect((await stock(ago(8), [{ productId: ids.c, quantity: 99 }])).body.data.saved).toBe(0)
    expect((await stock(ago(1), [{ productId: ids.c, quantity: -1 }])).status).toBe(400)
    asAdmin()
    const [row] = (await board()).stock
    expect(row).toMatchObject({ customerId: NUMUNE, customerName: "Aptek Nümunə", agentName: "Elvin" })
    expect(row.cells).toEqual({ [ids.c]: { quantity: 0, previous: null, at: expect.any(String) } })
  })

  it("shows the previous visit's number, on the phone only once that visit is over", async () => {
    asPhone(ELVIN)
    expect((await call(route.phone, "GET", "/mobile/merch")).body.data.stores[0].last).toEqual({})
    await bypass(() => prisma.mtmVisit.update({ where: { id: "visit-1" }, data: { status: "CHECKED_OUT", checkOutAt: new Date(Date.now() - 60_000) } }))
    expect((await call(route.phone, "GET", "/mobile/merch")).body.data.stores[0].last).toEqual({ [ids.c]: 0 })
    await visit("visit-2", ELVIN, NUMUNE)
    await send({ part: "stock", visitId: "visit-2", madeAt: ago(0), items: [{ productId: ids.c, quantity: 20 }, { productId: ids.d3, quantity: 3 }] })
    asAdmin()
    expect((await board()).stock[0].cells).toMatchObject({ [ids.c]: { quantity: 20, previous: 0 }, [ids.d3]: { quantity: 3, previous: null } })
  })

  it("answers about this pharmacy's stands, and shows the photo when it arrives", async () => {
    asAdmin()
    const star = (await board()).stands.find((stand: Json) => stand.customerId === STAR).id
    asPhone(ELVIN)
    const items = [{ standId: ids.floor, state: "OK", clientPhotoId: "client-photo-floor" }, { standId: ids.till, state: "MISSING" }, { standId: star, state: "MISSING" }]
    expect((await send({ part: "stands", visitId: "visit-2", madeAt: ago(0), items })).body.data.saved).toBe(2)
    asAdmin()
    const before = Object.fromEntries((await board()).stands.map((stand: Json) => [stand.id, stand.check]))
    expect(before[ids.floor]).toMatchObject({ state: "OK", photoUrl: null, photoOnWay: true })
    expect(before[ids.till]).toMatchObject({ state: "MISSING", photoUrl: null, photoOnWay: false, agentName: "Elvin" })
    expect(before[star]).toBeNull()

    asPhone(ELVIN)
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: ORG, key: "maxPhotosPerVisit", value: 1 } }))
    const upload = async (clientPhotoId: string, category: string, shade: number) => {
      const form = new FormData()
      const picture = await sharp({ create: { width: 40, height: 60, channels: 3, background: { r: shade, g: 80, b: 40 } } }).jpeg().toBuffer()
      form.set("file", new File([new Uint8Array(picture)], "photo.jpg", { type: "image/jpeg" }))
      for (const [name, value] of Object.entries({ agentId: ELVIN, visitId: "visit-2", clientPhotoId, category, takenAt: new Date().toISOString() })) form.set(name, value)
      return (await raw(route.photo, "POST", "/photos", form)).status
    }
    // The visit's own photo limit is not spent on stands and vinyls, nor theirs on it.
    expect([200, 201]).toContain(await upload("client-photo-visit", "VISIT", 10))
    expect([200, 201]).toContain(await upload("client-photo-floor", "merch_stand", 60))
    expect([200, 201]).toContain(await upload("client-photo-vinyl", "merch_vinyl", 90))
    expect(await upload("client-photo-visit-2", "VISIT", 120)).toBe(422)
    asAdmin()
    const floor = (await board()).stands.find((stand: Json) => stand.id === ids.floor).check
    expect(floor.photoOnWay).toBe(false)
    expect(floor.photoUrl).toMatch(/^\/uploads\/mtm-photos\//)

    await call(route.stand, "DELETE", `/merch/stands/${ids.till}`, undefined, { id: ids.till })
    expect((await board()).stands.map((stand: Json) => stand.id)).not.toContain(ids.till)
    asPhone(ELVIN)
    expect((await call(route.phone, "GET", "/mobile/merch")).body.data.stores[0].stands.map((stand: Json) => stand.id)).toEqual([ids.floor])
  })

  it("counts vinyls with their condition and the agent's own words", async () => {
    asPhone(ELVIN)
    const vinyl = (over: Json) => send({ part: "vinyl", visitId: "visit-2", madeAt: ago(0), quantity: 2, condition: "WORN", comment: " Künc qopub ", clientPhotoId: "client-photo-vinyl", ...over })
    expect((await vinyl({ condition: null })).status).toBe(400)
    expect((await vinyl({})).status).toBe(200)
    asAdmin()
    expect((await board()).vinyls).toEqual([expect.objectContaining({ customerId: NUMUNE, quantity: 2, condition: "WORN", comment: "Künc qopub", photoUrl: expect.any(String) })])
    asPhone(ELVIN)
    expect((await vinyl({ quantity: 0, condition: "GOOD", comment: "" })).status).toBe(200)
    asAdmin()
    expect((await board()).vinyls[0]).toMatchObject({ quantity: 0, condition: null, comment: null })
  })

  it("does not take an answer about another agent's, a foreign or a long finished visit", async () => {
    await visit("visit-aysel", AYSEL, STAR)
    await visit("visit-old", ELVIN, NUMUNE, { status: "CHECKED_OUT", checkOutAt: new Date(Date.now() - 5 * 86_400_000) })
    asPhone(ELVIN)
    const items = [{ productId: ids.c, quantity: 5 }]
    expect((await send({ part: "stock", visitId: "visit-aysel", madeAt: ago(0), items })).status).toBe(404)
    expect((await send({ part: "stock", visitId: "visit-old", madeAt: ago(0), items })).status).toBe(409)
    asPhone(AYSEL)
    expect((await send({ part: "stock", visitId: "visit-aysel", madeAt: ago(0), items })).status).toBe(200)
    asUser("user-lead", "manager")
    expect((await board()).stock.map((row: Json) => row.customerId)).toEqual([NUMUNE])
    asAdmin()
    expect((await board()).stock).toHaveLength(2)
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: OTHER, key: "merchandisingEnabled", value: true } }))
    asAdmin(OTHER)
    expect(await board()).toMatchObject({ products: [], stock: [], stands: [], vinyls: [] })
    expect((await call(route.stand, "DELETE", `/merch/stands/${ids.floor}`, undefined, { id: ids.floor })).status).toBe(404)
  })

  it("writes the Excel file and hides a part the company does not check", async () => {
    asAdmin()
    for (const part of ["stock", "stands", "vinyl"]) {
      const file = await raw(route.file, "GET", `/merch/export?part=${part}&lang=az`)
      expect(file.headers.get("content-type")).toContain("spreadsheetml")
    }
    expect((await call(route.file, "GET", "/merch/export?part=shelf")).status).toBe(400)
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: ORG, key: "merchStands", value: "off" } }))
    asPhone(ELVIN)
    const { data } = (await call(route.phone, "GET", "/mobile/merch")).body
    expect(data.levels).toEqual({ stock: "ask", stands: "off", vinyl: "ask" })
    expect(data.stores[0].stands).toEqual([])
  })

  it("the database itself refuses a stand state and a vinyl without a condition", async () => {
    await expect(bypass(() => prisma.mtmMerchStandCheck.create({ data: { organizationId: ORG, standId: ids.floor, visitId: "visit-1", agentId: ELVIN, state: "LOST", madeAt: new Date() } }))).rejects.toThrow()
    await expect(bypass(() => prisma.mtmMerchVinylCheck.create({ data: { organizationId: ORG, visitId: "visit-1", customerId: NUMUNE, agentId: ELVIN, quantity: 3, madeAt: new Date() } }))).rejects.toThrow()
  })
})

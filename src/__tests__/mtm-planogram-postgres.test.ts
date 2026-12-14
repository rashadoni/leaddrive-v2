/**
 * Planograms (owner, 2026-12-13: «чтоб ты планограмму создал в нашем модуле
 * маршруты… продать это мерчендайзерам») — the whole road on a real Postgres,
 * through the real handlers, under the tenant policy: a shelf is laid out and
 * published, the agent's phone of today gets it as a file, his photo comes to
 * the office, the office's look is stored, and the week adds up.
 *
 * The migration itself is applied (its triggers, CHECKs and policies), not the
 * schema's idea of it. Stand-ins: who is calling and the tenant's plan.
 *
 *   docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55533:5432 postgres:16
 *   MTM_PLANOGRAM_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55533/postgres
 * CI runs it in `static-checks` and in the deploy («MTM planogram database
 * gate»); MTM_PLANOGRAM_DB_GATE=required turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import sharp from "sharp"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MTM_PLANOGRAM_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_PLANOGRAM_DB_GATE === "required") {
  throw new Error("MTM_PLANOGRAM_TEST_DATABASE_URL is required by the MTM planogram database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_PLANOGRAM_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_planogram_${process.pid}`
  const role = `mtm_planogram_app_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb)
  app.username = role
  app.password = "planogram-fixture-only"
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
vi.mock("@/lib/mtm/mobile-document", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/mtm/mobile-document")>(),
  mobileDocumentStorageRoot: () => files.root,
  resolveMobileDocumentStoragePath: (key: string) => path.join(files.root, key),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270208090000_mtm_planograms/migration.sql"), "utf8")
const SPACE_MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270213100000_planogram_shelf_space/migration.sql"), "utf8")
const VISIT_MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270214090000_planogram_visit_report/migration.sql"), "utf8")
const TABLES = ["mtm_planogram_reports", "mtm_planogram_photos", "mtm_planogram_checks", "mtm_planogram_targets", "mtm_planogram_versions", "mtm_planograms", "mtm_shelf_products", "mtm_shelf_images"]
const BASE = "http://localhost:3000/api/v1/mtm"
const ORG = "org-planogram"
const OTHER = "org-planogram-elsewhere"
const ELVIN = "agent-planogram-elvin"
const AYSEL = "agent-planogram-aysel"
const LEAD = "agent-planogram-lead"
const SUNNY = "store-sunny"
const STAR = "store-star"
const CORNER = "store-corner"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mtm-planogram-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
const OTHER_TABLES = ["mtm_products", "mtm_product_groups", "mtm_product_viewers", "mtm_documents", "mtm_customers", "mtm_agents", "mtm_visits", "mtm_photos", "mtm_tasks", "mtm_task_events", "mtm_notifications", "mtm_settings", "mtm_customer_agent_assignments"]

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a handler's answer, read field by field

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("planograms on a real Postgres, under the tenant policy", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  const route = {
    list: () => import("@/app/api/v1/mtm/planograms/route"),
    one: () => import("@/app/api/v1/mtm/planograms/[id]/route"),
    stores: () => import("@/app/api/v1/mtm/planograms/[id]/stores/route"),
    audience: () => import("@/app/api/v1/mtm/planograms/[id]/audience/route"),
    publish: () => import("@/app/api/v1/mtm/planograms/[id]/publish/route"),
    products: () => import("@/app/api/v1/mtm/planograms/products/route"),
    product: () => import("@/app/api/v1/mtm/planograms/products/[id]/route"),
    images: () => import("@/app/api/v1/mtm/planograms/images/route"),
    image: () => import("@/app/api/v1/mtm/planograms/images/[id]/route"),
    checks: () => import("@/app/api/v1/mtm/planograms/checks/route"),
    item: () => import("@/app/api/v1/mtm/planograms/checks/item/route"),
    results: () => import("@/app/api/v1/mtm/planograms/results/route"),
    sample: () => import("@/app/api/v1/mtm/planograms/sample/route"),
    phone: () => import("@/app/api/v1/mtm/mobile/products/route"),
    phoneShelves: () => import("@/app/api/v1/mtm/mobile/planograms/route"),
    phonePicture: () => import("@/app/api/v1/mtm/mobile/planograms/pictures/[versionId]/route"),
    phoneReport: () => import("@/app/api/v1/mtm/mobile/planograms/reports/route"),
    phonePhoto: () => import("@/app/api/v1/mtm/photos/route"),
    phoneFile: () => import("@/app/api/v1/mtm/mobile/documents/[documentId]/download/route"),
    catalog: () => import("@/app/api/v1/mtm/products/route"),
    groups: () => import("@/app/api/v1/mtm/product-groups/route"),
  }

  beforeAll(async () => {
    files.root = mkdtempSync(path.join(tmpdir(), "mtm-planogram-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'planogram-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `${TABLES.map((table) => `DROP TABLE "${table}" CASCADE;`).join("")} DROP TYPE "MtmPlanogramCheckStatus"; ALTER TABLE "mtm_product_groups" DROP COLUMN "systemKey";`)
    sql(scratch!.adminDb, MIGRATION)
    sql(scratch!.adminDb, SPACE_MIGRATION)
    sql(scratch!.adminDb, VISIT_MIGRATION)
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
      const store = (id: string, name: string, category: "A" | "B", organizationId = ORG) => prisma.mtmCustomer.create({ data: { id, organizationId, name, objectType: "STORE", category } })
      await store(SUNNY, "Market «Günəş»", "A")
      await store(STAR, "Market «Ulduz»", "A")
      await store(CORNER, "Market «Tin»", "B")
      await store("store-foreign", "Foreign", "A", OTHER)
      await prisma.mtmCustomerAgentAssignment.createMany({
        data: [[SUNNY, ELVIN], [STAR, AYSEL]].map(([customerId, agentId]) => ({ organizationId: ORG, customerId, agentId, effectiveFrom: new Date("2026-01-01") })),
      })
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

  async function photo(id: string, customerId: string, agentId: string, over: { visitId?: string; createdAt?: Date; status?: "PENDING" | "REJECTED" } = {}) {
    return bypass(async () => {
      const visitId = over.visitId ?? `visit-${id}`
      if (!over.visitId) await prisma.mtmVisit.create({ data: { id: visitId, organizationId: ORG, agentId, customerId, checkInAt: new Date() } })
      await prisma.mtmPhoto.create({ data: { id, organizationId: ORG, agentId, visitId, url: `/uploads/mtm-photos/${id}.jpg`, category: "VISIT", status: over.status ?? "PENDING", createdAt: over.createdAt ?? new Date() } })
      return visitId
    })
  }

  const ids = { soap: "", cream: "", plan: "", revision: 1 }
  const layout = () => [{ items: [{ productId: ids.soap, facings: 3 }] }, { items: [{ productId: ids.cream, facings: 2 }, { productId: ids.soap, facings: 1 }] }]
  const groupA = { groups: [{ objectType: "STORE", category: "A" }], storeIds: [] as string[] }

  it("is closed until the organization switches it on, and to a field agent always", async () => {
    asAdmin()
    expect((await call(route.list, "GET", "/planograms")).body.code).toBe("MTM_PLANOGRAMS_DISABLED")
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: ORG, key: "planogramsEnabled", value: true } }))
    expect((await call(route.list, "GET", "/planograms")).status).toBe(200)
    asUser("user-elvin", "manager")
    expect((await call(route.list, "GET", "/planograms")).body.code).toBe("MTM_PLANOGRAM_MANAGER_REQUIRED")
  })

  it("takes a pack photo, cuts its background and serves it to its own organization only", async () => {
    asAdmin()
    const picture = await sharp({ create: { width: 400, height: 600, channels: 3, background: "#ffffff" } })
      .composite([{ input: { create: { width: 120, height: 300, channels: 3, background: "#b3203a" } }, left: 140, top: 150 }]).jpeg().toBuffer()
    const form = new FormData()
    form.set("file", new File([new Uint8Array(picture)], "pack.jpg", { type: "image/jpeg" }))
    const image = await call(route.images, "POST", "/planograms/images", form)
    expect(image.status).toBe(201)
    expect(Math.abs(image.body.data.widthPx - 120)).toBeLessThan(8)
    expect(Math.abs(image.body.data.heightPx - 300)).toBeLessThan(8)

    const soap = await call(route.products, "POST", "/planograms/products", { name: "Maye sabun 300 ml", widthMm: 60, heightMm: 170, category: "Baxım", imageId: image.body.data.id })
    const cream = await call(route.products, "POST", "/planograms/products", { name: "Əl kremi 75 ml", widthMm: 45, heightMm: 120 })
    ids.soap = soap.body.data.id
    ids.cream = cream.body.data.id
    expect((await call(route.products, "POST", "/planograms/products", { name: "Əl kremi 75 ml", widthMm: 45, heightMm: 120 })).body.code).toBe("MTM_SHELF_PRODUCT_NAME_TAKEN")
    const own = await raw(route.image, "GET", `/planograms/images/${image.body.data.id}`, undefined, { id: image.body.data.id })
    expect(own.headers.get("content-type")).toBe("image/webp")
    asAdmin(OTHER)
    expect((await raw(route.image, "GET", `/planograms/images/${image.body.data.id}`, undefined, { id: image.body.data.id })).status).toBe(404)
  })

  it("saves a draft, refuses a save from an older screen and a shelf that does not fit", async () => {
    asAdmin()
    ids.plan = (await call(route.list, "POST", "/planograms", { name: "Baxım bloku" })).body.data.id
    expect((await call(route.list, "POST", "/planograms", { name: "Baxım bloku" })).body.code).toBe("MTM_PLANOGRAM_NAME_TAKEN")
    const at = { id: ids.plan }
    const saved = await call(route.one, "PUT", "", { revision: 1, widthMm: 200, shelves: layout() }, at)
    expect(saved.body.data).toMatchObject({ revision: 2, changed: true })
    expect((await call(route.one, "PUT", "", { revision: 1, widthMm: 300 }, at)).body.code).toBe("MTM_PLANOGRAM_STALE")
    expect((await call(route.one, "PUT", "", { revision: 2, shelves: [{ items: [{ productId: "nobody", facings: 1 }] }] }, at)).body.code).toBe("MTM_PLANOGRAM_LAYOUT")
    // 4 × 60 mm on 200 mm: a draft may hold it, the stores never get it.
    const full = [{ items: [{ productId: ids.soap, facings: 4 }] }, layout()[1]]
    expect((await call(route.one, "PUT", "", { revision: 2, shelves: full }, at)).status).toBe(200)
    const refused = await call(route.publish, "POST", "", { revision: 3, ...groupA }, at)
    expect(refused.body).toMatchObject({ code: "MTM_PLANOGRAM_LAYOUT", problem: { code: "NO_ROOM", shelf: 0, missingMm: 40 } })
    expect((await call(route.one, "PUT", "", { revision: 3, shelves: layout() }, at)).body.data.revision).toBe(4)
    ids.revision = 4

    // Lower than the soap: the draft keeps it, the stores do not get it. A save that does not speak of depth leaves it.
    const low = layout().map((shelf, index) => ({ heightMm: index ? 300 : 150, ...shelf }))
    expect((await call(route.one, "PUT", "", { revision: 4, shelves: low, section: "Baxım şöbəsi" }, at)).status).toBe(200)
    expect((await call(route.publish, "POST", "", { revision: 5, ...groupA }, at)).body).toMatchObject({ code: "MTM_PLANOGRAM_LAYOUT", problem: { code: "TOO_TALL", shelf: 0, missingMm: 20, productId: ids.soap } })
    expect((await call(route.one, "PUT", "", { revision: 5, depthMm: 50 }, at)).body.code).toBe("MTM_PLANOGRAM_INVALID")
    expect((await call(route.one, "PUT", "", { revision: 5, shelves: layout().map((shelf) => ({ heightMm: 200, ...shelf })) }, at)).status).toBe(200)
    const read = (await call(route.one, "GET", "", undefined, at)).body.data.planogram
    expect(read).toMatchObject({ revision: 6, depthMm: 300, section: "Baxım şöbəsi", shelves: [{ heightMm: 200 }, { heightMm: 200 }] })
    ids.revision = 6
    const soap = { name: "Maye sabun 300 ml", widthMm: 60, heightMm: 170, category: "Baxım", imageId: read.shelves ? (await bypass(() => prisma.mtmShelfProduct.findUnique({ where: { id: ids.soap } })))!.imageId : null }
    expect((await call(route.product, "PUT", "", { ...soap, depthMm: 70, brand: "Nümunə", isKey: true }, { id: ids.soap })).body.data).toMatchObject({ depthMm: 70, brand: "Nümunə", isKey: true })
    // A tab opened before these fields existed saves the product without them: they stay.
    expect((await call(route.product, "PUT", "", soap, { id: ids.soap })).body.data).toMatchObject({ depthMm: 70, brand: "Nümunə", isKey: true })
    asAdmin(OTHER)
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: OTHER, key: "planogramsEnabled", value: true } }))
    expect((await call(route.one, "GET", "", undefined, at)).status).toBe(404)
  })

  it("publishes once for two presses, and the agents of those stores get the file", async () => {
    asAdmin()
    const at = { id: ids.plan }
    expect((await call(route.audience, "POST", "", groupA, at)).body.data).toEqual({ stores: 2, agents: 2 })
    expect((await call(route.audience, "POST", "", { groups: [], storeIds: ["store-foreign"] }, at)).status).toBe(403)
    expect((await call(route.publish, "POST", "", { revision: ids.revision, groups: [], storeIds: [] }, at)).body.code).toBe("MTM_PLANOGRAM_NO_STORES")
    const presses = await Promise.all([0, 1].map(() => call(route.publish, "POST", "", { revision: ids.revision, ...groupA }, at)))
    expect(presses.map((press) => press.status).sort()).toEqual([200, 409])
    expect(presses.find((press) => press.status === 200)!.body.data).toEqual({ number: 1, newVersion: true, stores: 2, agents: 2 })
    await bypass(async () => {
      expect(await prisma.mtmPlanogramVersion.count({ where: { planogramId: ids.plan } })).toBe(1)
      expect((await prisma.mtmNotification.findMany({ where: { organizationId: ORG } })).map((row: { title: string }) => row.title)).toEqual(["Yeni planoqram: Baxım bloku", "Yeni planoqram: Baxım bloku"])
      for (const data of [{ widthMm: 900 }, { depthMm: 500 }]) await expect(prisma.mtmPlanogramVersion.updateMany({ where: { planogramId: ids.plan }, data })).rejects.toThrow()
      const version = await prisma.mtmPlanogramVersion.findFirst({ where: { planogramId: ids.plan } })
      expect(version).toMatchObject({ depthMm: 300, shelves: [{ heightMm: 200, items: [{ depthMm: 70, facings: 3 }] }, { heightMm: 200 }] })
    })

    asPhone(ELVIN)
    const phone = await call(route.phone, "GET", "/mobile/products")
    expect(phone.body.data.groups.map((group: Json) => group.name)).toEqual(["Planoqramlar"])
    expect(phone.body.data.products).toHaveLength(1)
    const [product] = phone.body.data.products
    expect(product).toMatchObject({ name: "Baxım bloku", presentationVersion: "1", document: { mimeType: "application/pdf" } })
    const file = await raw(route.phoneFile, "GET", product.downloadUrl.replace("/api/v1/mtm", ""), undefined, { documentId: product.document.id })
    expect(file.status).toBe(200)
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    asAdmin()
    expect((await call(route.catalog, "GET", "/products")).body.data.products).toEqual([])
    expect((await call(route.groups, "GET", "/product-groups")).body.data.groups).toEqual([])
  })

  it("follows a store given to another agent without publishing again, and leaves with the switch", async () => {
    const sees = async (agentId: string) => {
      asPhone(agentId)
      return (await call(route.phone, "GET", "/mobile/products")).body.data.products.length
    }
    await bypass(() => prisma.mtmCustomerAgentAssignment.updateMany({ where: { customerId: STAR }, data: { agentId: ELVIN } }))
    expect([await sees(AYSEL), await sees(ELVIN)]).toEqual([0, 1])
    await bypass(() => prisma.mtmCustomerAgentAssignment.updateMany({ where: { customerId: STAR }, data: { agentId: AYSEL } }))
    expect(await sees(AYSEL)).toBe(1)
    const flip = (value: boolean) => bypass(() => prisma.mtmSetting.updateMany({ where: { organizationId: ORG, key: "planogramsEnabled" }, data: { value } }))
    await flip(false)
    expect(await sees(AYSEL)).toBe(0)
    await flip(true)
    expect(await sees(AYSEL)).toBe(1)
  })

  it("changes the stores without a new version, and a new version with the shelf", async () => {
    asAdmin()
    const at = { id: ids.plan }
    const more = { groups: groupA.groups, storeIds: [CORNER] }
    expect((await call(route.publish, "POST", "", { revision: ids.revision, ...more }, at)).body.data).toEqual({ number: 1, newVersion: false, stores: 3, agents: 2 })
    expect((await call(route.stores, "GET", "", undefined, at)).body.data).toMatchObject({
      groups: [{ objectType: "STORE", category: "A", count: 2, selected: true }, { objectType: "STORE", category: "B", count: 1, selected: false }],
      stores: [{ id: CORNER }],
    })
    // A team manager made nothing here: he looks, he does not publish over the whole field.
    asUser("user-lead", "manager")
    expect((await call(route.publish, "POST", "", { revision: ids.revision, ...more }, at)).body.code).toBe("MTM_PLANOGRAM_NOT_YOURS")
    expect((await call(route.audience, "POST", "", { groups: groupA.groups, storeIds: [] }, at)).body.data).toEqual({ stores: 1, agents: 1 })
  })

  it("brings a visit's photo to the office once, and stores the look at it", async () => {
    const visitId = await photo("photo-one", SUNNY, ELVIN)
    await photo("photo-corner-dark", CORNER, ELVIN, { status: "REJECTED" })
    asAdmin()
    const queue = (await call(route.checks, "GET", "/planograms/checks")).body.data.queue
    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({ customerId: SUNNY, agentName: "Elvin", planogramName: "Baxım bloku" })
    const item = (await call(route.item, "GET", `/planograms/checks/item?planogramId=${ids.plan}&customerId=${SUNNY}`)).body.data
    expect(item.version.shelves[0].items[0]).toMatchObject({ name: "Maye sabun 300 ml", facings: 3 })
    const base = { planogramId: ids.plan, customerId: SUNNY, versionId: item.version.id, visitId, newestPhotoId: "photo-one", photoId: "photo-one" }
    expect((await call(route.checks, "POST", "", { ...base, requestKey: "press-bad-marks", marks: { "0:0": { type: "FEW", present: 3 } }, action: "ACCEPT" })).body.code).toBe("MTM_PLANOGRAM_CHECK_MARKS_INVALID")

    const marks = { "1:0": { type: "MISSING", present: 0 }, "0:0": { type: "FEW", present: 2 } }
    const frame = { corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]], lines: [0.6] }
    const press = { ...base, requestKey: "press-number-one", marks, frame, action: "FIX", reasons: ["FILL_GAPS"], note: "Boş yeri doldurun." }
    const presses = await Promise.all([0, 1].map(() => call(route.checks, "POST", "", press)))
    expect(presses.map((one) => one.body.data.percent)).toEqual([50, 50])
    expect(presses[0].body.data.taskId).toBe(presses[1].body.data.taskId)
    await bypass(async () => {
      const tasks = await prisma.mtmTask.findMany({ where: { organizationId: ORG } })
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({ agentId: ELVIN, customerId: SUNNY, title: "Rəfi düzəldin: Market «Günəş»" })
      expect(tasks[0].description).toBe("Baxım bloku\nBoş yeri doldurun.\nƏl kremi 75 ml: yoxdur\nMaye sabun 300 ml: 3 əvəzinə 2")
      expect(await prisma.mtmPlanogramCheck.count()).toBe(1)
    })
    expect((await call(route.checks, "GET", "/planograms/checks")).body.data.waiting).toBe(0)

    // Fixed on the spot: the photo taken after the look comes back, with the rack's lines kept.
    await photo("photo-two", SUNNY, ELVIN, { visitId })
    const again = (await call(route.item, "GET", `/planograms/checks/item?planogramId=${ids.plan}&customerId=${SUNNY}`)).body.data
    expect(again).toMatchObject({ photoId: "photo-two", lines: [0.6], previous: { percent: 50 } })
    expect((await call(route.checks, "POST", "", { ...base, requestKey: "press-old-screen", marks: {}, action: "ACCEPT" })).body.code).toBe("MTM_PLANOGRAM_CHECK_NOT_WAITING")
    expect((await call(route.checks, "POST", "", { ...base, newestPhotoId: "photo-two", photoId: "photo-two", requestKey: "press-number-two", marks: {}, action: "ACCEPT" })).body.data.percent).toBe(100)
    expect((await bypass(() => prisma.mtmPhoto.findUnique({ where: { id: "photo-two" } })))!.status).toBe("APPROVED")
  })

  it("opens the store's shelf inside a visit, and the office starts from what the agent marked", async () => {
    const visit = (id: string, over: Json = {}) => bypass(() => prisma.mtmVisit.create({ data: { id, organizationId: ORG, agentId: ELVIN, customerId: SUNNY, checkInAt: new Date(Date.now() - 600_000), ...over } }))
    await visit("visit-button")
    asPhone(ELVIN)
    const [shelf, ...others] = (await call(route.phoneShelves, "GET", "/mobile/planograms")).body.data.planograms
    expect(others).toEqual([])
    expect(shelf).toMatchObject({ id: ids.plan, section: "Baxım şöbəsi", shelves: [{ items: [{ key: "0:0", name: "Maye sabun 300 ml", facings: 3 }] }, { items: [{ key: "1:0" }, { key: "1:1" }] }] })
    // The store in his own app; another agent's store of the same category is not his to see.
    expect(shelf.stores).toEqual([SUNNY])
    // «Planoqram» taken off his card (owner, 2026-12-14: not for every agent): neither the button nor the file; given back, both return.
    const files = async () => ((await call(route.phone, "GET", "/mobile/products")).body.data.products ?? []).length
    const before = await files()
    await bypass(() => prisma.mtmAgent.update({ where: { id: ELVIN }, data: { canUsePlanograms: false } }))
    expect((await call(route.phoneShelves, "GET", "/mobile/planograms")).body.data.planograms).toEqual([])
    expect(await files()).toBe(before - 1)
    await bypass(() => prisma.mtmAgent.update({ where: { id: ELVIN }, data: { canUsePlanograms: true } }))
    expect(await files()).toBe(before)
    expect(shelf.shelves[1].top).toBeGreaterThanOrEqual(shelf.shelves[0].bottom)
    const picture = await raw(route.phonePicture, "GET", "", undefined, { versionId: shelf.versionId })
    const size = await sharp(Buffer.from(await picture.arrayBuffer())).metadata()
    expect(size.format).toBe("jpeg")
    expect(Math.abs(size.width! / size.height! - shelf.picture.ratio)).toBeLessThan(0.02)

    const jpeg = async (shade: number) => sharp({ create: { width: 60, height: 80, channels: 3, background: { r: shade, g: 90, b: 90 } } }).jpeg().toBuffer()
    const shoot = async (key: string, over: Record<string, string> = {}) => {
      const form = new FormData()
      form.set("file", new File([new Uint8Array(await jpeg(Number(key.replace(/\D/g, "")) || 1))], "photo.jpg", { type: "image/jpeg" }))
      for (const [name, value] of Object.entries({ agentId: ELVIN, visitId: "visit-button", clientPhotoId: `client-photo-${key}`, category: "PLANOGRAM", planogramId: ids.plan, planogramStage: "AFTER", takenAt: new Date().toISOString(), ...over })) form.set(name, value)
      return call(route.phonePhoto, "POST", "/photos", form)
    }
    expect((await shoot("1", { planogramStage: "BEFORE" })).status).toBe(201)
    const after = await shoot("2")
    expect(after.status).toBe(201)
    // The same shot sent again after a lost answer is the same photo.
    expect((await shoot("2")).body).toMatchObject({ idempotent: true, data: { id: after.body.data.id } })
    // A photo of the door, taken last: it is not this shelf.
    expect((await shoot("3", { planogramId: "", planogramStage: "", category: "VISIT" })).status).toBe(201)

    const answer = (marks: Json, madeAt = new Date(), over: Json = {}) => call(route.phoneReport, "POST", "/mobile/planograms/reports", { visitId: "visit-button", planogramId: ids.plan, versionId: shelf.versionId, marks, madeAt: madeAt.toISOString(), ...over })
    const later = new Date()
    expect((await answer({ "1:0": { type: "MISSING", present: 0 } }, later)).body.data.percent).toBe(67)
    // Two answers that waited for coverage arrive in the wrong order: the later word stays.
    expect((await answer({}, new Date(later.getTime() - 60_000))).status).toBe(200)
    expect((await answer({ "9:9": { type: "MISSING", present: 0 } })).body.code).toBe("MTM_PLANOGRAM_REPORT_MARKS_INVALID")
    expect((await answer({}, later, { visitId: "visit-not-sent-yet" })).status).toBe(404)
    await visit("visit-last-week", { status: "CHECKED_OUT", checkInAt: new Date(Date.now() - 8 * 86_400_000), checkOutAt: new Date(Date.now() - 7 * 86_400_000) })
    expect((await answer({}, later, { visitId: "visit-last-week" })).body.code).toBe("MTM_PLANOGRAM_REPORT_VISIT_OVER")
    asPhone(AYSEL)
    expect((await answer({})).status).toBe(404)

    asAdmin()
    const waiting = (await call(route.checks, "GET", "/planograms/checks")).body.data.queue.find((row: Json) => row.customerId === SUNNY)
    expect(waiting).toMatchObject({ photoId: after.body.data.id, agentPercent: 67, visitId: "visit-button" })
    const item = (await call(route.item, "GET", `/planograms/checks/item?planogramId=${ids.plan}&customerId=${SUNNY}`)).body.data
    expect(item.agentMarks).toEqual({ "1:0": { type: "MISSING", present: 0 } })
    expect(item.photos.map((row: Json) => row.stage)).toEqual([null, "AFTER", "BEFORE"])
    const accepted = await call(route.checks, "POST", "", { planogramId: ids.plan, customerId: SUNNY, versionId: item.version.id, visitId: item.visitId, newestPhotoId: item.photoId, photoId: item.photoId, requestKey: "press-after-agent", marks: {}, action: "ACCEPT" })
    expect(accepted.body.data.percent).toBe(100)

    // No coverage in the shop: the check-out travels first, the visit's own photo is still taken; one shot later is not.
    await visit("visit-offline", { status: "CHECKED_OUT", checkInAt: new Date(Date.now() - 3_600_000), checkOutAt: new Date(Date.now() - 1_800_000) })
    asPhone(ELVIN)
    const inside = new Date(Date.now() - 2_400_000).toISOString()
    expect((await shoot("4", { visitId: "visit-offline", takenAt: inside })).status).toBe(201)
    expect((await shoot("5", { visitId: "visit-offline" })).body.code).toBe("MTM_VISIT_NOT_ACTIVE")
    expect((await shoot("6", { visitId: "visit-offline", takenAt: inside, clientPhotoId: "" })).body.code).toBe("MTM_VISIT_NOT_ACTIVE")
    expect((await bypass(() => prisma.mtmVisit.findUnique({ where: { id: "visit-offline" } })))!.status).toBe("CHECKED_OUT")
    await bypass(() => prisma.mtmVisit.delete({ where: { id: "visit-offline" } }))
    expect((await call(route.phone, "GET", "/mobile/products?planograms=0")).body.data.products).toEqual([])
  })

  it("shows a manager his team's photos only", async () => {
    await photo("photo-star", STAR, AYSEL)
    asUser("user-lead", "manager")
    expect((await call(route.checks, "GET", "/planograms/checks")).body.data.waiting).toBe(0)
    expect((await call(route.item, "GET", `/planograms/checks/item?planogramId=${ids.plan}&customerId=${STAR}`)).status).toBe(404)
    asAdmin()
    expect((await call(route.checks, "GET", "/planograms/checks")).body.data.waiting).toBe(1)
  })

  it("adds the week up by the last look, leaves out a photo nobody could judge, and gives each task once", async () => {
    asAdmin()
    const look = async (customerId: string, photoId: string, requestKey: string, over: Json) => {
      const item = (await call(route.item, "GET", `/planograms/checks/item?planogramId=${ids.plan}&customerId=${customerId}`)).body.data
      return call(route.checks, "POST", "", { planogramId: ids.plan, customerId, versionId: item.version.id, visitId: item.visitId, newestPhotoId: photoId, photoId, requestKey, marks: {}, action: "ACCEPT", ...over })
    }
    expect((await look(STAR, "photo-star", "press-star-gap", { marks: { "1:0": { type: "MISSING", present: 0 } }, share: { rival: 4, extraOwn: 2 } })).body.data.percent).toBe(67)
    await photo("photo-corner", CORNER, ELVIN)
    const dark = await look(CORNER, "photo-corner", "press-corner-dark", { action: "FIX", reasons: ["PHOTO_DARK"], share: { rival: 9, extraOwn: 0 } })
    expect(dark.status).toBe(201)

    const week = (await call(route.results, "GET", "/planograms/results")).body.data
    expect(week.stores.map((store: Json) => [store.customerId, store.percent])).toEqual([[STAR, 67], [SUNNY, 100]])
    expect(week).toMatchObject({ percent: 84, previousPercent: null, checkedStores: 2, plannedStores: 3 })
    // 4 of ours in place and 2 outside the plan against 4 of theirs; a store nobody counted has no share, not a full one.
    expect(week.stores.map((store: Json) => store.share)).toEqual([60, null])
    expect(week.share).toBe(60)
    await bypass(async () => {
      const rows: { requestKey: string; rivalFacings: number | null }[] = await prisma.mtmPlanogramCheck.findMany({ where: { organizationId: ORG } })
      expect(rows.filter((row) => row.rivalFacings !== null).map((row) => row.requestKey)).toEqual(["press-star-gap"])
      await expect(prisma.mtmPlanogramCheck.updateMany({ where: { requestKey: "press-star-gap" }, data: { extraOwnFacings: null } })).rejects.toThrow()
    })
    expect(week.products).toMatchObject([{ productId: ids.cream, missing: 1, few: 0, tasked: false }])

    const before = await bypass(() => prisma.mtmTask.count({ where: { organizationId: ORG } }))
    const press = { productId: ids.cream, week: week.week.monday }
    const given = await Promise.all([0, 1].map(() => call(route.results, "POST", "", press)))
    expect(given.map((one) => one.body.data.tasks).sort()).toEqual([0, 1])
    expect(await bypass(() => prisma.mtmTask.count({ where: { organizationId: ORG } }))).toBe(before + 1)
    expect((await call(route.results, "GET", "/planograms/results")).body.data.products[0].tasked).toBe(true)
  })

  it("keeps a product a planogram holds, and takes a deleted planogram off the phone", async () => {
    asAdmin()
    expect((await call(route.product, "DELETE", "", undefined, { id: ids.cream })).body).toMatchObject({ code: "MTM_SHELF_PRODUCT_IN_USE", planograms: ["Baxım bloku"] })
    expect((await call(route.one, "PUT", "", { revision: ids.revision, name: "Baxım rəfi" }, { id: ids.plan })).status).toBe(200)
    asPhone(ELVIN)
    expect((await call(route.phone, "GET", "/mobile/products")).body.data.products[0].name).toBe("Baxım rəfi")
    asAdmin()
    expect((await call(route.one, "DELETE", "", undefined, { id: ids.plan })).status).toBe(200)
    asPhone(ELVIN)
    expect((await call(route.phone, "GET", "/mobile/products")).body.data.products).toEqual([])
    expect(await bypass(() => prisma.mtmPlanogramCheck.count({ where: { organizationId: ORG } }))).toBe(5)
  })

  it("offers an example to show, and takes it away without touching own work", async () => {
    asAdmin(OTHER)
    expect((await call(route.sample, "POST", "/planograms/sample")).body.data.products).toBe(34)
    expect((await call(route.sample, "POST", "/planograms/sample")).body.data.products).toBe(0)
    const list = (await call(route.list, "GET", "/planograms")).body.data
    expect(list.planograms.map((row: Json) => row.name).sort()).toEqual(["Baxım və gigiyena bloku", "Vitaminlər rəfi"])
    expect(list.products.every((product: Json) => product.imageId)).toBe(true)
    // Every example shelf fits: it can be published as it is.
    const { layoutProblem, sizesFrom } = await import("@/lib/mtm/planogram/shelf")
    for (const row of list.planograms) expect(layoutProblem(row.widthMm, row.shelves, sizesFrom(list.products), true)).toBeNull()

    const own = (await call(route.list, "POST", "/planograms", { name: "Öz rəfimiz" })).body.data.id
    const kept = list.products[0].id
    await call(route.one, "PUT", "", { revision: 1, shelves: [{ items: [{ productId: kept, facings: 1 }] }] }, { id: own })
    expect((await call(route.sample, "DELETE", "/planograms/sample")).status).toBe(200)
    const after = (await call(route.list, "GET", "/planograms")).body.data
    expect(after.planograms.map((row: Json) => row.id)).toEqual([own])
    expect(after.products.filter((product: Json) => !product.archivedAt).map((product: Json) => product.id)).toEqual([kept])
    expect(after.hasSample).toBe(false)
  })
})

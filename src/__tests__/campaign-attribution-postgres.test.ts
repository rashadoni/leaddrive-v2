/**
 * Campaign attribution counts itself, on a real Postgres — connected as an
 * application role without BYPASSRLS, the tables under the standard tenant
 * policy, the real routes, only the browser session stubbed.
 *
 * Owner 2026-12-05, mockup «Маркетинг» («Давай»): «Модели атрибуции» left the
 * menu with the note «убрано: считается само». Until then they did not count
 * themselves: touches were recorded on their own, but an organization had no
 * model and the two jobs that compute one were in no crontab, so «Результаты»
 * (/api/v1/campaign-roi) showed attributed revenue only after someone created a
 * model on /attribution/models and pressed «Пересчитать».
 *
 *  - A customer opens a campaign letter (the real tracking pixel), the deal is
 *    won (the real deal PUT), and the scheduled drain — nothing pressed — gives
 *    the organization its default model and computes it: the revenue is in the
 *    campaign-roi answer.
 *  - Two ticks at once make one model and compute it once.
 *  - The next won deal marks the model and the drain takes it; the split runs
 *    across every campaign that touched the customer.
 *  - What marks nothing — a deal created already won, spelled CLOSED_WON, linked
 *    to a campaign by its own field and with no tracked letter — the nightly
 *    sweep counts, and campaign-roi reads it as won.
 *  - An organization without campaigns gets no model; one that archived its
 *    models is not given one behind its back; another tenant sees none of this.
 *
 * Set CAMPAIGN_ATTRIBUTION_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55521:5432 postgres:16
 *   CAMPAIGN_ATTRIBUTION_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55521/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Campaign attribution
 * database gate»), where `CAMPAIGN_ATTRIBUTION_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CAMPAIGN_ATTRIBUTION_TEST_DATABASE_URL
if (!adminUrl && process.env.CAMPAIGN_ATTRIBUTION_DB_GATE === "required") {
  throw new Error("CAMPAIGN_ATTRIBUTION_TEST_DATABASE_URL is required by the campaign attribution database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CAMPAIGN_ATTRIBUTION_TEST_DATABASE_URL
  if (!admin) return null
  const name = `campaign_attribution_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "campaign-attribution-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.CRON_SECRET = "campaign-attribution-cron-secret"
  return { name, role, adminDb: db.toString() }
})

vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  createNotification: vi.fn(async () => ({ id: "n" })),
}))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
vi.mock("@/lib/slack", () => ({ sendSlackNotification: vi.fn(async () => {}), formatDealNotification: vi.fn(() => "") }))

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = [
  "campaigns",
  "contacts",
  "deals",
  "email_logs",
  "pipeline_stages",
  "attribution_models",
  "campaign_touchpoints",
  "campaign_influences",
  "attribution_calculation_runs",
  "field_permissions",
  "audit_logs",
]

const ORG = "org-attr" // Kafe Bakı: campaigns, letters, deals
const QUIET = "org-attr-quiet" // no campaign at all
const DECIDED = "org-attr-decided" // runs campaigns, archived its only model
const MANAGER = "user-attr-manager"
const CAMPAIGN_A = "camp-attr-new-year"
const CAMPAIGN_B = "camp-attr-spring"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "campaign-attribution-schema-")), "schema.prisma")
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
/**
 * What `db push` cannot make, taken from the migrations themselves: the CHECKs,
 * one default model per organization (a partial unique index), the model's
 * lifecycle trigger, and the touchpoint idempotency key.
 */
function attributionConstraints(): string {
  const read = (migration: string) => readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  const base = read("20260519130000_marketing_attribution")
  const pick = (text: string, pattern: RegExp) => {
    const found = text.match(pattern)
    if (!found?.length) throw new Error(`migration statement not found: ${pattern}`)
    return found.join("\n")
  }
  return [
    pick(base, /ALTER TABLE "attribution_models"\s+ADD CONSTRAINT "attribution_models_\w+_check"[\s\S]*?;/g),
    pick(base, /CREATE UNIQUE INDEX "attribution_models_org_default_uniq"[\s\S]*?;/),
    pick(base, /CREATE OR REPLACE FUNCTION attribution_models_lifecycle_fn\(\)[\s\S]*?\$\$ LANGUAGE plpgsql;/),
    pick(base, /CREATE TRIGGER attribution_models_lifecycle_trigger[\s\S]*?;/),
    pick(base, /ALTER TABLE "campaign_influences"\s+ADD CONSTRAINT "campaign_influences_\w+_check"[\s\S]*?;/g),
    pick(read("20260615140000_campaign_influence_kind"), /ALTER TABLE "campaign_influences"\s+ADD CONSTRAINT "campaign_influences_kind_check"[\s\S]*?;/),
    pick(read("20260614000000_attribution_writepath"), /CREATE UNIQUE INDEX "campaign_touchpoints_org_source_key_uniq"[\s\S]*?;/),
  ].join("\n")
}

;(scratch ? describe : describe.skip)("campaign attribution counts itself — a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let pixel!: typeof import("@/app/api/v1/tracking/open/route")
  let deal!: typeof import("@/app/api/v1/deals/[id]/route")
  let roi!: typeof import("@/app/api/v1/campaign-roi/route")
  let drainRoute!: typeof import("@/app/api/cron/attribution-drain/route")
  let sweepRoute!: typeof import("@/app/api/cron/attribution-recompute/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const asManager = (orgId = ORG) => {
    browser.current = { orgId, userId: MANAGER, role: "manager", email: "m@attr.test", name: "Menecer", principalType: "session" }
  }
  const cron = async (route: { POST: (req: NextRequest) => Promise<Response> }, endpoint: string) => {
    const res = await route.POST(new NextRequest(`http://localhost:3002${endpoint}`, { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET! } }))
    return { status: res.status, body: await res.json() }
  }
  const drain = () => cron(drainRoute, "/api/cron/attribution-drain")
  const sweep = () => cron(sweepRoute, "/api/cron/attribution-recompute")
  const results = async (orgId = ORG) => {
    asManager(orgId)
    const res = await roi.GET(new NextRequest("http://localhost:3000/api/v1/campaign-roi"))
    expect(res.status).toBe(200)
    return (await res.json()).data as {
      campaigns: { id: string; revenue: { currency: string; value: number }[]; attributedRevenue: { currency: string; value: number }[] }[]
      summary: { attributedRevenue: { currency: string; value: number }[]; attributionModel: { name: string; modelType: string } | null }
    }
  }
  /** Money per currency, as the screen shows it (the bucket's row count aside). */
  const money = (buckets: { currency: string; value: number }[] | undefined) => (buckets ?? []).map(({ currency, value }) => ({ currency, value }))
  const attributed = (data: Awaited<ReturnType<typeof results>>, campaignId: string) =>
    money(data.campaigns.find((c) => c.id === campaignId)?.attributedRevenue)
  const direct = (data: Awaited<ReturnType<typeof results>>, campaignId: string) => money(data.campaigns.find((c) => c.id === campaignId)?.revenue)
  const opens = async (logId: string) => {
    const before = await bypass(() => prisma.campaignTouchpoint.count({ where: { organizationId: ORG } }))
    const res = await pixel.GET(new NextRequest(`http://localhost:3000/api/v1/tracking/open?logId=${logId}`))
    expect(res.headers.get("content-type")).toBe("image/gif")
    // The pixel records the touch fire-and-forget, after its answer.
    for (let i = 0; i < 100; i++) {
      if ((await bypass(() => prisma.campaignTouchpoint.count({ where: { organizationId: ORG } }))) > before) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`the open of ${logId} recorded no touch`)
  }
  const wins = async (dealId: string) => {
    asManager()
    const res = await deal.PUT(
      new NextRequest(`http://localhost:3000/api/v1/deals/${dealId}`, { method: "PUT", body: JSON.stringify({ stage: "WON" }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id: dealId }) },
    )
    expect(res.status).toBe(200)
  }
  const modelsOf = (orgId: string) =>
    bypass(() => prisma.attributionModel.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, modelType: true, status: true, isDefault: true, recomputeRequestedAt: true } }))
  const runsOf = (modelId: string) => bypass(() => prisma.attributionCalculationRun.findMany({ where: { modelId }, select: { status: true, triggerSource: true } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'campaign-attribution-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, attributionConstraints())
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    // Anything that would leave the machine answers here instead.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    pixel = await import("@/app/api/v1/tracking/open/route")
    deal = await import("@/app/api/v1/deals/[id]/route")
    roi = await import("@/app/api/v1/campaign-roi/route")
    drainRoute = await import("@/app/api/cron/attribution-drain/route")
    sweepRoute = await import("@/app/api/cron/attribution-recompute/route")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Kafe Bakı", slug: ORG, modules: { crm: true, marketing: true }, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: QUIET, name: "Sakit", slug: QUIET, modules: { crm: true } } })
      await prisma.organization.create({ data: { id: DECIDED, name: "Qərarlı", slug: DECIDED, modules: { crm: true, marketing: true } } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@attr.test", name: "Menecer", passwordHash: "x", role: "manager" } })

      for (const [id, name] of [[CAMPAIGN_A, "Yeni il"], [CAMPAIGN_B, "Bahar"]] as const) {
        await prisma.campaign.create({ data: { id, organizationId: ORG, name, type: "email", status: "sent", budget: 100, sentAt: new Date() } })
      }
      await prisma.campaign.create({ data: { id: "camp-decided", organizationId: DECIDED, name: "Payız", type: "email", status: "sent" } })
      await prisma.attributionModel.create({
        data: { organizationId: DECIDED, name: "Old", modelType: "first_touch", status: "archived", archivedAt: new Date() },
      })

      await prisma.contact.createMany({
        data: [
          { id: "c-anar", organizationId: ORG, fullName: "Anar", email: "anar@x.test" },
          { id: "c-bela", organizationId: ORG, fullName: "Bela", email: "bela@x.test" },
          { id: "c-cavid", organizationId: ORG, fullName: "Cavid", email: "cavid@x.test" },
        ],
      })
      await prisma.emailLog.createMany({
        data: [
          { id: "log-anar-a", organizationId: ORG, fromEmail: "news@kafe.test", toEmail: "anar@x.test", campaignId: CAMPAIGN_A, contactId: "c-anar" },
          { id: "log-bela-a", organizationId: ORG, fromEmail: "news@kafe.test", toEmail: "bela@x.test", campaignId: CAMPAIGN_A, contactId: "c-bela" },
          { id: "log-bela-b", organizationId: ORG, fromEmail: "news@kafe.test", toEmail: "bela@x.test", campaignId: CAMPAIGN_B, contactId: "c-bela" },
        ],
      })
      // Open deals, none linked to a campaign: whatever a campaign earns from
      // them is attribution, not the direct figure.
      await prisma.deal.createMany({
        data: [
          { id: "deal-anar", organizationId: ORG, name: "Ziyafət", stage: "PROPOSAL", valueAmount: 1000, currency: "AZN", contactId: "c-anar" },
          { id: "deal-bela", organizationId: ORG, name: "Korporativ", stage: "NEGOTIATION", valueAmount: 600, currency: "AZN", contactId: "c-bela" },
        ],
      })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("before anything ran, «Результаты» has no attribution to show", async () => {
    const data = await results()
    expect(data.summary.attributionModel).toBeNull()
    expect(data.summary.attributedRevenue).toEqual([])
  })

  it("a letter opened and the deal won — the drain, nothing pressed, puts the revenue in «Результаты»", async () => {
    await opens("log-anar-a")
    await wins("deal-anar")
    // No model yet, so winning marked nothing: the default model is the drain's.
    expect(await modelsOf(ORG)).toEqual([])

    // Two ticks at once (a slow tick overlapping the next one).
    const [first, second] = await Promise.all([drain(), drain()])
    expect([first.status, second.status]).toEqual([200, 200])

    const models = await modelsOf(ORG)
    expect(models).toEqual([
      expect.objectContaining({ name: "Bütün təmaslar (standart)", modelType: "linear", status: "active", isDefault: true, recomputeRequestedAt: null }),
    ])
    expect(await runsOf(models[0].id)).toEqual([{ status: "succeeded", triggerSource: "cron" }])

    const data = await results()
    expect(data.summary.attributionModel).toEqual({ name: "Bütün təmaslar (standart)", modelType: "linear" })
    expect(attributed(data, CAMPAIGN_A)).toEqual([{ currency: "AZN", value: 1000 }])
    expect(attributed(data, CAMPAIGN_B)).toEqual([])
    // The deal names no campaign: the direct figure stays empty.
    expect(direct(data, CAMPAIGN_A)).toEqual([])
    expect(money(data.summary.attributedRevenue)).toEqual([{ currency: "AZN", value: 1000 }])
  })

  it("the next won deal marks the model and the drain splits it between the campaigns that touched the customer", async () => {
    await opens("log-bela-a")
    await opens("log-bela-b")
    await wins("deal-bela")
    const [model] = await modelsOf(ORG)
    expect(model.recomputeRequestedAt).toBeInstanceOf(Date)

    const tick = await drain()
    expect(tick.body).toMatchObject({ ok: true, defaultModelsCreated: 0, modelsRun: 1, succeeded: 1 })
    expect((await modelsOf(ORG))[0].recomputeRequestedAt).toBeNull()

    const data = await results()
    expect(attributed(data, CAMPAIGN_A)).toEqual([{ currency: "AZN", value: 1300 }])
    expect(attributed(data, CAMPAIGN_B)).toEqual([{ currency: "AZN", value: 300 }])

    // Nothing new to compute: the next tick runs no model.
    expect((await drain()).body).toMatchObject({ modelsRun: 0 })
  })

  it("a deal created already won as CLOSED_WON, linked by its own field, no letter: the nightly sweep counts it", async () => {
    await bypass(() =>
      prisma.deal.create({
        data: { id: "deal-cavid", organizationId: ORG, name: "Toy", stage: "CLOSED_WON", valueAmount: 400, currency: "AZN", contactId: "c-cavid", campaignId: CAMPAIGN_B },
      }),
    )
    // Created, not moved: nothing is marked, the drain has nothing to do.
    expect((await drain()).body).toMatchObject({ modelsRun: 0 })
    expect(attributed(await results(), CAMPAIGN_B)).toEqual([{ currency: "AZN", value: 300 }])

    const night = await sweep()
    expect(night.body).toMatchObject({ ok: true, modelsRun: 1, succeeded: 1, failed: 0 })

    const data = await results()
    // Direct revenue already counted CLOSED_WON as won; attribution now agrees.
    expect(direct(data, CAMPAIGN_B)).toEqual([{ currency: "AZN", value: 400 }])
    expect(attributed(data, CAMPAIGN_B)).toEqual([{ currency: "AZN", value: 700 }])
    expect(money(data.summary.attributedRevenue)).toEqual([{ currency: "AZN", value: 2000 }])
  })

  it("no campaign, no model; an archived model is a decision; another tenant sees nothing", async () => {
    expect(await modelsOf(QUIET)).toEqual([])
    expect(await modelsOf(DECIDED)).toEqual([expect.objectContaining({ name: "Old", status: "archived" })])

    const other = await results(DECIDED)
    expect(other.summary.attributionModel).toBeNull()
    expect(other.campaigns.map((c) => c.id)).toEqual(["camp-decided"])
    expect(other.summary.attributedRevenue).toEqual([])
  })
})

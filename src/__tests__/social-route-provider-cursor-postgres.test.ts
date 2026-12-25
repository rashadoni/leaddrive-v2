/**
 * A source's route/provider cursor, written on a real Postgres under the
 * production row-level security.
 *
 * `advanceMonitoringRouteProviderCursor` stores the cursor with
 * `jsonb_build_object(...)`, which is VARIADIC "any": Postgres takes each
 * argument's type from the argument itself. Prisma binds a string as text and a
 * JS `null` with no type, so until 2026-10-19 a cursor without a target
 * scenario or without an archive start failed the whole statement:
 *
 *   ERROR: could not determine data type of parameter $8   (42P18)
 *
 * Only a manual archive run sets both. Every scheduled Google Alerts run that
 * read feed entries lost its checkpoint this way on prod (logged and carried
 * on), and an Apify discovery run without a target scenario failed its
 * persistence fence: the result webhook answered 500 and the run stayed
 * IMPORTING, with reconciliation failing the same way on every retry. The unit
 * tests mock Prisma, so the statement had never been sent with those arguments.
 *
 * The real Apify result webhook runs against a scratch database built from
 * schema.prisma. Every tenant table gets the production `tenant_isolation`
 * policy (scripts/rls/enable-batch-*.sql) except the ones production still
 * leaves without RLS, and the application connects as a role the policies
 * apply to. Only outbound side effects are stubbed: Apify's API answers from
 * `fetch`, and workflows, webhooks and notifications do nothing.
 *
 * Set SOCIAL_ROUTE_CURSOR_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   SOCIAL_ROUTE_CURSOR_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and again in
 * the deploy («Social route provider cursor database gate»), where
 * `SOCIAL_ROUTE_CURSOR_DB_GATE=required` turns a missing URL into a failure.
 * The deploy's database is a plain `postgres:16`, the pull-request one has
 * pgvector; it passes on both.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.SOCIAL_ROUTE_CURSOR_TEST_DATABASE_URL
if (!adminUrl && process.env.SOCIAL_ROUTE_CURSOR_DB_GATE === "required") {
  throw new Error("SOCIAL_ROUTE_CURSOR_TEST_DATABASE_URL is required by the social route provider cursor database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.SOCIAL_ROUTE_CURSOR_TEST_DATABASE_URL
  if (!admin) return null
  const name = `social_route_cursor_${process.pid}`
  const role = `social_route_cursor_app_${process.pid}`
  // A password for a role that lives only as long as this scratch database.
  const password = `scratch-${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb.toString())
  app.username = role
  app.password = password
  // `@/lib/prisma` builds its client from DATABASE_URL on first import, which
  // happens after the database and the role exist (dynamic imports below).
  process.env.DATABASE_URL = app.toString()
  // The key the Apify webhook secrets are signed with.
  process.env.NEXTAUTH_SECRET = `nextauth-${process.pid}`
  // No sentiment model: the mentions are classified without an outbound call.
  delete process.env.ANTHROPIC_API_KEY
  return { name, role, password, adminDbUrl: adminDb.toString() }
})

vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => undefined) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => undefined) }))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => undefined) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-route-cursor"
const OTHER_ORG = "org-route-cursor-other"
const SCENARIO = `scenario-${ORG}`
const ADAPTER = "APIFY_ASYNC"
const ARCHIVE_START = "2026-07-01T00:00:00.000Z"

/** Tenant tables production still has without RLS (docs/rls-rollout-runbook.md). */
const NO_RLS_IN_PRODUCTION = [
  "advisor_playbooks", "advisor_signal_snapshots", "business_hours", "channel_connections",
  "conversation_flows", "conversation_flow_runs", "leaderboard_config", "leaderboard_snapshots",
  "loyalty_redemptions", "loyalty_rewards", "message_snippets", "team_queues", "ticket_categories",
  "ticket_closure_requests",
]

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) {
    throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
  }
}

const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

/**
 * The schema as `db push` can build it on any Postgres. Two knowledge-base
 * tables carry a pgvector column; the pull-request database has that extension
 * and a plain `postgres:16` does not. Nothing here reads those columns.
 */
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "social-route-cursor-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/** Apify as the cheap-supplier cases see it: every start is kept, and each case says what comes back. */
type ApifyStart = { actor: string; build: string | null; capUsd: number; input: Record<string, any> }
const apify = {
  starts: [] as ApifyStart[],
  datasets: new Map<string, unknown[]>(),
  says: new Map<string, string>(),
  answer: (_start: ApifyStart): { refused?: number; items?: unknown[]; says?: string } => ({ items: [] }),
}

const hourAgo = () => new Date(Date.now() - 60 * 60_000).toISOString()

/** What Apify's dataset holds for the run `ext-<key>`: one Instagram post naming the brand. */
const apifyItem = (key: string) => ({
  id: `zorbex-${key}`,
  url: `https://www.instagram.com/p/ZORBEX-${key}/`,
  caption: `Zorbex opens a new store in Baku (${key})`,
  timestamp: hourAgo(),
  ownerUsername: `shopper_${key}`,
})

type StoredSettings = Record<string, unknown> & {
  searchIndex?: Record<string, unknown> & {
    routeProviderCursors?: Record<string, Record<string, unknown>>
  }
}

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("social monitoring route/provider cursors on a real Postgres with RLS", () => {
  type AppPrisma = typeof import("@/lib/prisma").prisma
  let prisma!: AppPrisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant!: typeof import("@/lib/rls-context").runWithTenant
  let hmacToken!: typeof import("@/lib/secure-token").hmacToken
  let cursors!: typeof import("@/lib/social/archive-provider-window")
  let apifyPOST!: typeof import("@/app/api/v1/social/providers/apify/webhook/route").POST
  let sourceNumber = 0

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(
      ["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"],
      { ...process.env, DATABASE_URL: scratch!.adminDbUrl },
    )
    const excluded = NO_RLS_IN_PRODUCTION.map((table) => `'${table}'`).join(", ")
    sql(scratch!.adminDbUrl, `
      CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS;
      GRANT USAGE ON SCHEMA public TO "${scratch!.role}";
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";
      DO $rls$
      DECLARE t text;
      BEGIN
        FOR t IN
          SELECT table_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'organizationId' AND table_name NOT IN (${excluded})
        LOOP
          EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
          EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
          EXECUTE format($policy$CREATE POLICY tenant_isolation ON public.%I
            USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
            WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')$policy$, t);
        END LOOP;
      END
      $rls$;`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.origin === "https://api.apify.com") {
        const start = url.pathname.match(/^\/v2\/acts\/(.+)\/runs$/)
        if (start) {
          const asked: ApifyStart = {
            actor: decodeURIComponent(start[1]).replace("~", "/"),
            build: url.searchParams.get("build"),
            capUsd: Number(url.searchParams.get("maxTotalChargeUsd")),
            input: JSON.parse(String(init?.body)),
          }
          apify.starts.push(asked)
          const answer = apify.answer(asked)
          if (answer.refused) return Response.json({ error: { type: "actor-not-found" } }, { status: answer.refused })
          const key = `cheap-${apify.datasets.size}`
          apify.datasets.set(key, answer.items ?? [])
          if (answer.says) apify.says.set(key, answer.says)
          return Response.json({ data: { id: `ext-${key}`, defaultDatasetId: `ds-${key}` } }, { status: 201 })
        }
        const run = url.pathname.match(/^\/v2\/actor-runs\/ext-(.+)$/)
        if (run) return Response.json({ data: { status: "SUCCEEDED", statusMessage: apify.says.get(decodeURIComponent(run[1])), defaultDatasetId: `ds-${decodeURIComponent(run[1])}` } })
        const items = url.pathname.match(/^\/v2\/datasets\/ds-(.+)\/items$/)
        const kept = items && apify.datasets.get(decodeURIComponent(items[1]))
        if (kept) return Response.json(kept)
        if (items) return Response.json([apifyItem(decodeURIComponent(items[1]))])
      }
      throw new Error(`unexpected outbound request to ${url}`)
    })
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    hmacToken = (await import("@/lib/secure-token")).hmacToken
    cursors = await import("@/lib/social/archive-provider-window")
    apifyPOST = (await import("@/app/api/v1/social/providers/apify/webhook/route")).POST

    for (const id of [ORG, OTHER_ORG]) {
      await bypass(() => prisma.organization.create({
        data: { id, name: `Tenant ${id}`, slug: id, settings: {}, features: ["social"] },
      }))
    }
    await bypass(() => prisma.channelConfig.create({
      data: {
        organizationId: ORG,
        channelType: "social_monitoring",
        configName: "Monitoring providers",
        apiKey: "apify-test-token",
        settings: { searchIndex: { enabled: true, provider: "apify" } },
      },
    }))
    await bypass(() => prisma.channelConfig.create({
      data: {
        organizationId: ORG,
        channelType: "social_monitoring",
        configName: "Monitoring scenarios",
        settings: {
          scenarios: [{ id: SCENARIO, name: "Zorbex", status: "active", platforms: ["instagram"], search: { keywords: ["zorbex"] } }],
        },
      },
    }))
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  /** An Instagram keyword source collected through Apify, with a route plan of its own. */
  async function seedSource(settings: Record<string, unknown> = {}, organizationId = ORG) {
    sourceNumber += 1
    const source = await bypass(() => prisma.monitoringSource.create({
      data: {
        organizationId,
        platform: "instagram",
        sourceType: "keyword",
        collectionMode: "search_index",
        // One source per case; the query is unique per organization and mode.
        query: `Zorbex ${sourceNumber}`,
        keywords: ["Zorbex"],
        settings: settings as never,
      },
    }))
    const routePlan = await bypass(() => prisma.sourceRoutePlan.create({
      data: {
        organizationId,
        routeKey: `route-${sourceNumber}`,
        sourceId: source.id,
        platform: "instagram",
        capability: "DISCOVER_POSTS",
        contentScope: "PUBLIC",
        primaryAdapter: ADAPTER,
        acquisitionMode: "APIFY_FALLBACK",
        policyVersion: "test",
        reason: "test",
      },
    }))
    return { sourceId: source.id, routePlanId: routePlan.id }
  }

  async function storedSettings(sourceId: string): Promise<StoredSettings> {
    const source = await bypass(() => prisma.monitoringSource.findUniqueOrThrow({
      where: { id: sourceId },
      select: { settings: true },
    }))
    return source.settings as unknown as StoredSettings
  }

  describe("advanceMonitoringRouteProviderCursor", () => {
    const until = new Date("2026-10-19T07:34:06.000Z")

    // Every combination of the two values a caller may leave empty. Before the
    // fix only the last one could be stored.
    it.each([
      {
        name: "a scheduled run without a target scenario or an archive start",
        scope: { fullArchiveRun: false, targetScenarioId: undefined, archiveStartAt: undefined },
        stored: { fullArchiveRun: false, targetScenarioId: null, archiveStartAt: null },
      },
      {
        name: "a scheduled run of a source with an archive start (Google Alerts RSS)",
        scope: { fullArchiveRun: false, targetScenarioId: undefined, archiveStartAt: new Date(ARCHIVE_START) },
        stored: { fullArchiveRun: false, targetScenarioId: null, archiveStartAt: ARCHIVE_START },
      },
      {
        name: "a targeted run whose scenario has no archive start (explicit null)",
        scope: { fullArchiveRun: false, targetScenarioId: SCENARIO, archiveStartAt: null },
        stored: { fullArchiveRun: false, targetScenarioId: SCENARIO, archiveStartAt: null },
      },
      {
        name: "a manual archive run (both set)",
        scope: { fullArchiveRun: true, targetScenarioId: SCENARIO, archiveStartAt: ARCHIVE_START },
        stored: { fullArchiveRun: true, targetScenarioId: SCENARIO, archiveStartAt: ARCHIVE_START },
      },
    ])("stores the cursor of $name", async ({ scope, stored }) => {
      const { sourceId, routePlanId } = await seedSource({
        scenarioId: SCENARIO,
        searchIndex: { fetchAfter: "2026-10-01T00:00:00.000Z" },
      })
      const key = cursors.archiveProviderCursorKey({ routePlanId, adapterKey: ADAPTER, ...scope })

      const updated = await tenant(ORG, () => cursors.advanceMonitoringRouteProviderCursor({
        organizationId: ORG,
        sourceId,
        routePlanId,
        adapterKey: ADAPTER,
        ...scope,
        until,
        reason: "apify_discovery_imported",
      }))

      expect(updated).toBe(1)
      const settings = await storedSettings(sourceId)
      expect(settings.searchIndex?.routeProviderCursors).toEqual({
        [key]: {
          fetchAfter: until.toISOString(),
          updatedAt: expect.any(String),
          reason: "apify_discovery_imported",
          routePlanId,
          adapterKey: ADAPTER,
          ...stored,
        },
      })
      // The merge leaves everything else the source carries where it was.
      expect(settings).toMatchObject({ scenarioId: SCENARIO, searchIndex: { fetchAfter: "2026-10-01T00:00:00.000Z" } })
      // What was written is what the next run reads back as its lower bound.
      expect(cursors.routeProviderCursorFetchAfterForSource(settings, { routePlanId, adapterKey: ADAPTER, ...scope }))
        .toEqual(until)
    })

    it("only moves forward, keeps another route's cursor, and leaves another organization's source alone", async () => {
      const { sourceId, routePlanId } = await seedSource({
        searchIndex: { routeProviderCursors: { "other-route:GOOGLE_ALERTS_RSS": { fetchAfter: "2026-10-10T00:00:00.000Z" } } },
      })
      const advance = (to: string, organizationId = ORG, id = sourceId) => tenant(organizationId, () =>
        cursors.advanceMonitoringRouteProviderCursor({
          organizationId,
          sourceId: id,
          routePlanId,
          adapterKey: ADAPTER,
          until: new Date(to),
          reason: "scheduled_route_package_persisted",
        }))

      expect(await advance("2026-10-19T07:34:06.000Z")).toBe(1)
      expect(await advance("2026-10-19T07:34:06.000Z")).toBe(0)
      expect(await advance("2026-10-18T00:00:00.000Z")).toBe(0)
      expect(await advance("2026-10-19T08:00:00.000Z")).toBe(1)
      const other = await seedSource({}, OTHER_ORG)
      expect(await advance("2026-10-19T09:00:00.000Z", ORG, other.sourceId)).toBe(0)

      expect((await storedSettings(sourceId)).searchIndex?.routeProviderCursors).toEqual({
        "other-route:GOOGLE_ALERTS_RSS": { fetchAfter: "2026-10-10T00:00:00.000Z" },
        [`${routePlanId}:${ADAPTER}`]: expect.objectContaining({
          fetchAfter: "2026-10-19T08:00:00.000Z",
          targetScenarioId: null,
          archiveStartAt: null,
        }),
      })
      expect((await storedSettings(other.sourceId)).searchIndex).toBeUndefined()
    })
  })

  describe("advanceMonitoringSourceFetchAfter", () => {
    it("stores the source-wide watermark and only moves it forward", async () => {
      const { sourceId } = await seedSource({ scenarioId: SCENARIO })
      const advance = (to: string) => tenant(ORG, () => cursors.advanceMonitoringSourceFetchAfter({
        organizationId: ORG,
        sourceId,
        until: new Date(to),
        reason: "provider_window_complete",
      }))

      expect(await advance("2026-10-19T07:34:06.000Z")).toBe(1)
      expect(await advance("2026-10-18T00:00:00.000Z")).toBe(0)

      const settings = await storedSettings(sourceId)
      expect(settings.searchIndex).toEqual({
        fetchAfter: "2026-10-19T07:34:06.000Z",
        fetchAfterUpdatedAt: expect.any(String),
        fetchAfterReason: "provider_window_complete",
      })
      expect(settings.scenarioId).toBe(SCENARIO)
    })
  })

  describe("the Apify result webhook for a discovery run", () => {
    type ApifyRun = { key: string; runId: string; secret: string; sourceId: string; routePlanId: string; until: string }

    /** A discovery run of its own source that has finished on Apify's side and will call back. */
    async function apifyRunFinished(
      key: string,
      cursorScope?: { targetScenarioId: string; archiveStartAt: string },
    ): Promise<ApifyRun> {
      const { sourceId, routePlanId } = await seedSource()
      const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
      const collectorRun = await bypass(() => prisma.collectorRun.create({
        data: { organizationId: ORG, sourceId, claimToken: `claim-${key}`, claimVersion: 1, leaseExpiresAt: tomorrow },
      }))
      const idempotencyKey = `apify:${key}`
      const secret = `apify-webhook-secret-${key}`
      const until = new Date().toISOString()
      const run = await bypass(() => prisma.socialProviderRun.create({
        data: {
          organizationId: ORG,
          sourceId,
          routePlanId,
          collectorRunId: collectorRun.id,
          providerKey: "APIFY",
          adapterKey: ADAPTER,
          phase: "DISCOVER_CANDIDATE_POSTS",
          status: "RUNNING",
          schemaVersion: "social-observation-v2.1",
          externalRunId: `ext-${key}`,
          actorId: "apify/instagram-scraper",
          idempotencyKey,
          inputHash: `input-${key}`,
          webhookSecretHash: hmacToken(secret, `apify-webhook:${ORG}:${idempotencyKey}`),
          maxTotalChargeUsd: 1,
          maxItems: 50,
          timeoutSeconds: 900,
          purgeAt: tomorrow,
          inputSnapshot: {
            leadDriveSuppressDependentPaidRuns: true,
            ...(cursorScope ? { leadDriveProviderCursorScope: cursorScope } : {}),
            leadDriveProviderWindow: {
              since: new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(),
              until,
            },
          },
        },
      }))
      return { key, runId: run.id, secret, sourceId, routePlanId, until }
    }

    async function apifyCallsBack(run: ApifyRun) {
      const response = await apifyPOST(new NextRequest(
        `http://localhost/api/v1/social/providers/apify/webhook?runId=${run.runId}`,
        { method: "POST", headers: { "x-leaddrive-apify-secret": run.secret } },
      ))
      return { status: response.status, body: await response.json() as unknown }
    }

    async function storedRun(run: ApifyRun) {
      return bypass(() => prisma.socialProviderRun.findUniqueOrThrow({
        where: { id: run.runId },
        select: { status: true, acceptedCount: true, lastError: true },
      }))
    }

    async function storedMentions(run: ApifyRun) {
      const rows = await bypass(() => prisma.socialMention.findMany({
        where: { organizationId: ORG, platform: "instagram", externalId: `apify:zorbex-${run.key}` },
        select: { externalId: true },
      }))
      return rows.map((row: { externalId: string }) => row.externalId)
    }

    const importedAnswer = { status: 200, body: { success: true, data: { status: "IMPORTED", imported: 1 } } }

    it("imports a run started for a scenario with an archive start, and stores the cursor (the case that always worked)", async () => {
      const run = await apifyRunFinished("targeted", { targetScenarioId: SCENARIO, archiveStartAt: ARCHIVE_START })

      expect(await apifyCallsBack(run)).toEqual(importedAnswer)

      expect(await storedRun(run)).toEqual({ status: "IMPORTED", acceptedCount: 1, lastError: null })
      expect(await storedMentions(run)).toEqual(["apify:zorbex-targeted"])
      expect((await storedSettings(run.sourceId)).searchIndex?.routeProviderCursors).toEqual({
        [`${run.routePlanId}:${ADAPTER}`]: {
          fetchAfter: run.until,
          updatedAt: expect.any(String),
          reason: "apify_discovery_imported",
          routePlanId: run.routePlanId,
          adapterKey: ADAPTER,
          fullArchiveRun: false,
          targetScenarioId: SCENARIO,
          archiveStartAt: ARCHIVE_START,
        },
      })
    }, 60_000)

    it("imports a run with no target scenario and no archive start, and stores its cursor with both empty", async () => {
      // Until 2026-10-19 this answered 500 and the run stayed IMPORTING: the
      // cursor update inside the persistence fence failed with 42P18.
      const run = await apifyRunFinished("untargeted")

      expect(await apifyCallsBack(run)).toEqual(importedAnswer)

      expect(await storedRun(run)).toEqual({ status: "IMPORTED", acceptedCount: 1, lastError: null })
      expect(await storedMentions(run)).toEqual(["apify:zorbex-untargeted"])
      expect((await storedSettings(run.sourceId)).searchIndex?.routeProviderCursors).toEqual({
        [`${run.routePlanId}:${ADAPTER}`]: {
          fetchAfter: run.until,
          updatedAt: expect.any(String),
          reason: "apify_discovery_imported",
          routePlanId: run.routePlanId,
          adapterKey: ADAPTER,
          fullArchiveRun: false,
          targetScenarioId: null,
          archiveStartAt: null,
        },
      })
    }, 60_000)
  })

  describe("the cheap TikTok and Instagram search of a switched brand", () => {
    const CHEAP = "org-cheap-supplier"
    const SUBJECT = "subject-zorbex"
    let importRun!: typeof import("@/lib/social/apify-async-adapter").importApifyProviderRun
    let collect!: typeof import("@/lib/social/apify-async-adapter").runApifyAsyncCollector
    let notified!: ReturnType<typeof vi.fn>
    let made = 0

    const tiktokRow = (phrase: string, id: string, overrides: Record<string, unknown> = {}) => ({
      inputSource: phrase, keyword: phrase, id, title: `Zorbex açıldı ${id}`, views: 900, likes: 40, comments: 3, shares: 1,
      emails: ["someone@example.com"], phones: ["+994500000000"],
      channel: { id: "c1", name: "Shopper", username: "shopper", url: "https://www.tiktok.com/@shopper", avatar: "https://cdn.test/a.jpg" },
      uploadedAtFormatted: new Date(Date.now() - 3_600_000).toISOString(),
      video: { url: "https://cdn.test/v.mp4", cover: "https://cdn.test/c.jpg" },
      postPage: `https://www.tiktok.com/@shopper/video/${id}`,
      ...overrides,
    })
    const nothing = { noResults: true }

    beforeAll(async () => {
      process.env.SOCIAL_MONITORING_ENFORCE_USD_BUDGETS = "1"
      ;({ importApifyProviderRun: importRun, runApifyAsyncCollector: collect } = await import("@/lib/social/apify-async-adapter"))
      notified = (await import("@/lib/notifications")).createNotification as unknown as ReturnType<typeof vi.fn>
      await bypass(() => prisma.organization.create({
        data: {
          id: CHEAP, name: "Cheap", slug: CHEAP, features: ["social"],
          settings: { socialMonitoringPaidRuns: {
            maxPerRunUsd: 0, dailyRunQuota: 100, dailyBudgetUsd: 0, monthlyBudgetUsd: 0, emergencyStopped: false,
            manualRunsEnabled: true, clientFundedManualRunsEnabled: true, authorizedAt: new Date().toISOString(), authorizedBy: "admin", policyVersion: 59,
          } },
        },
      }))
      await bypass(() => prisma.user.create({
        data: { organizationId: CHEAP, email: "admin@cheap.test", name: "Admin", role: "admin", passwordHash: "x", isActive: true },
      }))
    })

    async function search(platform: "tiktok" | "instagram" | "facebook", options: { switched?: boolean } = {}) {
      made += 1
      apify.starts.length = 0
      notified.mockClear()
      const settings = { searchIndex: {
        enabled: true, provider: "apify", ...(options.switched === false ? {} : { cheapSupplierSubjectIds: [SUBJECT] }),
      } }
      await bypass(async () => {
        await prisma.channelConfig.deleteMany({ where: { organizationId: CHEAP } })
        await prisma.aiAlert.deleteMany({ where: { organizationId: CHEAP } })
        // A query is one source's own.
        await prisma.monitoringSource.updateMany({ where: { organizationId: CHEAP, query: "zorbex" }, data: { query: `done-${made}` } })
        await prisma.channelConfig.create({ data: {
          organizationId: CHEAP, channelType: "social_monitoring", configName: "Monitoring providers", apiKey: "t", settings,
        } })
      })
      const source = await bypass(() => prisma.monitoringSource.create({ data: {
        organizationId: CHEAP, platform, sourceType: "keyword", collectionMode: "search_index", query: "zorbex", handle: `h${made}`,
        settings: {
          canonicalBrandQuery: true, searchFanOutTerms: ["Zorbex Baku", "zorbexaz"],
          scenarioLinks: [{ scenarioId: "s1", subjectId: SUBJECT }],
        },
      } }))
      const plan = await bypass(() => prisma.sourceRoutePlan.create({ data: {
        organizationId: CHEAP, routeKey: `cheap-${made}`, sourceId: source.id, platform, capability: "DISCOVER_POSTS",
        contentScope: "PUBLIC", primaryAdapter: ADAPTER, acquisitionMode: "APIFY_FALLBACK", policyVersion: "test", reason: "test",
        budget: { maxItems: 50 }, freshnessMinutes: 1440,
      } }))
      const pass = async () => {
        const collector = await bypass(() => prisma.collectorRun.create({
          data: { organizationId: CHEAP, sourceId: source.id, claimToken: crypto.randomUUID(), claimVersion: 1, leaseExpiresAt: new Date(Date.now() + 86_400_000) },
        }))
        const started = await tenant(CHEAP, async () => collect({
          ...(await prisma.monitoringSource.findUniqueOrThrow({ where: { id: source.id } })),
          routeExecution: { collectorRunId: collector.id, routePlanId: plan.id, capability: "DISCOVER_POSTS", adapterKey: ADAPTER, acquisitionMode: "APIFY_FALLBACK", maxItems: 50 },
        } as never))
        // Every run the pass leaves behind is read, as the webhook and the reconciliation do.
        for (let round = 0; round < 6; round += 1) {
          const waiting = await bypass(() => prisma.socialProviderRun.findMany({ where: { collectorRunId: collector.id, status: "RUNNING" } }))
          if (waiting.length === 0) break
          for (const run of waiting) await tenant(CHEAP, () => importRun(run.id))
        }
        return started
      }
      const runs = () => bypass(() => prisma.socialProviderRun.findMany({ where: { sourceId: source.id }, orderBy: { createdAt: "asc" } }))
      return { source, plan, pass, runs }
    }
    const actors = () => apify.starts.map(start => start.actor)
    const mentions = (platform: string) => bypass(() => prisma.socialMention.findMany({ where: { organizationId: CHEAP, platform } }))

    it("asks every phrase within a tight cap, asks the empty ones again and stores what came the second time", async () => {
      apify.answer = ({ input }) => input.keywords.length === 3
        ? { items: [tiktokRow("zorbex", "7100000000000000001"), nothing, nothing] }
        : { items: input.keywords.length === 2 ? [tiktokRow("Zorbex Baku", "7100000000000000002"), nothing] : [nothing] }
      const brand = await search("tiktok")
      expect(await brand.pass()).toMatchObject({ status: "success" })

      expect(actors()).toEqual(Array(3).fill("apidojo/tiktok-scraper"))
      expect(apify.starts.map(start => start.input.keywords)).toEqual([
        ["zorbex", "Zorbex Baku", "zorbexaz"], ["Zorbex Baku", "zorbexaz"], ["zorbexaz"],
      ])
      expect(apify.starts[0]).toMatchObject({ build: "latest", input: { sortType: "DATE_POSTED", dateRange: "THIS_WEEK", resultsPerPage: 25, maxItems: 75 } })
      expect(apify.starts[0].capUsd).toBeLessThan(0.04)
      const found = await mentions("tiktok")
      expect(found.map((mention: { externalId: string }) => mention.externalId).sort()).toEqual([
        "apify:7100000000000000001", "apify:7100000000000000002",
      ])
      expect(found[0]).toMatchObject({ authorHandle: "shopper", reach: 900, engagement: 40 })
      expect(JSON.stringify(await bypass(() => prisma.mentionEvidence.findMany({ where: { organizationId: CHEAP } }))))
        .not.toMatch(/someone@example|994500000000|v\.mp4/)
      const runs = await brand.runs()
      expect(runs[0].status).toBe("IMPORTED")
      expect(JSON.stringify(runs)).not.toContain('"leadDriveDependentSupplierPending":true')
      expect((await storedSettings(brand.source.id)).searchIndex?.routeProviderCursors).toHaveProperty(`${brand.plan.id}:${ADAPTER}`)
      expect(notified).not.toHaveBeenCalled()
    }, 60_000)

    it("a changed answer is told to the administrator and the previous supplier takes the pass", async () => {
      apify.answer = ({ actor }) => actor === "apidojo/tiktok-scraper"
        ? { items: [1, 2, 3].map(id => { const { title, ...row } = tiktokRow("zorbex", `720000000000000000${id}`); return { ...row, caption: title } }) }
        : { items: [{ id: "7300000000000000001", text: "Zorbex", createTimeISO: new Date(Date.now() - 3_600_000).toISOString(), webVideoUrl: "https://www.tiktok.com/@a/video/7300000000000000001", authorMeta: { name: "a" }, searchQuery: "zorbex" }] }
      const brand = await search("tiktok")
      await brand.pass()

      expect(actors()).toEqual(["apidojo/tiktok-scraper", "clockworks/tiktok-scraper"])
      expect((await mentions("tiktok")).map((mention: { externalId: string }) => mention.externalId)).toContain("apify:7300000000000000001")
      expect((await brand.runs())[0]).toMatchObject({ status: "PARTIAL", lastError: "apify_schema_drift_threshold" })
      expect(notified).toHaveBeenCalledTimes(1)
      await brand.pass()
      expect(notified).toHaveBeenCalledTimes(1)
    }, 60_000)

    it("a refused start costs nothing and goes to the previous supplier at once", async () => {
      apify.answer = ({ actor }) => actor === "apidojo/instagram-scraper" ? { refused: 404 } : { items: [] }
      const brand = await search("instagram")
      await brand.pass()
      // The previous Instagram search is a pair: posts, then reels.
      expect(actors()).toEqual(["apidojo/instagram-scraper", "apify/instagram-hashtag-scraper", "apify/instagram-hashtag-scraper"])
      expect(notified).toHaveBeenCalledTimes(1)
    }, 60_000)

    it("a brand nobody writes about stays quiet; one that had posts yesterday and has none for any phrase does not", async () => {
      apify.answer = ({ actor }) => ({ items: actor.startsWith("apidojo") ? [nothing] : [] })
      const brand = await search("tiktok")
      await brand.pass()
      expect(actors()).toEqual(Array(3).fill("apidojo/tiktok-scraper"))
      expect(notified).not.toHaveBeenCalled()

      apify.answer = ({ input }) => ({ items: input.keywords.map((phrase: string, index: number) => tiktokRow(phrase, `740000000000000000${index}`)) })
      await brand.pass()
      apify.starts.length = 0
      apify.answer = ({ actor }) => ({ items: actor.startsWith("apidojo") ? [nothing] : [] })
      // The next day's pass: the last one is no longer «fresh».
      await bypass(() => prisma.socialProviderRun.updateMany({ where: { sourceId: brand.source.id }, data: { importedAt: new Date(Date.now() - 13 * 3_600_000) } }))
      await brand.pass()
      expect(actors()).toEqual([...Array(3).fill("apidojo/tiktok-scraper"), "clockworks/tiktok-scraper"])
      expect(notified).toHaveBeenCalledTimes(1)
    }, 60_000)

    describe("a Facebook search the supplier could not make", () => {
      const outage = { items: [], says: "The data source is temporarily unavailable, so no results were returned. Please try again in a few minutes. (fetch failed)" }
      const asked = () => apify.starts.map(start => start.input.query)
      const post = { post_id: "880001", url: "https://www.facebook.com/shop/posts/880001", message: "Zorbex Baku açıldı", timestamp: Math.floor(Date.now() / 1000) - 3_600, author: { name: "Shop", url: "https://www.facebook.com/shop" } }
      /** What the reconciliation does minutes later: every run with something left to do is read again. */
      const later = async (sourceId: string, minutes: number) => {
        vi.setSystemTime(Date.now() + minutes * 60_000)
        for (let round = 0; round < 8; round += 1) {
          const runs = await bypass(() => prisma.socialProviderRun.findMany({ where: { sourceId }, orderBy: { createdAt: "asc" } })) as Array<{ id: string; status: string; inputSnapshot: Record<string, unknown> }>
          const left = runs.filter(run => run.status === "RUNNING" || Object.keys(run.inputSnapshot).some(key => /^leadDriveDependent.*Pending$/.test(key)))
          for (const run of left) await tenant(CHEAP, () => importRun(run.id))
        }
      }
      beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date() }) })
      afterEach(() => { vi.useRealTimers() })

      it("is made again after a pause, for that phrase alone and within its share", async () => {
        let failed = false
        apify.answer = ({ input }) => {
          if (input.query !== "Zorbex Baku") return { items: [] }
          if (!failed) { failed = true; return outage }
          return { items: [post] }
        }
        const brand = await search("facebook")
        await brand.pass()
        await later(brand.source.id, 1)
        expect(asked().sort()).toEqual(["Zorbex Baku", "zorbex", "zorbexaz"])

        await later(brand.source.id, 6)
        expect(asked().filter(query => query === "Zorbex Baku")).toHaveLength(2)
        expect(asked()).toHaveLength(4)
        const [first, second] = apify.starts.filter(start => start.input.query === "Zorbex Baku")
        expect(second.input).toEqual(first.input)
        expect(second.capUsd).toBeCloseTo(first.capUsd, 5)
        expect((await mentions("facebook")).map((mention: { externalId: string }) => mention.externalId)).toEqual(["apify:880001"])
        await later(brand.source.id, 30)
        expect(asked()).toHaveLength(4)
      }, 60_000)

      it("is given up after two retries, the brand's own name too; a plain empty answer is not asked again", async () => {
        apify.answer = ({ input }) => input.query === "zorbex" ? outage : { items: [] }
        const brand = await search("facebook")
        await brand.pass()
        for (let step = 0; step < 5; step += 1) await later(brand.source.id, 6)
        expect(asked().filter(query => query === "zorbex")).toHaveLength(3)
        expect(asked()).toHaveLength(5)
      }, 60_000)
    })

    it("saving the monitoring settings keeps the switched brands", async () => {
      await search("tiktok")
      const { saveSocialMonitoringSettings } = await import("@/lib/social/monitoring-settings")
      const saved = await tenant(CHEAP, () => saveSocialMonitoringSettings(CHEAP, { searchIndex: { limit: 40 } }))
      expect(saved.searchIndex).toMatchObject({ limit: 40, cheapSupplierSubjectIds: [SUBJECT] })
    })

    it("a brand that was not switched keeps its supplier", async () => {
      apify.answer = () => ({ items: [] })
      const brand = await search("tiktok", { switched: false })
      await brand.pass()
      expect(actors()).toEqual(["clockworks/tiktok-scraper"])
    }, 60_000)
  })
})

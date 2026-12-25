/**
 * «Tapıntılar» (src/lib/social/findings) on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the standard tenant policy. The real routes; only the browser session and the push transport are stood in.
 *
 * Owner 2026-12-25 (mock-up docs/mockups/social-monitoring — «Давай»). Held here:
 *  - the shelves hold what others wrote; the brand's own posts lie apart, hidden noise, private letters, foreign
 *    namesakes, old and purged records are nowhere; another organization's are not seen;
 *  - every figure is the number of rows it opens;
 *  - a decision moves the finding and can be taken back; a colleague's decision is not written over;
 *  - «all seen» closes the calm ones shown and never an unhappy one or one that came later;
 *  - a task from a finding: two presses make one, the person named gets it with one notice, the finding is in progress
 *    until the task is done;
 *  - «Panel»: every figure opens exactly the findings it counted, and a place nobody searches is said so — a stopped
 *    schedule, a failed search and a source made for one brand only are told apart;
 *  - whoever may only read decides nothing; the legal shelf is for those the legal desk is open to.
 *
 * Set SOCIAL_FINDINGS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55720:5432 postgres:16
 *   SOCIAL_FINDINGS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55720/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Social findings database gate»),
 * where `SOCIAL_FINDINGS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.SOCIAL_FINDINGS_TEST_DATABASE_URL
if (!adminUrl && process.env.SOCIAL_FINDINGS_DB_GATE === "required") throw new Error("SOCIAL_FINDINGS_TEST_DATABASE_URL is required by the social findings database gate")

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64) // test value, not a credential
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "social-findings-test-secret"
  const admin = process.env.SOCIAL_FINDINGS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `social_findings_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "social-findings-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())
vi.mock("@/lib/push-send", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/push-send")>()), sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(path.join(ROOT, "package.json")).resolve("prisma/build/index.js")
const TABLES = ["users", "notifications", "tasks", "audit_logs", "social_mentions", "social_mention_subject_matches", "monitoring_subjects", "monitoring_subject_aliases", "social_legal_cases", "social_relevance_feedback", "monitoring_sources", "monitoring_subject_sources", "source_route_plans", "collector_runs"]
const ORG = "org-find"
const OTHER = "org-find-other"
const [ADMIN, MANAGER, VIEWER, THEIRS] = ["user-find-admin", "user-find-manager", "user-find-viewer", "user-find-theirs"]
const DAY = 86_400_000

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

type Page = import("@/lib/social/findings/store").FindingsPage & { can: Record<string, boolean> }

;(scratch ? describe : describe.skip)("«Tapıntılar» on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/social/findings/route")
  let one!: typeof import("@/app/api/v1/social/findings/[id]/route")
  let seen!: typeof import("@/app/api/v1/social/findings/seen/route")
  let panel!: typeof import("@/app/api/v1/social/panel/route")
  let toTask!: typeof import("@/app/api/v1/social/mentions/[id]/convert-to-task/route")
  let createdDb = false
  let createdRole = false

  const bypass = <R,>(fn: () => Promise<R>): Promise<R> => rls.runWithRlsBypass(fn) as Promise<R>
  const signIn = (id: string, role: string, organizationId = ORG) => { session.current = { user: { id, organizationId, role, email: `${id}@example.test`, name: id, modules: { social: true, boards: true, crm: true, sales: true, support: true } } } }
  const request = (address: string, body?: unknown) => new NextRequest(`http://localhost:3000${address}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })
  const answer = async (response: Response) => ({ status: response.status, body: await response.json() })
  const at = (id: string) => ({ params: Promise.resolve({ id }) })
  async function page(query = ""): Promise<Page> {
    const { status, body } = await answer(await list.GET(request(`/api/v1/social/findings?${query}`), undefined as never))
    expect(status, JSON.stringify(body)).toBe(200)
    return body.data
  }
  const ids = async (query = "") => (await page(query)).rows.map((row) => row.id)
  const decide = async (id: string, action: string) => (await answer(await one.POST(request("/x", { action }), at(id)))).status

  async function mention(id: string, over: Record<string, unknown> = {}, brand: string | null = "brand-a", organizationId = ORG) {
    await prisma.socialMention.create({ data: { id, organizationId, platform: "facebook", externalId: `ext-${id}`, sourceType: "post", contentKind: "POST", sourceProvider: "provider_api", authorName: "Kənar müəllif", authorHandle: "kenar.muellif", text: `Nümunə Çay haqqında: ${id}`, matchedTerm: "Nümunə Çay", url: `https://facebook.com/${id}`, sentiment: "neutral", publishedAt: new Date(Date.now() - 2 * DAY), ...over } as never })
    if (brand) await prisma.socialMentionSubjectMatch.create({ data: { organizationId, mentionId: id, subjectId: brand, status: "MATCHED", reason: "exact_alias", confidence: 1, matcherVersion: "test" } })
  }

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'social-findings-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schema = path.join(mkdtempSync(path.join(tmpdir(), "social-findings-schema-")), "schema.prisma")
    writeFileSync(schema, readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, TABLES.map(policy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/social/findings/route")
    one = await import("@/app/api/v1/social/findings/[id]/route")
    seen = await import("@/app/api/v1/social/findings/seen/route")
    panel = await import("@/app/api/v1/social/panel/route")
    toTask = await import("@/app/api/v1/social/mentions/[id]/convert-to-task/route")
    await bypass(async () => {
      const modules = { social: true, boards: true, crm: true, sales: true, support: true, settings: true }
      for (const org of [ORG, OTHER]) await prisma.organization.create({ data: { id: org, name: org, slug: org, modules, settings: { language: "az" } } })
      await prisma.user.createMany({ data: ([[ADMIN, "admin", ORG], [MANAGER, "manager", ORG], [VIEWER, "viewer", ORG], [THEIRS, "admin", OTHER]] as const).map(([id, role, organizationId]) => ({ id, organizationId, email: `${id}@example.test`, name: id, passwordHash: "x", role })) })
      await prisma.monitoringSubject.createMany({ data: [["brand-a", "Nümunə Çay", ORG], ["brand-b", "Nümunə Su", ORG], ["brand-x", "Başqa", OTHER]].map(([id, name, organizationId]) => ({ id, name, organizationId, type: "BRAND" })) })
      await prisma.monitoringSubjectAlias.create({ data: { organizationId: ORG, subjectId: "brand-a", kind: "HANDLE", value: "numune.cay", normalizedValue: "numune.cay" } as never })
    })
  }, 300_000)

  beforeEach(async () => {
    await bypass(async () => {
      await prisma.notification.deleteMany({}); await prisma.task.deleteMany({}); await prisma.socialMention.deleteMany({})
      await mention("calm-1")
      await mention("calm-2", { publishedAt: new Date(Date.now() - 5 * DAY) }, "brand-b")
      await mention("angry", { sentiment: "negative", platform: "youtube", sourceProvider: "native", publishedAt: new Date(Date.now() - 6 * DAY) })
      await mention("news", { platform: "web", url: "https://xeber.example/1", contentKind: "ARTICLE", sourceProvider: "notification_inbox", text: "Başlıq\nXəbərin mətni", sourceMetadata: { headline: "Başlıq", publisherDomain: "xeber.example", imageUrl: "javascript:alert(1)" } })
      await mention("own", { authorName: "Nümunə Çay", authorHandle: "numune.cay" })
      // Nobody's findings.
      await mention("noise", { sourceMetadata: { socialTriage: { hiddenNoise: true } } })
      await mention("letter", { sourceType: "dm", contentKind: "DM" })
      await mention("foreign", { sourceMetadata: { socialTriage: { language: "en" } } })
      await mention("catalogue", { platform: "web", url: "https://magaza.example/1", contentKind: "MENTION" })
      await mention("old", { publishedAt: new Date(Date.now() - 40 * DAY) })
      await mention("purged", { purgedAt: new Date() })
      await mention("theirs", {}, "brand-x", OTHER)
    })
    signIn(ADMIN, "admin")
  })

  afterAll(async () => {
    await prisma?.$disconnect().catch(() => undefined)
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("shows what others wrote, the unhappy first; the brand's own apart; the rest nowhere", async () => {
    const all = await page()
    expect(all.rows[0].id).toBe("angry")
    expect([...all.rows.map((row) => row.id)].sort()).toEqual(["angry", "calm-1", "calm-2", "news"])
    expect(all.counts).toEqual({ new: 4, work: 0, legal: 0, done: 0, any: 4, own: 1 })
    expect(all.calm).toBe(3)
    expect(await ids("shelf=own")).toEqual(["own"])
    const news = all.rows.find((row) => row.id === "news")!
    expect(news).toMatchObject({ place: "web", kind: "news", title: "Başlıq", text: "Xəbərin mətni", author: "xeber.example", image: null })
    signIn(THEIRS, "admin", OTHER)
    expect(await ids()).toEqual(["theirs"])
  })

  it("a figure is the number of rows it opens, under any filter", async () => {
    await decide("calm-1", "replied"); await decide("news", "not_ours")
    for (const filter of ["", "brand=brand-b", "tone=bad", "place=web", "days=3", "q=nümunə"]) {
      const { counts } = await page(filter)
      for (const [shelf, count] of Object.entries(counts)) expect((await page(`${filter}&shelf=${shelf}`)).total, `${filter} ${shelf}`).toBe(count)
    }
    expect((await page()).counts).toEqual({ new: 2, work: 0, legal: 0, done: 2, any: 3, own: 1 })
  })

  it("a decision is taken once and can be taken back; what a colleague decided stands", async () => {
    expect(await decide("angry", "seen")).toBe(200)
    signIn(MANAGER, "manager")
    expect(await decide("angry", "not_ours")).toBe(409)
    expect((await page("shelf=done")).rows[0]).toMatchObject({ id: "angry", undo: true, decision: { kind: "seen", who: ADMIN } })
    expect(await decide("angry", "undo")).toBe(200)
    expect(await ids()).toContain("angry")
    expect(await decide("theirs", "seen")).toBe(409)
    signIn(VIEWER, "viewer")
    expect(await decide("angry", "seen")).toBe(403)
    expect((await page()).can).toMatchObject({ write: false, task: false, legal: false })
  })

  it("«not about us» is remembered for the quality report, and forgotten when taken back", async () => {
    const kept = () => bypass(() => prisma.socialRelevanceFeedback.count({ where: { mentionId: "calm-1", feedbackType: "NOT_RELEVANT" } }))
    await decide("calm-1", "not_ours"); expect(await kept()).toBe(1)
    await decide("calm-1", "undo"); expect(await kept()).toBe(0)
  })

  it("«all seen» closes the calm ones that were shown, and no other", async () => {
    const { asOf } = await page("brand=brand-a")
    await bypass(() => mention("late", { createdAt: new Date(Date.now() + 60_000) }))
    const { status, body } = await answer(await seen.POST(request("/x", { brand: "brand-a", asOf }), undefined as never))
    expect([status, body.data.count]).toEqual([200, 2])
    expect((await ids()).sort()).toEqual(["angry", "calm-2", "late"])
  })

  it("two presses make one task, its person is told once, and the finding waits for it", async () => {
    const press = () => toTask.POST(request("/x", { assignedTo: MANAGER }), at("angry"))
    const statuses = (await Promise.all([press(), press()])).map((response) => response.status).sort()
    expect(statuses).toEqual([200, 409])
    const tasks: Array<{ id: string; description: string | null }> = await bypass(() => prisma.task.findMany({ where: { organizationId: ORG } }))
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ assignedTo: MANAGER, priority: "high" })
    expect(tasks[0].description).toContain("https://facebook.com/angry")
    // The command tells the person after it has answered: wait for the first, then see that no second follows.
    const told = () => bypass(() => prisma.notification.count({ where: { userId: MANAGER, entityType: "task" } }))
    await vi.waitFor(async () => expect(await told()).toBe(1), { timeout: 10_000, interval: 50 })
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await told()).toBe(1)
    expect((await page("shelf=work")).rows[0]).toMatchObject({ id: "angry", undo: false, decision: { kind: "task", href: `/tasks/${tasks[0].id}` } })
    await bypass(() => prisma.task.update({ where: { id: tasks[0].id }, data: { status: "completed" } }))
    expect(await ids("shelf=done")).toEqual(["angry"])
    expect((await answer(await toTask.POST(request("/x", { assignedTo: THEIRS }), at("calm-1")))).status).toBeGreaterThanOrEqual(400)
    expect(await ids()).toContain("calm-1")
  })

  it("the legal shelf is for those the legal desk is open to; for the rest the case is work somebody has", async () => {
    await bypass(() => prisma.socialLegalCase.create({ data: { organizationId: ORG, mentionId: "angry", status: "open", category: "insult" } as never }))
    expect((await page()).counts).toMatchObject({ legal: 1, work: 0 })
    signIn(MANAGER, "manager")
    const theirs = await page("shelf=legal")
    expect([theirs.can.seeLegal, theirs.counts.legal, theirs.counts.work]).toEqual([false, 0, 1])
  })

  describe("«Panel»", () => {
    type Panel = import("@/lib/social/findings/panel-store").PanelPage & { write: boolean }
    const read = async (query = ""): Promise<Panel> => {
      const { status, body } = await answer(await panel.GET(request(`/api/v1/social/panel?${query}`), undefined as never))
      expect(status, JSON.stringify(body)).toBe(200)
      return body.data
    }
    const source = (id: string, platform: string, subjects: string[], over: Record<string, unknown> = {}) => bypass(async () => {
      await prisma.monitoringSource.create({ data: { id, organizationId: ORG, platform, sourceType: "keyword", collectionMode: "official_api", query: id, ownership: "external", lastCheckedAt: new Date(), lastSuccessfulAt: new Date(), ...over } as never })
      for (const subjectId of subjects) await prisma.monitoringSubjectSource.create({ data: { organizationId: ORG, subjectId, sourceId: id, relationType: (over.relation as string) ?? "MONITORS" } })
    })
    const schedule = (enabled: boolean) => bypass(async () => {
      await prisma.channelConfig.deleteMany({ where: { organizationId: ORG, channelType: "social_monitoring" } })
      await prisma.channelConfig.create({ data: { organizationId: ORG, channelType: "social_monitoring", configName: "Monitoring providers", isActive: true, settings: { schedule: { enabled, cadenceMinutes: 1440 } } } })
    })
    beforeEach(async () => { await bypass(() => prisma.monitoringSource.deleteMany({})); await schedule(true) })

    it("counts exactly what each press opens", async () => {
      await bypass(() => mention("angry-2", { sentiment: "negative", text: "Nümunə Çay: qablaşdırma cırıqdır" }))
      await bypass(() => mention("angry-3", { sentiment: "negative", text: "Qablaşdırma yenə cırıq, Nümunə Çay" }))
      const shown = async (query: string) => (await page(`shelf=any&${query}`)).total
      for (const scope of ["days=7", "days=30", "days=7&brand=brand-b"]) {
        const now = await read(scope)
        for (const [tone, count] of Object.entries(now.tones)) expect(await shown(`${scope}&tone=${tone}`), `${scope} ${tone}`).toBe(count)
        for (const place of now.places) expect(await shown(`${scope}&place=${place.place}`), `${scope} ${place.place}`).toBe(place.total)
        for (const day of now.days.filter((one) => one.total)) expect(await shown(`${scope.replace(/days=\d+/, "")}&day=${day.day}`)).toBe(day.total)
        for (const topic of now.topics) expect(await shown(`${scope}&tone=bad&q=${encodeURIComponent(topic.word)}`)).toBe(topic.count)
        expect((await page(`shelf=own&${scope}`)).total).toBe(now.own)
        expect((await page(`shelf=new&tone=bad${scope.includes("brand") ? "&brand=brand-b" : ""}`)).total).toBe(now.waiting)
      }
      const week = await read("days=7")
      expect(week.days).toHaveLength(7)
      expect(week.topics.map((topic) => topic.word)).toContain("qablaşdırma")
      expect(week.topics.some((topic) => /nümunə|çay/.test(topic.word))).toBe(false)
      expect(["angry-2", "angry-3"]).toContain(week.first!.id)
    })

    it("tells a place nobody searches from a place where nothing was written", async () => {
      await source("yt", "youtube", ["brand-a", "brand-b"])
      await source("ig", "instagram", ["brand-a"])
      await source("fb", "facebook", ["brand-a", "brand-b"], { settings: { collectionPolicy: { manualOnly: true } } })
      await source("tt", "tiktok", ["brand-a", "brand-b"], { lastError: "timeout" })
      const state = async (query = "") => Object.fromEntries((await read(query)).places.map((place) => [place.place, place.state]))
      expect(await state()).toEqual({ youtube: "ok", instagram: "part", facebook: "paused", tiktok: "fail", web: "none" })
      expect((await read()).places.find((place) => place.place === "instagram")!.missing).toEqual(["Nümunə Su"])
      expect(await state("brand=brand-b")).toMatchObject({ instagram: "none", youtube: "ok" })
      await schedule(false)
      expect(await state()).toMatchObject({ youtube: "paused", instagram: "paused" })
    })

    it("a video with its comments closed is not a failed search; an unanswered one is", async () => {
      const run = (sourceId: string, status: string, daysAgo: number, foundCount = 0) => bypass(() => { const at = new Date(Date.now() - daysAgo * DAY); return prisma.collectorRun.create({ data: { organizationId: ORG, sourceId, claimToken: `${sourceId}-${daysAgo}`, claimVersion: 1, leaseExpiresAt: at, startedAt: at, finishedAt: at, status, foundCount } }) })
      await source("yt", "youtube", ["brand-a", "brand-b"], { lastError: "youtube_comments_disabled", lastSuccessfulAt: null })
      await run("yt", "failed", 2); await run("yt", "partial", 1, 14)
      await source("tt", "tiktok", ["brand-a", "brand-b"], { lastError: "timeout" })
      await run("tt", "success", 2, 5); await run("tt", "failed", 1)
      const places = Object.fromEntries((await read()).places.map((place) => [place.place, place]))
      expect([places.youtube.state, places.tiktok.state]).toEqual(["ok", "fail"])
      expect(Date.now() - new Date(places.youtube.at!).getTime()).toBeLessThan(1.5 * DAY)
    })

    it("puts the paused brands last; with all of them paused a place is stopped, not unconnected", async () => {
      const status = (value: string, ids: string[]) => bypass(() => prisma.monitoringSubject.updateMany({ where: { organizationId: ORG, id: { in: ids } }, data: { status: value } }))
      await source("yt", "youtube", ["brand-a", "brand-b"])
      try {
        await status("paused", ["brand-a"])
        expect((await read()).brands.map((brand) => [brand.name, brand.active])).toEqual([["Nümunə Su", true], ["Nümunə Çay", false]])
        await status("paused", ["brand-a", "brand-b"])
        expect((await read()).places.find((place) => place.place === "youtube")!.state).toBe("paused")
      } finally { await status("active", ["brand-a", "brand-b"]) }
    })

    it("another organization's panel knows nothing of ours", async () => {
      await source("yt", "youtube", [])
      signIn(THEIRS, "admin", OTHER)
      const theirs = await read("days=30")
      expect([theirs.brands.map((brand) => brand.name), theirs.tones, theirs.places.every((place) => place.state === "none")]).toEqual([["Başqa"], { bad: 0, neu: 1, good: 0 }, true])
    })
  })
})

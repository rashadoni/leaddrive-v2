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
 *  - «Brendlər»: a word saved is searched and recognized, a word removed is neither; a paused brand stays paused, a source
 *    kept for searches by hand stays so, paid comments begin only when asked for, a stale tab writes nothing;
 *  - «Hesabat»: its figures are those of the findings it opens, on the screen, in the files and in the letter; Monday's
 *    letter goes once to each person chosen, holds the week that ended and nothing of the legal desk;
 *  - «Parametrlər»: those chosen hear of a new complaint once and only of one that waits in «Tapıntılar»; the chosen tone
 *    reaches the prompt of a draft; the legal list is switched by whoever the desk is open to;
 *  - news sites and open channels are read only for the brand that chose them, each piece is one finding, and the brand's
 *    own channel is not somebody else's voice;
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
const outbox = vi.hoisted(() => ({ letters: [] as Array<{ to: string; subject: string; html: string }>, refuse: false }))
vi.mock("@/lib/email", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/email")>()), sendEmail: async (letter: { to: string; subject: string; html: string }) => { outbox.letters.push(letter); return { success: !outbox.refuse } } }))
vi.mock("@/lib/push-send", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/push-send")>()), sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(path.join(ROOT, "package.json")).resolve("prisma/build/index.js")
const TABLES = ["users", "notifications", "tasks", "audit_logs", "social_mentions", "social_mention_subject_matches", "monitoring_subjects", "monitoring_subject_aliases", "social_legal_cases", "social_relevance_feedback", "monitoring_sources", "monitoring_subject_sources", "source_route_plans", "collector_runs", "channel_configs", "social_legal_policies"]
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

  it("a brand's own page takes away its own posts and nobody else's, though a post keeps one address of two", async () => {
    const before = await ids()
    await bypass(async () => {
      await prisma.monitoringSource.create({ data: { id: "own-page", organizationId: ORG, platform: "facebook", sourceType: "page", collectionMode: "manual", url: "https://facebook.com/numune.sehife", ownership: "external", status: "paused" } as never })
      await prisma.monitoringSubjectSource.create({ data: { organizationId: ORG, subjectId: "brand-a", sourceId: "own-page", relationType: "OFFICIAL" } })
      await mention("own-post", { url: "https://facebook.com/numune.sehife/posts/1" })
      await mention("no-address", { url: null, sourceProvider: "native", canonicalUrl: null })
    })
    try {
      expect((await ids()).sort()).toEqual([...before, "no-address"].sort())
      expect(await ids("shelf=own")).toContain("own-post")
    } finally { await bypass(() => prisma.monitoringSource.deleteMany({ where: { id: "own-page" } })) }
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
    expect((await page("shelf=work")).rows[0]).toMatchObject({ id: "angry", undo: false, decision: { kind: "task", who: MANAGER, href: `/tasks/${tasks[0].id}` } })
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

  describe("«Brendlər»", () => {
    type Brand = import("@/lib/social/brands/store").BrandView
    let all!: typeof import("@/app/api/v1/social/brands/route")
    let single!: typeof import("@/app/api/v1/social/brands/[id]/route")
    const NAME = "Nümunə Mağaza"
    const FORM = { name: NAME, words: ["Нумуне Магаза", "Numune Magaza"], not: ["Nümunə rəngi"], pages: ["instagram.com/numune.magaza"], places: ["instagram", "youtube"], comments: false }
    const form = (brand: Brand, over: Record<string, unknown> = {}) => ({ name: brand.name, words: brand.words, not: brand.not, pages: brand.pages.map((page) => page.url), places: brand.places.filter((place) => place.on).map((place) => place.place), comments: brand.comments, version: brand.version, ...over })
    const create = async (body: unknown) => answer(await all.POST(request("/x", body), undefined as never))
    const get = async (id: string) => answer(await single.GET(request("/x"), at(id)))
    const put = async (id: string, body: unknown) => answer(await single.PUT(request("/x", body), at(id)))
    const turn = async (id: string, active: boolean) => answer(await single.PATCH(request("/x", { active }), at(id)))
    const made = async (over: Record<string, unknown> = {}): Promise<Brand> => { const { status, body } = await create({ ...FORM, ...over }); expect(status, JSON.stringify(body)).toBe(201); return body.data }
    type Source = { id: string; platform: string; status: string; query: string | null; settings: any; ownership: string } // eslint-disable-line @typescript-eslint/no-explicit-any
    const searches = (id: string): Promise<Source[]> => bypass(() => prisma.monitoringSource.findMany({ where: { organizationId: ORG, sourceType: "keyword", settings: { path: ["scenarioLinks", "0", "subjectId"], equals: id } }, orderBy: { platform: "asc" } })) as Promise<Source[]>
    const aliases = async (id: string) => (await bypass(() => prisma.monitoringSubjectAlias.findMany({ where: { subjectId: id }, orderBy: { value: "asc" } })) as Array<{ kind: string; value: string; isNegative: boolean; isAmbiguous: boolean }>)
    const terms = (source: Source) => [source.query, ...source.settings.searchFanOutTerms]

    beforeAll(async () => { all = await import("@/app/api/v1/social/brands/route"); single = await import("@/app/api/v1/social/brands/[id]/route") })
    beforeEach(() => bypass(async () => {
      await prisma.monitoringSource.deleteMany({}); await prisma.channelConfig.deleteMany({})
      await prisma.monitoringSubject.deleteMany({ where: { organizationId: ORG, id: { notIn: ["brand-a", "brand-b"] } } })
    }))

    it("a new brand is searched by every spelling given, without comments; its own page is not searched", async () => {
      const brand = await made()
      expect(brand).toMatchObject({ active: true, comments: false, newsLink: false, words: ["Нумуне Магаза", "Numune Magaza", NAME], not: ["Nümunə rəngi"], pages: [{ url: "https://instagram.com/numune.magaza", place: "instagram" }] })
      const found = await searches(brand.id)
      expect(found.map((source) => source.platform)).toEqual(["instagram", "youtube"])
      for (const source of found) {
        expect(source.query).toBe("нумуне магаза")
        expect(source.settings.searchFanOutTerms.slice(0, 2)).toEqual(["Numune Magaza", NAME])
        expect(source.settings.searchIndex.includeComments).toBe(false)
      }
      expect((await aliases(brand.id)).filter((alias) => alias.isNegative).map((alias) => alias.value)).toEqual(["Nümunə rəngi"])
      const own = await bypass(() => prisma.monitoringSource.findFirst({ where: { organizationId: ORG, url: { not: null } }, include: { subjectSources: true } })) as { status: string; subjectSources: Array<{ relationType: string }> } | null
      expect([own!.status, own!.subjectSources[0].relationType]).toEqual(["paused", "OFFICIAL"])
      expect(await bypass(() => prisma.collectorRun.count({ where: { sourceId: { in: found.map((source) => source.id) } } }))).toBe(0)
    })

    it("a word added is searched and recognized, a word removed is neither; other marks stay", async () => {
      const brand = await made()
      await bypass(async () => {
        await prisma.monitoringSubjectAlias.create({ data: { organizationId: ORG, subjectId: brand.id, kind: "DOMAIN", value: "numune.example", normalizedValue: "numune.example" } })
        await prisma.monitoringSubjectAlias.updateMany({ where: { subjectId: brand.id, value: NAME }, data: { isAmbiguous: true } })
      })
      const now = (await get(brand.id)).body.data as Brand
      const { status, body } = await put(brand.id, form(now, { words: ["Нумуне Магаза", NAME, "Numunə Market"], not: ["Nümunə rəngi", "nümunə göstər"] }))
      expect(status, JSON.stringify(body)).toBe(200)
      expect(body.data.words).toEqual(["Нумуне Магаза", NAME, "Numunə Market"])
      for (const source of await searches(brand.id)) {
        expect(terms(source)).toContain("Numunə Market")
        expect(terms(source).some((term: string) => /^numune ?magaza$/i.test(term))).toBe(false)
      }
      const kept = await aliases(brand.id)
      expect(kept.some((alias) => alias.value === "Numunə Market")).toBe(true)
      expect(kept.some((alias) => /^numune ?magaza$/i.test(alias.value))).toBe(false)
      expect(kept.find((alias) => alias.kind === "DOMAIN")?.value).toBe("numune.example")
      expect(kept.find((alias) => alias.value === NAME && alias.kind === "NAME")?.isAmbiguous).toBe(true)
      expect(kept.filter((alias) => alias.isNegative).map((alias) => alias.value).sort()).toEqual(["Nümunə rəngi", "nümunə göstər"])
    })

    it("a paused brand stays paused through a save and is searched by the new words once followed again", async () => {
      const brand = await made()
      const paused = (await turn(brand.id, false)).body.data as Brand
      expect(paused.active).toBe(false)
      expect((await searches(brand.id)).every((source) => source.status === "paused")).toBe(true)
      const saved = await put(brand.id, form(paused, { words: [...paused.words, "Yeni Söz"], places: ["instagram", "youtube", "tiktok"] }))
      expect([saved.status, saved.body.data.active]).toEqual([200, false])
      expect((await searches(brand.id)).every((source) => source.status === "paused")).toBe(true)
      expect(await bypass(() => prisma.monitoringSubject.count({ where: { id: brand.id, status: "paused" } }))).toBe(1)
      expect((await turn(brand.id, true)).body.data.active).toBe(true)
      const found = await searches(brand.id)
      expect(found.map((source) => source.platform)).toEqual(["instagram", "tiktok", "youtube"])
      expect(found.every((source) => source.status !== "paused" && terms(source).includes("Yeni Söz"))).toBe(true)
      expect(found.every((source) => source.settings.searchIndex.includeComments === false)).toBe(true)
    })

    it("a brand searched by hand only is never put on the schedule by a save, a pause or a new place", async () => {
      const { allowsAutomaticSourceCollection: automatic } = await import("@/lib/social/automatic-collection-policy")
      const brand = await made()
      for (const source of await searches(brand.id)) await bypass(() => prisma.monitoringSource.update({ where: { id: source.id }, data: { settings: { ...source.settings, collectionPolicy: { manualOnly: true, reason: "trial" }, budget: { maxItems: 50 } } } }))
      const byHand = async () => { const found = await searches(brand.id); expect(found.map((source) => automatic(source.settings)), JSON.stringify(found.map((source) => source.settings.collectionPolicy))).toEqual(found.map(() => false)); return found }
      await put(brand.id, form((await get(brand.id)).body.data, { words: [NAME, "Yeni Söz"], places: ["instagram", "youtube", "facebook"] }))
      expect((await byHand()).some((source) => source.platform === "facebook")).toBe(true)
      await turn(brand.id, false); await turn(brand.id, true)
      expect((await byHand()).find((source) => source.platform === "instagram")!.settings.collectionPolicy.reason).toBe("trial")
      expect((await byHand()).find((source) => source.platform === "instagram")!.settings.budget).toEqual({ maxItems: 50 })
    })

    it("paid comments begin only when asked for, and a scenario that never chose is off", async () => {
      const brand = await made()
      const on = await put(brand.id, form(brand, { comments: true }))
      expect(on.body.data.comments).toBe(true)
      expect((await searches(brand.id)).every((source) => source.settings.searchIndex.includeComments === true)).toBe(true)
      await bypass(async () => {
        const config = (await prisma.channelConfig.findFirst({ where: { organizationId: ORG, configName: "Monitoring scenarios" } }))!
        const settings = config.settings as any // eslint-disable-line @typescript-eslint/no-explicit-any
        settings.scenarios[0].search.includeExternalComments = null
        await prisma.channelConfig.update({ where: { id: config.id }, data: { settings } })
      })
      const never = (await get(brand.id)).body.data as Brand
      expect(never.comments).toBe(false)
      await put(brand.id, form(never))
      expect((await searches(brand.id)).every((source) => source.settings.searchIndex.includeComments === false)).toBe(true)
    })

    it("refuses before writing: a stale tab, a name taken, somebody's page, a word on both lists, a wrong link", async () => {
      const brand = await made()
      const first = await put(brand.id, form(brand, { words: [...brand.words, "Birinci"] }))
      expect((await put(brand.id, form(brand, { words: [NAME] }))).body.code).toBe("STALE")
      const now = first.body.data as Brand
      const codes = [
        await create({ ...FORM, name: "nümunə mağaza", pages: [] }),
        await create({ ...FORM, name: "Tamam Başqa", words: [], pages: ["https://www.instagram.com/Numune.Magaza/?hl=az"] }),
        await put(brand.id, form(now, { not: ["birinci"] })),
        await put(brand.id, form(now, { pages: ["sadəcə söz"] })),
        await put(brand.id, form(now, { places: ["web"], newsLink: "https://example.com/feed" })),
        await put(brand.id, form(now, { places: [] })),
      ].map(({ status, body }) => [status, body.code])
      expect(codes).toEqual([[409, "EXISTS"], [409, "PAGE_TAKEN"], [400, "NOT_IS_WORD"], [400, "PAGE"], [400, "NEWS_LINK"], [400, "INVALID"]])
      expect((await get(brand.id)).body.data).toEqual({ ...now, write: true })
      expect(await bypass(() => prisma.monitoringSubject.count({ where: { organizationId: ORG } }))).toBe(3)
    })

    it("a news link is kept by a save that does not name it, and its page leaves with the brand's list", async () => {
      const brand = await made({ places: ["youtube", "web"], newsLink: "https://www.google.com/alerts/feeds/12345678901234567890/9876543210987654321" })
      expect(brand.newsLink).toBe(true)
      const saved = (await put(brand.id, form(brand, { pages: [] }))).body.data as Brand
      expect([saved.newsLink, saved.pages]).toEqual([true, []])
      expect(await bypass(() => prisma.monitoringSource.count({ where: { organizationId: ORG, url: { not: null } } }))).toBe(0)
    })

    it("news sites and open channels: read for the brand that chose them, every quarter of an hour, each piece once", async () => {
      const { findDueMonitoringSources, runDueMonitoringSources } = await import("@/lib/social/monitoring-collector")
      const { forgetPlaces } = await import("@/lib/social/news-watch/read")
      const stamp = (hours: number) => new Date(Date.now() - hours * 3_600_000)
      const item = (path: string, title: string, about: string, hours = 1) => `<item><title><![CDATA[${title}]]></title><link>https://report.az/${path}</link><description><![CDATA[${about}]]></description><pubDate>${stamp(hours).toUTCString()}</pubDate></item>`
      const post = (channel: string, id: number, text: string) => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="${channel}/${id}"><div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div><a href="https://t.me/${channel}/${id}"><time datetime="${stamp(1).toISOString()}" class="time">10:00</time></a></div></div>`
      const asked: string[] = []
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input)
        asked.push(url)
        if (url === "https://report.az/rss/") return new Response(`<rss><channel>${item("a/1", "Yeni bina", "Numunə Mağazasında yanğın olub, xilasedicilər gəlib")}${item("a/2", "Hava", "Sabah yağış yağacaq")}${item("a/3", "Köhnə", "Nümunə Mağaza açılıb", 200)}${item("a/4", "İstanbulda yanğın olub", "Üç nəfər xəsarət alıb")}${item("a/5", "Türkiyədə yanğın", "Nümunə Mağazalar kömək göndərib")}</channel></rss>`)
        if (url === "https://t.me/s/apa_az") return new Response(`<html>${post("apa_az", 7, "Nümunə Mağazanın yeni filialı<br/>Bu gün açıldı")}</html>`)
        if (url === "https://t.me/s/qafqazinfo") return new Response(`<html>${post("qafqazinfo", 9, "Nümunə Mağaza haqqında bizim yazı")}</html>`)
        return new Response("closed", { status: 403 })
      }))
      forgetPlaces()
      try {
        const plain = await made({ places: ["web"], pages: [] })
        expect([plain.newsWatch, (await searches(plain.id)).length]).toEqual([false, 0])
        await turn(plain.id, false)
        const brand = await made({ name: "Nümunə Mağazalar", words: [NAME, "Numune Magaza", "yanğın"], places: ["web"], pages: ["https://t.me/qafqazinfo"], newsWatch: true, newsHomeOnly: true })
        expect([brand.newsWatch, brand.places.find((place) => place.place === "web")?.state]).toEqual([true, "wait"])
        const found = () => bypass(() => prisma.socialMention.findMany({ where: { organizationId: ORG, externalId: { startsWith: "news:" } }, orderBy: { platform: "asc" }, select: { platform: true, url: true, authorName: true, subjectMatches: { where: { subjectId: brand.id }, select: { status: true, reason: true } } } }))
        await bypass(() => runDueMonitoringSources({ organizationId: ORG }))
        const [source] = await searches(brand.id)
        const run = await bypass(() => prisma.collectorRun.findFirst({ where: { sourceId: source.id }, orderBy: { startedAt: "desc" } })) as { status: string; newCount: number; error: string | null }
        expect(run, JSON.stringify(run)).toMatchObject({ status: "success", newCount: 3 })
        const rows = await found() as Array<{ platform: string; url: string; authorName: string; subjectMatches: Array<{ status: string }> }>
        expect(rows.filter((row) => row.subjectMatches[0]?.status === "MATCHED").map((row) => [row.platform, row.url, row.authorName]).sort((a, b) => a[1].localeCompare(b[1]))).toEqual([["web", "https://report.az/a/1", "Report"], ["web", "https://report.az/a/5", "Report"], ["telegram", "https://t.me/apa_az/7", "APA"]])
        expect(rows.some((row) => row.url.includes("a/2") || row.url.includes("a/4") || row.url.includes("a/3"))).toBe(false)
        expect((await get(brand.id)).body.data.places.find((place: { place: string }) => place.place === "web").state).toBe("ok")
        const { loadPanel, loadPlaces } = await import("@/lib/social/findings/panel-store")
        const panel = await bypass(() => loadPanel(ORG, { brand: brand.id } as never, { mayLegal: true }))
        expect(panel.places.find((place) => place.place === "telegram")?.state).toBe("ok")
        // «Parametrlər» names it too, right after the news sites it is read with; the other brands are not looked for there.
        const inSettings = await bypass(() => loadPlaces(ORG))
        expect(inSettings.map((place) => place.place)).toEqual(["instagram", "facebook", "tiktok", "youtube", "web", "telegram"])
        expect(["ok", "part"]).toContain(inSettings.at(-1)?.state)

        const due = async (minutes: number) => { await bypass(() => prisma.monitoringSource.updateMany({ where: { id: source.id }, data: { lastCheckedAt: new Date(Date.now() - minutes * 60_000) } })); return (await bypass(() => findDueMonitoringSources({ organizationId: ORG }))).some((one) => one.id === source.id) }
        expect([await due(5), await due(14)]).toEqual([false, true])
        const before = asked.length
        await bypass(() => runDueMonitoringSources({ organizationId: ORG }))
        // What answered is remembered for ten minutes, so another brand does not ask it again.
        expect(asked.slice(before)).not.toContain("https://report.az/rss/")
        expect((await found()).length).toBe(rows.length)

        // The company's own list: a site switched off is not asked, and a story another site repeats joins the first.
        const news = await import("@/app/api/v1/social/news-places/route")
        type Place = { url: string; on: boolean; own: boolean; silent: boolean }
        const press = async (body: unknown) => answer(await news.POST(request("/api/v1/social/news-places", body), undefined as never))
        const listed = async () => (await answer(await news.GET(request("/x"), undefined as never))).body.data as Place[]
        const one = (places: Place[], url: string) => places.find((place) => place.url === url)
        expect([one(await listed(), "https://report.az/rss/"), one(await listed(), "https://oxu.az/feed")]).toMatchObject([{ on: true, own: false, silent: false }, { on: true, silent: true }])
        expect(one((await press({ url: "https://oxu.az/feed", on: false })).body.data, "https://oxu.az/feed")?.on).toBe(false)
        expect([(await press({ url: "https://report.az/rss/", remove: true })).status, (await press({ url: "https://nowhere.az", on: false })).status, (await press({ url: "x" })).status, (await press({ add: "söz" })).body.code]).toEqual([422, 404, 400, "BAD_ADDRESS"])
        signIn(VIEWER, "viewer"); expect((await press({ url: "https://apa.az/rss", on: false })).status).toBe(403)
        signIn(THEIRS, "admin", OTHER); expect(one(await listed(), "https://oxu.az/feed")?.on).toBe(true)
        signIn(MANAGER, "manager")
        const was = asked.length
        forgetPlaces()
        vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
          const url = String(input instanceof Request ? input.url : input); asked.push(url)
          const said = (host: string) => new Response(`<rss><channel><item><title>Nümunə Mağaza Gəncədə yeni böyük filial açır</title><link>https://${host}/n/1</link><pubDate>${stamp(host === "apa.az" ? 2 : 1).toUTCString()}</pubDate></item></channel></rss>`)
          return url === "https://apa.az/rss" ? said("apa.az") : url === "https://publika.az/rss/" ? said("publika.az") : url === "https://lent.az/rss" ? said("lent.az") : new Response("closed", { status: 403 })
        }))
        for (let i = 0; i < 2; i += 1) { await due(20); await bypass(() => runDueMonitoringSources({ organizationId: ORG })) }
        expect(asked.slice(was)).toContain("https://apa.az/rss"); expect(asked.slice(was)).not.toContain("https://oxu.az/feed")
        const told = await bypass(() => prisma.socialMention.findMany({ where: { organizationId: ORG, url: { contains: "/n/1" } }, select: { url: true, sourceMetadata: true } })) as Array<{ url: string; sourceMetadata: { reprints: Array<{ url: string }> } }>
        expect(told.map((row) => [row.url, row.sourceMetadata.reprints.map((where) => where.url).sort()])).toEqual([["https://apa.az/n/1", ["https://lent.az/n/1", "https://publika.az/n/1"]]])
        expect((await page(`shelf=any&days=7&brand=${brand.id}`)).rows.find((row: { url: string }) => row.url === "https://apa.az/n/1")?.reprints).toHaveLength(2)

        const off = await put(brand.id, form((await get(brand.id)).body.data, { newsWatch: false }))
        expect([off.status, off.body.data.newsWatch]).toEqual([200, false])
        expect(await due(600)).toBe(false)
      } finally { vi.unstubAllGlobals(); await bypass(async () => { await prisma.socialMention.updateMany({ where: { organizationId: ORG }, data: { clusterId: null } }); await prisma.mentionCluster.deleteMany({ where: { organizationId: ORG } }); await prisma.ingestEnvelope.deleteMany({ where: { organizationId: ORG } }) }) }
    }, 60_000)

    it("counts exactly what the brand's findings open; another organization and a reader change nothing", async () => {
      const { body } = await answer(await all.GET(request("/x"), undefined as never))
      for (const card of body.data.brands as Array<import("@/lib/social/brands/store").BrandCard>) {
        expect((await page(`shelf=any&days=7&brand=${card.id}`)).total).toBe(card.week.total)
        expect((await page(`shelf=any&days=7&tone=bad&brand=${card.id}`)).total).toBe(card.week.bad)
      }
      const brand = await made()
      signIn(VIEWER, "viewer")
      expect([(await get(brand.id)).body.data.write, (await put(brand.id, form(brand))).status, (await turn(brand.id, false)).status]).toEqual([false, 403, 403])
      signIn(THEIRS, "admin", OTHER)
      expect([(await get(brand.id)).status, (await put(brand.id, form(brand))).status]).toEqual([404, 404])
      expect(((await answer(await all.GET(request("/x"), undefined as never))).body.data.brands as Array<{ name: string }>).map((one) => one.name)).toEqual(["Başqa"])
    })
  })

  describe("«Hesabat»", () => {
    type Sheet = { report: import("@/lib/social/report/model").SocialReport; mail: import("@/lib/social/report/mail").ReportMail | null }
    let sheet!: typeof import("@/app/api/v1/social/report/route")
    let file!: typeof import("@/app/api/v1/social/report/export/route")
    let mail!: typeof import("@/app/api/v1/social/report/mail/route")
    let bell!: typeof import("@/app/api/v1/notifications/route")
    let run!: typeof import("@/lib/social/report/mail").runSocialReports
    const read = async (query = ""): Promise<Sheet> => { const { status, body } = await answer(await sheet.GET(request(`/x?${query}`), undefined as never)); expect(status, JSON.stringify(body)).toBe(200); return body.data }
    const set = async (body: unknown) => answer(await mail.PUT(request("/x", body), undefined as never))
    // The Monday of this week by Baku's clock, ten in the morning: the fixtures lie around it, not around the clock of the machine.
    const today = new Date(Date.now() + 4 * 3_600_000)
    const monday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (today.getUTCDay() + 6) % 7, 6))
    const pass = (at = monday) => bypass(() => run(at))

    beforeAll(async () => {
      sheet = await import("@/app/api/v1/social/report/route"); file = await import("@/app/api/v1/social/report/export/route"); mail = await import("@/app/api/v1/social/report/mail/route")
      bell = await import("@/app/api/v1/notifications/route"); run = (await import("@/lib/social/report/mail")).runSocialReports
    })
    beforeEach(async () => {
      outbox.letters = []; outbox.refuse = false
      await bypass(async () => {
        await prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", kept: "as it was" } } })
        await prisma.monitoringSource.deleteMany({})
        await prisma.socialMention.deleteMany({ where: { organizationId: ORG } })
      })
      const ago = (days: number, hour = 12) => new Date(monday.getTime() - days * DAY + (hour - 6) * 3_600_000)
      await bypass(async () => {
        await mention("w-bad", { sentiment: "negative", publishedAt: ago(1), authorName: "Aytən <b>", text: "Nümunə Çay pisdir 😡 𝗯𝗮𝗵𝗮" })
        await mention("w-done", { sentiment: "negative", publishedAt: ago(3), status: "replied" })
        await mention("w-good", { sentiment: "positive", publishedAt: ago(4), platform: "youtube" }, "brand-b")
        // This Monday's, and never ahead of the clock: until seven in the morning by Baku «seven today» has not come yet.
        await mention("w-late", { sentiment: "negative", publishedAt: new Date(Math.max(ago(0, -4).getTime(), Math.min(ago(0, 3).getTime(), Date.now() - 60_000))) })
        await mention("w-before", { sentiment: "negative", publishedAt: ago(9) })
        await mention("w-older", { publishedAt: ago(16) })
      })
    })
    const last = new Date(monday.getTime() - DAY).toISOString().slice(0, 10)

    it("counts what its findings open, whatever the brand and the period, and says what waits", async () => {
      for (const scope of ["days=7", "days=14", "days=30", "days=30&brand=brand-b"]) {
        const { report } = await read(scope)
        expect((await page(`shelf=any&${scope}`)).total, scope).toBe(report.total)
        for (const [tone, count] of Object.entries(report.tones)) expect((await page(`shelf=any&${scope}&tone=${tone}`)).total, `${scope} ${tone}`).toBe(count)
        for (const place of report.places) expect((await page(`shelf=any&${scope}&place=${place.place}`)).total).toBe(place.total)
        expect(report.decided + report.waiting).toBe(report.tones.bad)
      }
      const { report } = await read(`days=7&to=${last}`)
      expect(report).toMatchObject({ last, total: 3, tones: { bad: 2, neu: 0, good: 1 }, before: 1, decided: 1, waiting: 1 })
      expect(report.posts.map((post) => [post.id, post.decision])).toEqual([["w-bad", null], ["w-done", "replied"]])
      expect(report.silent).toContain("instagram")
      // The same week by its two dates, one day of it, and periods that are none of ours.
      const first = report.first
      expect((await read(`from=${first}&to=${last}`)).report).toMatchObject({ first, last, days: 7, total: 3, before: 1 })
      const single = (await read(`from=${last}&to=${last}`)).report
      expect([single.first, single.last, single.days, single.byDay.length, single.total <= 3]).toEqual([last, last, 1, 1, true])
      for (const wrong of [`from=${last}&to=${first}`, `from=${last}`, "from=2026-01-01&to=2026-12-31", `from=x&to=${last}`]) expect((await sheet.GET(request(`/x?${wrong}`), undefined as never)).status, wrong).toBe(400)
    })

    it("gives the same sheet as a PDF and every post of the period in Excel", async () => {
      const take = async (format: string) => { const response = await file.GET(request(`/x?days=7&to=${last}&format=${format}&locale=az`), undefined as never); expect(response.status).toBe(200); return { bytes: Buffer.from(await response.arrayBuffer()), name: decodeURIComponent(response.headers.get("content-disposition")!) } }
      const pdf = await take("pdf")
      expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-")
      expect(pdf.bytes.toString("latin1")).toContain("https://facebook.com/w-bad")
      expect(pdf.name).toContain(last)
      const book = new (await import("exceljs")).default.Workbook()
      await book.xlsx.load((await take("xlsx")).bytes as never)
      const [figures, posts] = book.worksheets
      expect(figures.getRow(2).getCell(2).value).toBe(3)
      expect(posts.rowCount).toBe(4)
      expect(JSON.stringify(posts.getSheetValues())).toContain("https://facebook.com/w-good")
      expect((await file.GET(request("/x?format=doc"), undefined as never)).status).toBe(400)
      expect((await sheet.GET(request("/x?brand=brand-x"), undefined as never)).status).toBe(404)
    })

    it("mails the week that ended to each of those chosen, once, and leads there from the bell", async () => {
      expect((await read()).mail).toMatchObject({ enabled: false, chosen: [], gets: [ADMIN, MANAGER] })
      expect((await pass()).told).toBe(0)
      expect((await set({ enabled: true })).status).toBe(200)
      // Switched on after nine this Monday: the first letter is the next one's.
      await bypass(() => prisma.$executeRaw`UPDATE organizations SET settings = jsonb_set(settings, '{socialWeeklyReport,enabledAt}', '"2026-01-01T00:00:00.000Z"') WHERE id = ${ORG}`)
      const runs = await Promise.all([pass(), pass()])
      expect(runs.reduce((sum, one) => sum + one.told, 0)).toBe(2)
      expect(outbox.letters.map((letter) => letter.to).sort()).toEqual([`${ADMIN}@example.test`, `${MANAGER}@example.test`])
      const { html, subject } = outbox.letters[0]
      expect(subject).toContain("həftəlik hesabat")
      expect(html).toContain("Bu dövrdə 3 yazı tapıldı, onlardan 2 mənfidir.")
      expect(html).toContain("Aytən &lt;b&gt;")
      expect(html).toContain(`to=${last}`)
      expect(html).not.toContain("w-late")
      expect((await pass(new Date(monday.getTime() + 600_000))).told).toBe(0)
      signIn(MANAGER, "manager")
      expect(JSON.stringify(await (await bell.GET(new NextRequest("http://localhost:3000/api/v1/notifications"), undefined as never)).json())).toContain("social_report")
      expect(await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))).toMatchObject({ settings: { kept: "as it was", language: "az" } })
    })

    it("sends nothing on another day, for an empty week or without the module; a refused letter is not tried again", async () => {
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", socialWeeklyReport: { enabled: true, enabledAt: "2026-01-01T00:00:00.000Z", people: [MANAGER] } } } }))
      expect((await pass(new Date(monday.getTime() + DAY))).told).toBe(0)
      const modules = { social: true, boards: true, crm: true, sales: true, support: true, settings: true }
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { ...modules, social: false } } }))
      expect((await pass()).told).toBe(0)
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules } }))
      outbox.refuse = true
      expect(await pass()).toEqual({ told: 1, mailFailed: 1, failed: 0 })
      expect((await pass()).told).toBe(0)
      await bypass(async () => { await prisma.notification.deleteMany({}); await prisma.socialMention.deleteMany({ where: { organizationId: ORG } }) })
      expect(await pass()).toEqual({ told: 0, mailFailed: 0, failed: 0 })
    })

    it("only whoever runs the section sets the letter, and only for people who can open it", async () => {
      for (const id of [THEIRS, "nobody"]) expect((await set({ people: [id] })).body.code).toBe("PERSON_UNKNOWN")
      expect((await set({ enabled: "yes" })).status).toBe(400)
      expect((await set({ people: [VIEWER] })).body.data.gets).toEqual([VIEWER])
      const sent = await answer(await mail.POST(request("/x?locale=az", {}), undefined as never))
      expect(sent.body.data).toEqual({ sentTo: `${ADMIN}@example.test` })
      signIn(VIEWER, "viewer")
      expect((await read()).mail).toBeNull()
      expect((await set({ enabled: true })).status).toBe(403)
      signIn(THEIRS, "admin", OTHER)
      expect((await read("days=30")).report.brands).toEqual(["Başqa"])
    })
  })
  describe("«Parametrlər»", () => {
    let route!: typeof import("@/app/api/v1/social/settings/route")
    let legal!: typeof import("@/app/api/v1/social/legal-policy/route")
    let bell!: typeof import("@/app/api/v1/notifications/route")
    let run!: typeof import("@/lib/social/complaints").runComplaintNotices
    const read = async () => { const { status, body } = await answer(await route.GET(request("/x"), undefined as never)); expect(status, JSON.stringify(body)).toBe(200); return body.data }
    const set = async (body: unknown) => answer(await route.PUT(request("/x", body), undefined as never))
    const pass = (now = new Date()) => bypass(() => run(now))
    const told = (): Promise<Array<{ userId: string; title: string; message: string }>> => bypass(() => prisma.notification.findMany({ where: { entityType: "social_finding" }, orderBy: { userId: "asc" }, select: { userId: true, title: true, message: true } }))
    const switchedOn = (over: Record<string, unknown> = {}) => bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", kept: "as it was", socialComplaintNotice: { enabled: true, since: new Date(Date.now() - 3_600_000).toISOString(), people: [], mail: false, when: "now", ...over } } } }))

    beforeAll(async () => {
      route = await import("@/app/api/v1/social/settings/route"); legal = await import("@/app/api/v1/social/legal-policy/route")
      bell = await import("@/app/api/v1/notifications/route"); run = (await import("@/lib/social/complaints")).runComplaintNotices
    })
    beforeEach(async () => { outbox.letters = []; outbox.refuse = false; await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", kept: "as it was" } } })) })

    it("tells of a complaint once, and of nothing «Tapıntılar» does not show as one", async () => {
      expect(await pass()).toEqual({ told: 0, failed: 0 })
      expect((await set({ notice: { enabled: true } })).body.data.notice).toMatchObject({ enabled: true, when: "now", mail: false, gets: [ADMIN, MANAGER] })
      // «angry» was found before the switch: it is not news.
      expect((await pass()).told).toBe(0)
      await bypass(async () => {
        await mention("new-bad", { sentiment: "negative", platform: "tiktok", url: "https://www.tiktok.com/@kenar/video/1", authorName: "Aytən", authorHandle: null })
        await mention("new-seen", { sentiment: "negative", status: "reviewed" })
        await mention("new-own", { sentiment: "negative", authorName: "Nümunə Çay", authorHandle: "numune.cay" })
        await mention("new-noise", { sentiment: "negative", sourceMetadata: { socialTriage: { hiddenNoise: true } } })
        await mention("new-calm")
      })
      const runs = await Promise.all([pass(), pass()])
      expect(runs.reduce((sum, one) => sum + one.told, 0)).toBe(1)
      expect(await told()).toEqual([ADMIN, MANAGER].map((userId) => ({ userId, title: "Yeni narazı yazı", message: "Nümunə Çay · TikTok · Aytən" })))
      expect(outbox.letters).toHaveLength(0)
      // Judged unhappy after it was found, and one more: together they are one notice.
      await bypass(async () => { await prisma.socialMention.update({ where: { id: "new-calm" }, data: { sentiment: "negative" } }); await mention("new-other", { sentiment: "negative" }, "brand-b") })
      expect((await pass()).told).toBe(2)
      expect((await told()).filter((one) => one.userId === MANAGER).map((one) => one.title)).toContain("Yeni narazı yazılar: 2")
      expect((await pass()).told).toBe(0)
      signIn(MANAGER, "manager")
      const rung = JSON.stringify(await (await bell.GET(new NextRequest("http://localhost:3000/api/v1/notifications"), undefined as never)).json())
      expect(rung).toContain("social_finding")
      expect((await page("tone=bad")).rows.map((row) => row.id).sort()).toEqual(["angry", "new-bad", "new-calm", "new-other"])
    })

    it("waits for the morning when asked, writes to those named, and is silent without the module", async () => {
      await switchedOn({ people: [VIEWER], mail: true, when: "morning", since: new Date(Date.now() - 3 * DAY).toISOString() })
      // «angry» of every fixture is the other one: both are after the switch here.
      await bypass(() => mention("night", { sentiment: "negative" }))
      const baku = new Date(Date.now() + 4 * 3_600_000)
      const at = (hour: number) => new Date(Date.UTC(baku.getUTCFullYear(), baku.getUTCMonth(), baku.getUTCDate(), hour - 4))
      for (const hour of [3, 8, 13, 22]) expect((await pass(at(hour))).told, String(hour)).toBe(0)
      const modules = { social: true, boards: true, crm: true, sales: true, support: true, settings: true }
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { ...modules, social: false } } }))
      expect((await pass(at(9))).told).toBe(0)
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules } }))
      expect((await pass(at(9))).told).toBe(2)
      expect((await told()).map((one) => one.userId)).toEqual([VIEWER])
      // The mail goes on its own after the bell.
      await vi.waitFor(() => expect(outbox.letters.map((letter) => letter.to)).toEqual([`${VIEWER}@example.test`]))
      expect((await pass(at(10))).told).toBe(0)
    })

    it("is changed by whoever runs the section, one thing at a time; another organization's stands", async () => {
      expect((await set({ tone: "formal" })).body.data).toMatchObject({ tone: "formal", notice: { enabled: false } })
      expect((await set({ notice: { people: [MANAGER], when: "morning" } })).body.data).toMatchObject({ tone: "formal", notice: { gets: [MANAGER], when: "morning" } })
      expect((await set({ tone: null })).body.data.tone).toBeNull()
      expect(await bypass(() => prisma.organization.findUnique({ where: { id: ORG }, select: { settings: true } }))).toMatchObject({ settings: { kept: "as it was", language: "az", socialComplaintNotice: { people: [MANAGER] } } })
      for (const bad of [{}, { tone: "loud" }, { notice: { enabled: "yes" } }, { notice: { since: "2020-01-01" } }, { other: 1 }, null]) expect((await set(bad)).status, JSON.stringify(bad)).toBe(400)
      for (const id of [THEIRS, "nobody"]) expect((await set({ notice: { people: [id] } })).body.code).toBe("PERSON_UNKNOWN")
      signIn(VIEWER, "viewer")
      expect(await read()).toMatchObject({ write: false })
      expect((await set({ tone: "warm" })).status).toBe(403)
      signIn(THEIRS, "admin", OTHER)
      expect(await read()).toMatchObject({ tone: null, notice: { people: [{ id: THEIRS }], enabled: false } })
    })

    it("the legal list is seen and switched only where the desk is open; the places are those of «Panel»", async () => {
      expect((await read()).legal).toBe(true)
      expect((await answer(await legal.PATCH(request("/x", { enabled: false }), undefined as never))).status).toBe(200)
      expect((await read()).legal).toBe(false)
      const { places } = (await answer(await panel.GET(request("/x"), undefined as never))).body.data as { places: Array<{ place: string; state: string }> }
      const mine = (await read()).places as Array<{ place: string; state: string }>
      expect(mine.map((one) => [one.place, one.state])).toEqual(places.filter((one) => mine.some((other) => other.place === one.place)).map((one) => [one.place, one.state]))
      signIn(MANAGER, "manager")
      expect(await read()).toMatchObject({ write: true, legal: null })
      expect((await answer(await legal.PATCH(request("/x", { enabled: true }), undefined as never))).status).toBe(403)
    })

    it("the chosen tone is what the drafts are asked for; none chosen — as before", async () => {
      const { companyReplyVoice } = await import("@/lib/social/settings/voice")
      const voice = () => rls.runWithTenant(ORG, () => companyReplyVoice(ORG)) as Promise<string | null>
      expect(await voice()).toBeNull()
      await set({ tone: "short" })
      expect(await voice()).toContain("120 characters")
    })
  })
})

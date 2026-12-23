/**
 * «Söhbət analitikası» on a real Postgres under the application's own role (owner 2026-12-20, «Начать шаг 1»):
 * the job that analyses calls by itself, the two tables it writes under the tenant policy, and the three
 * routes the page reads and writes.
 *
 * What is proven here and cannot be by a mock:
 *  - WHICH calls the job takes: a call the AI operator took, finished, with a transcript, settled, of the last
 *    week, not a demo call — and that a call with no audit at all is not mistaken for a demo call;
 *  - a job that pays for AI marks its failures: a call the model could not read is tried again a quarter of an
 *    hour later, three times in all, and then left alone; an organization whose AI is not available is passed
 *    over without a mark;
 *  - two runs at once analyse a call once (the job's lease);
 *  - the tables keep to their organization for the application's role, and the migration's CHECKs refuse a
 *    verdict nobody gave and a review with no reviewer;
 *  - the board's numbers against the rows; a non-manager sees their own calls; another organization sees
 *    nothing and can decide nothing; only a manager says «right» or «a mistake», and a mistake leaves the counts.
 *
 * Stood in for: the session cookie and the model (its answer is written by hand, as the model would give it).
 *
 * Set CALL_QUALITY_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55514:5432 postgres:16
 *   CALL_QUALITY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55514/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy, where
 * CALL_QUALITY_DB_GATE=required makes a missing URL a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Prisma, PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { CallTurn, RawCallReading } from "@/lib/call-quality/types"

const adminUrl = process.env.CALL_QUALITY_TEST_DATABASE_URL
if (!adminUrl && process.env.CALL_QUALITY_DB_GATE === "required") {
  throw new Error("CALL_QUALITY_TEST_DATABASE_URL is required by the call quality database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CALL_QUALITY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `call_quality_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "call-quality-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

/** The model: what it is asked and what it answers. */
const model = vi.hoisted(() => ({
  asked: [] as string[],
  answer: null as null | ((organizationId: string, text: string) => unknown),
}))
vi.mock("@/lib/call-quality/read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/call-quality/read")>()),
  readCallWithModel: async (organizationId: string, turns: readonly CallTurn[]) => {
    const text = turns.map((turn) => turn.text).join(" ")
    model.asked.push(text)
    return { reading: await model.answer!(organizationId, text), model: "stub-model" }
  },
}))

/** What left the building: the weekly report's letters and pushes. */
const outbox = vi.hoisted(() => ({ letters: [] as Array<{ to: string; subject: string; html: string; organizationId?: string }>, pushes: [] as string[], paths: [] as string[], refuse: false }))
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: async (letter: { to: string; subject: string; html: string; organizationId?: string }) => {
    outbox.letters.push(letter)
    return outbox.refuse ? { success: false, error: "refused" } : { success: true, messageId: "m" }
  },
}))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: async (_organizationId: string, userId: string, payload?: { url?: string }) => { outbox.pushes.push(userId); outbox.paths.push(payload?.url ?? "") },
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "call-quality-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
/** `db push` builds neither the CHECKs nor the policies: both come from the migration, as written. */
function migrationGuards(): string {
  const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270224090000_call_quality/migration.sql"), "utf8")
  const from = migration.indexOf("-- What the columns may hold")
  if (from < 0) throw new Error("the call quality migration no longer has its guards section")
  return migration.slice(from)
}

const BANK = "org-bank"
const OTHER = "org-other"
/**
 * The test's own clock, close to the real one: the latest 10:01 or 16:01 UTC at least an hour ago. The job is run at it,
 * while the page and the board read the real time (their routes pass no moment): a clock fixed on one date made every
 * call of the test «older than the week» seven days later and turned the gate red for every release. Both times are
 * afternoon in Baku, so no day of the organization splits under the data.
 */
const NOW = (() => {
  const hourAgo = Date.now() - 60 * 60_000
  const day = new Date(hourAgo)
  day.setUTCHours(0, 0, 0, 0)
  return new Date([16, 10, -8].map((hour) => day.getTime() + hour * 3_600_000 + 60_000).find((at) => at <= hourAgo)!)
})()
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000)

const BLOCKED_CARD = [
  "AI operator: Salam, Nümunə Bank, sizə necə kömək edə bilərəm?",
  "Müştəri: Salam. Kartım yenə bloklanıb, pulumu çıxara bilmirəm.",
  "AI operator: Sistemdə heç nə görünmür, bir az gözləyin.",
  "Müştəri: Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!",
  "AI operator: Mən sizə artıq dedim, bu bizim problemimiz deyil, filiala gedin.",
  "Müştəri: Belə olmaz. Həll etməsəniz, Mərkəzi Banka şikayət yazacam.",
  "AI operator: Başa düşdüm.",
  "Müştəri: Sağ olun, çox pis xidmətdir.",
].join("\n")
const SAVED = [
  "AI operator: Salam, sizə necə kömək edə bilərəm?",
  "Müştəri: Hesabımdan iki dəfə komissiya tutulub, bu nə biabırçılıqdır!",
  "AI operator: Üzr istəyirəm, haqlısınız. İndi özüm yoxlayıram.",
  "Müştəri: Yaxşı, gözləyirəm, amma çox əsəbiyəm.",
  "AI operator: Artıq komissiya bu gün hesabınıza qaytarılacaq.",
  "Müştəri: Çox sağ olun, bunu gözləmirdim, təşəkkür edirəm!",
].join("\n")
const CALM = (word: string) => [
  "AI operator: Salam, buyurun.",
  `Müştəri: Salam, ${word} haqqında məlumat almaq istəyirəm, iş saatlarınız necədir?`,
  "AI operator: Hər gün doqquzdan altıya qədər işləyirik.",
  "Müştəri: Aydındır, çox sağ olun, sabah gələcəm.",
].join("\n")
const TOO_SHORT = "AI operator: Salam, buyurun.\nMüştəri: Alo\nMüştəri: Səhv düşmüşəm"
/** An order line's call: the caller drifts off the order, the AI says what the line is told to say (scripted.ts). */
const OFF_TOPIC = [
  "AI operator: Satış şöbəsi, salam! Hansı aptekdən zəng edirsiniz?",
  "Müştəri: 443 aptekindən. Siz kimsiniz, robotsunuz? Bu nə cəfəngiyyatdır, mən şikayət etmək istəyirəm.",
  "AI operator: Mən yalnız sifariş qəbul edirəm, nə əlavə edək?",
  "Müştəri: Yaxşı, iki qutu Nurofen yazın, qiyməti nədir?",
  "AI operator: Qiyməti barədə menecer sizə özü zəng edəcək.",
  "Müştəri: Oldu, sağ olun.",
].join("\n")
const OFF_TOPIC_READING: RawCallReading = {
  moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: 0 }, { turn: 6, mood: 0 }],
  signals: [
    { kind: "complaint_intent", turn: 2, quote: "mən şikayət etmək istəyirəm" },
    { kind: "rude_language", turn: 3, quote: "Mən yalnız sifariş qəbul edirəm" },
    { kind: "passes_responsibility", turn: 5, quote: "Qiyməti barədə menecer sizə özü zəng edəcək" },
  ],
  good: [], outcome: "resolved", hadRequest: true, confidence: "high",
}

const READINGS: Array<[string, RawCallReading]> = [
  ["Mərkəzi Banka", {
    moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }, { turn: 8, mood: -2 }],
    signals: [
      { kind: "repeat_contact", turn: 4, quote: "Üçüncü dəfədir zəng edirəm" },
      { kind: "complaint_intent", turn: 6, quote: "Mərkəzi Banka şikayət yazacam" },
      { kind: "passes_responsibility", turn: 5, quote: "bu bizim problemimiz deyil, filiala gedin" },
      // Nobody said it: it must not reach the supervisor.
      { kind: "leaving_intent", turn: 6, quote: "Hesabımı bağlayıb başqa banka keçəcəm" },
    ],
    good: [], outcome: "unresolved", hadRequest: true, confidence: "high",
  }],
  ["443 aptekindən", OFF_TOPIC_READING],
  ["komissiya", {
    moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 6, mood: 2 }],
    signals: [],
    good: [{ kind: "empathy", turn: 3, quote: "Üzr istəyirəm, haqlısınız" }, { kind: "next_step", turn: 5, quote: "komissiya bu gün hesabınıza qaytarılacaq" }],
    outcome: "resolved", hadRequest: true, confidence: "high",
  }],
]
const calmReading: RawCallReading = { moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: 1 }], signals: [], good: [], outcome: "resolved", hadRequest: true, confidence: "high" }
function answerByText(_organizationId: string, text: string): RawCallReading {
  return READINGS.find(([needle]) => text.includes(needle))?.[1] ?? calmReading
}

const get = (url: string) => new NextRequest(`http://localhost:3000${url}`, { headers: { "user-agent": "Mozilla/5.0 (Test)" } })
const post = (url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method: "POST", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)" }, body: JSON.stringify(body),
})
const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe.skipIf(!scratch)("conversation analysis of calls on a real Postgres", () => {
  let admin!: PrismaClient
  let app!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let job!: typeof import("@/lib/call-quality/run")
  let tick!: typeof import("@/lib/call-quality/tick")
  let reader!: typeof import("@/lib/call-quality/read")
  let board!: typeof import("@/app/api/v1/conversation-insights/quality/route")
  let card!: typeof import("@/app/api/v1/conversation-insights/calls/[id]/route")
  let review!: typeof import("@/app/api/v1/conversation-insights/signals/[id]/route")

  const PEOPLE = {
    "u-manager": { orgId: BANK, role: "manager", name: "Rəhbər" },
    "u-sales": { orgId: BANK, role: "sales", name: "Satıcı" },
    "u-support": { orgId: BANK, role: "support", name: "Dəstək" },
    "u-other": { orgId: OTHER, role: "admin", name: "Digər" },
  } as const
  const as = (userId: keyof typeof PEOPLE) => {
    const who = PEOPLE[userId]
    session.current = { user: { id: userId, organizationId: who.orgId, role: who.role, email: `${userId}@example.test`, name: who.name } }
  }

  let seq = 0
  /** A finished call of the AI operator with its first analysis written ten minutes ago, unless said otherwise. */
  async function call(id: string, transcription: string | null, over: Partial<Prisma.CallLogUncheckedCreateInput> = {}) {
    seq += 1
    await admin.callLog.create({ data: {
      id, organizationId: BANK, provider: "asterisk", providerCallId: `provider-${id}`, direction: "inbound",
      fromNumber: `+99450000${String(seq).padStart(4, "0")}`, toNumber: "+994125550000", status: "completed", duration: 185,
      callMode: "ai", transcription, insights: { version: 1, sentiment: "neutral", summary: `Xülasə ${id}`, topics: ["kart"], actionItems: [] },
      insightsAt: minutes(-10), createdAt: minutes(-30 - seq), ...over,
    } })
  }
  const run = (at: Date) => rls.runWithRlsBypass(() => job.runCallQuality(at, reader.readCallWithModel))
  const quality = (id: string) => admin.callQuality.findUnique({ where: { callLogId: id }, include: { signals: { orderBy: { kind: "asc" } } } })

  beforeAll(async () => {
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, migrationGuards())
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'call-quality-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminDb })
    for (const id of [BANK, OTHER]) {
      await admin.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", addons: ["voip"], modules: { voip: true, crm: true } } })
    }
    for (const [id, who] of Object.entries(PEOPLE)) {
      await admin.user.create({ data: { id, organizationId: who.orgId, email: `${id}@example.test`, name: who.name, passwordHash: "x", role: who.role } })
    }
    app = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    job = await import("@/lib/call-quality/run")
    tick = await import("@/lib/call-quality/tick")
    reader = await import("@/lib/call-quality/read")
    board = await import("@/app/api/v1/conversation-insights/quality/route")
    card = await import("@/app/api/v1/conversation-insights/calls/[id]/route")
    review = await import("@/app/api/v1/conversation-insights/signals/[id]/route")
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    await admin?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  beforeEach(async () => {
    await admin.callLog.deleteMany({})
    await admin.systemJobLease.deleteMany({})
    model.asked.length = 0
    model.answer = answerByText
    session.current = null
  })

  describe("the job that analyses calls by itself", () => {
    it("takes the calls it can read and no others — and a call with no audit is not a demo call", async () => {
      await call("c-complaint", BLOCKED_CARD)
      await call("c-saved", SAVED, { consentAudit: { recordingNotice: true } })
      await call("c-short", TOO_SHORT)
      await call("c-demo", CALM("demo"), { consentAudit: { via: "demo_center" } })
      await call("c-person", CALM("insan"), { callMode: "human" })
      await call("c-fresh", CALM("təzə"), { insightsAt: minutes(-1) })
      // Nothing says this call is over: no first analysis and no end.
      await call("c-unanalysed", CALM("təhlilsiz"), { insightsAt: null, insights: undefined })
      // The order line's call gets no first analysis at all — it is taken once it has been over a while. In the
      // other organization, so that the share of a run one organization takes does not decide it.
      const line = { organizationId: OTHER, insightsAt: null, insights: undefined, consentAudit: { pharmacyInboundPreview: { at: "x" } } }
      await call("c-line", CALM("xətt"), { ...line, endedAt: minutes(-10) })
      await call("c-line-fresh", CALM("təzə xətt"), { ...line, endedAt: minutes(-1) })
      await call("c-old", CALM("köhnə"), { createdAt: minutes(-8 * 24 * 60) })
      await call("c-ringing", CALM("davam"), { status: "in-progress" })
      await call("c-silent", null)

      expect(await run(NOW)).toEqual({ analysed: 3, notEnough: 1, failed: 0, unavailable: 0 })
      // The short call was never sent to the model: nothing to pay for.
      expect(model.asked).toHaveLength(3)
      expect((await admin.callQuality.findMany({ select: { callLogId: true } })).map((row) => row.callLogId).sort()).toEqual(["c-complaint", "c-line", "c-saved", "c-short"])

      const complaint = await quality("c-complaint")
      expect(complaint).toMatchObject({ organizationId: BANK, status: "analysed", attempts: 1, moodStart: -1, moodEnd: -2, moodWorst: -2, outcome: "unresolved", model: "stub-model" })
      expect(complaint!.signals.map((signal) => [signal.kind, signal.severity, signal.speaker, signal.quote, signal.turnIndex, signal.status])).toEqual([
        ["complaint_intent", "critical", "customer", "Mərkəzi Banka şikayət yazacam.", 5, "open"],
        ["left_upset", "critical", "customer", "Sağ olun, çox pis xidmətdir.", 7, "open"],
        ["no_solution", "warning", null, null, null, "open"],
        ["passes_responsibility", "warning", "operator", "bu bizim problemimiz deyil, filiala gedin.", 4, "open"],
        ["repeat_contact", "warning", "customer", "Üçüncü dəfədir zəng edirəm", 3, "open"],
      ])
      const saved = await quality("c-saved")
      expect(saved).toMatchObject({ status: "analysed", moodStart: -2, moodEnd: 2, outcome: "resolved" })
      expect(saved!.signals.map((signal) => [signal.kind, signal.area, signal.quote])).toEqual([["saved_call", "good", "Üzr istəyirəm, haqlısınız. İndi özüm yoxlayıram."]])
      expect(await quality("c-short")).toMatchObject({ status: "not_enough", model: null, result: null, signals: [] })

      // Nothing is left to do: a second run reads nothing and asks nothing.
      expect(await run(NOW)).toEqual({ analysed: 0, notEnough: 0, failed: 0, unavailable: 0 })
      expect(model.asked).toHaveLength(3)
      // Five minutes on, the call whose first analysis had only just been written, and the line's call that had
      // only just ended, have settled: it is their turn.
      expect(await run(minutes(5))).toEqual({ analysed: 2, notEnough: 0, failed: 0, unavailable: 0 })
      expect(await quality("c-fresh")).toMatchObject({ status: "analysed", moodEnd: 1, signals: [] })
      expect(await quality("c-line-fresh")).toMatchObject({ status: "analysed", signals: [] })
      expect(await quality("c-unanalysed")).toBeNull()
    })

    it("does not hold against the AI what its company told it to say word for word — only on its own calls", async () => {
      // Owner, 2026-12-21, on Zeytun's line: «Mən yalnız sifariş qəbul edirəm, nə əlavə edək?», the line's answer to
      // anything off the order, came back as «Operator kobud danışdı».
      const channel = "voip-scripted"
      await admin.channelConfig.deleteMany({ where: { id: channel } })
      await admin.channelConfig.create({ data: { id: channel, organizationId: BANK, channelType: "voip", configName: "Line", isActive: true,
        settings: { provider: "asterisk", voiceAgentPrompt: "Qiyməti soruşanda de: «Qiyməti barədə menecer sizə özü zəng edəcək.» Başqa heç nə." } } })
      const line = { consentAudit: { pharmacyInboundPreview: { at: "x" } }, channelConfigId: channel }
      await call("c-line-script", OFF_TOPIC, line)
      // The same words on an AI call of no line and no channel: nobody told this AI to say them.
      await call("c-unscripted", OFF_TOPIC)

      expect(await run(NOW)).toEqual({ analysed: 2, notEnough: 0, failed: 0, unavailable: 0 })
      const scripted = await quality("c-line-script")
      // The customer's own words stay; the line's sentence and the channel's quoted sentence are not the AI's fault.
      expect(scripted!.signals.map((signal) => [signal.kind, signal.quote])).toEqual([["complaint_intent", "mən şikayət etmək istəyirəm."]])
      // A quote that was in the conversation is not one the model made up: the reading is trusted as before.
      expect((scripted!.result as { confidence?: string }).confidence).toBe("high")
      const unscripted = await quality("c-unscripted")
      expect(unscripted!.signals.map((signal) => signal.kind).sort()).toEqual(["complaint_intent", "passes_responsibility", "rude_language"])
      await admin.channelConfig.deleteMany({ where: { id: channel } })
    })

    it("tries a call the model could not read three times, a quarter of an hour apart, and then leaves it alone", async () => {
      await call("c-broken", CALM("sınıq"))
      model.answer = () => { throw new Error("upstream closed the connection") }

      expect(await run(NOW)).toEqual({ analysed: 0, notEnough: 0, failed: 1, unavailable: 0 })
      expect(await quality("c-broken")).toMatchObject({ status: "failed", attempts: 1, lastError: "Error", analysedAt: null })
      // Five minutes later it is too early: the model is not asked again.
      expect((await run(minutes(5))).failed).toBe(0)
      expect(model.asked).toHaveLength(1)

      // `updatedAt` is the database's clock: move the row back instead of waiting a quarter of an hour.
      const aged = () => admin.callQuality.updateMany({ where: { callLogId: "c-broken" }, data: { updatedAt: minutes(-20) } })
      await aged()
      expect((await run(NOW)).failed).toBe(1)
      await aged()
      expect((await run(NOW)).failed).toBe(1)
      expect(await quality("c-broken")).toMatchObject({ status: "failed", attempts: 3 })
      await aged()
      expect(await run(NOW)).toEqual({ analysed: 0, notEnough: 0, failed: 0, unavailable: 0 })
      expect(model.asked).toHaveLength(3)

      // An answer that reads but holds nothing usable is a failure too, by its own name — never a calm call.
      await call("c-empty", CALM("boş"))
      model.answer = () => ({ moods: [], signals: [], good: [], outcome: "resolved", hadRequest: false, confidence: "high" })
      expect((await run(NOW)).failed).toBe(1)
      expect(await quality("c-empty")).toMatchObject({ status: "failed", lastError: "no_moods" })
    })

    it("a retry that succeeds replaces the failure, and the verdict of a later attempt replaces the signals of an earlier one", async () => {
      await call("c-retry", BLOCKED_CARD)
      model.answer = () => { throw new Error("timeout") }
      await run(NOW)
      await admin.callQuality.updateMany({ where: { callLogId: "c-retry" }, data: { updatedAt: minutes(-20) } })
      model.answer = answerByText
      expect((await run(NOW)).analysed).toBe(1)
      const row = await quality("c-retry")
      expect(row).toMatchObject({ status: "analysed", attempts: 2, lastError: null })
      expect(row!.signals).toHaveLength(5)
    })

    it("passes over an organization whose AI is not available, without a mark and without stopping the others", async () => {
      await admin.callLog.create({ data: {
        id: "c-other", organizationId: OTHER, provider: "asterisk", providerCallId: "provider-c-other", direction: "inbound", fromNumber: "+994500009999",
        toNumber: "+994125550001", status: "completed", callMode: "ai", transcription: CALM("digər"), insightsAt: minutes(-10), createdAt: minutes(-5),
      } })
      await call("c-bank", CALM("bank"))
      const { AiUnavailableError } = await import("@/lib/ai/gateway")
      model.answer = (organizationId) => {
        if (organizationId === OTHER) throw new AiUnavailableError("budget_exceeded")
        return calmReading
      }
      expect(await run(NOW)).toEqual({ analysed: 1, notEnough: 0, failed: 0, unavailable: 1 })
      expect(await quality("c-other")).toBeNull()
      expect(await quality("c-bank")).toMatchObject({ status: "analysed", signals: [] })
    })

    it("keeps a call's attempts when the provider never read it — a refused key, a rate limit, an outage — but counts a timeout", async () => {
      await call("c-outage", CALM("fasilə"))
      const refuse = (fields: Record<string, unknown>) => { model.answer = () => { throw Object.assign(new Error("provider"), fields) } }
      for (const fields of [{ status: 529 }, { status: 429 }, { status: 401 }, { name: "APIConnectionError" }]) {
        refuse(fields)
        expect(await run(NOW)).toEqual({ analysed: 0, notEnough: 0, failed: 0, unavailable: 1 })
      }
      // Four runs, four requests, and the call is as it was: nothing about it failed.
      expect(model.asked).toHaveLength(4)
      expect(await quality("c-outage")).toBeNull()
      // A request that timed out may be the call's own doing: that one is counted.
      refuse({ name: "APIConnectionTimeoutError" })
      expect((await run(NOW)).failed).toBe(1)
      expect(await quality("c-outage")).toMatchObject({ status: "failed", attempts: 1, lastError: "APIConnectionTimeoutError" })
      // And a request the provider refused as malformed is the call's too.
      await call("c-bad-request", CALM("sorğu"))
      refuse({ status: 400, name: "BadRequestError" })
      expect((await run(NOW)).failed).toBe(1)
    })

    it("reads no more than its share of a run from one organization, newest first", async () => {
      for (let index = 0; index < 5; index += 1) await call(`c-many-${index}`, CALM(`zəng${index}`), { createdAt: minutes(-60 + index) })
      expect((await run(NOW)).analysed).toBe(job.QUALITY_CALLS_PER_ORG)
      expect((await admin.callQuality.findMany({ select: { callLogId: true }, orderBy: { callLogId: "asc" } })).map((row) => row.callLogId)).toEqual(["c-many-2", "c-many-3", "c-many-4"])
      expect((await run(NOW)).analysed).toBe(2)
    })

    it("analyses a call once when two runs start at the same moment", async () => {
      await call("c-once", BLOCKED_CARD)
      await Promise.all([
        rls.runWithRlsBypass(() => tick.callQualityTick(NOW)),
        rls.runWithRlsBypass(() => tick.callQualityTick(NOW)),
      ])
      expect(model.asked).toHaveLength(1)
      expect(await quality("c-once")).toMatchObject({ status: "analysed", attempts: 1 })
    })
  })

  describe("the tables under the tenant policy and the migration's guards", () => {
    it("keeps an analysis and its signals to their organization for the application's role", async () => {
      await call("c-complaint", BLOCKED_CARD)
      await run(NOW)
      expect(await rls.runWithTenant(BANK, () => Promise.all([app.callQuality.count(), app.callQualitySignal.count()]))).toEqual([1, 5])
      expect(await rls.runWithTenant(OTHER, () => Promise.all([app.callQuality.count(), app.callQualitySignal.count()]))).toEqual([0, 0])
      // Another organization can neither decide a signal nor write one under the bank's name.
      expect((await rls.runWithTenant(OTHER, () => app.callQualitySignal.updateMany({ data: { status: "dismissed", reviewedById: "u-other", reviewedAt: NOW } }))).count).toBe(0)
      const row = (await quality("c-complaint"))!
      await expect(rls.runWithTenant(OTHER, () => app.callQualitySignal.create({ data: {
        organizationId: BANK, callLogId: "c-complaint", qualityId: row.id, kind: "customer_abusive", area: "customer", severity: "info",
      } }))).rejects.toThrow()
    })

    it("refuses a verdict nobody gave, a mood off the scale and a review with no reviewer", async () => {
      await call("c-guard", CALM("qayda"))
      const base = { organizationId: BANK, callLogId: "c-guard" }
      await expect(admin.callQuality.create({ data: { ...base, status: "analysed" } })).rejects.toThrow()
      await expect(admin.callQuality.create({ data: { ...base, status: "seen" } })).rejects.toThrow()
      await expect(admin.callQuality.create({ data: { ...base, status: "failed", moodEnd: 3 } })).rejects.toThrow()
      const row = await admin.callQuality.create({ data: { ...base, status: "not_enough" } })
      const signal = { ...base, qualityId: row.id, kind: "left_upset", area: "customer", severity: "warning" }
      await expect(admin.callQualitySignal.create({ data: { ...signal, status: "confirmed" } })).rejects.toThrow()
      await expect(admin.callQualitySignal.create({ data: { ...signal, reviewedById: "u-manager", reviewedAt: NOW } })).rejects.toThrow()
      await expect(admin.callQualitySignal.create({ data: { ...signal, severity: "terrible" } })).rejects.toThrow()
      await admin.callQualitySignal.create({ data: signal })
      // One signal of a kind per call.
      await expect(admin.callQualitySignal.create({ data: signal })).rejects.toThrow()
      // The analysis goes with its call.
      await admin.callLog.delete({ where: { id: "c-guard" } })
      expect(await admin.callQualitySignal.count()).toBe(0)
    })
  })

  describe("what the page reads and the supervisor decides", () => {
    async function seeded() {
      await call("c-complaint", BLOCKED_CARD, { userId: "u-sales" })
      await call("c-saved", SAVED, { userId: "u-support" })
      await call("c-calm", CALM("sakit"))
      await call("c-short", TOO_SHORT)
      await call("c-waiting", CALM("gözləyən"), { insightsAt: minutes(-1) })
      await call("c-demo", CALM("demo"), { consentAudit: { via: "demo_center" } })
      // One organization's share of a run is three calls: the fourth is read by the next run.
      await run(NOW)
      await run(NOW)
    }
    const readBoard = async (query = "") => {
      const response = await board.GET(get(`/api/v1/conversation-insights/quality?days=7${query}`), undefined as never)
      return { status: response.status, body: await response.json() }
    }

    it("counts the tiles from the rows and queues the calls that need attention, the urgent first", async () => {
      await seeded()
      as("u-manager")
      const { status, body } = await readBoard()
      expect(status).toBe(200)
      // Five calls the analysis can read (the demo call is not one of them): four looked at — three with a
      // verdict and one set aside as too short — and one still waiting.
      expect(body.data.tiles).toEqual({ readable: 5, analysed: 4, attention: 1, urgent: 1, leftUpset: 1, saved: 1, complaintIntent: 1, operatorConduct: 1 })
      expect(body.data.mayReview).toBe(true)
      expect(body.data.calls).toHaveLength(1)
      expect(body.data.calls[0]).toMatchObject({ id: "c-complaint", callMode: "ai", operator: "Satıcı", moodStart: -1, moodEnd: -2, summary: "Xülasə c-complaint" })
      // The most serious first; of equally serious ones, what was SAID before what was worked out from the course.
      expect(body.data.calls[0].signals.map((signal: { kind: string }) => signal.kind)).toEqual(["complaint_intent", "left_upset", "repeat_contact", "passes_responsibility", "no_solution"])
      expect(body.data.calls[0].signals[0]).toMatchObject({ severity: "critical", quote: "Mərkəzi Banka şikayət yazacam.", turnIndex: 5, status: "open" })

      expect((await readBoard("&filter=good")).body.data.calls.map((row: { id: string }) => row.id)).toEqual(["c-saved"])
      expect((await readBoard("&filter=operator")).body.data.calls.map((row: { id: string }) => row.id)).toEqual(["c-complaint"])
      expect((await readBoard("&filter=all")).body.data.calls.map((row: { id: string }) => row.id)).toEqual(["c-complaint", "c-saved"])
    })

    it("opens with a tile exactly the calls the tile counts — a confirmed signal still counted, a mistake gone", async () => {
      await seeded()
      // Two more calls with one signal each: a customer who says they will leave, an operator who was rude.
      const lone = async (id: string, kind: string, area: string, severity: string) => {
        await call(id, CALM(id))
        const row = await admin.callQuality.create({ data: { organizationId: BANK, callLogId: id, status: "not_enough" } })
        return admin.callQualitySignal.create({ data: { organizationId: BANK, callLogId: id, qualityId: row.id, kind, area, severity, status: "open" } })
      }
      await lone("c-leaving", "leaving_intent", "customer", "warning")
      const rude = await lone("c-rude", "rude_language", "operator", "critical")
      as("u-manager")
      const calls = async (filter: string) => (await readBoard(`&filter=${filter}`)).body.data.calls.map((row: { id: string }) => row.id).sort()
      const tiles = async () => (await readBoard()).body.data.tiles

      // The part of the queue about customers holds every customer signal; the tile holds its own.
      expect(await calls("customer")).toEqual(["c-complaint", "c-leaving"])
      expect(await calls("complaint")).toEqual(["c-complaint"])
      expect(await calls("left_upset")).toEqual(["c-complaint"])
      expect(await calls("conduct")).toEqual(["c-complaint", "c-rude"])
      expect(await tiles()).toMatchObject({ complaintIntent: 1, leftUpset: 1, operatorConduct: 2 })
      // In a call listed for the operator's conduct the operator's signals are there to be shown.
      const conduct = (await readBoard("&filter=conduct")).body.data.calls.find((row: { id: string }) => row.id === "c-complaint")
      expect(conduct.signals.some((signal: { area: string }) => signal.area === "operator")).toBe(true)

      // Confirmed: it no longer waits in the queue, and the tile still counts it — and still opens it.
      const decide = (id: string, status: string) => review.POST(post(`/api/v1/conversation-insights/signals/${id}`, { status }), params(id))
      expect((await decide(rude.id, "confirmed")).status).toBe(200)
      expect(await calls("operator")).toEqual(["c-complaint"])
      expect(await calls("conduct")).toEqual(["c-complaint", "c-rude"])
      expect((await tiles()).operatorConduct).toBe(2)
      // A mistake is counted nowhere and opened by nothing.
      expect((await decide(rude.id, "dismissed")).status).toBe(200)
      expect(await calls("conduct")).toEqual(["c-complaint"])
      expect((await tiles()).operatorConduct).toBe(1)

      // A filter the server does not know reads as the queue itself, never as «everything».
      expect(await calls("everything")).toEqual(await calls("attention"))
      // Another organization opens nothing with a tile either.
      as("u-other")
      expect(await calls("conduct")).toEqual([])
    })

    it("shows a person who is not a manager their own calls only, and another organization nothing", async () => {
      await seeded()
      as("u-support")
      const mine = await readBoard("&filter=all")
      expect(mine.body.data.tiles).toMatchObject({ readable: 1, analysed: 1, attention: 0, saved: 1, complaintIntent: 0 })
      expect(mine.body.data.calls.map((row: { id: string }) => row.id)).toEqual(["c-saved"])
      expect(mine.body.data.mayReview).toBe(false)
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-complaint"), params("c-complaint"))).status).toBe(404)
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-saved"), params("c-saved"))).status).toBe(200)

      as("u-other")
      const theirs = await readBoard("&filter=all")
      expect(theirs.body.data.tiles).toEqual({ readable: 0, analysed: 0, attention: 0, urgent: 0, leftUpset: 0, saved: 0, complaintIntent: 0, operatorConduct: 0 })
      expect(theirs.body.data.calls).toEqual([])
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-complaint"), params("c-complaint"))).status).toBe(404)
    })

    it("opens a call as the analysis read it, and says what state a call without an analysis is in", async () => {
      await seeded()
      as("u-manager")
      const response = await card.GET(get("/api/v1/conversation-insights/calls/c-complaint"), params("c-complaint"))
      const { data } = await response.json()
      expect(data).toMatchObject({ id: "c-complaint", state: "analysed", outcome: "unresolved", moodStart: -1, moodEnd: -2, moodWorst: -2, transcriptChanged: false, mayReview: true, summary: "Xülasə c-complaint", topics: ["kart"] })
      expect(data.turns).toHaveLength(8)
      expect(data.turns[5]).toEqual({ speaker: "customer", text: "Belə olmaz. Həll etməsəniz, Mərkəzi Banka şikayət yazacam." })
      expect(data.result.measured).toEqual({ customerWords: 29, operatorWords: 27, operatorShare: 48, customerTurns: 4, operatorTurns: 4, longestOperatorWords: 10 })
      expect(data.result.turningPoints).toEqual([expect.objectContaining({ turn: 3, direction: "down", operatorBefore: { turn: 2, quote: "Sistemdə heç nə görünmür, bir az gözləyin." } })])
      // The quote the model made up is nowhere in what the supervisor is shown.
      expect(JSON.stringify(data)).not.toContain("başqa banka keçəcəm")

      const states = async (id: string) => (await (await card.GET(get(`/api/v1/conversation-insights/calls/${id}`), params(id))).json()).data.state
      expect(await states("c-short")).toBe("not_enough")
      expect(await states("c-waiting")).toBe("waiting")
      // «On its way» is said only of a call the job will take. A person's call, a demo call and a call older
      // than the job's window are outside it; a text that does not say who spoke cannot be read at all —
      // whatever the job stored for it.
      await call("c-person", CALM("insan"), { callMode: "human" })
      // Nine days before the test's own clock: before the job's window at NOW and the card's at the real time alike.
      await call("c-old", CALM("köhnə"), { createdAt: minutes(-9 * 24 * 60) })
      await call("c-unlabelled", "Salam, kartım bloklanıb. Bir az gözləyin, yoxlayıram. Sağ olun.")
      await run(NOW)
      expect(await quality("c-unlabelled")).toMatchObject({ status: "not_enough" })
      expect([await states("c-person"), await states("c-demo"), await states("c-old"), await states("c-unlabelled")]).toEqual(["outside", "outside", "outside", "unreadable"])

      // A second part appended after the analysis (a call handed to a person and back) is said, not hidden.
      await admin.callLog.update({ where: { id: "c-complaint" }, data: { transcription: `${BLOCKED_CARD}\nAI operator: Yenidən salam.` } })
      expect((await (await card.GET(get("/api/v1/conversation-insights/calls/c-complaint"), params("c-complaint"))).json()).data.transcriptChanged).toBe(true)
    })

    it("lets only a manager decide a signal; a mistake leaves the counts, and the share appears after five checks of a kind", async () => {
      await seeded()
      const signals = (await quality("c-complaint"))!.signals
      const complaint = signals.find((signal) => signal.kind === "complaint_intent")!
      const decide = (id: string, status: string) => review.POST(post(`/api/v1/conversation-insights/signals/${id}`, { status }), params(id))

      as("u-sales")
      expect((await decide(complaint.id, "dismissed")).status).toBe(403)
      as("u-other")
      expect((await decide(complaint.id, "dismissed")).status).toBe(404)
      expect(await admin.callQualitySignal.findUnique({ where: { id: complaint.id } })).toMatchObject({ status: "open", reviewedById: null })

      as("u-manager")
      expect((await decide(complaint.id, "sure")).status).toBe(400)
      expect((await decide("no-such-signal", "confirmed")).status).toBe(404)
      expect((await decide(complaint.id, "confirmed")).status).toBe(200)
      expect(await admin.callQualitySignal.findUnique({ where: { id: complaint.id } })).toMatchObject({ status: "confirmed", reviewedById: "u-manager" })
      // Confirmed: no longer waiting for a decision, still counted.
      expect((await readBoard()).body.data.tiles).toMatchObject({ attention: 1, urgent: 1, complaintIntent: 1 })

      for (const signal of signals) expect((await decide(signal.id, "dismissed")).status).toBe(200)
      const after = await readBoard()
      expect(after.body.data.tiles).toMatchObject({ analysed: 4, attention: 0, urgent: 0, leftUpset: 0, complaintIntent: 0, operatorConduct: 0, saved: 1 })
      expect(after.body.data.calls).toEqual([])
      expect(after.body.data.trust).toEqual(expect.arrayContaining([{ kind: "complaint_intent", confirmed: 0, dismissed: 1, share: null }]))

      // «Geri qaytar» puts it back in the queue with no reviewer.
      expect((await decide(complaint.id, "open")).status).toBe(200)
      expect(await admin.callQualitySignal.findUnique({ where: { id: complaint.id } })).toMatchObject({ status: "open", reviewedById: null, reviewedAt: null })
      expect((await readBoard()).body.data.tiles).toMatchObject({ attention: 1, urgent: 1, complaintIntent: 1 })

      // Five checked signals of one kind: four confirmed, one a mistake — 80 %.
      for (let index = 0; index < 5; index += 1) {
        const id = `c-trust-${index}`
        await call(id, CALM(`etibar${index}`))
        const row = await admin.callQuality.create({ data: { organizationId: BANK, callLogId: id, status: "not_enough" } })
        await admin.callQualitySignal.create({ data: {
          organizationId: BANK, callLogId: id, qualityId: row.id, kind: "rude_language", area: "operator", severity: "critical",
          status: index === 0 ? "dismissed" : "confirmed", reviewedById: "u-manager", reviewedAt: NOW,
        } })
      }
      expect((await readBoard()).body.data.trust).toEqual(expect.arrayContaining([{ kind: "rude_language", confirmed: 4, dismissed: 1, share: 80 }]))
      // The share is the organization's: a person who sees only their own calls is not told it.
      as("u-sales")
      expect((await readBoard()).body.data.trust).toEqual([])
    })

    it("refuses someone who is not signed in", async () => {
      await seeded()
      session.current = null
      expect((await readBoard()).status).toBe(401)
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-complaint"), params("c-complaint"))).status).toBe(401)
      expect((await review.POST(post("/api/v1/conversation-insights/signals/x", { status: "confirmed" }), params("x"))).status).toBe(401)
    })
  })

  /** Owner 2026-12-23: a customer who says they will complain is not left waiting for somebody to open the section. */
  describe("the customer said they will complain", () => {
    let bell!: typeof import("@/app/api/v1/notifications/route")
    const people = ["n-admin", "n-hidden", "n-gone", "n-human"]
    beforeAll(async () => {
      bell = await import("@/app/api/v1/notifications/route")
      await admin.user.createMany({ data: [
        { id: "n-admin", organizationId: BANK, email: "n-admin@example.test", name: "Admin", passwordHash: "x", role: "admin", preferredLanguage: "ru" },
        { id: "n-hidden", organizationId: BANK, email: "n-hidden@example.test", name: "Telefonsuz", passwordHash: "x", role: "manager", hiddenModules: ["voip"] },
        { id: "n-gone", organizationId: BANK, email: "n-gone@example.test", name: "Getmiş", passwordHash: "x", role: "manager", isActive: false },
      ] })
    })
    beforeEach(async () => { await admin.notification.deleteMany({}); outbox.pushes.length = 0; outbox.paths.length = 0 })
    afterAll(async () => {
      await admin.notification.deleteMany({})
      outbox.pushes.length = 0
      await admin.user.deleteMany({ where: { id: { in: people } } })
    })
    const told = () => admin.notification.findMany({ where: { entityType: "call_quality_complaint" }, orderBy: { userId: "asc" } })

    it("tells the people who lead, once, each in their language, without the customer's words or number", async () => {
      await call("n-complaint", BLOCKED_CARD, { fromNumber: "+994501112233" })
      await call("n-calm", CALM("kredit"))
      await run(NOW)
      await run(minutes(20))
      const rows = await told()
      expect(rows.map((row) => [row.userId, row.entityId, row.organizationId])).toEqual([["n-admin", "n-complaint", BANK], ["u-manager", "n-complaint", BANK]])
      expect(rows[0].title).toBe("Клиент хочет пожаловаться")
      expect(rows[0].message).toContain("с ИИ-оператором")
      // A push leaves after the bell row is written and is not waited for (lib/notifications): by the time the
      // rows are read, the second one may still be on its way.
      await vi.waitFor(() => expect([...outbox.pushes].sort()).toEqual(["n-admin", "u-manager"]))
      for (const row of rows) for (const secret of ["Mərkəzi Bank", "1112233"]) expect(`${row.title} ${row.message}`).not.toContain(secret)
      // They find it in the bell, and it opens the call's card; an employee and another organization see nothing.
      as("u-manager")
      const seen = (await (await bell.GET(get("/api/v1/notifications"), undefined as never)).json()).data.notifications
      expect(seen.filter((row: { entityType: string }) => row.entityType === "call_quality_complaint")).toHaveLength(1)
      expect(outbox.paths).toEqual(["/voip/insights/n-complaint", "/voip/insights/n-complaint"])
      for (const who of ["u-sales", "u-other"] as const) {
        as(who)
        expect(JSON.stringify(await (await bell.GET(get("/api/v1/notifications"), undefined as never)).json())).not.toContain("call_quality_complaint")
      }
    })

    it("does not tell of a call the job only caught up on, or of a demo", async () => {
      await call("n-old", BLOCKED_CARD, { createdAt: minutes(-25 * 60), insightsAt: minutes(-24 * 60) })
      await call("n-demo", BLOCKED_CARD, { consentAudit: { via: "demo_center" } })
      await run(NOW)
      expect((await quality("n-old"))?.signals.map((signal) => signal.kind)).toContain("complaint_intent")
      expect(await told()).toEqual([])
      expect(outbox.pushes).toEqual([])
    })
  })

  /**
   * Owner 2026-12-22: the report comes to the people who lead by itself. Proven here: whose week is counted and that
   * it is counted as the screen counts, that a person gets one letter whatever the number of passes, and who may see
   * or change any of it.
   */
  describe("the weekly report", () => {
    let report!: typeof import("@/app/api/v1/conversation-insights/report/route")
    let weekly!: typeof import("@/lib/call-quality/weekly-report-run")
    let rules!: typeof import("@/lib/call-quality/weekly-report")
    let bell!: typeof import("@/app/api/v1/notifications/route")
    /** This week's Monday, five past nine in Baku: the routes read the real clock and see the same last week. */
    let monday!: Date
    const lastWeek = (day: number, hour = 9) => new Date(monday.getTime() - 7 * 86_400_000 + day * 86_400_000 + (hour - 9) * 3_600_000)
    const pass = (at = monday) => rls.runWithRlsBypass(() => weekly.runWeeklyReports(at))
    const url = "/api/v1/conversation-insights/report?locale=az"
    const write = (body: unknown) => report.PUT(new NextRequest(`http://localhost:3000${url}`, { method: "PUT", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)" }, body: JSON.stringify(body) }), undefined as never)
    const setting = async (value: unknown) => admin.organization.update({ where: { id: BANK }, data: { settings: { callQuality: { checklist: { questions: [{ readyKey: "greeting" }] }, weeklyReport: value } } as Prisma.InputJsonValue } })
    const stored = async () => ((await admin.organization.findUnique({ where: { id: BANK } }))!.settings as { callQuality: { checklist: unknown; weeklyReport: Record<string, unknown> } }).callQuality
    const EARLY = "2020-01-01T00:00:00.000Z"

    beforeAll(async () => {
      report = await import("@/app/api/v1/conversation-insights/report/route")
      weekly = await import("@/lib/call-quality/weekly-report-run")
      rules = await import("@/lib/call-quality/weekly-report")
      bell = await import("@/app/api/v1/notifications/route")
      monday = new Date(`${rules.reportWeek(new Date(), "Asia/Baku", 0).first}T05:05:00.000Z`)
      await admin.user.createMany({ data: [
        { id: "u-admin", organizationId: BANK, email: "u-admin@example.test", name: "Admin", passwordHash: "x", role: "admin", preferredLanguage: "ru" },
        { id: "u-no-voip", organizationId: BANK, email: "u-no-voip@example.test", name: "Telefonsuz", passwordHash: "x", role: "manager", hiddenModules: ["voip"] },
        { id: "u-gone", organizationId: BANK, email: "u-gone@example.test", name: "Getmiş", passwordHash: "x", role: "manager", isActive: false },
      ] })
    })
    beforeEach(async () => {
      await admin.notification.deleteMany({})
      outbox.letters.length = 0
      outbox.pushes.length = 0
      outbox.refuse = false
      await setting({ enabled: true, enabledAt: EARLY, people: [] })
      // Analysed by the real job, each on its own day.
      await call("w-complaint", BLOCKED_CARD, { createdAt: lastWeek(4, 14), insightsAt: lastWeek(4, 14) })
      await call("w-saved", SAVED, { createdAt: lastWeek(6, 23), insightsAt: lastWeek(6, 23) })
      await call("w-demo", BLOCKED_CARD, { createdAt: lastWeek(3), insightsAt: lastWeek(3), consentAudit: { via: "demo_center" } })
      // Monday half past midnight in Baku is the new week, though it is still Sunday in UTC.
      await call("w-next", BLOCKED_CARD, { createdAt: new Date(monday.getTime() - 8.5 * 3_600_000), insightsAt: new Date(monday.getTime() - 8.5 * 3_600_000) })
      await call("w-before", BLOCKED_CARD, { createdAt: lastWeek(-3), insightsAt: lastWeek(-3) })
      await rls.runWithRlsBypass(async () => {
        await job.runCallQuality(lastWeek(-2), reader.readCallWithModel)
        await job.runCallQuality(monday, reader.readCallWithModel)
        await job.runCallQuality(monday, reader.readCallWithModel)
      })
      // Those calls were told of as complaints; what follows counts the report's own notices.
      await admin.notification.deleteMany({})
      outbox.pushes.length = 0
    })

    it("counts the organization's own week the way the screen does", async () => {
      const own = await rls.runWithRlsBypass(() => weekly.buildWeeklyReport(BANK, "Asia/Baku", monday, 1))
      expect(own.tiles).toEqual({ readable: 2, analysed: 2, attention: 1, urgent: 1, leftUpset: 1, saved: 1, complaintIntent: 1, operatorConduct: 1 })
      expect(own.before).toMatchObject({ analysed: 1, leftUpset: 1, saved: 0 })
      expect(own.moods).toEqual({ pleased: 1, neutral: 0, upset: 1 })
      expect(own.calls).toEqual([expect.objectContaining({ id: "w-complaint", ai: true, operator: null, kind: "complaint_intent", urgent: true })])
      expect(own.operators.map((row) => [row.key, row.calls, row.saved])).toEqual([["ai", 2, 1]])
      // A signal a supervisor called a mistake leaves the report as it leaves the screen.
      await admin.callQualitySignal.updateMany({ where: { callLogId: "w-complaint" }, data: { status: "dismissed", reviewedById: "u-manager", reviewedAt: NOW } })
      const decided = await rls.runWithRlsBypass(() => weekly.buildWeeklyReport(BANK, "Asia/Baku", monday, 1))
      expect(decided.tiles).toMatchObject({ attention: 0, leftUpset: 0, operatorConduct: 0, saved: 1 })
      expect(decided.calls).toEqual([])
    })

    it("sends each of the people who lead one letter, in their language, however often the pass comes", async () => {
      expect(await pass()).toEqual({ organizations: 1, told: 2, mailFailed: 0, failed: 0 })
      expect(outbox.letters.map((letter) => letter.to).sort()).toEqual(["u-admin@example.test", "u-manager@example.test"])
      expect(outbox.letters.find((letter) => letter.to === "u-admin@example.test")!.subject).toContain("Недельный отчёт по звонкам")
      expect([...outbox.pushes].sort()).toEqual(["u-admin", "u-manager"])
      // No customer's words or number in a letter that is forwarded and kept.
      const phones = (await admin.callLog.findMany({ select: { fromNumber: true } })).map((row) => row.fromNumber)
      for (const letter of outbox.letters) {
        expect(letter.html).toContain("/voip/insights/w-complaint")
        expect(letter.html).not.toContain("Mərkəzi Bank")
        for (const phone of phones) expect(letter.html).not.toContain(phone)
      }
      expect(await pass(new Date(monday.getTime() + 600_000))).toEqual({ organizations: 0, told: 0, mailFailed: 0, failed: 0 })
      expect(outbox.letters).toHaveLength(2)
      // The person finds it in the bell, and it leads to the report.
      as("u-manager")
      const seen = await (await bell.GET(get("/api/v1/notifications"), undefined as never)).json()
      expect(JSON.stringify(seen)).toContain("call_quality_report")
    })

    it("sends one letter when two passes meet, and keeps the notice when the mail refused", async () => {
      await setting({ enabled: true, enabledAt: EARLY, people: ["u-manager"] })
      outbox.refuse = true
      const runs = await Promise.all([pass(), pass()])
      expect(runs.reduce((sum, run) => sum + run.told, 0)).toBe(1)
      expect(runs.reduce((sum, run) => sum + run.mailFailed, 0)).toBe(1)
      expect(outbox.letters.map((letter) => letter.to)).toEqual(["u-manager@example.test"])
      expect(await admin.notification.count({ where: { entityType: "call_quality_report", userId: "u-manager" } })).toBe(1)
    })

    it("sends nothing when it is off, on another day, without the module or for a week with no calls", async () => {
      expect((await pass(new Date(monday.getTime() + 86_400_000))).told).toBe(0)
      await setting({ enabled: false, enabledAt: EARLY, people: [] })
      expect((await pass()).told).toBe(0)
      await setting({ enabled: true, enabledAt: EARLY, people: [] })
      await admin.organization.update({ where: { id: BANK }, data: { modules: { voip: false, crm: true } } })
      expect((await pass()).told).toBe(0)
      await admin.organization.update({ where: { id: BANK }, data: { modules: { voip: true, crm: true } } })
      await admin.callLog.deleteMany({})
      expect(await pass()).toEqual({ organizations: 0, told: 0, mailFailed: 0, failed: 0 })
      expect(outbox.letters).toEqual([])
    })

    it("is seen and changed by a manager only, and a save leaves the checklist where it was", async () => {
      for (const person of ["u-sales", "u-support"] as const) {
        as(person)
        expect((await report.GET(get(url), undefined as never)).status).toBe(403)
        expect((await write({ enabled: false })).status).toBe(403)
        expect((await report.POST(post(url, {}), undefined as never)).status).toBe(403)
      }
      as("u-manager")
      const page = (await (await report.GET(get(url), undefined as never)).json()).data
      expect(page.people.map((person: { id: string }) => person.id).sort()).toEqual(["u-admin", "u-manager"])
      expect(page.preview.current).toBe(false)
      expect(page.preview.html).toContain("Zənglərin həftəlik hesabatı")
      // Somebody of another organization, somebody who left, somebody without telephony: none can be named.
      for (const id of ["u-other", "u-gone", "u-no-voip", "u-sales"]) expect((await write({ people: [id] })).status).toBe(400)
      expect((await write({ enabled: "yes" })).status).toBe(400)
      expect((await write({ people: ["u-admin"] })).status).toBe(200)
      expect(await stored()).toEqual({ checklist: { questions: [{ readyKey: "greeting" }] }, weeklyReport: { enabled: true, enabledAt: EARLY, people: ["u-admin"] } })
      await pass()
      expect(outbox.letters.map((letter) => letter.to)).toEqual(["u-admin@example.test"])
      // Another organization's administrator reads their own empty page and changes nothing here.
      as("u-other")
      const other = (await (await report.GET(get(url), undefined as never)).json()).data
      expect(other).toMatchObject({ settings: { enabled: false }, preview: null })
      expect(other.people.map((person: { id: string }) => person.id)).toEqual(["u-other"])
      expect((await report.POST(post(url, {}), undefined as never)).status).toBe(409)
    })

    it("sends the letter now only to the address of whoever pressed, and says when it did not go", async () => {
      as("u-manager")
      const sent = await report.POST(post(url, { to: "stranger@example.test" }), undefined as never)
      expect(await sent.json()).toEqual({ success: true, data: { sentTo: "u-manager@example.test" } })
      expect(outbox.letters.map((letter) => letter.to)).toEqual(["u-manager@example.test"])
      outbox.refuse = true
      expect((await report.POST(post(url, {}), undefined as never)).status).toBe(502)
    })
  })
})

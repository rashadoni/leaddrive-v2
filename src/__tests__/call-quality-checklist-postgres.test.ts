/**
 * Step 2 of «Söhbət analitikası» on a real Postgres under the application's own role (owner 2026-12-20,
 * «Шаг 2 плана»): the company's quality checklist, the answers of a call, a supervisor's word on them, an
 * operator's disagreement, the calls kept as examples and the «Operatorlar» table.
 *
 * What is proven here and cannot be by a mock:
 *  - the job answers a call against the organization's list of the day and keeps a copy of each question: a
 *    list saved later changes the next call, never an old one; a «yes» the model cannot quote is not stored as
 *    one; the measured question is answered from the call's two tracks; a call too short gets no checklist;
 *  - the list is one key of the organization's settings, merged in the database — the settings around it stay;
 *  - who may do what, through the real routes: only a manager writes the list and changes an answer; only the
 *    person who took the call disagrees, and once; a supervisor accepts by naming another answer or declines;
 *    another organization can neither see nor decide anything;
 *  - an example call opens for a colleague, any other call of a colleague does not, and what the operator
 *    wrote to their supervisor is not shown to a visitor of an example;
 *  - the table's numbers against the rows; a non-manager gets their own line and the team's — the same team;
 *  - the migration's CHECKs (a «yes» of the AI with no words under it, a change with no name, a decided
 *    disagreement with no decider) and the tenant policy on the new table.
 *
 * Stood in for: the session cookie and the model (its answer is written by hand, as the model would give it).
 *
 * Uses the conversation analysis gate's database: CALL_QUALITY_TEST_DATABASE_URL (see
 * call-quality-postgres.test.ts). Without it the suite is skipped; CALL_QUALITY_DB_GATE=required makes a
 * missing URL a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Prisma, PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { READY_KEYS, askedQuestions, type ChecklistQuestion, type RawChecklistAnswer, type ReadyKey } from "@/lib/call-quality/checklist"
import type { CallTurn, RawCallReading } from "@/lib/call-quality/types"

const adminUrl = process.env.CALL_QUALITY_TEST_DATABASE_URL
if (!adminUrl && process.env.CALL_QUALITY_DB_GATE === "required") {
  throw new Error("CALL_QUALITY_TEST_DATABASE_URL is required by the call quality database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CALL_QUALITY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `call_checklist_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "call-checklist-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
/**
 * The browser push, as the person's browser would be handed it. Everything before it — who may be told,
 * their settings — is the real gate in lib/notifications.
 */
const pushes = vi.hoisted(() => ({ sent: [] as { orgId: string; userId: string | null; title: string; body?: string; url?: string }[] }))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (orgId: string, userId: string | null, payload: { title: string; body?: string; url?: string }) => {
    pushes.sent.push({ orgId, userId, title: payload.title, body: payload.body, url: payload.url })
    return { sent: 1, removed: 0 }
  }),
}))

/** The model: the lists it was asked with, and what it answers to a conversation and a list. */
const model = vi.hoisted(() => ({
  asked: [] as Array<{ text: string; questions: unknown[] }>,
  answer: null as null | ((text: string, questions: readonly unknown[]) => unknown),
}))
vi.mock("@/lib/call-quality/read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/call-quality/read")>()),
  readCallWithModel: async (_organizationId: string, turns: readonly CallTurn[], questions: readonly unknown[] = []) => {
    const text = turns.map((turn) => turn.text).join(" ")
    model.asked.push({ text, questions: [...questions] })
    return { reading: await model.answer!(text, questions), model: "stub-model" }
  },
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "call-checklist-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
/** `db push` builds neither the CHECKs nor the policies: both come from the migrations, as written. */
function migrationGuards(migration: string, from: string): string {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  const at = text.indexOf(from)
  if (at < 0) throw new Error(`${migration} no longer has its guards section`)
  return text.slice(at)
}

const SHOP = "org-shop"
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

/** A person's call as the transcription of two tracks writes it. `name` tells the calls apart for the model. */
const ORDER_LATE = (name: string, goodbye = "Yaxşı, gözləyirəm.") => [
  `Operator: Salam, Nümunə Mebel, mən ${name}, buyurun.`,
  "Müştəri: Salam. Sifarişim iki həftədir gəlmir, bu nə münasibətdir?",
  "Operator: Üzr istəyirəm, haqlısınız. Sifarişin nömrəsini deyə bilərsiniz?",
  "Müştəri: On iki min dörd yüz. Neçənci dəfədir zəng edirəm!",
  "Operator: Sabah saat on ikiyə qədər özüm sizə zəng edəcəm.",
  `Müştəri: ${goodbye}`,
].join("\n")
const CALM = (name: string) => [
  `Operator: Salam, Nümunə Mebel, mən ${name}, buyurun.`,
  "Müştəri: Salam, iş saatlarınız haqqında məlumat almaq istəyirəm, şənbə günü açıqsınız?",
  "Operator: Bəli, şənbə günü ondan beşə qədər işləyirik.",
  "Müştəri: Aydındır, çox sağ olun, şənbə günü gələcəm.",
  "Operator: Sağ olun, xoş günlər.",
].join("\n")
const AI_CALL = CALM("AI köməkçi").replaceAll("Operator: ", "AI operator: ")
const TOO_SHORT = "Operator: Salam, buyurun.\nMüştəri: Alo\nMüştəri: Səhv düşmüşəm"

type Said = Partial<Record<ReadyKey | string, ["yes", number, string] | ["no"] | ["no", number, string] | ["na"]>>
/** The model's checklist answers, numbered as the list it was asked with numbers them. */
function checklistOf(questions: readonly unknown[], said: Said): RawChecklistAnswer[] {
  return askedQuestions(questions as ChecklistQuestion[]).flatMap(({ n, question }) => {
    const entry = said[question.readyKey ?? question.id] ?? said[question.text]
    return entry ? [{ q: n, answer: entry[0], turn: entry[1] ?? 0, quote: entry[2] ?? "" }] : []
  })
}
const upsetMoods = [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: 0 }]
const abusedMoods = [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }]
const calmMoods = [{ turn: 2, mood: 0 }, { turn: 4, mood: 1 }]
const reading = (moods: RawCallReading["moods"], checklist: RawChecklistAnswer[], signals: RawCallReading["signals"] = []): RawCallReading =>
  ({ moods, signals, good: [], outcome: "next_step", hadRequest: true, confidence: "high", checklist })

/** Aysel greets, apologises and names the step, and does not say goodbye. Rauf greets and nothing else. */
function answerByOperator(text: string, questions: readonly unknown[]): RawCallReading {
  if (text.includes("mən Rauf")) {
    return reading(text.includes("iki həftədir") ? upsetMoods : calmMoods, checklistOf(questions, {
      greeting: ["yes", 1, "Salam, Nümunə Mebel, mən Rauf"], clarified: ["no"], empathy: ["no"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"],
    }))
  }
  if (text.includes("iki həftədir")) {
    const abused = text.includes("axmaq")
    return reading(abused ? abusedMoods : upsetMoods, checklistOf(questions, {
      greeting: ["yes", 1, "Salam, Nümunə Mebel"],
      clarified: ["yes", 3, "Sifarişin nömrəsini deyə bilərsiniz?"],
      empathy: ["yes", 3, "Üzr istəyirəm, haqlısınız"],
      hold_warning: ["na"],
      next_step: ["yes", 5, "Sabah saat on ikiyə qədər özüm sizə zəng edəcəm"],
      // Nobody said it: a «yes» has to show the operator's words.
      farewell: ["yes", 6, "Sağ olun, xoş günlər arzulayıram"],
    }), abused ? [{ kind: "customer_abusive", turn: 6, quote: "Sən axmaq adamsan" }] : [])
  }
  return reading(calmMoods, checklistOf(questions, {
    greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["na"], empathy: ["na"], hold_warning: ["na"], next_step: ["na"],
    farewell: ["yes", 5, "Sağ olun, xoş günlər"],
    "Şənbə iş saatlarını dedi": ["yes", 3, "şənbə günü ondan beşə qədər işləyirik"],
  }))
}

const get = (url: string) => new NextRequest(`http://localhost:3000${url}`, { headers: { "user-agent": "Mozilla/5.0 (Test)" } })
const send = (method: "POST" | "PUT", url: string, body: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method, headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)" }, body: JSON.stringify(body),
})
const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe.skipIf(!scratch)("the quality checklist and the operators' table on a real Postgres", () => {
  let admin!: PrismaClient
  let app!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let job!: typeof import("@/lib/call-quality/run")
  let reader!: typeof import("@/lib/call-quality/read")
  let checklistRoute!: typeof import("@/app/api/v1/conversation-insights/checklist/route")
  let answerRoute!: typeof import("@/app/api/v1/conversation-insights/answers/[id]/route")
  let cardRoute!: typeof import("@/app/api/v1/conversation-insights/calls/[id]/route")
  let peopleRoute!: typeof import("@/app/api/v1/conversation-insights/people/route")
  let boardRoute!: typeof import("@/app/api/v1/conversation-insights/quality/route")
  let recordingRoute!: typeof import("@/app/api/v1/calls/[id]/recording/route")
  let bellRoute!: typeof import("@/app/api/v1/notifications/route")

  const PEOPLE = {
    "u-manager": { orgId: SHOP, role: "manager", name: "Rəhbər Nərgiz" },
    "u-aysel": { orgId: SHOP, role: "sales", name: "Aysel Həsənova" },
    "u-rauf": { orgId: SHOP, role: "support", name: "Rauf Qasımov" },
    // Works in the shop and has taken no call yet.
    "u-new": { orgId: SHOP, role: "sales", name: "Yeni Əməkdaş" },
    // The people a disagreement is decided by, besides the manager: an administrator who reads in Russian,
    // a manager with telephony hidden in their card, and one who no longer works here.
    "u-admin": { orgId: SHOP, role: "admin", name: "Samir Əliyev" },
    "u-quiet": { orgId: SHOP, role: "manager", name: "Lalə Quliyeva" },
    "u-gone": { orgId: SHOP, role: "manager", name: "Tural Məmmədov" },
    "u-other": { orgId: OTHER, role: "admin", name: "Digər" },
  } as const
  const as = (userId: keyof typeof PEOPLE) => {
    const who = PEOPLE[userId]
    session.current = { user: { id: userId, organizationId: who.orgId, role: who.role, email: `${userId}@example.test`, name: who.name } }
  }

  let seq = 0
  /** A person's call, recorded as two tracks and transcribed a quarter of an hour ago. */
  async function personCall(id: string, userId: string | null, transcription: string, over: { interruptions?: number; organizationId?: string; createdAt?: Date } = {}) {
    seq += 1
    const lines = transcription.split("\n")
    const organizationId = over.organizationId ?? SHOP
    await admin.callLog.create({ data: {
      id, organizationId, provider: "asterisk", providerCallId: `provider-${id}`, direction: "inbound",
      fromNumber: `+99450000${String(seq).padStart(4, "0")}`, toNumber: "+994125550000", status: "completed", duration: 240,
      callMode: "human", userId, transcription, createdAt: over.createdAt ?? minutes(-30 - seq),
      trackRecording: { create: {
        organizationId, state: "transcribed", parts: 4, seconds: 240, closedAt: minutes(-20), transcribedAt: minutes(-15),
        turns: lines.map((line, index) => [line.startsWith("Operator") ? 1 : 0, index * 10_000, index * 10_000 + 8_000]),
        timed: {
          version: 1, duration: 240_000, customerTalk: 60_000, operatorTalk: 70_000, operatorTalkShare: 54, longestSilence: null, longSilences: 0,
          operatorInterruptions: over.interruptions ?? 0, customerInterruptions: 0, firstOperatorInterruptionAt: over.interruptions ? 21_000 : null, operatorResponse: 900,
        },
      } },
    } })
  }
  async function aiCall(id: string, transcription: string) {
    seq += 1
    await admin.callLog.create({ data: {
      id, organizationId: SHOP, provider: "asterisk", providerCallId: `provider-${id}`, direction: "inbound",
      fromNumber: `+99450000${String(seq).padStart(4, "0")}`, toNumber: "+994125550000", status: "completed", duration: 120,
      callMode: "ai", transcription, insights: { version: 1, sentiment: "neutral", summary: `Xülasə ${id}`, topics: [], actionItems: [] },
      insightsAt: minutes(-10), createdAt: minutes(-30 - seq),
    } })
  }
  /** The job, until it has nothing left to read (it takes a few calls of an organization a run). */
  async function analyse() {
    for (let round = 0; round < 12; round += 1) {
      const run = await rls.runWithRlsBypass(() => job.runCallQuality(NOW, reader.readCallWithModel))
      if (run.analysed + run.notEnough + run.failed === 0) return
    }
    throw new Error("the job never ran out of calls")
  }
  const answersOf = (callId: string) => admin.callQualityAnswer.findMany({ where: { callLogId: callId }, orderBy: { position: "asc" } })
  const answerOf = async (callId: string, question: string) => {
    const row = await admin.callQualityAnswer.findFirst({ where: { callLogId: callId, OR: [{ readyKey: question }, { text: question }] } })
    if (!row) throw new Error(`no answer to ${question} for ${callId}`)
    return row
  }
  const act = async (answerId: string, body: unknown) => answerRoute.POST(send("POST", `/api/v1/conversation-insights/answers/${answerId}`, body), params(answerId))
  const card = async (callId: string) => {
    const res = await cardRoute.GET(get(`/api/v1/conversation-insights/calls/${callId}`), params(callId))
    return { status: res.status, data: (await res.json()).data }
  }
  const mark = async (callId: string, body: unknown) => cardRoute.POST(send("POST", `/api/v1/conversation-insights/calls/${callId}`, body), params(callId))
  const saveList = async (questions: unknown) => {
    const res = await checklistRoute.PUT(send("PUT", "/api/v1/conversation-insights/checklist", { questions }))
    return { status: res.status, body: await res.json() }
  }
  const list = async () => (await (await checklistRoute.GET(get("/api/v1/conversation-insights/checklist"))).json()).data
  const recording = async (callId: string) => (await recordingRoute.GET(get(`/api/v1/calls/${callId}/recording`), params(callId))).status
  /** Resolves once a statement of this database waits for a row somebody else holds. */
  async function someoneWaits() {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const [{ waiting }] = await admin.$queryRaw<Array<{ waiting: bigint }>>`
        SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      if (Number(waiting) > 0) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error("nothing ever waited for the row")
  }
  const people = async (days = 7) => (await (await peopleRoute.GET(get(`/api/v1/conversation-insights/people?days=${days}`))).json()).data

  beforeAll(async () => {
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, migrationGuards("20270224090000_call_quality", "-- What the columns may hold"))
    sql(scratch!.adminDb, migrationGuards("20270227090000_call_quality_checklist", "-- What the checklist's columns may hold"))
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'call-checklist-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminDb })
    for (const id of [SHOP, OTHER]) {
      await admin.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", addons: ["voip"], modules: { voip: true, crm: true } } })
    }
    for (const [id, who] of Object.entries(PEOPLE)) {
      await admin.user.create({ data: { id, organizationId: who.orgId, email: `${id}@example.test`, name: who.name, passwordHash: "x", role: who.role } })
    }
    app = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    job = await import("@/lib/call-quality/run")
    reader = await import("@/lib/call-quality/read")
    checklistRoute = await import("@/app/api/v1/conversation-insights/checklist/route")
    answerRoute = await import("@/app/api/v1/conversation-insights/answers/[id]/route")
    cardRoute = await import("@/app/api/v1/conversation-insights/calls/[id]/route")
    peopleRoute = await import("@/app/api/v1/conversation-insights/people/route")
    boardRoute = await import("@/app/api/v1/conversation-insights/quality/route")
    recordingRoute = await import("@/app/api/v1/calls/[id]/recording/route")
    bellRoute = await import("@/app/api/v1/notifications/route")
    await admin.user.update({ where: { id: "u-admin" }, data: { preferredLanguage: "ru" } })
    await admin.user.update({ where: { id: "u-quiet" }, data: { hiddenModules: ["voip"] } })
    await admin.user.update({ where: { id: "u-gone" }, data: { isActive: false } })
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
    await admin.notification.deleteMany({})
    pushes.sent.length = 0
    // Settings around the checklist: a save of the list must leave them as they are.
    await admin.organization.updateMany({ data: { settings: { language: "az", callQuality: { kept: "as it was" }, invoice: { prefix: "INV" } } } })
    model.asked.length = 0
    model.answer = answerByOperator
    session.current = null
  })

  describe("the job answers a call against the company's list", () => {
    it("stores an answer to every question of the list, with the operator's words under a «yes» and nothing made up", async () => {
      await personCall("c-aysel", "u-aysel", ORDER_LATE("Aysel"), { interruptions: 6 })
      await analyse()

      // The model was asked with the ready list — and not with the question only a recording can answer.
      expect(model.asked).toHaveLength(1)
      expect(askedQuestions(model.asked[0].questions as ChecklistQuestion[]).map((entry) => entry.question.readyKey)).toEqual(READY_KEYS.filter((key) => key !== "no_interrupting"))

      const answers = await answersOf("c-aysel")
      expect(answers.map((row) => [row.readyKey, row.from, row.aiAnswer, row.answer, row.quote, row.turnIndex, row.measure])).toEqual([
        ["greeting", "said", "yes", "yes", "Salam, Nümunə Mebel", 0, null],
        ["clarified", "said", "yes", "yes", "Sifarişin nömrəsini deyə bilərsiniz?", 2, null],
        // Measured from the two tracks: six times in four minutes is the signal's own rule.
        ["no_interrupting", "measured", "no", "no", null, null, 6],
        ["empathy", "said", "yes", "yes", "Üzr istəyirəm, haqlısınız.", 2, null],
        ["hold_warning", "said", "na", "na", null, null, null],
        ["next_step", "said", "yes", "yes", "Sabah saat on ikiyə qədər özüm sizə zəng edəcəm.", 4, null],
        // The model said «yes» and quoted words nobody said: neither a «yes» nor a «no».
        ["farewell", "said", "unknown", "unknown", null, null, null],
      ])
      expect(answers.every((row) => row.organizationId === SHOP && row.text === "" && row.changedAt === null && row.disputeStatus === null)).toBe(true)
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-aysel" } })).toMatchObject({ status: "analysed", operatorInterruptions: 6, checklistReviewedAt: null, exampleAt: null })
    })

    it("does not hold against the operator what the model was not shown: a «no» about a call it saw a part of is no answer", async () => {
      // More turns than the model is shown: the middle of the call is left out of what it reads.
      const more = Array.from({ length: 80 }, (_, index) => `Müştəri: Bəli, davam edin, ${index + 1}-ci məhsul.\nOperator: Yoxlayıram, ${index + 1}-ci məhsul anbardadır.`).join("\n")
      await personCall("c-long", "u-aysel", `${ORDER_LATE("Aysel")}\n${more}`)
      await personCall("c-whole", "u-aysel", ORDER_LATE("Aysel"))
      model.answer = (_text, questions) => reading(upsetMoods, checklistOf(questions, {
        greeting: ["yes", 1, "Salam, Nümunə Mebel"], clarified: ["no"], empathy: ["no", 2, "bu nə münasibətdir"], hold_warning: ["na"], next_step: ["no"], farewell: ["no"],
      }))
      await analyse()
      const said = async (callId: string) => Object.fromEntries((await answersOf(callId)).filter((row) => row.from === "said").map((row) => [row.readyKey, row.answer]))
      // The whole call was read: what the operator did not do, they did not do.
      expect(await said("c-whole")).toEqual({ greeting: "yes", clarified: "no", empathy: "no", hold_warning: "na", next_step: "no", farewell: "no" })
      // A part of it was read: the words that were found stand, and nothing is said about what was not found.
      expect(await said("c-long")).toEqual({ greeting: "yes", clarified: "unknown", empathy: "unknown", hold_warning: "na", next_step: "unknown", farewell: "unknown" })
      expect((await answersOf("c-long")).every((row) => row.answer !== "no")).toBe(true)
    })

    it("answers the measured question only for a call that was measured, and gives a call too short no checklist", async () => {
      await aiCall("c-ai", AI_CALL)
      await aiCall("c-short", TOO_SHORT.replaceAll("Operator: ", "AI operator: "))
      await analyse()
      expect(await answerOf("c-ai", "no_interrupting")).toMatchObject({ from: "measured", aiAnswer: "unknown", answer: "unknown", measure: null })
      expect(await answerOf("c-ai", "farewell")).toMatchObject({ answer: "yes", quote: "Sağ olun, xoş günlər." })
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-ai" } })).toMatchObject({ operatorInterruptions: null })
      // «Not enough was said» is not seven «no».
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-short" } })).toMatchObject({ status: "not_enough" })
      expect(await answersOf("c-short")).toEqual([])
    })

    it("answers the next call by the list the company saved, and never rewrites an old call", async () => {
      await personCall("c-before", "u-aysel", CALM("Aysel"))
      await analyse()
      expect((await answersOf("c-before")).map((row) => row.readyKey)).toEqual(READY_KEYS)

      as("u-manager")
      const saved = await saveList([{ readyKey: "greeting" }, { text: "  Şənbə iş   saatlarını dedi " }, { readyKey: "farewell" }])
      expect(saved.status).toBe(200)
      const own = saved.body.data.questions[1]
      expect(saved.body.data).toMatchObject({ own: true, questions: [{ id: "ready:greeting", readyKey: "greeting" }, { text: "Şənbə iş saatlarını dedi", readyKey: null }, { id: "ready:farewell" }] })
      expect(own.id).toMatch(/^q_[a-z0-9]{12}$/u)

      await personCall("c-after", "u-aysel", CALM("Aysel"))
      await analyse()
      expect((await answersOf("c-after")).map((row) => [row.questionId, row.text, row.readyKey, row.answer, row.quote])).toEqual([
        ["ready:greeting", "", "greeting", "yes", "Salam, Nümunə Mebel"],
        [own.id, "Şənbə iş saatlarını dedi", null, "yes", "şənbə günü ondan beşə qədər işləyirik."],
        ["ready:farewell", "", "farewell", "yes", "Sağ olun, xoş günlər."],
      ])
      // The call analysed before the save keeps the seven questions it was checked by.
      expect((await answersOf("c-before")).map((row) => row.readyKey)).toEqual(READY_KEYS)

      // An empty list is a list: the next call is analysed and checked by nothing.
      expect((await saveList([])).status).toBe(200)
      await personCall("c-nothing", "u-aysel", CALM("Aysel"))
      await analyse()
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-nothing" } })).toMatchObject({ status: "analysed" })
      expect(await answersOf("c-nothing")).toEqual([])
    })
  })

  describe("the company's list", () => {
    it("is the ready list until a manager saves one, is one key of the settings, and returns on request", async () => {
      as("u-aysel")
      expect(await list()).toMatchObject({ own: false, mayEdit: false, agreement: null, max: 12 })
      expect((await list()).questions.map((question: ChecklistQuestion) => question.readyKey)).toEqual(READY_KEYS)
      // An operator reads the list and does not write it.
      expect(await saveList([{ text: "Hər zəngi tərifləyin" }])).toMatchObject({ status: 403, body: { code: "CHECKLIST_MANAGER_ONLY" } })

      as("u-manager")
      expect(await list()).toMatchObject({ own: false, mayEdit: true, agreement: { calls: 0, answers: 0, same: 0, share: null } })
      expect(await saveList([{ readyKey: "greeting" }, { text: "ab" }])).toMatchObject({ status: 400, body: { code: "CHECKLIST_TEXT_SHORT", index: 1 } })
      expect(await saveList([{ text: "Sağollaşdı" }, { text: "sağollaşdı." }])).toMatchObject({ status: 400, body: { code: "CHECKLIST_DUPLICATE", index: 1 } })
      expect(await saveList(Array.from({ length: 13 }, (_, index) => ({ text: `Sual nömrə ${index}` })))).toMatchObject({ status: 400, body: { code: "CHECKLIST_TOO_MANY" } })
      expect((await list()).own).toBe(false)

      const saved = await saveList([{ text: "Çatdırılma tarixini dedi" }, { readyKey: "farewell" }])
      expect(saved.status).toBe(200)
      const settings = (await admin.organization.findUnique({ where: { id: SHOP } }))!.settings as Record<string, unknown>
      // Only the list was written: the settings around it, and next to it, are as they were.
      expect(settings).toMatchObject({ language: "az", invoice: { prefix: "INV" }, callQuality: { kept: "as it was", checklist: { questions: [{ text: "Çatdırılma tarixini dedi" }, { readyKey: "farewell" }] } } })
      // A question keeps its id when the list is saved again with it: its answers of earlier calls stay its own.
      const id = saved.body.data.questions[0].id
      const again = await saveList([{ readyKey: "farewell" }, { id, text: "Çatdırılma tarixini və vaxtını dedi" }])
      expect(again.body.data.questions).toEqual([{ id: "ready:farewell", text: "", readyKey: "farewell" }, { id, text: "Çatdırılma tarixini və vaxtını dedi", readyKey: null }])

      // The other organization still has the ready list, and its settings were not touched.
      as("u-other")
      expect((await list()).own).toBe(false)
      expect(((await admin.organization.findUnique({ where: { id: OTHER } }))!.settings as Record<string, unknown>).callQuality).toEqual({ kept: "as it was" })

      as("u-manager")
      expect((await saveList(null)).body.data).toMatchObject({ own: false })
      expect(((await admin.organization.findUnique({ where: { id: SHOP } }))!.settings as Record<string, unknown>).callQuality).toEqual({ kept: "as it was" })
    })
  })

  describe("a supervisor's word and an operator's disagreement", () => {
    beforeEach(async () => {
      await personCall("c-aysel", "u-aysel", ORDER_LATE("Aysel"))
      await personCall("c-rauf", "u-rauf", ORDER_LATE("Rauf"))
      await aiCall("c-ai", AI_CALL)
      await personCall("c-foreign", "u-other", ORDER_LATE("Aysel"), { organizationId: OTHER })
      await analyse()
    })

    it("lets only a manager change an answer, says who did, and takes the change back when it is the AI's answer again", async () => {
      const farewell = await answerOf("c-aysel", "farewell")
      expect(farewell.answer).toBe("unknown")

      as("u-aysel")
      expect(await act(farewell.id, { action: "change", answer: "yes" })).toMatchObject({ status: 403 })
      as("u-other")
      // Another organization's manager: the answer does not exist for them.
      expect(await act(farewell.id, { action: "change", answer: "yes" })).toMatchObject({ status: 404 })
      expect((await answerOf("c-aysel", "farewell")).answer).toBe("unknown")

      as("u-manager")
      expect(await act(farewell.id, { action: "change", answer: "maybe" })).toMatchObject({ status: 400 })
      expect(await act(farewell.id, { action: "change", answer: "no" })).toMatchObject({ status: 200 })
      expect(await answerOf("c-aysel", "farewell")).toMatchObject({ aiAnswer: "unknown", answer: "no", changedById: "u-manager" })
      const seen = (await card("c-aysel")).data.checklist
      // Four «yes» of the words and the measured one; the changed «farewell» is the «no».
      expect(seen).toMatchObject({ yes: 5, no: 1, mayChange: true, mayDispute: false, reviewed: null })
      expect(seen.answers.find((answer: { readyKey: string }) => answer.readyKey === "farewell")).toMatchObject({ answer: "no", aiAnswer: "unknown", changed: { by: "Rəhbər Nərgiz" } })
      // Changing one answer is not having gone through the list: the other six were not looked at by that.
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-aysel" } })).toMatchObject({ checklistReviewedById: null, checklistReviewedAt: null })
      // «No answer» is the AI's own and can only be given back — a person who answers knows which of the three it is.
      expect(await act(farewell.id, { action: "change", answer: "unknown" })).toMatchObject({ status: 200 })
      expect(await answerOf("c-aysel", "farewell")).toMatchObject({ answer: "unknown", changedById: null, changedAt: null })
      expect(await act((await answerOf("c-aysel", "greeting")).id, { action: "change", answer: "unknown" })).toMatchObject({ status: 400 })

      // Back to what the AI said — it is the AI's answer again, not a change.
      const greeting = await answerOf("c-aysel", "greeting")
      await act(greeting.id, { action: "change", answer: "no" })
      expect(await answerOf("c-aysel", "greeting")).toMatchObject({ answer: "no", changedById: "u-manager" })
      await act(greeting.id, { action: "change", answer: "yes" })
      expect(await answerOf("c-aysel", "greeting")).toMatchObject({ answer: "yes", aiAnswer: "yes", changedById: null, changedAt: null })
      // The row keeps only what stands; who changed what, and back, is in the journal — one line a change.
      const journal = await admin.auditLog.findMany({ where: { organizationId: SHOP, entityType: "call_quality_answer", entityId: greeting.id }, orderBy: { createdAt: "asc" } })
      expect(journal.map((line) => [line.userId, (line.oldValue as { answer: string }).answer, (line.newValue as { answer: string }).answer])).toEqual([
        ["u-manager", "yes", "no"],
        ["u-manager", "no", "yes"],
      ])
    })

    it("writes over nobody: an answer that changed while a supervisor was choosing is read again, not replaced", async () => {
      const step = await answerOf("c-rauf", "next_step")
      as("u-manager")
      let commit!: () => void
      const held = new Promise<void>((resolve) => { commit = resolve })
      let taken!: () => void
      const locked = new Promise<void>((resolve) => { taken = resolve })
      // Another supervisor's change, written and not committed yet.
      const other = admin.$transaction(async (tx) => {
        await tx.callQualityAnswer.update({ where: { id: step.id }, data: { answer: "na", changedAt: NOW, changedById: "u-manager" } })
        taken()
        await held
      }, { timeout: 30_000, maxWait: 30_000 })
      await locked
      // This one read «no» and chose «yes»; its write waits for the row.
      const late = act(step.id, { action: "change", answer: "yes" })
      await someoneWaits()
      commit()
      await other
      const answered = await late
      expect(answered.status).toBe(409)
      expect((await answered.json()).code).toBe("ANSWER_MOVED")
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "na" })
    })

    it("counts how often supervisors left the AI's answers as they were, from the calls they went through", async () => {
      as("u-manager")
      // An answer changed on a call nobody went through: neither it nor the six beside it are counted.
      await act((await answerOf("c-ai", "greeting")).id, { action: "change", answer: "no" })
      expect((await list()).agreement).toEqual({ calls: 0, answers: 0, same: 0, share: null })
      await act((await answerOf("c-ai", "greeting")).id, { action: "change", answer: "yes" })
      expect((await mark("c-rauf", { reviewed: true })).status).toBe(200)
      await act((await answerOf("c-rauf", "clarified")).id, { action: "change", answer: "yes" })
      // Rauf's call: six answers of the AI from the words (the measured one is not its opinion), one changed.
      expect((await list()).agreement).toEqual({ calls: 1, answers: 6, same: 5, share: null })
      await mark("c-aysel", { reviewed: true })
      await mark("c-ai", { reviewed: true })
      // Aysel's «farewell» was «unknown» — not an answer of the AI's to agree with.
      expect((await list()).agreement).toEqual({ calls: 3, answers: 17, same: 16, share: null })
      // «Not after all»: the call leaves the count.
      await mark("c-ai", { reviewed: false })
      expect((await list()).agreement).toMatchObject({ calls: 2, answers: 11, same: 10 })
      // An operator does not mark a list as checked, and nobody marks a call of another organization.
      as("u-aysel")
      expect((await mark("c-aysel", { reviewed: false })).status).toBe(403)
      as("u-manager")
      expect((await mark("c-foreign", { reviewed: true })).status).toBe(404)
      expect((await mark("c-aysel", { reviewed: true, example: true })).status).toBe(400)
    })

    it("lets the person who took the call disagree once, and nobody else", async () => {
      const step = await answerOf("c-rauf", "next_step")
      expect(step.answer).toBe("no")

      as("u-aysel")
      // A colleague's call is not theirs to see, let alone to dispute.
      expect(await act(step.id, { action: "dispute", note: "Rauf addımı demişdi" })).toMatchObject({ status: 404 })
      as("u-manager")
      // A supervisor changes an answer; disagreeing is the operator's.
      expect(await act(step.id, { action: "dispute", note: "Mən belə düşünmürəm" })).toMatchObject({ status: 403 })
      expect(await act((await answerOf("c-ai", "greeting")).id, { action: "dispute", note: "AI operatorun zəngi" })).toMatchObject({ status: 403 })

      as("u-rauf")
      expect((await card("c-rauf")).data.checklist).toMatchObject({ mayChange: false, mayDispute: true })
      expect(await act(step.id, { action: "dispute", note: "ab" })).toMatchObject({ status: 400 })
      expect(await act(step.id, { action: "dispute", note: "  Müştəriyə «sabah zəng edəcəm» dedim, yazıda yoxdur.  " })).toMatchObject({ status: 200 })
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ disputeStatus: "open", disputedAnswer: "no", disputeNote: "Müştəriyə «sabah zəng edəcəm» dedim, yazıda yoxdur.", disputedById: "u-rauf", answer: "no" })
      expect(await act(step.id, { action: "dispute", note: "Bir də deyirəm" })).toMatchObject({ status: 409 })
      // Its pushes leave after the answer: waited for here, or they are counted in the next case.
      await vi.waitFor(() => expect(pushes.sent).toHaveLength(2))
      // An operator does not decide their own disagreement.
      expect(await act(step.id, { action: "decide", accept: true, answer: "yes" })).toMatchObject({ status: 403 })
      expect((await answerOf("c-rauf", "next_step")).disputeStatus).toBe("open")
    })

    // Owner 2026-12-21: «Колокольчик и пуш». Told means the person's own bell shows it and their browser
    // gets it — a row in the table that no bell lists is nobody told (CLAUDE.md, the procurement lesson).
    it("tells the people who decide a disagreement — in their bell and as a push, each in their language — and nobody else", async () => {
      type BellRow = { entityType: string | null; entityId: string | null; title: string; message: string; url: string | null; isRead: boolean }
      const bellOf = async (userId: keyof typeof PEOPLE) => {
        as(userId)
        const res = await bellRoute.GET(get("/api/v1/notifications"))
        expect(res.status, userId).toBe(200)
        return ((await res.json()).data.notifications as BellRow[]).filter((row) => row.entityType === "call_quality_dispute")
      }
      const NOTE = "Müştəriyə «sabah zəng edəcəm» dedim, yazıda yoxdur."
      const step = await answerOf("c-rauf", "next_step")

      // Refused disagreements tell nobody.
      as("u-aysel")
      expect(await act(step.id, { action: "dispute", note: NOTE })).toMatchObject({ status: 404 })
      as("u-rauf")
      expect(await act(step.id, { action: "dispute", note: "ab" })).toMatchObject({ status: 400 })
      expect(await admin.notification.count()).toBe(0)

      expect(await act(step.id, { action: "dispute", note: NOTE })).toMatchObject({ status: 200 })

      // The manager: in the bell, unread, opening the call's card — in the organization's language.
      const managers = await bellOf("u-manager")
      expect(managers).toHaveLength(1)
      expect(managers[0]).toMatchObject({ title: "Əməkdaş cavabla razı deyil", entityId: "c-rauf", url: "/voip/insights/c-rauf", isRead: false })
      expect(managers[0].message).toContain("Rauf Qasımov")
      // The administrator reads in Russian — and gets it in Russian.
      const admins = await bellOf("u-admin")
      expect(admins).toHaveLength(1)
      expect(admins[0]).toMatchObject({ title: "Сотрудник не согласен с ответом", url: "/voip/insights/c-rauf" })
      expect(admins[0].message).toContain("Rauf Qasımov")
      // What the employee wrote stays in the card: a push is read on a locked screen.
      expect(JSON.stringify([managers, admins])).not.toContain("sabah zəng edəcəm")

      // Nobody else: not the employee, not a colleague, not a manager with telephony hidden or one who left,
      // not another organization — no row was written for them at all.
      for (const who of ["u-rauf", "u-aysel", "u-new", "u-quiet", "u-other"] as const) expect(await bellOf(who), who).toEqual([])
      const told = await admin.notification.findMany({ where: { entityType: "call_quality_dispute" }, select: { userId: true, organizationId: true }, orderBy: { userId: "asc" } })
      expect(told).toEqual([{ userId: "u-admin", organizationId: SHOP }, { userId: "u-manager", organizationId: SHOP }])

      // And a push to each of the two, with no setting ever touched (the VoIP section is off by default).
      await vi.waitFor(() => expect(pushes.sent.map((push) => push.userId).sort()).toEqual(["u-admin", "u-manager"]))
      expect(pushes.sent.every((push) => push.orgId === SHOP && push.url === "/voip/insights/c-rauf")).toBe(true)
      expect(JSON.stringify(pushes.sent)).not.toContain("sabah zəng edəcəm")

      // Pressed again, the disagreement is refused — and nobody is told twice.
      as("u-rauf")
      expect(await act(step.id, { action: "dispute", note: "Bir də deyirəm" })).toMatchObject({ status: 409 })
      expect(await admin.notification.count()).toBe(2)

      // A supervisor who disagrees about their own call is not told about it; the others are.
      await personCall("c-lead", "u-manager", ORDER_LATE("Nərgiz"))
      await analyse()
      await admin.notification.deleteMany({})
      pushes.sent.length = 0
      as("u-manager")
      const own = await answerOf("c-lead", "next_step")
      expect(await act(own.id, { action: "dispute", note: "Addımı demişdim." })).toMatchObject({ status: 200 })
      expect(await bellOf("u-manager")).toEqual([])
      expect((await bellOf("u-admin")).map((row) => row.url)).toEqual(["/voip/insights/c-lead"])
      await vi.waitFor(() => expect(pushes.sent.map((push) => push.userId)).toEqual(["u-admin"]))
    })

    it("accepts a disagreement by naming another answer, or declines and leaves the answer", async () => {
      const step = await answerOf("c-rauf", "next_step")
      const empathy = await answerOf("c-rauf", "empathy")
      as("u-rauf")
      await act(step.id, { action: "dispute", note: "Addımı demişdim." })
      await act(empathy.id, { action: "dispute", note: "Üzr istəmişdim." })

      as("u-manager")
      expect((await people()).disputesOpen).toBe(2)
      // What waits for the supervisor is on the operators' page, the oldest first.
      expect((await people()).disputes.map((item: { answerId: string; operator: string; readyKey: string; note: string; status: string }) => [item.answerId, item.operator, item.readyKey, item.note, item.status])).toEqual([
        [step.id, "Rauf Qasımov", "next_step", "Addımı demişdim.", "open"],
        [empathy.id, "Rauf Qasımov", "empathy", "Üzr istəmişdim.", "open"],
      ])
      // Accepting names the answer that is right, and it has to be another one.
      expect(await act(step.id, { action: "decide", accept: true })).toMatchObject({ status: 400 })
      expect(await act(step.id, { action: "decide", accept: true, answer: "no" })).toMatchObject({ status: 400 })
      expect(await act(step.id, { action: "decide", accept: true, answer: "yes", reply: " Yazıya qulaq asdım, haqlısınız. " })).toMatchObject({ status: 200 })
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "yes", aiAnswer: "no", changedById: "u-manager", disputeStatus: "accepted", disputeDecidedById: "u-manager", disputeReply: "Yazıya qulaq asdım, haqlısınız." })
      expect(await act(empathy.id, { action: "decide", accept: false })).toMatchObject({ status: 200 })
      expect(await answerOf("c-rauf", "empathy")).toMatchObject({ answer: "no", changedById: null, disputeStatus: "declined", disputeDecidedById: "u-manager", disputeReply: null })
      // Decided once: there is nothing open to decide again.
      expect(await act(empathy.id, { action: "decide", accept: true, answer: "yes" })).toMatchObject({ status: 409 })
      expect(await people()).toMatchObject({ disputes: [], disputesOpen: 0 })

      // The operator finds what became of each, with the supervisor's words.
      as("u-rauf")
      const mine = (await people()).disputes
      expect(mine.map((item: { readyKey: string; status: string; reply: string | null }) => [item.readyKey, item.status, item.reply]).sort()).toEqual([
        ["empathy", "declined", null],
        ["next_step", "accepted", "Yazıya qulaq asdım, haqlısınız."],
      ])
      const seen = (await card("c-rauf")).data.checklist.answers
      expect(seen.find((answer: { readyKey: string }) => answer.readyKey === "next_step")).toMatchObject({ answer: "yes", dispute: { status: "accepted", note: "Addımı demişdim.", reply: "Yazıya qulaq asdım, haqlısınız." } })
    })

    it("does not let a waiting disagreement be walked around, and keeps a decided one saying what the answer says", async () => {
      const step = await answerOf("c-rauf", "next_step")
      as("u-rauf")
      await act(step.id, { action: "dispute", note: "Addımı demişdim." })

      as("u-manager")
      // While it waits, the answer is changed by deciding it — in so many words, for or against.
      const around = await act(step.id, { action: "change", answer: "na" })
      expect(around.status).toBe(409)
      expect((await around.json()).code).toBe("DISPUTE_OPEN")
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "no", disputeStatus: "open", changedById: null })

      await act(step.id, { action: "decide", accept: true, answer: "yes", reply: "Haqlısınız." })
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "yes", disputeStatus: "accepted", disputeReply: "Haqlısınız." })
      // The supervisor thinks again and puts the disputed answer back: «accepted» under it would be a lie,
      // and so would the reply written for the other outcome.
      expect(await act(step.id, { action: "change", answer: "no" })).toMatchObject({ status: 200 })
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "no", changedById: null, disputeStatus: "declined", disputeReply: null, disputeDecidedById: "u-manager" })
      // Any answer but the disputed one — and it no longer stands.
      expect(await act(step.id, { action: "change", answer: "na" })).toMatchObject({ status: 200 })
      expect(await answerOf("c-rauf", "next_step")).toMatchObject({ answer: "na", changedById: "u-manager", disputeStatus: "accepted" })
      // The table itself refuses the two to disagree.
      await expect(admin.callQualityAnswer.update({ where: { id: step.id }, data: { disputeStatus: "declined" } })).rejects.toThrow(/call_quality_answers_dispute_stands_check/u)
      // The operator reads the same on their card.
      as("u-rauf")
      expect((await card("c-rauf")).data.checklist.answers.find((answer: { readyKey: string }) => answer.readyKey === "next_step")).toMatchObject({ answer: "na", dispute: { status: "accepted", reply: null } })
    })

    it("opens an example call for a colleague — and no other call of theirs, nor what they wrote to the supervisor", async () => {
      as("u-aysel")
      await act((await answerOf("c-aysel", "farewell")).id, { action: "dispute", note: "Sağollaşmışdım, xətt kəsildi." })
      // An operator keeps no examples.
      expect((await mark("c-aysel", { example: true })).status).toBe(403)

      // The AI operator's call has a recording; a colleague's call and the AI's are not an operator's to hear.
      await admin.callLog.update({ where: { id: "c-ai" }, data: { recordingUrl: "https://recordings.example.test/c-ai.mp3" } })
      as("u-rauf")
      expect((await card("c-aysel")).status).toBe(404)
      expect((await card("c-ai")).status).toBe(404)
      expect(await recording("c-ai")).toBe(403)

      as("u-manager")
      expect((await mark("c-ai", { example: true })).status).toBe(200)
      expect((await mark("c-aysel", { example: true })).status).toBe(200)
      expect((await card("c-aysel")).data).toMatchObject({ example: true, mine: false })
      expect((await mark("c-foreign", { example: true })).status).toBe(404)

      as("u-rauf")
      const example = await card("c-aysel")
      expect(example.status).toBe(200)
      expect(example.data).toMatchObject({ example: true, mine: false, mayReview: false })
      expect(example.data.checklist).toMatchObject({ mayChange: false, mayDispute: false })
      // What Aysel wrote to her supervisor is hers and the supervisor's.
      expect(example.data.checklist.answers.every((answer: { dispute: unknown }) => answer.dispute === null)).toBe(true)
      // A visitor of an example changes nothing in it.
      expect(await act((await answerOf("c-aysel", "greeting")).id, { action: "change", answer: "no" })).toMatchObject({ status: 403 })
      expect(await act((await answerOf("c-aysel", "greeting")).id, { action: "dispute", note: "Bu mənim zəngim deyil" })).toMatchObject({ status: 404 })
      // Their queue and its numbers are still their own calls: the example is opened, not counted as theirs.
      const queue = (await (await boardRoute.GET(get("/api/v1/conversation-insights/quality?days=7&filter=all"))).json()).data
      expect(queue.tiles).toMatchObject({ readable: 1, analysed: 1 })
      expect(queue.calls.map((call: { id: string }) => call.id)).not.toContain("c-aysel")
      // The example is offered on their page, by its operator's name.
      expect((await people()).cards["u-rauf"].examples.map((example: { callId: string; operator: string | null; ai: boolean }) => [example.callId, example.operator, example.ai]).sort()).toEqual([
        ["c-ai", null, true],
        ["c-aysel", "Aysel Həsənova", false],
      ])
      // «Everyone who opens the section can listen» — the AI operator's example too, card and recording.
      expect((await card("c-ai")).status).toBe(200)
      expect(await recording("c-ai")).toBe(307)
      // Somebody who has taken no call yet has no line to hang the examples on, and gets them all the same.
      as("u-new")
      expect(await people()).toMatchObject({ rows: [], cards: {}, mine: null })
      expect((await people()).examples.map((example: { callId: string }) => example.callId).sort()).toEqual(["c-ai", "c-aysel"])
      expect((await card("c-aysel")).status).toBe(200)
      as("u-rauf")

      as("u-aysel")
      expect((await card("c-aysel")).data.checklist.answers.find((answer: { readyKey: string }) => answer.readyKey === "farewell").dispute).toMatchObject({ status: "open", note: "Sağollaşmışdım, xətt kəsildi." })

      // Taken back, it closes for the colleague again.
      as("u-manager")
      await mark("c-aysel", { example: false })
      await mark("c-ai", { example: false })
      as("u-rauf")
      expect((await card("c-aysel")).status).toBe(404)
      expect(await recording("c-ai")).toBe(403)
    })
  })

  describe("operators next to their team", () => {
    it("counts every line from the rows, leaves an abusive customer's call out of the mark, and shows a non-manager their own line and the same team", async () => {
      // Aysel: five calls with a late order (difficult), one of them measured with six interruptions, and a calm one.
      for (let index = 1; index <= 5; index += 1) await personCall(`c-aysel-${index}`, "u-aysel", ORDER_LATE("Aysel"), { interruptions: index === 1 ? 6 : 0 })
      await personCall("c-aysel-calm", "u-aysel", CALM("Aysel"))
      // …and one in which the customer insulted her: outside the mark.
      await personCall("c-aysel-abused", "u-aysel", ORDER_LATE("Aysel", "Sən axmaq adamsan, bir daha zəng etmərəm."))
      // Rauf: five late orders.
      for (let index = 1; index <= 5; index += 1) await personCall(`c-rauf-${index}`, "u-rauf", ORDER_LATE("Rauf"))
      await aiCall("c-ai-1", AI_CALL)
      await personCall("c-nobody", null, CALM("Naməlum"))
      // Older than the period, and another organization's: neither is counted.
      await personCall("c-aysel-old", "u-aysel", ORDER_LATE("Aysel"), { createdAt: minutes(-6 * 24 * 60) })
      await personCall("c-foreign", "u-other", ORDER_LATE("Rauf"), { organizationId: OTHER })
      await analyse()
      expect(await admin.callQuality.count({ where: { organizationId: SHOP, status: "analysed" } })).toBe(15)
      // The old call is of the last week for the job, and of last week only for a longer period of the table.
      await admin.callLog.update({ where: { id: "c-aysel-old" }, data: { createdAt: minutes(-20 * 24 * 60) } })

      as("u-manager")
      const page = await people(7)
      expect(page).toMatchObject({ days: 7, whole: true, mine: null, capped: false })
      const rows = Object.fromEntries(page.rows.map((row: { key: string }) => [row.key, row]))
      expect(page.rows.map((row: { key: string }) => row.key)).toEqual(["u-aysel", "u-rauf", "ai", "unknown"])

      // Aysel: 7 calls. The mark is from six of them — per late order greeting, clarified, empathy and next step
      // are «yes» and the measured question is «yes» or (once) «no»; the calm call adds greeting, farewell and the
      // measured «yes». 5×4 + 4 measured «yes» + 3 = 27 «yes», 1 «no».
      expect(rows["u-aysel"]).toMatchObject({
        name: "Aysel Həsənova", calls: 7, checkedCalls: 6, yes: 27, no: 1, share: 96, enough: true,
        difficultShare: 86, leftUpsetShare: 14, saved: 0, abusive: 1, interruptionsPerCall: 0.9,
      })
      // Rauf: per call one «yes» of the words and the measured «yes», four «no».
      expect(rows["u-rauf"]).toMatchObject({ name: "Rauf Qasımov", calls: 5, checkedCalls: 5, yes: 10, no: 20, share: 33, enough: true, difficultShare: 100, abusive: 0, interruptionsPerCall: 0 })
      // One call is no mark, for the AI operator as for anyone.
      expect(rows.ai).toMatchObject({ name: null, calls: 1, share: null, enough: false, interruptionsPerCall: null })
      expect(rows.unknown).toMatchObject({ name: null, calls: 1, share: null })
      // 42 «yes» and 21 «no» over the thirteen calls that count. The line carries what the table shows of the
      // team and nothing a colleague's line could be worked out from.
      expect(page.team).toEqual({ calls: 14, share: 67, enough: true, difficultShare: 79, leftUpsetShare: 7, saved: 0, interruptionsPerCall: 0.5 })

      // The numbers against the rows themselves.
      const stored = await admin.callQualityAnswer.groupBy({ by: ["answer"], where: { organizationId: SHOP, call: { userId: "u-rauf" } }, _count: { _all: true } })
      expect(Object.fromEntries(stored.map((row) => [row.answer, row._count._all]))).toEqual({ yes: 10, no: 20, na: 5 })

      // What each card says, next to the team.
      expect(page.cards["u-rauf"].workOn.map((stat: { readyKey: string }) => stat.readyKey).sort()).toEqual(["clarified", "empathy", "next_step"])
      expect(page.cards["u-rauf"].strengths.map((stat: { readyKey: string }) => stat.readyKey)).toEqual(["no_interrupting", "greeting"])
      expect(page.cards["u-rauf"].ownCall).toMatchObject({ no: 4 })
      expect(page.cards["u-aysel"].workOn).toEqual([])
      expect(page.cards["u-aysel"].strengths.map((stat: { readyKey: string; share: number; teamShare: number }) => [stat.readyKey, stat.share, stat.teamShare])).toContainEqual(["next_step", 100, 50])
      expect(page.cards["u-aysel"].ownCall).toMatchObject({ callId: "c-aysel-1", no: 1 })

      // A longer period takes the older call in.
      expect(Object.fromEntries((await people(30)).rows.map((row: { key: string; calls: number }) => [row.key, row.calls]))["u-aysel"]).toBe(8)

      // A supervisor called the insult a mistake of the AI's: the call counts again.
      const abusive = await admin.callQualitySignal.findFirst({ where: { callLogId: "c-aysel-abused", kind: "customer_abusive" } })
      expect(abusive).not.toBeNull()
      await admin.callQualitySignal.update({ where: { id: abusive!.id }, data: { status: "dismissed", reviewedById: "u-manager", reviewedAt: NOW } })
      expect(Object.fromEntries((await people(7)).rows.map((row: { key: string }) => [row.key, row]))["u-aysel"]).toMatchObject({ checkedCalls: 7, abusive: 0, yes: 32, leftUpsetShare: 14 })

      // Rauf sees his own line and the team's — the same team the manager saw.
      as("u-rauf")
      const own = await people(7)
      expect(own).toMatchObject({ whole: false, mine: "u-rauf" })
      expect(own.rows.map((row: { key: string }) => row.key)).toEqual(["u-rauf"])
      expect(Object.keys(own.cards)).toEqual(["u-rauf"])
      // With the abused call counted again: 47 «yes» and 21 «no».
      expect(own.team).toEqual({ ...page.team, share: 69 })
      expect(own.rows[0]).toMatchObject({ yes: 10, no: 20, share: 33 })

      // Another organization: its own single call, nothing of the shop's.
      as("u-other")
      const foreign = await people(7)
      expect(foreign.rows.map((row: { key: string; calls: number }) => [row.key, row.calls])).toEqual([["u-other", 1]])
      expect(foreign.team.calls).toBe(1)
    })

    it("shows a non-manager no team line when the team is them and one colleague", async () => {
      for (let index = 1; index <= 5; index += 1) await personCall(`c-aysel-${index}`, "u-aysel", ORDER_LATE("Aysel"), { interruptions: 1 })
      for (let index = 1; index <= 5; index += 1) await personCall(`c-rauf-${index}`, "u-rauf", ORDER_LATE("Rauf"), { interruptions: 5 })
      await analyse()

      as("u-manager")
      const whole = await people(7)
      expect(whole.team).toMatchObject({ calls: 10 })
      expect(whole.cards["u-rauf"].interruptions).toEqual({ own: 5, team: 3 })

      // The «team» without Rauf is Aysel: her numbers are not his to work out.
      as("u-rauf")
      const own = await people(7)
      expect(own.rows.map((row: { key: string }) => row.key)).toEqual(["u-rauf"])
      expect(own.team).toBeNull()
      const mine = own.cards["u-rauf"]
      expect(mine.workOn.length).toBeGreaterThan(0)
      expect([...mine.workOn, ...mine.strengths].every((stat: { teamShare: number | null }) => stat.teamShare === null)).toBe(true)
      expect(mine.interruptions).toEqual({ own: 5, team: null })
      expect(JSON.stringify(own)).not.toContain("Aysel")

      // A third operator makes it a team again.
      await aiCall("c-ai-1", AI_CALL)
      await analyse()
      expect((await people(7)).team).toMatchObject({ calls: 11 })
    })
  })

  describe("the table itself", () => {
    it("refuses what the page would read as a fact", async () => {
      await personCall("c-aysel", "u-aysel", ORDER_LATE("Aysel"))
      await analyse()
      const quality = (await admin.callQuality.findUnique({ where: { callLogId: "c-aysel" } }))!
      const base = { organizationId: SHOP, callLogId: "c-aysel", qualityId: quality.id, position: 9, text: "Sual", from: "said", aiAnswer: "no", answer: "no" }
      let n = 0
      const insert = (over: Record<string, unknown>) => admin.callQualityAnswer.create({ data: { ...base, questionId: `q_check${n += 1}`, ...over } as Prisma.CallQualityAnswerUncheckedCreateInput })

      // A «yes» of the AI with no words under it.
      await expect(insert({ aiAnswer: "yes", answer: "yes" })).rejects.toThrow(/call_quality_answers_yes_quoted_check/u)
      await expect(insert({ aiAnswer: "yes", answer: "yes", quote: "Salam" })).resolves.toBeTruthy()
      await expect(insert({ aiAnswer: "yes", answer: "yes", from: "measured", measure: 0 })).resolves.toBeTruthy()
      // An answer nobody could give.
      await expect(insert({ aiAnswer: "perhaps", answer: "perhaps" })).rejects.toThrow(/call_quality_answers_values_check/u)
      // A change with no name on it, and an answer that differs from the AI's with no change recorded.
      await expect(insert({ answer: "yes" })).rejects.toThrow(/call_quality_answers_change_check/u)
      await expect(insert({ answer: "yes", changedAt: NOW })).rejects.toThrow(/call_quality_answers_change_check/u)
      await expect(insert({ answer: "yes", changedAt: NOW, changedById: "u-manager" })).resolves.toBeTruthy()
      // A disagreement with no words, and a decided one with no decider.
      await expect(insert({ disputeStatus: "open" })).rejects.toThrow(/call_quality_answers_dispute_check/u)
      await expect(insert({ disputeStatus: "accepted", disputeNote: "x", disputedById: "u-aysel", disputedAt: NOW })).rejects.toThrow(/call_quality_answers_dispute_check/u)
      const decided = { disputeNote: "x", disputedById: "u-aysel", disputedAt: NOW, disputeDecidedById: "u-manager", disputeDecidedAt: NOW }
      // …or one that does not say which answer it was about.
      await expect(insert({ disputeStatus: "declined", ...decided })).rejects.toThrow(/call_quality_answers_dispute_check/u)
      await expect(insert({ disputeStatus: "declined", disputedAnswer: "no", ...decided })).resolves.toBeTruthy()
      // «Accepted» under the very answer that was disputed, and «declined» under another one.
      await expect(insert({ disputeStatus: "accepted", disputedAnswer: "no", ...decided })).rejects.toThrow(/call_quality_answers_dispute_stands_check/u)
      await expect(insert({ disputeStatus: "declined", disputedAnswer: "yes", ...decided })).rejects.toThrow(/call_quality_answers_dispute_stands_check/u)
      // A list checked by nobody, an example kept by nobody.
      await expect(admin.callQuality.update({ where: { id: quality.id }, data: { checklistReviewedAt: NOW } })).rejects.toThrow(/call_quality_checklist_review_check/u)
      await expect(admin.callQuality.update({ where: { id: quality.id }, data: { exampleAt: NOW } })).rejects.toThrow(/call_quality_example_check/u)
      await expect(admin.callQuality.update({ where: { id: quality.id }, data: { operatorInterruptions: -1 } })).rejects.toThrow(/call_quality_interruptions_check/u)
    })

    it("keeps to its organization for the application's role", async () => {
      await personCall("c-aysel", "u-aysel", ORDER_LATE("Aysel"))
      await personCall("c-foreign", "u-other", ORDER_LATE("Aysel"), { organizationId: OTHER })
      await analyse()
      expect(await admin.callQualityAnswer.count()).toBe(14)
      expect(await rls.runWithTenant(SHOP, () => app.callQualityAnswer.count())).toBe(7)
      expect(await rls.runWithTenant(OTHER, () => app.callQualityAnswer.count({ where: { organizationId: SHOP } }))).toBe(0)
      const foreign = await admin.callQualityAnswer.findFirst({ where: { organizationId: OTHER } })
      // The shop cannot move another organization's answer, nor write one under its name.
      expect((await rls.runWithTenant(SHOP, () => app.callQualityAnswer.updateMany({ where: { id: foreign!.id }, data: { text: "ours now" } }))).count).toBe(0)
      await expect(rls.runWithTenant(SHOP, () => app.callQualityAnswer.create({ data: {
        organizationId: OTHER, callLogId: "c-foreign", qualityId: foreign!.qualityId, questionId: "q_smuggled1", position: 9, text: "x", from: "said", aiAnswer: "no", answer: "no",
      } }))).rejects.toThrow()
      const forced = await admin.$queryRaw<Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>>`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'call_quality_answers'`
      expect(forced).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
    })
  })
})

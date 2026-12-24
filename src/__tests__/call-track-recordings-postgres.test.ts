/**
 * A person's call in «Söhbət analitikası», on a real Postgres under the application's own role (owner
 * 2026-12-20: «Звонки людей»): from the relay asking who a browser is, through the two tracks arriving a part
 * at a time, to a transcript that says who spoke when and a call in the supervisor's queue.
 *
 * What is proven here and cannot be by a mock:
 *  - a call is recorded only when its organization switched that on, and the relay's leave names that one
 *    call: no switch — no grant; a call the AI handed over — no grant; a grant never opens another call;
 *  - the real routes take the parts in order, the same part twice changes nothing, and what lies on disk is
 *    sealed — the audio is not readable there;
 *  - the job turns the two tracks into the recording a person plays, a transcript whose speaker is the track
 *    the words were on, the time of every line and the measures of the conversation — and then deletes the
 *    tracks;
 *  - a job that pays for AI marks its failures: three attempts a quarter of an hour apart — and a provider
 *    that went quiet part of the way through a call is one of them, because the part before was paid for; a
 *    provider that read nothing, or an organization with no AI, costs no attempt, and the call behind gets
 *    its turn;
 *  - the recording a person plays never waits for an AI, and tracks deleted after their week take nothing
 *    with them: the recording made of them stays as it was;
 *  - the conversation analysis then takes the call, with the two signals only two tracks can give, and the
 *    card shows the times; a person's call that was NOT recorded is still left alone;
 *  - what was said on such a call is for the team's lead and the employee who was on it (owner 2026-12-21):
 *    through every door a call reaches a screen by — the journal, the recording, the timelines of the contact
 *    and the lead, the lead's call summaries, the customer's thread — a colleague learns that the call was and
 *    what was noted about it, never its words; a call kept as an example is heard by the whole section;
 *  - the table keeps to its organization for the application's role, and the migration's CHECKs hold.
 *
 * Stood in for: the session cookie, the speech recogniser (it names a piece by the pitch of its tone — the
 * audio here is made, a tone per phrase) and the model that reads the conversation.
 *
 * Uses the conversation analysis gate's database: set CALL_QUALITY_TEST_DATABASE_URL to an admin connection.
 * Without it the suite is skipped; CI runs it in `static-checks` and in the deploy with
 * CALL_QUALITY_DB_GATE=required.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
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

const RELAY_SECRET = "relay-secret-".padEnd(48, "r")
const STATION_TOKEN = "station-token-".padEnd(48, "s")

const scratch = vi.hoisted(() => {
  const admin = process.env.CALL_QUALITY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `call_tracks_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "call-tracks-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.BROWSER_SOFTPHONE_TICKET_SECRET = "ticket-secret-".padEnd(48, "t") // gitleaks:allow — synthetic test key
  process.env.SOFTPHONE_RELAY_SECRET = "relay-secret-".padEnd(48, "r") // gitleaks:allow — synthetic test key
  process.env.FANUM_VOICE_RUNTIME_TOKEN = "station-token-".padEnd(48, "s") // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

/** The model that reads a conversation: asked for a calm reading of whatever it is shown. */
const model = vi.hoisted(() => ({ asked: [] as CallTurn[][] }))
vi.mock("@/lib/call-quality/read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/call-quality/read")>()),
  readCallWithModel: async (_organizationId: string, turns: readonly CallTurn[]) => {
    model.asked.push([...turns])
    const customer = turns.flatMap((turn, index) => (turn.speaker === "customer" ? [index + 1] : []))
    const reading: RawCallReading = { moods: customer.map((turn) => ({ turn, mood: 0 })), signals: [], good: [], outcome: "next_step", hadRequest: true, confidence: "high" }
    return { reading, model: "stub-model" }
  },
}))

/** The recogniser the tick uses when a test does not hand one in: the same stand-in. */
const speech = vi.hoisted(() => ({ hearingFor: null as null | ((organizationId: string) => Promise<unknown>) }))
vi.mock("@/lib/calls/track-transcription", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/calls/track-transcription")>()
  return {
    ...real,
    runTrackTranscription: (now?: Date, hearingFor?: import("@/lib/calls/track-transcription").SpeechHearingFor) =>
      // The wait before a piece is asked again is not what these cases are about.
      real.runTrackTranscription(now, hearingFor ?? (speech.hearingFor as import("@/lib/calls/track-transcription").SpeechHearingFor), async () => undefined),
  }
})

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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "call-tracks-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
/** `db push` builds neither the CHECKs nor the policies: both come from the migrations, as written. */
function migrationGuards(folder: string, from: string): string {
  const migration = readFileSync(path.join(ROOT, "prisma/migrations", folder, "migration.sql"), "utf8")
  const at = migration.indexOf(from)
  if (at < 0) throw new Error(`${folder} no longer has its guards section`)
  return migration.slice(at)
}

const SHOP = "org-shop"
const OTHER = "org-other"
const SHOP_VOIP = "voip-shop"
const RATE = 8000

// ---- A call that was made, not recorded: a tone per phrase, its pitch naming the phrase. ----

interface Phrase { speaker: "customer" | "operator"; from: number; to: number; pitch: number; text: string }
const PHRASES: Phrase[] = [
  { speaker: "customer", from: 1000, to: 5000, pitch: 300, text: "Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?" },
  { speaker: "operator", from: 6000, to: 10_000, pitch: 900, text: "Salam, bir dəqiqə, sifarişinizi yoxlayıram." },
  { speaker: "customer", from: 12_000, to: 16_000, pitch: 400, text: "Mən artıq iki dəfə zəng etmişəm, heç kim kömək etmir." },
  // The operator begins while the customer is still speaking — four times running.
  { speaker: "operator", from: 13_500, to: 18_000, pitch: 1000, text: "Bir dəqiqə, mən sizə deyirəm, sifariş yoldadır." },
  { speaker: "customer", from: 20_000, to: 24_000, pitch: 500, text: "Yolda olduğunu keçən dəfə də demişdiniz." },
  { speaker: "operator", from: 21_500, to: 26_000, pitch: 1100, text: "Qulaq asın, kuryer bu gün çıxıb." },
  { speaker: "customer", from: 28_000, to: 32_000, pitch: 600, text: "Mənə dəqiq vaxt lazımdır, işdən icazə almalıyam." },
  { speaker: "operator", from: 29_500, to: 34_000, pitch: 1200, text: "Dəqiq vaxtı kuryer özü deyəcək." },
  { speaker: "customer", from: 36_000, to: 40_000, pitch: 700, text: "Onda kuryerin nömrəsini verin, özüm zəng edim." },
  { speaker: "operator", from: 37_500, to: 42_000, pitch: 1300, text: "Nömrəni verə bilmərəm, indi özüm soruşaram." },
  // Then nobody speaks for twenty-eight seconds.
  { speaker: "customer", from: 70_000, to: 73_000, pitch: 800, text: "Alo, məni eşidirsiniz?" },
  { speaker: "operator", from: 74_000, to: 78_000, pitch: 1400, text: "Bəli, kuryer sabah günortaya qədər çatdıracaq." },
]
const CALL_MS = 80_000

function tracksOf(phrases: Phrase[], ms: number): { customer: Int16Array; operator: Int16Array } {
  const tracks = { customer: new Int16Array(ms * RATE / 1000), operator: new Int16Array(ms * RATE / 1000) }
  for (const phrase of phrases) {
    const samples = tracks[phrase.speaker]
    for (let index = phrase.from * 8; index < phrase.to * 8; index += 1) samples[index] = Math.round(Math.sin((2 * Math.PI * phrase.pitch * index) / RATE) * 7000)
  }
  return tracks
}

/** The pitch of the tone in a WAV the recogniser was handed, to the nearest hundred hertz; 0 for silence. */
function pitchOf(wav: Buffer): number {
  const rate = wav.readUInt32LE(24)
  const pcm = wav.subarray(44)
  let crossings = 0
  let first = -1
  let last = -1
  let before = 0
  for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
    const sample = pcm.readInt16LE(offset)
    if (Math.abs(sample) > 800) {
      if (first < 0) first = offset / 2
      last = offset / 2
    }
    if ((before <= 0 && sample > 0) || (before >= 0 && sample < 0)) crossings += 1
    before = sample === 0 ? before : sample
  }
  // The tone lasts from its first loud sample to its last; around it is the piece's margin of silence.
  const seconds = (last - first) / rate
  if (first < 0 || seconds < 0.1) return 0
  return Math.round((crossings / 2) / seconds / 100) * 100
}

const json = (url: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${url}`, {
  method: "POST", headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)", ...headers }, body: JSON.stringify(body),
})
const get = (url: string, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${url}`, { headers: { "user-agent": "Mozilla/5.0 (Test)", ...headers } })
const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe.skipIf(!scratch)("a person's call recorded as two tracks, on a real Postgres", () => {
  let admin!: PrismaClient
  let app!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let ticket!: typeof import("@/lib/voip/browser-softphone")
  let audio!: typeof import("@/lib/calls/phone-audio")
  let store!: typeof import("@/lib/calls/track-recordings")
  let job!: typeof import("@/lib/calls/track-transcription")
  let tracksTick!: typeof import("@/lib/calls/track-transcription-tick")
  let quality!: typeof import("@/lib/call-quality/run")
  let reader!: typeof import("@/lib/call-quality/read")
  let gateway!: typeof import("@/lib/ai/gateway")
  let verify!: typeof import("@/app/api/internal/softphone/verify-ticket/route")
  let upload!: typeof import("@/app/api/internal/softphone/call-audio/route")
  let stationGrant!: typeof import("@/app/api/internal/asterisk/call-recording-grant/route")
  let stationTracks!: typeof import("@/app/api/internal/asterisk/call-tracks/route")
  let card!: typeof import("@/app/api/v1/conversation-insights/calls/[id]/route")
  let board!: typeof import("@/app/api/v1/conversation-insights/quality/route")
  let playback!: typeof import("@/app/api/v1/calls/[id]/recording/route")
  let allCalls!: typeof import("@/app/api/v1/conversation-insights/route")
  let journal!: typeof import("@/app/api/v1/calls/route")
  let contactTimeline!: typeof import("@/app/api/v1/contacts/[id]/timeline/route")
  let leadTimeline!: typeof import("@/app/api/v1/leads/[id]/timeline/route")
  let leadSummaries!: typeof import("@/app/api/v1/leads/[id]/call-insights/route")
  let thread!: typeof import("@/lib/inbox/thread-history")
  /** Where call recordings lie on disk, as the application resolves it; this suite touches its own two organizations there. */
  let recordings = ""

  const PEOPLE = {
    "u-manager": { orgId: SHOP, role: "manager", name: "Rəhbər" },
    "u-sales": { orgId: SHOP, role: "sales", name: "Aysel" },
    "u-colleague": { orgId: SHOP, role: "sales", name: "Kamran" },
    "u-other": { orgId: OTHER, role: "admin", name: "Digər" },
  } as const
  const as = (userId: keyof typeof PEOPLE) => {
    const who = PEOPLE[userId]
    session.current = { user: { id: userId, organizationId: who.orgId, role: who.role, email: `${userId}@example.test`, name: who.name } }
  }

  let seq = 0
  /** A call a salesperson has just placed from the browser. */
  async function call(id: string, over: Partial<Prisma.CallLogUncheckedCreateInput> = {}) {
    seq += 1
    await admin.callLog.create({ data: {
      id, organizationId: SHOP, provider: "asterisk", providerCallId: `3f2504e0-4f89-41d3-9a0c-0305e82c${String(3300 + seq)}`,
      direction: "outbound", fromNumber: "+994125550000", toNumber: `+99450111${String(seq).padStart(4, "0")}`, status: "in-progress",
      callMode: "human", userId: "u-sales", channelConfigId: SHOP_VOIP, duration: 80, ...over,
    } })
  }
  const recordingOn = (on: boolean) => admin.channelConfig.update({ where: { id: SHOP_VOIP }, data: { settings: { provider: "asterisk", ...(on ? { operatorCallAnalysis: true } : {}) } } })

  /** What the relay does when a browser joins: asks who it is — and learns whether to record. */
  async function joined(callId: string, userId = "u-sales", orgId = SHOP, claimToken?: string): Promise<{ status: number; grant: string | null }> {
    const parked = ticket.issueParkTicket({ callLogId: callId, userId, orgId, ...(claimToken ? { claimToken } : {}) })!
    const response = await verify.POST(json("/api/internal/softphone/verify-ticket", { ticket: parked }, { "x-relay-secret": RELAY_SECRET }))
    const body = await response.json()
    return { status: response.status, grant: body?.recording?.grant ?? null }
  }
  /** What the relay posts: one part of both tracks. */
  function part(grant: string, number: number, body: Buffer, options: { last?: boolean; truncated?: boolean; secret?: string } = {}) {
    return upload.POST(new NextRequest(
      `http://localhost:3000/api/internal/softphone/call-audio?part=${number}&last=${options.last ? 1 : 0}&truncated=${options.truncated ? 1 : 0}`,
      { method: "POST", headers: { "content-type": "application/octet-stream", "x-relay-secret": options.secret ?? RELAY_SECRET, "x-recording-grant": grant }, body: new Uint8Array(body) },
    ))
  }
  /** A whole call through the real routes: its two tracks cut into parts of `partMs`. */
  async function record(callId: string, phrases: Phrase[], ms: number, partMs = 60_000, claimToken?: string) {
    const { grant } = await joined(callId, "u-sales", SHOP, claimToken)
    if (!grant) throw new Error("the call was not to be recorded")
    const tracks = tracksOf(phrases, ms)
    const customer = audio.encodeMulaw(tracks.customer)
    const operator = audio.encodeMulaw(tracks.operator)
    const count = Math.ceil(ms / partMs)
    for (let index = 0; index < count; index += 1) {
      const from = index * partMs * 8
      const to = Math.min(ms, (index + 1) * partMs) * 8
      const response = await part(grant, index, Buffer.concat([customer.subarray(from, to), operator.subarray(from, to)]), { last: index === count - 1 })
      expect(response.status).toBe(200)
    }
    await admin.callLog.update({ where: { id: callId }, data: { status: "completed", endedAt: new Date() } })
    return grant
  }

  /** The recogniser: a piece is the phrase whose tone it carries. */
  const heard = { pieces: 0, seconds: [] as number[] }
  const hearing = (texts: Phrase[] = PHRASES): import("@/lib/calls/track-transcription").SpeechHearingFor => async () => ({
    model: "stub-recogniser",
    async hear(wav) {
      heard.pieces += 1
      return texts.find((phrase) => phrase.pitch === pitchOf(wav))?.text ?? ""
    },
    heard(seconds) { heard.seconds.push(seconds) },
  })
  const transcribe = (at: Date, hearingFor = hearing()) => rls.runWithRlsBypass(() => job.runTrackTranscription(at, hearingFor, async () => undefined))
  const played = async (callId: string) => {
    as("u-manager")
    const response = await playback.GET(get(`/api/v1/calls/${callId}/recording`), params(callId))
    return { status: response.status, bytes: response.status === 200 ? Buffer.from(await response.arrayBuffer()).length : 0 }
  }
  const analyse = (at: Date) => rls.runWithRlsBypass(() => quality.runCallQuality(at, reader.readCallWithModel))
  const row = (callId: string) => admin.callTrackRecording.findUnique({ where: { callLogId: callId } })
  const tracksFolder = (callId: string) => path.join(recordings, SHOP, `${callId}.tracks`)
  const minutesOn = (at: Date, count: number) => new Date(at.getTime() + count * 60_000)

  beforeAll(async () => {
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, migrationGuards("20270224090000_call_quality", "-- What the columns may hold"))
    sql(scratch!.adminDb, migrationGuards("20270226090000_call_track_recordings", "-- A state nobody wrote"))
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'call-tracks-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminDb })
    for (const id of [SHOP, OTHER]) {
      await admin.organization.create({ data: { id, name: id, slug: id, plan: "enterprise", addons: ["voip"], modules: { voip: true, crm: true, sales: true } } })
    }
    for (const [id, who] of Object.entries(PEOPLE)) {
      await admin.user.create({ data: { id, organizationId: who.orgId, email: `${id}@example.test`, name: who.name, passwordHash: "x", role: who.role } })
    }
    await admin.channelConfig.create({ data: { id: SHOP_VOIP, organizationId: SHOP, channelType: "voip", configName: "Line", isActive: true, settings: { provider: "asterisk" } } })
    app = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ticket = await import("@/lib/voip/browser-softphone")
    audio = await import("@/lib/calls/phone-audio")
    store = await import("@/lib/calls/track-recordings")
    job = await import("@/lib/calls/track-transcription")
    tracksTick = await import("@/lib/calls/track-transcription-tick")
    quality = await import("@/lib/call-quality/run")
    reader = await import("@/lib/call-quality/read")
    gateway = await import("@/lib/ai/gateway")
    verify = await import("@/app/api/internal/softphone/verify-ticket/route")
    upload = await import("@/app/api/internal/softphone/call-audio/route")
    stationGrant = await import("@/app/api/internal/asterisk/call-recording-grant/route")
    stationTracks = await import("@/app/api/internal/asterisk/call-tracks/route")
    card = await import("@/app/api/v1/conversation-insights/calls/[id]/route")
    board = await import("@/app/api/v1/conversation-insights/quality/route")
    playback = await import("@/app/api/v1/calls/[id]/recording/route")
    allCalls = await import("@/app/api/v1/conversation-insights/route")
    journal = await import("@/app/api/v1/calls/route")
    contactTimeline = await import("@/app/api/v1/contacts/[id]/timeline/route")
    leadTimeline = await import("@/app/api/v1/leads/[id]/timeline/route")
    leadSummaries = await import("@/app/api/v1/leads/[id]/call-insights/route")
    thread = await import("@/lib/inbox/thread-history")
    recordings = (await import("@/lib/runtime-paths")).runtimePrivateUploadDirectory("call-recordings")
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    await admin?.$disconnect()
    if (recordings) for (const organization of [SHOP, OTHER]) rmSync(path.join(recordings, organization), { recursive: true, force: true })
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  beforeEach(async () => {
    await admin.callLog.deleteMany({})
    await admin.systemJobLease.deleteMany({})
    for (const organization of [SHOP, OTHER]) rmSync(path.join(recordings, organization), { recursive: true, force: true })
    speech.hearingFor = hearing()
    await recordingOn(true)
    model.asked.length = 0
    heard.pieces = 0
    heard.seconds.length = 0
    session.current = null
  })

  describe("whether a call is recorded at all", () => {
    it("is the organization's own switch, read when the browser joins — and off until somebody turned it on", async () => {
      await call("c-on")
      expect((await joined("c-on")).grant).toEqual(expect.any(String))

      await recordingOn(false)
      await call("c-off")
      expect(await joined("c-off")).toEqual({ status: 200, grant: null })
      // The old «record calls» switch is not this one: a company that ticked it long ago is not recorded by a deploy.
      await admin.channelConfig.update({ where: { id: SHOP_VOIP }, data: { settings: { provider: "asterisk", recordCalls: true } } })
      expect((await joined("c-off")).grant).toBeNull()
      // A channel that is switched off altogether decides nothing.
      await admin.channelConfig.update({ where: { id: SHOP_VOIP }, data: { isActive: false, settings: { provider: "asterisk", operatorCallAnalysis: true } } })
      expect((await joined("c-off")).grant).toBeNull()
      await admin.channelConfig.update({ where: { id: SHOP_VOIP }, data: { isActive: true } })
    })

    it("a call the AI handed to a person: the person's part is recorded too, written after the AI's — and the station's recording of the whole call is the one played", async () => {
      // Owner, 2026-12-21: «мне нужно чтоб все звонки попадали». Until then such a call was not recorded here at all,
      // and «Söhbət analitikası» knew only the AI's part of it.
      const aiPart = "Müştəri: Salam, sifarişimlə bağlı menecerlə danışmaq istəyirəm.\nAI operator: Bir dəqiqə, sizi menecerə qoşuram."
      // As the browser joins it: the AI has handed it over, it rings, and this salesperson's browser took it.
      // The AI's part has come with the station's call result.
      const handed = (claim: string) => ({
        direction: "inbound", status: "ringing", handoffState: "ringing", transcription: aiPart, conversationOutcome: "customer_spoke",
        claimedByUserId: "u-sales", browserAnswerClaimToken: claim, browserAnswerClaimExpiresAt: new Date(Date.now() + 60_000),
      })
      await call("c-handed", handed("6f1d2c3b-4a5e-4f60-8a7b-1c2d3e4f5a60"))
      // The station recorded the whole call — the AI's part included — and sent it already.
      const whole = audio.mulawWave(new Uint8Array(8_000).fill(0xff))
      await (await import("@/lib/calls/station-recordings")).storeStationRecording(SHOP, "c-handed", whole)
      await record("c-handed", PHRASES, CALL_MS, 60_000, "6f1d2c3b-4a5e-4f60-8a7b-1c2d3e4f5a60")
      // The same, before the station's recording has come: the tracks do not stand in for it.
      await call("c-handed-early", handed("7a2e3d4c-5b6f-4071-9b8c-2d3e4f5a6b71"))
      await record("c-handed-early", PHRASES, CALL_MS, 60_000, "7a2e3d4c-5b6f-4071-9b8c-2d3e4f5a6b71")
      // And one whose AI part has not come yet: written now, the person's part would be overwritten by it.
      await call("c-handed-waiting", { ...handed("8b3f4e5d-6c7a-4182-8c9d-3e4f5a6b7c82"), transcription: null, conversationOutcome: null })
      await record("c-handed-waiting", PHRASES, CALL_MS, 60_000, "8b3f4e5d-6c7a-4182-8c9d-3e4f5a6b7c82")
      const now = new Date()

      expect(await transcribe(now)).toEqual({ transcribed: 2, noSpeech: 0, failed: 0, unavailable: 0 })
      expect((await row("c-handed-waiting"))!.state).toBe("received")
      for (const id of ["c-handed", "c-handed-early"]) {
        const lines = (await admin.callLog.findUnique({ where: { id }, select: { transcription: true } }))!.transcription!.split("\n")
        expect(lines.slice(0, 2)).toEqual(aiPart.split("\n"))
        expect(lines.slice(2, 4)).toEqual(["Müştəri: Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?", "Operator: Salam, bir dəqiqə, sifarişinizi yoxlayıram."])
        expect(lines).toHaveLength(2 + PHRASES.length)
      }
      // The recording played is the station's, whole — not a mix of the person's part.
      expect(await played("c-handed")).toEqual({ status: 200, bytes: whole.length })
      expect((await admin.callLog.findUnique({ where: { id: "c-handed-early" }, select: { recordingUrl: true } }))!.recordingUrl).toBeNull()
      // Heard as before, by whoever may read the call: the station's recording of it — the person's voice in it —
      // was a colleague's to play before the person's part was recorded, and the order card plays it to its checker.
      as("u-colleague")
      expect((await playback.GET(get("/api/v1/calls/c-handed/recording"), params("c-handed"))).status).toBe(200)
      expect((await (await journal.GET(get("/api/v1/calls?id=c-handed&limit=1"))).json()).data?.[0]).toMatchObject({ keptForLeadAndOperator: false })

      // The AI's part comes, and the person's is written after it; one that never comes waits no more than an hour.
      await admin.callLog.update({ where: { id: "c-handed-waiting" }, data: { transcription: aiPart, conversationOutcome: "customer_spoke" } })
      expect(await transcribe(minutesOn(now, 1))).toMatchObject({ transcribed: 1 })
      expect((await admin.callLog.findUnique({ where: { id: "c-handed-waiting" }, select: { transcription: true } }))!.transcription!.split("\n").slice(0, 3))
        .toEqual([...aiPart.split("\n"), "Müştəri: Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?"])
      await call("c-handed-lost", { ...handed("9c4a5f6e-7d8b-4293-9dae-4f5a6b7c8d93"), transcription: null, conversationOutcome: null })
      await record("c-handed-lost", PHRASES, CALL_MS, 60_000, "9c4a5f6e-7d8b-4293-9dae-4f5a6b7c8d93")
      expect(await transcribe(minutesOn(now, 30))).toMatchObject({ transcribed: 0 })
      expect(await transcribe(minutesOn(now, 61))).toMatchObject({ transcribed: 1 })
      expect((await admin.callLog.findUnique({ where: { id: "c-handed-lost" }, select: { transcription: true } }))!.transcription!.split("\n")).toHaveLength(PHRASES.length)
      await admin.callLog.deleteMany({ where: { id: { in: ["c-handed-waiting", "c-handed-lost"] } } })

      // And the conversation analysis reads the whole conversation: the AI's part, then the person's.
      expect(await analyse(minutesOn(now, 2))).toEqual({ analysed: 2, notEnough: 0, failed: 0, unavailable: 0 })
      expect(model.asked[0]).toHaveLength(2 + PHRASES.length)
      // The AI's turn is known as the AI's: the person is judged by their own words only.
      expect(model.asked[0].slice(0, 3)).toMatchObject([{ speaker: "customer" }, { speaker: "operator", ai: true }, { speaker: "customer" }])
      expect(model.asked[0].slice(2).some((turn) => turn.ai)).toBe(false)
    }, 60_000)

    it("the relay's leave opens one call and no other, and is no use without the relay's own secret", async () => {
      await call("c-mine")
      await call("c-theirs")
      const { grant } = await joined("c-mine")
      const body = Buffer.alloc(1600, 0xff)

      expect((await part(grant!, 0, body, { secret: "x".repeat(48) })).status).toBe(401)
      expect((await part("not-a-grant", 0, body)).status).toBe(403)
      // The same signature under another call's name.
      const forged = `${Buffer.from(JSON.stringify({ c: "c-theirs", o: SHOP, e: Date.now() + 60_000 })).toString("base64url")}.${grant!.split(".")[1]}`
      expect((await part(forged, 0, body)).status).toBe(403)
      expect(await admin.callTrackRecording.count()).toBe(0)

      expect((await part(grant!, 0, body)).status).toBe(200)
      expect((await admin.callTrackRecording.findMany({ select: { callLogId: true } })).map((entry) => entry.callLogId)).toEqual(["c-mine"])
    })

    it("a grant for a call that has since become the AI's, or was deleted, records nothing", async () => {
      await call("c-gone")
      const { grant } = await joined("c-gone")
      await admin.callLog.update({ where: { id: "c-gone" }, data: { callMode: "ai" } })
      expect((await part(grant!, 0, Buffer.alloc(1600, 0xff))).status).toBe(404)
      await admin.callLog.delete({ where: { id: "c-gone" } })
      expect((await part(grant!, 0, Buffer.alloc(1600, 0xff))).status).toBe(404)
      expect(await admin.callTrackRecording.count()).toBe(0)
    })
  })

  describe("a call on the employee's own phone, recorded by the station", () => {
    // Owner, 2026-12-21: «мне нужно чтоб все звонки попадали» → «Запись на станции». A call the CRM placed on the
    // employee's own phone: the station asks when the phone answers, and records the two sides apart.
    const askStation = async (callId: string, token = STATION_TOKEN) => {
      const { providerCallId } = await admin.callLog.findUniqueOrThrow({ where: { id: callId }, select: { providerCallId: true } })
      const response = await stationGrant.POST(json("/api/internal/asterisk/call-recording-grant", { callId: providerCallId }, { authorization: `Bearer ${token}` }))
      return { status: response.status, body: await response.json() as { record?: boolean; grant?: string } }
    }
    const stationPart = (grant: string, number: number, body: Buffer, options: { last?: boolean; token?: string } = {}) =>
      stationTracks.POST(new NextRequest(
        `http://localhost:3000/api/internal/asterisk/call-tracks?part=${number}&last=${options.last ? 1 : 0}&truncated=0`,
        { method: "POST", headers: { "content-type": "application/octet-stream", authorization: `Bearer ${options.token ?? STATION_TOKEN}`, "x-recording-grant": grant }, body: new Uint8Array(body) },
      ))

    it("asks when the phone answers, records the two sides apart, and the call is read, played and analysed like a browser call", async () => {
      await call("c-phone")
      const asked = await askStation("c-phone")
      expect(asked).toMatchObject({ status: 200, body: { record: true, grant: expect.any(String) } })
      // The same leave the relay is given: it names this call and nothing else.
      expect(store.readRecordingGrant(asked.body.grant)).toEqual({ callLogId: "c-phone", orgId: SHOP })

      const tracks = tracksOf(PHRASES, CALL_MS)
      const customer = audio.encodeMulaw(tracks.customer)
      const operator = audio.encodeMulaw(tracks.operator)
      const count = Math.ceil(CALL_MS / 60_000)
      for (let index = 0; index < count; index += 1) {
        const from = index * 60_000 * 8
        const to = Math.min(CALL_MS, (index + 1) * 60_000) * 8
        const response = await stationPart(asked.body.grant!, index, Buffer.concat([customer.subarray(from, to), operator.subarray(from, to)]), { last: index === count - 1 })
        expect(response.status).toBe(200)
      }
      await admin.callLog.update({ where: { id: "c-phone" }, data: { status: "completed", endedAt: new Date() } })
      // Once asked, a call is not given a second leave: it is being recorded.
      expect((await askStation("c-phone")).body).toEqual({ record: false })

      const now = new Date()
      expect(await transcribe(now)).toMatchObject({ transcribed: 1 })
      const transcription = (await admin.callLog.findUniqueOrThrow({ where: { id: "c-phone" }, select: { transcription: true } })).transcription!
      expect(transcription.split("\n").slice(0, 2)).toEqual(["Müştəri: Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?", "Operator: Salam, bir dəqiqə, sifarişinizi yoxlayıram."])
      // The recording played is the mix of the two sides.
      expect((await played("c-phone")).status).toBe(200)
      expect(await analyse(minutesOn(now, 2))).toMatchObject({ analysed: 1 })
    }, 60_000)

    it("records nothing the organization did not turn on, nothing but a person's own placed call, and nothing without the station's token", async () => {
      await recordingOn(false)
      await call("c-off")
      expect(await askStation("c-off")).toEqual({ status: 200, body: { record: false } })
      await recordingOn(true)
      await call("c-in", { direction: "inbound" })
      await call("c-ai", { callMode: "ai" })
      await call("c-over", { status: "completed", endedAt: new Date() })
      await call("c-old", { createdAt: new Date(Date.now() - 5 * 60 * 60_000) })
      for (const id of ["c-in", "c-ai", "c-over", "c-old"]) expect((await askStation(id)).body, id).toEqual({ record: false })
      // A call in the browser is the relay's to record: once it has tracks, the station is not given it.
      await call("c-browser")
      const { grant: relayGrant } = await joined("c-browser")
      expect((await part(relayGrant!, 0, Buffer.alloc(1600, 0xff))).status).toBe(200)
      expect((await askStation("c-browser")).body).toEqual({ record: false })

      await call("c-ok")
      expect((await askStation("c-ok", "x".repeat(48))).status).toBe(401)
      const { body: { grant } } = await askStation("c-ok")
      const body = Buffer.alloc(1600, 0xff)
      // Each poster on its own path with its own proof: the station's token does not open the relay's path, nor the
      // relay's secret the station's, and the token without a grant records nothing.
      expect((await stationPart(grant!, 0, body, { token: "x".repeat(48) })).status).toBe(401)
      expect((await part(grant!, 0, body, { secret: STATION_TOKEN })).status).toBe(401)
      expect((await stationPart("not-a-grant", 0, body)).status).toBe(403)
      expect((await admin.callTrackRecording.findMany({ select: { callLogId: true } })).map((entry) => entry.callLogId)).toEqual(["c-browser"])
      expect((await stationPart(grant!, 0, body)).status).toBe(200)
      expect((await admin.callTrackRecording.findMany({ select: { callLogId: true }, orderBy: { callLogId: "asc" } })).map((entry) => entry.callLogId)).toEqual(["c-browser", "c-ok"])
    })
  })

  describe("the parts as they arrive", () => {
    it("are taken in order, the same part twice changes nothing, and nothing lies on disk in the clear", async () => {
      await call("c-parts")
      const { grant } = await joined("c-parts")
      const loud = audio.encodeMulaw(Int16Array.from({ length: 8000 }, (_, index) => Math.round(Math.sin(index / 3) * 9000)))
      const body = Buffer.concat([loud, loud])

      // Part 1 before part 0 is not taken.
      expect((await part(grant!, 1, body)).status).toBe(409)
      expect((await part(grant!, 0, body)).status).toBe(200)
      expect((await part(grant!, 0, body)).status).toBe(200)
      expect((await part(grant!, 2, body)).status).toBe(409)
      // An odd body is not two tracks; a part past the hour is not taken.
      expect((await part(grant!, 1, body.subarray(1))).status).toBe(400)
      expect((await part(grant!, 99, body)).status).toBe(413)
      expect(await row("c-parts")).toMatchObject({ organizationId: SHOP, state: "receiving", parts: 1, seconds: 1, closedAt: null })

      expect((await part(grant!, 1, body, { last: true })).status).toBe(200)
      expect(await row("c-parts")).toMatchObject({ state: "received", parts: 2, seconds: 2, truncated: false })
      // The call is over: a late part is not appended to it, and its last part again is still «taken».
      expect((await part(grant!, 2, body)).status).toBe(409)
      expect((await part(grant!, 1, body, { last: true })).status).toBe(200)
      expect((await row("c-parts"))!.parts).toBe(2)

      const files = readdirSync(tracksFolder("c-parts")).sort()
      expect(files).toEqual(["0.part", "1.part"])
      for (const file of files) {
        const stored = readFileSync(path.join(tracksFolder("c-parts"), file))
        expect(stored.subarray(0, 4).toString("latin1")).toBe("LDFE")
        expect(stored.includes(loud.subarray(0, 64))).toBe(false)
      }
      // And it reads back as it was sent, each track whole.
      const read = await rls.runWithRlsBypass(() => store.readTracks(SHOP, "c-parts", 2))
      expect(read!.customer.equals(Buffer.concat([loud, loud]))).toBe(true)
      expect(read!.operator.equals(Buffer.concat([loud, loud]))).toBe(true)
    })

    it("the same first part posted twice at once makes one recording", async () => {
      await call("c-twice")
      const { grant } = await joined("c-twice")
      const body = Buffer.alloc(16_000, 0xff)
      const answers = await Promise.all([part(grant!, 0, body), part(grant!, 0, body), part(grant!, 0, body)])
      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200])
      expect(await admin.callTrackRecording.count()).toBe(1)
      expect(await row("c-twice")).toMatchObject({ parts: 1, seconds: 1 })
    })
  })

  describe("a recorded call becomes a conversation that can be read", () => {
    it("the recording a person plays, a transcript by who was on which track, the time of every line — and the tracks are gone", async () => {
      await call("c-order")
      await record("c-order", PHRASES, CALL_MS)
      const now = new Date()

      expect(await transcribe(now)).toEqual({ transcribed: 1, noSpeech: 0, failed: 0, unavailable: 0 })

      const stored = await admin.callLog.findUnique({ where: { id: "c-order" }, select: { transcription: true, recordingUrl: true } })
      // Who said a line is the track it was on — the operator's words over the customer's are still the operator's.
      expect(stored!.transcription!.split("\n")).toEqual([
        "Müştəri: Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?",
        "Operator: Salam, bir dəqiqə, sifarişinizi yoxlayıram.",
        "Müştəri: Mən artıq iki dəfə zəng etmişəm, heç kim kömək etmir.",
        "Operator: Bir dəqiqə, mən sizə deyirəm, sifariş yoldadır.",
        "Müştəri: Yolda olduğunu keçən dəfə də demişdiniz.",
        "Operator: Qulaq asın, kuryer bu gün çıxıb.",
        "Müştəri: Mənə dəqiq vaxt lazımdır, işdən icazə almalıyam.",
        "Operator: Dəqiq vaxtı kuryer özü deyəcək.",
        "Müştəri: Onda kuryerin nömrəsini verin, özüm zəng edim.",
        "Operator: Nömrəni verə bilmərəm, indi özüm soruşaram.",
        "Müştəri: Alo, məni eşidirsiniz?",
        "Operator: Bəli, kuryer sabah günortaya qədər çatdıracaq.",
      ])
      // One piece a phrase was recognised, and the spend is told once for the call: its seconds of speech.
      expect(heard.pieces).toBe(PHRASES.length)
      expect(heard.seconds).toHaveLength(1)
      expect(heard.seconds[0]).toBeGreaterThan(48)
      expect(heard.seconds[0]).toBeLessThan(56)

      const recording = await row("c-order")
      expect(recording).toMatchObject({ state: "transcribed", lastError: null, attempts: 1 })
      expect(recording!.transcribedAt).toEqual(now)
      const timings = recording!.turns as Array<[number, number, number]>
      expect(timings.map(([speaker]) => speaker)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
      timings.forEach(([, from, to], index) => {
        expect(Math.abs(from - PHRASES[index].from)).toBeLessThanOrEqual(80)
        expect(Math.abs(to - PHRASES[index].to)).toBeLessThanOrEqual(80)
      })
      // Measured from the tracks, not asked of anybody.
      expect(recording!.timed).toMatchObject({ version: 1, duration: 80_000, operatorInterruptions: 4, customerInterruptions: 0, longSilences: 1 })
      const timed = recording!.timed as { firstOperatorInterruptionAt: number; longestSilence: { from: number; ms: number }; customerTalk: number; operatorTalk: number }
      expect(Math.abs(timed.firstOperatorInterruptionAt - 13_500)).toBeLessThanOrEqual(80)
      expect(Math.abs(timed.longestSilence.from - 42_000)).toBeLessThanOrEqual(80)
      expect(Math.abs(timed.longestSilence.ms - 28_000)).toBeLessThanOrEqual(160)
      expect(Math.abs(timed.customerTalk - 23_000)).toBeLessThanOrEqual(500)
      expect(Math.abs(timed.operatorTalk - 26_000)).toBeLessThanOrEqual(500)

      // The two tracks are deleted; the mixed recording is kept as any call recording is — sealed.
      expect(existsSync(tracksFolder("c-order"))).toBe(false)
      expect(recording!.tracksDeletedAt).toEqual(now)
      expect(stored!.recordingUrl).toBe("station-recording:v1")
      const onDisk = readFileSync(path.join(recordings, SHOP, "c-order.wav"))
      expect(onDisk.subarray(0, 4).toString("latin1")).toBe("LDFE")

      // The manager plays it, from any moment of it; another organization does not.
      as("u-manager")
      const whole = await playback.GET(get("/api/v1/calls/c-order/recording"), params("c-order"))
      expect(whole.status).toBe(200)
      const wave = Buffer.from(await whole.arrayBuffer())
      expect(wave.length).toBe(58 + CALL_MS * 8)
      expect(wave.subarray(0, 4).toString("latin1")).toBe("RIFF")
      const middle = await playback.GET(get("/api/v1/calls/c-order/recording", { range: "bytes=320058-" }), params("c-order"))
      expect(middle.status).toBe(206)
      as("u-other")
      expect((await playback.GET(get("/api/v1/calls/c-order/recording"), params("c-order"))).status).toBe(404)

      // A second run has nothing to do, and pays for nothing.
      heard.pieces = 0
      expect(await transcribe(minutesOn(now, 5))).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 })
      expect(heard.pieces).toBe(0)
    }, 60_000)

    it("a call in which nobody spoke is said to be that, and costs nothing", async () => {
      await call("c-silent")
      await record("c-silent", [], 20_000)
      const now = new Date()
      expect(await transcribe(now)).toEqual({ transcribed: 0, noSpeech: 1, failed: 0, unavailable: 0 })
      expect(heard.pieces).toBe(0)
      expect(await row("c-silent")).toMatchObject({ state: "no_speech", turns: [] })
      expect((await admin.callLog.findUnique({ where: { id: "c-silent" } }))!.transcription).toBeNull()
      expect(existsSync(tracksFolder("c-silent"))).toBe(false)
      as("u-manager")
      const shown = await (await card.GET(get("/api/v1/conversation-insights/calls/c-silent"), params("c-silent"))).json()
      expect(shown.data).toMatchObject({ state: "no_speech", hasRecording: true, timings: null })
    })

    it("a recording whose parts stopped coming — the relay was restarted under the call — is taken as far as it got", async () => {
      await call("c-cut")
      const { grant } = await joined("c-cut")
      const tracks = tracksOf(PHRASES.slice(0, 2), 12_000)
      expect((await part(grant!, 0, Buffer.concat([audio.encodeMulaw(tracks.customer), audio.encodeMulaw(tracks.operator)]))).status).toBe(200)
      const now = new Date()
      // Parts may still be on their way.
      expect(await transcribe(minutesOn(now, 5))).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 })
      expect((await row("c-cut"))!.state).toBe("receiving")
      expect(await transcribe(minutesOn(now, 11))).toEqual({ transcribed: 1, noSpeech: 0, failed: 0, unavailable: 0 })
      expect((await admin.callLog.findUnique({ where: { id: "c-cut" } }))!.transcription!.split("\n")).toEqual([
        "Müştəri: Salam, sifarişim üç gündür gəlməyib, nə vaxt çatacaq?",
        "Operator: Salam, bir dəqiqə, sifarişinizi yoxlayıram.",
      ])
      // Nothing more is appended to a call that was closed.
      expect((await part(grant!, 1, Buffer.alloc(1600, 0xff))).status).toBe(409)
    })
  })

  describe("a job that pays for AI marks its failures", () => {
    it("a call whose words could not be made out is tried three times, a quarter of an hour apart, then left — and can still be played", async () => {
      await call("c-bad")
      await record("c-bad", PHRASES.slice(0, 4), 20_000)
      const now = new Date()
      const refused: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => ({
        model: "stub", heard() {},
        async hear() { heard.pieces += 1; throw new job.SpeechNotHeardError("http", 400) },
      })

      expect(await transcribe(now, refused)).toEqual({ transcribed: 0, noSpeech: 0, failed: 1, unavailable: 0 })
      expect(await row("c-bad")).toMatchObject({ state: "failed", attempts: 1, lastError: "pieces_not_heard", tracksDeletedAt: null })
      expect(existsSync(tracksFolder("c-bad"))).toBe(true)
      // Too soon: not asked again.
      heard.pieces = 0
      expect((await transcribe(minutesOn(now, 5), refused)).failed).toBe(0)
      expect(heard.pieces).toBe(0)
      expect((await transcribe(minutesOn(now, 16), refused)).failed).toBe(1)
      expect((await transcribe(minutesOn(now, 32), refused)).failed).toBe(1)
      expect((await row("c-bad"))!.attempts).toBe(3)
      heard.pieces = 0
      expect(await transcribe(minutesOn(now, 60), refused)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 })
      expect(heard.pieces).toBe(0)

      // The recording itself was kept on the first attempt; the card says what happened.
      as("u-manager")
      const shown = await (await card.GET(get("/api/v1/conversation-insights/calls/c-bad"), params("c-bad"))).json()
      expect(shown.data).toMatchObject({ state: "untranscribed", hasRecording: true, turns: [] })
      expect((await playback.GET(get("/api/v1/calls/c-bad/recording"), params("c-bad"))).status).toBe(200)
    })

    it("a provider that read nothing of a call, and an organization with no AI, cost no attempt — the call waits its quarter of an hour and the one behind it gets its turn", async () => {
      await call("c-older")
      await record("c-older", PHRASES.slice(0, 2), 12_000)
      await call("c-later")
      await record("c-later", PHRASES.slice(0, 2), 12_000)
      // The newer call is the one taken first.
      await admin.callTrackRecording.update({ where: { callLogId: "c-older" }, data: { lastPartAt: new Date(Date.now() - 60_000) } })
      const now = new Date()
      let asked = 0
      const down: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => ({
        model: "stub", heard(seconds) { heard.seconds.push(seconds) },
        async hear() { asked += 1; throw new job.SpeechNotHeardError("http", 503) },
      })
      const noAi: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => { throw new gateway.AiUnavailableError("budget_exceeded") }

      expect(await transcribe(now, down)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 1 })
      // Each piece was asked once more before the provider was called quiet; nothing was read, nothing paid.
      expect(asked).toBeGreaterThan(1)
      expect(heard.seconds.filter((seconds) => seconds > 0)).toEqual([])
      expect(await row("c-later")).toMatchObject({ state: "received", attempts: 0, lastError: "provider_silent" })
      expect(await row("c-older")).toMatchObject({ state: "received", attempts: 0, lastError: null })
      expect(existsSync(tracksFolder("c-later"))).toBe(true)

      // An organization with no AI this month is passed over before a track is read.
      expect(await transcribe(minutesOn(now, 2), noAi)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 1 })
      expect(await row("c-older")).toMatchObject({ state: "received", attempts: 0, lastError: null })

      // Five minutes on the provider is back: the call it did not read is still waiting, the one behind it is read.
      expect(await transcribe(minutesOn(now, 5))).toEqual({ transcribed: 1, noSpeech: 0, failed: 0, unavailable: 0 })
      expect((await row("c-older"))!.state).toBe("transcribed")
      expect((await row("c-later"))!.state).toBe("received")
      expect(await transcribe(minutesOn(now, 16))).toEqual({ transcribed: 1, noSpeech: 0, failed: 0, unavailable: 0 })
      expect(await row("c-later")).toMatchObject({ state: "transcribed", attempts: 1, lastError: null })
    })

    it("a provider that went quiet part of the way through a call was paid for the part before: that is an attempt, and there are three", async () => {
      // Reviewed 2026-12-20: with no mark the next tick began the call again from its first piece — and paid
      // for the same pieces every five minutes until the tracks were deleted a week later.
      await call("c-part")
      await record("c-part", PHRASES, CALL_MS)
      const now = new Date()
      const quietAfterTwo: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => {
        let read = 0
        return {
          model: "stub", heard(seconds) { heard.seconds.push(seconds) },
          async hear() {
            heard.pieces += 1
            if (read >= 2) throw new job.SpeechNotHeardError("http", 429)
            read += 1
            return "Salam."
          },
        }
      }
      const paid = () => heard.seconds.filter((seconds) => seconds > 0).length

      expect(await transcribe(now, quietAfterTwo)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 1 })
      expect(paid()).toBe(1)
      expect(await row("c-part")).toMatchObject({ state: "failed", attempts: 1, lastError: "provider_silent", tracksDeletedAt: null })
      expect((await admin.callLog.findUnique({ where: { id: "c-part" } }))!.transcription).toBeNull()

      // The next tick, and the one after: the call is not begun again, and nothing more is paid.
      heard.pieces = 0
      for (const minutes of [5, 10]) expect(await transcribe(minutesOn(now, minutes), quietAfterTwo)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 })
      expect([heard.pieces, paid()]).toEqual([0, 1])

      // A quarter of an hour apart, twice more; then it is left, whatever the provider does.
      await transcribe(minutesOn(now, 16), quietAfterTwo)
      await transcribe(minutesOn(now, 32), quietAfterTwo)
      expect([paid(), (await row("c-part"))!.attempts]).toEqual([3, 3])
      heard.pieces = 0
      for (const minutes of [48, 64, 24 * 60]) await transcribe(minutesOn(now, minutes), quietAfterTwo)
      expect([heard.pieces, paid()]).toEqual([0, 3])

      // The recording was never waiting for the words.
      expect((await played("c-part")).status).toBe(200)
      const shown = await (await card.GET(get("/api/v1/conversation-insights/calls/c-part"), params("c-part"))).json()
      expect(shown.data).toMatchObject({ state: "untranscribed", hasRecording: true })
    })

    it("the recording does not wait for an AI: with none to use, every waiting call can still be played", async () => {
      // The switch says «record and analyse». A month's limit that is spent stops the analysis, not the recording.
      for (const id of ["c-one", "c-two", "c-three"]) {
        await call(id)
        await record(id, PHRASES.slice(0, 2), 12_000)
      }
      const noAi: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => { throw new gateway.AiUnavailableError("budget_exceeded") }
      expect(await transcribe(new Date(), noAi)).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 1 })
      for (const id of ["c-one", "c-two", "c-three"]) {
        expect(await row(id)).toMatchObject({ state: "received", attempts: 0 })
        const { status, bytes } = await played(id)
        expect(status).toBe(200)
        // Twelve seconds of telephone audio and its header: both voices are in it.
        expect(bytes).toBe(12 * RATE + 58)
      }
    })

    it("tracks whose week ran out under a call still waiting take nothing with them: the recording stays as it was", async () => {
      // Reviewed 2026-12-20: a one-part call whose tracks had been deleted read as two EMPTY tracks, and the
      // run wrote an empty recording over the real one and called the call «nobody spoke».
      await call("c-week")
      await record("c-week", PHRASES.slice(0, 2), 12_000)
      const noAi: import("@/lib/calls/track-transcription").SpeechHearingFor = async () => { throw new gateway.AiUnavailableError("budget_exceeded") }
      const now = new Date()
      await transcribe(now, noAi)
      const before = await played("c-week")
      expect(before).toEqual({ status: 200, bytes: 12 * RATE + 58 })

      const old = new Date(now.getTime() - 8 * 86_400_000)
      utimesSync(tracksFolder("c-week"), old, old)
      await transcribe(minutesOn(now, 5), noAi)
      expect(existsSync(tracksFolder("c-week"))).toBe(false)
      // Said at once, AI or no AI: the card does not go on promising words that cannot come.
      expect(await row("c-week")).toMatchObject({ state: "failed", attempts: 3, lastError: "tracks_expired" })
      expect((await row("c-week"))!.tracksDeletedAt).not.toBeNull()

      // The AI is back, and there is nothing left to read — or to pay for.
      expect(await transcribe(minutesOn(now, 10))).toEqual({ transcribed: 0, noSpeech: 0, failed: 0, unavailable: 0 })
      expect(heard.pieces).toBe(0)
      expect(await played("c-week")).toEqual(before)
      const shown = await (await card.GET(get("/api/v1/conversation-insights/calls/c-week"), params("c-week"))).json()
      expect(shown.data).toMatchObject({ state: "untranscribed", hasRecording: true })
    })

    it("a call that ended exactly on a part's edge has an empty last part, and reads whole", async () => {
      await call("c-edge")
      const { grant } = await joined("c-edge")
      const tracks = tracksOf(PHRASES.slice(0, 2), 12_000)
      expect((await part(grant!, 0, Buffer.concat([audio.encodeMulaw(tracks.customer), audio.encodeMulaw(tracks.operator)]))).status).toBe(200)
      expect((await part(grant!, 1, Buffer.alloc(0), { last: true })).status).toBe(200)
      await admin.callLog.update({ where: { id: "c-edge" }, data: { status: "completed", endedAt: new Date() } })
      // Every part that was taken has its file: a file that is missing can then only mean the tracks are gone.
      expect(existsSync(path.join(tracksFolder("c-edge"), "1.part"))).toBe(true)
      expect(await transcribe(new Date())).toEqual({ transcribed: 1, noSpeech: 0, failed: 0, unavailable: 0 })
      expect((await admin.callLog.findUnique({ where: { id: "c-edge" } }))!.transcription!.split("\n")).toHaveLength(2)
    })

    it("a recording with a part missing from disk is not guessed at", async () => {
      await call("c-hole")
      await record("c-hole", PHRASES.slice(0, 2), 12_000, 4000)
      rmSync(path.join(tracksFolder("c-hole"), "1.part"))
      expect(await transcribe(new Date())).toEqual({ transcribed: 0, noSpeech: 0, failed: 1, unavailable: 0 })
      expect(await row("c-hole")).toMatchObject({ state: "failed", attempts: 3, lastError: "tracks_missing" })
      expect((await admin.callLog.findUnique({ where: { id: "c-hole" } }))!.transcription).toBeNull()
    })

    it("two runs started together transcribe a call once", async () => {
      await call("c-once")
      await record("c-once", PHRASES.slice(0, 2), 12_000)
      // The tick's own lease is what keeps two processes off the same recording.
      const now = new Date()
      await Promise.all([
        rls.runWithRlsBypass(() => tracksTick.callTracksTick(now)),
        rls.runWithRlsBypass(() => tracksTick.callTracksTick(now)),
      ])
      expect(heard.pieces).toBe(2)
      expect(heard.seconds).toHaveLength(1)
      expect(await row("c-once")).toMatchObject({ state: "transcribed", attempts: 1 })
    })

    it("track folders nobody will read again are deleted after a week, and no sooner", async () => {
      await call("c-kept")
      await record("c-kept", PHRASES.slice(0, 2), 12_000)
      const folder = tracksFolder("c-kept")
      const now = Date.now()
      expect(await store.purgeAbandonedTracks(now + 6 * 86_400_000)).toEqual({ deleted: 0, calls: [] })
      expect(existsSync(folder)).toBe(true)
      const old = new Date(now - 8 * 86_400_000)
      utimesSync(folder, old, old)
      expect(await store.purgeAbandonedTracks(now)).toEqual({ deleted: 1, calls: ["c-kept"] })
      expect(existsSync(folder)).toBe(false)
    })
  })

  describe("the conversation analysis takes the call", () => {
    it("with what only two tracks can say — the operator spoke over the customer, nobody spoke for half a minute — and the card shows when", async () => {
      await call("c-order")
      await record("c-order", PHRASES, CALL_MS)
      // A person's call that was not recorded, with a transcript somebody typed in: still left alone.
      await call("c-typed", { status: "completed", transcription: "Müştəri: Salam, mənə məlumat lazımdır, iş saatlarınız necədir?\nOperator: Hər gün doqquzdan altıya.\nMüştəri: Aydındır, çox sağ olun, sabah gələcəm." })
      const now = new Date()
      await transcribe(now)

      expect(await analyse(minutesOn(now, 2))).toEqual({ analysed: 1, notEnough: 0, failed: 0, unavailable: 0 })
      expect(model.asked).toHaveLength(1)
      expect(model.asked[0].map((turn) => turn.speaker)).toEqual(["customer", "operator", "customer", "operator", "customer", "operator", "customer", "operator", "customer", "operator", "customer", "operator"])
      expect(await admin.callQuality.findUnique({ where: { callLogId: "c-typed" } })).toBeNull()

      const signals = await admin.callQualitySignal.findMany({ where: { callLogId: "c-order" }, orderBy: { kind: "asc" } })
      expect(signals.map((signal) => [signal.kind, signal.area, signal.severity, signal.quote, signal.turnIndex])).toEqual([
        ["long_silence", "operator", "info", null, 9],
        ["operator_interrupts", "operator", "warning", null, 3],
      ])

      as("u-manager")
      const shown = (await (await card.GET(get("/api/v1/conversation-insights/calls/c-order"), params("c-order"))).json()).data
      expect(shown).toMatchObject({ state: "analysed", callMode: "human", operator: "Aysel", hasRecording: true })
      expect(shown.timings).toHaveLength(12)
      expect(Math.abs(shown.timings[3][0] - 13_500)).toBeLessThanOrEqual(80)
      expect(shown.result.timed).toMatchObject({ operatorInterruptions: 4, longSilences: 1 })
      const interrupts = shown.signals.find((signal: { kind: string }) => signal.kind === "operator_interrupts")
      expect(interrupts.measure.value).toBe(4)
      expect(Math.abs(interrupts.measure.atMs - 13_500)).toBeLessThanOrEqual(80)
      expect(shown.signals.find((signal: { kind: string }) => signal.kind === "long_silence").measure.value).toBe(28)

      // The queue: the call is there for the operator's conduct, with its number instead of a quote.
      const queue = (await (await board.GET(get("/api/v1/conversation-insights/quality?days=7&filter=operator"))).json()).data
      expect(queue.tiles).toMatchObject({ readable: 1, analysed: 1, attention: 1, operatorConduct: 1 })
      expect(queue.calls.map((entry: { id: string }) => entry.id)).toEqual(["c-order"])
      expect(queue.calls[0].signals[0]).toMatchObject({ kind: "operator_interrupts", quote: null, measure: { value: 4 } })

      // «Bütün zənglər» lists it too — a call with no signal at all could not be opened otherwise — and not the typed one.
      const listed = async () => ((await (await allCalls.GET(get("/api/v1/conversation-insights?days=7"))).json()).calls as Array<{ id: string }>).map((entry) => entry.id)
      expect(await listed()).toEqual(["c-order"])

      // Her own call: the salesperson sees it. Another organization sees nothing of it.
      as("u-sales")
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-order"), params("c-order"))).status).toBe(200)
      expect(await listed()).toEqual(["c-order"])
      as("u-other")
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-order"), params("c-order"))).status).toBe(404)
      expect(await listed()).toEqual([])
    }, 60_000)

    it("a call still on its way to being text says so, instead of «not covered»", async () => {
      await call("c-coming")
      const { grant } = await joined("c-coming")
      await part(grant!, 0, Buffer.alloc(16_000, 0xff))
      as("u-manager")
      const shown = (await (await card.GET(get("/api/v1/conversation-insights/calls/c-coming"), params("c-coming"))).json()).data
      expect(shown).toMatchObject({ state: "transcribing", hasRecording: false, turns: [], timings: null })
    })
  })

  describe("who hears an employee's recorded call", () => {
    const WORDS = /sifarişim|kuryer|Yolda olduğunu/
    const SUMMARY = "Sifariş gecikir, müştəri narazıdır"
    const NOTE = "Sabah yenidən zəng etməli"
    type Line = { id: string; subtitle?: string }

    const journalRow = async (id: string) => (await (await journal.GET(get(`/api/v1/calls?id=${id}&limit=1`))).json()).data?.[0]
    const heard = async (id: string) => (await playback.GET(get(`/api/v1/calls/${id}/recording`), params(id))).status
    const contactLine = async (id: string): Promise<Line | undefined> => {
      const items = (await (await contactTimeline.GET(get("/api/v1/contacts/ct-buyer/timeline"), params("ct-buyer"))).json()).data.items as Array<{ id: string; text: string | null }>
      const line = items.find((item) => item.id === `call:${id}`)
      return line && { id: line.id, subtitle: line.text ?? undefined }
    }
    const leadLine = async (id: string): Promise<Line | undefined> => {
      const items = (await (await leadTimeline.GET(get("/api/v1/leads/ld-buyer/timeline"), params("ld-buyer"))).json()).data.items as Array<{ id: string; text: string | null }>
      const line = items.find((item) => item.id === `call:${id}`)
      return line && { id: line.id, subtitle: line.text ?? undefined }
    }
    const summarised = async () =>
      ((await (await leadSummaries.GET(get("/api/v1/leads/ld-buyer/call-insights"), params("ld-buyer"))).json()).data.calls as Array<{ id: string }>).map((entry) => entry.id).sort()
    const inThread = async (userId: keyof typeof PEOPLE, id: string) => {
      const history = await rls.runWithTenant(SHOP, () => thread.loadThreadHistory({
        organizationId: SHOP, contactId: "ct-buyer", hiddenChannelIds: new Set(), role: PEOPLE[userId].role, userId,
      }))
      return ((history?.callLogs ?? []) as Array<Record<string, unknown>>).find((entry) => entry.id === id)
    }

    it("the team's lead and that employee — a colleague sees that the call was and what was noted, never what was said", async () => {
      await admin.contact.upsert({ where: { id: "ct-buyer" }, update: {}, create: { id: "ct-buyer", organizationId: SHOP, fullName: "Alıcı" } })
      // The lead has since been handed to a colleague: its card is hers now, the call on it was Aysel's.
      await admin.lead.upsert({ where: { id: "ld-buyer" }, update: {}, create: { id: "ld-buyer", organizationId: SHOP, contactName: "Alıcı", assignedTo: "u-colleague" } })
      await call("c-staff", { contactId: "ct-buyer", leadId: "ld-buyer" })
      await record("c-staff", PHRASES, CALL_MS)
      const now = new Date()
      await transcribe(now)
      // What the older analysis leaves on a call: a summary written from its words.
      const insights = { version: 1, sentiment: "negative", summary: SUMMARY, topics: ["çatdırılma"], actionItems: [], competitorMentions: [], coachingHints: [] }
      await admin.callLog.update({ where: { id: "c-staff" }, data: { insights, insightsAt: now } })
      // The same employee's call that CRM did not record this way, with what a provider and a person left on it.
      await call("c-plain", {
        contactId: "ct-buyer", leadId: "ld-buyer", status: "completed", recordingUrl: "https://provider.example/plain.mp3",
        transcription: "Müştəri: Qiymət neçədir?", insights: { ...insights, summary: "Qiymət soruşdu" }, insightsAt: now,
      })

      // ---- A colleague: the call is in her lists, its words are not. ----
      as("u-colleague")
      const closed = await journalRow("c-staff")
      expect(closed).toMatchObject({
        id: "c-staff", hasRecording: false, recordingPlaybackUrl: null, transcription: null, insights: null, insightsAt: null,
        keptForLeadAndOperator: true, direction: "outbound", duration: 80,
      })
      expect(JSON.stringify(closed)).not.toMatch(WORDS)
      expect(JSON.stringify(closed)).not.toContain(SUMMARY)
      expect(await heard("c-staff")).toBe(403)
      // With nothing noted about it, the lines of the timelines say only that it was.
      expect(await contactLine("c-staff")).toMatchObject({ id: "call:c-staff" })
      expect((await contactLine("c-staff"))!.subtitle).toBeUndefined()
      expect((await leadLine("c-staff"))!.subtitle).toBeUndefined()
      expect(await summarised()).toEqual(["c-plain"])
      const threaded = await inThread("u-colleague", "c-staff")
      expect(threaded).toMatchObject({ hasRecording: false, recordingPlaybackUrl: null, transcription: null, keptForLeadAndOperator: true })
      expect(JSON.stringify(threaded)).not.toMatch(WORDS)
      // What a person noted about the call is not the call's words: it stays.
      await admin.callLog.update({ where: { id: "c-staff" }, data: { notes: NOTE } })
      expect((await journalRow("c-staff")).notes).toBe(NOTE)
      expect((await contactLine("c-staff"))!.subtitle).toBe(NOTE)
      expect((await leadLine("c-staff"))!.subtitle).toBe(NOTE)
      // The call that was not recorded this way is to her what it always was.
      expect(await journalRow("c-plain")).toMatchObject({ hasRecording: true, transcription: "Müştəri: Qiymət neçədir?", keptForLeadAndOperator: false })
      expect((await leadLine("c-plain"))!.subtitle).toBe("Qiymət soruşdu")

      // ---- The employee who was on the call, and the team's lead: all of it. ----
      for (const who of ["u-sales", "u-manager"] as const) {
        as(who)
        const open = await journalRow("c-staff")
        expect(open).toMatchObject({ hasRecording: true, recordingPlaybackUrl: "/api/v1/calls/c-staff/recording", keptForLeadAndOperator: false })
        expect(open.transcription).toMatch(WORDS)
        expect(open.insights).toMatchObject({ summary: SUMMARY })
        expect(await heard("c-staff")).toBe(200)
        expect(await inThread(who, "c-staff")).toMatchObject({ hasRecording: true, keptForLeadAndOperator: false })
      }
      // The lead's card (the lead is not Aysel's any more, so here it is the team's lead who reads it).
      as("u-manager")
      expect(await summarised()).toEqual(["c-plain", "c-staff"])
      // A person's note comes first in either history; with none the line reads from the call's words — for those who may read them.
      expect((await leadLine("c-staff"))!.subtitle).toBe(NOTE)
      await admin.callLog.update({ where: { id: "c-staff" }, data: { notes: null } })
      expect((await leadLine("c-staff"))!.subtitle).toBe(SUMMARY)
      as("u-sales")
      // The contact's history says it as the lead's does: the summary, not the first words of the talk.
      expect((await contactLine("c-staff"))!.subtitle).toBe(SUMMARY)

      // ---- Kept as an example for the team: heard by everyone who has the section, as before. ----
      expect(await analyse(minutesOn(now, 2))).toMatchObject({ analysed: 1 })
      as("u-manager")
      expect((await card.POST(json("/api/v1/conversation-insights/calls/c-staff", { example: true }), params("c-staff"))).status).toBe(200)
      as("u-colleague")
      expect(await heard("c-staff")).toBe(200)
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-staff"), params("c-staff"))).status).toBe(200)
      // No longer an example — closed again.
      as("u-manager")
      expect((await card.POST(json("/api/v1/conversation-insights/calls/c-staff", { example: false }), params("c-staff"))).status).toBe(200)
      as("u-colleague")
      expect(await heard("c-staff")).toBe(403)
      expect((await card.GET(get("/api/v1/conversation-insights/calls/c-staff"), params("c-staff"))).status).toBe(404)

      // Another organization: the call does not exist.
      as("u-other")
      expect(await journalRow("c-staff")).toBeUndefined()
      expect(await heard("c-staff")).toBe(404)
    }, 60_000)
  })

  describe("the table under the tenant policy", () => {
    it("keeps to its organization for the application's role, and refuses what nobody wrote", async () => {
      await call("c-rls")
      await record("c-rls", PHRASES.slice(0, 2), 12_000)
      // Another tenant: nothing. Its own: the row.
      expect(await rls.runWithTenant(OTHER, () => app.callTrackRecording.count())).toBe(0)
      expect(await rls.runWithTenant(SHOP, () => app.callTrackRecording.count())).toBe(1)
      await expect(rls.runWithTenant(OTHER, () => app.callTrackRecording.create({ data: { organizationId: SHOP, callLogId: "c-rls-2" } }))).rejects.toThrow()

      const id = (await row("c-rls"))!.id
      await expect(admin.callTrackRecording.update({ where: { id }, data: { state: "listened" } })).rejects.toThrow(/call_track_recordings_state_check/)
      // «Transcribed» with nothing to show for it.
      await expect(admin.callTrackRecording.update({ where: { id }, data: { state: "transcribed" } })).rejects.toThrow(/call_track_recordings_transcribed_check/)
      await expect(admin.callTrackRecording.update({ where: { id }, data: { parts: -1 } })).rejects.toThrow(/call_track_recordings_counts_check/)
      // The recording goes with its call.
      await admin.callLog.delete({ where: { id: "c-rls" } })
      expect(await admin.callTrackRecording.count()).toBe(0)
    })
  })
})

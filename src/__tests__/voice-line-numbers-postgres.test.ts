/**
 * Number -> organization on a real Postgres under the application's own role:
 * the PBX callbacks find a call's organization by the number dialled (first
 * event) or by the call (every later one), a number nobody holds stays with
 * the installation default, and the operator's screen refuses a number
 * another organization holds.
 *
 * Stood in for: the session cookie (a superadmin). Everything else is real —
 * the resolver, the admin route, the table's FORCE row-level security.
 *
 * Set VOICE_LINE_NUMBERS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55514:5432 postgres:16
 *   VOICE_LINE_NUMBERS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55514/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy, where VOICE_LINE_NUMBERS_DB_GATE=required makes a missing URL a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Prisma, PrismaClient } from "@prisma/client"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.VOICE_LINE_NUMBERS_TEST_DATABASE_URL
if (!adminUrl && process.env.VOICE_LINE_NUMBERS_DB_GATE === "required") {
  throw new Error("VOICE_LINE_NUMBERS_TEST_DATABASE_URL is required by the voice line numbers database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.VOICE_LINE_NUMBERS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `voice_numbers_${process.pid}`
  const role = `voice_numbers_app_${process.pid}`
  const password = `pw${process.pid}x${Date.now()}`
  const adminScratch = new URL(admin)
  adminScratch.pathname = `/${name}`
  const app = new URL(adminScratch)
  app.username = role
  app.password = password
  process.env.DATABASE_URL = app.toString()
  process.env.VOICE_AGENT_ORGANIZATION_ID = "org-default"
  return { name, role, password, adminScratch: adminScratch.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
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
  const file = path.join(mkdtempSync(path.join(tmpdir(), "voice-numbers-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
/** `db push` builds neither the CHECK nor the policy: both come from the migration. */
function migrationGuards(): string {
  const migration = readFileSync(path.join(ROOT, "prisma/migrations/20261105093000_voice_line_numbers/migration.sql"), "utf8")
  const check = /CONSTRAINT "voice_line_numbers_e164_check" CHECK (\(.*\))/.exec(migration)
  if (!check) throw new Error("voice line number CHECK not found in the migration")
  const callers = readFileSync(path.join(ROOT, "prisma/migrations/20270213090000_voice_line_callers/migration.sql"), "utf8")
  const callerCheck = /CONSTRAINT "voice_line_callers_callerE164_check" CHECK (\(.*\))/.exec(callers)
  if (!callerCheck) throw new Error("voice line caller CHECK not found in the migration")
  return `ALTER TABLE "voice_line_numbers" ADD CONSTRAINT "voice_line_numbers_e164_check" CHECK ${check[1]};\n` +
    migration.slice(migration.indexOf(`ALTER TABLE "voice_line_numbers" ENABLE ROW LEVEL SECURITY`)) +
    `\nALTER TABLE "voice_line_callers" ADD CONSTRAINT "voice_line_callers_callerE164_check" CHECK ${callerCheck[1]};\n` +
    callers.slice(callers.indexOf(`ALTER TABLE "voice_line_callers" ENABLE ROW LEVEL SECURITY`))
}

const STATION_TOKEN = "s".repeat(48)
const json = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method, headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Test)" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

describe.skipIf(!scratch)("phone numbers to organizations on a real Postgres", () => {
  let admin!: PrismaClient
  let app!: typeof import("@/lib/prisma").prisma
  let lines!: typeof import("@/lib/voip/line-numbers")
  let route!: typeof import("@/app/api/v1/admin/tenants/[id]/voice-numbers/route")
  let callers!: typeof import("@/app/api/v1/admin/tenants/[id]/voice-callers/route")
  let lifecycle!: typeof import("@/app/api/internal/asterisk/call-lifecycle/route")
  let voipConfig!: typeof import("@/app/api/v1/voip/config/route")
  let continuation!: typeof import("@/app/api/internal/voice-agent/call-continuation/route")

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    sql(scratch!.adminScratch, migrationGuards())
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminScratch })
    await admin.organization.createMany({ data: [
      { id: "org-default", name: "LeadDrive Inc.", slug: "leaddrive" },
      { id: "org-zeytun", name: "Zeytun Pharma", slug: "zeytun" },
      { id: "org-clinic", name: "Clinic", slug: "clinic", plan: "enterprise", addons: ["voip"], modules: { voip: true } },
    ] })
    await admin.user.create({ data: { id: "user-root", organizationId: "org-default", email: "root@leaddrive.test", name: "Root", passwordHash: "-", role: "superadmin" } })
    await admin.channelConfig.create({ data: { id: "voip-zeytun", organizationId: "org-zeytun", channelType: "voip", configName: "Zeytun line", settings: {} } })
    app = (await import("@/lib/prisma")).prisma
    lines = await import("@/lib/voip/line-numbers")
    route = await import("@/app/api/v1/admin/tenants/[id]/voice-numbers/route")
    callers = await import("@/app/api/v1/admin/tenants/[id]/voice-callers/route")
    process.env.FANUM_VOICE_RUNTIME_TOKEN = STATION_TOKEN
    lifecycle = await import("@/app/api/internal/asterisk/call-lifecycle/route")
    voipConfig = await import("@/app/api/v1/voip/config/route")
    continuation = await import("@/app/api/internal/voice-agent/call-continuation/route")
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
    await admin.voiceLineNumber.deleteMany({})
    await admin.channelConfig.deleteMany({ where: { organizationId: { in: ["org-clinic"] } } })
    await admin.callEvent.deleteMany({})
    await admin.callLog.deleteMany({})
    session.current = { user: { id: "user-root", organizationId: "org-default", role: "superadmin", email: "root@leaddrive.test", name: "Root" } }
  })

  const params = (id: string) => ({ params: Promise.resolve({ id }) })

  it("assigns a number written any common way, and refuses it to a second organization", async () => {
    const added = await route.POST(json("POST", "/api/v1/admin/tenants/org-zeytun/voice-numbers",
      { number: "012 555 30 65", label: "Sifarişlər", channelConfigId: "voip-zeytun" }), params("org-zeytun"))
    expect(added.status).toBe(201)
    expect((await added.json()).data.numbers).toMatchObject([{ e164: "+994125553065", label: "Sifarişlər", channelConfigId: "voip-zeytun" }])
    const taken = await route.POST(json("POST", "/api/v1/admin/tenants/org-clinic/voice-numbers", { number: "+994125553065" }), params("org-clinic"))
    expect(taken.status).toBe(409)
    expect(await taken.json()).toEqual({ error: "number_taken", holder: "Zeytun Pharma" })
    // Another organization's channel is not the line's channel.
    const wrongChannel = await route.POST(json("POST", "/api/v1/admin/tenants/org-clinic/voice-numbers",
      { number: "+994125550000", channelConfigId: "voip-zeytun" }), params("org-clinic"))
    expect(wrongChannel.status).toBe(400)
    session.current = { user: { id: "user-root", organizationId: "org-zeytun", role: "admin", email: "a@zeytun.test", name: "A" } }
    expect((await route.POST(json("POST", "/api/v1/admin/tenants/org-zeytun/voice-numbers", { number: "+994125551111" }), params("org-zeytun"))).status).toBe(403)
  })

  it("finds the organization by the number dialled, then by the call, and keeps the default for anything else", async () => {
    await admin.voiceLineNumber.create({ data: { organizationId: "org-zeytun", e164: "+994125553065", channelConfigId: "voip-zeytun" } })
    expect(await lines.voiceOrganizationFor({ callId: "11111111-1111-4111-8111-111111111111", dialled: "994125553065" }))
      .toEqual({ organizationId: "org-zeytun", channelConfigId: "voip-zeytun" })
    // The station's old label instead of a number: the installation default.
    expect(await lines.voiceOrganizationFor({ dialled: "fanum-inbound-browser" })).toEqual({ organizationId: "org-default", channelConfigId: null })
    expect(await lines.voiceOrganizationFor({ dialled: "+994125550000" })).toEqual({ organizationId: "org-default", channelConfigId: null })
    // Once the call exists, it decides — whatever number a later event names.
    await admin.callLog.create({ data: { organizationId: "org-zeytun", provider: "asterisk", providerCallId: "22222222-2222-4222-8222-222222222222",
      direction: "inbound", fromNumber: "+994552223344", toNumber: "+994125553065" } })
    expect(await lines.voiceOrganizationFor({ callId: "22222222-2222-4222-8222-222222222222" })).toEqual({ organizationId: "org-zeytun", channelConfigId: null })
    // One id in two organizations is not trusted to either.
    await admin.callLog.create({ data: { organizationId: "org-clinic", provider: "asterisk", providerCallId: "22222222-2222-4222-8222-222222222222",
      direction: "inbound", fromNumber: "+994552223344", toNumber: "x" } })
    expect(await lines.callOrganization("22222222-2222-4222-8222-222222222222")).toBeNull()
  })

  it("keeps the table to its organization for the application's role, and refuses a malformed number in the database", async () => {
    await admin.voiceLineNumber.create({ data: { organizationId: "org-zeytun", e164: "+994125553065" } })
    const { runWithTenant } = await import("@/lib/rls-context")
    // Another organization's context sees none of it; its own sees its row.
    expect(await runWithTenant("org-clinic", () => app.voiceLineNumber.count())).toBe(0)
    expect(await runWithTenant("org-zeytun", () => app.voiceLineNumber.count())).toBe(1)
    await expect(admin.voiceLineNumber.create({ data: { organizationId: "org-clinic", e164: "0125553065" } })).rejects.toThrow()
  })

  // Owner, 2026-12-14: «главное чтоб оно работало при каждом изменении». The page's own save, then the request
  // the station makes when the call connects: nothing between them may hold an older text.
  describe("what the AI says first", () => {
    const save = async (texts: Record<string, string>) => {
      session.current = { user: { id: "user-clinic", organizationId: "org-clinic", role: "admin", email: "a@clinic.test", name: "A" } }
      const response = await voipConfig.PUT(json("PUT", "/api/v1/voip/config", { id: "voip-clinic", configName: "Line", isActive: true, settings: {
        provider: "asterisk", voiceAgentEnabled: true, voiceAgentPrompt: "Qaydalar", inboundAnswerMode: "ai", manualLeadAiCallsEnabled: true,
        voiceAgentMode: "both", ...texts } }), undefined as never)
      expect([response.status, await response.clone().json()]).toMatchObject([200, { success: true }])
    }
    const connects = async (callId: string) => {
      const response = await continuation.GET(new NextRequest(`http://localhost:3000/api/internal/voice-agent/call-continuation?callId=${callId}&caps=demo-v1`,
        { headers: { authorization: `Bearer ${STATION_TOKEN}` } }))
      return (await response.json()).opening as string | undefined
    }
    const call = (providerCallId: string, direction: "inbound" | "outbound", organizationId = "org-clinic", channelConfigId = "voip-clinic") =>
      admin.callLog.create({ data: { organizationId, channelConfigId, provider: "asterisk", providerCallId, direction, callMode: "ai",
        fromNumber: "+994552223344", toNumber: "+994125553065" } })

    it("is the saved text on the very next call, every time it is changed, incoming and outgoing", async () => {
      const { DEFAULT_INBOUND_GREETING, DEFAULT_OUTBOUND_GREETING } = await import("@/lib/voip/inbound-answer")
      await admin.channelConfig.create({ data: { id: "voip-clinic", organizationId: "org-clinic", channelType: "voip", configName: "Line", isActive: true, settings: { provider: "asterisk" } } })
      const id = (n: number) => `66666666-6666-4666-8666-66666666666${n}`
      let n = 0
      for (const [incoming, outgoing] of [["Salam, klinikadır!", "Salam, klinikadan zəng edirəm."], ["Xoş gördük!", "Salam, qəbulunuzla bağlı zəng edirəm."], ["", ""]]) {
        await save({ voiceAgentInboundGreeting: incoming, voiceAgentOutboundGreeting: outgoing })
        await call(id(n), "inbound"); await call(id(n + 1), "outbound")
        expect(await connects(id(n))).toBe(incoming || DEFAULT_INBOUND_GREETING)
        expect(await connects(id(n + 1))).toBe(outgoing || DEFAULT_OUTBOUND_GREETING)
        n += 2
      }
      // A page opened before the field existed saves without it, and the stored words stay.
      await save({ voiceAgentOutboundGreeting: "Salam, yeni mətn!" })
      await save({ voiceAgentInboundGreeting: "Xoş gördük!" })
      expect(await connects(id(1))).toBe("Salam, yeni mətn!")
      // Another organization's call hears none of it.
      await call("77777777-7777-4777-8777-777777777777", "outbound", "org-zeytun", "voip-zeytun")
      expect(await connects("77777777-7777-4777-8777-777777777777")).toBe(DEFAULT_OUTBOUND_GREETING)
    })
  })

  // Owner, 2026-12-13: «на номер, который в зейтун, также попадал в тенант biznesdoktoru» — from chosen phones.
  describe("a phone on another client's number", () => {
    const LINE = "+994125553065", DEMO_PHONE = "+994552223344", PHARMACY = "+994501112233"
    const addCaller = (body: unknown, org = "org-clinic") =>
      callers.POST(json("POST", `/api/v1/admin/tenants/${org}/voice-callers`, body), params(org))
    /** The station's own first event of an inbound call, through the real route. */
    const ring = async (callId: string, fromNumber: string) => {
      const occurredAt = new Date().toISOString()
      const response = await lifecycle.POST(new NextRequest("http://localhost:3000/api/internal/asterisk/call-lifecycle", { method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${STATION_TOKEN}` },
        body: JSON.stringify({ callId, eventId: callId.replace(/^.{8}/u, "eeeeeeee"), state: "ringing", occurredAt, fromNumber, toNumber: "994125553065" }) }))
      expect([response.status, await response.clone().json()]).toMatchObject([200, { success: true }])
      return (await admin.callLog.findMany({ where: { providerCallId: callId }, select: { organizationId: true } })).map((row) => row.organizationId)
    }
    beforeEach(async () => {
      await admin.voiceLineNumber.create({ data: { organizationId: "org-zeytun", e164: LINE, channelConfigId: "voip-zeytun" } })
    })

    it("takes the listed phone's calls and leaves every other caller with the number's holder", async () => {
      await admin.channelConfig.create({ data: { id: "voip-clinic", organizationId: "org-clinic", channelType: "voip", configName: "Demo line", settings: { provider: "asterisk" } } })
      expect(await lines.organizationHoldsLine("org-clinic", "voip-clinic")).toBe(false)
      const added = await addCaller({ phone: "055 222 33 44", label: "Demo" })
      expect(added.status).toBe(201)
      expect((await added.json()).data).toEqual({ callers: [{ id: expect.any(String), callerE164: DEMO_PHONE, lineE164: LINE, label: "Demo" }],
        lines: [{ e164: LINE, holder: "Zeytun Pharma" }] })
      // The call itself, as the station reports it: in the demo organization, and only there.
      expect(await ring("33333333-3333-4333-8333-333333333333", DEMO_PHONE)).toEqual(["org-clinic"])
      expect(await ring("44444444-4444-4444-8444-444444444444", PHARMACY)).toEqual(["org-zeytun"])
      // Every later callback names the call alone and stays with its organization.
      expect(await lines.voiceOrganizationFor({ callId: "33333333-3333-4333-8333-333333333333" })).toEqual({ organizationId: "org-clinic", channelConfigId: null })
      // The demo organization's line may run on its channel; the client's line as before.
      expect(await lines.organizationHoldsLine("org-clinic", "voip-clinic")).toBe(true)
      expect(await lines.organizationHoldsLine("org-zeytun", "voip-zeytun")).toBe(true)
      // The same phone dialling some other number, a withheld number, and the phone once it is taken off the list.
      expect(await lines.callerLineOwner("+994125550000", DEMO_PHONE)).toBeNull()
      expect(await lines.voiceOrganizationFor({ dialled: LINE, caller: "anonymous" })).toMatchObject({ organizationId: "org-zeytun" })
      const [row] = await admin.voiceLineCaller.findMany({})
      const removed = await callers.DELETE(json("DELETE", `/api/v1/admin/tenants/org-clinic/voice-callers?callerId=${row.id}`), params("org-clinic"))
      expect((await removed.json()).data.callers).toEqual([])
      expect(await ring("55555555-5555-4555-8555-555555555555", DEMO_PHONE)).toEqual(["org-zeytun"])
    })

    it("is written by the operator alone, needs a channel and a shared number, and belongs to one organization", async () => {
      expect(await (await addCaller({ phone: "055 222 33 44" })).json()).toEqual({ error: "no_channel" })
      await admin.channelConfig.create({ data: { id: "voip-clinic", organizationId: "org-clinic", channelType: "voip", configName: "Demo line", settings: { provider: "asterisk" } } })
      expect(await (await addCaller({ phone: "anonymous" })).json()).toEqual({ error: "invalid_number" })
      expect(await (await addCaller({ phone: "055 222 33 44", line: "+994125550000" })).json()).toEqual({ error: "invalid_line" })
      // The holder's own number is not somebody else's.
      expect(await (await addCaller({ phone: "055 222 33 44", line: LINE }, "org-zeytun")).json()).toEqual({ error: "invalid_line" })
      expect((await addCaller({ phone: "055 222 33 44", line: LINE })).status).toBe(201)
      const again = await addCaller({ phone: "+994552223344", line: LINE })
      expect([again.status, await again.json()]).toEqual([409, { error: "caller_taken", holder: "Clinic" }])
      session.current = { user: { id: "user-root", organizationId: "org-clinic", role: "admin", email: "a@clinic.test", name: "A" } }
      expect((await addCaller({ phone: "050 111 22 33" })).status).toBe(403)
      expect((await callers.GET(json("GET", "/api/v1/admin/tenants/org-clinic/voice-callers"), params("org-clinic"))).status).toBe(403)
      // The table is its organization's, and a malformed phone does not get past the database.
      const { runWithTenant } = await import("@/lib/rls-context")
      expect(await runWithTenant("org-zeytun", () => app.voiceLineCaller.count())).toBe(0)
      expect(await runWithTenant("org-clinic", () => app.voiceLineCaller.count())).toBe(1)
      await expect(admin.voiceLineCaller.create({ data: { organizationId: "org-clinic", channelConfigId: "voip-clinic", lineE164: LINE, callerE164: "0552223344" } })).rejects.toThrow()
      // The number leaves its holder: the phones listed on it go with it.
      await admin.voiceLineNumber.deleteMany({ where: { e164: LINE } })
      expect(await admin.voiceLineCaller.count()).toBe(0)
    })
  })
})

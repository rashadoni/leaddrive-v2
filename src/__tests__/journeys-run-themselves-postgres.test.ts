/**
 * «Цепочки» run by themselves, on a real Postgres — connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy, the real routes and the real runner;
 * only the browser session and the providers (SMS, WhatsApp, Telegram, mail) are stubbed.
 *
 * Marketing & loyalty audit, step 5 (owner «оба», 2026-12-06). Until today:
 *  - a journey's trigger («Новый лид», «Новый контакт», «Смена стадии сделки») enrolled nobody;
 *  - «Пауза» stopped nothing — the runner went on sending the paused journey's steps;
 *  - a step that sent nothing (no phone, the provider refused) counted as «passed»;
 *  - the text typed into a WhatsApp step was never sent (only a template), and a Telegram step
 *    went to the company's own chat instead of the customer;
 *  - a task step was given to nobody and tied to nothing;
 *  - every save of the steps gave them new ids, and every participant was then failed;
 *  - a wait at the end of a journey put the participant back on itself, forever.
 *
 * Set JOURNEYS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55631:5432 postgres:16
 *   JOURNEYS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55631/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Journeys
 * database gate»), where `JOURNEYS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.JOURNEYS_TEST_DATABASE_URL
if (!adminUrl && process.env.JOURNEYS_DB_GATE === "required") {
  throw new Error("JOURNEYS_TEST_DATABASE_URL is required by the journeys database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.JOURNEYS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `journeys_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "journeys-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.CRON_SECRET = "journeys-cron-secret"
  process.env.NEXTAUTH_SECRET = "journeys-nextauth-secret"
  process.env.NEXTAUTH_URL = "https://crm.journeys.test"
  return { name, role, adminDb: db.toString() }
})

// The providers: what would leave the machine is recorded here instead.
const sent = vi.hoisted(() => ({
  sms: [] as Array<{ to: string; message: string }>,
  whatsappText: [] as Array<{ to: string; body: string; channelConfigId?: string | null }>,
  whatsappTemplate: [] as Array<{ to: string; templateName: string }>,
  telegram: [] as Array<{ to: string; body: string; channelConfigId?: string | null; preferExplicitTo?: boolean }>,
  email: [] as Array<{ to: string; subject: string; html: string; headers?: Record<string, string> }>,
  notifications: [] as Array<{ userId: string; entityType?: string; entityId?: string }>,
  /** Phones that have written to the company in WhatsApp in the last 24 hours. */
  insideWindow: new Set<string>(),
}))
vi.mock("@/lib/sms", () => ({
  sendSms: vi.fn(async ({ to, message }: { to: string; message: string }) => {
    if (to === "+994500000999") return { success: false, error: "ATL 118: not enough units" }
    sent.sms.push({ to, message })
    return { success: true, messageId: `sms-${sent.sms.length}` }
  }),
}))
vi.mock("@/lib/whatsapp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp")>()),
  sendWhatsAppText: vi.fn(async ({ to, body, channelConfigId }: { to: string; body: string; channelConfigId?: string | null }) => {
    if (!sent.insideWindow.has(to)) return { success: false, error: "outside_window_no_template" }
    sent.whatsappText.push({ to, body, channelConfigId })
    return { success: true, messageId: `wa-${sent.whatsappText.length}` }
  }),
  sendWhatsAppTemplate: vi.fn(async ({ to, templateName }: { to: string; templateName: string }) => {
    sent.whatsappTemplate.push({ to, templateName })
    return { success: true, messageId: `wat-${sent.whatsappTemplate.length}` }
  }),
}))
vi.mock("@/lib/telegram", () => ({
  sendTelegramText: vi.fn(async (args: { to: string; body: string; channelConfigId?: string | null; preferExplicitTo?: boolean }) => {
    sent.telegram.push({ to: args.to, body: args.body, channelConfigId: args.channelConfigId, preferExplicitTo: args.preferExplicitTo })
    return { success: true, chatId: args.to, messageId: "tg-1" }
  }),
}))
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async (args: { to: string; subject: string; html: string; headers?: Record<string, string> }) => {
    sent.email.push({ to: args.to, subject: args.subject, html: args.html, headers: args.headers })
    return { success: true, messageId: "mail-1" }
  }),
}))
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  createNotification: vi.fn(async (args: { userId: string; entityType?: string; entityId?: string }) => {
    sent.notifications.push({ userId: args.userId, entityType: args.entityType, entityId: args.entityId })
    return { id: "n" }
  }),
}))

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
  "journeys",
  "journey_enrollments",
  "leads",
  "contacts",
  "deals",
  "companies",
  "tasks",
  "channel_messages",
  "channel_configs",
  "channel_preferences",
  "survey_unsubscribes",
  "social_conversations",
  "contact_segments",
]

const ORG = "org-jr" // Kofe Bağı
const OTHER = "org-jr-other"
const ADMIN = "user-jr-admin"
const SELLER = "user-jr-seller"
const MINUTE = 60_000

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "journeys-schema-")), "schema.prisma")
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
/** What `db push` cannot make, from the migrations: one active participant per person and journey, one per event. */
function journeyIndexes(): string {
  const read = (migration: string) => readFileSync(path.join(ROOT, "prisma/migrations", migration, "migration.sql"), "utf8")
  const pick = (text: string, pattern: RegExp) => {
    const found = text.match(pattern)
    if (!found?.length) throw new Error(`migration statement not found: ${pattern}`)
    return found.join("\n")
  }
  return [
    pick(read("20260811160000_journey_enrollment_claims_and_uniqueness"), /CREATE UNIQUE INDEX "journey_enrollments_active_\w+_unique"[\s\S]*?;/g),
    pick(read("20270125090000_journeys_run_themselves"), /CREATE UNIQUE INDEX "journey_enrollments_trigger_unique"[\s\S]*?;/),
  ].join("\n")
}

;(scratch ? describe : describe.skip)("«Цепочки» run by themselves — a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let journeysRoute!: typeof import("@/app/api/v1/journeys/route")
  let journeyRoute!: typeof import("@/app/api/v1/journeys/[id]/route")
  let enrollRoute!: typeof import("@/app/api/v1/journeys/enroll/route")
  let processRoute!: typeof import("@/app/api/v1/journeys/process/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = <T,>(fn: () => Promise<T>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (userId = ADMIN, orgId = ORG, role = "admin") => {
    browser.current = { orgId, userId, role, email: `${userId}@jr.test`, name: userId, principalType: "session" }
  }
  const json = (url: string, method: string, body?: unknown) =>
    new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) })

  /** «Новая цепочка» and its steps, as the screen saves them; returns the journey with its steps. */
  async function makeJourney(fields: Record<string, unknown>, steps: Array<{ stepType: string; config: Record<string, unknown> }>, orgId = ORG) {
    as(orgId === ORG ? ADMIN : "user-jr-other", orgId)
    const created = await journeysRoute.POST(json("http://localhost/api/v1/journeys", "POST", { status: "draft", ...fields }))
    expect(created.status).toBe(201)
    const journey = (await created.json()).data as { id: string }
    const saved = await journeyRoute.PUT(
      json(`http://localhost/api/v1/journeys/${journey.id}`, "PUT", { steps: steps.map((step, index) => ({ ...step, stepOrder: index + 1 })) }),
      { params: Promise.resolve({ id: journey.id }) },
    )
    expect(saved.status).toBe(200)
    return (await saved.json()).data as { id: string; steps: Array<{ id: string; stepType: string; stepOrder: number }> }
  }
  async function setStatus(journeyId: string, status: string, orgId = ORG) {
    as(orgId === ORG ? ADMIN : "user-jr-other", orgId)
    const res = await journeyRoute.PUT(json(`http://localhost/api/v1/journeys/${journeyId}`, "PUT", { status }), { params: Promise.resolve({ id: journeyId }) })
    expect(res.status).toBe(200)
    return (await res.json()).data as { activatedAt: string | null; status: string }
  }
  /** Switched on «a while ago»: the runner leaves the last ten seconds for the next pass. */
  async function switchedOnAgo(journeyId: string, ms: number) {
    await setStatus(journeyId, "active")
    await bypass(() => prisma.journey.update({ where: { id: journeyId }, data: { activatedAt: new Date(Date.now() - ms) } }))
  }
  async function run() {
    const res = await processRoute.POST(new NextRequest("http://localhost:3002/api/v1/journeys/process", { method: "POST", headers: { "x-cron-secret": process.env.CRON_SECRET! } }))
    expect(res.status).toBe(200)
    return res.json()
  }
  const participants = (journeyId: string) =>
    bypass(() => prisma.journeyEnrollment.findMany({ where: { journeyId }, orderBy: { enrolledAt: "asc" } }))
  const stepsOf = (journeyId: string) =>
    bypass(() => prisma.journeyStep.findMany({ where: { journeyId }, orderBy: { stepOrder: "asc" } }))
  /** The participant's next step is due now (as if its wait had passed). */
  const waitPasses = (enrollmentId: string) =>
    bypass(() => prisma.journeyEnrollment.update({ where: { id: enrollmentId }, data: { nextActionAt: new Date(Date.now() - 1000) } }))
  const ago = (ms: number) => new Date(Date.now() - ms)

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'journeys-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, journeyIndexes())
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    journeysRoute = await import("@/app/api/v1/journeys/route")
    journeyRoute = await import("@/app/api/v1/journeys/[id]/route")
    enrollRoute = await import("@/app/api/v1/journeys/enroll/route")
    processRoute = await import("@/app/api/v1/journeys/process/route")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, modules: { crm: true, marketing: true }, settings: { language: "ru" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Başqa", slug: OTHER, modules: { crm: true, marketing: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@jr.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SELLER, organizationId: ORG, email: "seller@jr.test", name: "Səbinə", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: "user-jr-other", organizationId: OTHER, email: "other@jr.test", name: "Other", passwordHash: "x", role: "admin" } })
      await prisma.channelConfig.create({
        data: { id: "wa-jr", organizationId: ORG, channelType: "whatsapp", configName: "Kofe WhatsApp", isActive: true, phoneNumber: "994501110000", settings: { whatsappJourneyDefaultTemplate: "" } },
      })
    })
  }, 300_000)

  beforeEach(async () => {
    // Each case starts on a quiet CRM: the journeys of earlier cases are over, and what happened in
    // them happened long ago (a journey reads only what happens after it is switched on).
    if (prisma) {
      const dayAgo = new Date(Date.now() - 24 * 60 * MINUTE)
      await bypass(async () => {
        await prisma.journey.updateMany({ data: { status: "completed" } })
        await prisma.journeyEnrollment.updateMany({ where: { status: { in: ["active", "paused"] } }, data: { status: "completed", currentStepId: null, nextActionAt: null } })
        await prisma.lead.updateMany({ data: { createdAt: dayAgo } })
        await prisma.contact.updateMany({ data: { createdAt: dayAgo } })
        await prisma.deal.updateMany({ data: { stageChangedAt: dayAgo } })
      })
    }
    sent.sms.length = 0
    sent.whatsappText.length = 0
    sent.whatsappTemplate.length = 0
    sent.telegram.length = 0
    sent.email.length = 0
    sent.notifications.length = 0
    sent.insideWindow.clear()
  })

  afterAll(async () => {
    await prisma?.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("«Новый лид»: a lead created after the journey was switched on enters by itself — once; one from before does not", async () => {
    const journey = await makeJourney({ name: "Salam yeni lidə", triggerType: "lead_created" }, [
      { stepType: "sms", config: { message: "Salam, {{contact_name}}! R&D şöbəmiz sizə yazacaq." } },
      { stepType: "wait", config: { days: 2, unit: "days" } },
      { stepType: "create_task", config: { title: "Zəng et: {{contact_name}}", dueDays: 1 } },
    ])
    // A draft starts nobody.
    await bypass(() => prisma.lead.create({ data: { id: "lead-draft-time", organizationId: ORG, contactName: "Erkən", phone: "+994501230000", createdAt: ago(30 * MINUTE) } }))
    await run()
    expect(await participants(journey.id)).toHaveLength(0)

    await switchedOnAgo(journey.id, 5 * MINUTE)
    await bypass(async () => {
      await prisma.lead.create({ data: { id: "lead-before", organizationId: ORG, contactName: "Köhnə", phone: "+994501230001", createdAt: ago(10 * MINUTE) } })
      await prisma.lead.create({ data: { id: "lead-new", organizationId: ORG, contactName: "Aysel", phone: "+994501230002", assignedTo: SELLER, createdAt: ago(MINUTE) } })
    })

    await run()
    const [only] = await participants(journey.id)
    expect((await participants(journey.id)).map((row: { leadId: string }) => row.leadId)).toEqual(["lead-new"])
    expect(only).toMatchObject({ leadId: "lead-new", triggerKey: "lead:lead-new", status: "active", lastError: null })
    // The first step ran in the same pass: plain text, no HTML escaping.
    expect(sent.sms).toEqual([{ to: "+994501230002", message: "Salam, Aysel! R&D şöbəmiz sizə yazacaq." }])
    // Then the wait: the participant waits on the task step.
    const steps = await stepsOf(journey.id)
    expect(only.currentStepId).toBe(steps[2].id)
    expect(only.nextActionAt.getTime()).toBeGreaterThan(Date.now() + 47 * 60 * MINUTE)

    // The next pass — even one that reads the same events again — enrolls nobody twice and sends nothing again.
    await bypass(() => prisma.journey.update({ where: { id: journey.id }, data: { autoEnrollCursorAt: null, autoEnrollCursorId: null } }))
    await run()
    expect(await participants(journey.id)).toHaveLength(1)
    expect(sent.sms).toHaveLength(1)

    // Two days later: the task goes to the lead's owner, tied to the lead, due tomorrow, and she is told.
    await waitPasses(only.id)
    await run()
    const tasks = await bypass(() => prisma.task.findMany({ where: { organizationId: ORG, relatedId: "lead-new" } }))
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ title: "Zəng et: Aysel", assignedTo: SELLER, relatedType: "lead", status: "pending" })
    expect(tasks[0].dueDate.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * MINUTE)
    expect(sent.notifications).toEqual([{ userId: SELLER, entityType: "task", entityId: tasks[0].id }])
    const done = (await participants(journey.id))[0]
    expect(done).toMatchObject({ status: "completed", exitReason: "completed", currentStepId: null })
    const counted = await bypass(() => prisma.journey.findUnique({ where: { id: journey.id } }))
    expect(counted).toMatchObject({ entryCount: 1, activeCount: 0, completedCount: 1 })
  })

  it("«Пауза» holds everybody where they are and lets nobody in; switched on again, only what is new enters", async () => {
    const journey = await makeJourney({ name: "Pauza", triggerType: "lead_created" }, [
      { stepType: "wait", config: { days: 1, unit: "days" } },
      { stepType: "sms", config: { message: "Bu gün endirim var" } },
    ])
    await switchedOnAgo(journey.id, 5 * MINUTE)
    await bypass(() => prisma.lead.create({ data: { id: "lead-pause-1", organizationId: ORG, contactName: "Nigar", phone: "+994501230010", createdAt: ago(MINUTE) } }))
    await run()
    const [waiting] = await participants(journey.id)
    expect(waiting.leadId).toBe("lead-pause-1")

    await setStatus(journey.id, "paused")
    await waitPasses(waiting.id)
    await bypass(() => prisma.lead.create({ data: { id: "lead-during-pause", organizationId: ORG, contactName: "Pauzada", phone: "+994501230011", createdAt: ago(MINUTE) } }))
    await run()
    expect(sent.sms).toHaveLength(0)
    expect(await participants(journey.id)).toHaveLength(1)
    expect((await participants(journey.id))[0]).toMatchObject({ status: "active", processingToken: null })

    // Nobody is put by hand into a journey that is off.
    as()
    const refused = await enrollRoute.POST(json("http://localhost/api/v1/journeys/enroll", "POST", { journeyId: journey.id, leadId: "lead-during-pause" }))
    expect(refused.status).toBe(409)
    expect((await refused.json()).code).toBe("JOURNEY_NOT_ACTIVE")

    // Switched on again: the waiting participant goes on; the lead from the pause stays out.
    const on = await setStatus(journey.id, "active")
    expect(new Date(on.activatedAt!).getTime()).toBeGreaterThan(Date.now() - MINUTE)
    await run()
    expect(sent.sms).toEqual([{ to: "+994501230010", message: "Bu gün endirim var" }])
    expect((await participants(journey.id)).map((row: { leadId: string }) => row.leadId)).toEqual(["lead-pause-1"])
  })

  it("a step that did not reach the customer says why, is counted apart, and the journey goes on", async () => {
    const journey = await makeJourney({ name: "Dürüst", triggerType: "manual" }, [
      { stepType: "sms", config: { message: "Salam" } },
      { stepType: "send_email", config: { subject: "Xoş gəldiniz", body: "Salam {{contact_name}}" } },
    ])
    await setStatus(journey.id, "active")
    await bypass(async () => {
      await prisma.lead.create({ data: { id: "lead-no-phone", organizationId: ORG, contactName: "Telefonsuz", email: "nophone@jr.test" } })
      await prisma.lead.create({ data: { id: "lead-broke", organizationId: ORG, contactName: "Balanssız", phone: "+994500000999", email: "broke@jr.test" } })
      await prisma.lead.create({ data: { id: "lead-stop", organizationId: ORG, contactName: "STOP", phone: "+994 50 123 00 20", email: "stop@jr.test" } })
      await prisma.surveyUnsubscribe.create({ data: { organizationId: ORG, phone: "0501230020" } })
    })
    as()
    for (const leadId of ["lead-no-phone", "lead-broke", "lead-stop"]) {
      const res = await enrollRoute.POST(json("http://localhost/api/v1/journeys/enroll", "POST", { journeyId: journey.id, leadId }))
      expect(res.status).toBe(201)
    }
    expect(sent.sms).toHaveLength(0)
    const rows = await participants(journey.id)
    const byLead = Object.fromEntries(rows.map((row: { leadId: string; lastError: string | null; status: string }) => [row.leadId, row]))
    expect(byLead["lead-no-phone"]).toMatchObject({ status: "completed", lastError: "no_phone" })
    expect(byLead["lead-broke"]).toMatchObject({ status: "completed", lastError: "send_failed: ATL 118: not enough units" })
    expect(byLead["lead-stop"]).toMatchObject({ status: "completed", lastError: "refused" })
    // The email after the SMS still went to all three — with the way out of the list.
    expect(sent.email.map((mail) => mail.to).sort()).toEqual(["broke@jr.test", "nophone@jr.test", "stop@jr.test"])
    expect(sent.email[0].html).toContain("/unsubscribe")
    expect(sent.email[0].headers?.["List-Unsubscribe"]).toBeTruthy()
    const [smsStep, emailStep] = await stepsOf(journey.id)
    expect(smsStep).toMatchObject({ statsEntered: 3, statsCompleted: 0, statsSkipped: 2, statsFailed: 1 })
    expect(emailStep).toMatchObject({ statsEntered: 3, statsCompleted: 3 })

    // The participants list names them and says why.
    as()
    const list = await enrollRoute.GET(new NextRequest(`http://localhost/api/v1/journeys/enroll?journeyId=${journey.id}`))
    const listed = (await list.json()).data as Array<{ name: string; lastError: string | null }>
    expect(listed.find((row) => row.name === "Telefonsuz")?.lastError).toBe("no_phone")
  })

  it("WhatsApp: the step's text inside the 24 hours, the template outside, nothing when there is neither or the customer said STOP", async () => {
    const journey = await makeJourney({ name: "WhatsApp", triggerType: "manual" }, [
      { stepType: "send_whatsapp", config: { message: "Salam {{contact_name}}, sifarişiniz hazırdır", channelConfigId: "wa-jr" } },
    ])
    const withTemplate = await makeJourney({ name: "WhatsApp şablon", triggerType: "manual" }, [
      { stepType: "send_whatsapp", config: { message: "Salam", channelConfigId: "wa-jr", templateName: "order_ready", languageCode: "az" } },
    ])
    await setStatus(journey.id, "active")
    await setStatus(withTemplate.id, "active")
    await bypass(async () => {
      await prisma.lead.create({ data: { id: "lead-wa-in", organizationId: ORG, contactName: "Leyla", phone: "+994501230030", phoneWhatsApp: "+994551230030" } })
      await prisma.lead.create({ data: { id: "lead-wa-out", organizationId: ORG, contactName: "Rəşid", phone: "+994501230031" } })
      await prisma.lead.create({ data: { id: "lead-wa-stop", organizationId: ORG, contactName: "Stop", phone: "+994501230032" } })
      await prisma.socialConversation.create({
        data: { organizationId: ORG, platform: "whatsapp", externalId: "994501230032", contactName: "Stop", metadata: { whatsappOptedOut: true } },
      })
    })
    sent.insideWindow.add("+994551230030")
    as()
    for (const [journeyId, leadId] of [[journey.id, "lead-wa-in"], [journey.id, "lead-wa-out"], [withTemplate.id, "lead-wa-out"], [journey.id, "lead-wa-stop"]]) {
      const res = await enrollRoute.POST(json("http://localhost/api/v1/journeys/enroll", "POST", { journeyId, leadId }))
      expect(res.status).toBe(201)
    }
    // Inside the window, to the WhatsApp number, the step's own words.
    expect(sent.whatsappText).toEqual([{ to: "+994551230030", body: "Salam Leyla, sifarişiniz hazırdır", channelConfigId: "wa-jr" }])
    // Outside it: the template when the step has one; otherwise nothing, and why.
    expect(sent.whatsappTemplate).toEqual([{ to: "+994501230031", templateName: "order_ready" }])
    const rows = await participants(journey.id)
    const byLead = Object.fromEntries(rows.map((row: { leadId: string }) => [row.leadId, row]))
    expect(byLead["lead-wa-in"].lastError).toBeNull()
    expect(byLead["lead-wa-out"].lastError).toBe("outside_window")
    expect(byLead["lead-wa-stop"].lastError).toBe("refused")
  })

  it("Telegram goes to the customer's own chat with the bot, never to the company's chat", async () => {
    const journey = await makeJourney({ name: "Telegram", triggerType: "manual" }, [
      { stepType: "send_telegram", config: { message: "Salam {{contact_name}}" } },
    ])
    await setStatus(journey.id, "active")
    await bypass(async () => {
      await prisma.channelConfig.create({
        data: { id: "tg-jr", organizationId: ORG, channelType: "telegram", configName: "Bot", isActive: true, botToken: "123:abc", settings: { chatId: "-100999" } },
      })
      await prisma.contact.create({ data: { id: "c-tg", organizationId: ORG, fullName: "Kamran" } })
      await prisma.contact.create({ data: { id: "c-no-tg", organizationId: ORG, fullName: "Tural" } })
      await prisma.channelMessage.create({
        data: { organizationId: ORG, channelType: "telegram", channelConfigId: "tg-jr", direction: "inbound", contactId: "c-tg", from: "kamran", to: "bot", body: "salam", metadata: { chatId: 777 } },
      })
    })
    as()
    for (const contactId of ["c-tg", "c-no-tg"]) {
      const res = await enrollRoute.POST(json("http://localhost/api/v1/journeys/enroll", "POST", { journeyId: journey.id, contactId }))
      expect(res.status).toBe(201)
    }
    expect(sent.telegram).toEqual([{ to: "777", body: "Salam Kamran", channelConfigId: "tg-jr", preferExplicitTo: true }])
    const rows = await participants(journey.id)
    expect(rows.find((row: { contactId: string }) => row.contactId === "c-no-tg").lastError).toBe("no_chat")
  })

  it("«Смена стадии сделки»: the deal's contact enters when the deal reaches the stage — not another stage, not a deal without a contact; the task goes to the deal's owner", async () => {
    const journey = await makeJourney({ name: "Təklif", triggerType: "deal_stage_change", triggerConditions: { stage: "PROPOSAL", stageLabel: "Təklif" } }, [
      { stepType: "create_task", config: { title: "Təklifi izlə", assignee: "owner", dueDays: 0 } },
    ])
    await switchedOnAgo(journey.id, 5 * MINUTE)
    await bypass(async () => {
      await prisma.contact.create({ data: { id: "c-deal", organizationId: ORG, fullName: "Orxan" } })
      await prisma.deal.create({ data: { id: "deal-proposal", organizationId: ORG, name: "Ofis", stage: "proposal", contactId: "c-deal", assignedTo: SELLER, stageChangedAt: ago(MINUTE) } })
      await prisma.deal.create({ data: { id: "deal-other-stage", organizationId: ORG, name: "Ev", stage: "WON", contactId: "c-deal", stageChangedAt: ago(MINUTE) } })
      await prisma.deal.create({ data: { id: "deal-no-contact", organizationId: ORG, name: "Boş", stage: "PROPOSAL", stageChangedAt: ago(MINUTE) } })
    })
    await run()
    const rows = await participants(journey.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ contactId: "c-deal", status: "completed" })
    expect(rows[0].triggerKey).toMatch(/^deal:deal-proposal:\d+$/)
    const tasks = await bypass(() => prisma.task.findMany({ where: { organizationId: ORG, relatedId: "deal-proposal" } }))
    expect(tasks).toEqual([expect.objectContaining({ title: "Təklifi izlə", assignedTo: SELLER, relatedType: "deal" })])
  })

  it("«Новый контакт» with a segment lets in only the segment's contacts; another organization's journey sees none of them", async () => {
    await bypass(() => prisma.contactSegment.create({ data: { id: "seg-site", organizationId: ORG, name: "Saytdan", conditions: { source: "website" } } }))
    const journey = await makeJourney({ name: "Saytdan gələnlər", triggerType: "contact_created", segmentId: "seg-site" }, [
      { stepType: "wait", config: { days: 1, unit: "days" } },
      { stepType: "sms", config: { message: "x" } },
    ])
    const foreign = await makeJourney({ name: "Başqa", triggerType: "contact_created" }, [{ stepType: "wait", config: { days: 1 } }, { stepType: "sms", config: { message: "x" } }], OTHER)
    await switchedOnAgo(journey.id, 5 * MINUTE)
    await setStatus(foreign.id, "active", OTHER)
    await bypass(() => prisma.journey.update({ where: { id: foreign.id }, data: { activatedAt: ago(5 * MINUTE) } }))
    await bypass(async () => {
      await prisma.contact.create({ data: { id: "c-site", organizationId: ORG, fullName: "Saytdan", source: "website", createdAt: ago(MINUTE) } })
      await prisma.contact.create({ data: { id: "c-call", organizationId: ORG, fullName: "Zəngdən", source: "cold_call", createdAt: ago(MINUTE) } })
    })
    await run()
    expect((await participants(journey.id)).map((row: { contactId: string }) => row.contactId)).toEqual(["c-site"])
    expect(await participants(foreign.id)).toHaveLength(0)
  })

  it("saving the steps keeps their participants and counts; a participant on a removed step moves on; a wait at the end finishes the journey", async () => {
    const journey = await makeJourney({ name: "Redaktə", triggerType: "manual" }, [
      { stepType: "wait", config: { days: 1 } },
      { stepType: "wait", config: { days: 1 } },
      { stepType: "sms", config: { message: "son" } },
      { stepType: "wait", config: { days: 1 } },
    ])
    await setStatus(journey.id, "active")
    await bypass(() => prisma.lead.create({ data: { id: "lead-edit", organizationId: ORG, contactName: "Redaktə", phone: "+994501230040" } }))
    as()
    expect((await enrollRoute.POST(json("http://localhost/api/v1/journeys/enroll", "POST", { journeyId: journey.id, leadId: "lead-edit" }))).status).toBe(201)
    const before = await stepsOf(journey.id)
    let [row] = await participants(journey.id)
    expect(row.currentStepId).toBe(before[1].id)

    // Edited as the screen does: the same ids, the first wait now two days. Nothing moves.
    const save = async (steps: Array<Record<string, unknown>>) => {
      as()
      const res = await journeyRoute.PUT(json(`http://localhost/api/v1/journeys/${journey.id}`, "PUT", { steps }), { params: Promise.resolve({ id: journey.id }) })
      expect(res.status).toBe(200)
    }
    await save(before.map((step: { id: string; stepType: string; config: unknown }, index: number) => ({ id: step.id, stepType: step.stepType, stepOrder: index + 1, config: index === 0 ? { days: 2 } : step.config })))
    const kept = await stepsOf(journey.id)
    expect(kept.map((step: { id: string }) => step.id)).toEqual(before.map((step: { id: string }) => step.id))
    expect(kept[0]).toMatchObject({ statsEntered: 1, statsCompleted: 1, config: { days: 2 } })
    ;[row] = await participants(journey.id)
    expect(row).toMatchObject({ status: "active", currentStepId: before[1].id })

    // The step the participant waits on is removed: they move to the step after it.
    await save([before[0], before[2], before[3]].map((step: { id: string; stepType: string; config: unknown }, index: number) => ({ id: step.id, stepType: step.stepType, stepOrder: index + 1, config: step.config })))
    ;[row] = await participants(journey.id)
    expect(row.currentStepId).toBe(before[2].id)

    // Its SMS goes, then the wait at the end ends the journey instead of waiting again for ever.
    await waitPasses(row.id)
    await run()
    expect(sent.sms).toEqual([{ to: "+994501230040", message: "son" }])
    ;[row] = await participants(journey.id)
    expect(row).toMatchObject({ status: "completed", currentStepId: null })
  })

  it("a journey saved with its goals off answers 200 (it was a 500: a bare null in a JSON column)", async () => {
    const journey = await makeJourney({ name: "Məqsədsiz", triggerType: "manual" }, [{ stepType: "wait", config: { days: 1 } }])
    as()
    const res = await journeyRoute.PUT(
      json(`http://localhost/api/v1/journeys/${journey.id}`, "PUT", { name: "Məqsədsiz", goalType: null, goalConditions: null, goalTarget: null, triggerConditions: null }),
      { params: Promise.resolve({ id: journey.id }) },
    )
    expect(res.status).toBe(200)
    const created = await journeysRoute.POST(json("http://localhost/api/v1/journeys", "POST", { name: "Yeni", status: "active", triggerType: "lead_created", goalConditions: null }))
    expect(created.status).toBe(201)
    const body = (await created.json()).data
    expect(body.createdBy).toBe(ADMIN)
    expect(body.activatedAt).toBeTruthy()
  })
})

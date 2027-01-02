/**
 * The AI gateway (src/lib/ai/gateway) on a real Postgres, connected as an
 * application role without BYPASSRLS, with both new tables built from their
 * migration — so FORCE RLS answers as in production.
 *
 *  - An organization's own key is stored sealed (never the plain key), a
 *    screen gets only its last four characters, and no other organization
 *    can read or write the row.
 *  - Claude gets the organization's key when it has one, the platform's
 *    otherwise — and nothing when the superadmin switched the platform key
 *    off for it ("решаю по каждому клиенту", owner 2026-11-09).
 *  - Every finished call is one `ai_usage` row: feature, agent, tokens,
 *    price with the cache priced in, and whose key paid.
 *  - The monthly budget reads that journal and refuses the next call — only
 *    for spend on the platform's key: on its own key the organization is
 *    neither counted nor stopped. It is the calendar month's (owner,
 *    2026-12-01: «там нужно не дневной а ежемесячный»): the days before today
 *    count, the months on either side do not, a limit stored per day reads as
 *    thirty of those days — and the first refused call tells the
 *    organization's administrators, once per month per limit.
 *  - Gemini, OpenAI, Voyage and Google Vision (stage 3) take the same key
 *    rules, and their calls land in the same journal — the voice assistant's
 *    by its billed length, on the key the organization holds when it ends.
 *  - A cost estimated from a call's length is journaled as an estimate, and the
 *    report keeps such calls in a row of their own (owner, 2026-11-22).
 *  - The spend report («Настройки → ИИ и расходы») buckets the journal by
 *    day, week or month in the viewer's time zone, returns every period of
 *    the window (an empty one as zero), names the agent, and shows nothing
 *    of another organization. Its window is counted on the viewer's calendar:
 *    «12 months» are twelve and «7 days» are seven on every side of a month's
 *    end and across a clock change, and the total carries no month more or
 *    less. Those cases name their moment (`at`) instead of reading the clock.
 *
 * The stand-ins are Claude itself — `getAnthropicClient` returns a client
 * that records which key it was built with and answers with fixed usage — and
 * outgoing e-mail.
 *
 * Set AI_GATEWAY_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55497:5432 postgres:16
 *   AI_GATEWAY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55497/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the
 * deploy («AI gateway database gate»), where `AI_GATEWAY_DB_GATE=required`
 * turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.AI_GATEWAY_TEST_DATABASE_URL
if (!adminUrl && process.env.AI_GATEWAY_DB_GATE === "required") {
  throw new Error("AI_GATEWAY_TEST_DATABASE_URL is required by the AI gateway database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.AI_GATEWAY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `ai_gateway_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "ai-gateway-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ANTHROPIC_API_KEY = "sk-ant-platform-key-for-tests" // gitleaks:allow — not a key
  process.env.GEMINI_API_KEY = "gemini-platform-key-for-tests,second-key" // gitleaks:allow — not a key
  process.env.OPENAI_API_KEY = "sk-openai-platform-key-for-tests" // gitleaks:allow — not a key
  delete process.env.VOYAGE_API_KEY // no platform Voyage key: the refusal case
  return { name, role, adminDb: db.toString() }
})

/** Every client the gateway built, with the key it was given. */
const built = vi.hoisted(() => ({ keys: [] as Array<string | undefined> }))
vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: (options?: { apiKey?: string }) => {
    built.keys.push(options?.apiKey)
    return {
      messages: {
        create: async (params: { model: string }) => ({
          model: params.model,
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 },
        }),
      },
    }
  },
}))

/** Every e-mail the code under test sent. */
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string }[] }))
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async (input: { to: string; subject: string }) => {
    mail.sent.push({ to: input.to, subject: input.subject })
    return { success: true }
  }),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = path.join(ROOT, "prisma/migrations/20261210090000_ai_provider_gateway/migration.sql")
// The journal's later column, applied on top as production got it.
const OPENROUTER_MIGRATION = path.join(ROOT, "prisma/migrations/20270517120000_ai_keys_openrouter/migration.sql")
const ESTIMATED_MIGRATION = path.join(ROOT, "prisma/migrations/20261225090000_ai_usage_estimated/migration.sql")

const ORG = "org-gateway"
const OTHER = "org-gateway-other"
const OFF = "org-gateway-platform-off"
const TENANT_KEY = "sk-ant-org-own-key-for-tests-WXYZ" // gitleaks:allow — not a key

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "ai-gateway-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

;(scratch ? describe : describe.skip)("the AI gateway on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let gateway!: typeof import("@/lib/ai/gateway")
  let budget!: typeof import("@/lib/ai/budget")
  let createdDb = false
  let createdRole = false

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'ai-gateway-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The two tables as production gets them: from their migration, with RLS.
    // The organizations column is already there from the schema.
    const migration = readFileSync(MIGRATION, "utf8").replace(/^ALTER TABLE "organizations"[^;]*;$/m, "")
    sql(scratch!.adminDb, `DROP TABLE "tenant_ai_credentials"; DROP TABLE "ai_usage";\n${migration}\n${readFileSync(ESTIMATED_MIGRATION, "utf8")}\n${readFileSync(OPENROUTER_MIGRATION, "utf8")}`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    gateway = await import("@/lib/ai/gateway")
    budget = await import("@/lib/ai/budget")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) await prisma.organization.create({ data: { id, name: id, slug: id } })
      await prisma.organization.create({ data: { id: OFF, name: OFF, slug: OFF, aiPlatformKey: false } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  }, 60_000)

  beforeEach(async () => {
    built.keys = []
    mail.sent = []
    gateway.forgetTenantAiAccess()
    ;(await import("@/lib/ai/budget-exhausted-notify")).forgetAiBudgetNotices()
    await rls.runWithRlsBypass(async () => {
      await prisma.notification.deleteMany({})
      await prisma.user.deleteMany({})
      await prisma.aiUsage.deleteMany({})
      await prisma.tenantAiCredential.deleteMany({})
      await prisma.organization.update({ where: { id: ORG }, data: { settings: {} } })
    })
  })

  const usageRows = (orgId: string) => rls.runWithRlsBypass(() => prisma.aiUsage.findMany({ where: { organizationId: orgId } }))
  /** The journal is written after the call returns; give it its turn. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
  /**
   * Wait for the rows the test expects, not for a fixed time: on a busy runner four
   * unawaited journal writes did not all land in 0.1 s (deploy run 47375884932, 2026-12-04,
   * one row of four). A last turn after the count is reached lets a row too many show.
   */
  const journaled = async (orgId: string, count: number) => {
    for (let i = 0; i < 200 && (await usageRows(orgId)).length < count; i++) await settle()
    await settle()
  }

  it("keeps both tables under FORCE RLS with the standard tenant policy", async () => {
    const tables = await rls.runWithRlsBypass(() => prisma.$queryRaw<Array<{ relname: string; enabled: boolean; forced: boolean }>>`
      SELECT relname, relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class
       WHERE relname IN ('tenant_ai_credentials', 'ai_usage') ORDER BY relname`)
    expect(tables).toEqual([
      { relname: "ai_usage", enabled: true, forced: true },
      { relname: "tenant_ai_credentials", enabled: true, forced: true },
    ])
  })

  it("stores an organization's key sealed, shows only its hint, and keeps it from every other organization", async () => {
    const saved = await gateway.saveTenantAiCredential({ orgId: ORG, provider: "anthropic", secret: `  ${TENANT_KEY}  `, userId: null })
    expect(saved).toEqual({ keyHint: "…WXYZ", status: "unchecked" })

    const [raw] = await rls.runWithRlsBypass(() => prisma.$queryRaw<Array<{ secret: string }>>`
      SELECT secret FROM tenant_ai_credentials WHERE "organizationId" = ${ORG}`)
    expect(raw.secret).not.toContain(TENANT_KEY)
    expect(raw.secret).toMatch(/^v2:/)

    const listed = await gateway.listTenantAiCredentials(ORG)
    expect(listed).toHaveLength(1)
    expect(JSON.stringify(listed)).not.toContain(TENANT_KEY)
    expect(listed[0]).toMatchObject({ provider: "anthropic", keyHint: "…WXYZ" })

    // Another organization sees no row and cannot write one for ORG.
    await rls.runWithTenant(OTHER, async () => {
      expect(await prisma.tenantAiCredential.findMany()).toEqual([])
      await expect(prisma.tenantAiCredential.create({
        data: { organizationId: ORG, provider: "openai", secret: "x", keyHint: "…x" },
      })).rejects.toThrow()
    })
    expect((await gateway.tenantAiAccess(OTHER, "anthropic")).secret).toBeNull()
  })

  it("calls Claude with the organization's own key when it has one, and journals the call as its spend", async () => {
    await gateway.saveTenantAiCredential({ orgId: ORG, provider: "anthropic", secret: TENANT_KEY })
    const client = await gateway.anthropicFor(ORG, "davinci-chat", { agentId: "agent-7" })
    await client.messages.create({ model: "claude-sonnet-4-6", max_tokens: 10, messages: [{ role: "user", content: "hi" }] })
    await journaled(ORG, 1)

    expect(built.keys).toEqual([TENANT_KEY])
    const [row, ...more] = await usageRows(ORG)
    expect(more).toEqual([])
    expect(row).toMatchObject({
      feature: "davinci-chat",
      agentId: "agent-7",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 1000,
      cacheWriteTokens: 200,
      keySource: "tenant",
    })
    // $3 in, $15 out per million; cache read 0.1×, 5-minute write 1.25×.
    expect(row.costUsd).toBeCloseTo((100 * 3 + 1000 * 0.3 + 200 * 3.75 + 50 * 15) / 1_000_000, 12)
  })

  it("falls back to the platform key, and refuses where the superadmin switched it off", async () => {
    const client = await gateway.anthropicFor(ORG, "inbox-reply")
    await client.messages.create({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] })
    await journaled(ORG, 1)
    expect(built.keys).toEqual([process.env.ANTHROPIC_API_KEY])
    expect((await usageRows(ORG))[0]).toMatchObject({ keySource: "platform", feature: "inbox-reply" })

    await expect(gateway.anthropicFor(OFF, "davinci-chat")).rejects.toMatchObject({ reason: "not_connected" })
    expect(await gateway.anthropicAvailable(OFF)).toBe(false)
    expect(built.keys).toHaveLength(1)

    // With its own key the same organization works again.
    await gateway.saveTenantAiCredential({ orgId: OFF, provider: "anthropic", secret: TENANT_KEY })
    expect(await gateway.anthropicAvailable(OFF)).toBe(true)
  })

  it("counts the journal against the monthly budget and refuses the call that would go over it", async () => {
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 0.01 } } }))
    const checkBudget = () => rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG))
    expect((await checkBudget()).allowed).toBe(true)
    await gateway.recordAiUsage({ orgId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 0.02 })
    // Another organization's spend is not this one's.
    await gateway.recordAiUsage({ orgId: OTHER, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 9 })

    const state = await checkBudget()
    expect(state).toMatchObject({ allowed: false, spent: 0.02 })
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })
    expect(built.keys).toEqual([])
  })
  // Owner, 2026-12-01: «там нужно не дневной а ежемесячный». The cases name their moment.
  it("the limit is the calendar month's: earlier days of the month count, the months on either side do not", async () => {
    const row = (createdAt: string, costUsd: number, keySource = "platform") =>
      prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource, costUsd, createdAt: new Date(createdAt) } })
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 10 } } })
      await row("2026-02-28T23:59:59.999Z", 100) // the last instant of February
      await row("2026-03-01T00:00:00.000Z", 4) // the first instant of March
      await row("2026-03-10T12:00:00.000Z", 3)
      await row("2026-03-10T12:00:00.000Z", 50, "tenant") // the organization's own key: its own business
      await row("2026-03-20T12:00:00.000Z", 2.5)
      await row("2026-04-01T00:00:00.000Z", 1) // the first instant of April
      await prisma.aiUsage.create({ data: { organizationId: OTHER, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 9, createdAt: new Date("2026-03-10T12:00:00.000Z") } })
    })
    const at = (iso: string) => rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG, new Date(iso)))

    // A daily limit of 10 would have seen 2.5 on the 20th. The month has 9.5 behind it.
    expect(await at("2026-03-20T18:00:00Z")).toEqual({ allowed: true, spent: 9.5, limit: 10, remaining: 0.5, resetsAt: "2026-04-01T00:00:00.000Z" })
    await rls.runWithRlsBypass(() => row("2026-03-21T09:00:00.000Z", 0.5))
    // Reached on the 21st — and still reached on every later day of the month.
    for (const day of ["2026-03-21T09:00:01Z", "2026-03-22T00:00:00Z", "2026-03-31T23:59:59Z"]) {
      expect(await at(day), day).toMatchObject({ allowed: false, spent: 10, remaining: 0 })
    }
    // The 1st is a fresh month; February's hundred never counted against March.
    expect(await at("2026-04-01T00:00:00Z")).toEqual({ allowed: true, spent: 1, limit: 10, remaining: 9, resetsAt: "2026-05-01T00:00:00.000Z" })
    expect(await at("2026-02-28T12:00:00Z")).toMatchObject({ allowed: false, spent: 100 })
  })

  it("a limit stored per day before the change is thirty of those days, until a monthly one is saved", async () => {
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { aiDailyBudgetUsd: 2 } } })
      await prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 5, createdAt: new Date("2026-03-10T12:00:00.000Z") } })
    })
    const at = () => rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG, new Date("2026-03-10T13:00:00Z")))
    // $5 in one day was over a daily $2; it is inside the $60 the same number means for a month.
    expect(await at()).toMatchObject({ allowed: true, spent: 5, limit: 60, remaining: 55 })
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { aiDailyBudgetUsd: 2, aiMonthlyBudgetUsd: 4 } } }))
    expect(await at()).toMatchObject({ allowed: false, spent: 5, limit: 4 })
  })

  it("the first refused call of the month tells the organization's administrators — in the bell and by e-mail, once", async () => {
    const notify = await import("@/lib/ai/budget-exhausted-notify")
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 10 } } })
      await prisma.user.createMany({ data: [
        { id: "admin-ru", organizationId: ORG, email: "admin-ru@example.test", name: "Админ", passwordHash: "-", role: "admin", preferredLanguage: "ru" },
        { id: "admin-az", organizationId: ORG, email: "admin-az@example.test", name: "Admin", passwordHash: "-", role: "admin", preferredLanguage: "az" },
        // Not told: cannot raise the limit, left the company, or belongs to another organization.
        { id: "manager", organizationId: ORG, email: "manager@example.test", name: "Manager", passwordHash: "-", role: "manager" },
        { id: "admin-gone", organizationId: ORG, email: "gone@example.test", name: "Gone", passwordHash: "-", role: "admin", isActive: false },
        { id: "admin-other", organizationId: OTHER, email: "other@example.test", name: "Other", passwordHash: "-", role: "admin" },
      ] })
      await prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 9.99 } })
    })
    type Notice = { userId: string | null; organizationId: string; entityId: string | null; type: string; title: string; message: string }
    const notices = (): Promise<Notice[]> => rls.runWithRlsBypass(() => prisma.notification.findMany({ where: { entityType: "ai_budget" }, orderBy: [{ createdAt: "asc" }, { userId: "asc" }] }))
    /** The notice is not awaited by the call that fires it. */
    const told = async (count: number) => {
      for (let i = 0; i < 100 && (await notices()).length < count; i++) await settle()
      await settle()
      return notices()
    }

    // One cent left: the call goes through and nobody is told.
    await gateway.anthropicFor(ORG, "davinci-chat")
    expect(await told(0)).toEqual([])
    expect(mail.sent).toEqual([])

    // The limit is reached: the next call is refused — and that is the moment people learn of it.
    await rls.runWithRlsBypass(() => prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 0.01 } }))
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })
    const first = await told(2)
    expect(first.map((row) => row.userId)).toEqual(["admin-az", "admin-ru"])
    expect(first.every((row) => row.organizationId === ORG && row.entityId === ORG && row.type === "warning")).toBe(true)
    const byUser = new Map<string | null, Notice>(first.map((row) => [row.userId, row]))
    expect(byUser.get("admin-ru")!.title).toBe("Месячный лимит ИИ исчерпан")
    expect(byUser.get("admin-ru")!.message).toContain("LeadDrive")
    expect(byUser.get("admin-ru")!.message).not.toContain("$")
    expect(byUser.get("admin-az")!.title).toBe("Aylıq AI limiti bitib")
    expect(mail.sent.map((item) => item.to).sort()).toEqual(["admin-az@example.test", "admin-ru@example.test"])

    // Every further refused call of the month — in this process or another — tells nobody again.
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })
    notify.forgetAiBudgetNotices() // another process: only the database remembers
    await expect(gateway.anthropicFor(ORG, "inbox-reply")).rejects.toMatchObject({ reason: "budget_exceeded" })
    await rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG))
    for (let i = 0; i < 6; i++) await settle()
    expect(await notices()).toHaveLength(2)
    expect(mail.sent).toHaveLength(2)

    // The administrator raises the limit; when that runs out too, it is a new notice.
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 20 } } }))
    await gateway.anthropicFor(ORG, "davinci-chat")
    for (let i = 0; i < 4; i++) await settle()
    expect(await notices()).toHaveLength(2)
    await rls.runWithRlsBypass(() => prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 15 } }))
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })
    const second = await told(4)
    expect(second).toHaveLength(4)
    // A new notice, and still no amount in it.
    expect(second.slice(2).some((row) => row.message.includes("$"))).toBe(false)
    expect(mail.sent).toHaveLength(4)
    // The other organization heard nothing of it.
    expect(second.some((row) => row.userId === "admin-other" || row.organizationId !== ORG)).toBe(false)
  })

  it("limits only spend on the platform key: the organization's own key is neither counted nor stopped", async () => {
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 0.01 } } }))
    const checkBudget = () => rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG))
    await gateway.recordAiUsage({ orgId: ORG, feature: "social", provider: "anthropic", keySource: "tenant", costUsd: 5 })
    expect(await checkBudget()).toMatchObject({ allowed: true, spent: 0 })

    await gateway.recordAiUsage({ orgId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 0.02 })
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })

    // Over the platform's limit, the organization's own key still answers.
    await gateway.saveTenantAiCredential({ orgId: ORG, provider: "anthropic", secret: TENANT_KEY })
    await gateway.anthropicFor(ORG, "davinci-chat")
    expect(built.keys).toEqual([TENANT_KEY])

    await gateway.deleteTenantAiCredential(ORG, "anthropic")
    await expect(gateway.anthropicFor(ORG, "davinci-chat")).rejects.toMatchObject({ reason: "budget_exceeded" })
  })

  it("reports spend by day, week and month in the viewer's zone, every period of the window, and only its own", async () => {
    const agent = await rls.runWithRlsBypass(() => prisma.aiAgentConfig.create({ data: { organizationId: ORG, configName: "Support Pro" } }))
    const localDay = (at: Date, timeZone: string) =>
      new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
    const now = new Date()
    // 30 seconds after midnight in Baku today: still yesterday in UTC.
    const bakuToday = localDay(now, "Asia/Baku")
    const bakuMidnight = new Date(`${bakuToday}T00:00:30+04:00`)
    const rows = [
      { at: now, feature: "davinci-chat", agentId: agent.id, keySource: "platform", costUsd: 0.5, model: "claude-haiku-5-5" },
      { at: bakuMidnight, feature: "davinci-chat", agentId: agent.id, keySource: "platform", costUsd: 0.1, model: "claude-haiku-5-5" },
      { at: new Date(now.getTime() - 3 * 86_400_000), feature: "social", agentId: null, keySource: "platform", costUsd: 1.25, model: "claude-sonnet-4-6" },
      { at: now, feature: "inbox-reply", agentId: null, keySource: "tenant", costUsd: 0.25, model: "claude-haiku-5-5" },
      { at: new Date(now.getTime() - 20 * 86_400_000), feature: "social", agentId: null, keySource: "platform", costUsd: 7, model: "claude-sonnet-4-6" },
    ]
    // Written before the journal knew an estimate from a count: the column's default, never null.
    await rls.runWithRlsBypass(() => prisma.$executeRaw`
      INSERT INTO ai_usage (id, "organizationId", feature, provider, model, "keySource", "costUsd", "createdAt")
      VALUES ('row-before-the-column', ${OTHER}, 'phone-line', 'gemini', 'gemini-3.8-live', 'platform', 0.2, now())`)
    expect((await usageRows(OTHER)).map((row) => row.estimated)).toEqual([false])
    await rls.runWithRlsBypass(() => prisma.aiUsage.deleteMany({ where: { organizationId: OTHER } }))
    await rls.runWithRlsBypass(async () => {
      for (const r of rows) {
        await prisma.aiUsage.create({ data: {
          organizationId: ORG, feature: r.feature, agentId: r.agentId, provider: "anthropic", model: r.model,
          inputTokens: 1000, outputTokens: 100, cacheReadTokens: 10, keySource: r.keySource, costUsd: r.costUsd, createdAt: r.at,
        } })
      }
      await prisma.aiUsage.create({ data: { organizationId: OTHER, feature: "social", provider: "anthropic", keySource: "platform", costUsd: 9 } })
    })

    for (const timeZone of ["Asia/Baku", "UTC"]) {
      const report = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone })
      expect(report.timeZone).toBe(timeZone)
      // Seven days, today last, each present even when nothing was spent.
      expect(report.periods).toHaveLength(7)
      expect(report.periods.at(-1)!.period).toBe(localDay(now, timeZone))
      const expected = new Map<string, number>()
      for (const r of rows.slice(0, 4)) expected.set(localDay(r.at, timeZone), (expected.get(localDay(r.at, timeZone)) ?? 0) + r.costUsd)
      for (const p of report.periods) expect(p.costUsd).toBeCloseTo(expected.get(p.period) ?? 0, 9)
      expect(report.totals).toEqual({ calls: 4, costUsd: 2.1 })
    }

    const report = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Asia/Baku" })
    expect(report.rows).toEqual([
      { feature: "social", agentId: null, agentName: null, provider: "anthropic", model: "claude-sonnet-4-6", keySource: "platform", calls: 1, inputTokens: 1010, outputTokens: 100, costUsd: 1.25, estimated: false },
      { feature: "davinci-chat", agentId: agent.id, agentName: "Support Pro", provider: "anthropic", model: "claude-haiku-5-5", keySource: "platform", calls: 2, inputTokens: 2020, outputTokens: 200, costUsd: 0.6, estimated: false },
      { feature: "inbox-reply", agentId: null, agentName: null, provider: "anthropic", model: "claude-haiku-5-5", keySource: "tenant", calls: 1, inputTokens: 1010, outputTokens: 100, costUsd: 0.25, estimated: false },
    ])
    // The limit counts the platform key only, by the UTC calendar month — whichever of these rows
    // fall in it on the day the suite runs (on the 2nd, «three days ago» is last month).
    const utcMonth = rows.filter((r) => r.keySource === "platform" && localDay(r.at, "UTC").slice(0, 7) === localDay(now, "UTC").slice(0, 7)).reduce((s, r) => s + r.costUsd, 0)
    expect(report.budget.spent).toBeCloseTo(utcMonth, 3)
    expect(report.budget).toMatchObject({ limit: null, remaining: null })
    expect(new Date(report.budget.resetsAt).getUTCDate()).toBe(1)

    // Weeks start on Monday and add up to the window's total; months likewise.
    const weeks = await gateway.aiSpendReport(ORG, { granularity: "week", range: "30d", timeZone: "Asia/Baku" })
    for (const p of weeks.periods) expect(new Date(`${p.period}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(weeks.periods.reduce((s, p) => s + p.costUsd, 0)).toBeCloseTo(weeks.totals.costUsd, 9)
    expect(weeks.totals.costUsd).toBeCloseTo(9.1, 9)
    const months = await gateway.aiSpendReport(ORG, { granularity: "month", range: "12m", timeZone: "Asia/Baku" })
    expect(months.periods).toHaveLength(12)
    for (const p of months.periods) expect(p.period.endsWith("-01")).toBe(true)
    expect(months.totals.costUsd).toBeCloseTo(9.1, 9)

    // The window is counted on the viewer's wall clock, not the server's. The deploy of 2026-11-30 ran this very
    // test at 20:02 UTC: it was already 1 December in Baku, the eleven months were counted back from November,
    // and «12 months» came out as thirteen. So the edges are named, not waited for.
    for (const [at, first, last] of [
      ["2026-11-30T20:02:00Z", "2026-01-01", "2026-12-01"], // 00:02 on 1 December in Baku, still November in UTC
      ["2026-11-30T19:58:00Z", "2025-12-01", "2026-11-01"], // 23:58 on 30 November in Baku
      ["2026-03-31T21:30:00Z", "2025-05-01", "2026-04-01"], // 01:30 on 1 April in Baku, still March in UTC
      ["2026-07-15T08:00:00Z", "2025-08-01", "2026-07-01"], // an ordinary day
    ] as const) {
      const edge = await gateway.aiSpendReport(ORG, { granularity: "month", range: "12m", timeZone: "Asia/Baku", at: new Date(at) })
      expect(edge.periods, at).toHaveLength(12)
      expect([edge.periods[0].period, edge.periods.at(-1)!.period, edge.firstDay], at).toEqual([first, last, first])
    }
    // A viewer west of the server, at the other edge: 1 March in UTC, still February in New York.
    const west = await gateway.aiSpendReport(ORG, { granularity: "month", range: "12m", timeZone: "America/New_York", at: new Date("2026-03-01T02:00:00Z") })
    expect([west.periods.length, west.periods[0].period, west.periods.at(-1)!.period]).toEqual([12, "2025-03-01", "2026-02-01"])
    // Days: seven of them, ending on the viewer's today.
    const week = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Asia/Baku", at: new Date("2026-11-30T20:02:00Z") })
    expect(week.periods.map((p) => p.period)).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"])
    expect(week.lastDay).toBe("2026-12-01")

    // A zone the runtime does not know reads as UTC rather than failing.
    expect((await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Mars/Olympus" })).timeZone).toBe("UTC")
  })
  it("counts the window on the viewer's calendar on every side of a month's end and across a clock change, money and all", async () => {
    // The mistake behind the thirteen months (the look-back taken off the instant on the database's calendar, UTC,
    // and only then read in the viewer's zone) had other faces at other hours. Each moment below is one where the
    // two calendars disagree, with what the report said then — measured on Postgres with the old expression.
    // The journal grows as the moments pass, so a report is asked only about calls already made, and its total
    // has to be the money of its own periods: a month too many or too few shows there, not only in the bars.
    const journal: Array<[at: string, costUsd: number]> = [
      ["2025-04-10T10:00:00Z", 2],
      ["2025-12-15T10:00:00Z", 4],
      ["2026-03-26T11:00:00Z", 5], // noon on 26 March in Berlin, winter time
      ["2026-10-21T22:30:00Z", 3], // 00:30 on 22 October in Berlin, summer time
      ["2026-11-30T19:59:00Z", 0.5], // 23:59 on 30 November in Baku
      ["2026-11-30T20:01:00Z", 0.25], // 00:01 on 1 December in Baku
    ]
    const moments: Array<{
      at: string; timeZone: string; granularity: "day" | "month"; range: "7d" | "12m"
      count: number; first: string; last: string; spent: Record<string, number>
    }> = [
      // 01:00 on 31 March in Baku. It was ELEVEN months, from May 2025: 30 March less eleven months is 30 April
      // in UTC and already 1 May in Baku, so April 2025 and its 2 were missing from «12 months».
      { at: "2026-03-30T21:00:00Z", timeZone: "Asia/Baku", granularity: "month", range: "12m",
        count: 12, first: "2025-04-01", last: "2026-03-01", spent: { "2025-04-01": 2, "2025-12-01": 4, "2026-03-01": 5 } },
      // 00:30 in Berlin, four days after the clocks went forward. It was EIGHT days, from 26 March, with that
      // day's 5 inside «7 days».
      { at: "2026-04-01T22:30:00Z", timeZone: "Europe/Berlin", granularity: "day", range: "7d",
        count: 7, first: "2026-03-27", last: "2026-04-02", spent: {} },
      // 23:30 in Berlin, three days after the clocks went back. It was SIX days, from the 23rd, without the 3
      // of the 22nd.
      { at: "2026-10-28T22:30:00Z", timeZone: "Europe/Berlin", granularity: "day", range: "7d",
        count: 7, first: "2026-10-22", last: "2026-10-28", spent: { "2026-10-22": 3 } },
      // The last second of November in Baku: December 2025 is still one of the twelve.
      { at: "2026-11-30T19:59:59Z", timeZone: "Asia/Baku", granularity: "month", range: "12m",
        count: 12, first: "2025-12-01", last: "2026-11-01", spent: { "2025-12-01": 4, "2026-03-01": 5, "2026-10-01": 3, "2026-11-01": 0.5 } },
      // Deploy run 46498226123, three minutes on: December in Baku. It was THIRTEEN months, from December 2025,
      // and that month's 4 in the total.
      { at: "2026-11-30T20:02:43Z", timeZone: "Asia/Baku", granularity: "month", range: "12m",
        count: 12, first: "2026-01-01", last: "2026-12-01", spent: { "2026-03-01": 5, "2026-10-01": 3, "2026-11-01": 0.5, "2026-12-01": 0.25 } },
      // The same instant on the UTC calendar: still November, with both calls of that evening in it.
      { at: "2026-11-30T20:02:43Z", timeZone: "UTC", granularity: "month", range: "12m",
        count: 12, first: "2025-12-01", last: "2026-11-01", spent: { "2025-12-01": 4, "2026-03-01": 5, "2026-10-01": 3, "2026-11-01": 0.75 } },
    ]

    let written = 0
    for (const m of moments) {
      await rls.runWithRlsBypass(async () => {
        for (; written < journal.length && journal[written][0] <= m.at; written++) {
          const [at, costUsd] = journal[written]
          await prisma.aiUsage.create({ data: { organizationId: ORG, feature: "social", provider: "anthropic", keySource: "platform", costUsd, createdAt: new Date(at) } })
        }
      })
      const report = await gateway.aiSpendReport(ORG, { granularity: m.granularity, range: m.range, timeZone: m.timeZone, at: new Date(m.at) })
      const said = {
        count: report.periods.length,
        first: report.periods[0]?.period,
        last: report.periods.at(-1)?.period,
        firstDay: report.firstDay,
        spent: Object.fromEntries(report.periods.filter((p) => p.costUsd !== 0).map((p) => [p.period, p.costUsd])),
        total: report.totals.costUsd,
      }
      // Soft: a run that goes red names every moment it is wrong at, not the first.
      expect.soft(said, `${m.at} in ${m.timeZone}`).toEqual({
        count: m.count, first: m.first, last: m.last, firstDay: m.first, spent: m.spent,
        total: Object.values(m.spent).reduce((sum, cost) => sum + cost, 0),
      })
    }
    expect(written).toBe(journal.length)
  })

  it("gives Gemini, OpenAI, Voyage and Vision the same key rules and the same journal", async () => {
    // Platform key (the first of Gemini's comma list), journaled as the platform's.
    const gemini = await gateway.aiKeyFor(ORG, "gemini", "phone-line")
    expect(gemini).toMatchObject({ apiKey: "gemini-platform-key-for-tests", keySource: "platform" })
    gemini.journal({ model: "gemini-3.8-flash", inputTokens: 1000, outputTokens: 200 })

    // The organization's own OpenAI key wins over the platform's.
    await gateway.saveTenantAiCredential({ orgId: ORG, provider: "openai", secret: "sk-org-own-openai-key-0001" })
    const openai = await gateway.aiKeyFor(ORG, "openai", "call-transcription")
    expect(openai).toMatchObject({ apiKey: "sk-org-own-openai-key-0001", keySource: "tenant" })
    openai.journal({ model: "whisper-1", costUsd: 0.009 })

    // No platform Voyage key on this installation: refused, not a crash.
    expect(await gateway.aiKeyOrRefusal(ORG, "voyage", "embeddings")).toMatchObject({ reason: "not_connected" })
    // The superadmin switched the platform key off: only an own key opens a provider.
    expect(await gateway.aiProviderAvailable(OFF, "gemini")).toBe(false)
    await gateway.saveTenantAiCredential({ orgId: OFF, provider: "google_vision", secret: "AIza-org-own-vision-key-01" })
    expect(await gateway.aiKeyFor(OFF, "google_vision", "social")).toMatchObject({ keySource: "tenant" })
    await journaled(ORG, 2)

    const rows = (await usageRows(ORG)).map(({ feature, provider, model, keySource, inputTokens, outputTokens, costUsd }) =>
      ({ feature, provider, model, keySource, inputTokens, outputTokens, costUsd }))
    expect(rows).toEqual(expect.arrayContaining([
      // $0.75 in, $3.75 out per million.
      { feature: "phone-line", provider: "gemini", model: "gemini-3.8-flash", keySource: "platform", inputTokens: 1000, outputTokens: 200, costUsd: expect.closeTo(0.0015, 12) },
      { feature: "call-transcription", provider: "openai", model: "whisper-1", keySource: "tenant", inputTokens: 0, outputTokens: 0, costUsd: 0.009 },
    ]))
    expect(rows).toHaveLength(2)
  })

  it("journals a closed voice session by its billed length, on the key the organization holds", async () => {
    const voiceBudget = await import("@/lib/ai/voice/budget")
    const started = new Date()
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 120, started))
    await gateway.saveTenantAiCredential({ orgId: ORG, provider: "gemini", secret: "org-own-gemini-key-000001" })
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 60, started))
    // A session that never connected costs nothing and writes nothing.
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 0, started))

    const rows = (await usageRows(ORG)).map(({ feature, provider, keySource, costUsd, estimated }) => ({ feature, provider, keySource, costUsd, estimated }))
    // $0.124 a minute — what the one conversation settled with Google's count cost — and marked as an estimate.
    expect(rows).toEqual(expect.arrayContaining([
      { feature: "voice-assistant", provider: "gemini", keySource: "platform", costUsd: expect.closeTo(0.248, 12), estimated: true },
      { feature: "voice-assistant", provider: "gemini", keySource: "tenant", costUsd: expect.closeTo(0.124, 12), estimated: true },
    ]))
    expect(rows).toHaveLength(2)
  })
  it("prices a voice session by Google's token count when the console sends it, never below its incoming audio", async () => {
    const voiceBudget = await import("@/lib/ai/voice/budget")
    const started = new Date()
    // Two turns of a real conversation: the context billed twice, text and audio apart.
    const usage = { textIn: 18_000, audioIn: 1_200, textOut: 40, audioOut: 900, turns: 2 }
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 60, started, usage))
    // A console that reports almost nothing still pays a minute of incoming audio.
    const tiny = { textIn: 1, audioIn: 0, textOut: 0, audioOut: 0, turns: 1 }
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 60, started, tiny))

    const rows = (await usageRows(ORG))
      .sort((a, b) => b.costUsd - a.costUsd)
      .map(({ feature, model, inputTokens, outputTokens, costUsd, estimated }) => ({ feature, model, inputTokens, outputTokens, costUsd, estimated }))
    expect(rows).toEqual([
      { feature: "voice-assistant", model: "gemini-live", inputTokens: 19_200, outputTokens: 940, estimated: false,
        costUsd: expect.closeTo((18_000 * 0.75 + 1_200 * 3 + 40 * 4.5 + 900 * 12) / 1e6, 12) },
      { feature: "voice-assistant", model: "gemini-live", inputTokens: 1, outputTokens: 0, costUsd: expect.closeTo(0.0045, 12), estimated: false },
    ])
  })

  it("prices a conversation the model never took a turn in by its listening, not by the per-minute estimate", async () => {
    const voiceBudget = await import("@/lib/ai/voice/budget")
    const liveUsage = await import("@/lib/ai/voice/live-usage")
    // What the console sends when Google sent it no usageMetadata at all.
    const silent = liveUsage.parseLiveUsage(JSON.parse(JSON.stringify(liveUsage.EMPTY_LIVE_USAGE)))
    expect(silent).not.toBeNull()
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 60, new Date(), silent))
    const [row, ...more] = await usageRows(ORG)
    expect(more).toEqual([])
    // A minute of incoming audio at $3 a million — 27 times less than the $0.124 of a lost count.
    expect(row).toMatchObject({ feature: "voice-assistant", inputTokens: 0, outputTokens: 0, estimated: false })
    expect(row.costUsd).toBeCloseTo(0.0045, 12)
  })

  it("prices the tokens Google gave no modality as text, and shows every token in the row", async () => {
    const voiceBudget = await import("@/lib/ai/voice/budget")
    // The 62-second stand call as a console that knows the split adds it up (lib-voice-call-spend.test.ts).
    const usage = { textIn: 48_434, audioIn: 5_156, otherIn: 4_484, textOut: 1_140, audioOut: 596, otherOut: 267, turns: 4 }
    await rls.runWithTenant(ORG, () => voiceBudget.settleVoiceSeconds(ORG, "user-1", 300, 62, new Date(), usage))
    const [row, ...more] = await usageRows(ORG)
    expect(more).toEqual([])
    expect(row).toMatchObject({ feature: "voice-assistant", inputTokens: 58_074, outputTokens: 2_003, estimated: false })
    expect(row.costUsd).toBeCloseTo(0.06864, 9)
  })

  it("journals a phone call that ran on the organization's own Gemini key as its own spend, outside the platform's limit", async () => {
    // Owner, 2026-11-23: «если клиент говорит „я сам буду платить“ — заменять на его ключ».
    const spend = await import("@/lib/voice-agent/call-spend")
    const live = { textIn: 48_434, audioIn: 5_156, otherIn: 4_484, textOut: 1_140, audioOut: 596, otherOut: 267, turns: 4 }
    const tts = { requests: 6, chars: 410, audioSeconds: 60 }
    const at = new Date("2026-11-22T12:00:00Z")
    await rls.runWithRlsBypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { aiMonthlyBudgetUsd: 0.05 } } }))

    // The station says the conversation ran on the CRM's token, but the organization holds no key:
    // a station's word alone makes nothing «own».
    spend.journalLineCallSpend(ORG, { durationSeconds: 62, usage: { auth: "token", live } }, undefined, at)
    await journaled(ORG, 1)
    expect((await usageRows(ORG)).map((row) => row.keySource)).toEqual(["platform"])
    await rls.runWithRlsBypass(() => prisma.aiUsage.deleteMany({}))

    // With its own key: the conversation is its own spend, the speech is still the platform's.
    await gateway.saveTenantAiCredential({ orgId: ORG, provider: "gemini", secret: "org-own-gemini-key-000001" })
    spend.journalLineCallSpend(ORG, { durationSeconds: 62, usage: { auth: "token", live, tts } }, undefined, at)
    spend.journalAiCallSpend(ORG, { durationSeconds: 120, usage: { auth: "token" } }, undefined, at)
    // A call of the same organization that ran on the station's key (an older core, or a token Google refused).
    spend.journalPhoneAgentCallSpend(ORG, { durationSeconds: 62, usage: { live } }, undefined, at)
    await journaled(ORG, 4)
    const rows = (await usageRows(ORG))
      .map(({ feature, model, keySource, costUsd, estimated }) => ({ feature, model, keySource, costUsd: Math.round(costUsd * 1e5) / 1e5, estimated }))
      .sort((a, b) => `${a.feature}${a.model}`.localeCompare(`${b.feature}${b.model}`))
    expect(rows).toEqual([
      { feature: "ai-call", model: "gemini-3.8-live", keySource: "tenant", costUsd: 0.08, estimated: true },
      { feature: "phone-agent", model: "gemini-3.8-live", keySource: "platform", costUsd: 0.06864, estimated: false },
      { feature: "phone-line", model: "gemini-3.8-flash-tts", keySource: "platform", costUsd: 0.0135, estimated: false },
      { feature: "phone-line", model: "gemini-3.8-live", keySource: "tenant", costUsd: 0.06864, estimated: false },
    ])
    // The platform's monthly limit counts the platform's rows alone: $0.06864 + $0.0135, not the $0.14864 on the own key.
    const budget_ = await rls.runWithTenant(ORG, () => budget.checkAiBudget(ORG))
    expect(budget_.spent).toBeCloseTo(0.082, 3)
    // And the report says whose key each row ran on.
    const report = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Asia/Baku" })
    expect(report.rows.filter((row) => row.keySource === "tenant").map((row) => row.feature).sort()).toEqual(["ai-call", "phone-line"])
  })

  it("journals the line's second ear on the organization's own Google Cloud key once it has entered one", async () => {
    // Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… будем его API подключать, каждый
    // тенант отдельно». The key is a service-account file; the screen is shown its project, never the key.
    const marker = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj"
    const file = JSON.stringify({ type: "service_account", project_id: "client-project-1",
      client_email: "line@client-project-1.iam.gserviceaccount.com",
      private_key: `-----BEGIN PRIVATE KEY-----\n${marker}\n-----END PRIVATE KEY-----\n` }) // gitleaks:allow — not a key
    const phrase = { model: "chirp_3", costUsd: 0.004 }

    await gateway.journalAiCallOnCurrentKey(ORG, "google_speech", "phone-line", phrase)
    const saved = await gateway.saveTenantAiCredential({ orgId: ORG, provider: "google_speech", secret: file, hint: "client-project-1", status: "ok" })
    expect(saved).toEqual({ keyHint: "client-project-1", status: "ok" })
    await gateway.journalAiCallOnCurrentKey(ORG, "google_speech", "phone-line", phrase)
    await gateway.journalAiCallOnCurrentKey(OTHER, "google_speech", "phone-line", phrase)

    expect((await usageRows(ORG)).map((row) => row.keySource).sort()).toEqual(["platform", "tenant"])
    expect((await usageRows(OTHER)).map((row) => row.keySource)).toEqual(["platform"])
    // The file is sealed like any key, read back whole only for a call, and listed by its project.
    const [raw] = await rls.runWithRlsBypass(() => prisma.$queryRaw<Array<{ secret: string; keyHint: string }>>`
      SELECT secret, "keyHint" FROM tenant_ai_credentials WHERE "organizationId" = ${ORG} AND provider = 'google_speech'`)
    expect(raw.secret).not.toContain(marker)
    expect(raw.secret).toMatch(/^v2:/)
    expect(raw.keyHint).toBe("client-project-1")
    expect((await gateway.tenantAiAccess(ORG, "google_speech")).secret).toBe(file)
    expect(JSON.stringify(await gateway.listTenantAiCredentials(ORG))).not.toContain(marker)
    expect((await gateway.tenantAiAccess(OTHER, "google_speech")).secret).toBeNull()
    // And the report says whose key each phrase ran on.
    const report = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Asia/Baku" })
    expect(report.rows.filter((row) => row.provider === "google_speech").map((row) => row.keySource).sort()).toEqual(["platform", "tenant"])
  })

  it("journals a phone call the station counted no tokens for as an estimate, in a report row of its own", async () => {
    const spend = await import("@/lib/voice-agent/call-spend")
    // An organization's own AI call of three minutes, and one the day the station counts its tokens.
    spend.journalAiCallSpend(ORG, { durationSeconds: 180 })
    spend.journalAiCallSpend(ORG, { durationSeconds: 62,
      usage: { live: { textIn: 48_434, audioIn: 5_156, otherIn: 4_484, textOut: 1_140, audioOut: 596, otherOut: 267, turns: 4 } } })
    // The order line: counted by the station as it reports today, with its speech.
    spend.journalLineCallSpend(ORG, { durationSeconds: 62, usage: {
      live: { model: "gemini-3.8-live", textIn: 48_434, audioIn: 9_640, textOut: 1_140, audioOut: 863, turns: 4 },
      tts: { model: "gemini-3.8-flash-tts", requests: 6, chars: 410, audioSeconds: 60 } } }, undefined, new Date("2026-11-22T12:00:00Z"))
    await journaled(ORG, 4)

    const report = await gateway.aiSpendReport(ORG, { granularity: "day", range: "7d", timeZone: "Asia/Baku" })
    const rows = report.rows.map(({ feature, model, keySource, calls, inputTokens, outputTokens, costUsd, estimated }) =>
      ({ feature, model, keySource, calls, inputTokens, outputTokens, costUsd, estimated }))
    expect(rows).toEqual([
      // Three minutes at $0.05 a minute, no tokens: the page marks it «оценка».
      { feature: "ai-call", model: "gemini-3.8-live", keySource: "platform", calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0.15, estimated: true },
      { feature: "phone-line", model: "gemini-3.8-live", keySource: "platform", calls: 1, inputTokens: 58_074, outputTokens: 2_003, costUsd: 0.080732, estimated: false },
      { feature: "ai-call", model: "gemini-3.8-live", keySource: "platform", calls: 1, inputTokens: 58_074, outputTokens: 2_003, costUsd: 0.06864, estimated: false },
      // A minute of speech in November 2026.
      { feature: "phone-line", model: "gemini-3.8-flash-tts", keySource: "platform", calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0.0135, estimated: false },
    ])
    expect(report.totals.costUsd).toBeCloseTo(0.15 + 0.080732 + 0.06864 + 0.0135, 6)
  })
})

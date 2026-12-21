/**
 * Da Vinci's past conversations on a real Postgres connected as an application role without BYPASSRLS, the two tables
 * under the tenant policy — the real chat route, list, card and delete; only the browser session and the model are
 * stand-ins (owner 2026-12-14: «Да, сделай» to the list on the left).
 *
 *  - A question with its answer is kept, sealed, and comes back as it stood; the next one joins the same conversation.
 *  - A refused question and one asked without a conversation leave nothing.
 *  - A colleague, the administrator and another organization neither see, continue nor delete it.
 *  - An action card tells how it ended, not how it stood when it was written.
 *  - Phones hidden from a person are hidden in the conversation read later too.
 *  - Deleting a conversation, or the person, takes the questions with it.
 *  - A question about sales is answered with the records by name: links only to those the person may open, the buttons
 *    of their sections, and all of it as it stood when the conversation is opened again.
 *  - The AI journal of the «Da Vinci Center» keeps staff questions apart and without their words, old rows included;
 *    the migration that wipes those words takes the staff rows of every organization and nothing else.
 *
 * Set DAVINCI_CONVERSATIONS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Record discussion database gate»),
 * where `DAVINCI_CONVERSATIONS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DAVINCI_CONVERSATIONS_TEST_DATABASE_URL
if (!adminUrl && process.env.DAVINCI_CONVERSATIONS_DB_GATE === "required") {
  throw new Error("DAVINCI_CONVERSATIONS_TEST_DATABASE_URL is required by the Da Vinci conversations database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.DAVINCI_CONVERSATIONS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `davinci_conversations_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "davinci-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ANTHROPIC_API_KEY = "test-key"
  process.env.NEXTAUTH_SECRET = "davinci-fixture-only"
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
const model = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  default: function MockAnthropic() { return { messages: { create: model.create, stream: vi.fn() } } },
}))
vi.mock("@/lib/ai/agent-router", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), routeToAgent: async () => ({ agent: null, intent: "general", confidence: 1, isHandoff: false }) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = readFileSync(path.join(ROOT, "prisma/migrations/20270217090000_davinci_conversations/migration.sql"), "utf8")
const WIPE = readFileSync(path.join(ROOT, "prisma/migrations/20270221090000_ai_journal_staff_words_wiped/migration.sql"), "utf8")

const ORG = "org-davinci"
const OTHER = "org-davinci-other"
const NIGAR = "user-dv-nigar"
const LEYLA = "user-dv-leyla"
const ADMIN = "user-dv-admin"
const OUTSIDER = "user-dv-outsider"
const WHO: Record<string, { orgId: string; role: string; name: string }> = {
  [NIGAR]: { orgId: ORG, role: "sales", name: "Nigar Məmmədova" },
  [LEYLA]: { orgId: ORG, role: "manager", name: "Leyla Əliyeva" },
  [ADMIN]: { orgId: ORG, role: "admin", name: "Rəşad Admin" },
  [OUTSIDER]: { orgId: OTHER, role: "admin", name: "Digər Admin" },
}
const CHAT = "11111111-1111-4111-8111-111111111111"
const QUESTION = "Nümunə Klinikasına necə yaxınlaşım?"
const ANSWER = "Əvvəl direktora zəng edin, nömrəsi +994 50 123 45 67."

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
/** Everything but the two tables and pgvector: the tables come from the migration itself. */
function schemaBeforeMigration(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
    .replace(/^model Davinci\w+ \{[\s\S]*?^\}\n/gm, "")
    .split("\n").filter((line) => !/Unsupported\("vector/.test(line) && !/\bDavinci\w+\[\]/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "davinci-schema-")), "schema.prisma")
  writeFileSync(file, schema)
  return file
}

;(scratch ? describe : describe.skip)("Da Vinci's past conversations, on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let chat!: typeof import("@/app/api/v1/ai/chat/route")
  let list!: typeof import("@/app/api/v1/ai/conversations/route")
  let one!: typeof import("@/app/api/v1/ai/conversations/[id]/route")
  let user!: typeof import("@/app/api/v1/users/[id]/route")
  let journal!: typeof import("@/app/api/v1/ai-interaction-logs/route")
  let entry!: typeof import("@/app/api/v1/ai-interaction-logs/[id]/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (userId: string) => {
    const who = WHO[userId]
    session.current = { user: { id: userId, organizationId: who.orgId, role: who.role, email: `${userId}@example.test`, name: who.name } }
  }
  const request = (url: string, method = "GET", body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const answer = async (res: Response): Promise<{ status: number; body: any }> => ({ status: res.status, body: await res.json() })
  const ask = async (who: string, message: string, extra: Record<string, unknown> = { conversationId: CHAT }) => {
    as(who)
    return answer(await chat.POST(request("/api/v1/ai/chat", "POST", { message, locale: "az", history: [], ...extra })))
  }
  const listOf = async (who: string, query = "") => { as(who); return answer(await list.GET(request(`/api/v1/ai/conversations${query}`))) }
  const read = async (who: string, id = CHAT) => { as(who); return answer(await one.GET(request(`/api/v1/ai/conversations/${id}`), { params: Promise.resolve({ id }) })) }
  const remove = async (who: string, id = CHAT) => { as(who); return answer(await one.DELETE(request(`/api/v1/ai/conversations/${id}`, "DELETE"), { params: Promise.resolve({ id }) })) }
  const stored = () => bypass(() => prisma.davinciTurn.findMany({ orderBy: { createdAt: "asc" } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'davinci-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaBeforeMigration(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, MIGRATION)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    chat = await import("@/app/api/v1/ai/chat/route")
    list = await import("@/app/api/v1/ai/conversations/route")
    one = await import("@/app/api/v1/ai/conversations/[id]/route")
    user = await import("@/app/api/v1/users/[id]/route")
    journal = await import("@/app/api/v1/ai-interaction-logs/route")
    entry = await import("@/app/api/v1/ai-interaction-logs/[id]/route")
    await bypass(async () => {
      const modules = { ai: true, crm: true, sales: true, settings: true }
      await prisma.organization.create({ data: { id: ORG, name: "Fanum", slug: ORG, modules, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər", slug: OTHER, modules } })
      for (const [id, who] of Object.entries(WHO)) {
        await prisma.user.create({ data: { id, organizationId: who.orgId, email: `${id}@example.test`, name: who.name, passwordHash: "x", role: who.role } })
      }
    })
  }, 300_000)

  beforeEach(async () => {
    const { resetRateLimit } = await import("@/lib/rate-limit")
    resetRateLimit(`ai:${ORG}`)
    resetRateLimit(`ai:${OTHER}`)
    model.create.mockReset().mockResolvedValue({ content: [{ type: "text", text: ANSWER }], usage: { input_tokens: 10, output_tokens: 5 } })
    await bypass(() => prisma.davinciConversation.deleteMany({}))
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("keeps what was asked and answered, sealed, and gives it back as it stood", async () => {
    const first = await ask(NIGAR, QUESTION)
    expect(first.status).toBe(200)
    expect(first.body.data.reply).toBe(ANSWER)
    expect(first.body.data.conversation).toMatchObject({ id: CHAT, title: QUESTION })
    await ask(NIGAR, "Bəs sonra?")

    const rows = await stored()
    expect(rows).toHaveLength(2)
    const [head] = await bypass(() => prisma.davinciConversation.findMany({}))
    const lying = JSON.stringify([rows, head])
    for (const words of ["Klinika", "direktora", "123 45 67", "Bəs"]) expect(lying).not.toContain(words)

    const seen = await listOf(NIGAR)
    expect(seen.body.data).toMatchObject({ more: false, conversations: [{ id: CHAT, title: QUESTION }] })
    const opened = await read(NIGAR)
    expect(opened.body.data.turns.map((turn: { question: string; reply: string }) => [turn.question, turn.reply])).toEqual([[QUESTION, ANSWER], ["Bəs sonra?", ANSWER]])
  })

  it("keeps nothing of a refused question, nor of one that names no conversation", async () => {
    expect((await ask(NIGAR, QUESTION, {})).status).toBe(200)
    expect((await ask(NIGAR, QUESTION, { conversationId: "../../etc" })).status).toBe(200)
    model.create.mockRejectedValue(new Error("model down"))
    expect((await ask(NIGAR, QUESTION)).status).toBe(500)
    expect(await stored()).toHaveLength(0)
    expect((await listOf(NIGAR)).body.data.conversations).toEqual([])
  })

  it("shows a conversation to nobody but the person who had it", async () => {
    await ask(NIGAR, QUESTION)
    for (const who of [LEYLA, ADMIN, OUTSIDER]) {
      expect((await listOf(who)).body.data.conversations).toEqual([])
      expect((await read(who)).status).toBe(404)
      expect((await remove(who)).status).toBe(404)
      // The same id from somebody else: answered, and written nowhere.
      const guessed = await ask(who, "Orada nə yazılıb?")
      expect(guessed.status).toBe(200)
      expect(guessed.body.data.conversation).toBeUndefined()
    }
    expect((await read(NIGAR)).body.data.turns).toHaveLength(1)
  })

  it("lists the newest first, page by page, and a continued one comes to the top", async () => {
    const { keepTurn } = await import("@/lib/ai/conversations")
    const id = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`
    await rls.runWithTenant(ORG, async () => {
      for (let n = 1; n <= 45; n++) await keepTurn({ orgId: ORG, userId: NIGAR }, { conversationId: id(n), question: `Sual ${n}`, askedAt: new Date(), answer: { reply: "Cavab" } })
    })
    // The same moment for all: the page still neither repeats nor loses one.
    await bypass(() => prisma.davinciConversation.updateMany({ where: { id: { not: id(45) } }, data: { lastAt: new Date("2026-12-01T10:00:00Z") } }))
    const first = (await listOf(NIGAR)).body.data
    expect(first.more).toBe(true)
    const second = (await listOf(NIGAR, `?before=${first.conversations.at(-1).id}`)).body.data
    expect(second.more).toBe(false)
    const all = [...first.conversations, ...second.conversations].map((row: { id: string }) => row.id)
    expect(all[0]).toBe(id(45))
    expect(new Set(all).size).toBe(45)
    await ask(NIGAR, "Davam", { conversationId: id(3) })
    expect((await listOf(NIGAR)).body.data.conversations[0]).toMatchObject({ id: id(3), title: "Sual 3" })
  })

  it("says how an action ended, not how it stood when it was proposed", async () => {
    const { keepTurn } = await import("@/lib/ai/conversations")
    const proposal = (id: string, status: string, hours = 1) => prisma.aiPendingAction.create({ data: { id, organizationId: ORG, userId: NIGAR, toolName: "send_email", toolInput: {}, status, expiresAt: new Date(Date.now() + hours * 3_600_000) } })
    await bypass(async () => { await proposal("dv-wait", "pending"); await proposal("dv-done", "approved"); await proposal("dv-no", "rejected"); await proposal("dv-old", "pending", -1) })
    await rls.runWithTenant(ORG, () => keepTurn({ orgId: ORG, userId: NIGAR }, {
      conversationId: CHAT, question: QUESTION, askedAt: new Date(),
      answer: { reply: "Təsdiq edin", actions: ["dv-wait", "dv-done", "dv-no", "dv-old"].map((pendingActionId) => ({ tool: "send_email", input: {}, status: "pending_approval", pendingActionId })) },
    }))
    expect((await read(NIGAR)).body.data.turns[0].actions.map((action: { status: string }) => action.status)).toEqual(["pending_approval", "executed", "failed", "failed"])
  })

  it("hides the phones in an old conversation once they are hidden from the person", async () => {
    await ask(NIGAR, QUESTION)
    expect(JSON.stringify((await read(NIGAR)).body)).toContain("123 45 67")
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az", hideCustomerPhoneForOperators: true } } }))
    as(NIGAR)
    ;(session.current!.user as Record<string, unknown>).hideCustomerPhoneForOperators = true
    const { status, body } = await answer(await one.GET(request(`/api/v1/ai/conversations/${CHAT}`), { params: Promise.resolve({ id: CHAT }) }))
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { language: "az" } } }))
    expect(status).toBe(200)
    expect(body.data.turns[0].reply).toContain("Əvvəl direktora zəng edin")
    expect(JSON.stringify(body)).not.toContain("123 45 67")
  })

  it("keeps staff questions apart in the AI journal, and never shows their words", async () => {
    await bypass(() => prisma.aiInteractionLog.deleteMany({}))
    await ask(NIGAR, QUESTION)
    const write = (id: string, userMessage: string, extra: Record<string, unknown> = {}, organizationId = ORG) =>
      prisma.aiInteractionLog.create({ data: { id, organizationId, userMessage, aiResponse: `cavab: ${userMessage}`, ...extra } })
    await bypass(async () => {
      // Written before the journal was split: by a Da Vinci agent, and by the plain one that had no type at all.
      await write("old-agent", "Maaşlar necədir?", { agentType: "general" })
      await write("old-plain", "Kim işdən çıxır?")
      await write("old-colon", "salam: müqaviləni göstər")
      await write("bot", "Hesab neçəyədir?", { agentType: "telegram_staff" })
      await write("wa", "Qiymət nə qədərdir?", { sessionId: "s1" })
      await write("ig", "Çatdırılma var?", { agentType: "social_monitoring" })
      await write("triage", "triage:cm123")
      await write("clause", "[contract-extract] contract:cm1")
      await write("draft", "Salam", { agentType: "inbox_learning" })
      await write("foreign", "Başqa şirkət", { sessionId: "s2" }, OTHER)
    })
    const part = async (kind: string) => { as(ADMIN); return (await answer(await journal.GET(request(`/api/v1/ai-interaction-logs?limit=50${kind && `&kind=${kind}`}`)))).body.data }
    const customers = await part("customers")
    expect(customers.counts).toEqual({ customers: 2, staff: 5, system: 3 })
    expect(customers.total).toBe(2)
    expect(customers.logs.map((row: { id: string }) => row.id).sort()).toEqual(["ig", "wa"])
    expect(customers.logs.find((row: { id: string }) => row.id === "wa")).toMatchObject({ userMessage: "Qiymət nə qədərdir?", kind: "customers" })
    expect((await part("system")).logs.map((row: { id: string }) => row.id).sort()).toEqual(["clause", "draft", "triage"])
    const staff = await part("staff")
    expect(staff.logs).toHaveLength(5)
    for (const row of staff.logs) expect(row).toMatchObject({ kind: "staff", userMessage: "", aiResponse: "" })
    for (const words of ["Klinika", "Maaşlar", "işdən", "müqaviləni", "Hesab", "Başqa"]) expect(JSON.stringify(await part(""))).not.toContain(words)
    // The new row does not have the words at all, whoever reads the table.
    const [fresh] = await bypass(() => prisma.aiInteractionLog.findMany({ where: { agentType: "davinci_chat" } }))
    expect(fresh).toMatchObject({ userMessage: "", aiResponse: "", promptTokens: 10, completionTokens: 5 })

    const open = async (id: string) => { as(ADMIN); return (await entry.GET(request(`/api/v1/ai-interaction-logs/${id}`), { params: Promise.resolve({ id }) })).status }
    expect(await open("wa")).toBe(200)
    for (const id of ["old-agent", "old-plain", "bot", fresh.id, "foreign"]) expect(await open(id)).toBe(404)

    // The words of old rows go from the table itself, in every organization; nothing else changes, nor which part a row is in.
    await bypass(() => write("foreign-staff", "Gizli sual", { agentType: "general" }, OTHER))
    const before = await bypass(() => prisma.aiInteractionLog.findMany({ orderBy: { id: "asc" } }))
    sql(scratch!.adminDb, WIPE)
    const after = await bypass(() => prisma.aiInteractionLog.findMany({ orderBy: { id: "asc" } }))
    const words = (rows: typeof before) => Object.fromEntries(rows.map((row: { id: string; userMessage: string; aiResponse: string }) => [row.id, [row.userMessage, row.aiResponse]]))
    const wiped = ["old-agent", "old-plain", "old-colon", "bot", "foreign-staff", fresh.id]
    expect(words(after)).toEqual({ ...words(before), ...Object.fromEntries(wiped.map((id) => [id, ["", ""]])) })
    expect(after.map(({ userMessage, aiResponse, ...rest }: Record<string, unknown>) => rest)).toEqual(before.map(({ userMessage, aiResponse, ...rest }: Record<string, unknown>) => rest))
    expect((await part("customers")).counts).toEqual(customers.counts)
    sql(scratch!.adminDb, WIPE)
  })

  describe("records by name", () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000)
    const everything = { ai: true, crm: true, boards: true, sales: true, finance: true, support: true, settings: true }
    /** The model reads with these tools, then writes `reply` from what they returned. */
    const reads = (tools: Array<{ name: string; input?: unknown }>, reply: (results: string) => string) => {
      model.create.mockReset().mockImplementation(async (params: { messages: Array<{ role: string; content: unknown }> }) => {
        const last = params.messages.at(-1)!
        const results = Array.isArray(last.content) && last.content.some((block: { type: string }) => block.type === "tool_result") ? JSON.stringify(last.content) : null
        return results
          ? { content: [{ type: "text", text: reply(results) }], usage: { input_tokens: 10, output_tokens: 5 } }
          : { content: tools.map((tool, n) => ({ type: "tool_use", id: `t${n}`, name: tool.name, input: tool.input ?? {} })), usage: { input_tokens: 10, output_tokens: 5 } }
      })
    }
    const returned = () => {
      const { messages } = model.create.mock.calls.at(-1)![0] as { messages: Array<{ content: Array<{ type: string; content: string }> }> }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return messages.at(-1)!.content.filter((block) => block.type === "tool_result").map((block) => JSON.parse(block.content) as any)
    }

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.organization.update({ where: { id: ORG }, data: { modules: everything } })
        await prisma.pipelineStage.createMany({ data: [["NEW", "Yeni", false, false], ["SENT", "Təklif göndərilib", false, false], ["WON", "Qazanıldı", true, false], ["LOST", "Uduzdu", false, true]].map(([name, displayName, isWon, isLost], sortOrder) => ({ organizationId: ORG, name: String(name), displayName: String(displayName), isWon: Boolean(isWon), isLost: Boolean(isLost), sortOrder })) })
        await prisma.company.create({ data: { id: "co-nur", organizationId: ORG, name: "Nur Klinikası" } })
        await prisma.contact.create({ data: { id: "c-samir", organizationId: ORG, fullName: "Samir Quliyev" } })
        const deal = (id: string, name: string, data: Record<string, unknown>, organizationId = ORG) => prisma.deal.create({ data: { id, organizationId, name, currency: "AZN", stage: "SENT", ...data } as never })
        await deal("d-big", "CRM tətbiqi", { valueAmount: 48000, companyId: "co-nur", assignedTo: NIGAR, stageChangedAt: day(-3), expectedClose: day(20) })
        await deal("d-still", "Call-mərkəz", { valueAmount: 900, contactId: "c-samir", assignedTo: LEYLA, stageChangedAt: day(-63), expectedClose: day(-12) })
        await deal("d-won", "Bağlanmış iş", { valueAmount: 99000, stage: "WON" })
        await deal("d-foreign", "Başqasının işi", { valueAmount: 70000 }, OTHER)
        await prisma.pipelineStageTransition.create({ data: { organizationId: ORG, dealId: "d-won", fromStage: "SENT", toStage: "WON", transitionType: "won", toAmount: 99000, currency: "AZN", transitionedAt: new Date() } as never })
        await prisma.invoice.create({ data: { id: "i-late", organizationId: ORG, invoiceNumber: "INV-7", title: "CRM", companyId: "co-nur", status: "sent", balanceDue: 1200, totalAmount: 1200, dueDate: day(-9), currency: "AZN" } as never })
        await prisma.lead.create({ data: { id: "l-old", organizationId: ORG, contactName: "Kamran Vəliyev", companyName: "Baku Retail", source: "website", createdAt: day(-6) } })
        await prisma.ticket.create({ data: { id: "t-old", organizationId: ORG, ticketNumber: "T-5", subject: "Giriş işləmir", createdAt: day(-4) } })
        await prisma.task.create({ data: { id: "k-late", organizationId: ORG, title: "Müqaviləni göndər", dueDate: day(-2), assignedTo: LEYLA, createdBy: ADMIN } })
      })
    })

    it("names the deals behind the totals, links them, and keeps the links and the button in the conversation", async () => {
      reads([{ name: "get_pipeline_by_stage" }], (results) => {
        const mark = (id: string) => results.match(new RegExp(`${id}[^}]*?\\\\"link\\\\":\\\\"(r\\d+)`))?.[1]
        return `Ən böyüyü [CRM tətbiqi](${mark("48000")}), dayanıb [Call-mərkəz](${mark("900")}), uydurma [Başqa](r77) və [sayt](https://evil.test/a).`
      })
      const { status, body } = await ask(LEYLA, "Satışlarda vəziyyət necədir?")
      expect(status).toBe(200)
      expect(body.data.reply).toBe("Ən böyüyü [CRM tətbiqi](/deals/d-big), dayanıb [Call-mərkəz](/deals/d-still), uydurma Başqa və sayt.")
      expect(body.data.links).toEqual([{ href: "/deals", label: "Bütün sövdələşmələr" }])

      const { rows } = returned()[0].byName.deals
      expect(rows).toHaveLength(2)
      const still = rows.find((row: { amount: number }) => row.amount === 900)
      expect(still).toMatchObject({ stage: "Təklif göndərilib", daysOnStage: 63, daysPastExpectedClose: 12, client: expect.any(String), namedBecause: ["largest", "longest on its stage", "expected closing date has passed"] })
      // No address, closed deal or other organization's record is put before the model.
      // Customers' names go masked.
      const given = JSON.stringify(returned())
      for (const words of ["/deals/", "Samir", "Nur Klinikası", "Bağlanmış iş", "70000", "Başqasının"]) expect(given).not.toContain(words)

      const turn = (await read(LEYLA)).body.data.turns[0]
      expect(turn).toMatchObject({ reply: body.data.reply, links: body.data.links })
    })

    it("names the invoices, tasks, leads and tickets too, each by the rules of its own list", async () => {
      reads([{ name: "get_overdue" }, { name: "get_leads_summary" }, { name: "describe_section", input: { section: "tickets" } }], () => "Baxın.")
      const { body } = await ask(LEYLA, "Nə gecikir və kimə baxım?")
      const [overdue, leads, tickets] = returned()
      expect(overdue.byName.overdueInvoices.rows[0]).toMatchObject({ number: "INV-7", unpaid: 1200, daysOverdue: 9 })
      expect(overdue.byName.overdueTasks.rows).toHaveLength(1)
      expect(leads.byName.waitingLeads.rows[0]).toMatchObject({ source: "website", owner: null, daysSinceItCame: 6 })
      expect(tickets.byName.openTickets.rows[0]).toMatchObject({ number: "T-5", daysOpen: 4 })
      // It named none of them: the sections of everything it read.
      expect(body.data.links).toHaveLength(3)
      reads([{ name: "get_overdue" }], (results) => `Ödənilməyib: [INV-7](${results.match(/INV-7[^}]*?(r\d+)/)![1]}).`)
      expect((await ask(LEYLA, "Nə ödənilməyib?")).body.data.links).toEqual([{ href: "/invoices", label: "Bütün hesab-fakturalar" }])
    })

    it("names nothing of a module the company does not have, nor of records with a field hidden from the role", async () => {
      await bypass(async () => {
        await prisma.organization.update({ where: { id: ORG }, data: { modules: { ...everything, finance: false } } })
        await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "deal", fieldName: "valueAmount", access: "hidden" } as never })
      })
      const { namedRecords, sectionLinks } = await import("@/lib/ai/chat-records")
      const { RecordLinks } = await import("@/lib/ai/record-links")
      const reader = { orgId: ORG, userId: LEYLA, role: "manager" as const, org: { plan: "enterprise", addons: [], modules: { ...everything, finance: false } }, timezone: "Asia/Baku", now: new Date(), links: new RecordLinks() }
      const [named, buttons] = await rls.runWithTenant(ORG, async () => [await namedRecords(reader, ["deal", "invoice", "lead"]), await sectionLinks(reader, ["invoice", "lead"], "ru")] as const)
      await bypass(async () => {
        await prisma.fieldPermission.deleteMany({})
        await prisma.organization.update({ where: { id: ORG }, data: { modules: everything } })
      })
      expect(Object.keys(named!)).toEqual(["waitingLeads"])
      expect(buttons).toEqual([{ href: "/leads", label: "Все лиды" }])
    })

    it("lists the won deals under a verified report, in the server's own words", async () => {
      reads([{ name: "get_crm_period_report", input: { metric: "sales_won", period: "this_month" } }], () => "uydurma 5")
      const { body } = await ask(LEYLA, "Bu ay neçə sövdələşmə qazanmışıq?")
      expect(body.data.reply).toContain("qazanılmış sövdələşmələr — 1")
      expect(body.data.reply).toContain("- [Bağlanmış iş](/deals/d-won) — 99 000 AZN")
      expect(body.data.reply).not.toContain("uydurma")
      expect(body.data.links).toEqual([{ href: "/deals", label: "Bütün sövdələşmələr" }])
    })
  })

  it("goes with its person, and whenever they delete it", async () => {
    await ask(NIGAR, QUESTION)
    expect((await remove(NIGAR)).status).toBe(200)
    expect(await stored()).toHaveLength(0)
    expect((await read(NIGAR)).status).toBe(404)

    await ask(LEYLA, QUESTION)
    as(ADMIN)
    const gone = await answer(await user.DELETE(request(`/api/v1/users/${LEYLA}`, "DELETE"), { params: Promise.resolve({ id: LEYLA }) } as never))
    expect(gone.status, JSON.stringify(gone.body)).toBe(200)
    expect(await stored()).toHaveLength(0)
  })
})

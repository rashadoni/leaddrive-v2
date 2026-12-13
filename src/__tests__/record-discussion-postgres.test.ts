/**
 * «Müzakirə» of a deal and a contract, on a real Postgres connected as an application role without BYPASSRLS, the
 * new tables under the tenant policy and the CHECKs of their migration — the real routes, the real bell, the real
 * uploads gate and the real deletes; only the browser session, the browser push and the employee bot are stand-ins
 * (owner 2026-12-13, mock «Обсуждение в карточке» — «начинай»).
 *
 *  - What colleagues write is stored sealed; a retry of the same message is the same message.
 *  - Who writes, who is called and whose record it is follow; «no» said once stays «no».
 *  - Called with @ — a push with the record's name and never the words; a follower — one bell row per discussion.
 *  - Only whoever can open the record is offered, called and told; another organization, a reviewer, an API key and
 *    a person with the section hidden read nothing and write nothing.
 *  - «New» is counted from where the reader stopped; reading takes the bell rows with it.
 *  - Only the author changes or removes a message; a removed one keeps neither words nor files.
 *  - A file belongs to its sender until a message names it, then to whoever opens the record.
 *  - A deleted deal takes its discussion and its files with it; so does a deleted contract.
 *  - The database refuses a thread of no record or of two, and words in a removed message.
 *
 * Set RECORD_DISCUSSION_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   RECORD_DISCUSSION_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Record discussion database
 * gate»), where `RECORD_DISCUSSION_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.RECORD_DISCUSSION_TEST_DATABASE_URL
if (!adminUrl && process.env.RECORD_DISCUSSION_DB_GATE === "required") {
  throw new Error("RECORD_DISCUSSION_TEST_DATABASE_URL is required by the record discussion database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.RECORD_DISCUSSION_TEST_DATABASE_URL
  if (!admin) return null
  const name = `record_discussion_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "record-discussion-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))

/** What the server does after it answered: the tests wait for it. */
const later = vi.hoisted(() => ({ work: [] as Promise<unknown>[] }))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => { later.work.push(Promise.resolve().then(task)) },
}))

const pushed = vi.hoisted(() => ({ sent: [] as Array<{ userId: string; title: string; body: string; url: string }> }))
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async (_org: string, userId: string, payload: { title: string; body: string; url: string }) => {
    pushed.sent.push({ userId, title: payload.title, body: payload.body, url: payload.url })
    return { sent: 1, removed: 0 }
  }),
}))
const bot = vi.hoisted(() => ({ sent: [] as Array<{ userId: string; title: string; message: string; path: string }> }))
vi.mock("@/lib/telegram-staff/notify", () => ({
  sendStaffTelegramNotice: vi.fn(async (notice: { userId: string; title: string; message: string; path: string }) => { bot.sent.push(notice); return true }),
}))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePublicUploadsRoot: () => uploads.root, runtimePublicUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
vi.mock("@/lib/public-rate-limit", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  consumePublicRateLimit: vi.fn(async () => ({ allowed: true, unavailable: false, retryAfterSeconds: 0 })),
  acquirePublicConcurrencySlot: vi.fn(async () => ({ allowed: true, unavailable: false, retryAfterSeconds: 0 })),
  releasePublicConcurrencySlot: vi.fn(async () => undefined),
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270208090000_record_discussions"
const RLS_TABLES = ["team_threads", "team_thread_members", "team_messages", "team_message_files", "deals", "contracts", "notifications"]

const ORG = "org-discussion"
const OTHER = "org-discussion-other"
const NIGAR = "user-disc-nigar"
const LEYLA = "user-disc-leyla"
const ELVIN = "user-disc-elvin"
const ADMIN = "user-disc-admin"
const MARKETER = "user-disc-marketer"
const REVIEWER = "user-disc-reviewer"
const OUTSIDER = "user-disc-outsider"
const WHO: Record<string, { orgId: string; role: string; name: string; hiddenModules?: string[] }> = {
  [NIGAR]: { orgId: ORG, role: "sales", name: "Nigar Məmmədova" },
  [LEYLA]: { orgId: ORG, role: "manager", name: "Leyla Əliyeva" },
  [ELVIN]: { orgId: ORG, role: "viewer", name: "Elvin Həsənov" },
  [ADMIN]: { orgId: ORG, role: "admin", name: "Rəşad Admin" },
  // Works here, but nobody opened sales or contracts to them.
  [MARKETER]: { orgId: ORG, role: "manager", name: "Murad Quliyev", hiddenModules: ["sales", "contracts"] },
  [REVIEWER]: { orgId: ORG, role: "reviewer", name: "Kənar Yoxlayan" },
  [OUTSIDER]: { orgId: OTHER, role: "admin", name: "Digər Admin" },
}
const DEAL_NAME = "Nümunə Ticarət — ofis təchizatı"
const SECRET = "Müştəri 8% endirim istəyir. Smetada 5% var idi."
const PDF = Buffer.from("%PDF-1.4\nmarja\n%%EOF")

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "record-discussion-schema-")), "schema.prisma")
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
/** The migration's own CHECKs, as written: `db push` knows none. */
function migrationChecks(): string[] {
  const statements = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n").filter((line) => !line.trim().startsWith("--")).join("\n")
    .split(";").map((statement) => statement.trim()).filter((statement) => /^ALTER TABLE "team_\w+" ADD CONSTRAINT \w*"?\w+_check"/.test(statement))
  if (statements.length !== 3) throw new Error(`expected the migration's three CHECKs, found ${statements.length}`)
  return statements
}

let nextMessage = 0
const clientId = () => `client-message-${++nextMessage}`

;(scratch ? describe : describe.skip)("«Müzakirə» of a record, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  type Section = {
    list: typeof import("@/app/api/v1/deals/[id]/discussion/route")
    message: typeof import("@/app/api/v1/deals/[id]/discussion/messages/[messageId]/route")
    files: typeof import("@/app/api/v1/deals/[id]/discussion/files/route")
    people: typeof import("@/app/api/v1/deals/[id]/discussion/people/route")
  }
  let deals!: Section
  let contracts!: Section
  let dealCard!: typeof import("@/app/api/v1/deals/[id]/route")
  let contractCard!: typeof import("@/app/api/v1/contracts/[id]/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let gate!: typeof import("@/app/api/v1/uploads/[...path]/route")
  let createdDb = false
  let createdRole = false
  let dealId = ""

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (userId: string) => {
    const who = WHO[userId]
    session.current = { user: { id: userId, organizationId: who.orgId, role: who.role, email: `${userId}@example.test`, name: who.name, ...(who.hiddenModules ? { hiddenModules: who.hiddenModules } : {}) } }
  }
  const request = (url: string, method = "GET", body?: unknown) =>
    new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const answer = async (res: Response): Promise<{ status: number; body: any }> => ({ status: res.status, body: await res.json() })
  const settle = async () => { while (later.work.length > 0) await later.work.shift() }

  const read = async (who: string, id = dealId, query = "", section = deals) => { as(who); return answer(await section.list.GET(request(`/d${query}`), { params: Promise.resolve({ id }) })) }
  const say = async (who: string, text: string, extra: Record<string, unknown> = {}, id = dealId, section = deals) => {
    as(who)
    const res = await answer(await section.list.POST(request("/d", "POST", { text, clientMessageId: clientId(), ...extra }), { params: Promise.resolve({ id }) }))
    await settle()
    return res
  }
  const patch = async (who: string, body: unknown, id = dealId) => { as(who); return answer(await deals.list.PATCH(request("/d", "PATCH", body), { params: Promise.resolve({ id }) })) }
  const edit = async (who: string, messageId: string, body: unknown) => {
    as(who)
    const res = await answer(await deals.message.PATCH(request("/d", "PATCH", body), { params: Promise.resolve({ id: dealId, messageId }) }))
    await settle()
    return res
  }
  const remove = async (who: string, messageId: string) => { as(who); return answer(await deals.message.DELETE(request("/d", "DELETE"), { params: Promise.resolve({ id: dealId, messageId }) })) }
  const upload = async (who: string, name: string, bytes: Buffer, id = dealId, section = deals) => {
    as(who)
    const form = new FormData()
    form.append("file", new File([new Uint8Array(bytes)], name))
    return answer(await section.files.POST(request("/d", "POST", form), { params: Promise.resolve({ id }) }))
  }
  const download = async (who: string, url: string) => {
    as(who)
    const res = await gate.GET(request(url), { params: Promise.resolve({ path: url.split("?")[0].replace("/uploads/", "").split("/") }) })
    return { status: res.status, bytes: res.status === 200 ? Buffer.from(await res.arrayBuffer()) : null }
  }
  const bellOf = async (who: string): Promise<Array<{ id: string; title: string; message: string; url: string; isRead: boolean }>> => {
    as(who)
    const res = await answer(await bell.GET(request("/api/v1/notifications"), undefined as never))
    expect(res.status).toBe(200)
    return res.body.data.notifications.filter((row: { entityType: string }) => row.entityType?.endsWith("_discussion"))
  }
  const onDisk = () => (existsSync(path.join(uploads.root, "discussion-files")) ? readdirSync(path.join(uploads.root, "discussion-files")) : [])
  const newDeal = async (assignedTo: string | null = NIGAR) => (await bypass(() => prisma.deal.create({ data: { organizationId: ORG, name: DEAL_NAME, stage: "PROPOSAL", assignedTo } }))).id as string

  beforeAll(async () => {
    uploads.root = mkdtempSync(path.join(tmpdir(), "record-discussion-uploads-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'record-discussion-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    deals = {
      list: await import("@/app/api/v1/deals/[id]/discussion/route"),
      message: await import("@/app/api/v1/deals/[id]/discussion/messages/[messageId]/route"),
      files: await import("@/app/api/v1/deals/[id]/discussion/files/route"),
      people: await import("@/app/api/v1/deals/[id]/discussion/people/route"),
    }
    contracts = {
      list: await import("@/app/api/v1/contracts/[id]/discussion/route"),
      message: await import("@/app/api/v1/contracts/[id]/discussion/messages/[messageId]/route"),
      files: await import("@/app/api/v1/contracts/[id]/discussion/files/route"),
      people: await import("@/app/api/v1/contracts/[id]/discussion/people/route"),
    }
    dealCard = await import("@/app/api/v1/deals/[id]/route")
    contractCard = await import("@/app/api/v1/contracts/[id]/route")
    bell = await import("@/app/api/v1/notifications/route")
    gate = await import("@/app/api/v1/uploads/[...path]/route")
    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Fanum", slug: ORG, modules: { crm: true, sales: true, contracts: true, settings: true }, settings: { language: "az" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər", slug: OTHER, modules: { crm: true, sales: true, contracts: true, settings: true } } })
      for (const [id, who] of Object.entries(WHO)) {
        await prisma.user.create({ data: { id, organizationId: who.orgId, email: `${id}@example.test`, name: who.name, passwordHash: "x", role: who.role, hiddenModules: who.hiddenModules ?? [] } })
      }
    })
  }, 300_000)

  beforeEach(async () => {
    later.work.length = 0
    pushed.sent.length = 0
    bot.sent.length = 0
    const { resetRateLimit } = await import("@/lib/rate-limit")
    for (const who of Object.keys(WHO)) resetRateLimit(`discussion:${who}`)
    await bypass(() => prisma.notification.deleteMany({}))
    dealId = await newDeal()
  })

  afterAll(async () => {
    session.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    if (uploads.root) rmSync(uploads.root, { recursive: true, force: true })
  }, 120_000)

  it("keeps what was said sealed, gives it back to a colleague, and takes a retry for the same message", async () => {
    expect((await read(LEYLA)).body.data).toMatchObject({ total: 0, unread: 0, messages: [], following: false, followers: [] })

    const same = clientId()
    const first = await say(NIGAR, SECRET, { clientMessageId: same })
    const retry = await say(NIGAR, SECRET, { clientMessageId: same })
    expect([first.status, retry.status]).toEqual([201, 200])
    expect(retry.body.data).toEqual({ id: first.body.data.id, repeated: true })

    const rows = await bypass(() => prisma.teamMessage.findMany({ where: { thread: { dealId } } }))
    expect(rows).toHaveLength(1)
    expect(rows[0].body).not.toContain("endirim")
    expect(rows[0].body).toMatch(/^v2:/)

    const seen = (await read(LEYLA)).body.data
    expect(seen.messages).toHaveLength(1)
    expect(seen.messages[0]).toMatchObject({ text: SECRET, author: { id: NIGAR, name: "Nigar Məmmədova" }, edited: false, removed: false, files: [], replyTo: null })
  })

  it("two messages at the very same moment both stay, each later than the one before", async () => {
    await Promise.all([say(NIGAR, "bir"), say(NIGAR, "iki"), say(NIGAR, "üç")])
    const rows = await bypass(() => prisma.teamMessage.findMany({ where: { thread: { dealId } }, orderBy: { createdAt: "asc" } }))
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((row: { createdAt: Date }) => row.createdAt.getTime())).size).toBe(3)
    expect(await bypass(() => prisma.teamThread.count({ where: { dealId } }))).toBe(1)
  })

  it("calls a colleague: a push with the record's name and never the words, and the bell opens the message", async () => {
    const sent = await say(NIGAR, `@Leyla Əliyeva ${SECRET}`, { mentions: [LEYLA] })
    expect(pushed.sent).toEqual([{ userId: LEYLA, title: "Nigar Məmmədova sizi çağırdı", body: DEAL_NAME, url: `/deals/${dealId}?talk=${sent.body.data.id}` }])
    expect(bot.sent.map((notice) => notice.userId)).toEqual([LEYLA])
    expect(JSON.stringify([pushed.sent, bot.sent])).not.toContain("endirim")
    expect(await bellOf(LEYLA)).toMatchObject([{ title: "Nigar Məmmədova sizi çağırdı", message: DEAL_NAME, url: `/deals/${dealId}?talk=${sent.body.data.id}`, isRead: false }])

    // She follows from now on, and the message that called her is her first new one.
    const hers = (await read(LEYLA)).body.data
    expect(hers).toMatchObject({ unread: 1, firstUnreadId: sent.body.data.id, following: true })
    expect(hers.messages[0].mentions).toEqual([{ id: LEYLA, name: "Leyla Əliyeva" }])

    await patch(LEYLA, { readUpTo: sent.body.data.id })
    expect((await bellOf(LEYLA)).map((row) => row.isRead)).toEqual([true])
    expect((await read(LEYLA, dealId, "?summary=1")).body.data).toEqual({ total: 1, unread: 0 })
  })

  it("tells a follower once however many messages came, and whose deal it is — from the first", async () => {
    await say(LEYLA, "Stollar anbardadır")
    await say(LEYLA, "Çatdırılma 3 gün")
    const rows = await bellOf(NIGAR) // the deal is hers: she follows without doing anything
    expect(rows).toMatchObject([{ title: "Leyla Əliyeva yazdı", message: DEAL_NAME, url: `/deals/${dealId}?talk=open` }])
    expect(rows).toHaveLength(1)
    expect(pushed.sent).toEqual([])
    expect((await read(NIGAR, dealId, "?summary=1")).body.data).toEqual({ total: 2, unread: 2 })

    // «No» said once stays «no»: neither a new message nor her own brings her back; a call with @ still reaches her.
    await patch(NIGAR, { following: false })
    await bypass(() => prisma.notification.deleteMany({}))
    await say(NIGAR, "Aydındır")
    await say(LEYLA, "Daha bir xəbər")
    expect(await bellOf(NIGAR)).toEqual([])
    expect((await read(NIGAR)).body.data.following).toBe(false)
    await say(LEYLA, "@Nigar Məmmədova baxın", { mentions: [NIGAR] })
    expect(await bellOf(NIGAR)).toHaveLength(1)
  })

  it("offers, calls and tells only whoever can open the record", async () => {
    as(NIGAR)
    const people = await answer(await deals.people.GET(request("/d"), { params: Promise.resolve({ id: dealId }) }))
    expect(people.body.data.map((person: { id: string }) => person.id).sort()).toEqual([ADMIN, ELVIN, LEYLA].sort())

    // Named by hand in the request: no row, no bell, no push, and the text stays text.
    const sent = await say(NIGAR, "@Murad Quliyev @Digər Admin @Kənar Yoxlayan salam", { mentions: [MARKETER, OUTSIDER, REVIEWER] })
    expect(sent.status).toBe(201)
    expect(pushed.sent).toEqual([])
    expect((await read(LEYLA)).body.data.messages[0].mentions).toEqual([])
    expect((await bypass(() => prisma.teamThreadMember.findMany({ where: { thread: { dealId } } }))).map((row: { userId: string }) => row.userId)).toEqual([NIGAR])
    // An id without its «@Name» in the text calls nobody.
    await say(NIGAR, "adsız", { mentions: [LEYLA] })
    expect(pushed.sent).toEqual([])
  })

  it("lets in whoever only reads the deal, and nobody to whom it is closed", async () => {
    expect((await say(ELVIN, "Marja 12%-ə düşür")).status).toBe(201)

    for (const who of [MARKETER, REVIEWER, OUTSIDER]) {
      const refused = [await read(who), await say(who, "salam"), await patch(who, { following: true }), await upload(who, "a.pdf", PDF)]
      expect(refused.map((res) => res.status).every((status) => status === 403 || status === 404), `${who}: ${refused.map((res) => res.status)}`).toBe(true)
      expect(JSON.stringify(refused)).not.toContain("Marja")
    }
    expect(await bypass(() => prisma.teamMessage.count({ where: { thread: { dealId } } }))).toBe(1)
  })

  it("quotes the message answered, and «new» begins where the reader stopped", async () => {
    const question = await say(NIGAR, SECRET)
    await say(LEYLA, "7% ver, amma avans 50% olsun", { replyToId: question.body.data.id })
    const second = await say(ELVIN, "Hesablamanı əlavə etdim")
    const hers = (await read(NIGAR)).body.data
    expect(hers.messages[1].replyTo).toMatchObject({ id: question.body.data.id, text: SECRET, removed: false, author: { name: "Nigar Məmmədova" } })
    expect(hers).toMatchObject({ unread: 2, firstUnreadId: hers.messages[1].id })

    await patch(NIGAR, { readUpTo: hers.messages[1].id })
    expect((await read(NIGAR)).body.data).toMatchObject({ unread: 1, firstUnreadId: second.body.data.id })
    // Never backwards.
    await patch(NIGAR, { readUpTo: question.body.data.id })
    expect((await read(NIGAR)).body.data.unread).toBe(1)
    // An answer to a message of another deal is not an answer.
    const elsewhere = await newDeal()
    expect((await say(LEYLA, "?", { replyToId: question.body.data.id }, elsewhere)).body.code).toBe("REPLY_GONE")
  })

  it("only the author changes a message, and somebody called by the change is told then", async () => {
    const sent = await say(NIGAR, "Baxın")
    expect((await edit(LEYLA, sent.body.data.id, { text: "başqa söz" })).status).toBe(403)
    expect((await edit(NIGAR, sent.body.data.id, { text: "   " })).body.code).toBe("EMPTY")
    expect((await edit(NIGAR, sent.body.data.id, { text: "@Leyla Əliyeva baxın", mentions: [LEYLA] })).status).toBe(200)
    expect(pushed.sent.map((push) => push.userId)).toEqual([LEYLA])
    await edit(NIGAR, sent.body.data.id, { text: "@Leyla Əliyeva zəhmət olmasa baxın" })
    expect(pushed.sent).toHaveLength(1) // called already
    expect((await read(LEYLA)).body.data).toMatchObject({ unread: 1, messages: [{ text: "@Leyla Əliyeva zəhmət olmasa baxın", edited: true, mentions: [{ id: LEYLA }] }] })
  })

  it("a removed message leaves neither its words nor its files, and stays in its place", async () => {
    const file = await upload(NIGAR, "marja.pdf", PDF)
    const sent = await say(NIGAR, SECRET, { fileIds: [file.body.data.id] })
    await say(LEYLA, "Gördüm", { replyToId: sent.body.data.id })
    expect(onDisk()).toHaveLength(1)

    expect((await remove(LEYLA, sent.body.data.id)).status).toBe(403)
    expect((await remove(NIGAR, sent.body.data.id)).status).toBe(200)
    expect(onDisk()).toEqual([])
    const seen = (await read(LEYLA)).body.data
    expect(seen.total).toBe(1)
    expect(seen.messages[0]).toMatchObject({ removed: true, text: null, files: [], mentions: [] })
    expect(seen.messages[1].replyTo).toMatchObject({ removed: true, text: null })
    expect((await edit(NIGAR, sent.body.data.id, { text: "geri" })).body.code).toBe("REMOVED")
  })

  it("a file is its sender's until a message names it, then belongs to whoever opens the deal — sealed on the disk", async () => {
    const file = (await upload(NIGAR, "marja-hesablaması.pdf", PDF)).body.data
    expect(file).toMatchObject({ name: "marja-hesablaması.pdf", size: PDF.length, mimeType: "application/pdf" })
    expect(readFileSync(path.join(uploads.root, "discussion-files", onDisk()[0])).includes("marja")).toBe(false)
    expect((await download(LEYLA, file.url)).status).toBe(404)
    // Somebody else cannot put it into their message.
    expect((await say(LEYLA, "mənim", { fileIds: [file.id] })).body.code).toBe("FILES_GONE")

    expect((await say(NIGAR, "", { fileIds: [file.id] })).status).toBe(201)
    const opened = await download(LEYLA, file.url)
    expect(opened.status).toBe(200)
    expect(opened.bytes!.equals(PDF)).toBe(true)
    for (const who of [MARKETER, REVIEWER, OUTSIDER]) expect((await download(who, file.url)).status, who).toBe(404)

    expect((await upload(NIGAR, "virus.exe", PDF)).body).toMatchObject({ code: "FILE", refusal: "type" })
    expect((await upload(NIGAR, "foto.png", PDF)).body).toMatchObject({ code: "FILE", refusal: "content" })
    expect((await say(NIGAR, "  ")).body.code).toBe("EMPTY")
    expect((await say(NIGAR, "a".repeat(4001))).body.code).toBe("TOO_LONG")
  })

  it("gives the newest page, the pages above it, and everything from the message a notice opens", async () => {
    const ids: string[] = []
    for (let index = 0; index < 60; index += 1) {
      const { resetRateLimit } = await import("@/lib/rate-limit")
      resetRateLimit(`discussion:${NIGAR}`)
      ids.push((await say(NIGAR, `mesaj ${index}`)).body.data.id)
    }
    const page = (await read(ELVIN)).body.data
    expect(page.messages).toHaveLength(50)
    expect(page.messages.at(-1).text).toBe("mesaj 59")
    expect(page.older).toBe(true)
    const above = (await read(ELVIN, dealId, `?before=${page.messages[0].id}`)).body.data
    expect(above.messages.map((message: { id: string }) => message.id)).toEqual(ids.slice(0, 10))
    expect(above.older).toBe(false)
    expect((await read(ELVIN, dealId, `?from=${ids[3]}`)).body.data.messages[0].id).toBe(ids[3])
  }, 60_000)

  it("slows down somebody writing thirty messages a minute", async () => {
    const statuses: number[] = []
    for (let index = 0; index < 31; index += 1) statuses.push((await say(NIGAR, `${index}`)).status)
    expect(statuses.slice(0, 30).every((status) => status === 201)).toBe(true)
    expect(statuses[30]).toBe(429)
  }, 60_000)

  it("a contract has the same discussion, and a deleted record takes its own with it", async () => {
    const contract = await bypass(() => prisma.contract.create({ data: { organizationId: ORG, contractNumber: "2026-118", title: "Avadanlıq təchizatı", type: "service_agreement", status: "draft", createdBy: NIGAR } }))
    const file = await upload(LEYLA, "layihe.pdf", PDF, contract.id, contracts)
    const sent = await say(LEYLA, "@Nigar Məmmədova 4-cü bənd", { mentions: [NIGAR], fileIds: [file.body.data.id] }, contract.id, contracts)
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(await bellOf(NIGAR)).toMatchObject([{ message: "2026-118 · Avadanlıq təchizatı", url: `/contracts/${contract.id}?talk=${sent.body.data.id}` }])
    await say(NIGAR, SECRET)
    expect(await bypass(() => prisma.teamThread.count({ where: { OR: [{ contractId: contract.id }, { dealId }] } }))).toBe(2)

    as(ADMIN)
    expect((await contractCard.DELETE(request("/c", "DELETE"), { params: Promise.resolve({ id: contract.id }) })).status).toBe(200)
    expect((await dealCard.DELETE(request("/d", "DELETE"), { params: Promise.resolve({ id: dealId }) })).status).toBe(200)
    expect(await bypass(() => prisma.teamThread.count({ where: { OR: [{ contractId: contract.id }, { dealId }] } }))).toBe(0)
    expect(await bypass(() => prisma.teamMessage.count({ where: { id: sent.body.data.id } }))).toBe(0)
    expect(existsSync(path.join(uploads.root, "discussion-files", file.body.data.url.split("/").pop()))).toBe(false)
  })

  it("the database itself refuses a thread of no record or of two, and words in a removed message", async () => {
    const contract = await bypass(() => prisma.contract.create({ data: { organizationId: ORG, contractNumber: "2026-119", title: "X", type: "nda", status: "draft" } }))
    await expect(bypass(() => prisma.teamThread.create({ data: { organizationId: ORG } }))).rejects.toThrow(/team_threads_one_record_check/)
    await expect(bypass(() => prisma.teamThread.create({ data: { organizationId: ORG, dealId, contractId: contract.id } }))).rejects.toThrow(/team_threads_one_record_check/)
    const sent = await say(NIGAR, SECRET)
    await expect(bypass(() => prisma.teamMessage.update({ where: { id: sent.body.data.id }, data: { deletedAt: new Date() } }))).rejects.toThrow(/team_messages_removed_check/)
  })
})

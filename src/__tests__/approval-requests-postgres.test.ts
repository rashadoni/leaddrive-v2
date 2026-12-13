/**
 * «Sorğular» — a person asks, the right person decides (docs/module-plans/sign-approvals.md, step 2;
 * owner 2026-12-13) — on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the tenant policy and everything the migration adds beside them. The routes, the
 * permission and module gate, the bell, the employees' bot and the files on disk are the real ones;
 * the browser session, the browser push and Telegram (`fetch`) are stand-ins that are read back.
 *
 *  - The people who decide are found from the card («Rəhbəri»), the kind and the amount; nobody
 *    decides their own request; no manager means administrators.
 *  - Two presses at once, in the CRM and in Telegram, make one decision; a press on a step that has
 *    moved passes nothing.
 *  - A deputy decides while the approver is away, and the record says for whom.
 *  - A refusal carries a reason; a question and its answer reach each other.
 *  - A request is seen by its author, the people of the steps it has reached and administrators.
 *  - What was asked cannot change after it is sent, and what happened cannot be rewritten.
 *
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   APPROVAL_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped; CI and the deploy run it with APPROVAL_REQUESTS_DB_GATE=required.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.APPROVAL_REQUESTS_TEST_DATABASE_URL
if (!adminUrl && process.env.APPROVAL_REQUESTS_DB_GATE === "required") throw new Error("APPROVAL_REQUESTS_TEST_DATABASE_URL is required by the approval requests database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.APPROVAL_REQUESTS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `approvals_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "approvals-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async (original) => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
vi.mock("@/lib/push-send", async (original) => ({ ...(await original<typeof import("@/lib/push-send")>()), sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })) }))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-ask"
const OTHER = "org-ask-other"
// rauf — the director (admin), aysel — the manager of elvin, nigar — a colleague, tural — has no manager
const ROLE: Record<string, string> = { rauf: "admin", aysel: "manager", elvin: "sales", nigar: "sales", tural: "support" }
const BOT_TOKEN = "777000111:AAH-the-staff-bot-token-xxxxxxxxxxx"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "approvals-schema-")), "schema.prisma")
  writeFileSync(file, readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const migration = (name: string) => readFileSync(path.join(ROOT, "prisma/migrations", name, "migration.sql"), "utf8").split("\n").filter((line) => !line.trim().startsWith("--")).join("\n")
/** What `db push` leaves out of the migration: CHECKs, triggers, the partial index, the tenant policy. */
function leftovers(text: string): string {
  const functions = text.match(/CREATE OR REPLACE FUNCTION[\s\S]*?LANGUAGE plpgsql;/g) ?? []
  const rest = text.replace(/CREATE OR REPLACE FUNCTION[\s\S]*?LANGUAGE plpgsql;/g, "").split(/;\s*(?:\n|$)/).map((s) => s.trim())
  const wanted = (s: string) => (/ADD CONSTRAINT/.test(s) && /\bCHECK\b/.test(s)) || /DROP CONSTRAINT/.test(s) || /^CREATE TRIGGER/.test(s) || /_one_active_idx/.test(s) || /ROW LEVEL SECURITY/.test(s) || /^CREATE POLICY/.test(s)
  return [...functions, ...rest.filter(wanted).map((s) => `${s};`)].join("\n")
}
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer<<>>\n%%EOF")

;(scratch ? describe : describe.skip)("«Sorğular» on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/requests/route")
  let one!: typeof import("@/app/api/v1/requests/[id]/route")
  let decideRoute!: typeof import("@/app/api/v1/requests/[id]/decide/route")
  let askRoute!: typeof import("@/app/api/v1/requests/[id]/ask/route")
  let answerRoute!: typeof import("@/app/api/v1/requests/[id]/answer/route")
  let withdrawRoute!: typeof import("@/app/api/v1/requests/[id]/withdraw/route")
  let fileRoute!: typeof import("@/app/api/v1/requests/[id]/files/[fileId]/route")
  let countRoute!: typeof import("@/app/api/v1/requests/count/route")
  let decidersRoute!: typeof import("@/app/api/v1/requests/deciders/route")
  let typesRoute!: typeof import("@/app/api/v1/requests/types/route")
  let typeRoute!: typeof import("@/app/api/v1/requests/types/[key]/route")
  let bell!: typeof import("@/app/api/v1/notifications/route")
  let userRoute!: typeof import("@/app/api/v1/users/[id]/route")
  let staff!: typeof import("@/lib/telegram-staff/handle-update")
  let reminders!: typeof import("@/lib/requests/reminders")
  let outcomes!: typeof import("@/lib/requests/outcome")
  let signRoute!: typeof import("@/app/api/v1/requests/[id]/sign/route")
  let pdfRoute!: typeof import("@/app/api/v1/requests/[id]/pdf/route")
  let createdDb = false
  let createdRole = false
  const tg: Array<{ method: string; body: Record<string, unknown> }> = []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (who: string) => {
    const org = who === "other" ? OTHER : ORG
    session.current = { user: { id: who, organizationId: org, role: who === "other" ? "admin" : ROLE[who], email: `${who}@ask.test`, name: who } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const read = async (res: Response) => ({ status: res.status, body: await res.json() })
  const p = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) })
  let keys = 0
  async function ask(who: string, data: Record<string, unknown>, files: Array<[string, Buffer]> = [], requestKey = `key-${++keys}-aaaa`) {
    as(who)
    const form = new FormData()
    form.set("data", JSON.stringify({ requestKey, ...data }))
    for (const [name, bytes] of files) form.append("files", new File([new Uint8Array(bytes)], name))
    return read(await list.POST(new NextRequest("http://localhost:3000/api/v1/requests", { method: "POST", body: form })))
  }
  const get = async (who: string, id: string) => { as(who); return read(await one.GET(req(`/api/v1/requests/${id}`), p({ id }))) }
  const stepOf = async (id: string) => (await bypass(() => prisma.approvalStep.findFirst({ where: { requestId: id, status: "active" }, select: { id: true } })))?.id as string
  const decide = async (who: string, id: string, stepId: string, decision: "approve" | "reject", text?: string) => {
    as(who)
    return read(await decideRoute.POST(req(`/api/v1/requests/${id}/decide`, "POST", { stepId, decision, ...(text ? { text } : {}) }), p({ id })))
  }
  const bellOf = async (who: string): Promise<string[]> => {
    as(who)
    const res = await read(await bell.GET(req("/api/v1/notifications")))
    const rows = (Array.isArray(res.body.data) ? res.body.data : res.body.data.notifications) as Array<{ title: string; message: string; entityType: string }>
    return rows.filter((n) => n.entityType === "approval_request").map((n) => `${n.title} | ${n.message}`)
  }
  const waiting = async (who: string) => { as(who); return (await read(await countRoute.GET(req("/api/v1/requests/count")))).body.data.waiting as number }
  const expense = (title: string, amount: number) => ({ typeKey: "expense", title, amount })
  /** The bot's card about this request: it goes out after the answer to the browser, so it is waited for. */
  const cardAbout = async (title: string) => {
    for (let turn = 0; turn < 100; turn++) {
      const card = tg.find((c) => c.method === "sendMessage" && JSON.stringify(c.body.reply_markup ?? "").includes("r:") && String(c.body.text).includes(title))
      // the message's number is written on the row right after Telegram answers
      if (card && (await bypass(() => prisma.telegramStaffAction.count({ where: { id: cardId(card.body), payload: { path: ["messageId"], gt: 0 } } })))) return card.body
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`no card about «${title}»`)
  }
  const cardId = (body: Record<string, unknown>) => /"r:([^:"]+):ok"/.exec(JSON.stringify(body))![1]
  let update = 0
  const telegram = async (from: number, event: { press?: string; text?: string }) => {
    const bot = await bypass(() => prisma.telegramStaffBot.findFirst({ where: { organizationId: ORG } }))
    const user = { id: from }
    const chat = { id: from, type: "private" }
    await rls.runWithTenant(ORG, () => staff.handleStaffUpdate(bot, event.press
      ? { update_id: ++update, callback_query: { id: `q${update}`, data: event.press, from: user, message: { message_id: 1, chat } } }
      : { update_id: ++update, message: { message_id: 2, text: event.text, chat, from: user } }, { agent: (async () => { throw new Error("the agent is not asked") }) as never }))
  }

  beforeAll(async () => {
    uploads.root = mkdtempSync(path.join(tmpdir(), "approvals-files-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'approvals-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, leftovers(migration("20270208090000_approval_requests")))
    sql(scratch!.adminDb, leftovers(migration("20270210090000_approval_outcomes")))
    for (const table of ["notifications", "telegram_staff_bots", "telegram_staff_links", "telegram_staff_actions"]) {
      sql(scratch!.adminDb, `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`)
    }
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const address = new URL(String(url))
      if (address.hostname !== "api.telegram.org") throw new Error(`unexpected fetch ${address.href}`)
      const method = address.pathname.split("/")[2]
      tg.push({ method, body: JSON.parse(String(init?.body ?? "{}")) })
      return new Response(JSON.stringify({ ok: true, result: method === "sendMessage" ? { message_id: tg.length } : true }), { status: 200 })
    }))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/requests/route")
    one = await import("@/app/api/v1/requests/[id]/route")
    decideRoute = await import("@/app/api/v1/requests/[id]/decide/route")
    askRoute = await import("@/app/api/v1/requests/[id]/ask/route")
    answerRoute = await import("@/app/api/v1/requests/[id]/answer/route")
    withdrawRoute = await import("@/app/api/v1/requests/[id]/withdraw/route")
    fileRoute = await import("@/app/api/v1/requests/[id]/files/[fileId]/route")
    countRoute = await import("@/app/api/v1/requests/count/route")
    decidersRoute = await import("@/app/api/v1/requests/deciders/route")
    typesRoute = await import("@/app/api/v1/requests/types/route")
    typeRoute = await import("@/app/api/v1/requests/types/[key]/route")
    bell = await import("@/app/api/v1/notifications/route")
    userRoute = await import("@/app/api/v1/users/[id]/route")
    staff = await import("@/lib/telegram-staff/handle-update")
    reminders = await import("@/lib/requests/reminders")
    outcomes = await import("@/lib/requests/outcome")
    signRoute = await import("@/app/api/v1/requests/[id]/sign/route")
    pdfRoute = await import("@/app/api/v1/requests/[id]/pdf/route")
    const { encryptForTenantBound } = await import("@/lib/crypto/tenant-pii-encryption")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) await prisma.organization.create({ data: { id, name: id, slug: id, modules: { approvals: true, crm: true }, settings: { language: "az", timezone: "Asia/Baku", invoice: { defaultCurrency: "AZN" } } } })
      for (const [id, role] of Object.entries(ROLE)) await prisma.user.create({ data: { id, organizationId: ORG, email: `${id}@ask.test`, name: id, passwordHash: "x", role } })
      await prisma.user.create({ data: { id: "other", organizationId: OTHER, email: "other@ask.test", name: "other", passwordHash: "x", role: "admin" } })
      await prisma.company.create({ data: { id: "cmp-1", organizationId: ORG, name: "Xəzər Ofis MMC" } })
      await prisma.company.create({ data: { id: "cmp-2", organizationId: OTHER, name: "Başqa" } })
      const bot = await prisma.telegramStaffBot.create({ data: { organizationId: ORG, telegramBotId: "777000111", botUsername: "ask_bot", tokenCiphertext: encryptForTenantBound(ORG, "telegram_staff_bots", "tokenCiphertext", BOT_TOKEN), webhookSecretHash: "x" } })
      await prisma.telegramStaffLink.create({ data: { organizationId: ORG, botId: bot.id, userId: "rauf", telegramUserId: "9001", chatId: "9001" } })
    })
  }, 280_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the manager is set on the user card by an administrator: a working colleague, never oneself", async () => {
    const put = async (who: string, id: string, managerId: string | null) => { as(who); return read(await userRoute.PUT(req(`/api/v1/users/${id}`, "PUT", { managerId }), p({ id }))) }
    expect((await put("aysel", "elvin", "aysel")).status).toBe(403)
    expect((await put("rauf", "elvin", "elvin")).body.code).toBe("MANAGER_INVALID")
    expect((await put("rauf", "elvin", "other")).body.code).toBe("MANAGER_INVALID")
    expect((await put("rauf", "elvin", "aysel")).status).toBe(200)
    expect(await bypass(() => prisma.user.findUnique({ where: { id: "elvin" }, select: { managerId: true } }))).toEqual({ managerId: "aysel" })
  })

  it("over 500 a second person decides; two presses at once are one decision, and the first's second press passes nothing", async () => {
    as("rauf")
    const type = { name: null, fields: { amount: "required", date: "optional", file: "optional", customer: "optional", note: "optional" }, steps: [{ who: "manager" }, { who: "user", userIds: ["rauf"], above: 500 }], remindDaily: true, isActive: true }
    expect((await read(await typeRoute.PUT(req("/api/v1/requests/types/expense", "PUT", type), p({ key: "expense" })))).status).toBe(200)
    as("elvin")
    const preview = (await read(await decidersRoute.GET(req("/api/v1/requests/deciders?type=expense&amount=620")))).body.data.steps
    expect(preview.map((s: { who: string; people: Array<{ id: string }> }) => [s.who, s.people.map((x) => x.id)])).toEqual([["manager", ["aysel"]], ["user", ["rauf"]]])
    expect((await read(await decidersRoute.GET(req("/api/v1/requests/deciders?type=expense&amount=500")))).body.data.steps).toHaveLength(1)

    const made = await ask("elvin", { ...expense("Gəncəyə ezamiyyət", 620), note: "Otel 2 gecə", companyId: "cmp-1" }, [["otel.pdf", PDF]])
    expect(made.status).toBe(201)
    const id = made.body.data.id
    expect(await waiting("aysel")).toBe(1)
    expect(await waiting("rauf")).toBe(0)
    expect((await bellOf("aysel"))[0]).toBe("Qərarınızı gözləyir: Xərc: Gəncəyə ezamiyyət | elvin · 620,00 ₼")

    const step = await stepOf(id)
    const both = await Promise.all([decide("aysel", id, step, "approve"), decide("aysel", id, step, "approve")])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const now = (await get("elvin", id)).body.data
    expect(now.status).toBe("pending")
    expect(now.steps.map((s: { status: string }) => s.status)).toEqual(["approved", "active"])
    // the director hears in the bot: a card with the buttons, not a line with a link
    const card = await cardAbout("Gəncəyə")
    expect(String(card.text)).toContain("Xərc: Gəncəyə ezamiyyət")
    expect(String(card.text)).toContain("620,00 ₼")
    expect(String(card.text)).toContain("aysel artıq təsdiqləyib")
    await telegram(9001, { press: `r:${cardId(card)}:ok` })
    const done = (await get("elvin", id)).body.data
    expect(done.status).toBe("approved")
    expect(done.events.map((e: { kind: string; via: string }) => `${e.kind}:${e.via}`)).toEqual(["submitted:crm", "approved:crm", "approved:telegram"])
    expect((await bellOf("elvin"))[0]).toBe("Təsdiqləndi: Xərc: Gəncəyə ezamiyyət | Qərar verən: rauf")
    // the same press again, and the CRM after it
    await telegram(9001, { press: `r:${cardId(card)}:ok` })
    expect((await decide("rauf", id, step, "reject", "gec")).body.code).toBe("ALREADY_DECIDED")
    expect(await bypass(() => prisma.approvalEvent.count({ where: { requestId: id } }))).toBe(3)
  })

  it("nobody decides their own request; without a manager administrators do", async () => {
    const own = await ask("aysel", expense("Nahar", 40))
    const id = own.body.data.id
    const step = await stepOf(id)
    // aysel has no manager: the administrator is asked, aysel is not
    expect((await get("aysel", id)).body.data).toMatchObject({ may: { decide: false, withdraw: true }, steps: [{ who: "admin", people: [{ id: "rauf" }] }] })
    expect((await decide("aysel", id, step, "approve")).body.code).toBe("OWN_REQUEST")
    expect((await decide("rauf", id, step, "reject")).body.code).toBe("TEXT_REQUIRED")
    expect((await decide("rauf", id, step, "reject", "Limit bitib")).body.data.status).toBe("rejected")
    expect((await bellOf("aysel"))[0]).toContain("İmtina: Xərc: Nahar | rauf: Limit bitib")
    // the only administrator has nobody above: their own decision, and it is on the record
    const boss = await ask("rauf", expense("Kofe", 10))
    expect((await decide("rauf", boss.body.data.id, await stepOf(boss.body.data.id), "approve")).body.data.status).toBe("approved")
  })

  it("is seen by the author, the people it has reached and administrators — and by no other organization", async () => {
    const made = await ask("elvin", expense("Taksi", 700), [["cek.pdf", PDF]])
    const id = made.body.data.id
    expect((await get("nigar", id)).status).toBe(404)
    expect((await get("other", id)).status).toBe(404)
    expect((await get("aysel", id)).status).toBe(200)
    const fileId = (await get("elvin", id)).body.data.files[0].id
    const file = async (who: string) => { as(who); return fileRoute.GET(req("/x"), p({ id, fileId })) }
    expect((await file("nigar")).status).toBe(404)
    const served = await file("aysel")
    expect(Buffer.from(await served.arrayBuffer()).equals(PDF)).toBe(true)
    // sealed on disk
    const dir = path.join(uploads.root, "approval-files", ORG)
    expect(readdirSync(dir).every((name) => !readFileSync(path.join(dir, name)).includes("%PDF"))).toBe(true)
    expect((await decide("nigar", id, await stepOf(id), "approve")).status).toBe(404)
    as("nigar")
    expect((await read(await list.GET(req("/api/v1/requests?tab=all")))).body.data.rows).toEqual([])
  })

  it("a deputy decides while the manager is away, and the record says for whom", async () => {
    const day = 86_400_000
    const away = await bypass(() => prisma.userApprovalDelegate.create({ data: { organizationId: ORG, fromUserId: "aysel", toUserId: "nigar", startDate: new Date(Date.now() - day), endDate: new Date(Date.now() + day) } }))
    const made = await ask("elvin", expense("Benzin", 60))
    const id = made.body.data.id
    expect((await bellOf("nigar"))[0]).toContain("Qərarınızı gözləyir: Xərc: Benzin")
    expect((await bellOf("aysel")).some((line) => line.includes("Benzin"))).toBe(false)
    expect(await waiting("nigar")).toBeGreaterThanOrEqual(1)
    const decided = await decide("nigar", id, await stepOf(id), "approve")
    expect(decided.body.data.steps[0]).toMatchObject({ decidedBy: { id: "nigar" }, onBehalfOf: { id: "aysel" } })
    await bypass(() => prisma.userApprovalDelegate.update({ where: { id: away.id }, data: { isActive: false } }))
    expect(await waiting("nigar")).toBe(0)
  })

  it("a question reaches the author, the answer reaches who asked; a refusal in Telegram waits for its reason", async () => {
    const made = await ask("tural", expense("Kabel", 90))
    const id = made.body.data.id
    const card = await cardAbout("Kabel")
    const action = cardId(card)
    await telegram(9001, { press: `r:${action}:q` })
    await telegram(9001, { text: "Neçə metr?" })
    expect((await bellOf("tural"))[0]).toBe("Sual: Xərc: Kabel | rauf: Neçə metr?")
    expect((await get("tural", id)).body.data.may.answer).toBe(true)
    as("nigar")
    expect((await read(await answerRoute.POST(req("/x", "POST", { text: "x" }), p({ id })))).status).toBe(404)
    as("tural")
    expect((await read(await answerRoute.POST(req("/x", "POST", { text: "Yüz metr" }), p({ id })))).body.data.may.answer).toBe(false)
    expect((await bellOf("rauf"))[0]).toBe("Cavab: Xərc: Kabel | tural: Yüz metr")
    // still undecided after «İmtina» alone
    await telegram(9001, { press: `r:${action}:no` })
    expect((await get("tural", id)).body.data.status).toBe("pending")
    await telegram(9001, { text: "Anbarda var" })
    expect((await get("tural", id)).body.data).toMatchObject({ status: "rejected", steps: [{ status: "rejected", decidedBy: { id: "rauf" } }] })
    expect((await bellOf("tural"))[0]).toContain("rauf: Anbarda var")
  })

  it("a question in the CRM; a withdrawn request is decided by nobody, and its card in the bot closes", async () => {
    const made = await ask("tural", expense("Lampa", 15))
    const id = made.body.data.id
    const step = await stepOf(id)
    as("rauf")
    expect((await read(await askRoute.POST(req("/x", "POST", { stepId: step, text: " " }), p({ id })))).body.code).toBe("TEXT_REQUIRED")
    expect((await read(await askRoute.POST(req("/x", "POST", { stepId: step, text: "Hansı otaq?" }), p({ id })))).status).toBe(200)
    expect((await read(await withdrawRoute.POST(req("/x", "POST"), p({ id })))).body.code).toBe("NOT_YOURS")
    await cardAbout("Lampa")
    const before = tg.filter((c) => c.method === "editMessageText").length
    as("tural")
    expect((await read(await withdrawRoute.POST(req("/x", "POST"), p({ id })))).body.data.status).toBe("withdrawn")
    expect(tg.filter((c) => c.method === "editMessageText").slice(before).some((c) => String(c.body.text).includes("artıq baxılıb"))).toBe(true)
    expect((await decide("rauf", id, step, "approve")).body.code).toBe("ALREADY_DECIDED")
  })

  it("one press is one request; a form that is not complete leaves nothing, not even a file", async () => {
    const before = readdirSync(path.join(uploads.root, "approval-files", ORG)).length
    const twice = await Promise.all([ask("elvin", expense("Qələm", 5), [["a.pdf", PDF]], "same-press-1"), ask("elvin", expense("Qələm", 5), [["a.pdf", PDF]], "same-press-1")])
    expect(new Set(twice.map((r) => r.body.data.id)).size).toBe(1)
    expect(readdirSync(path.join(uploads.root, "approval-files", ORG)).length).toBe(before + 1)
    expect((await ask("elvin", { typeKey: "expense", title: "", amount: 0 })).body).toMatchObject({ code: "FIELDS", problems: [{ field: "title", code: "required" }, { field: "amount", code: "bad_amount" }] })
    expect((await ask("elvin", expense("Fayl", 5), [["virus.pdf", Buffer.from("MZ not a pdf")]])).body.code).toBe("FILE_KIND")
    expect((await ask("elvin", { ...expense("Yad", 5), companyId: "cmp-2" })).body.code).toBe("CUSTOMER_NOT_FOUND")
    expect((await ask("elvin", { typeKey: "nope", title: "x" })).status).toBe(404)
    expect(readdirSync(path.join(uploads.root, "approval-files", ORG)).length).toBe(before + 1)
  })

  it("leave over days, and leave that belongs to «Kadr uçotu»", async () => {
    const made = await ask("elvin", { typeKey: "leave", periodStart: "2026-12-22", periodEnd: "2026-12-26" })
    expect(made.status).toBe(201)
    expect((await bellOf("aysel"))[0]).toMatch(/^Qərarınızı gözləyir: Məzuniyyət və icazə: 22–26 dekabr/)
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { modules: { approvals: true, crm: true, personnel: true, mtm: true } } })
      await prisma.mtmAgent.create({ data: { organizationId: ORG, userId: "nigar", name: "nigar", role: "EMPLOYEE", attendanceParticipant: true } })
    })
    expect((await ask("nigar", { typeKey: "leave", periodStart: "2026-12-22", periodEnd: "2026-12-26" })).body.code).toBe("LEAVE_IN_PERSONNEL")
    expect((await ask("elvin", { typeKey: "leave", periodStart: "2026-12-29", periodEnd: "2026-12-29", startTime: "14:00", endTime: "16:00" })).status).toBe(201)
  })

  it("a kind is changed by administrators only, and must have somebody who always decides", async () => {
    const own = { name: "Maşın", fields: { date: "required" }, steps: [{ who: "role", role: "admin" }] }
    as("aysel")
    expect((await read(await typesRoute.POST(req("/x", "POST", own)))).status).toBe(403)
    as("rauf")
    expect((await read(await typesRoute.POST(req("/x", "POST", { ...own, steps: [{ who: "manager", above: 100 }] })))).body.problems.map((x: { code: string }) => x.code)).toEqual(["ABOVE_WITHOUT_AMOUNT", "NO_STEP_ALWAYS"])
    expect((await read(await typesRoute.POST(req("/x", "POST", { ...own, steps: [{ who: "user", userIds: ["other"] }] })))).body.problems).toEqual([{ code: "PERSON_NOT_FOUND" }])
    const key = (await read(await typesRoute.POST(req("/x", "POST", own)))).body.data.key as string
    const made = await ask("elvin", { typeKey: key, title: "Aeroport", date: "2026-12-20" })
    expect(made.status).toBe(201)
    as("rauf")
    expect((await read(await typeRoute.DELETE(req("/x", "DELETE"), p({ key })))).status).toBe(200)
    // the request keeps the name it was sent under
    expect((await get("elvin", made.body.data.id)).body.data.typeName).toBe("Maşın")
    expect((await ask("elvin", { typeKey: key, title: "Yenə", date: "2026-12-20" })).status).toBe(404)
  })

  it("a day without an answer asks again — once a day, three times at most", async () => {
    const made = await ask("elvin", expense("Kağız", 25))
    const id = made.body.data.id
    const mine = async () => (await bellOf("aysel")).filter((line) => line.startsWith("Xatırlatma") && line.includes("Kağız")).length
    const at = (hours: number) => reminders.runRequestReminders(new Date(Date.now() + hours * 3600_000))
    await at(20)
    expect(await mine()).toBe(0)
    await Promise.all([at(25), at(25)])
    expect(await mine()).toBe(1)
    for (const hours of [30, 50, 75, 100, 125]) await at(hours)
    expect(await mine()).toBe(3)
    expect((await get("elvin", id)).body.data.events.filter((e: { kind: string }) => e.kind === "reminded")).toHaveLength(3)
  })

  it("the database keeps it: what was asked does not change, what happened is not rewritten, one step waits at a time", async () => {
    const made = await ask("elvin", expense("Stul", 800))
    const id = made.body.data.id
    await expect(bypass(() => prisma.approvalRequest.update({ where: { id }, data: { amount: 8000 } }))).rejects.toThrow(/does not change/)
    await expect(bypass(() => prisma.approvalEvent.updateMany({ where: { requestId: id }, data: { text: "x" } }))).rejects.toThrow(/append-only/)
    await expect(bypass(() => prisma.approvalStep.updateMany({ where: { requestId: id, status: "waiting" }, data: { status: "active" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.approvalStep.updateMany({ where: { requestId: id, status: "active" }, data: { status: "approved" } }))).rejects.toThrow()
    await decide("aysel", id, await stepOf(id), "reject", "yox")
    await expect(bypass(() => prisma.approvalRequest.update({ where: { id }, data: { status: "approved" } }))).rejects.toThrow(/already decided/)
    expect(await rls.runWithTenant(OTHER, async () => prisma.approvalRequest.count())).toBe(0)
  })

  describe("what an approval prepares, and what waits in the other sections", () => {
    const modules = (on: Record<string, boolean>) => bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { approvals: true, crm: true, ...on } } }))
    /** Sent by `who` and approved by whoever its steps ask, as an administrator. */
    const approved = async (who: string, data: Record<string, unknown>) => {
      const sent = await ask(who, data)
      expect(sent.status).toBe(201)
      const id = sent.body.data.id as string
      let last: Awaited<ReturnType<typeof decide>> | null = null
      for (let step = await stepOf(id); step; step = await stepOf(id)) last = await decide("rauf", id, step, "approve")
      expect(last?.status).toBe(200)
      return { id, view: last!.body.data }
    }
    const sign = async (who: string, id: string) => { as(who); return read(await signRoute.POST(req(`/api/v1/requests/${id}/sign`, "POST"), p({ id }))) }

    it("an expense becomes one draft payment order in the name of who asked; without Finance — nothing", async () => {
      await modules({})
      const bare = await approved("elvin", expense("Taksi", 12))
      expect(bare.view).toMatchObject({ after: null, outcome: null })
      await modules({ finance: true })
      as("rauf")
      expect((await read(await typesRoute.GET(req("/api/v1/requests/types")))).body.data.outcomes).toEqual({ payment: true, purchase: false })
      const { id, view } = await approved("elvin", expense("Gəncəyə ezamiyyət", 86.4))
      expect(view.outcome).toMatchObject({ kind: "payment_order", number: "ПП-001" })
      const orders = await bypass(() => prisma.paymentOrder.findMany({ where: { organizationId: ORG } }))
      expect(orders).toHaveLength(1)
      expect(orders[0]).toMatchObject({ status: "draft", amount: 86.4, currency: "AZN", counterpartyName: "elvin", createdBy: "elvin" })
      expect(orders[0].purpose).toContain("Gəncəyə ezamiyyət")
      await rls.runWithTenant(ORG, async () => Promise.all([outcomes.settleOutcome(ORG, id), outcomes.settleOutcome(ORG, id)]))
      expect(await bypass(() => prisma.paymentOrder.count({ where: { organizationId: ORG } }))).toBe(1)
    })

    it("a refused request prepares nothing, and the database holds that an outcome needs an approval", async () => {
      await modules({ finance: true })
      const sent = await ask("elvin", expense("Saat", 900))
      const id = sent.body.data.id as string
      await decide("rauf", id, await stepOf(id), "reject", "Büdcə yoxdur")
      expect((await get("elvin", id)).body.data).toMatchObject({ status: "rejected", after: "payment", outcome: null })
      await expect(bypass(() => prisma.approvalRequest.update({ where: { id }, data: { outcomeKind: "payment_order", outcomeId: "x" } }))).rejects.toThrow()
    })

    it("what could not be prepared at once is prepared by the tick, once, and its number does not collide", async () => {
      await modules({ finance: true })
      const { id } = await approved("elvin", expense("Otel", 200))
      const two = await approved("nigar", expense("Yanacaq", 50))
      const numbers = (await bypass(() => prisma.paymentOrder.findMany({ where: { organizationId: ORG }, select: { orderNumber: true } }))).map((o: { orderNumber: string }) => o.orderNumber)
      expect(new Set(numbers).size).toBe(numbers.length)
      expect(two.view.outcome).not.toBeNull()
      // as if the server had stopped between the decision and its outcome
      const lost = await ask("elvin", expense("Kitab", 30))
      const lostId = lost.body.data.id as string
      await bypass(async () => {
        await prisma.approvalStep.updateMany({ where: { requestId: lostId }, data: { status: "approved", decidedBy: "rauf", decidedAt: new Date(), via: "crm" } })
        await prisma.approvalRequest.update({ where: { id: lostId }, data: { status: "approved", decidedAt: new Date(Date.now() - 5 * 60_000) } })
      })
      const before = await bypass(() => prisma.paymentOrder.count({ where: { organizationId: ORG } }))
      expect(await outcomes.runPendingOutcomes()).toEqual({ prepared: 1 })
      expect(await outcomes.runPendingOutcomes()).toEqual({ prepared: 0 })
      expect(await bypass(() => prisma.paymentOrder.count({ where: { organizationId: ORG } }))).toBe(before + 1)
      expect((await get("elvin", id)).body.data.outcome).not.toBeNull()
    })

    it("a purchase goes to the purchasers with its list", async () => {
      await modules({ procurement: true })
      const { view } = await approved("elvin", { typeKey: "purchase", title: "Ofis kresloları", items: [{ name: "Kreslo", quantity: 2 }, { name: "Masa", quantity: 1.5 }] })
      expect(view.outcome).toMatchObject({ kind: "purchase_request", number: "PR-0001" })
      const made = await bypass(() => prisma.purchaseRequest.findFirst({ where: { organizationId: ORG }, include: { items: { orderBy: { sortOrder: "asc" } } } }))
      expect(made).toMatchObject({ status: "submitted", title: "Ofis kresloları", requestedById: "elvin" })
      expect(made.items.map((item: { name: string; quantity: unknown }) => [item.name, Number(item.quantity)])).toEqual([["Kreslo", 2], ["Masa", 1.5]])
      const told = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityType: "purchase_request" }, select: { userId: true } }))
      expect(told.map((n: { userId: string }) => n.userId)).toEqual(["aysel"])
    })

    it("an approved request is put on paper and opens in «İmzalar» once, with both people named", async () => {
      await modules({})
      const waitingOne = (await ask("elvin", { typeKey: "free", title: "Uzaqdan iş" })).body.data.id as string
      expect((await sign("elvin", waitingOne)).status).toBe(409)
      const { id } = await approved("elvin", { typeKey: "free", title: "Noutbuk evdə" })
      expect((await sign("nigar", id)).status).toBe(404)
      expect((await sign("other", id)).status).toBe(404)
      const [a, b] = await Promise.all([sign("elvin", id), sign("elvin", id)])
      expect(a.body.data.id).toBe(b.body.data.id)
      const documents = await bypass(() => prisma.signDocument.findMany({ where: { organizationId: ORG } }))
      expect(documents).toHaveLength(1)
      expect(documents[0]).toMatchObject({ id: a.body.data.id, title: "Sərbəst sorğu: Noutbuk evdə", createdBy: "elvin" })
      expect(documents[0].draft.signers.map((s: { userId: string }) => s.userId)).toEqual(["elvin", "rauf"])
      as("elvin")
      const paper = await pdfRoute.GET(req(`/api/v1/requests/${id}/pdf?lang=ru`), p({ id }))
      expect(paper.headers.get("content-type")).toBe("application/pdf")
      expect(Buffer.from(await paper.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
      as("nigar")
      expect((await pdfRoute.GET(req(`/api/v1/requests/${id}/pdf`), p({ id }))).status).toBe(404)
    })

    it("contracts, supplier orders and payments wait here only for those who may decide them there", async () => {
      await modules({})
      const elsewhere = async (who: string) => { as(who); const r = (await read(await list.GET(req("/api/v1/requests?tab=waiting")))).body.data; return { ids: (r.elsewhere as Array<{ id: string }>).map((i) => i.id).sort(), all: r } }
      await bypass(async () => {
        const contract = await prisma.contract.create({ data: { id: "con-1", organizationId: ORG, contractNumber: "2026-043", title: "Xidmət", status: "pending_approval", currentApprovalStage: 1, valueAmount: 12400, currency: "AZN", createdBy: "nigar" } })
        await prisma.contractApprovalStage.create({ data: { organizationId: ORG, contractId: contract.id, order: 1, label: "Satış", assigneeUserId: "elvin" } })
        await prisma.contractApprovalStage.create({ data: { organizationId: ORG, contractId: contract.id, order: 2, label: "Menecer", assigneeUserId: "aysel" } })
        await prisma.company.create({ data: { id: "sup-1", organizationId: ORG, name: "Təchizatçı" } })
        const order = await prisma.purchaseOrder.create({ data: { id: "po-1", organizationId: ORG, seq: 7, supplierId: "sup-1", status: "pending_approval", totalAmount: 500, createdById: "elvin" } })
        await prisma.purchaseOrderApprovalStep.create({ data: { organizationId: ORG, orderId: order.id, revision: 1, stepNo: 1, approverRole: "manager" } })
        await prisma.paymentOrder.create({ data: { id: "pay-1", organizationId: ORG, orderNumber: "ПП-118", counterpartyName: "Qaimə", amount: 2150, purpose: "x", status: "pending_approval", createdBy: "aysel" } })
        await prisma.paymentOrder.create({ data: { id: "pay-2", organizationId: ORG, orderNumber: "ПП-119", counterpartyName: "Qaimə", amount: 10, purpose: "x", status: "pending_approval", createdBy: "rauf" } })
      })
      // no module — the section is not read at all
      expect((await elsewhere("rauf")).ids).toEqual([])
      await modules({ contracts: true, finance: true, procurement: true })
      const own = await waitingRequestsOf("aysel")
      expect((await elsewhere("elvin")).ids).toEqual(["con-1"])
      const aysel = await elsewhere("aysel")
      expect(aysel.ids).toEqual(["pay-2", "po-1"]) // the second stage has not come, her own payment is not hers
      expect(aysel.all.counts.waiting).toBe(own + 2)
      expect(await waiting("aysel")).toBe(own + 2)
      expect((await elsewhere("rauf")).ids).toEqual(["con-1", "pay-1", "pay-2", "po-1"])
      expect((await elsewhere("other")).ids).toEqual([])
      const row = aysel.all.elsewhere.find((i: { id: string }) => i.id === "po-1")
      expect(row).toMatchObject({ number: "PO-0007", about: "Təchizatçı", amount: 500, author: "elvin", href: "/procurement/orders/po-1" })
    })
    const waitingRequestsOf = async (who: string) => { as(who); return ((await read(await list.GET(req("/api/v1/requests?tab=waiting")))).body.data.rows as unknown[]).length }
  })
})

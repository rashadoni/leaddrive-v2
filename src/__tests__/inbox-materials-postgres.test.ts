/**
 * «Materiallar» — files and links for customers (src/lib/inbox/materials) on a real Postgres, connected as an
 * application role without BYPASSRLS, the tables under the standard tenant policy and the CHECKs of the migration.
 * The real upload, library, rule and reply routes, the real «Автоответы» and the real sender; the files lie sealed on
 * a real disk. Only the browser session, the push transport and the providers' HTTP (Meta, Telegram) are stood in.
 *
 * Owner 2026-12-23 (plan docs/module-plans/ai-agent-sales-gaps.md, step 4, mock-up files.html — «Давай»). Held here:
 *  - a file over ten megabytes reaches the library whole, in parts, and lies on the disk sealed; what it is is read
 *    from its bytes, not from the request;
 *  - only an administrator changes the library; everybody who reads the inbox chooses from it; another organization's
 *    material is not seen, not sent and not put into a rule;
 *  - a rule's files go after its words, each as its own message, with the name the customer sees; a file this channel
 *    does not carry is not tried; one the channel refuses is red in the thread and the team is told;
 *  - the same file goes to the second customer without its bytes; an id the channel has forgotten costs one upload;
 *  - an employee sends a material by its id, a link as words; the library counts whom each reached and by whom;
 *  - a material taken out leaves every rule, and its file leaves the disk unless a message shows it;
 *  - an Instagram-Login page answers by a rule at all, from the account the customer wrote to;
 *  - «AI fayl göndərir» (lib/inbox/materials/ai-files), Claude stood in: off until an administrator switches it on;
 *    the file asked for goes after the words; one nobody asked for is offered; one that does not exist, or that the
 *    channel does not take, is not promised and the team is called; a draft names its files and goes without them too.
 *
 * Set INBOX_MATERIALS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   INBOX_MATERIALS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Inbox materials database gate»),
 * where `INBOX_MATERIALS_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.INBOX_MATERIALS_TEST_DATABASE_URL
if (!adminUrl && process.env.INBOX_MATERIALS_DB_GATE === "required") {
  throw new Error("INBOX_MATERIALS_TEST_DATABASE_URL is required by the inbox materials database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64) // test value, not a credential
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "inbox-materials-test-secret"
  // The platform's key every organization may use: a stand-in, sent nowhere.
  process.env.ANTHROPIC_API_KEY = "stand-in-for-the-materials-test"
  delete process.env.VOYAGE_API_KEY
  const admin = process.env.INBOX_MATERIALS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `inbox_materials_${process.pid}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "inbox-materials-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

/** The browser session: who is signed in. Roles and rights are the real ones. */
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
vi.mock("@/lib/push-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push-send")>()),
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })),
}))

/** Claude, stood in: what the reply was asked with, and the answer the test scripted. */
const claude = vi.hoisted(() => ({ asked: [] as string[], answer: "Salam!" }))
vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: () => ({
    messages: {
      create: async (params: { model: string; system?: unknown }) => {
        const system = typeof params.system === "string" ? params.system : JSON.stringify(params.system ?? "")
        const say = (text: string) => ({ model: params.model, content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 10 } })
        if (system.includes("судья качества")) return say('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
        if (!system || system === '""') return say(Array.from({ length: 20 }, () => "0.1").join(", "))
        claude.asked.push(system)
        return say(claude.answer)
      },
    },
  }),
}))

/** The providers, stood in: what each was handed, in order. Any other address is refused. */
type Sent =
  | { at: "wa-upload"; number: string; bytes: number; name: string; type: string }
  | { at: "wa"; number: string; to: string; type: string; text?: string; media?: string; name?: string }
  | { at: "tg"; method: string; to: string; text?: string; file?: number | string; name?: string }
  | { at: "ig"; host: string; token: string; to: string; text?: string; url?: string; type?: string }
const network = vi.hoisted(() => ({ sent: [] as Sent[], refuseMedia: "" as string, forgotten: new Set<string>() }))

async function fakeNetwork(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  const form = init?.body instanceof FormData ? init.body : null
  const body = form ? {} : JSON.parse(String(init?.body ?? "{}")) as Record<string, any>
  if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/media")) {
    const file = form!.get("file") as File
    network.sent.push({ at: "wa-upload", number: url.pathname.split("/").at(-2)!, bytes: file.size, name: file.name, type: file.type })
    return json({ id: `media-${network.sent.length}` })
  }
  if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/messages") && body.messaging_product === "whatsapp") {
    const media = body[body.type]
    if (media?.id && (network.forgotten.has(media.id) || network.refuseMedia === body.type)) return json({ error: { message: "(#131009) Parameter value is not valid" } }, 400)
    network.sent.push({
      at: "wa", number: url.pathname.split("/").at(-2)!, to: String(body.to), type: String(body.type),
      ...(body.type === "text" ? { text: body.text.body } : { media: media.id, ...(media.filename ? { name: media.filename } : {}) }),
    })
    return json({ messages: [{ id: `wamid.mat-${network.sent.length}` }] })
  }
  if (url.hostname === "api.telegram.org") {
    const method = url.pathname.split("/").at(-1)!
    const field = method === "sendPhoto" ? "photo" : method === "sendVideo" ? "video" : "document"
    const file = form?.get(field) as File | undefined
    network.sent.push({
      at: "tg", method, to: String(form ? form.get("chat_id") : body.chat_id),
      ...(method === "sendMessage" ? { text: body.text } : { file: file ? file.size : body[field], ...(file ? { name: file.name } : {}) }),
    })
    return json({ ok: true, result: { message_id: 9000 + network.sent.length, document: { file_id: "tg-file-1" }, photo: [{ file_id: "small" }, { file_id: "tg-photo-1" }] } })
  }
  if ((url.hostname === "graph.instagram.com" || url.hostname === "graph.facebook.com") && url.pathname.endsWith("/me/messages")) {
    const attachment = body.message?.attachment
    const token = url.searchParams.get("access_token") ?? String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "")
    network.sent.push({
      at: "ig", host: url.hostname, token, to: String(body.recipient?.id),
      ...(attachment ? { url: attachment.payload.url, type: attachment.type } : { text: body.message?.text }),
    })
    return json({ recipient_id: body.recipient?.id, message_id: `mid.${network.sent.length}` })
  }
  throw new Error(`unexpected outbound request to ${url.hostname}${url.pathname}`)
}

const ROOT = process.cwd()
const MB = 1024 * 1024
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["ai_chat_sessions", "ai_interaction_logs", "ai_agent_configs", "ai_usage", "inbox_learned_items", "kb_articles", "leads", "tasks", "users", "notifications", "social_conversations", "channel_messages", "channel_configs", "chatbot_rules", "inbox_materials", "contacts", "audit_logs", "conversation_participants"]

const ORG = "org-mat"
const OTHER = "org-mat-other"
const ADMIN = "user-mat-admin"
const SELLER = "user-mat-seller"
const VIEWER = "user-mat-viewer"
const THEIRS = "user-mat-theirs"
const WA = "cfg-mat-wa"
const TG = "cfg-mat-tg"
const IG_OLD = "cfg-mat-ig-old" // a page connected through Facebook
const IG = "cfg-mat-ig" // connected with Instagram Login

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * MB })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed\n${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "inbox-materials-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}

const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const pdf = (size: number) => { const bytes = Buffer.alloc(size, 0x20); bytes.write("%PDF-1.7\n"); bytes.write("the very end", size - 12); return bytes }
const jpeg = (size: number) => { const bytes = Buffer.alloc(size, 0x11); Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(bytes); return bytes }
const mp4 = (size: number, codec: string) => { const bytes = Buffer.alloc(size); bytes.write("ftypisom", 4); bytes.write(codec, size - 40); return bytes }

type View = import("@/lib/inbox/materials/store").MaterialView
type Row = { body: string; status: string; mediaUrl: string | null; messageType: string | null; metadata: Record<string, any>; channelConfigId: string | null }

;(scratch ? describe : describe.skip)("files for customers — on a real Postgres and a real disk", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let parts!: typeof import("@/app/api/v1/inbox/upload/parts/route")
  let library!: typeof import("@/app/api/v1/inbox/materials/route")
  let one!: typeof import("@/app/api/v1/inbox/materials/[id]/route")
  let rulesRoute!: typeof import("@/app/api/v1/inbox/chatbot-rules/route")
  let ruleRoute!: typeof import("@/app/api/v1/inbox/chatbot-rules/[id]/route")
  let inbox!: typeof import("@/app/api/v1/inbox/route")
  let download!: typeof import("@/app/api/v1/public/inbox-media/[token]/[name]/route")
  let autoreply!: typeof import("@/lib/chatbot-autoreply")
  let sending!: typeof import("@/lib/inbox/materials/send")
  let runtime = ""
  let logs = ""
  let createdDb = false
  let createdRole = false
  let seq = 0

  const bypass = <R,>(fn: () => Promise<R>): Promise<R> => rls.runWithRlsBypass(fn) as Promise<R>
  const asOrg = <R,>(fn: () => Promise<R>, orgId = ORG): Promise<R> => rls.runWithTenant(orgId, fn) as Promise<R>
  const signIn = (userId: string, role: string, organizationId = ORG) => {
    session.current = { user: { id: userId, organizationId, role, email: `${userId}@example.test`, name: userId } }
  }
  const request = (address: string, method = "GET", body?: BodyInit | null) =>
    new NextRequest(`http://localhost:3000${address}`, { method, ...(body === undefined ? {} : { body, duplex: "half" } as object) } as never)
  const answer = async (res: Response) => ({ status: res.status, body: await res.json() })
  const id = (value: string) => ({ params: Promise.resolve({ id: value }) })

  /** The file, as the browser sends it: eight megabytes at a time. */
  async function upload(name: string, type: string, bytes: Buffer): Promise<{ status: number; body: any }> {
    const PART = 8 * MB
    const count = Math.ceil(bytes.length / PART)
    const uploadId = String(++seq).padStart(32, "0")
    let last = { status: 0, body: {} as any }
    for (let index = 0; index < count; index += 1) {
      const query = new URLSearchParams({ upload: uploadId, index: String(index), count: String(count), size: String(bytes.length), name, type })
      last = await answer(await parts.POST(request(`/api/v1/inbox/upload/parts?${query}`, "POST", new Uint8Array(bytes.subarray(index * PART, (index + 1) * PART))), undefined as never))
      if (last.status >= 400) return last
    }
    return last
  }
  const add = async (body: Record<string, unknown>) => answer(await library.POST(request("/api/v1/inbox/materials", "POST", JSON.stringify(body)), undefined as never))
  async function material(name: string, file: [string, string, Buffer], extra: Record<string, unknown> = {}): Promise<View> {
    signIn(ADMIN, "admin")
    const sent = await upload(...file)
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    const kept = await add({ name, whenToSend: `${name} soruşulanda`, fileUrl: sent.body.data.url, originalName: file[0], ...extra })
    expect(kept.status, JSON.stringify(kept.body)).toBe(201)
    return kept.body.data as View
  }
  const list = async (): Promise<{ materials: View[]; mayEdit: boolean }> => (await answer(await library.GET(request("/api/v1/inbox/materials"), undefined as never))).body.data
  const onDisk = (url: string) => path.join(runtime, url.replace(/^\//, ""))

  async function rule(body: Record<string, unknown>) {
    signIn(ADMIN, "admin")
    return answer(await rulesRoute.POST(request("/api/v1/inbox/chatbot-rules", "POST", JSON.stringify({ name: "Plan", status: "active", triggerType: "contains", triggerValue: "plan", responseText: "Salam! Planı göndərirəm.", ...body })), undefined as never))
  }

  async function conversation(platform: string, channelConfigId: string): Promise<{ id: string; to: string }> {
    const cid = `conv-mat-${++seq}`
    const to = platform === "whatsapp" ? `99450${String(seq).padStart(7, "0")}` : String(770000 + seq)
    await bypass(async () => {
      await prisma.socialConversation.create({ data: { id: cid, organizationId: ORG, platform, externalId: to, channelConfigId, contactName: "Orxan", lastMessageAt: new Date() } })
      await prisma.channelMessage.create({ data: { id: `m-mat-${++seq}`, organizationId: ORG, conversationId: cid, channelType: platform, channelConfigId, direction: "inbound", body: "plan var?", status: "delivered", from: to, to: "business", metadata: platform === "telegram" ? { chatId: to } : {} } })
    })
    return { id: cid, to }
  }
  /** The customer writes, as a webhook hands it to «Автоответы»; the files are waited for. */
  async function customerWrites(platform: string, thread: { id: string; to: string }, text = "Plan var?") {
    network.sent = []
    const result = await asOrg(() => autoreply.maybeAutoReply({ orgId: ORG, channelType: platform, conversationId: thread.id, inboundText: text, to: thread.to, inboundMessageId: `in-${++seq}` }))
    await asOrg(() => sending.materialSendsSettled())
    return result
  }
  const outgoing = (conversationId: string): Promise<Row[]> => bypass(() => prisma.channelMessage.findMany({
    where: { conversationId, direction: "outbound" }, orderBy: { createdAt: "asc" },
    select: { body: true, status: true, mediaUrl: true, messageType: true, metadata: true, channelConfigId: true },
  }))

  beforeAll(async () => {
    // Not under /tmp: the application refuses to keep customers' files there, and on GitHub that is where tmpdir() is.
    runtime = mkdtempSync(path.join(homedir(), ".inbox-materials-test-"))
    logs = mkdtempSync(path.join(homedir(), ".inbox-materials-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'inbox-materials-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    // The CHECKs of the migration, which `db push` does not know.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270317090000_inbox_materials/migration.sql"), "utf8").replace(/--[^\n]*\n/g, "\n")
    const checks = [...migration.matchAll(/CONSTRAINT ("inbox_materials_\w+_check")\s+CHECK ([\s\S]*?)(?=,\s*CONSTRAINT|\n\);)/g)]
    expect(checks.map((check) => check[1])).toEqual(['"inbox_materials_kind_check"', '"inbox_materials_language_check"', '"inbox_materials_words_check"', '"inbox_materials_content_check"'])
    sql(scratch!.adminDb, checks.map((check) => `ALTER TABLE "inbox_materials" ADD CONSTRAINT ${check[1]} CHECK ${check[2].trim()};`).join("\n"))
    sql(scratch!.adminDb, /ALTER TABLE "chatbot_rules" ADD CONSTRAINT[^;]*;/.exec(migration)![0])
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", vi.fn(fakeNetwork))

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    parts = await import("@/app/api/v1/inbox/upload/parts/route")
    library = await import("@/app/api/v1/inbox/materials/route")
    one = await import("@/app/api/v1/inbox/materials/[id]/route")
    rulesRoute = await import("@/app/api/v1/inbox/chatbot-rules/route")
    ruleRoute = await import("@/app/api/v1/inbox/chatbot-rules/[id]/route")
    inbox = await import("@/app/api/v1/inbox/route")
    download = await import("@/app/api/v1/public/inbox-media/[token]/[name]/route")
    autoreply = await import("@/lib/chatbot-autoreply")
    sending = await import("@/lib/inbox/materials/send")

    await bypass(async () => {
      const modules = { crm: true, sales: true, omnichannel: true, settings: true }
      for (const org of [ORG, OTHER]) await prisma.organization.create({ data: { id: org, name: org, slug: org, modules, features: ["chatbotAutoReply"], settings: { language: "az" } } })
      const user = (uid: string, role: string, organizationId = ORG) => ({ id: uid, organizationId, email: `${uid}@example.test`, name: uid, passwordHash: "x", role })
      await prisma.user.createMany({ data: [user(ADMIN, "admin"), user(SELLER, "sales"), user(VIEWER, "viewer"), user(THEIRS, "admin", OTHER)] })
      await prisma.channelConfig.createMany({ data: [
        { id: WA, organizationId: ORG, channelType: "whatsapp", configName: "Satış", isActive: true, phoneNumberId: "100200300", accessToken: "token-not-used", settings: {} },
        { id: TG, organizationId: ORG, channelType: "telegram", configName: "Bot", isActive: true, botToken: "777000111:AAH-materials-test-bot", settings: {} },
        { id: IG_OLD, organizationId: ORG, channelType: "instagram", configName: "Köhnə səhifə", isActive: true, apiKey: "page-token", settings: {} },
        { id: IG, organizationId: ORG, channelType: "instagram", configName: "Yeni səhifə", isActive: true, apiKey: "ig-login-token", settings: { igLogin: true } },
      ] })
    })
  }, 300_000)

  beforeEach(() => {
    network.sent = []
    network.refuseMedia = ""
    network.forgotten.clear()
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    for (const dir of [runtime, logs]) if (dir) rmSync(dir, { recursive: true, force: true })
    await prisma?.$disconnect().catch(() => undefined)
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  describe("the library", () => {
    it("takes a file of over ten megabytes whole, keeps it sealed, and says which channels carry it", async () => {
      const bytes = pdf(27 * MB + 123)
      const view = await material("Layihənin kataloqu", ["Kataloq.PDF", "application/pdf", bytes])
      expect(view).toMatchObject({ kind: "document", mimeType: "application/pdf", sizeBytes: bytes.length, originalName: "Kataloq.PDF", language: "any" })
      expect(view).not.toHaveProperty("providerRefs")
      const sealed = readFileSync(onDisk(view.fileUrl!))
      expect(sealed.includes("%PDF-1.7")).toBe(false)
      const { readInboxAttachment } = await import("@/lib/inbox-attachment")
      const opened = await asOrg(() => readInboxAttachment(view.fileUrl!, ORG))
      expect(opened!.buffer.equals(bytes)).toBe(true)
      const { materialRefusedBy } = await import("@/lib/inbox/materials/limits")
      expect(materialRefusedBy(view)).toEqual(["instagram", "facebook"])
    })

    it("believes the bytes, not the name: a renamed file, a heavy picture, an iPhone's video", async () => {
      signIn(ADMIN, "admin")
      expect((await upload("plan.pdf", "application/pdf", jpeg(2000))).status).toBe(400)
      expect((await upload("proqram.exe", "application/pdf", pdf(2000))).status).toBe(415)
      const heavy = await upload("render.jpg", "image/jpeg", jpeg(6 * MB))
      expect((await add({ name: "Render", whenToSend: "şəkil", fileUrl: heavy.body.data.url })).body).toMatchObject({ code: "INVALID", field: "file", problem: "image_too_big" })
      const iphone = await material("Həyət", ["IMG_1.mp4", "video/mp4", mp4(5000, "hvc1")])
      const usual = await material("Həyət 2", ["IMG_2.mp4", "video/mp4", mp4(5000, "avc1")])
      const { materialGoes } = await import("@/lib/inbox/materials/limits")
      expect(materialGoes(iphone, "whatsapp")).toEqual({ ok: false, why: "video_format" })
      expect(materialGoes(iphone, "instagram").ok && materialGoes(usual, "whatsapp").ok).toBe(true)
    })

    it("names the field that is missing and keeps nothing", async () => {
      signIn(ADMIN, "admin")
      const before = (await list()).materials.length
      expect((await add({ whenToSend: "x", linkUrl: "https://example.com" })).body).toMatchObject({ field: "name", problem: "empty" })
      expect((await add({ name: "Tur", linkUrl: "https://example.com" })).body).toMatchObject({ field: "when", problem: "empty" })
      expect((await add({ name: "Tur", whenToSend: "tur", linkUrl: "http://example.com" })).body).toMatchObject({ field: "link" })
      expect((await add({ name: "Tur", whenToSend: "tur", fileUrl: `/uploads/inbox/${OTHER}/0123456789abcdef.pdf` })).body).toMatchObject({ field: "file", problem: "missing" })
      expect((await add({ name: "Tur", whenToSend: "tur", fileUrl: "/uploads/inbox/../../etc/passwd" })).status).toBe(400)
      expect((await list()).materials).toHaveLength(before)
    })

    it("is changed by an administrator only, read by the inbox, and never by another organization", async () => {
      const kept = await material("Qiymətlər", ["q.pdf", "application/pdf", pdf(4000)])
      signIn(SELLER, "sales")
      expect((await list()).mayEdit).toBe(false)
      expect((await list()).materials.map((row) => row.id)).toContain(kept.id)
      expect((await add({ name: "X", whenToSend: "x", linkUrl: "https://example.com" })).status).toBe(403)
      expect((await one.PATCH(request("/x", "PATCH", "{}"), id(kept.id))).status).toBe(403)
      expect((await one.DELETE(request("/x", "DELETE"), id(kept.id))).status).toBe(403)
      signIn(VIEWER, "viewer")
      expect((await add({ name: "X", whenToSend: "x", linkUrl: "https://example.com" })).status).toBe(403)

      signIn(THEIRS, "admin", OTHER)
      expect(await list()).toMatchObject({ materials: [], mayEdit: true })
      expect((await one.PATCH(request("/x", "PATCH", JSON.stringify({ name: "Bizim" })), id(kept.id))).status).toBe(404)
      expect((await one.DELETE(request("/x", "DELETE"), id(kept.id))).status).toBe(404)
      expect((await answer(await rulesRoute.POST(request("/x", "POST", JSON.stringify({ name: "R", triggerValue: "a", responseText: "b", materialIds: [kept.id] })), undefined as never))).status).toBe(400)
    })

    it("changes words without touching the file, and a new file leaves nothing of the old one", async () => {
      const first = await material("Plan", ["p.jpg", "image/jpeg", jpeg(3000)])
      const words = await answer(await one.PATCH(request("/x", "PATCH", JSON.stringify({ name: "  Yeni   ad ", language: "ru" })), id(first.id)))
      expect(words.body.data).toMatchObject({ name: "Yeni ad", language: "ru", fileUrl: first.fileUrl })
      const next = await upload("p2.jpg", "image/jpeg", jpeg(3500))
      const replaced = await answer(await one.PATCH(request("/x", "PATCH", JSON.stringify({ fileUrl: next.body.data.url, originalName: "p2.jpg" })), id(first.id)))
      expect(replaced.body.data).toMatchObject({ name: "Yeni ad", sizeBytes: 3500, originalName: "p2.jpg" })
      expect(existsSync(onDisk(first.fileUrl!))).toBe(false)
      expect(existsSync(onDisk(next.body.data.url))).toBe(true)
    })

    it("the database refuses what the code would never write", async () => {
      const create = (data: Record<string, unknown>) => bypass(() => prisma.inboxMaterial.create({ data: { organizationId: ORG, kind: "link", name: "N", whenToSend: "w", linkUrl: "https://example.com", ...data } as never }))
      await expect(create({ kind: "link", linkUrl: null })).rejects.toThrow(/inbox_materials_content_check/)
      await expect(create({ kind: "document", linkUrl: null, fileUrl: `/uploads/inbox/${OTHER}/aa.pdf`, mimeType: "application/pdf", sizeBytes: 10 })).rejects.toThrow(/inbox_materials_content_check/)
      await expect(create({ kind: "document", linkUrl: null, fileUrl: `/uploads/inbox/${ORG}/aa.pdf`, mimeType: "application/pdf", sizeBytes: null })).rejects.toThrow(/inbox_materials_content_check/)
      await expect(create({ whenToSend: "   " })).rejects.toThrow(/inbox_materials_words_check/)
      await expect(bypass(() => prisma.chatbotRule.create({ data: { organizationId: ORG, name: "R", responseText: "r", materialIds: ["a", "b", "c", "d"] } }))).rejects.toThrow(/chatbot_rules_materials_check/)
    })
  })

  describe("«Автоответы» with files", () => {
    let plan!: View
    let catalogue!: View
    let tour!: View
    let ruleId = ""

    beforeAll(async () => {
      plan = await material("3 otaqlı mənzilin planı", ["plan.jpg", "image/jpeg", jpeg(40_000)])
      catalogue = await material("Kataloq", ["k.pdf", "application/pdf", pdf(26 * MB)])
      signIn(ADMIN, "admin")
      tour = (await add({ name: "3D tur", whenToSend: "3D tur istəyəndə", linkUrl: "https://example.com/tur" })).body.data
      expect((await rule({ materialIds: [plan.id, "no-such"] })).status).toBe(400)
      const created = await rule({ materialIds: [plan.id, catalogue.id] })
      expect(created.status, JSON.stringify(created.body)).toBe(201)
      ruleId = created.body.data.id
    }, 60_000)

    it("sends the words first, then each file under the name the customer sees", async () => {
      const thread = await conversation("whatsapp", WA)
      expect(await customerWrites("whatsapp", thread)).toMatchObject({ sent: true, ruleId })
      expect(network.sent.map((s) => (s.at === "wa" ? `${s.type}:${s.text ?? s.name ?? s.media}` : s.at))).toEqual([
        "text:Salam! Planı göndərirəm.", "wa-upload", expect.stringMatching(/^image:media-/), "wa-upload", "document:Kataloq.pdf",
      ])
      expect(network.sent.filter((s) => s.at === "wa-upload")).toEqual([
        expect.objectContaining({ bytes: 40_000, type: "image/jpeg", name: "3 otaqlı mənzilin planı.jpg" }),
        expect.objectContaining({ bytes: 26 * MB, type: "application/pdf" }),
      ])
      const rows = await outgoing(thread.id)
      expect(rows.map((row) => [row.body, row.status, row.messageType])).toEqual([
        ["Salam! Planı göndərirəm.", "sent", "text"], ["[Изображение]", "sent", "image"], ["[Документ: Kataloq.pdf]", "sent", "document"],
      ])
      expect(rows[2]).toMatchObject({ mediaUrl: catalogue.fileUrl, channelConfigId: WA, metadata: { autoReply: true, chatbotRuleId: ruleId, material: { id: catalogue.id, by: "rule" } } })
      const row: { lastMessage: string | null } = await bypass(() => prisma.socialConversation.findUniqueOrThrow({ where: { id: thread.id }, select: { lastMessage: true } }))
      expect(row.lastMessage).toBe("[Документ: Kataloq.pdf]")
    })

    it("does not carry the same file to Meta again, and uploads once more when Meta has forgotten it", async () => {
      const second = await conversation("whatsapp", WA)
      await customerWrites("whatsapp", second)
      expect(network.sent.map((s) => s.at)).toEqual(["wa", "wa", "wa"])
      const kept = network.sent[2] as Extract<Sent, { at: "wa" }>
      network.forgotten.add(kept.media!)
      const third = await conversation("whatsapp", WA)
      await customerWrites("whatsapp", third)
      expect(network.sent.map((s) => s.at)).toEqual(["wa", "wa", "wa-upload", "wa"])
      expect((await outgoing(third.id)).map((row) => row.status)).toEqual(["sent", "sent", "sent"])
    })

    it("tells the team about a file Meta refused, and shows it in the thread; the rest still goes", async () => {
      network.refuseMedia = "image"
      const thread = await conversation("whatsapp", WA)
      const since = new Date()
      expect(await customerWrites("whatsapp", thread)).toMatchObject({ sent: true })
      const rows = await outgoing(thread.id)
      expect(rows.map((row) => row.status)).toEqual(["sent", "failed", "sent"])
      expect(rows[1].metadata.error).toMatch(/131009/)
      const told = await bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityId: thread.id, createdAt: { gte: since } }, select: { userId: true, title: true, message: true } }))
      expect(told).toEqual([expect.objectContaining({ userId: ADMIN, title: "Fayl müştəriyə çatmadı", message: expect.stringContaining("3 otaqlı mənzilin planı") })])
    })

    it("on Instagram answers from the page the customer wrote to and leaves out the catalogue it does not carry", async () => {
      const thread = await conversation("instagram", IG)
      expect(await customerWrites("instagram", thread)).toMatchObject({ sent: true })
      expect(network.sent).toEqual([
        { at: "ig", host: "graph.instagram.com", token: "ig-login-token", to: thread.to, text: "Salam! Planı göndərirəm." },
        { at: "ig", host: "graph.instagram.com", token: "ig-login-token", to: thread.to, type: "image", url: expect.stringContaining("/api/v1/public/inbox-media/") },
      ])
      // Meta fetches it by that address, under the customer's name for it.
      const address = new URL((network.sent[1] as Extract<Sent, { at: "ig" }>).url!)
      const [token, name] = address.pathname.split("/").slice(-2)
      expect(decodeURIComponent(name)).toBe("3 otaqlı mənzilin planı.jpg")
      const file = await download.GET(request(address.pathname), { params: Promise.resolve({ token, name }) })
      expect(file.status).toBe(200)
      expect((await file.arrayBuffer()).byteLength).toBe(40_000)
      expect((await download.GET(request("/x"), { params: Promise.resolve({ token, name: "other.jpg" }) })).status).toBe(404)
      expect(await bypass(() => prisma.notification.count({ where: { entityId: thread.id, title: "Fayl müştəriyə çatmadı" } }))).toBe(0)

      const old = await conversation("instagram", IG_OLD)
      await customerWrites("instagram", old)
      expect(network.sent.map((s) => (s.at === "ig" ? `${s.host} ${s.token}` : s.at))).toEqual(["graph.facebook.com page-token", "graph.facebook.com page-token"])
    })

    it("on Telegram gives the bytes once, then only the id", async () => {
      const first = await conversation("telegram", TG)
      await customerWrites("telegram", first)
      expect(network.sent).toEqual([
        { at: "tg", method: "sendMessage", to: first.to, text: "Salam! Planı göndərirəm." },
        { at: "tg", method: "sendPhoto", to: first.to, file: 40_000, name: "3 otaqlı mənzilin planı.jpg" },
        { at: "tg", method: "sendDocument", to: first.to, file: 26 * MB, name: "Kataloq.pdf" },
      ])
      const second = await conversation("telegram", TG)
      await customerWrites("telegram", second)
      expect(network.sent.slice(1)).toEqual([
        { at: "tg", method: "sendPhoto", to: second.to, file: "tg-photo-1" }, { at: "tg", method: "sendDocument", to: second.to, file: "tg-file-1" },
      ])
    })

    it("sends a link as words, and no file at all once the cooldown holds the rule", async () => {
      signIn(ADMIN, "admin")
      expect((await ruleRoute.PATCH(request("/x", "PATCH", JSON.stringify({ materialIds: [tour.id] })), id(ruleId))).status).toBe(200)
      const thread = await conversation("whatsapp", WA)
      await customerWrites("whatsapp", thread)
      expect(network.sent.map((s) => (s.at === "wa" ? s.text : s.at))).toEqual(["Salam! Planı göndərirəm.", "3D tur\nhttps://example.com/tur"])
      expect(await customerWrites("whatsapp", thread)).toMatchObject({ sent: false, skipped: "rate-limited" })
      expect(network.sent).toEqual([])
      expect((await ruleRoute.PATCH(request("/x", "PATCH", JSON.stringify({ materialIds: [plan.id, catalogue.id] })), id(ruleId))).status).toBe(200)
    })

    it("an employee sends one by its id; the library counts whom each reached and by whom", async () => {
      const send = async (body: Record<string, unknown>) => answer(await inbox.POST(request("/api/v1/inbox", "POST", JSON.stringify(body)), undefined as never))
      const thread = await conversation("whatsapp", WA)
      signIn(SELLER, "sales")
      expect((await send({ to: thread.to, channel: "whatsapp", conversationId: thread.id, body: "Budur", materialId: plan.id })).status).toBe(201)
      expect((await send({ to: thread.to, channel: "whatsapp", conversationId: thread.id, body: "", materialId: tour.id })).status).toBe(201)
      expect((await outgoing(thread.id)).map((row) => [row.body, row.metadata.material?.by, row.metadata.authorUserId])).toEqual([
        ["Budur", "staff", SELLER], ["3D tur\nhttps://example.com/tur", "staff", SELLER],
      ])
      const page = await conversation("instagram", IG)
      expect((await send({ to: "x", channel: "instagram", conversationId: page.id, body: "", materialId: catalogue.id })).status).toBe(400)
      expect((await send({ to: thread.to, channel: "whatsapp", conversationId: thread.id, body: "", materialId: "no-such" })).status).toBe(404)
      expect((await send({ to: thread.to, channel: "whatsapp", conversationId: thread.id, body: "", materialId: plan.id, attachmentUrl: plan.fileUrl })).status).toBe(400)

      const shown = (await list()).materials.find((row) => row.id === plan.id)!
      // Whatsapp twice and thrice, Instagram twice, Telegram twice by the rule — the refused one is not counted — and one employee.
      expect(shown.sent).toEqual({ customers: 8, rule: 7, staff: 1, ai: 0 })
      expect(shown.rules).toEqual(["Plan"])
    })

    it("taken out of the library, it leaves the rule; its file stays only where a message shows it", async () => {
      signIn(ADMIN, "admin")
      const unsent = await material("Səhvən qoyulub", ["daxili.pdf", "application/pdf", pdf(5000)])
      expect((await ruleRoute.PATCH(request("/x", "PATCH", JSON.stringify({ materialIds: [plan.id, unsent.id] })), id(ruleId))).status).toBe(200)
      expect((await one.DELETE(request("/x", "DELETE"), id(unsent.id))).status).toBe(200)
      expect(existsSync(onDisk(unsent.fileUrl!))).toBe(false)
      expect((await one.DELETE(request("/x", "DELETE"), id(plan.id))).status).toBe(200)
      expect(existsSync(onDisk(plan.fileUrl!))).toBe(true)
      const left: { materialIds: string[] } = await bypass(() => prisma.chatbotRule.findUniqueOrThrow({ where: { id: ruleId }, select: { materialIds: true } }))
      expect(left.materialIds).toEqual([])
      const journal = await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG, entityType: "inbox_material", entityId: unsent.id }, orderBy: { createdAt: "asc" }, select: { action: true, userId: true } }))
      expect(journal).toEqual([{ action: "create", userId: ADMIN }, { action: "delete", userId: ADMIN }])
    })
  })

  describe("«AI fayl göndərir»", () => {
    const SETTING = "/api/v1/settings/inbox-ai-files"
    let setting!: typeof import("@/app/api/v1/settings/inbox-ai-files/route")
    let engine!: typeof import("@/lib/social/ai-autoreply")
    let drafts!: typeof import("@/app/api/v1/inbox/conversations/[id]/ai-draft/route")
    let plan2!: View
    let brochure!: View
    let sheet!: View

    const put = async (enabled: unknown) => answer(await setting.PUT(request(SETTING, "PUT", JSON.stringify({ enabled })), undefined as never))
    const get = async () => (await answer(await setting.GET(request(SETTING), undefined as never))).body.data
    /** The customer writes and the inbox AI answers, as the page's webhook lets it; the files are waited for. */
    async function aiAnswers(thread: { id: string; to: string }, text: string, says: string, over: { platform?: string; config?: string } = {}) {
      const platform = over.platform ?? "instagram"
      network.sent = []
      claude.asked = []
      claude.answer = says
      const inbound: { id: string } = await bypass(() => prisma.channelMessage.create({ data: { id: `m-mat-${++seq}`, organizationId: ORG, conversationId: thread.id, channelType: platform, channelConfigId: over.config ?? IG, direction: "inbound", body: text, status: "delivered", from: thread.to, to: "business", metadata: {} } }))
      // The lease of the answer before is over.
      await bypass(() => prisma.socialConversation.update({ where: { id: thread.id }, data: { aiReplyClaimedAt: null, aiReplyClaimToken: null, aiReplyClaimedUntil: null, aiReplyPendingMessageId: null } }))
      const words: string[] = []
      const result = await asOrg(() => engine.maybeAiAutoReply({
        orgId: ORG, channelConfigId: over.config ?? IG, platform, conversationId: thread.id, pageId: "page", externalId: thread.to, userMessage: text, senderName: "Orxan",
        inboundMessageId: inbound.id, send: async (reply) => { words.push(reply); return true },
      }))
      await asOrg(() => sending.materialSendsSettled())
      return { ...(result as { replied: boolean; escalated: boolean; skipped?: string }), words }
    }
    const told = (conversationId: string) => bypass(() => prisma.notification.findMany({ where: { organizationId: ORG, entityId: conversationId }, select: { title: true, message: true } })) as Promise<Array<{ title: string; message: string }>>

    beforeAll(async () => {
      setting = await import("@/app/api/v1/settings/inbox-ai-files/route")
      engine = await import("@/lib/social/ai-autoreply")
      drafts = await import("@/app/api/v1/inbox/conversations/[id]/ai-draft/route")
      plan2 = await material("2 otaqlı mənzilin planı", ["plan2.jpg", "image/jpeg", jpeg(40_000)])
      brochure = await material("Yaşayış kompleksinin bukleti", ["buklet.pdf", "application/pdf", pdf(90_000)])
      sheet = await material("Ödəniş planı", ["odenis.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Buffer.concat([Buffer.from("PK\u0003\u0004", "latin1"), Buffer.from("[Content_Types].xml xl/workbook.xml"), Buffer.alloc(4000, 1)])])
    }, 60_000)

    it("is off until an administrator switches it on, and leaves the neighbour settings alone", async () => {
      signIn(ADMIN, "admin")
      expect(await get()).toEqual({ enabled: false })
      const thread = await conversation("instagram", IG)
      await aiAnswers(thread, "2 otaqlının planını göndərin", "Plan bizdə var.")
      expect(claude.asked[0]).not.toContain("ФАЙЛЫ ДЛЯ КЛИЕНТА")

      signIn(SELLER, "sales")
      expect((await put(true)).status).toBe(403)
      signIn(ADMIN, "admin")
      expect(await put("yes")).toMatchObject({ status: 400, body: { field: "enabled" } })
      expect(await put(true)).toEqual({ status: 200, body: { data: { enabled: true } } })
      const stored: { settings: Record<string, any> } = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))
      expect(stored.settings).toMatchObject({ language: "az", inboxAiFiles: { enabled: true, changedBy: ADMIN } })
      signIn(THEIRS, "admin", OTHER)
      expect(await get()).toEqual({ enabled: false })
    })

    it("the file asked for goes right after the words, sealed no more, and counts as the AI's", async () => {
      const thread = await conversation("instagram", IG)
      const result = await aiAnswers(thread, "2 otaqlının planını göndərin", "Buyurun, 2 otaqlının planı.\n[FILE m1]")
      expect(result).toMatchObject({ replied: true, escalated: false, words: ["Buyurun, 2 otaqlının planı."] })
      // The model was shown marks, names and phrases — and no address.
      expect(claude.asked[0]).toContain("m1 «2 otaqlı mənzilin planı» (картинка). Когда отправлять: 2 otaqlı mənzilin planı soruşulanda")
      expect(claude.asked[0]).not.toContain("/uploads/")
      expect(network.sent).toEqual([expect.objectContaining({ at: "ig", host: "graph.instagram.com", token: "ig-login-token", to: thread.to, type: "image" })])
      const rows = await outgoing(thread.id)
      expect(rows.map((row) => [row.metadata.material?.by ?? null, row.metadata.aiAutoReply ?? null, row.metadata.authorType])).toEqual([[null, true, "ai"], ["ai", null, "ai"]])
      signIn(ADMIN, "admin")
      expect((await list()).materials.find((row) => row.id === plan2.id)!.sent).toEqual({ customers: 1, ai: 1, rule: 0, staff: 0 })

      // The next answer knows it went; asked again, it goes again.
      await aiAnswers(thread, "Planı bir də göndərin", "Göndərirəm.\n[FILE m1]")
      expect(claude.asked[0]).toContain("«2 otaqlı mənzilin planı» (картинка, уже отправлен в этой переписке)")
      expect(network.sent).toHaveLength(1)
    })

    it("a customer who did not ask is asked first, and «bəli» sends it", async () => {
      const thread = await conversation("instagram", IG)
      const offered = await aiAnswers(thread, "2 otaqlı mənzil var?", "Bəli, var. Planı göndərirəm.\n[FILE m1]")
      expect(offered.words).toEqual(["Bəli, var. «2 otaqlı mənzilin planı» — göndərim?"])
      expect(network.sent).toEqual([])
      const accepted = await aiAnswers(thread, "Bəli", "Buyurun.\n[FILE m1]")
      expect(accepted.words).toEqual(["Buyurun."])
      expect(network.sent).toHaveLength(1)
      expect((await outgoing(thread.id)).at(-1)!.metadata.material).toMatchObject({ id: plan2.id, by: "ai" })
    })

    it("a file that does not exist, or that this channel does not carry, is not promised: the team is called", async () => {
      for (const [asks, says] of [["Qaz sənədini göndərin", "Sənəd var. Qaz sənədini göndərirəm.\n[FILE m9]"], ["Ödəniş planını göndərin", "Sənəd var. Ödəniş planını göndərirəm."]] as const) {
        const thread = await conversation("instagram", IG)
        const result = await aiAnswers(thread, asks, says)
        expect(result, asks).toMatchObject({ replied: true, escalated: true, words: ["Sənəd var."] })
        expect(network.sent).toEqual([])
        expect(await told(thread.id)).toHaveLength(1)
      }
      expect(claude.asked[0]).toContain("— «Ödəniş planı» (документ, В ЭТОТ КАНАЛ НЕ УХОДИТ)")
      // On WhatsApp the very same words hold: the file goes, and «ödəniş» in them is no payment confirmed.
      const thread = await conversation("whatsapp", WA)
      const result = await aiAnswers(thread, "Ödəniş planını göndərin", "Ödəniş planını göndərirəm.\n[FILE m1]", { platform: "whatsapp", config: WA })
      expect(result).toMatchObject({ escalated: false, words: ["Ödəniş planını göndərirəm."] })
      expect(network.sent.map((s) => s.at)).toEqual(["wa-upload", "wa"])
      expect(network.sent[1]).toMatchObject({ type: "document", name: "Ödəniş planı.xlsx" })
      expect(sheet.kind).toBe("document")
    })

    it("a file Meta refused is red in the thread, and the team sends it by hand", async () => {
      network.refuseMedia = "image"
      const thread = await conversation("whatsapp", WA)
      await aiAnswers(thread, "2 otaqlının planı var?", "Buyurun.\n[FILE m1]", { platform: "whatsapp", config: WA })
      expect((await outgoing(thread.id)).map((row) => row.status)).toEqual(["delivered", "failed"])
      expect(await told(thread.id)).toEqual([{ title: "Fayl müştəriyə çatmadı", message: expect.stringContaining("2 otaqlı mənzilin planı") }])
    })

    it("a draft names its files to the person who reads it, and goes with them or without", async () => {
      await bypass(() => prisma.channelConfig.update({ where: { id: WA }, data: { settings: { draftMode: true } } }))
      signIn(ADMIN, "admin")
      const drafted = async () => {
        const thread = await conversation("whatsapp", WA)
        const result = await aiAnswers(thread, "Buklet göndərin", "Buyurun, buklet.\n[FILE m1]", { platform: "whatsapp", config: WA })
        expect(result).toMatchObject({ replied: false, skipped: "drafted", words: [] })
        expect(network.sent).toEqual([])
        const row: { metadata: Record<string, any> } = await bypass(() => prisma.socialConversation.findUniqueOrThrow({ where: { id: thread.id }, select: { metadata: true } }))
        expect(row.metadata.aiDraft).toMatchObject({ text: "Buyurun, buklet.", files: [{ id: brochure.id, name: brochure.name }] })
        await bypass(() => prisma.socialConversation.update({ where: { id: thread.id }, data: { aiReplyClaimedAt: null, aiReplyClaimToken: null, aiReplyClaimedUntil: null } }))
        return thread
      }
      const decide = async (thread: { id: string }, body: Record<string, unknown>) => {
        const res = await answer(await drafts.POST(request("/x", "POST", JSON.stringify({ action: "send", ...body })), id(thread.id)))
        await asOrg(() => sending.materialSendsSettled())
        return res
      }
      const whole = await drafted()
      expect(await decide(whole, {})).toMatchObject({ status: 200, body: { data: { sent: true } } })
      expect((await outgoing(whole.id)).map((row) => [row.body, row.metadata.material?.id ?? null, row.metadata.approvedBy])).toEqual([["Buyurun, buklet.", null, ADMIN], [expect.any(String), brochure.id, ADMIN]])
      const bare = await drafted()
      expect((await decide(bare, { withoutFiles: true })).status).toBe(200)
      expect((await outgoing(bare.id)).map((row) => row.metadata.material?.id ?? null)).toEqual([null])
      await bypass(() => prisma.channelConfig.update({ where: { id: WA }, data: { settings: {} } }))
    })
  })
})

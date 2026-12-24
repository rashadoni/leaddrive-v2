/**
 * Receipt campaigns with instant prizes — on a real Postgres.
 *
 * The real routes of the shopper and of the staff, the real permission gate,
 * and the tables with the migration's own rules (taken from its file), used by
 * a role that is held to tenant isolation. Meta and Claude are the two outside
 * services, answered here from `fetch`.
 *
 * What it proves:
 *   - a draft is invisible outside; a started campaign takes a number only
 *     after the code sent to it, and the number is not kept in the clear;
 *   - a receipt is accepted once: the same photo, another photo of it, and two
 *     phones sending it at the same moment end in one accepted receipt;
 *   - what the reader cannot settle waits for a person, whose word reaches the
 *     shopper's page;
 *   - the server draws once per receipt, never more prizes than there are nor
 *     more than the day allows, and a code hands its prize over once;
 *   - the rules of a started campaign change only through a second person —
 *     also for whoever writes to the table directly;
 *   - the prices of the receipts say who sells at what price, each receipt once,
 *     and a competitor is marked by those who run the campaign, also while it runs;
 *   - another company, a company without the module and a role without the right
 *     get nothing.
 *
 * Needs a database it may create and drop: `LOYALTY_CAMPAIGN_TEST_DATABASE_URL`.
 * Without it the suite is skipped, except in CI (`LOYALTY_CAMPAIGN_DB_GATE=required`).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { dayInZone } from "@/lib/loyalty/campaign/rules"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const adminUrl = process.env.LOYALTY_CAMPAIGN_TEST_DATABASE_URL
if (!adminUrl && process.env.LOYALTY_CAMPAIGN_DB_GATE === "required") throw new Error("LOYALTY_CAMPAIGN_TEST_DATABASE_URL is required by the loyalty campaign database gate")

const scratch = vi.hoisted(() => {
  const admin = process.env.LOYALTY_CAMPAIGN_TEST_DATABASE_URL
  if (!admin) return null
  process.env.NEXTAUTH_SECRET = "loyalty-campaign-test-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.OPENAI_API_KEY = "test-openai-key" // gitleaks:allow — synthetic test key
  process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID = "org-leaddrive"
  process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID = "pn-leaddrive"
  const name = `loyalty_campaign_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-campaign-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270309090000_loyalty_receipt_campaigns"
const RIVALS_MIGRATION = "20270316100000_loyalty_campaign_rivals"
const RLS_TABLES = ["users", "channel_configs", "audit_logs", "ai_usage", "tenant_data_keys"]
const ORG = "org-market"
const OTHER = "org-other"
const PLAIN = "org-plain"
const PEOPLE = [["admin", "admin"], ["rauf", "manager"], ["leyla", "sales"], ["nigar", "viewer"]] as const

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-campaign-schema-")), "schema.prisma")
  writeFileSync(file, readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
/** What the migration puts on the tables beyond their columns, as it is written there. */
function migrationRules(): string {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
  const rules = text.slice(text.indexOf("-- What the rows may say, whoever writes them"))
  if ((rules.match(/CREATE POLICY tenant_isolation/g) ?? []).length !== 3 || (rules.match(/CREATE TRIGGER/g) ?? []).length !== 2) throw new Error("the migration's rules have changed shape")
  // The column is in the schema; its rule is only in the migration.
  const rivals = readFileSync(path.join(ROOT, "prisma/migrations", RIVALS_MIGRATION, "migration.sql"), "utf8").split("\n").filter((line) => line.includes("ADD CONSTRAINT"))
  if (rivals.length !== 1) throw new Error("the rivals migration has changed shape")
  return `${rules}\n${rivals[0]}`
}

/* ---------- the outside: Meta and the photo reader ---------- */

const outside = { codes: new Map<string, string>(), reads: 0, readings: new Map<string, Record<string, unknown> | "down">() }
const photo = (label: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`photo:${label}`)])

async function fakeOutside(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  if (url.host === "graph.facebook.com") {
    const body = JSON.parse(String(init?.body)) as { to: string; template: { components: Array<{ type: string; parameters: Array<{ text: string }> }> } }
    outside.codes.set(body.to.replace(/\D/g, ""), body.template.components.find((component) => component.type === "body")!.parameters[0].text)
    return json(200, { messages: [{ id: `wamid.${outside.codes.size}` }] })
  }
  if (url.host === "api.openai.com") {
    outside.reads += 1
    const body = JSON.parse(String(init?.body)) as { model: string; input: Array<{ content: Array<{ type: string; image_url?: string }> }> }
    const label = Buffer.from(body.input[0].content.find((block) => block.type === "input_image")!.image_url!.split(",")[1], "base64").subarray(4).toString().replace("photo:", "")
    const reading = outside.readings.get(label)
    if (!reading || reading === "down") return json(400, { error: { message: "no reading" } })
    return json(200, { status: "completed", model: body.model, usage: { input_tokens: 900, output_tokens: 120 }, output: [{ type: "function_call", name: "receipt", arguments: JSON.stringify(reading) }] })
  }
  return json(404, {})
}

const today = dayInZone(new Date(), "Asia/Baku")
const plusDays = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const YESTERDAY = plusDays(-1)
let fiscal = 0
/** A receipt as the reader answers it: three campaign products bought yesterday, its own fiscal number. */
const reading = (over: Record<string, unknown> = {}) => ({
  readable: true, handwritten: false, store: "Nur market", date: YESTERDAY, time: "12:30", number: String(100 + ++fiscal), fiscalId: `FiscalNr${String(fiscal).padStart(4, "0")}w`, total: "12.40",
  items: [{ text: "CAY BREND 100Q", quantity: 3, product: 1 }], ...over,
})

;(scratch ? describe : describe.skip)("receipt campaigns on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let runtime = ""
  let logs = ""
  let createdDb = false
  let createdRole = false
  const load = {
    list: () => import("@/app/api/v1/loyalty-campaigns/route"),
    one: () => import("@/app/api/v1/loyalty-campaigns/[id]/route"),
    action: () => import("@/app/api/v1/loyalty-campaigns/[id]/action/route"),
    entries: () => import("@/app/api/v1/loyalty-campaigns/[id]/entries/route"),
    decide: () => import("@/app/api/v1/loyalty-campaigns/[id]/entries/[entryId]/route"),
    photo: () => import("@/app/api/v1/loyalty-campaigns/[id]/entries/[entryId]/photo/route"),
    prize: () => import("@/app/api/v1/loyalty-campaigns/[id]/prize/route"),
    qr: () => import("@/app/api/v1/loyalty-campaigns/[id]/qr/route"),
    export: () => import("@/app/api/v1/loyalty-campaigns/[id]/export/route"),
    prices: () => import("@/app/api/v1/loyalty-campaigns/[id]/prices/route"),
    view: () => import("@/app/api/v1/public/loyalty-win/[token]/route"),
    code: () => import("@/app/api/v1/public/loyalty-win/[token]/code/route"),
    confirm: () => import("@/app/api/v1/public/loyalty-win/[token]/confirm/route"),
    receipt: () => import("@/app/api/v1/public/loyalty-win/[token]/receipt/route"),
    draw: () => import("@/app/api/v1/public/loyalty-win/[token]/draw/route"),
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Said = { status: number; body: any; cookies: string[] }
  const bypass = <T,>(fn: () => Promise<T>) => rls.runWithRlsBypass(fn)
  const read = async (response: Response): Promise<Said> => ({ status: response.status, body: await response.json().catch(() => null), cookies: response.headers.getSetCookie() })
  const as = (person: string, orgId = ORG) => {
    const role = PEOPLE.find(([id]) => id === person)![1]
    session.current = { user: { id: `${person}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${person}@${orgId}.example`, name: person } }
  }
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  const staff = (url: string, body?: unknown, method = body === undefined ? "GET" : "POST") => new NextRequest(`http://localhost:3000/api/v1/loyalty-campaigns${url}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })

  /** A phone with its own cookies and address. */
  let address = 0
  function phoneBrowser(token: string) {
    const jar = new Map<string, string>()
    const ip = `203.0.113.${++address}`
    const send = async (handler: (req: NextRequest, context: { params: Promise<{ token: string }> }) => Promise<Response>, path: string, body?: BodyInit, json = true) => {
      const said = await read(await handler(new NextRequest(`http://localhost:3000/api/v1/public/loyalty-win/${token}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-real-ip": ip, cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "), ...(json && body !== undefined ? { "content-type": "application/json" } : {}) },
        body,
      }), ctx({ token })))
      for (const line of said.cookies) {
        const [pair] = line.split(";")
        jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1))
      }
      return said
    }
    return {
      view: async () => send((await load.view()).GET, ""),
      code: async (phone: string) => send((await load.code()).POST, "/code", JSON.stringify({ phone, locale: "az" })),
      confirm: async (phone: string, code: string) => send((await load.confirm()).POST, "/confirm", JSON.stringify({ phone, code })),
      receipt: async (bytes: Buffer) => {
        const form = new FormData()
        form.set("photo", new File([new Uint8Array(bytes)], "receipt.jpg", { type: "image/jpeg" }))
        return send((await load.receipt()).POST, "/receipt", form, false)
      },
      draw: async (entryId: string) => send((await load.draw()).POST, "/draw", JSON.stringify({ entryId })),
    }
  }
  let number = 1000000
  async function shopper(token: string) {
    const phone = phoneBrowser(token)
    const own = ++number
    const local = `050${own}`
    expect((await phone.code(local)).status).toBe(200)
    expect((await phone.confirm(local, outside.codes.get(`99450${own}`)!)).body).toMatchObject({ success: true })
    return { ...phone, number: local }
  }
  const send = async (phone: Awaited<ReturnType<typeof shopper>>, label: string, answer: Record<string, unknown> | "down") => {
    outside.readings.set(label, answer)
    return phone.receipt(photo(label))
  }

  const rules = (over: Record<string, unknown> = {}) => ({
    name: "Al və Qazan", startsOn: plusDays(-5), endsOn: plusDays(5), collectUntil: plusDays(20), minItems: 3, dailyReceipts: 3, collectNote: "Qəbzi aldığınız mağazada",
    products: [{ name: "Brend çay 100 q", printed: ["CAY BREND 100Q"] }], prizes: [{ name: "Çanta", total: 100, chance: 10_000, daily: 100 }], stores: [{ name: "Nur market" }, { name: "Günay market" }], ...over,
  })
  async function campaign(over: Record<string, unknown> = {}, start = true, orgId = ORG): Promise<{ id: string; token: string; storeToken: string }> {
    as("rauf", orgId)
    const made = await read(await (await load.list()).POST(staff("", rules(over)), undefined as never))
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    const id = made.body.data.id as string
    if (start) expect((await act(id, "start", "rauf", orgId)).status).toBe(200)
    const state = await stateOf(id, "rauf", orgId)
    return { id, token: state.url.split("/k/win/")[1], storeToken: state.stores[0].url.split("/k/win/")[1] }
  }
  const act = async (id: string, action: string, person = "rauf", orgId = ORG) => {
    as(person, orgId)
    return read(await (await load.action()).POST(staff(`/${id}/action`, { action }), ctx({ id })))
  }
  const stateOf = async (id: string, person = "rauf", orgId = ORG) => {
    as(person, orgId)
    return (await read(await (await load.one()).GET(staff(`/${id}`), ctx({ id })))).body.data
  }
  const save = async (id: string, body: Record<string, unknown>, person = "rauf") => {
    as(person)
    return read(await (await load.one()).PUT(staff(`/${id}`, body, "PUT"), ctx({ id })))
  }
  const queue = async (id: string, filter = "review", person = "rauf") => {
    as(person)
    return (await read(await (await load.entries()).GET(staff(`/${id}/entries?filter=${filter}`), ctx({ id })))).body.data.entries
  }
  const decide = async (id: string, entryId: string, body: Record<string, unknown>, person = "rauf") => {
    as(person)
    return read(await (await load.decide()).POST(staff(`/${id}/entries/${entryId}`, body), ctx({ id, entryId })))
  }
  const prize = async (id: string, code: string, give: boolean, person = "leyla", orgId = ORG) => {
    as(person, orgId)
    return read(await (await load.prize()).POST(staff(`/${id}/prize`, { code, give }), ctx({ id })))
  }

  beforeAll(async () => {
    // The runtime guard refuses /tmp, as it should in production.
    runtime = mkdtempSync(path.join(homedir(), ".loyalty-campaign-runtime-"))
    logs = mkdtempSync(path.join(homedir(), ".loyalty-campaign-logs-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-campaign-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `${migrationRules()}\n${RLS_TABLES.map(tenantPolicy).join("\n")}\nGRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminDb, organizationForeignKeys())
    vi.stubGlobal("fetch", vi.fn(fakeOutside))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    await bypass(async () => {
      for (const id of [ORG, OTHER, PLAIN, "org-leaddrive"]) {
        await prisma.organization.create({ data: { id, name: `Şirkət ${id}`, slug: id, settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, sales: true, settings: true, ...(id === PLAIN ? {} : { loyalty: true }) } } })
        for (const [person, role] of PEOPLE) await prisma.user.create({ data: { id: `${person}-${id}`, organizationId: id, email: `${person}@${id}.example`, name: person, passwordHash: "x", role } })
      }
      await prisma.channelConfig.create({ data: { organizationId: "org-leaddrive", channelType: "whatsapp", configName: "LeadDrive", apiKey: "meta-token", phoneNumberId: "pn-leaddrive", isActive: true } })
    })
  }, 420_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    vi.unstubAllGlobals()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    for (const dir of [runtime, logs]) if (dir) rmSync(dir, { recursive: true, force: true })
  }, 120_000)

  it("only those who run the module make a campaign, and a draft does not exist outside", async () => {
    for (const person of ["leyla", "nigar"]) {
      as(person)
      expect((await read(await (await load.list()).POST(staff("", rules()), undefined as never))).status).toBe(403)
    }
    as("rauf", PLAIN)
    expect((await read(await (await load.list()).GET(staff(""), undefined as never))).status).toBe(403)
    as("rauf")
    expect((await read(await (await load.list()).POST(staff("", rules({ prizes: [] })), undefined as never))).body).toMatchObject({ code: "RULES", problem: "prizes" })

    const draft = await campaign({}, false)
    expect((await phoneBrowser(draft.token).view()).status).toBe(404)
    expect((await phoneBrowser(draft.token.slice(0, -2) + "zz").view()).status).toBe(404)
    expect((await act(draft.id, "start")).status).toBe(200)
    expect((await phoneBrowser(draft.token).view()).body.data).toMatchObject({ campaign: "Al və Qazan", phase: "open", channel: "whatsapp", prizes: ["Çanta"], me: null })
    as("rauf")
    const [store] = (await stateOf(draft.id)).stores
    const qr = await (await load.qr()).GET(staff(`/${draft.id}/qr?store=${store.id}`), ctx({ id: draft.id }))
    expect(qr.headers.get("content-type")).toBe("image/png")
  })

  it("QR → number → code → receipt → box → prize → handed over once", async () => {
    const { id, storeToken } = await campaign()
    const phone = phoneBrowser(storeToken)
    expect((await phone.view()).body.data.store).toBe("Nur market")
    await phone.view()
    expect((await phone.receipt(photo("nobody"))).body.code).toBe("SIGNED_OUT")
    expect((await phone.code("12")).body.code).toBe("BAD_PHONE")
    expect((await phone.code("0501112233")).body.success).toBe(true)
    expect((await phone.code("0501112233")).body.code).toBe("CODE_TOO_SOON")
    const code = outside.codes.get("994501112233")!
    expect((await phone.confirm("0501112233", code === "000000" ? "111111" : "000000")).body).toMatchObject({ code: "CODE_WRONG", attemptsLeft: 4 })
    expect((await phone.confirm("0501112233", code)).body.success).toBe(true)

    outside.readings.set("first", reading())
    const sent = await phone.receipt(photo("first"))
    expect(sent.body, JSON.stringify(sent.body)).toMatchObject({ success: true, usedToday: 1, entry: { state: "box" } })
    const won = await phone.draw(sent.body.entry.id)
    expect(won.body.entry).toMatchObject({ state: "won", prize: "Çanta", code: expect.stringMatching(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/) })
    expect((await phone.draw(sent.body.entry.id)).body.entry.code).toBe(won.body.entry.code)
    // A stranger's session does not open somebody else's box.
    expect((await (await shopper(storeToken)).draw(sent.body.entry.id)).body.code).toBe("NOT_READY")

    expect((await prize(id, won.body.entry.code, false)).body.data).toMatchObject({ state: "waiting", entry: { prize: "Çanta", store: "Nur market", phone: expect.stringContaining("•") } })
    const two = await Promise.all([prize(id, won.body.entry.code, true), prize(id, won.body.entry.code, true)])
    expect(two.map((answer) => answer.body.data.state).sort()).toEqual(["handed", "used"])
    expect((await prize(id, "AAAA-AAAA", true)).body.code).toBe("CODE_UNKNOWN")
    expect((await prize(id, won.body.entry.code, true, "nigar")).body.code).toBe("NOT_TILL_STAFF")
    expect((await phone.view()).body.data.me.entries[0]).toMatchObject({ state: "won", handedAt: expect.any(String) })

    const state = await stateOf(id)
    expect(state.figures).toMatchObject({ scans: 1, players: 2, senders: 1, accepted: 1, winners: 1, won: 1, handed: 1, receipts: { all: 1, approved: 1 } })
    expect(state.log.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["create", "start", "prize_won", "hand_prize"]))

    // Whoever is not running the campaign sees that a prize was won, never the code that is worth it.
    expect((await queue(id, "winners", "nigar"))[0]).toMatchObject({ prize: "Çanta", code: null })
    expect((await queue(id, "winners"))[0].code).toBe(won.body.entry.code)
    expect(JSON.stringify(state.log)).not.toContain(won.body.entry.code)

    // The number is sealed in the table and the photo on the disk; the staff's own route opens the photo.
    const stored = await bypass(() => prisma.loyaltyCampaignPlayer.findMany({ where: { campaignId: id } }))
    expect(JSON.stringify(stored)).not.toContain("501112233")
    const folder = path.join(runtime, readdirSync(runtime, { recursive: true }).map(String).find((name) => name.endsWith(`loyalty-receipts/${ORG}`))!)
    const file = readdirSync(folder)[0]
    expect(readFileSync(path.join(folder, file)).includes("photo:")).toBe(false)
    as("nigar")
    const shown = await (await load.photo()).GET(staff("/x"), ctx({ id, entryId: sent.body.entry.id }))
    expect(Buffer.from(await shown.arrayBuffer()).equals(photo("first"))).toBe(true)
  })

  it("one receipt is accepted once: the same photo, another photo, two phones at one moment", async () => {
    const { id, token } = await campaign()
    const [first, second] = [await shopper(token), await shopper(token)]
    const paper = reading({ fiscalId: "4xWnBxTrMQ8f", number: "777", total: "31.70", time: "18:05" })
    expect((await send(first, "paper-1", paper)).body.entry.state).toBe("box")
    const before = outside.reads
    expect((await second.receipt(photo("paper-1"))).body.entry).toMatchObject({ state: "rejected", reason: "duplicate" })
    expect(outside.reads).toBe(before)
    // Photographed again, two letters read differently.
    expect((await send(second, "paper-2", { ...paper, fiscalId: "4XWN8xTrMO8f" })).body.entry.reason).toBe("duplicate")
    expect((await send(second, "paper-3", { ...paper, fiscalId: "4xWnBxTrMQ9f" })).body.entry.reason).toBe("duplicate")

    const same = reading({ total: "44.10" })
    outside.readings.set("race-a", same)
    outside.readings.set("race-b", same)
    const [third, fourth] = [await shopper(token), await shopper(token)]
    const race = await Promise.all([third.receipt(photo("race-a")), fourth.receipt(photo("race-b"))])
    expect(race.map((answer) => answer.body.entry.state).sort()).toEqual(["box", "rejected"])
    expect((await stateOf(id)).figures.receipts).toMatchObject({ approved: 2, rejected: 4 })
  })

  it("what cannot be settled waits for a person, and their word reaches the shopper", async () => {
    const { id, token } = await campaign({ dailyReceipts: 5 })
    const phone = await shopper(token)
    expect((await send(phone, "few", reading({ items: [{ text: "CAY BREND 100Q", quantity: 1, product: 1 }, { text: "COREK", quantity: 1, product: 0 }] }))).body.entry)
      .toMatchObject({ state: "rejected", reason: "too_few", items: [{ text: "CAY BREND 100Q", counted: true }, { text: "COREK", counted: false }] })
    expect((await send(phone, "old", reading({ date: plusDays(-30) }))).body.entry.reason).toBe("day_out")
    const blurred = (await send(phone, "blurred", reading({ readable: false }))).body.entry
    const silent = (await send(phone, "silent", "down")).body.entry
    const guess = (await send(phone, "guess", reading({ items: [{ text: "QARA CAY BRD", quantity: 3, product: 1 }] }))).body.entry
    expect([blurred, silent, guess].map((entry) => entry.state)).toEqual(["review", "review", "review"])
    expect((await queue(id)).map((entry: { reason: string }) => entry.reason)).toEqual(["unreadable", "not_read", "product_unsure"])
    expect((await phone.draw(blurred.id)).body.code).toBe("NOT_READY")

    expect((await decide(id, blurred.id, { approve: true }, "leyla")).status).toBe(403)
    expect((await decide(id, blurred.id, { approve: false })).body.code).toBe("REASON_REQUIRED")
    expect((await decide(id, blurred.id, { approve: true })).body.data.entry).toMatchObject({ status: "approved", reviewedBy: "rauf" })
    expect((await decide(id, blurred.id, { approve: false, reason: "fake" })).body.code).toBe("ALREADY_DECIDED")
    expect((await decide(id, silent.id, { approve: false, reason: "unreadable" })).status).toBe(200)
    const mine = (await phone.view()).body.data.me.entries
    expect(mine.find((entry: { id: string }) => entry.id === blurred.id).state).toBe("box")
    expect(mine.find((entry: { id: string }) => entry.id === silent.id)).toMatchObject({ state: "rejected", reason: "unreadable" })
    expect((await phone.draw(blurred.id)).body.entry.state).toBe("won")
  })

  it("a number has its daily limit, also when it sends everything at once", async () => {
    const { token } = await campaign({ dailyReceipts: 2 })
    const phone = await shopper(token)
    for (const label of ["l1", "l2", "l3", "l4"]) outside.readings.set(label, reading())
    const answers = await Promise.all(["l1", "l2", "l3", "l4"].map((label) => phone.receipt(photo(label))))
    expect(answers.map((answer) => answer.body.code ?? answer.body.entry.state).sort()).toEqual(["LIMIT", "LIMIT", "box", "box"])
  })

  it("never more prizes than there are, nor more than a day allows", async () => {
    const boxes = async (token: string, count: number) => {
      const phones = await Promise.all(Array.from({ length: count }, () => shopper(token)))
      const sent = await Promise.all(phones.map((phone, index) => send(phone, `${token.slice(-6)}-${index}`, reading())))
      return (await Promise.all(phones.map((phone, index) => phone.draw(sent[index].body.entry.id)))).map((answer) => answer.body.entry.state).sort()
    }
    const few = await campaign({ prizes: [{ name: "Qulaqlıq", total: 2, chance: 10_000, daily: 10 }] })
    expect(await boxes(few.token, 5)).toEqual(["lost", "lost", "lost", "won", "won"])
    const daily = await campaign({ prizes: [{ name: "Termos", total: 50, chance: 10_000, daily: 1 }] })
    expect(await boxes(daily.token, 3)).toEqual(["lost", "lost", "won"])
  })

  it("the rules of a started campaign change only through a second person", async () => {
    const { id, token } = await campaign()
    const phone = await shopper(token)
    const sent = await send(phone, "locked", reading())
    await phone.draw(sent.body.entry.id)
    const { rules: { prizes: [{ id: bag }], products }, stores } = await stateOf(id)
    const more = rules({ products, stores, prizes: [{ id: bag, name: "Çanta", total: 200, chance: 10_000, daily: 100 }] })
    expect((await save(id, more)).body.data).toMatchObject({ proposed: true })
    const waiting = await stateOf(id, "admin")
    expect(waiting.rules.prizes[0].total).toBe(100)
    expect(waiting.pending).toMatchObject({ byName: "rauf", mine: false, changes: [{ what: "prize_total", from: 100, to: 200 }] })
    expect(waiting.pending.rules.prizes[0].total).toBe(200)
    // The form goes on from the waiting change. A new name sent with it does not make it the renamer's own: she may
    // still approve it, and he may not.
    expect((await save(id, more, "admin")).body.code).toBe("NOTHING_CHANGED")
    expect((await save(id, { ...more, name: "Başqa ad" }, "admin")).body.data).toMatchObject({ proposed: false })
    expect(await stateOf(id, "admin")).toMatchObject({ name: "Başqa ad", pending: { byName: "rauf", mine: false }, rules: { prizes: [{ total: 100 }] } })
    // The old rules put back by hand take the change away.
    const before = { ...more, name: "Başqa ad", prizes: [{ id: bag, name: "Çanta", total: 100, chance: 10_000, daily: 100 }] }
    expect((await save(id, before)).body.data).toMatchObject({ proposed: false })
    expect((await stateOf(id)).pending).toBeNull()
    expect((await save(id, { ...more, name: "Başqa ad" })).body.data).toMatchObject({ proposed: true })
    expect((await act(id, "approve_change", "rauf")).body.code).toBe("OWN_CHANGE")
    expect((await act(id, "approve_change", "admin")).status).toBe(200)
    expect(await stateOf(id)).toMatchObject({ pending: null, rules: { prizes: [{ id: bag, total: 200 }] } })
    // A prize that was won cannot be taken away; a name changes at once.
    expect((await save(id, rules({ prizes: [{ name: "Termos", total: 5, chance: 100, daily: 1 }] }))).body.code).toBe("BELOW_WON")
    expect((await save(id, { ...more, name: "Yeni ad" })).body.data).toMatchObject({ proposed: false })

    // Whoever writes to the tables directly meets the same rules.
    const direct = (statement: string) => bypass(() => prisma.$executeRawUnsafe(statement))
    await expect(direct(`UPDATE "loyalty_campaigns" SET "prizes" = '[]' WHERE "id" = '${id}'`)).rejects.toThrow(/LOYALTY_CAMPAIGN_RULES_LOCKED/)
    await expect(direct(`UPDATE "loyalty_campaign_entries" SET "prizeId" = 'p9' WHERE "id" = '${sent.body.entry.id}'`)).rejects.toThrow(/LOYALTY_CAMPAIGN_RESULT_KEPT/)
    await expect(direct(`UPDATE "loyalty_campaign_entries" SET "handedAt" = now() WHERE "id" = '${sent.body.entry.id}'`)).rejects.toThrow(/handed_check/)

    expect((await act(id, "delete")).body.code).toBe("WRONG_STATE")
    expect((await act(id, "pause")).status).toBe(200)
    expect((await send(phone, "paused", reading())).body.code).toBe("CLOSED")
    expect((await act(id, "finish")).status).toBe(200)
    expect((await act(id, "resume")).body.code).toBe("WRONG_STATE")
    // It says the day it was finished and by whom, not the planned last day, and gives no QR to print; the page's link stays for the winner.
    const over = await stateOf(id)
    expect(over).toMatchObject({ phase: "over", ended: { on: today, early: true, by: "rauf" }, qr: null })
    expect(over.url).toContain("/k/win/")
    expect(over.stores.length).toBeGreaterThan(0)
    expect(over.stores.every((store: { url: string | null }) => store.url === null)).toBe(true)
    as("rauf")
    expect((await (await load.qr()).GET(staff(`/${id}/qr`), ctx({ id }))).status).toBe(404)
    expect((await (await load.qr()).GET(staff(`/${id}/qr?store=${over.stores[0].id}`), ctx({ id }))).status).toBe(404)
    const listed = (await read(await (await load.list()).GET(staff(""), undefined as never))).body.data.campaigns as Array<{ id: string; phase: string; ended: unknown }>
    expect(listed.find((row) => row.id === id)?.ended).toMatchObject({ on: today, early: true })
    expect(listed.filter((row) => row.phase === "open").every((row) => row.ended === null)).toBe(true)
    // One that simply ran out of days ended on its own last day, by nobody.
    const other = await campaign()
    expect(await stateOf(other.id)).toMatchObject({ phase: "open", ended: null })
    const admin = await import("@/lib/loyalty/campaign/admin")
    const { rules: planned } = await stateOf(other.id)
    const dayAfter = new Date(Date.parse(`${planned.endsOn}T12:00:00Z`) + 86_400_000)
    const ranOut = await rls.runWithTenant(ORG, () => admin.campaignState(ORG, other.id, { userId: `rauf-${ORG}`, mayManage: true, mayHand: true }, dayAfter))
    expect(ranOut).toMatchObject({ status: "active", phase: "over", ended: { on: planned.endsOn, early: false, by: null }, qr: null })
    expect(await rls.runWithTenant(ORG, () => admin.campaignQrPng(ORG, other.id, null, dayAfter))).toBeNull()
    // The winner still sees the code after the end.
    expect((await phone.view()).body.data).toMatchObject({ phase: "over", me: { entries: [{ state: "won" }] } })
  })

  it("the receipts say who sells at what price, and a competitor is marked while the campaign runs", async () => {
    const { id, token } = await campaign({ minItems: 1 })
    const prices = async (person = "rauf", body?: Record<string, unknown>, orgId = ORG) => {
      as(person, orgId)
      const route = await load.prices()
      return read(await (body ? route.POST : route.GET)(staff(`/${id}/prices`, body), ctx({ id })))
    }
    const basket = (store: string, own: string, rival: string, over: Record<string, unknown> = {}) => reading({
      store, address: "Bakı ş., Nizami küç. 12",
      items: [{ text: "CAY BREND 100Q", quantity: 2, price: own, sum: String(Number(own) * 2), product: 1 }, { text: "ROYAL CAY 100Q", quantity: 1, sum: rival }, { text: "PENDIR", quantity: 1, weighed: true, price: "14.00", sum: "5.20" }], ...over,
    })
    expect((await prices()).body.data).toMatchObject({ receipts: 0, priced: 0 })

    const nur = basket("Nur market", "5.60", "4.40")
    const phone = await shopper(token)
    expect((await send(phone, "price-1", nur)).body.entry.state).toBe("box")
    // Another photo of the same receipt is no second price; a receipt without our product still says what a shelf asks.
    expect((await send(phone, "price-1-again", nur)).body.entry.reason).toBe("duplicate")
    const other = await shopper(token)
    expect((await send(other, "price-2", basket("Günay market", "4.90", "5.10"))).body.entry.state).toBe("box")
    expect((await send(other, "price-3", reading({ store: "Günay market", address: "Bakı ş., Nizami küç. 12", items: [{ text: "ROYAL CAY 100Q", quantity: 1, price: "5.10" }] }))).body.entry.reason).toBe("too_few")
    // What waits for a person is not a price yet.
    expect((await send(other, "price-4", basket("Nur market", "9.99", "0.10", { handwritten: true }))).body.entry.state).toBe("review")

    const before = (await prices("nigar")).body.data
    expect(before).toMatchObject({ receipts: 3, priced: 3, cut: false, mayManage: false })
    expect(before.products[0]).toMatchObject({ low: 4.9, high: 5.6, compared: 0, rivals: [] })
    expect(before.others).toEqual([
      { key: "royal cay 100 q", text: "ROYAL CAY 100Q", receipts: 3, share: 100, low: 4.4, high: 5.1 },
      { key: "pendir", text: "PENDIR", receipts: 2, share: 67, low: null, high: null },
    ])

    const [{ id: product }] = before.products
    expect((await prices("leyla", { text: "ROYAL CAY 100Q", against: product })).status).toBe(403)
    expect((await prices("admin", { text: "ROYAL CAY 100Q", against: product }, OTHER)).status).toBe(404)
    expect((await prices("admin", undefined, OTHER)).status).toBe(404)
    expect((await prices("rauf", { text: "CAY BREND 100Q", against: product })).body).toMatchObject({ code: "RIVAL", problem: "ours" })
    // Two people mark at one moment: neither mark is lost.
    const both = await Promise.all([prices("rauf", { text: "ROYAL CAY 100Q", against: product }), prices("rauf", { text: "PENDIR", against: product })])
    expect(both.map((said) => said.status)).toEqual([200, 200])
    const marked = (await prices()).body.data.products[0]
    expect(marked.rivals.map((rival: { name: string }) => rival.name).sort()).toEqual(["PENDIR", "ROYAL CAY 100Q"])
    expect(marked.stores.map((store: { name: string; gap: number }) => [store.name, store.gap])).toEqual([["Nur market", 1.2], ["Günay market", -0.2]])
    expect(marked).toMatchObject({ compared: 2, cheaper: 1 })

    // The Excel lines are the lines the tab is made of.
    as("rauf")
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await (await (await load.export()).GET(staff(`/${id}/export`), ctx({ id }))).arrayBuffer())
    const rows = (book.getWorksheet("Qəbzin sətirləri")!.getSheetValues() as unknown[][]).filter(Boolean).slice(1).map((row) => row.slice(1))
    expect(rows).toHaveLength(7)
    expect(rows).toContainEqual([YESTERDAY, "Nur market", "Bakı ş., Nizami küç. 12", "ROYAL CAY 100Q", 1, 4.4, "Rəqib"])
    expect(rows).toContainEqual([YESTERDAY, "Nur market", "Bakı ş., Nizami küç. 12", "CAY BREND 100Q", 2, 5.6, "Bizim"])

    const cheese = marked.rivals.find((rival: { name: string }) => rival.name === "PENDIR").id
    expect((await prices("rauf", { remove: cheese })).body.data.products[0].rivals).toHaveLength(1)
    expect((await prices("rauf", { remove: cheese })).status).toBe(404)
    expect((await stateOf(id)).log.filter((row: { action: string }) => /rival/.test(row.action)).map((row: { action: string; detail: { rival: string } }) => [row.action, row.detail.rival])).toContainEqual(["unmark_rival", "PENDIR"])
    await expect(bypass(() => prisma.$executeRawUnsafe(`UPDATE "loyalty_campaigns" SET "rivals" = '{}' WHERE "id" = '${id}'`))).rejects.toThrow(/rivals_check/)
  })

  it("another company sees nothing, and the file holds whole numbers only for those who run the campaign", async () => {
    const { id, token } = await campaign()
    const phone = await shopper(token)
    const sent = await send(phone, "export", reading())
    const { code } = (await phone.draw(sent.body.entry.id)).body.entry
    as("admin", OTHER)
    expect((await read(await (await load.one()).GET(staff(`/${id}`), ctx({ id })))).status).toBe(404)
    expect((await (await load.photo()).GET(staff("/x"), ctx({ id, entryId: sent.body.entry.id }))).status).toBe(404)
    expect((await prize(id, code, true, "admin", OTHER)).body.code).toBe("CODE_UNKNOWN")
    expect((await act(id, "finish", "admin", OTHER)).status).toBe(404)

    as("leyla")
    expect((await (await load.export()).GET(staff(`/${id}/export`), ctx({ id }))).status).toBe(403)
    as("rauf")
    const file = await (await load.export()).GET(staff(`/${id}/export`), ctx({ id }))
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await file.arrayBuffer())
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["Qəbzlər", "Qaliblər", "Qəbzin sətirləri", "İştirakçılar"])
    const winner = book.getWorksheet("Qaliblər")!.getRow(2).values as unknown[]
    expect(winner).toContain(code)
    expect(winner.map(String).some((value) => value.replace(/\D/g, "").endsWith(phone.number.slice(1)))).toBe(true)
    // What the reader costs stands in the company's AI spend under its own name.
    await vi.waitFor(async () => expect(await bypass(() => prisma.aiUsage.count({ where: { organizationId: ORG, feature: "loyalty-receipts" } }))).toBeGreaterThan(0), { timeout: 5_000 })
  })

  it("a company deleted takes its campaigns with it", async () => {
    const { token } = await campaign({}, true, OTHER)
    await send(await shopper(token), "gone", reading())
    await bypass(() => prisma.organization.delete({ where: { id: OTHER } }))
    expect(await bypass(() => prisma.loyaltyCampaignEntry.count({ where: { organizationId: OTHER } }))).toBe(0)
  })
})

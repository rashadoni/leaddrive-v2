/**
 * Orders written in WhatsApp (owner 2026-11-28: «Да, строй») on a real Postgres under the
 * application's own role: the webhook's hand-over, the order agent's turn in the jobs process,
 * the order it writes through the line's own writer, the pharmacy's confirmation that tells the
 * managers (and sends no receipt on top of the chat), a person in the chat that stops the agent,
 * and a manager's decision that starts the next order — with FORCE row-level security.
 *
 * Stood in for: Gemini (a scripted model that calls the same tools), the catalog snapshot (two
 * items), the WhatsApp send and Meta. Everything else is real — the hand-over, the agent, the
 * order writer, announceCallOrder, the policies and CHECKs.
 *
 * Same database gate as pharmacy-phone-orders-postgres.test.ts: PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL
 * (admin connection), PHARMACY_PHONE_ORDERS_DB_GATE=required in `static-checks` and in the deploy.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Prisma, type PrismaClient } from "@prisma/client"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import type { ChatModel, ChatModelRequest, GeminiPart } from "@/lib/pharmacy-orders/whatsapp-orders/model"
import { NO_ANSWER_TEXT } from "@/lib/pharmacy-orders/whatsapp-orders/prompt"
import type { ChatOrderAgentDeps, ChatOrderHost } from "@/lib/pharmacy-orders/whatsapp-orders/agent"
import type { InboundPilotCatalog, InboundPilotConfig } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"

const adminUrl = process.env.PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL
if (!adminUrl && process.env.PHARMACY_PHONE_ORDERS_DB_GATE === "required") {
  throw new Error("PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL is required by the phone orders database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.PHARMACY_PHONE_ORDERS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `chat_orders_${process.pid}`
  const role = `chat_orders_app_${process.pid}`
  const password = `pw${process.pid}x${Date.now()}`
  const adminScratch = new URL(admin)
  adminScratch.pathname = `/${name}`
  const app = new URL(adminScratch)
  app.username = role
  app.password = password
  process.env.DATABASE_URL = app.toString()
  return { name, role, password, adminScratch: adminScratch.toString() }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORDERS_MIGRATION = "prisma/migrations/20261103090000_pharmacy_phone_orders/migration.sql"
const CHAT_MIGRATION = "prisma/migrations/20270105090000_pharmacy_whatsapp_orders/migration.sql"
const ZEYTUN = "org-zeytun"
const OTHER = "org-other"
const NUMBER = "ch-wa-zeytun"
const NOSPA = "11111111-1111-4111-8111-111111111111"
const KETONAL = "22222222-2222-4222-8222-222222222222"
const WA_ID = "994501234567"
const PHARMACY = { guid: "33333333-3333-4333-8333-333333333333", name: "92 Yasamal", address: "Bakı, Yasamal" }

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, statement: string) => prismaCli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const directory = mkdtempSync(path.join(tmpdir(), "chat-orders-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/** `db push` builds neither CHECKs nor policies: they come from the migrations themselves. */
function guards(): string {
  const orders = readFileSync(path.join(ROOT, ORDERS_MIGRATION), "utf8")
  const orderPolicies = orders.slice(orders.indexOf(`ALTER TABLE "pharmacy_phone_orders" ENABLE ROW LEVEL SECURITY`))
  const chat = readFileSync(path.join(ROOT, CHAT_MIGRATION), "utf8")
  const sourceCheck = chat.match(/ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT "pharmacy_phone_orders_source_check"[\s\S]*?;/)
  const sessionPolicies = chat.slice(chat.indexOf(`ALTER TABLE "pharmacy_chat_sessions" ENABLE ROW LEVEL SECURITY`))
  if (!orderPolicies.includes("FORCE ROW LEVEL SECURITY") || !sourceCheck || !sessionPolicies.includes("FORCE ROW LEVEL SECURITY")) {
    throw new Error("phone order or chat session guards not found in their migrations")
  }
  return [orderPolicies, sourceCheck[0], sessionPolicies].join("\n")
}

/** Two items of Zeytun's feed, searched by any word of their names. */
const ITEMS = [
  { externalId: NOSPA, itemCode: "00000009322", name: "Но-шпа 2мл 40 мг № 25", nameAz: "No-şpa 2ml 40 mq № 25",
    priceAsReported: "12.5", baseUnitAsReported: "шт", quantityAsReported: "100" },
  { externalId: KETONAL, itemCode: "00000006612", name: "Кетонал 2 мл № 10", nameAz: "Ketonal 2 ml № 10",
    priceAsReported: "8", baseUnitAsReported: "шт", quantityAsReported: "7" },
]
/** Products 1C stopped listing since the order was taken (sold out): the snapshot no longer has them. */
const soldOut = new Set<string>()
const CATALOG = {
  organizationId: "inspection", scopeKey: "a".repeat(64), version: "b".repeat(64), observedAt: "2026-11-28T06:00:00.000Z", source: "attachment",
  search(query: { text?: string; externalId?: string }) {
    const listed = ITEMS.filter((item) => !soldOut.has(item.externalId))
    const items = query.externalId ? listed.filter((item) => item.externalId === query.externalId)
      : listed.filter((item) => query.text!.toLowerCase().includes(item.externalId === NOSPA ? "nospa" : "ketonal"))
    return { status: items.length ? "candidates_only" : "not_found_in_snapshot", candidateCount: items.length, candidates: items.map((item) => ({ ...item })) }
  },
} as unknown as InboundPilotCatalog

const GRANT = {
  version: 1, enabled: true, purpose: "zeytun_line", id: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", organizationId: ZEYTUN,
  channelConfigId: "ch-voip", issuedAt: "2026-11-01T00:00:00.000Z", approvalReference: "test",
  approvedSource: { organizationId: "inspection", scopeKey: "a".repeat(64) }, orderOrganizationId: ZEYTUN,
}

/** Gemini stood in for: each turn plays its rounds in order, after checking what the agent gave it. */
/** One round of the scripted model; null is a round Google gave no answer to (model.ts, asked twice). */
type Round = (request: ChatModelRequest) => GeminiPart[] | null | Promise<GeminiPart[] | null>
const call = (name: string, args: Record<string, unknown> = {}): GeminiPart[] => [{ functionCall: { name, args }, thoughtSignature: "sig" }]
const said = (text: string): GeminiPart[] => [{ text }]

/** What a person reads on the file's first page, by pdf.js itself. */
async function readPdf(bytes: Uint8Array) {
  const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
  const lib = (await import(/* @vite-ignore */ address)) as { GlobalWorkerOptions: { workerSrc: string }
    getDocument: (options: unknown) => { promise: Promise<{ getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str: string }> }> }> }> } }
  lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
  const page = await (await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise).getPage(1)
  return (await page.getTextContent()).items.map((item) => item.str).join(" ")
}
const lastToolAnswer = (request: ChatModelRequest) => request.contents.at(-1)!.parts[0].functionResponse!.response as Record<string, unknown>

describe.skipIf(!scratch)("orders written in WhatsApp on a real Postgres under row-level security", () => {
  let admin!: PrismaClient
  let app!: PrismaClient
  let agent!: typeof import("@/lib/pharmacy-orders/whatsapp-orders/agent")
  let handOver!: typeof import("@/lib/pharmacy-orders/whatsapp-orders/hand-over").handOverChatOrderMessage
  let orders!: typeof import("@/lib/voice-agent/pharmacy/phone-orders")
  let notice!: typeof import("@/lib/pharmacy-orders/manager-notice")
  let rls!: typeof import("@/lib/rls-context")
  let rounds: Round[] = []
  let requests: ChatModelRequest[] = []
  let replies: Array<{ body: string; to: string }> = []
  let announced: string[] = []
  let people: string[] = []
  /** Pictures the agent can open, by the address the webhook stored them at (photo.ts). */
  let pictures = new Map<string, { mimeType: string; data: string }>()
  let clock = Date.parse("2026-11-28T09:00:00.000Z")

  const model: ChatModel = async (request) => {
    requests.push(structuredClone(request))
    const next = rounds.shift()
    if (!next) throw new Error("the model was asked more rounds than the test scripted")
    return next(request)
  }

  const host = (): ChatOrderHost => ({
    loadConfig: async () => structuredClone(GRANT),
    loadCatalog: async () => CATALOG,
    findPharmacies: async (_config, phone) => (phone === `+${WA_ID}` ? [PHARMACY] : []),
    // The line host's composition (zeytun-inbound-host.ts saveChatOrder): the number's one pharmacy, after the call.
    saveChatOrder: (config: InboundPilotConfig, chat, catalog, lines, _pharmacy, final) => orders.savePhoneOrderFromCall(app, {
      organizationId: config.orderOrganizationId!, providerCallId: chat.providerCallId, callStartedAt: chat.startedAt,
      callerPhoneE164: chat.fromNumber, identification: "phone_unique", pharmacyName: PHARMACY.name, pharmacyGuid: PHARMACY.guid,
      pharmacyAddress: PHARMACY.address, catalog, lines, afterCall: true,
      // A call's order corrected in the chat (review.ts), as the line host composes it.
      ...(chat.review ? { final: true, correction: true } : { final, source: "whatsapp" as const, conversationId: chat.conversationId }) }),
    cancelChatOrder: async (config: InboundPilotConfig, chat) =>
      (await orders.cancelPhoneOrderFromCall(app, { organizationId: config.orderOrganizationId!, providerCallId: chat.providerCallId })).status,
  })

  const deps = (): ChatOrderAgentDeps => ({
    db: app, host: host(), model: async () => model,
    reply: async (input) => {
      replies.push({ body: input.body, to: input.to })
      // As sendConversationReply records it.
      await rls.runWithTenant(input.organizationId, () => app.channelMessage.create({ data: { organizationId: input.organizationId,
        channelConfigId: input.channelConfigId, direction: "outbound", channelType: "whatsapp", from: "zeytun", to: input.to, body: input.body,
        status: "sent", conversationId: input.conversationId, createdAt: new Date(clock), metadata: { aiAutoReply: true, pharmacyChatOrder: true } } }))
      return true
    },
    announce: async (_orgId, providerCallId) => { announced.push(providerCallId) },
    needsPerson: async (_orgId, conversationId) => { people.push(conversationId) },
    photo: async (_orgId, mediaUrl) => pictures.get(mediaUrl ?? "") ?? null,
    now: () => clock,
  })

  /** The pharmacy writes: the message as the webhook saves it, then its hand-over. */
  async function pharmacyWrites(conversationId: string, body: string) {
    clock += 60_000
    const message = await admin.channelMessage.create({ data: { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "inbound",
      channelType: "whatsapp", from: WA_ID, to: "zeytun", body, conversationId, createdAt: new Date(clock) } })
    await handOver(app, { organizationId: ZEYTUN, channelConfigId: NUMBER, conversationId, messageId: message.id, receivedAt: message.createdAt })
    return message
  }
  /** The pharmacy sends a picture: the row as the webhook saves it (lib/whatsapp-message-text.ts, lib/whatsapp-media.ts). */
  async function pharmacySendsPhoto(conversationId: string, mediaUrl: string | null, caption?: string) {
    clock += 60_000
    const message = await admin.channelMessage.create({ data: { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "inbound",
      channelType: "whatsapp", from: WA_ID, to: "zeytun", body: caption ?? "[Изображение]", messageType: "image", mediaUrl, conversationId,
      createdAt: new Date(clock) } })
    await handOver(app, { organizationId: ZEYTUN, channelConfigId: NUMBER, conversationId, messageId: message.id, receivedAt: message.createdAt })
    return message
  }
  const quietly = async () => { clock += 5_000; return agent.runChatOrders(deps()) }
  const aMinuteLater = async () => { clock += agent.CHAT_ORDER_RETRY_MS + 1_000; return agent.runChatOrders(deps()) }

  beforeAll(async () => {
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminScratch })
    sql(scratch!.adminScratch, guards())
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD '${scratch!.password}' NOSUPERUSER NOBYPASSRLS`)
    sql(scratch!.adminScratch, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    sql(scratch!.adminScratch, `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}"`)
    const { PrismaClient: Client } = await import("@prisma/client")
    admin = new Client<Prisma.PrismaClientOptions>({ datasourceUrl: scratch!.adminScratch })
    await admin.organization.createMany({ data: [
      { id: ZEYTUN, name: "Zeytun Pharma", slug: "zeytun", features: ["pharmacy_phone_orders"] },
      { id: OTHER, name: "Other", slug: "other", features: [] },
    ] })
    await admin.channelConfig.create({ data: { id: NUMBER, organizationId: ZEYTUN, channelType: "whatsapp", configName: "Zeytun",
      settings: { pharmacyOrders: { enabled: true, onlyFrom: [] } } } })
    app = (await import("@/lib/prisma")).prisma as unknown as PrismaClient
    agent = await import("@/lib/pharmacy-orders/whatsapp-orders/agent")
    handOver = (await import("@/lib/pharmacy-orders/whatsapp-orders/hand-over")).handOverChatOrderMessage
    orders = await import("@/lib/voice-agent/pharmacy/phone-orders")
    notice = await import("@/lib/pharmacy-orders/manager-notice")
    rls = await import("@/lib/rls-context")
  }, 300_000)

  afterAll(async () => {
    await app?.$disconnect()
    await admin?.$disconnect()
    if (scratch) {
      sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
    }
  }, 60_000)

  let conversation = ""
  beforeEach(async () => {
    await admin.pharmacyChatSession.deleteMany({})
    await admin.channelMessage.deleteMany({})
    await admin.pharmacyPhoneOrder.deleteMany({})
    await admin.socialConversation.deleteMany({})
    conversation = (await admin.socialConversation.create({ data: { organizationId: ZEYTUN, platform: "whatsapp", externalId: WA_ID,
      channelConfigId: NUMBER, contactName: "92 Yasamal" } })).id
    rounds = []; requests = []; replies = []; announced = []; people = []; pictures = new Map()
    soldOut.clear()
  })

  /** The first turn: a search, the draft saved, the list sent back for confirmation. */
  const draftRounds = (): Round[] => [
    (request) => {
      expect(request.system).toContain("92 Yasamal, Bakı, Yasamal (by the sender's number)")
      expect(JSON.stringify(request.contents)).toContain("nospa 10 qutu")
      return call("search_products", { query: "nospa" })
    },
    (request) => {
      expect(lastToolAnswer(request)).toMatchObject({ status: "found", candidates: [{ code: "p1", name: "No-şpa 2ml 40 mq № 25", price: "12.5 AZN per qutu", stock: "100+ qutu" }] })
      return call("save_order", { lines: [{ code: "p1", text: "nospa 10 qutu", quantity: 10, unit: "qutu" }], final: false })
    },
    (request) => {
      expect(lastToolAnswer(request)).toMatchObject({ status: "saved", number: "TS-1001", total: "125.00 AZN" })
      return said("1. No-şpa 2ml 40 mq № 25 — 10 qutu — 125.00 AZN\nCəmi: 125.00 AZN. Təsdiq edirsiniz?")
    },
  ]

  it("answers a burst of messages once, after the chat goes quiet, with the order drafted from 1C", async () => {
    await pharmacyWrites(conversation, "Salam")
    await pharmacyWrites(conversation, "nospa 10 qutu")
    // Not quiet yet: the agent waits for the pharmacy to finish writing.
    expect((await agent.runChatOrders(deps())).turns).toEqual([])
    rounds = draftRounds()
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    expect(replies).toEqual([{ to: WA_ID, body: expect.stringContaining("Təsdiq edirsiniz?") }])
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ include: { lines: true } })
    expect(order).toMatchObject({ providerCallId: `wa:${conversation}:1`, source: "whatsapp", conversationId: conversation, status: "pending_review",
      finishedOnCallAt: null, pharmacyIdentification: "phone_unique", pharmacyName: "92 Yasamal", organizationId: ZEYTUN })
    expect(order.lines.map((line) => [line.externalId, line.quantity, line.lineTotal?.toFixed(2)])).toEqual([[NOSPA, 10, "125.00"]])
    // Nothing goes to the managers before the pharmacy confirms.
    expect(announced).toEqual([])
    // Answered once: nothing is due until the pharmacy writes again.
    expect((await quietly()).turns).toEqual([])
  })

  // Owner's first trial, 2026-11-29: his chat with the number had older messages (a booking, a manager's answer);
  // the agent took an old answer for «a person already answered» and stayed silent.
  it("answers the first message of a chat that has an older history, and reads only what was handed to it", async () => {
    const before = new Date(clock - 2 * 24 * 60 * 60_000)
    await admin.channelMessage.createMany({ data: [
      { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "inbound", channelType: "whatsapp", from: WA_ID, to: "zeytun",
        body: "Görüşə yazılmaq istəyirəm", conversationId: conversation, createdAt: before },
      { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "outbound", channelType: "whatsapp", from: "zeytun", to: WA_ID,
        body: "Sabah 11:00 uyğundur", status: "sent", conversationId: conversation, createdAt: new Date(before.getTime() + 60_000) },
    ] })
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = draftRounds()
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    expect(JSON.stringify(requests[0].contents)).not.toContain("Görüşə")
    expect(JSON.stringify(requests[0].contents)).not.toContain("11:00")
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "answered", rounds: 3, saved: true, final: false })
  })

  it("finishes the order on the pharmacy's confirmation and tells the managers, without a receipt on top of the chat", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = draftRounds()
    await quietly()
    await pharmacyWrites(conversation, "bəli")
    rounds = [
      (request) => {
        expect(request.system).toContain("o1: No-şpa 2ml 40 mq № 25 — 10 qutu")
        return call("save_order", { lines: [{ code: "o1", text: "nospa 10 qutu", quantity: 10, unit: "qutu" }], final: true })
      },
      () => said("Sifarişiniz qəbul olundu, nömrə TS-1001. Menecerimiz yoxlayıb təsdiq edəcək."),
    ]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ include: { lines: true } })
    expect(order.finishedOnCallAt).not.toBeNull()
    expect(order.lines.map((line) => line.externalId)).toEqual([NOSPA])
    expect(announced).toEqual([`wa:${conversation}:1`])
    // The real notice: the managers' template goes, the pharmacy's receipt does not (it has the list in the chat).
    await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { managerWhatsApp: ["+994551112233"] } } } })
    const sent: string[] = []
    const fetcher = (async (_url: string, init: { body: string }) => {
      sent.push((JSON.parse(init.body) as { template: { name: string } }).template.name)
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 })
    }) as unknown as typeof fetch
    const result = await notice.announceCallOrder(app, ZEYTUN, `wa:${conversation}:1`,
      { fetch: fetcher, sender: async () => ({ phoneNumberId: "pn", accessToken: "token" }) as never })
    expect(result?.pharmacy).toBeNull()
    expect(sent).toEqual(["phone_order_new"])
  })

  it("speaks for the company the line names, and for the code's own when it names none", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = draftRounds()
    await quietly()
    expect(requests[0].system).toContain("orders from pharmacies for Zeytun Pharmaceuticals in WhatsApp")
    await pharmacyWrites(conversation, "salam")
    rounds = [() => said("Salam!")]
    requests = []
    clock += 5_000
    await agent.runChatOrders({ ...deps(), company: async (organizationId) => (organizationId === ZEYTUN ? "Avromed" : "") })
    expect(requests[0].system).toContain("orders from pharmacies for Avromed in WhatsApp")
    expect(requests[0].system).not.toMatch(/zeytun/iu)
  })

  it("stays silent once a person has the chat", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    await admin.socialConversation.update({ where: { id: conversation }, data: { assignedTo: "user-1" } })
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "person" }])
    // Why it stayed silent is kept on the session: a silence must be explainable without the process journal.
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "person", person: "assigned", at: expect.any(String) })
    expect(requests).toEqual([])
    expect(replies).toEqual([])
    expect(await admin.pharmacyPhoneOrder.count()).toBe(0)
  })

  // Owner, 2026-11-30 («закрывай открытые»): until then a photo of the list was answered with «напишите текстом».
  it("reads a photo of the list as the order: the model is given the picture itself, and the order is drafted from it", async () => {
    const stored = `/uploads/whatsapp/${ZEYTUN}/0123456789abcdef.jpg`
    pictures.set(stored, { mimeType: "image/jpeg", data: "/9j/4AAQSkZJRg==" })
    await pharmacySendsPhoto(conversation, stored)
    const shown = (request: ChatModelRequest) => request.contents.at(-1)!.parts.map((part) => part.inlineData ? "<picture>" : part.text)
    rounds = [
      (request) => {
        // The picture follows its mark, in the pharmacy's turn; the webhook's placeholder is not passed off as its words.
        expect(shown(request)).toEqual([expect.stringMatching(/^\[\d\d:\d\d\] \[photo\]$/), "<picture>"])
        expect(request.contents.at(-1)!.role).toBe("user")
        expect(request.contents.at(-1)!.parts[1].inlineData).toEqual({ mimeType: "image/jpeg", data: "/9j/4AAQSkZJRg==" })
        expect(JSON.stringify(request.contents)).not.toContain("Изображение")
        expect(request.system).toContain("[photo]")
        return call("search_products", { query: "nospa" })
      },
      (request) => {
        // The picture stays in the chat the model reads on every round of the turn.
        expect(JSON.stringify(request.contents)).toContain("/9j/4AAQSkZJRg==")
        return call("save_order", { lines: [{ code: "p1", text: "No-spa 10", quantity: 10, unit: "qutu" }], final: false })
      },
      () => said("1. No-şpa 2ml 40 mq № 25 — 10 qutu — 125.00 AZN\nCəmi: 125.00 AZN. Təsdiq edirsiniz?"),
    ]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    const order = await admin.pharmacyPhoneOrder.findFirstOrThrow({ include: { lines: true } })
    expect(order.lines.map((line) => [line.externalId, line.quantity])).toEqual([[NOSPA, 10]])
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "answered", photos: 1, saved: true })
  })

  it("keeps the words sent with a photo, and says so when a picture cannot be shown", async () => {
    const stored = `/uploads/whatsapp/${ZEYTUN}/fedcba9876543210.png`
    pictures.set(stored, { mimeType: "image/png", data: "iVBORw0KGgo=" })
    await pharmacySendsPhoto(conversation, stored, "bu siyahıdan hərəsindən 5 qutu")
    // A second picture the agent cannot open: too large, a kind the model does not read, or its file is gone.
    await pharmacySendsPhoto(conversation, `/uploads/whatsapp/${ZEYTUN}/00000000000000aa.jpg`)
    rounds = [
      (request) => {
        const parts = request.contents.at(-1)!.parts
        expect(parts.map((part) => part.inlineData ? "<picture>" : part.text)).toEqual([
          expect.stringMatching(/^\[\d\d:\d\d\] \[photo\] bu siyahıdan hərəsindən 5 qutu$/), "<picture>",
          expect.stringMatching(/^\[\d\d:\d\d\] \[photo, not available\]$/),
        ])
        expect(request.system).toContain("[photo, not available]")
        return said("İkinci şəkli aça bilmədim — siyahını yazın, zəhmət olmasa.")
      },
    ]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ photos: 1 })
  })

  it("stays silent when a manager answered after the pharmacy's message", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    await admin.channelMessage.create({ data: { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "outbound", channelType: "whatsapp",
      from: "zeytun", to: WA_ID, body: "Salam, indi baxıram", status: "sent", conversationId: conversation, createdAt: new Date(clock + 1_000) } })
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "person" }])
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "person", person: "answered" })
    expect(replies).toEqual([])
  })

  it("leaves what is not an order to a person: nothing is sent, the team is called", async () => {
    await pharmacyWrites(conversation, "Fakturanı nə vaxt göndərəcəksiniz?")
    rounds = [() => said("[[manager]]")]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "manager" }])
    expect(replies).toEqual([])
    expect(people).toEqual([conversation])
  })

  // Owner's trial, 2026-11-29: the round that writes out ten lines did not come back in time, the turn ended and
  // the pharmacy heard nothing.
  it("is not silent when the model gives no answer: the pharmacy is told a person will answer, once, and the team is called", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    // The first failure is only tried again: nothing is said, nobody is called.
    rounds = [() => call("search_products", { query: "nospa" }), () => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "retrying" }])
    expect([replies, people]).toEqual([[], []])
    rounds = [() => call("search_products", { query: "nospa" }), () => null]
    expect((await aMinuteLater()).turns).toEqual([{ conversationId: conversation, status: "no_answer" }])
    expect(replies).toEqual([{ to: WA_ID, body: NO_ANSWER_TEXT.az }])
    expect(people).toEqual([conversation])
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "no_answer", model: "no_answer", rounds: 2, saved: false })
    // Answered for the agent: the same message is not tried again at every pass.
    expect(await quietly()).toMatchObject({ turns: [], waiting: 0 })
    // Still no answer on the next message: the team is called again, the pharmacy is not told twice.
    await pharmacyWrites(conversation, "?")
    rounds = [() => null, () => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "retrying" }])
    expect((await aMinuteLater()).turns).toEqual([{ conversationId: conversation, status: "no_answer" }])
    expect(replies).toHaveLength(1)
    expect(people).toEqual([conversation, conversation])
  })

  // Owner, 2026-12-21 («Да, добавь»): a failure that passes in a minute is not an apology and a call for a manager.
  it("answers a minute later when the model comes back, with what the pharmacy wrote meanwhile and the order as it was saved", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    const [search, save] = draftRounds()
    rounds = [search, save, () => null]
    expect(await quietly()).toMatchObject({ turns: [{ conversationId: conversation, status: "retrying" }], waiting: 0 })
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).handledAt).toBeNull()
    // The chat is held for the minute: another message does not start a second try beside it.
    await pharmacyWrites(conversation, "ketonal 2 qutu da")
    expect((await quietly()).turns).toEqual([])
    rounds = [(request) => {
      expect(request.system).toContain("TS-1001")
      const words = JSON.stringify(request.contents)
      expect(words).toContain("nospa 10 qutu")
      expect(words).toContain("ketonal 2 qutu da")
      return said("Ketonal — hansı forma: ampula, yoxsa gel?")
    }]
    expect(await aMinuteLater()).toMatchObject({ turns: [{ conversationId: conversation, status: "answered" }], waiting: 0 })
    expect(replies).toEqual([{ to: WA_ID, body: "Ketonal — hansı forma: ampula, yoxsa gel?" }])
    expect(people).toEqual([])
    expect(await admin.pharmacyPhoneOrder.count()).toBe(1)
    expect(await aMinuteLater()).toMatchObject({ turns: [], waiting: 0 })
    // A later failure has its own second try.
    await pharmacyWrites(conversation, "gel")
    rounds = [() => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "retrying" }])
  })

  it("does not answer after a minute what a manager has answered by then", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = [() => null]
    await quietly()
    await admin.channelMessage.create({ data: { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "outbound", channelType: "whatsapp",
      from: "zeytun", to: WA_ID, body: "Salam, indi baxıram", status: "sent", conversationId: conversation, createdAt: new Date(clock + 1_000) } })
    expect((await aMinuteLater()).turns).toEqual([{ conversationId: conversation, status: "person" }])
    expect([replies, people]).toEqual([[], []])
  })

  it("says it in Russian to a pharmacy that writes in Russian", async () => {
    await pharmacyWrites(conversation, "но-шпа 10 коробок")
    rounds = [() => null, () => null]
    await quietly()
    await aMinuteLater()
    expect(replies).toEqual([{ to: WA_ID, body: NO_ANSWER_TEXT.ru }])
  })

  it("gives the confirmed order's number when the order is saved and the model's last words do not come", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = draftRounds()
    await quietly()
    await pharmacyWrites(conversation, "bəli")
    rounds = [() => call("save_order", { lines: [{ code: "o1", text: "nospa 10 qutu", quantity: 10, unit: "qutu" }], final: true }), () => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
    expect(replies.at(-1)).toEqual({ to: WA_ID, body: "Sifarişiniz qəbul olundu, nömrə TS-1001. Menecerimiz yoxlayıb təsdiq edəcək." })
    expect(announced).toEqual([`wa:${conversation}:1`])
    expect(people).toEqual([])
    expect((await admin.pharmacyPhoneOrder.findFirstOrThrow()).finishedOnCallAt).not.toBeNull()
  })

  // The same trial: three messages written while the agent was answering waited for the quarter-hour pass.
  it("answers next a message that came while the chat was being answered, and keeps the chat its own while the model is slow", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    const [search, save, list] = draftRounds()
    rounds = [
      search,
      async (request) => {
        // The model is slow — longer than one lease — and the pharmacy writes meanwhile.
        clock += 100_000
        await pharmacyWrites(conversation, "ketonal 2 qutu da")
        return save(request)
      },
      async (request) => {
        // The new message is quiet by now, and no other run takes the chat: its lease was renewed before this round.
        clock += 5_000
        expect((await admin.pharmacyChatSession.findFirstOrThrow()).leaseUntil!.getTime()).toBeGreaterThan(clock)
        expect((await agent.runChatOrders(deps())).turns).toEqual([])
        return list(request)
      },
    ]
    const first = await quietly()
    expect(first.turns).toEqual([{ conversationId: conversation, status: "answered" }])
    // What it answered did not include the new message: the chat waits again, at once.
    expect(JSON.stringify(requests.at(-1)!.contents)).not.toContain("ketonal")
    expect(first).toMatchObject({ waiting: 1 })
    rounds = [(request) => {
      // TS-1024, 2026-12-21: the message was stored before the answer it interrupted, so the chat ended in the agent's
      // own words — Gemini refuses that («Requests ending with a model turn»), and the pharmacy got «cavab verə bilmirəm».
      expect(request.contents.at(-1)).toMatchObject({ role: "user", parts: [{ text: expect.stringContaining("ketonal 2 qutu da") }] })
      expect(request.contents.at(-2)).toMatchObject({ role: "model" })
      return said("Ketonal — hansı forma: ampula, yoxsa gel?")
    }]
    const second = await quietly()
    expect(second).toMatchObject({ turns: [{ conversationId: conversation, status: "answered" }], waiting: 0 })
    expect(replies.map((reply) => reply.body)).toEqual([expect.stringContaining("Təsdiq edirsiniz?"), "Ketonal — hansı forma: ampula, yoxsa gel?"])
  })

  it("starts a new order once a manager decided the last one", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    rounds = draftRounds()
    await quietly()
    await admin.pharmacyPhoneOrder.updateMany({ data: { status: "confirmed", confirmedAt: new Date(clock) } })
    await pharmacyWrites(conversation, "ketonal 2 qutu")
    rounds = [
      (request) => {
        // The decided order is not this chat's any more: no lines, only the new message.
        expect(request.system).toContain("No order yet in this chat.")
        expect(JSON.stringify(request.contents)).not.toContain("nospa")
        return call("search_products", { query: "ketonal" })
      },
      () => call("save_order", { lines: [{ code: "p1", text: "ketonal 2 qutu", quantity: 2, unit: "qutu" }], final: false }),
      (request) => {
        expect(lastToolAnswer(request)).toMatchObject({ status: "saved", number: "TS-1002" })
        return said("1. Ketonal — 2 qutu. Təsdiq edirsiniz?")
      },
    ]
    await quietly()
    const all = await admin.pharmacyPhoneOrder.findMany({ orderBy: { number: "asc" }, select: { providerCallId: true, status: true } })
    expect(all).toEqual([{ providerCallId: `wa:${conversation}:1`, status: "confirmed" }, { providerCallId: `wa:${conversation}:2`, status: "pending_review" }])
  })

  /**
   * Owner, 2026-12-13: the pharmacy's manager has no time to listen to every call. When the call is over the
   * pharmacy gets what it ordered as text (not the PDF: that comes with the manager's confirmation), reads it,
   * and writes or says in the same chat what to put right; the agent corrects the call's own order and sends
   * the updated list back — name, quantity, price, total.
   */
  describe("the list of a call's order, read and corrected by the pharmacy in WhatsApp", () => {
    const CALL = "9d7c0c0e-1111-4111-8111-000000000001"
    const LIST = [
      { externalId: NOSPA, quantity: 10, unit: "qutu", spoken: "Noşpa on qutu" },
      { externalId: KETONAL, quantity: 5, unit: "qutu", spoken: "Ketonal beş qutu" },
    ]
    /** What a number's account needs for phone orders. */
    const EVERY_TEMPLATE = ["phone_order_received", "phone_order_confirmed", "phone_order_rejected", "phone_order_new", "phone_order_review",
      "phone_order_confirmed_pdf", ...Array.from({ length: 12 }, (_, index) => `phone_order_list_${index + 1}`)]
    let review!: typeof import("@/lib/pharmacy-orders/whatsapp-orders/review")
    let wabas = 0
    beforeAll(async () => { review = await import("@/lib/pharmacy-orders/whatsapp-orders/review") })

    /** The order as the line writes it: every line saved, the last save final after the caller's «təsdiq». */
    async function callOrder() {
      const { phoneOrderCatalog } = await import("@/lib/voice-agent/pharmacy/zeytun-inbound-pilot")
      const saved = await orders.savePhoneOrderFromCall(app, { organizationId: ZEYTUN, providerCallId: CALL, callStartedAt: new Date(clock).toISOString(),
        callerPhoneE164: `+${WA_ID}`, identification: "phone_unique", pharmacyName: PHARMACY.name, pharmacyGuid: PHARMACY.guid,
        pharmacyAddress: PHARMACY.address, catalog: phoneOrderCatalog(CATALOG), lines: LIST, seq: 3, final: true })
      if (saved.status !== "saved") throw new Error("the call's order was not saved")
      return saved.orderId
    }
    /** Meta stood in for: the templates it holds for the number's account, and what it was asked to send or to create. */
    function meta(templates: Record<string, string>) {
      const sent: Array<{ to: string; template: { name: string; components: Array<{ type: string; parameters: Array<{ text?: string }> }> } }> = []
      const created: Array<{ name: string; language: string; category: string
        components: Array<{ type: string; text?: string; example?: { body_text?: string[][]; header_handle?: string[] }; buttons?: Array<{ url: string }> }> }> = []
      const uploads: string[] = []
      const doFetch = (async (url: string, init?: { method?: string; body?: unknown }) => {
        if (url.includes("/message_templates") && init?.method === "POST") {
          created.push(JSON.parse(String(init.body)))
          return new Response(JSON.stringify({ id: "tpl-1", status: "PENDING" }), { status: 200 })
        }
        if (url.includes("/message_templates")) {
          // Meta's filter finds every name that holds these words, not only the exact one.
          const words = new URL(url).searchParams.get("name")!
          return new Response(JSON.stringify({ data: Object.entries(templates).filter(([name]) => name.includes(words))
            .map(([name, category]) => ({ name, language: "az", status: "APPROVED", category })) }), { status: 200 })
        }
        // The example of the file a template carries goes to the app the number's key belongs to.
        if (url.endsWith("/app?fields=id")) return new Response(JSON.stringify({ id: "app-1" }), { status: 200 })
        if (url.includes("/app-1/uploads?")) return new Response(JSON.stringify({ id: "upload:1" }), { status: 200 })
        if (url.endsWith("/upload:1")) return new Response(JSON.stringify({ h: "handle-1" }), { status: 200 })
        if (url.endsWith("/media")) { uploads.push(url); return new Response(JSON.stringify({ id: "media-1" }), { status: 200 }) }
        sent.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ messages: [{ id: `wamid.T${sent.length}` }] }), { status: 200 })
      }) as unknown as typeof fetch
      // A fresh account every time: what Meta said of a template is remembered for ten minutes per account.
      const waba = `waba-${++wabas}`
      const sender = async () => ({ id: NUMBER, organizationId: ZEYTUN, accessToken: "token", phoneNumberId: "pn1",
        businessAccountId: waba, verifyToken: null, appSecret: null, displayName: null })
      return { sent, created, uploads, deps: { fetch: doFetch, sender, now: () => new Date(clock) } }
    }
    const params = (message: { template: { components: Array<{ type: string; parameters: Array<{ text?: string }> }> } }) =>
      message.template.components.find((part) => part.type === "body")!.parameters.map((item) => item.text)
    /** The list has reached the pharmacy, by the template that asks for corrections. */
    async function listSent() {
      const orderId = await callOrder()
      clock += 30_000
      const receipt = await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, meta({ phone_order_review: "UTILITY" }).deps)
      expect(receipt).toMatchObject({ status: "sent", format: "review" })
      return orderId
    }
    const order = (id: string) => admin.pharmacyPhoneOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } })

    it("sends the pharmacy its order as text when the call is over — never the PDF — and writes it into the pharmacy's chat", async () => {
      const orderId = await callOrder()
      const whatsapp = meta({ phone_order_review: "UTILITY", phone_order_received_pdf: "UTILITY" })
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, whatsapp.deps)).toMatchObject({ status: "sent", format: "review", messageId: "wamid.T1" })
      // No file: the PDF is the confirmed order's (notifyPharmacyOfDecision).
      expect(whatsapp.uploads).toEqual([])
      expect(whatsapp.sent.map((message) => [message.template.name, message.to])).toEqual([["phone_order_review", WA_ID]])
      // Name, quantity, price, the line's sum; and the total.
      expect(params(whatsapp.sent[0])).toEqual(["TS-1001",
        "1) No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN; 2) Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN", "165.00"])
      // The order remembers the chat its list went to, and the chat holds what the pharmacy was told.
      expect((await order(orderId)).conversationId).toBe(conversation)
      const written = await admin.channelMessage.findFirstOrThrow({ where: { conversationId: conversation, direction: "outbound" } })
      expect(written).toMatchObject({ organizationId: ZEYTUN, channelConfigId: NUMBER, channelType: "whatsapp", to: WA_ID, status: "sent", externalId: "wamid.T1" })
      expect(written.body).toBe([
        "Sifarişiniz TS-1001 qeydə alındı:", "",
        "1. No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN",
        "2. Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN",
        "Cəmi: 165.00 AZN", "",
        "Düzəliş lazımdırsa, bura yazın və ya səsli mesaj göndərin. Hər şey düzdürsə, cavab yazmağa ehtiyac yoxdur: menecer sifarişi təsdiqləyəcək.",
      ].join("\n"))
      expect(written.metadata).toMatchObject({ pharmacyChatOrder: true, phoneOrderReceipt: orderId, template: "phone_order_review" })
      // Once: a repeated end of the call sends nothing more.
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, whatsapp.deps)).toBeNull()
      expect(whatsapp.sent).toHaveLength(1)
    })

    it("sends the older receipt until Meta approves the template that asks for corrections, and asks Meta for that template once", async () => {
      const orderId = await callOrder()
      const whatsapp = meta({ phone_order_received: "UTILITY" })
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, whatsapp.deps)).toMatchObject({ status: "sent", format: "received" })
      expect(whatsapp.sent.map((message) => message.template.name)).toEqual(["phone_order_received"])
      // Everything the account does not hold yet, and not the receipt, which it does.
      await vi.waitFor(() => expect(whatsapp.created).toHaveLength(17))
      expect(whatsapp.created.map((template) => template.name).sort()).toEqual(EVERY_TEMPLATE.filter((name) => name !== "phone_order_received").sort())
      for (const template of whatsapp.created) {
        expect(template).toMatchObject({ language: "az", category: "UTILITY" })
        const { text, example } = template.components.find((part) => part.type === "BODY")!
        expect(example!.body_text![0]).toHaveLength(text!.match(/\{\{\d+\}\}/gu)!.length)
      }
      // The next order of the same account does not ask again while Meta reviews it.
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { pharmacyReceipt: Prisma.DbNull } })
      await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, whatsapp.deps)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(whatsapp.created).toHaveLength(17)
    })

    // 2026-12-14: the demo organization's first phone order. Its number had none of the templates, so the pharmacy
    // heard nothing at all — neither its list nor the manager's decision.
    it("puts every template into a new number's account before the first order, in the company's own words", async () => {
      await admin.organization.update({ where: { id: OTHER }, data: { settings: { pharmacyPhoneOrders: { lineSpeech: {
        company: "Avromed", greeting: "", closing: "", manner: "", knowledge: "", rules: "" } } } } })
      const held: Record<string, string> = {}
      const whatsapp = meta(held)
      expect((await notice.ensureOrganizationTemplates(app, OTHER, whatsapp.deps))!.sort()).toEqual([...EVERY_TEMPLATE].sort())
      expect(whatsapp.created.map((template) => template.name).sort()).toEqual([...EVERY_TEMPLATE].sort())
      const wording = JSON.stringify(whatsapp.created)
      expect(wording).not.toMatch(/zeytun/iu)
      expect(wording).toContain("Təşəkkür edirik, Avromed.")
      const button = whatsapp.created.find((template) => template.name === "phone_order_new")!.components.find((part) => part.type === "BUTTONS")!
      expect(button.buttons![0].url).toBe("https://other.leaddrivecrm.org/orders/{{1}}")
      expect(whatsapp.created.find((template) => template.name === "phone_order_confirmed_pdf")!.components[0].example!.header_handle).toEqual(["handle-1"])
      // The next tick: Meta still lists nothing (a refusal, a slow review) — not asked again the same day.
      expect(await notice.ensureOrganizationTemplates(app, OTHER, whatsapp.deps)).toEqual([])
      // An account that holds them all is left as it is.
      const ready = meta(Object.fromEntries(EVERY_TEMPLATE.map((name) => [name, "UTILITY"])))
      expect(await notice.ensureOrganizationTemplates(app, ZEYTUN, ready.deps)).toEqual([])
      expect(ready.created).toEqual([])
      // Meta did not say what it holds: nothing is submitted blindly.
      const silent = meta({})
      const down = (async (url: string, init?: { method?: string }) => init?.method === "POST" ? silent.deps.fetch(url, init as RequestInit)
        : new Response("{}", { status: 500 })) as unknown as typeof fetch
      expect(await notice.ensureOrganizationTemplates(app, OTHER, { ...silent.deps, fetch: down })).toBeNull()
      expect(silent.created).toEqual([])
    })

    it("prints the confirmed order under the line's own company name", async () => {
      const orderId = await callOrder()
      const order = { number: 1, callStartedAt: new Date(clock), totalAmount: new Prisma.Decimal(0), pharmacyName: null, company: null, lines: [] }
      expect(notice.orderDocument(order, { kind: "received" }, "").company).toBe("ZEYTUN PHARMACEUTICALS")
      expect(notice.orderDocument(order, { kind: "received" }, "Avromed").company).toBe("Avromed")
      // The card's file reads the setting of the order's own organization.
      const file = async () => readPdf((await notice.phoneOrderPdfFile(app, ZEYTUN, orderId))!.bytes)
      expect(await file()).toContain("ZEYTUN PHARMACEUTICALS")
      const before = await admin.organization.findUniqueOrThrow({ where: { id: ZEYTUN }, select: { settings: true } })
      await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: { pharmacyPhoneOrders: { lineSpeech: {
        company: "Avromed", greeting: "", closing: "", manner: "", knowledge: "", rules: "" } } } } })
      const renamed = await file()
      await admin.organization.update({ where: { id: ZEYTUN }, data: { settings: before.settings as Prisma.InputJsonObject } })
      expect(renamed).toContain("Avromed")
      expect(renamed).not.toMatch(/zeytun/iu)
    })

    // Owner 2026-12-13 (TS-1017): «делай как список нумеруя».
    it("sends the list a row a line once Meta approved the template of that length, and the older message when Meta refuses it afterwards", async () => {
      const orderId = await callOrder()
      const whatsapp = meta({ phone_order_list_2: "UTILITY", phone_order_review: "UTILITY" })
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, whatsapp.deps)).toMatchObject({ status: "sent", format: "list", messageId: "wamid.T1" })
      expect(whatsapp.sent[0].template.name).toBe("phone_order_list_2")
      expect(params(whatsapp.sent[0])).toEqual(["TS-1001", "No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN", "Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN", "165.00"])
      expect(whatsapp.created).toEqual([])
      // An answer to it is a correction of this order, as to any list.
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, conversation, clock)).toBe(true)
      expect(await notice.recordPhoneOrderMessageFailure(app, ZEYTUN, "wamid.T1", 132001, new Date(clock), { fetch: whatsapp.deps.fetch, sender: whatsapp.deps.sender })).toBe(1)
      expect(whatsapp.sent.map((message) => message.template.name)).toEqual(["phone_order_list_2", "phone_order_received"])
      // Approved as marketing is not approved for an order: the numbered line goes.
      const marketing = meta({ phone_order_list_2: "MARKETING", phone_order_review: "UTILITY" })
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { pharmacyReceipt: Prisma.DbNull } })
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, marketing.deps)).toMatchObject({ status: "sent", format: "review" })
    })

    it("writes the list as plain text, a line a row, while the pharmacy wrote to the number in the last day", async () => {
      await admin.channelMessage.create({ data: { organizationId: ZEYTUN, channelConfigId: NUMBER, direction: "inbound", channelType: "whatsapp",
        from: WA_ID, to: "zeytun", body: "Salam", conversationId: conversation, createdAt: new Date(clock - 2 * 60 * 60_000) } })
      const orderId = await callOrder()
      const whatsapp = meta({ phone_order_review: "UTILITY" })
      const texts: Array<{ to: string; body: string; conversationId: string; channelConfigId: string; metadata: Record<string, unknown> }> = []
      const receipt = await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, { ...whatsapp.deps,
        sendText: async (input) => { texts.push(input); return { messageId: "wamid.text" } } })
      expect(receipt).toMatchObject({ status: "sent", format: "text", messageId: "wamid.text" })
      expect(whatsapp.sent).toEqual([])
      expect(texts).toHaveLength(1)
      expect(texts[0]).toMatchObject({ to: WA_ID, conversationId: conversation, channelConfigId: NUMBER, metadata: { pharmacyChatOrder: true, phoneOrderReceipt: orderId } })
      expect(texts[0].body.split("\n").slice(2, 5)).toEqual(["1. No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN",
        "2. Ketonal 2 ml № 10 — 5 qutu × 8.00 = 40.00 AZN", "Cəmi: 165.00 AZN"])
      // WhatsApp refuses the plain text after all (the day ran out): the template goes instead.
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { pharmacyReceipt: Prisma.DbNull } })
      expect(await notice.sendPharmacyReceipt(app, ZEYTUN, orderId, { ...whatsapp.deps, sendText: async () => null })).toMatchObject({ status: "sent", format: "review" })
      expect(whatsapp.sent.map((message) => message.template.name)).toEqual(["phone_order_review"])
    })

    it("knows which chat's next message is an answer to a call's list: this organization's, not decided, not older than a day", async () => {
      const orderId = await listSent()
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, conversation, clock)).toBe(true)
      expect(await review.phoneOrderUnderReview(app, OTHER, conversation, clock)).toBe(false)
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, "another-conversation", clock)).toBe(false)
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, conversation, clock + review.PHONE_ORDER_REVIEW_MS + 60_000)).toBe(false)
      // 1C has it, or a manager decided it: a message is no longer a correction of it.
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { erpState: "sending" } })
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, conversation, clock)).toBe(false)
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { erpState: null, status: "confirmed" } })
      expect(await review.phoneOrderUnderReview(app, ZEYTUN, conversation, clock)).toBe(false)
    })

    it("corrects the call's own order from what the pharmacy writes, and sends back the updated list with prices and the total", async () => {
      const orderId = await listSent()
      // The second reader's guess, kept for the manager; the pharmacy never saw it in its list.
      await admin.pharmacyPhoneOrderLine.create({ data: { organizationId: ZEYTUN, orderId, position: 3, status: "not_found",
        spokenText: "Feliks 2 qutu (transkriptdən)", quantity: 2, unit: "qutu" } })
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { managerNotice: { status: "sent", at: new Date(clock).toISOString(), sent: 1, messageIds: [] } } })
      await pharmacyWrites(conversation, "Noşpa 10 yox, 5 qutu olsun. Ketonal 5 yox, 2 qutu")
      rounds = [
        (request) => {
          expect(request.system).toContain("THIS CHAT IS ABOUT AN ORDER GIVEN ON A PHONE CALL")
          expect(request.system).toContain("The order so far (TS-1001, given on a phone call, its list sent to this chat for the pharmacy to check):\n"
            + "o1: No-şpa 2ml 40 mq № 25 — 10 qutu, 12.50 AZN\no2: Ketonal 2 ml № 10 — 5 qutu, 8.00 AZN")
          expect(request.system).not.toContain("Feliks")
          expect(JSON.stringify(request.contents)).toContain("5 qutu olsun")
          // The model leaves `final` false: an answer to a call's list is final all the same.
          return call("save_order", { lines: [{ code: "o1", text: "Noşpa 5 qutu", quantity: 5, unit: "qutu" },
            { code: "o2", text: "Ketonal 2 qutu", quantity: 2, unit: "qutu" }], final: false })
        },
        (request) => {
          expect(lastToolAnswer(request)).toMatchObject({ status: "saved", number: "TS-1001", total: "78.50 AZN" })
          return said("No-şpa 5 qutu, Ketonal 2 qutu etdim.")
        },
      ]
      expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
      // The agent's sentence, and under it the list written by code: the order's own names, prices and sums.
      expect(replies).toEqual([{ to: WA_ID, body: [
        "No-şpa 5 qutu, Ketonal 2 qutu etdim.", "",
        "Sifariş TS-1001 indi belədir:",
        "1. No-şpa 2ml 40 mq № 25 — 5 qutu × 12.50 = 62.50 AZN",
        "2. Ketonal 2 ml № 10 — 2 qutu × 8.00 = 16.00 AZN",
        "Cəmi: 78.50 AZN",
      ].join("\n") }])
      // The same order, not a second one: the call's, still the call's pharmacy and source.
      expect(await admin.pharmacyPhoneOrder.count()).toBe(1)
      const corrected = await order(orderId)
      expect(corrected).toMatchObject({ providerCallId: CALL, source: "phone", status: "pending_review", pharmacyIdentification: "phone_unique",
        pharmacyGuid: PHARMACY.guid, stationSeq: orders.STATION_SEQ_CLOSED })
      expect(corrected.totalAmount.toFixed(2)).toBe("78.50")
      expect(corrected.lines.map((line) => [line.externalId, line.quantity, line.spokenText])).toEqual([[NOSPA, 5, "Noşpa 5 qutu"], [KETONAL, 2, "Ketonal 2 qutu"]])
      // The card learns that the pharmacy answered; the managers hear of the changed order again; the receipt stays.
      expect(corrected.pharmacyReceipt).toMatchObject({ status: "sent", format: "review", review: { changed: true, corrections: 1, at: expect.any(String) } })
      expect(corrected.managerNotice).toBeNull()
      expect(announced).toEqual([CALL])
      expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "answered", review: true, changed: true, saved: true })
      // The chat's own order count did not move: the next written order is still its first.
      expect((await admin.pharmacyChatSession.findFirstOrThrow()).orderSeq).toBe(1)

      // A save of the call the station still held arrives afterwards: the pharmacy's written word stands.
      const { phoneOrderCatalog } = await import("@/lib/voice-agent/pharmacy/zeytun-inbound-pilot")
      expect(await orders.savePhoneOrderFromCall(app, { organizationId: ZEYTUN, providerCallId: CALL, callStartedAt: new Date(clock).toISOString(),
        callerPhoneE164: `+${WA_ID}`, identification: "phone_unique", catalog: phoneOrderCatalog(CATALOG), lines: LIST, seq: 9, afterCall: true, final: true }))
        .toMatchObject({ status: "saved", changed: false })
      expect((await order(orderId)).lines.map((line) => line.quantity)).toEqual([5, 2])
    })

    it("takes «everything is right» as the pharmacy's word: the order stands, no list is sent again, the managers are not told twice", async () => {
      const orderId = await listSent()
      const told = { status: "sent", at: new Date(clock).toISOString(), sent: 1, messageIds: [] }
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { managerNotice: told } })
      await pharmacyWrites(conversation, "Hər şey düzdür, təşəkkürlər")
      rounds = [
        () => call("save_order", { lines: [{ code: "o1", text: "No-şpa", quantity: 10, unit: "qutu" }, { code: "o2", text: "Ketonal", quantity: 5, unit: "qutu" }], final: true }),
        () => said("Təşəkkür edirik! Menecerimiz sifarişi təsdiqləyəcək."),
      ]
      expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
      expect(replies).toEqual([{ to: WA_ID, body: "Təşəkkür edirik! Menecerimiz sifarişi təsdiqləyəcək." }])
      const same = await order(orderId)
      // The lines the pharmacy left alone keep the call's own words.
      expect(same.lines.map((line) => [line.externalId, line.quantity, line.spokenText])).toEqual([[NOSPA, 10, "Noşpa on qutu"], [KETONAL, 5, "Ketonal beş qutu"]])
      expect(same.pharmacyReceipt).toMatchObject({ status: "sent", review: { changed: false, corrections: 0 } })
      expect(same.managerNotice).toEqual(told)
    })

    it("sends the list under its own words when the model saved the correction and said nothing", async () => {
      await listSent()
      await pharmacyWrites(conversation, "Кетонал не нужен, уберите")
      rounds = [() => call("save_order", { lines: [{ code: "o1", text: "Но-шпа", quantity: 10, unit: "qutu" }], final: true }), () => null]
      expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
      // The pharmacy wrote in Russian: the words around the list are Russian, the names are 1C's.
      expect(replies[0].body).toBe(["Поправку записали.", "", "Заказ TS-1001 сейчас:", "1. No-şpa 2ml 40 mq № 25 — 10 qutu × 12.50 = 125.00 AZN", "Итого: 125.00 AZN"].join("\n"))
    })

    it("leaves an order a manager already changed to the manager: nothing is corrected, the pharmacy is told, the team is called", async () => {
      const orderId = await listSent()
      // A manager's own change since the call (orders.ts bumps the revision past the station's).
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { revision: { increment: 1 } } })
      await pharmacyWrites(conversation, "Noşpa 5 qutu olsun")
      rounds = [
        () => call("save_order", { lines: [{ code: "o1", text: "Noşpa 5 qutu", quantity: 5, unit: "qutu" }, { code: "o2", text: "Ketonal", quantity: 5, unit: "qutu" }], final: true }),
        (request) => {
          expect(lastToolAnswer(request)).toMatchObject({ status: "already_reviewed" })
          return said("Sifarişiniz artıq menecerdədir, dəyişiklik üçün menecerimiz sizinlə əlaqə saxlayacaq.")
        },
      ]
      expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
      expect(replies).toEqual([{ to: WA_ID, body: "Sifarişiniz artıq menecerdədir, dəyişiklik üçün menecerimiz sizinlə əlaqə saxlayacaq." }])
      expect(people).toEqual([conversation])
      const kept = await order(orderId)
      expect(kept.lines.map((line) => line.quantity)).toEqual([10, 5])
      expect((kept.pharmacyReceipt as { review?: unknown }).review).toBeUndefined()
    })

    it("keeps a line's product and price when 1C stopped listing it since the call", async () => {
      const orderId = await listSent()
      soldOut.add(KETONAL)
      await pharmacyWrites(conversation, "Ketonal 3 qutu olsun")
      rounds = [
        () => call("save_order", { lines: [{ code: "o1", text: "No-şpa", quantity: 10, unit: "qutu" }, { code: "o2", text: "Ketonal 3 qutu", quantity: 3, unit: "qutu" }], final: true }),
        () => said("Ketonal 3 qutu etdim."),
      ]
      await quietly()
      const corrected = await order(orderId)
      expect(corrected.lines.map((line) => [line.status, line.externalId, line.quantity, line.lineTotal?.toFixed(2)]))
        .toEqual([["resolved", NOSPA, 10, "125.00"], ["resolved", KETONAL, 3, "24.00"]])
      expect(corrected.totalAmount.toFixed(2)).toBe("149.00")
      expect(replies[0].body).toContain("2. Ketonal 2 ml № 10 — 3 qutu × 8.00 = 24.00 AZN")
    })

    it("reads a message as a new written order once the call's order is decided", async () => {
      const orderId = await listSent()
      await admin.pharmacyPhoneOrder.update({ where: { id: orderId }, data: { status: "confirmed", confirmedAt: new Date(clock) } })
      await pharmacyWrites(conversation, "nospa 10 qutu")
      rounds = [(request) => {
        expect(request.system).toContain("No order yet in this chat.")
        expect(request.system).not.toContain("THIS CHAT IS ABOUT AN ORDER GIVEN ON A PHONE CALL")
        return said("Nə sifariş etmək istəyirsiniz?")
      }]
      expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "answered" }])
      expect((await order(orderId)).lines).toHaveLength(2)
    })
  })

  it("keeps the sessions under the organization's policy", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    expect(await rls.runWithTenant(OTHER, () => app.pharmacyChatSession.count())).toBe(0)
    expect(await rls.runWithTenant(ZEYTUN, () => app.pharmacyChatSession.count())).toBe(1)
    // The hand-over stamps the message: the booking agent's deferred turn does not take it.
    expect(await admin.channelMessage.count({ where: { deferredTurnAt: null } })).toBe(0)
  })
})

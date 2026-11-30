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
const CATALOG = {
  organizationId: "inspection", scopeKey: "a".repeat(64), version: "b".repeat(64), observedAt: "2026-11-28T06:00:00.000Z", source: "attachment",
  search(query: { text?: string; externalId?: string }) {
    const items = query.externalId ? ITEMS.filter((item) => item.externalId === query.externalId)
      : ITEMS.filter((item) => query.text!.toLowerCase().includes(item.externalId === NOSPA ? "nospa" : "ketonal"))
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
      pharmacyAddress: PHARMACY.address, catalog, lines, afterCall: true, final, source: "whatsapp", conversationId: chat.conversationId }),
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
    rounds = [() => call("search_products", { query: "nospa" }), () => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "no_answer" }])
    expect(replies).toEqual([{ to: WA_ID, body: NO_ANSWER_TEXT.az }])
    expect(people).toEqual([conversation])
    expect((await admin.pharmacyChatSession.findFirstOrThrow()).lastTurn).toMatchObject({ status: "no_answer", model: "no_answer", rounds: 2, saved: false })
    // Answered for the agent: the same message is not tried again at every pass.
    expect(await quietly()).toMatchObject({ turns: [], waiting: 0 })
    // Still no answer on the next message: the team is called again, the pharmacy is not told twice.
    await pharmacyWrites(conversation, "?")
    rounds = [() => null]
    expect((await quietly()).turns).toEqual([{ conversationId: conversation, status: "no_answer" }])
    expect(replies).toHaveLength(1)
    expect(people).toEqual([conversation, conversation])
  })

  it("says it in Russian to a pharmacy that writes in Russian", async () => {
    await pharmacyWrites(conversation, "но-шпа 10 коробок")
    rounds = [() => null]
    await quietly()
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
      expect(JSON.stringify(request.contents)).toContain("ketonal 2 qutu da")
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

  it("keeps the sessions under the organization's policy", async () => {
    await pharmacyWrites(conversation, "nospa 10 qutu")
    expect(await rls.runWithTenant(OTHER, () => app.pharmacyChatSession.count())).toBe(0)
    expect(await rls.runWithTenant(ZEYTUN, () => app.pharmacyChatSession.count())).toBe(1)
    // The hand-over stamps the message: the booking agent's deferred turn does not take it.
    expect(await admin.channelMessage.count({ where: { deferredTurnAt: null } })).toBe(0)
  })
})

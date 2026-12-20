vi.mock("@/lib/integrations/whatsapp-events", () => ({ publishWhatsAppIntegrationEvent: vi.fn().mockResolvedValue(undefined) }))
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { NextRequest } from "next/server"
import { createHmac } from "crypto"

/**
 * The customer changed or deleted a message they had already sent (owner, 2026-12-20, for the
 * Zeytun pharmacy: «в инстаграме есть такая функция — удалить или изменить»).
 *
 * WhatsApp reports both, and only on a number that kept the WhatsApp Business app: `type: "edit"`
 * and `type: "revoke"`, each naming the wamid of the message it changes. The row must end up with
 * the words the customer now sees — the operator answers those — while still saying that they were
 * changed and what they were, and none of it may arrive as a NEW inbound message: a second row
 * would file a second ticket and wake every bot again for words nobody wrote twice.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
const db = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  stored: [] as Row[],
  created: [] as Row[],
  updated: [] as Row[],
  previews: [] as string[],
}))

const bookingTurn = vi.hoisted(() => vi.fn(async () => ({ handled: true })))
const ticketHook = vi.hoisted(() => vi.fn(async () => ({ ticketId: "t1", ticketNumber: "TS-1", created: true, reopened: false, commentAdded: true })))
const ruleBot = vi.hoisted(() => vi.fn(async () => ({ replied: true })))
const reopenNotice = vi.hoisted(() => vi.fn(async () => undefined))
const aiPolicy = vi.hoisted(() => vi.fn(async () => undefined))
const demoHook = vi.hoisted(() => vi.fn(async () => ({ handled: false })))

vi.mock("@/lib/booking/whatsapp-agent", () => ({ handleWhatsAppBookingTurn: bookingTurn }))
vi.mock("@/lib/inbox/whatsapp-inbound-ticket", () => ({ ensureInboundWhatsAppTicket: ticketHook }))
vi.mock("@/lib/chatbot-autoreply", () => ({ maybeAutoReply: ruleBot, chatbotTookOwnership: () => true }))
vi.mock("@/lib/inbox/whatsapp-reopen-notification", () => ({ sendGuardedWhatsAppReopenNotification: reopenNotice }))
vi.mock("@/lib/inbox/whatsapp-ai-test", () => ({ withWhatsAppAiPolicy: aiPolicy, hasWhatsAppAiTest: () => false }))
vi.mock("@/lib/demo-center/demo-whatsapp-agent", () => ({ handleDemoWhatsAppInbound: demoHook, fileDemoWhatsAppMedia: vi.fn(async () => false) }))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: vi.fn(async ({ where }: Row) => (where.slug === "acme" ? { id: "org_1" } : null)) },
    channelConfig: {
      findFirst: vi.fn(async ({ where }: Row) => {
        if (where?.organizationId === "org_1" && !where.OR) return { id: "cfg_wa", verifyToken: "V", appSecret: "SECRET" }
        const phoneId = where?.OR?.[0]?.phoneNumberId || where?.OR?.[1]?.phoneNumber
        return phoneId === "phone_1"
          ? { id: "cfg_wa", organizationId: "org_1", settings: db.settings, phoneNumberId: "phone_1", appSecret: "SECRET" }
          : null
      }),
    },
    channelMessage: {
      // A small store, because an edit must change the row that is already there.
      findFirst: vi.fn(async ({ where }: Row) => {
        if (where?.createdAt?.gt) return db.stored.find((row) => row.conversationId === where.conversationId && row.createdAt > where.createdAt) ?? null
        if (where?.externalId) {
          return db.stored.find((row) => row.externalId === where.externalId
            && (!where.organizationId || row.organizationId === where.organizationId)
            && (!where.channelConfigId || row.channelConfigId === where.channelConfigId)
            && (!where.direction || row.direction === where.direction)) ?? null
        }
        return null
      }),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: Row) => {
        const row = { id: `m_${db.stored.length + 1}`, createdAt: new Date(), ...data }
        db.stored.push(row)
        db.created.push(row)
        return row
      }),
      update: vi.fn(async ({ where, data }: Row) => {
        const row = db.stored.find((r) => r.id === where.id)!
        Object.assign(row, data)
        db.updated.push({ id: where.id, ...data })
        return row
      }),
      count: vi.fn(async () => 0),
    },
    contact: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
    lead: { findFirst: vi.fn(async () => null) },
    socialConversation: {
      findFirst: vi.fn(async () => null),
      updateMany: vi.fn(async ({ data }: Row) => { db.previews.push(String(data.lastMessage)); return { count: 1 } }),
    },
  },
}))
vi.mock("@/lib/facebook", () => ({ upsertSocialConversation: vi.fn(async () => ({ id: "sc_1", assignedTo: null, wasCreated: false })) }))
vi.mock("@/lib/inbox/conversation-events", () => ({ emitConversationIngestEvents: vi.fn() }))
vi.mock("@/lib/whatsapp", () => ({ sendWhatsAppMessage: vi.fn(), resolveWhatsAppConfig: vi.fn(async () => null) }))
vi.mock("@/lib/whatsapp-media", () => ({ fetchAndStoreWaMedia: vi.fn() }))
vi.mock("@/lib/ai/support-feature", () => ({ isSupportAiEnabled: vi.fn(async () => true) }))
vi.mock("@/lib/ai/anthropic-client", () => ({ getAnthropicClient: vi.fn() }))
vi.mock("@/lib/ai/pii-masker", () => ({ PiiMasker: class { mask(s: string) { return s } unmask(s: string) { return s } } }))
vi.mock("@/lib/complaint-ai", () => ({ enrichComplaintInBackground: vi.fn() }))
vi.mock("@/lib/ticket-factory", () => ({ createTicketWithAssignment: vi.fn() }))
vi.mock("@/lib/ticket-reopen", () => ({ reopenTicketForCustomerReply: vi.fn() }))
vi.mock("@/lib/sla-resolver", () => ({ resolveTicketSla: vi.fn(), normalizeTicketPriority: (p: string) => p }))
vi.mock("@/lib/inbound-lead-match", () => ({ matchInboundLeadId: vi.fn() }))
vi.mock("@/lib/inbox/reply-mode", () => ({ aiReplyEnabled: vi.fn(() => true) }))
vi.mock("@/lib/ai/support-agent", () => ({ getSupportAgentConfig: vi.fn() }))
vi.mock("@/lib/inbox/ticket-sync", () => ({ syncWhatsAppExchangeToTicket: vi.fn(), appendWhatsAppBotReplyToTicket: vi.fn() }))
vi.mock("@/lib/inbox/complaint-register", () => ({ ensureComplaintRegistered: vi.fn(), notifyComplaintRegistered: vi.fn() }))
vi.mock("@/lib/auto-assign", () => ({ autoAssignTicket: vi.fn() }))
vi.mock("@/lib/social/notify-recipients", () => ({ notifyConversationRecipients: vi.fn() }))
vi.mock("@/lib/inbox/whatsapp-opt-out", () => ({
  isWhatsAppOptOut: () => false,
  recordWhatsAppOptOut: vi.fn(),
  recordWhatsAppConversationOptOut: vi.fn(),
  isWhatsAppOptIn: () => false,
  recordWhatsAppOptIn: vi.fn(),
  recordWhatsAppConversationOptIn: vi.fn(),
}))
vi.mock("@/lib/rls-context", () => ({
  runWithTenant: (_orgId: string, fn: () => unknown) => fn(),
  runWithRlsBypass: (fn: () => unknown) => fn(),
}))

import { POST } from "@/app/api/v1/webhooks/whatsapp/route"

const URL_T = "https://app.leaddrivecrm.org/api/v1/webhooks/whatsapp?t=acme"
const sign = (body: string) => "sha256=" + createHmac("sha256", "SECRET").update(body).digest("hex")

function request(message: Record<string, unknown>): NextRequest {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{
      id: "waba_1",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { phone_number_id: "phone_1", display_phone_number: "994103180049" },
          contacts: [{ profile: { name: "Nərmin" }, wa_id: "994501234567" }],
          messages: [{ from: "994501234567", timestamp: "1797000000", ...message }],
        },
      }],
    }],
  })
  return {
    url: URL_T,
    nextUrl: new URL(URL_T),
    text: async () => body,
    headers: { get: (k: string) => (k === "x-hub-signature-256" ? sign(body) : null) },
  } as unknown as NextRequest
}

const text = (id: string, body: string, extra: Record<string, unknown> = {}) =>
  request({ id, type: "text", text: { body }, ...extra })
const edit = (original: string, body: string) =>
  request({ id: "wamid.EDIT", type: "edit", edit: { original_message_id: original, message: { type: "text", text: { body } } } })
const revoke = (original: string) =>
  request({ id: "wamid.REVOKE", type: "revoke", revoke: { original_message_id: original } })

const stored = (externalId: string) => db.stored.find((row) => row.externalId === externalId)!

beforeEach(() => {
  vi.clearAllMocks()
  db.settings = { embeddedSignup: true, coexistence: true }
  db.stored = []
  db.created = []
  db.updated = []
  db.previews = []
})

describe("the customer changes a message they already sent", () => {
  it("keeps the new words on the same row, with what they were", async () => {
    await POST(text("wamid.FIRST", "10 qutu Ketonal gel"))
    expect(db.created).toHaveLength(1)

    expect((await POST(edit("wamid.FIRST", "1 qutu Ketonal gel"))).status).toBe(200)

    // The same row — not a second inbound message.
    expect(db.created).toHaveLength(1)
    const row = stored("wamid.FIRST")
    expect(row.body).toBe("1 qutu Ketonal gel")
    expect(row.metadata).toMatchObject({ editedWas: "10 qutu Ketonal gel", editedAt: expect.any(String) })
    // The list would otherwise keep showing the words the customer took back.
    expect(db.previews).toContain("1 qutu Ketonal gel")
  })

  it("remembers the first version through a second change", async () => {
    await POST(text("wamid.FIRST", "10 qutu"))
    await POST(edit("wamid.FIRST", "2 qutu"))
    await POST(edit("wamid.FIRST", "1 qutu"))

    const row = stored("wamid.FIRST")
    expect(row.body).toBe("1 qutu")
    // What the operator may already have acted on, not the step in between.
    expect(row.metadata.editedWas).toBe("10 qutu")
  })

  it("files nothing for an edit of a message this number never received", async () => {
    expect((await POST(edit("wamid.UNKNOWN", "1 qutu"))).status).toBe(200)

    expect(db.created).toHaveLength(0)
    expect(db.updated).toHaveLength(0)
  })

  it("does not wake the bots for an edit", async () => {
    await POST(text("wamid.FIRST", "10 qutu"))
    db.settings = { embeddedSignup: true } // a number that normally answers at once
    vi.clearAllMocks()

    await POST(edit("wamid.FIRST", "1 qutu"))

    expect(bookingTurn).not.toHaveBeenCalled()
    expect(ruleBot).not.toHaveBeenCalled()
    expect(ticketHook).not.toHaveBeenCalled()
  })
})

describe("the customer deletes a message they already sent", () => {
  it("marks that message as taken back, without a new one", async () => {
    await POST(text("wamid.FIRST", "10 qutu Ketonal gel"))

    expect((await POST(revoke("wamid.FIRST"))).status).toBe(200)

    expect(db.created).toHaveLength(1)
    expect(stored("wamid.FIRST").metadata).toMatchObject({ unsentByCustomer: true, unsentAt: expect.any(String) })
  })

  it("ignores a revoke of a message that is not ours", async () => {
    expect((await POST(revoke("wamid.UNKNOWN"))).status).toBe(200)
    expect(db.updated).toHaveLength(0)
  })
})

describe("a message that answers one of ours", () => {
  it("keeps the wamid it quotes, so the thread can draw it", async () => {
    await POST(text("wamid.REPLY", "1 qutu olsun", { context: { id: "wamid.OURS", from: "994103180049" } }))

    expect(db.created[0].metadata).toMatchObject({ replyToExternalId: "wamid.OURS" })
  })

  it("stores an ordinary message with nothing quoted", async () => {
    await POST(text("wamid.PLAIN", "Salam"))

    expect(db.created[0].metadata.replyToExternalId).toBeUndefined()
  })
})

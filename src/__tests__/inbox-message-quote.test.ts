import { beforeEach, describe, expect, it, vi } from "vitest"

// Answering ONE message of a thread, and correcting one of ours (lib/inbox/message-quote).
//
// What is asserted is the request that actually leaves for Meta — `context.message_id` on WhatsApp,
// `reply_to.mid` on Instagram — and that the id a browser sends is a CRM row id that is re-read in
// this conversation: a forged or foreign one must send nothing at all. A «düzəliş» is a new message
// quoting the wrong one, because no Meta API rewrites a message already delivered; the thread must
// say so by striking the old one through, and only once the new words are with the customer.

const mocks = vi.hoisted(() => ({
  findConfig: vi.fn(),
  findMessage: vi.fn(),
  createMessage: vi.fn(),
  updateMessage: vi.fn(),
  updateConversation: vi.fn(),
  sendWhatsAppMessage: vi.fn(),
  checkWhatsAppReplyChannel: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    channelConfig: { findFirst: mocks.findConfig },
    channelMessage: { findFirst: mocks.findMessage, create: mocks.createMessage, update: mocks.updateMessage },
    socialConversation: { updateMany: mocks.updateConversation },
    contact: { updateMany: vi.fn() },
  },
}))
vi.mock("@/lib/chatwoot", () => ({ sendChatwootMessage: vi.fn() }))
vi.mock("@/lib/channels/platform-connections", () => ({ resolveChannelConnection: vi.fn() }))
vi.mock("@/lib/channels/reply-routing", () => ({ resolveReplyRoute: vi.fn() }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }))
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }))
vi.mock("@/lib/whatsapp", () => ({ sendWhatsAppMessage: mocks.sendWhatsAppMessage, sendWhatsAppMedia: vi.fn() }))
vi.mock("@/lib/telegram", () => ({ resolveTelegramSendTarget: vi.fn(), sendTelegramText: vi.fn() }))
vi.mock("@/lib/telegram-media", () => ({ sendTelegramMedia: vi.fn() }))
vi.mock("@/lib/vkontakte", () => ({ sendVkMessage: vi.fn() }))
vi.mock("@/lib/inbox-ensure-conversation", () => ({ ensureConversation: vi.fn() }))
vi.mock("@/lib/inbox/whatsapp-reply-channel", () => ({
  checkWhatsAppReplyChannel: mocks.checkWhatsAppReplyChannel,
  WHATSAPP_REPLY_CHANNEL_MISMATCH: "whatsapp_reply_channel_mismatch",
}))

import { sendConversationReply } from "@/lib/inbox/send-conversation-reply"
import {
  providerMessageId,
  quotePreview,
  storedCorrection,
  storedEdit,
  storedQuote,
  storedQuotedExternalId,
} from "@/lib/inbox/message-quote"

const ORG = "org-zeytun"
const CONVERSATION = "conv-1"

/** The message being answered: an outbound WhatsApp reply this CRM sent earlier. */
const quotedRow = {
  id: "msg-original",
  body: "Sifarişiniz 10 qutu Ketonal gel olaraq qeydə alındı",
  direction: "outbound",
  externalId: "wamid.ORIGINAL",
  metadata: {},
}

type Sent = { url: string; body: Record<string, unknown> }
let sent: Sent[] = []

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXTAUTH_SECRET = "test-secret-test-secret-test-secret"
  sent = []
  mocks.findMessage.mockResolvedValue(quotedRow)
  mocks.createMessage.mockImplementation(async ({ data }: { data: { status: string } }) => ({ id: "msg-new", status: data.status }))
  mocks.updateMessage.mockResolvedValue({ id: "msg-original" })
  mocks.updateConversation.mockResolvedValue({ count: 1 })
  mocks.sendWhatsAppMessage.mockResolvedValue({ success: true, messageId: "wamid.NEW" })
  mocks.checkWhatsAppReplyChannel.mockResolvedValue({ allowed: true, channelConfigId: "cfg-wa" })
  mocks.findConfig.mockResolvedValue({ apiKey: "page-token", settings: {} })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ recipient_id: "ig-user", message_id: "mid.NEW" }), { status: 200 })
  }))
})

const whatsappReply = {
  organizationId: ORG,
  channel: "whatsapp" as const,
  to: "994501234567",
  body: "Düzəliş: 1 qutu",
  conversationId: CONVERSATION,
  channelConfigId: "cfg-wa",
}

const instagramReply = {
  organizationId: ORG,
  channel: "instagram" as const,
  to: "ig-user",
  body: "bəli, var",
  conversationId: CONVERSATION,
  channelConfigId: "cfg-ig",
}

const recorded = () => mocks.createMessage.mock.calls[0][0].data

describe("quoted reply — what reaches the provider", () => {
  it("names the quoted message to WhatsApp by its own wamid, read from the row", async () => {
    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-original" })

    expect(result.success).toBe(true)
    // The row is looked up in THIS conversation and on THIS channel — a browser names a CRM id only.
    expect(mocks.findMessage).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "msg-original", organizationId: ORG, conversationId: CONVERSATION, channelType: "whatsapp" },
    }))
    expect(mocks.sendWhatsAppMessage).toHaveBeenCalledWith(expect.objectContaining({ replyToMessageId: "wamid.ORIGINAL" }))
    expect(recorded().metadata).toMatchObject({
      replyTo: { id: "msg-original", preview: quotedRow.body, direction: "outbound" },
    })
  })

  it("sends an Instagram answer with Meta's reply_to", async () => {
    mocks.findMessage.mockResolvedValue({ ...quotedRow, direction: "inbound", externalId: "mid.CUSTOMER" })

    const result = await sendConversationReply({ ...instagramReply, replyToMessageId: "msg-original" })

    expect(result.success).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({
      recipient: { id: "ig-user" },
      message: { text: instagramReply.body },
      reply_to: { mid: "mid.CUSTOMER" },
    })
  })

  it("sends nothing when the quoted message is not in this conversation", async () => {
    mocks.findMessage.mockResolvedValue(null)

    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-of-another-chat" })

    expect(result).toMatchObject({ success: false, statusCode: 400 })
    expect(mocks.sendWhatsAppMessage).not.toHaveBeenCalled()
    expect(mocks.createMessage).not.toHaveBeenCalled()
  })

  it("still records what is answered when the quoted row never reached a provider", async () => {
    mocks.findMessage.mockResolvedValue({ ...quotedRow, externalId: null, metadata: {} })

    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-original" })

    expect(result.success).toBe(true)
    // Nothing for WhatsApp to quote — but the thread still shows which message was answered.
    expect(mocks.sendWhatsAppMessage).toHaveBeenCalledWith(expect.objectContaining({ replyToMessageId: null }))
    expect(recorded().metadata).toMatchObject({ replyTo: { id: "msg-original" } })
  })
})

describe("correction — a new message, and the old one struck through", () => {
  it("marks the corrected message only after the new words are with the customer", async () => {
    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-original", correction: true })

    expect(result.success).toBe(true)
    expect(recorded().metadata).toMatchObject({ replyTo: { id: "msg-original", correction: true } })
    expect(mocks.updateMessage).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "msg-original" },
      data: { metadata: expect.objectContaining({ correctedById: "msg-new", correctedAt: expect.any(String) }) },
    }))
  })

  it("leaves the old message alone when the correction did not go", async () => {
    mocks.sendWhatsAppMessage.mockResolvedValue({ success: false, error: "network error" })

    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-original", correction: true })

    expect(result.success).toBe(false)
    expect(mocks.updateMessage).not.toHaveBeenCalled()
  })

  it("refuses to correct the customer's own message", async () => {
    mocks.findMessage.mockResolvedValue({ ...quotedRow, direction: "inbound" })

    const result = await sendConversationReply({ ...whatsappReply, replyToMessageId: "msg-original", correction: true })

    expect(result).toMatchObject({ success: false, statusCode: 400 })
    expect(mocks.sendWhatsAppMessage).not.toHaveBeenCalled()
  })
})

describe("reading what is stored", () => {
  it("takes the provider id from the column first, then the older metadata shapes", () => {
    expect(providerMessageId({ externalId: "wamid.1", metadata: { waMessageId: "wamid.2" } })).toBe("wamid.1")
    expect(providerMessageId({ externalId: null, metadata: { waMessageId: "wamid.2" } })).toBe("wamid.2")
    expect(providerMessageId({ externalId: "  ", metadata: { metaMessageIds: ["mid.3", "mid.4"] } })).toBe("mid.3")
    expect(providerMessageId({ externalId: null, metadata: { metaMessageIds: [] } })).toBeNull()
    expect(providerMessageId(null)).toBeNull()
  })

  it("keeps the quoted line to one line", () => {
    expect(quotePreview("  salam\n  necəsiniz  ")).toBe("salam necəsiniz")
    expect(quotePreview("a".repeat(200))).toHaveLength(140)
    expect(quotePreview("a".repeat(200)).endsWith("…")).toBe(true)
    expect(quotePreview(null)).toBe("")
  })

  it("reads a stored quote, a correction and a customer's edit", () => {
    expect(storedQuote({ replyTo: { id: "m1", preview: "p", direction: "outbound", correction: true } }))
      .toEqual({ id: "m1", preview: "p", direction: "outbound", correction: true })
    // Without an id there is no message to point at.
    expect(storedQuote({ replyTo: { preview: "p" } })).toBeNull()
    expect(storedQuote({})).toBeNull()
    expect(storedCorrection({ correctedAt: "2026-12-20T10:00:00.000Z", correctedById: "m2" }))
      .toEqual({ at: "2026-12-20T10:00:00.000Z", byMessageId: "m2" })
    expect(storedCorrection({ correctedById: "m2" })).toBeNull()
    expect(storedEdit({ editedAt: "2026-12-20T10:00:00.000Z", editedWas: "10 qutu" }))
      .toEqual({ at: "2026-12-20T10:00:00.000Z", was: "10 qutu" })
    expect(storedQuotedExternalId({ replyToExternalId: "wamid.X" })).toBe("wamid.X")
    expect(storedQuotedExternalId({ replyToExternalId: 7 })).toBeNull()
  })
})

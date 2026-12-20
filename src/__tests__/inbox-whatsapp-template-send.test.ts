import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Answering a customer after Meta's 24 hours — the only legal way is an approved template
 * (Nərmin, Zeytun Pharmastore, 2026-12-20: «раньше можно было даже после 48 часов отвечать»).
 *
 * The real sender runs here against a stubbed Graph: what is asserted is the request Meta actually
 * receives — the template's name, its own language, the values in the order it declares them — and
 * the single row the thread keeps, carrying the SENTENCE the customer read. The transport's own
 * «[template:order_update]» log must not appear beside it: two rows, one unreadable, in the
 * operator's thread. A template of another number is not approved here, and Meta refuses it, so it
 * is refused before anything leaves.
 */

const mocks = vi.hoisted(() => ({
  findConfig: vi.fn(),
  findTemplate: vi.fn(),
  findMessage: vi.fn(),
  createMessage: vi.fn(),
  updateConversation: vi.fn(),
  checkWhatsAppReplyChannel: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    channelConfig: { findFirst: mocks.findConfig },
    whatsAppTemplate: { findFirst: mocks.findTemplate },
    channelMessage: { findFirst: mocks.findMessage, create: mocks.createMessage, update: vi.fn() },
    socialConversation: { updateMany: mocks.updateConversation },
    contact: { updateMany: vi.fn() },
  },
}))
vi.mock("@/lib/chatwoot", () => ({ sendChatwootMessage: vi.fn() }))
vi.mock("@/lib/channels/platform-connections", () => ({ resolveChannelConnection: vi.fn() }))
vi.mock("@/lib/channels/reply-routing", () => ({ resolveReplyRoute: vi.fn() }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }))
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }))
vi.mock("@/lib/telegram", () => ({ resolveTelegramSendTarget: vi.fn(), sendTelegramText: vi.fn() }))
vi.mock("@/lib/telegram-media", () => ({ sendTelegramMedia: vi.fn() }))
vi.mock("@/lib/vkontakte", () => ({ sendVkMessage: vi.fn() }))
vi.mock("@/lib/inbox-ensure-conversation", () => ({ ensureConversation: vi.fn() }))
vi.mock("@/lib/inbox/whatsapp-reply-channel", () => ({
  checkWhatsAppReplyChannel: mocks.checkWhatsAppReplyChannel,
  WHATSAPP_REPLY_CHANNEL_MISMATCH: "whatsapp_reply_channel_mismatch",
}))

import { sendConversationReply } from "@/lib/inbox/send-conversation-reply"

const ORG = "org-zeytun"
const CONVERSATION = "conv-narmin"

const TEMPLATE = {
  name: "order_update",
  language: "az",
  category: "UTILITY",
  headerType: "TEXT",
  headerText: "Zeytun Pharmaceuticals",
  bodyText: "Salam, {{1}}! Sifarişiniz {{2}} hazırdır.",
  footerText: "Cavab yazsanız, operator sizə qayıdacaq",
  variables: ["1", "2"],
}

type Sent = { url: string; body: Record<string, unknown> }
let sent: Sent[] = []

const reply = {
  organizationId: ORG,
  channel: "whatsapp" as const,
  to: "994501234567",
  body: "",
  conversationId: CONVERSATION,
  channelConfigId: "cfg-wa",
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXTAUTH_SECRET = "test-secret-test-secret-test-secret"
  sent = []
  mocks.checkWhatsAppReplyChannel.mockResolvedValue({ allowed: true, channelConfigId: "cfg-wa" })
  mocks.findConfig.mockResolvedValue({
    id: "cfg-wa", organizationId: ORG, channelType: "whatsapp", isActive: true,
    accessToken: "TOKEN", phoneNumberId: "phone_1", settings: {},
  })
  mocks.findTemplate.mockResolvedValue(TEMPLATE)
  mocks.findMessage.mockResolvedValue(null)
  mocks.createMessage.mockImplementation(async ({ data }: { data: { status: string } }) => ({ id: "msg-new", status: data.status }))
  mocks.updateConversation.mockResolvedValue({ count: 1 })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ messages: [{ id: "wamid.TEMPLATE" }] }), { status: 200 })
  }))
})

const recorded = () => mocks.createMessage.mock.calls[0][0].data

describe("sending an approved template from the inbox", () => {
  it("asks Meta for this template, in its own language, with the values in order", async () => {
    const result = await sendConversationReply({
      ...reply,
      template: { name: "order_update", values: ["Nərmin", "10 qutu Ketonal gel"] },
    })

    expect(result.success).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toContain("/phone_1/messages")
    expect(sent[0].body).toMatchObject({
      messaging_product: "whatsapp",
      to: "994501234567",
      type: "template",
      template: {
        name: "order_update",
        language: { code: "az" },
        components: [{
          type: "body",
          parameters: [
            { type: "text", text: "Nərmin" },
            { type: "text", text: "10 qutu Ketonal gel" },
          ],
        }],
      },
    })
    // Read under the number the reply goes out on — another number's approval is not an approval.
    expect(mocks.findTemplate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId: ORG, channelConfigId: "cfg-wa", name: "order_update", status: "APPROVED" }),
    }))
  })

  it("keeps one row, and it carries the sentence the customer read", async () => {
    await sendConversationReply({
      ...reply,
      template: { name: "order_update", values: ["Nərmin", "10 qutu Ketonal gel"] },
    })

    expect(mocks.createMessage).toHaveBeenCalledOnce()
    const row = recorded()
    expect(row.body).toBe(
      "Zeytun Pharmaceuticals\n\nSalam, Nərmin! Sifarişiniz 10 qutu Ketonal gel hazırdır.\n\nCavab yazsanız, operator sizə qayıdacaq",
    )
    expect(row.status).toBe("sent")
    expect(row.externalId).toBe("wamid.TEMPLATE")
    expect(row.metadata).toMatchObject({
      template: { name: "order_update", values: ["Nərmin", "10 qutu Ketonal gel"] },
    })
    // And the list beside the thread shows the same sentence, not an empty line.
    expect(mocks.updateConversation).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lastMessage: row.body }),
    }))
  })

  it("sends nothing when a gap is still empty", async () => {
    const result = await sendConversationReply({
      ...reply,
      template: { name: "order_update", values: ["Nərmin"] },
    })

    // Meta would fill it with nothing and deliver a sentence with a hole in it.
    expect(result).toMatchObject({ success: false, statusCode: 400 })
    expect(sent).toHaveLength(0)
    expect(mocks.createMessage).not.toHaveBeenCalled()
  })

  it("refuses a template this number does not have approved", async () => {
    mocks.findTemplate.mockResolvedValue(null)

    const result = await sendConversationReply({
      ...reply,
      template: { name: "someone_elses_template", values: [] },
    })

    expect(result).toMatchObject({ success: false, statusCode: 400 })
    expect(sent).toHaveLength(0)
  })

  it("says the send failed, and records nothing, when Meta refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: { message: "Template name does not exist in the translation" } }),
      { status: 400 },
    )))

    const result = await sendConversationReply({
      ...reply,
      template: { name: "order_update", values: ["Nərmin", "10 qutu"] },
    })

    // The result is a union: narrow it, then read what Meta said.
    if (result.success) throw new Error("the send should have failed")
    expect(result.error).toContain("Template name does not exist")
    // Not even the transport's own failure row: the thread would show «[template:order_update]».
    expect(mocks.createMessage).not.toHaveBeenCalled()
  })
})

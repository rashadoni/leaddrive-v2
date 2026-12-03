import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { NextRequest } from "next/server"
import { createHmac } from "crypto"

/**
 * Zeytun, 2026-12-03 (Narmin, Pharmastore): a customer taps a Messenger / Instagram ad and Meta
 * sends «Salam, qiyməti neçəyədir?» for them. The inbox showed only those words — not which ad, so
 * not which product — and the team opened Instagram on a phone to find out. Meta does tell: a
 * `referral` with the ad's id, title and picture. The message now carries them, the picture kept by
 * the CRM, and the conversation remembers its first ad like a Click-to-WhatsApp one.
 */

type Row = {
  id: string
  organizationId: string
  channelType: string
  pageId: string
  isActive: boolean
  settings: Record<string, unknown> | null
  createdAt: Date
  apiKey: string
}
let rows: Row[] = []

const h = vi.hoisted(() => ({
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "msg-1", ...data })),
  upsert: vi.fn(async () => ({ id: "conv-1", assignedTo: null, wasCreated: true })),
  store: vi.fn(),
  record: vi.fn(async () => true),
}))

type ChannelWhere = {
  organizationId?: string
  pageId?: string | { in?: string[] }
  isActive?: boolean
  channelType?: string | { in?: string[] }
}
function matches(where: ChannelWhere, row: Row): boolean {
  if (where.organizationId && row.organizationId !== where.organizationId) return false
  const page = where.pageId
  if (typeof page === "string" && row.pageId !== page) return false
  if (page && typeof page === "object" && Array.isArray(page.in) && !page.in.includes(row.pageId)) return false
  if (where.isActive !== undefined && row.isActive !== where.isActive) return false
  const type = where.channelType
  if (typeof type === "string" && row.channelType !== type) return false
  if (type && typeof type === "object" && Array.isArray(type.in) && !type.in.includes(row.channelType)) return false
  return true
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: vi.fn(async () => null) },
    channelConfig: {
      findMany: vi.fn(async ({ where }: { where: ChannelWhere }) => rows.filter((r) => matches(where, r))),
      findFirst: vi.fn(async ({ where }: { where: ChannelWhere }) => rows.find((r) => matches(where, r)) ?? null),
    },
    channelMessage: { findFirst: vi.fn(async () => null), create: h.create },
  },
}))
vi.mock("@/lib/rls-context", () => ({
  runWithTenant: async (_org: string, fn: () => unknown) => fn(),
  runWithRlsBypass: async (fn: () => unknown) => fn(),
}))
vi.mock("@/lib/facebook", () => ({
  upsertSocialConversation: h.upsert,
  sendFacebookMessage: vi.fn(async () => true),
  sendInstagramMessage: vi.fn(async () => true),
}))
vi.mock("@/lib/social/notify-recipients", () => ({ notifyConversationRecipients: vi.fn(async () => undefined) }))
vi.mock("@/lib/social/meta-sender-profile", () => ({ resolveMetaSenderName: vi.fn(async () => "Ramiz Yusubov") }))
vi.mock("@/lib/inbox/conversation-events", () => ({ emitConversationIngestEvents: vi.fn(async () => undefined) }))
vi.mock("@/lib/chatbot-autoreply", () => ({
  maybeAutoReply: vi.fn(async () => ({ replied: false })),
  chatbotTookOwnership: vi.fn(() => false),
}))
vi.mock("@/lib/inbox/meta-media", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/inbox/meta-media")>()),
  fetchAndStoreMetaMedia: h.store,
}))
vi.mock("@/lib/inbox/ad-referral", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/inbox/ad-referral")>()),
  recordAdReferral: h.record,
}))

import { POST as facebookPOST } from "@/app/api/v1/webhooks/facebook/route"
import { POST as instagramPOST } from "@/app/api/v1/webhooks/instagram/route"
import { readMetaDmAdReferral } from "@/lib/inbox/ad-referral"
import { storedMessageAdReferral } from "@/lib/inbox/ad-referral-view"

const PHOTO = "https://scontent.xx.fbcdn.net/v/t45.1600-4/ad-photo.jpg?oe=6750"
const KEPT = "/uploads/inbox/org_zeytun/9f86d081884c7d659a2feaa0.jpg"
const AD = {
  ref: "",
  ad_id: "120211234567890",
  source: "ADS",
  type: "OPEN_THREAD",
  ads_context_data: { ad_title: "Nurofen 200 mq — 20 həb", photo_url: PHOTO, post_id: "100_200" },
}
const TEXT = "Salam qiyməti neçəyədir?"

const channel = (channelType: "facebook" | "instagram", settings: Record<string, unknown> = {}): Row => ({
  id: `cfg_${channelType}`,
  organizationId: "org_zeytun",
  channelType,
  pageId: "page_zeytun",
  isActive: true,
  settings,
  createdAt: new Date("2026-10-01T00:00:00Z"),
  apiKey: "page-token",
})

function delivery(object: "page" | "instagram", event: Record<string, unknown>): string {
  return JSON.stringify({
    object,
    entry: [{ id: "page_zeytun", messaging: [{ sender: { id: "psid-ramiz" }, recipient: { id: "page_zeytun" }, timestamp: 1, ...event }] }],
  })
}

function signed(url: string, secret: string, body: string): NextRequest {
  return {
    url,
    nextUrl: new URL(url),
    text: async () => body,
    headers: { get: (k: string) => (k === "x-hub-signature-256" ? "sha256=" + createHmac("sha256", secret).update(body).digest("hex") : null) },
  } as unknown as NextRequest
}
const fb = (body: string) => facebookPOST(signed("https://app.leaddrivecrm.org/api/v1/webhooks/facebook", "FB_SECRET", body))
const ig = (body: string) => instagramPOST(signed("https://app.leaddrivecrm.org/api/v1/webhooks/instagram", "IG_SECRET", body))

const savedMetadata = () => (h.create.mock.calls[0][0] as { data: { metadata: Record<string, unknown> } }).data.metadata

beforeEach(() => {
  vi.clearAllMocks()
  process.env.FACEBOOK_APP_SECRET = "FB_SECRET"
  process.env.INSTAGRAM_APP_SECRET = "IG_SECRET"
  vi.spyOn(console, "warn").mockImplementation(() => {})
  h.store.mockImplementation(async (url: string) =>
    url === PHOTO ? { url: KEPT, mime: "image/jpeg", kind: "image", bytes: Buffer.from("x"), fileName: null } : null,
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.FACEBOOK_APP_SECRET
  delete process.env.INSTAGRAM_APP_SECRET
})

describe("a Messenger message sent by tapping an ad", () => {
  it("carries the ad's title and the CRM's own copy of its picture", async () => {
    rows = [channel("facebook")]
    expect((await fb(delivery("page", { message: { mid: "mid-ad", text: TEXT }, referral: AD }))).status).toBe(200)

    expect(h.create).toHaveBeenCalledTimes(1)
    expect(savedMetadata().adReferral).toEqual({ adId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: KEPT })
    expect(h.store).toHaveBeenCalledWith(PHOTO, "org_zeytun")
    // The conversation remembers its first ad, picture included — never Meta's expiring link.
    expect(h.record).toHaveBeenCalledWith(expect.objectContaining({
      orgId: "org_zeytun",
      conversationId: "conv-1",
      referral: expect.objectContaining({ sourceId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: KEPT }),
    }))
  })

  it("keeps the title when the picture is not an image it could keep", async () => {
    rows = [channel("facebook")]
    h.store.mockResolvedValueOnce({ url: "/uploads/inbox/org_zeytun/aa.mp4", mime: "video/mp4", kind: "video", bytes: Buffer.from("x"), fileName: null })
    await fb(delivery("page", { message: { mid: "mid-video-ad", text: TEXT }, referral: AD }))
    expect(savedMetadata().adReferral).toEqual({ adId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: null })
  })

  it("a message that came on its own carries no ad and downloads nothing", async () => {
    rows = [channel("facebook")]
    await fb(delivery("page", { message: { mid: "mid-plain", text: "Salam" } }))
    expect(savedMetadata().adReferral).toBeUndefined()
    expect(h.store).not.toHaveBeenCalled()
    expect(h.record).not.toHaveBeenCalled()
  })

  it("an m.me link's referral is not an ad", async () => {
    rows = [channel("facebook")]
    await fb(delivery("page", { message: { mid: "mid-link", text: "Salam" }, referral: { ref: "promo", source: "SHORTLINK", type: "OPEN_THREAD" } }))
    expect(savedMetadata().adReferral).toBeUndefined()
    expect(h.record).not.toHaveBeenCalled()
  })
})

describe("an Instagram Direct message sent by tapping an ad", () => {
  it("is read from `message.referral`, where Instagram puts it", async () => {
    rows = [channel("instagram")]
    await fb(delivery("instagram", { message: { mid: "mid-ig-ad", text: TEXT, referral: AD } }))
    expect(savedMetadata().adReferral).toEqual({ adId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: KEPT })
  })

  it("on an account connected with Instagram Login too", async () => {
    rows = [channel("instagram", { igLogin: true })]
    expect((await ig(delivery("instagram", { message: { mid: "mid-iglogin-ad", text: TEXT, referral: AD } }))).status).toBe(200)
    expect(savedMetadata().adReferral).toEqual({ adId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: KEPT })
    expect(h.record).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "conv-1" }))
  })
})

describe("reading the ad", () => {
  it("takes a video ad's still when there is no photo, and caps what it keeps", () => {
    const long = "A".repeat(500)
    const read = readMetaDmAdReferral({ referral: { ad_id: "1", source: "ADS", ads_context_data: { ad_title: long, video_url: "https://scontent.xx.fbcdn.net/v.jpg" } } })
    expect(read?.headline).toHaveLength(200)
    expect(read?.imageUrl).toBe("https://scontent.xx.fbcdn.net/v.jpg")
  })

  it("is null for anything that is not an ad", () => {
    expect(readMetaDmAdReferral({ message: { text: "x" } })).toBeNull()
    expect(readMetaDmAdReferral({ referral: { ref: "x", source: "SHORTLINK" } })).toBeNull()
    expect(readMetaDmAdReferral({ message: { referral: { product: { id: "9" } } } })).toBeNull()
    expect(readMetaDmAdReferral(null)).toBeNull()
  })
})

describe("what the inbox shows", () => {
  it("shows only a picture the CRM kept itself", () => {
    expect(storedMessageAdReferral({ adReferral: { adId: "1", headline: "Ad", imageUrl: KEPT } })?.imageUrl).toBe(KEPT)
    for (const imageUrl of [PHOTO, "/uploads/inbox/org/../../etc/passwd.jpg", "javascript:alert(1)", "/uploads/other/org/aa.jpg"]) {
      expect(storedMessageAdReferral({ adReferral: { adId: "1", headline: "Ad", imageUrl } })?.imageUrl).toBeNull()
    }
  })

  it("reads the conversation's ad too, and nothing from a message without one", () => {
    expect(storedMessageAdReferral({ adReferral: { sourceId: "7", headline: null, imageUrl: null } })).toEqual({ adId: "7", headline: null, imageUrl: null })
    expect(storedMessageAdReferral({ senderId: "x" })).toBeNull()
    expect(storedMessageAdReferral(null)).toBeNull()
  })
})

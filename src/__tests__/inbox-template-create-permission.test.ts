import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

/**
 * Who is offered the «Yeni şablon» button — exactly whom the create route accepts.
 *
 * Submitting a template writes to the company's own Meta account, so it needs the channel-settings
 * permission (2026-12-20). But that permission has three sources, not one: the role, the level the
 * organization set for that role, and a single Settings section an admin ticked for one person
 * (lib/settings-sections, «channels» — it names `/api/v1/whatsapp/templates` itself). A bare role
 * check would hide the button from the last two, who would be accepted if they pressed it.
 */

const mocks = vi.hoisted(() => ({
  conversation: vi.fn(),
  templates: vi.fn(),
  lastInbound: vi.fn(),
  auth: { role: "admin", orgId: "org-1", settingsSections: [] as string[], hiddenModules: [] as string[] },
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    socialConversation: { findFirst: mocks.conversation },
    whatsAppTemplate: { findMany: mocks.templates },
    channelMessage: { findFirst: mocks.lastInbound },
  },
}))
vi.mock("@/lib/with-rls", () => ({
  withRlsAuth: (_module: string, _action: string, handler: (req: NextRequest, auth: unknown, ctx: unknown) => unknown) =>
    (req: NextRequest, ctx: unknown) => handler(req, mocks.auth, ctx),
}))
vi.mock("@/lib/inbox/channel-access", () => ({
  withConversationChannelAccess: (handler: (req: NextRequest, auth: unknown, ctx: unknown) => unknown) => handler,
}))
// The real rule, with the real role matrix and the real Settings-section map.
vi.mock("@/lib/role-access-server", () => ({ orgRoleAccess: () => null, rememberRoleAccess: vi.fn() }))

import { GET } from "@/app/api/v1/inbox/conversations/[id]/whatsapp-templates/route"

async function read(role: string, settingsSections: string[] = []) {
  mocks.auth.role = role
  mocks.auth.settingsSections = settingsSections
  const res = await GET(
    new NextRequest("http://localhost/api/v1/inbox/conversations/sc-1/whatsapp-templates"),
    { params: Promise.resolve({ id: "sc-1" }) } as never,
  )
  const json = await res.json()
  return json.data as { mayCreate: boolean; channelConfigId: string | null }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.conversation.mockResolvedValue({
    id: "sc-1", channelConfigId: "cfg-wa", platform: "inbox", metadata: { channel: "whatsapp" },
  })
  mocks.templates.mockResolvedValue([])
  mocks.lastInbound.mockResolvedValue(null)
})

describe("who may write a template", () => {
  it("offers it to the administrator", async () => {
    expect((await read("admin")).mayCreate).toBe(true)
  })

  it("does not offer it to a manager or an operator of the inbox", async () => {
    // They answer customers and pick approved templates; the Meta account is not theirs to write to.
    expect((await read("manager")).mayCreate).toBe(false)
    expect((await read("support")).mayCreate).toBe(false)
    expect((await read("sales")).mayCreate).toBe(false)
    expect((await read("viewer")).mayCreate).toBe(false)
  })

  it("offers it to whoever the admin gave the «channels» section of Settings", async () => {
    // The same grant the create route itself honours — the button must not disagree with it.
    expect((await read("manager", ["channels"])).mayCreate).toBe(true)
    // A different section is not this one.
    expect((await read("manager", ["users"])).mayCreate).toBe(false)
  })

  it("names the number the template would belong to", async () => {
    expect((await read("admin")).channelConfigId).toBe("cfg-wa")
  })

  it("offers nothing on a channel that has no templates at all", async () => {
    mocks.conversation.mockResolvedValue({
      id: "sc-1", channelConfigId: "cfg-ig", platform: "instagram", metadata: {},
    })
    const data = await read("admin")
    expect(data.mayCreate).toBe(false)
    expect(data.channelConfigId).toBeNull()
  })
})

import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { withConversationChannelAccess } from "@/lib/inbox/channel-access"
import { moduleAccessDenial } from "@/lib/api-auth"
import { WHATSAPP_SESSION_WINDOW_HOURS } from "@/lib/whatsapp"
import { templateValueCount } from "@/lib/whatsapp-template-text"

/** The route that submits a template to Meta — what the Settings grant is checked against. */
const TEMPLATES_API_PATH = "/api/v1/whatsapp/templates"

/**
 * The approved templates this conversation's own number may send, and whether free words still go.
 *
 * Outside Meta's 24-hour window a template is the only thing a business may send, and until now the
 * inbox could only report the refusal: the operator had no way to send one, and left the customer
 * without an answer (Nərmin, Zeytun Pharmastore, 2026-12-20). Templates belong to ONE number, so
 * they are read by the conversation's `channelConfigId`, not by the organization: another number's
 * approved template is not approved here, and Meta refuses it.
 *
 * Read-only. Sending goes through the ordinary reply route, with its own write permission.
 */
export const GET = withRlsAuth("inbox", "read", withConversationChannelAccess(async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const orgId = auth.orgId
  const conversation = await prisma.socialConversation.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, channelConfigId: true, platform: true, metadata: true },
  })
  if (!conversation) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const meta = conversation.metadata && typeof conversation.metadata === "object" && !Array.isArray(conversation.metadata)
    ? conversation.metadata as Record<string, unknown>
    : {}
  const channel = conversation.platform === "inbox" && typeof meta.channel === "string" ? meta.channel : conversation.platform
  // Only WhatsApp has templates; the other channels have nothing to offer and say so plainly.
  if (channel !== "whatsapp" || !conversation.channelConfigId) {
    return NextResponse.json({ success: true, data: { templates: [], windowOpen: null, hoursSince: null, channelConfigId: null, mayCreate: false } })
  }
  // Writing a template submits it to Meta under the company's own account, so the button is offered
  // to exactly whom the create route accepts — asked by the route's own rule, which also counts the
  // organization's own level for the role and a Settings section an admin ticked for this person
  // (lib/settings-sections, «channels»). A bare role check would hide it from both.
  const mayCreate = !moduleAccessDenial(auth, null, "settings", "write", undefined, TEMPLATES_API_PATH)

  const [templates, lastInbound] = await Promise.all([
    prisma.whatsAppTemplate.findMany({
      where: { organizationId: orgId, channelConfigId: conversation.channelConfigId, status: "APPROVED" },
      select: {
        name: true, language: true, category: true, bodyText: true,
        headerType: true, headerText: true, footerText: true, variables: true,
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
      take: 200,
    }),
    // The same fact the sender checks (lib/whatsapp insideSessionWindow): the customer's own last
    // message on this number. An imported one does not open the window and is not counted there.
    prisma.channelMessage.findFirst({
      where: {
        organizationId: orgId,
        conversationId: conversation.id,
        channelType: "whatsapp",
        direction: "inbound",
        historyImportedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ])

  const hoursSince = lastInbound
    ? (Date.now() - lastInbound.createdAt.getTime()) / 3_600_000
    : null
  return NextResponse.json({
    success: true,
    data: {
      channelConfigId: conversation.channelConfigId,
      mayCreate,
      windowOpen: hoursSince !== null && hoursSince < WHATSAPP_SESSION_WINDOW_HOURS,
      hoursSince: hoursSince === null ? null : Math.floor(hoursSince),
      templates: templates.map((template) => ({ ...template, valueCount: templateValueCount(template) })),
    },
  })
}))

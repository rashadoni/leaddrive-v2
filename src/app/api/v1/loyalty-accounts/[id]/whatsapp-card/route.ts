/**
 * «Карта клиента и сообщения» on the member page (owner 2026-12-04).
 *
 *   GET  → the member's card link, when they last opened it, whether they can
 *          be written to (and why not), and the last messages with their status
 *   POST { action: "send" }   → the card to the member's WhatsApp now
 *   POST { action: "rotate" } → a new link; every earlier one stops opening
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { cardToken, cardUrl } from "@/lib/loyalty/card-link"
import { memberReach, readLoyaltyWhatsAppSetting, sendLoyaltyCard } from "@/lib/loyalty/whatsapp-notices"

type Context = { params: Promise<{ id: string }> }

const MESSAGES = 10

type AccountRow = {
  id: string
  contactId: string
  cardLinkVersion: number
  cardOpenedAt: Date | null
  whatsappNoticesOffAt: Date | null
}

async function readAccount(orgId: string, id: string): Promise<AccountRow | null> {
  return prisma.loyaltyAccount.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, contactId: true, cardLinkVersion: true, cardOpenedAt: true, whatsappNoticesOffAt: true },
  })
}

async function view(orgId: string, account: AccountRow) {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const setting = readLoyaltyWhatsAppSetting(organization?.settings)
  const [reach, messages] = await Promise.all([
    memberReach(orgId, account, organizationTimezone(organization?.settings)),
    prisma.loyaltyWhatsAppMessage.findMany({
      where: { organizationId: orgId, loyaltyAccountId: account.id },
      orderBy: { createdAt: "desc" },
      take: MESSAGES,
      select: { id: true, kind: true, points: true, balance: true, status: true, reason: true, createdAt: true },
    }) as Promise<Array<{ id: string; kind: string; points: number; balance: number; status: string; reason: string | null; createdAt: Date }>>,
  ])
  const token = cardToken(account.id, account.cardLinkVersion)
  return {
    link: token ? cardUrl(token) : null,
    openedAt: account.cardOpenedAt,
    enabled: setting.enabled,
    reach: reach.ok ? "ok" : reach.reason,
    phone: reach.ok ? maskSignerPhone(reach.phone) : null,
    messages: messages.map((message) => ({ ...message, createdAt: message.createdAt.toISOString() })),
  }
}

export const GET = withRlsAuth("loyalty", "read", async (_req: NextRequest, auth, context: Context) => {
  const { id } = await context.params
  const account = await readAccount(auth.orgId, id)
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: await view(auth.orgId, account) })
})

const SEND_STATUS: Record<string, number> = {
  NOT_ENABLED: 409, NO_NUMBER: 422, TEMPLATE_PENDING: 409, NO_PHONE: 422, STOPPED: 409, TURNED_OFF: 409, SEND_FAILED: 502, NOT_FOUND: 404,
}

export const POST = withRlsAuth("loyalty", "write", async (req: NextRequest, auth, context: Context) => {
  const { id } = await context.params
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null
  if (body?.action !== "send" && body?.action !== "rotate") {
    return NextResponse.json({ error: "`action` must be send or rotate" }, { status: 400 })
  }
  const account = await readAccount(auth.orgId, id)
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 })

  if (body.action === "rotate") {
    await prisma.loyaltyAccount.updateMany({
      where: { id: account.id, organizationId: auth.orgId },
      data: { cardLinkVersion: { increment: 1 } },
    })
    const rotated = await readAccount(auth.orgId, id)
    return NextResponse.json({ success: true, data: await view(auth.orgId, rotated ?? account) })
  }

  const result = await sendLoyaltyCard(auth.orgId, account.id)
  if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: SEND_STATUS[result.code] ?? 400 })
  return NextResponse.json({ success: true, data: await view(auth.orgId, account) })
})

/**
 * «Отправить пробное себе» (owner 2026-12-04): the «points added» message with
 * made-up numbers to the signed-in person's own phone, from the chosen number,
 * its button on a sample card. Nothing is stored.
 *
 * POST { channelConfigId? } → { phone } (masked) or a refusal code.
 */
import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { prisma } from "@/lib/prisma"
import { readLoyaltyWhatsAppSetting, sendLoyaltyTest } from "@/lib/loyalty/whatsapp-notices"

const STATUS: Record<string, number> = { NO_NUMBER: 422, TEMPLATE_PENDING: 409, NO_PHONE: 422, SEND_FAILED: 502 }

export const POST = withRlsAuth("loyalty", "write", async (req: NextRequest, auth) => {
  const body = (await req.json().catch(() => ({}))) as { channelConfigId?: unknown }
  let channelConfigId = typeof body.channelConfigId === "string" && body.channelConfigId ? body.channelConfigId : null
  if (!channelConfigId) {
    const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
    channelConfigId = readLoyaltyWhatsAppSetting(organization?.settings).channelConfigId
  }
  const result = await sendLoyaltyTest(auth.orgId, auth.userId, channelConfigId)
  if (!result.ok) return NextResponse.json({ success: false, code: result.code }, { status: STATUS[result.code] ?? 400 })
  return NextResponse.json({ success: true, data: { phone: maskSignerPhone(result.phone) } })
})

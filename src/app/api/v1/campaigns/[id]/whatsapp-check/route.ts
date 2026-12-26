import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkWhatsAppSend } from "@/lib/campaigns/send-campaign"

/** Before a WhatsApp campaign goes: the number's quality and limit at Meta, and who in the audience never wrote. Changes nothing. */
export const GET = withRlsAuth("campaigns", "write", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const campaign = await prisma.campaign.findFirst({ where: { id, organizationId: orgId, type: "whatsapp" } })
    if (!campaign) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!["draft", "scheduled"].includes(campaign.status)) {
      return NextResponse.json({ error: "This campaign has already started.", code: "CAMPAIGN_STARTED" }, { status: 409 })
    }
    const result = await checkWhatsAppSend(campaign, orgId)
    if ("response" in result) return NextResponse.json(result.response.body, { status: result.response.status })
    return NextResponse.json({ success: true, data: result.check })
  } catch (e) {
    console.error("[campaigns/whatsapp-check]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

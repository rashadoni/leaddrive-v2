import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { resumeWhatsAppCampaign } from "@/lib/campaigns/whatsapp-dispatch"
import { QUALITY_RED } from "@/lib/campaigns/whatsapp-pace"

/** «Davam etdir» on a WhatsApp campaign the CRM stopped. */
export const POST = withRlsAuth("campaigns", "write", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const outcome = await resumeWhatsAppCampaign(orgId, id)
    if (outcome === "quality_red") return NextResponse.json({ ...QUALITY_RED }, { status: 409 })
    if (outcome === "channel_unavailable") {
      return NextResponse.json({ code: "CHANNEL_NOT_CONNECTED", channel: "whatsapp", error: "The sending number is not connected." }, { status: 409 })
    }
    if (outcome === "not_paused") return NextResponse.json({ error: "Campaign changed. Refresh and try again." }, { status: 409 })
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error("[campaigns/whatsapp-resume]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

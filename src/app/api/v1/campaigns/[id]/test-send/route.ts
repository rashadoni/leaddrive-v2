import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { sendEmail } from "@/lib/email"
import { emailSenderStatus, MAIL_NOT_CONNECTED } from "@/lib/email-sender"
import { campaignEmailBody } from "@/lib/campaigns/send-campaign"
import { buildCampaignEmail, loadCampaignSender } from "@/lib/campaigns/email-message"
import { unfilledCampaignFields } from "@/lib/campaigns/content"
import type { Locale } from "@/i18n/routing"

/** «[Test]» before the subject, in the language of the letter. */
const TEST_MARK: Record<Locale, string> = { az: "Sınaq", ru: "Тест", en: "Test" }

/**
 * «Send a test to myself» in the campaign wizard: the campaign's letter, filled
 * with the sender's own name, to the address of the person who pressed the
 * button — never to another address, so the button cannot mail anyone else.
 *
 * It goes the way the campaign will go (the same transport, the same letter,
 * the same «unsubscribe» link), but counts nowhere: no campaign id on the
 * letter, so no recipient, opening or click lands on the campaign.
 */
export const POST = withRlsAuth("campaigns", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { orgId } = auth
  const { id } = await params

  try {
    const campaign = await prisma.campaign.findFirst({ where: { id, organizationId: orgId } })
    if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    if (campaign.type !== "email") {
      return NextResponse.json({ error: "A test letter is for e-mail campaigns.", code: "NOT_EMAIL" }, { status: 422 })
    }

    const user = await prisma.user.findFirst({ where: { id: auth.userId, organizationId: orgId }, select: { email: true, name: true } })
    const to = (user?.email || "").trim()
    if (!to.includes("@")) {
      return NextResponse.json({ error: "Your account has no e-mail address to send the test to.", code: "NO_OWN_ADDRESS" }, { status: 422 })
    }

    const status = await emailSenderStatus(orgId)
    if (!status.ready) return NextResponse.json({ ...MAIL_NOT_CONNECTED }, { status: 422 })

    const body = await campaignEmailBody(orgId, campaign)
    if ("refusal" in body) return NextResponse.json(body.refusal, { status: 422 })
    const fields = unfilledCampaignFields(body.texts)
    if (fields.length) {
      return NextResponse.json({
        code: "UNFILLED_FIELDS",
        error: `These fields cannot be filled for a recipient: ${fields.map((field) => `{{${field}}}`).join(", ")}. Nothing was sent.`,
        fields,
      }, { status: 422 })
    }

    const sender = await loadCampaignSender(orgId, campaign)
    const message = buildCampaignEmail({
      orgId,
      to,
      subject: campaign.subject || campaign.name,
      html: body.htmlBody,
      recipient: { fullName: user?.name || "", email: to },
      sender,
    })
    const result = await sendEmail({
      to,
      subject: `[${TEST_MARK[sender.locale]}] ${message.subject}`,
      html: message.html,
      headers: message.headers,
      organizationId: orgId,
      sentBy: auth.userId,
      transactional: true,
      // The test shows the letter as the customer gets it: from the company's own address, or not at all.
      companyMailOnly: true,
    })
    if (result.error === MAIL_NOT_CONNECTED.code) return NextResponse.json({ ...MAIL_NOT_CONNECTED }, { status: 422 })
    if (!result.success) {
      return NextResponse.json({ error: result.error || "The test letter was not sent.", code: "TEST_NOT_SENT" }, { status: 502 })
    }
    return NextResponse.json({ success: true, data: { to } })
  } catch (e) {
    console.error("[campaigns/test-send]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

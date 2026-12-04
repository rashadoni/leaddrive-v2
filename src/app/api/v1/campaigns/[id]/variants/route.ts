import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { sanitizeEmailHtml, stripHtmlToText } from "@/lib/sanitize"

const createVariantSchema = z.object({
  name: z.string().min(1).max(255),
  subject: z.string().optional(),
  templateId: z.string().optional(),
  htmlBody: z.string().optional(),
  designJson: z.any().optional(),
  percentage: z.number().int().min(1).max(100).optional(),
})

function startedRefusal() {
  return NextResponse.json({
    error: "A started campaign keeps its variants. To send again, make a copy of the campaign.",
    code: "CAMPAIGN_STARTED",
  }, { status: 409 })
}

export const GET = withRlsAuth("campaigns", "read", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  // Verify campaign belongs to org
  const campaign = await prisma.campaign.findFirst({ where: { id, organizationId: orgId } })
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 })

  const variants = await prisma.campaignVariant.findMany({
    where: { campaignId: id },
    orderBy: { createdAt: "asc" },
  })

  return NextResponse.json({ success: true, data: variants })
})

export const POST = withRlsAuth("campaigns", "write", async (req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  const campaign = await prisma.campaign.findFirst({ where: { id, organizationId: orgId } })
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
  // A started campaign's variants are what went out and what the rest will
  // get when the A/B test ends — they do not change (see the campaign PUT).
  if (!["draft", "scheduled"].includes(campaign.status)) return startedRefusal()

  const body = await req.json()
  const parsed = createVariantSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const data = { ...parsed.data }
  if (typeof data.htmlBody === "string") data.htmlBody = sanitizeEmailHtml(data.htmlBody)
  if (typeof data.subject === "string") data.subject = stripHtmlToText(data.subject)

  const variant = await prisma.campaignVariant.create({
    data: {
      campaignId: id,
      ...data,
    },
  })

  return NextResponse.json({ success: true, data: variant }, { status: 201 })
})

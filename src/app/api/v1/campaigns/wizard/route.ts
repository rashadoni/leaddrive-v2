import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { emailSenderStatus } from "@/lib/email-sender"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { letterFooter } from "@/lib/campaigns/send-campaign"
import { segmentContactWhere } from "@/lib/campaigns/audience"
import { checkPermission } from "@/lib/permissions"

/**
 * What the campaign wizard (`/campaigns/new`) needs before the first step:
 * where the mail leaves from, the language the customers read, the company's
 * name and address for the letter's foot, the person's own address for the
 * test letter, the groups to send to with their size, the saved templates.
 *
 * Group sizes are counts of the group, not of letters: who of them gets the
 * letter is the eligibility preview of the chosen group.
 */
export const GET = withRlsAuth("campaigns", "read", async (_req, auth) => {
  const { orgId } = auth
  try {
    const [sender, organization, footer, segments, templates, contactCount, leadCount, me] = await Promise.all([
      emailSenderStatus(orgId),
      prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
      letterFooter(orgId),
      prisma.contactSegment.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" }, take: 50 }),
      prisma.emailTemplate.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, name: true, subject: true }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.contact.count({ where: { organizationId: orgId } }),
      prisma.lead.count({ where: { organizationId: orgId } }),
      prisma.user.findFirst({ where: { id: auth.userId, organizationId: orgId }, select: { email: true, name: true } }),
    ])

    const groups: { id: string; kind: "all" | "segment"; name: string | null; size: number }[] = [
      { id: "all", kind: "all", name: null, size: contactCount + leadCount },
    ]
    for (const segment of segments) {
      const where = await segmentContactWhere(orgId, segment.id)
      groups.push({ id: segment.id, kind: "segment", name: segment.name, size: where ? await prisma.contact.count({ where }) : 0 })
    }

    return NextResponse.json({
      success: true,
      data: {
        sender,
        locale: organizationLocale(organization?.settings),
        company: footer,
        me: { email: me?.email || auth.email || null, name: me?.name || auth.name || "" },
        canConnectMail: checkPermission(auth.role, "settings", "write"),
        groups,
        templates,
      },
    })
  } catch (e) {
    console.error("[campaigns/wizard]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

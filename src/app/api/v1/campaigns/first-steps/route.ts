import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { companyMailState } from "@/lib/company-mail/sender"
import { letterFooter } from "@/lib/campaigns/send-campaign"
import type { FirstStepsData } from "@/lib/campaigns/first-steps"

/**
 * «Первые шаги» on «Рассылки»: the company's mail, its clients with an address, the letter's signature, and whether
 * a campaign has gone out yet (src/lib/campaigns/first-steps.ts says why each reads what it reads).
 */

const HAS_EMAIL = { AND: [{ email: { not: null } }, { email: { not: "" } }] }

/** A campaign that went out, or is going: the card has nothing left to say. */
const LEFT = ["sent", "sending", "ab_testing", "paused"]

export const GET = withRlsAuth("campaigns", "read", async (_req, auth) => {
  const { orgId } = auth
  try {
    const [mail, contacts, contactsWithEmail, leads, leadsWithEmail, footer, left] = await Promise.all([
      companyMailState(orgId),
      prisma.contact.count({ where: { organizationId: orgId } }),
      prisma.contact.count({ where: { organizationId: orgId, ...HAS_EMAIL } }),
      prisma.lead.count({ where: { organizationId: orgId } }),
      prisma.lead.count({ where: { organizationId: orgId, ...HAS_EMAIL } }),
      letterFooter(orgId),
      prisma.campaign.count({ where: { organizationId: orgId, status: { in: LEFT } } }),
    ])
    const data: FirstStepsData = {
      mail: mail
        ? { state: mail.status === "verified" ? "live" : mail.status, domain: mail.domain, fromEmail: mail.fromEmail }
        : { state: "none", domain: null, fromEmail: null },
      clients: { total: contacts + leads, withEmail: contactsWithEmail + leadsWithEmail },
      signature: footer,
      sentAny: left > 0,
      can: {
        mail: checkPermission(auth.role, "settings", "write"),
        clients: checkPermission(auth.role, "contacts", "write"),
        signature: checkPermission(auth.role, "settings", "write"),
      },
    }
    return NextResponse.json({ success: true, data })
  } catch (e) {
    console.error("[campaigns/first-steps]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

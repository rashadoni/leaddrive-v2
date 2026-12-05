import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import type { CompanyMailStatus } from "./model"

/**
 * The company's verified mail address, as `sendEmail` and the campaign screens read it.
 *
 * Kept apart from the rest of src/lib/company-mail on purpose: `sendEmail` imports it, and the rest
 * (notifications included) imports `sendEmail`.
 */

export interface CompanyMailSender {
  domain: string
  fromEmail: string
  fromName: string
  replyTo: string
}

/** The organization's address when its domain is proven; null otherwise (and on any failure to read). */
export async function verifiedCompanyMail(organizationId: string): Promise<CompanyMailSender | null> {
  if (!organizationId) return null
  try {
    const row = await runWithTenant(organizationId, () =>
      prisma.orgMailDomain.findUnique({
        where: { organizationId },
        select: { status: true, domain: true, fromEmail: true, fromName: true, replyTo: true, providerDomainId: true },
      }),
    )
    if (!row || row.status !== "verified" || !row.providerDomainId) return null
    return { domain: row.domain, fromEmail: row.fromEmail, fromName: row.fromName, replyTo: row.replyTo || row.fromEmail }
  } catch {
    return null
  }
}

/** Where the connection stands, for a screen that only needs to say it. */
export async function companyMailState(organizationId: string): Promise<{ status: CompanyMailStatus; domain: string; fromEmail: string } | null> {
  if (!organizationId) return null
  try {
    const row = await runWithTenant(organizationId, () =>
      prisma.orgMailDomain.findUnique({ where: { organizationId }, select: { status: true, domain: true, fromEmail: true } }),
    )
    if (!row) return null
    const status = (["pending", "verified", "failed"].includes(row.status) ? row.status : "pending") as CompanyMailStatus
    return { status, domain: row.domain, fromEmail: row.fromEmail }
  } catch {
    return null
  }
}

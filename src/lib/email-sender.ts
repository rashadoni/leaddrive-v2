import { prisma } from "@/lib/prisma"
import { companyMailState, verifiedCompanyMail } from "@/lib/company-mail/sender"

/**
 * Where an organization's mail leaves from — the one reading `sendEmail` and
 * the campaign screens share.
 *
 * Until 2026-12-05 nothing asked this before a campaign went out: with no
 * transport at all every letter failed one by one, the campaign showed «sent
 * 0 of N» and the bell said «Campaign sent». Now a campaign without a
 * transport is refused before the first letter (`MAIL_NOT_CONNECTED`), and the
 * campaign wizard shows the same answer on its «From» step.
 *
 * Campaigns leave only from the organization's verified domain (`emailSenderStatus` below). Every other
 * letter goes the way `sendEmail` picks: the verified domain when there is one, else
 * 1. the platform's transactional service (Resend or Postmark) together with
 *    `EMAIL_FROM_ADDRESS` — every organization sends from that one address
 *    under its own name;
 * 2. the organization's own SMTP («Settings → SMTP»);
 * 3. the host's SMTP from the environment (`SMTP_USER`).
 */

export interface SmtpConfig {
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string
  smtpTls: boolean
  fromEmail: string
  fromName: string
}

export async function getSmtpConfig(organizationId?: string): Promise<SmtpConfig | null> {
  // First try DB settings for the organization
  if (organizationId) {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true, name: true },
    })
    const settings = (org?.settings as { smtp?: Partial<SmtpConfig> } | null) || {}
    const smtp = settings.smtp
    if (smtp?.smtpHost && smtp?.smtpUser && smtp?.smtpPass) {
      return {
        smtpHost: smtp.smtpHost,
        smtpPort: smtp.smtpPort || 587,
        smtpUser: smtp.smtpUser,
        smtpPass: smtp.smtpPass,
        smtpTls: smtp.smtpTls !== false,
        fromEmail: smtp.fromEmail || smtp.smtpUser,
        fromName: smtp.fromName || org?.name || "LeadDrive CRM",
      }
    }
  }

  // Fallback to env vars
  if (process.env.SMTP_USER) {
    return {
      smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
      smtpPort: Number(process.env.SMTP_PORT || 587),
      smtpUser: process.env.SMTP_USER,
      smtpPass: process.env.SMTP_PASS || "",
      smtpTls: true,
      fromEmail: process.env.SMTP_FROM || process.env.SMTP_USER,
      fromName: "LeadDrive CRM",
    }
  }

  return null
}

/** The platform's shared sender, when a transactional service and its address are both set. */
export function platformSenderAddress(): string | null {
  const explicitFrom = process.env.EMAIL_FROM_ADDRESS
  const hasTransactionalProvider = !!(process.env.RESEND_API_KEY || process.env.POSTMARK_SERVER_TOKEN)
  return hasTransactionalProvider && explicitFrom ? explicitFrom : null
}

/**
 * Whether a campaign can leave, and from where — what the campaign wizard shows on its «From» step and
 * what the send asks before the first letter.
 *
 * Owner 2026-12-05: «Только своя почта» → «Да, через домен». A campaign leaves only from the
 * organization's verified domain (src/lib/company-mail): not from the platform's shared address, not
 * from an SMTP box. `connection` says how far the domain got when it is not there yet.
 */
export type EmailSenderStatus =
  | { ready: true; via: "domain"; fromName: string; fromEmail: string; replyTo: string }
  | { ready: false; via: null; fromName: string; fromEmail: null; connection: { status: "pending" | "failed"; domain: string; fromEmail: string } | null }

export async function emailSenderStatus(organizationId: string): Promise<EmailSenderStatus> {
  const company = await verifiedCompanyMail(organizationId)
  if (company) return { ready: true, via: "domain", fromName: company.fromName, fromEmail: company.fromEmail, replyTo: company.replyTo }
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } })
  const state = await companyMailState(organizationId)
  const connection = state && state.status !== "verified" ? { status: state.status, domain: state.domain, fromEmail: state.fromEmail } : null
  return { ready: false, via: null, fromName: org?.name || "LeadDrive CRM", fromEmail: null, connection }
}

/** Refusal of a campaign or a test letter that has nothing to leave through. */
export const MAIL_NOT_CONNECTED = {
  code: "MAIL_NOT_CONNECTED",
  error: "The organization's mail is not connected. Connect its domain in Settings → Company mail; nothing was sent.",
} as const

import { prisma } from "@/lib/prisma"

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
 * The order is `sendEmail`'s:
 * 1. the platform's transactional service (Resend or Postmark) together with
 *    `EMAIL_FROM_ADDRESS` — every organization sends from that one address
 *    under its own name;
 * 2. the organization's own SMTP («Settings → SMTP»);
 * 3. the host's SMTP from the environment (`SMTP_USER`).
 * None of them — mail cannot leave.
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

export type EmailSenderStatus =
  | { ready: true; via: "platform" | "own" | "host"; fromName: string; fromEmail: string }
  | { ready: false; via: null; fromName: string; fromEmail: null }

export async function emailSenderStatus(organizationId: string): Promise<EmailSenderStatus> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } })
  const orgName = org?.name || "LeadDrive CRM"
  const platform = platformSenderAddress()
  if (platform) return { ready: true, via: "platform", fromName: orgName, fromEmail: platform }
  const smtp = (org?.settings as { smtp?: Partial<SmtpConfig> } | null)?.smtp
  if (smtp?.smtpHost && smtp?.smtpUser && smtp?.smtpPass) {
    return { ready: true, via: "own", fromName: smtp.fromName || orgName, fromEmail: smtp.fromEmail || smtp.smtpUser }
  }
  if (process.env.SMTP_USER) {
    return { ready: true, via: "host", fromName: "LeadDrive CRM", fromEmail: process.env.SMTP_FROM || process.env.SMTP_USER }
  }
  return { ready: false, via: null, fromName: orgName, fromEmail: null }
}

/** Refusal of a campaign or a test letter that has nothing to leave through. */
export const MAIL_NOT_CONNECTED = {
  code: "MAIL_NOT_CONNECTED",
  error: "The organization's mail is not connected. Connect it in Settings → SMTP; nothing was sent.",
} as const

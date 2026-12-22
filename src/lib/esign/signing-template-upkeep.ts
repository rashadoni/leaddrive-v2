import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { ensureSigningTemplates, type HeldSigningTemplate } from "@/lib/esign/signing-templates"
import { signingSender } from "@/lib/esign/whatsapp-delivery"
import {
  WHATSAPP_NUMBER_NOTIFICATION_ENTITY,
  signingTemplateNotificationText,
  type SigningTemplateEvent,
  type SigningTemplateKind,
} from "@/lib/whatsapp-number-notice"

/**
 * The hourly look at the signing templates of the number LeadDrive writes from (lib/esign/signing-templates):
 * what is missing is submitted, and the administrators of the sender's organization hear what Meta decided —
 * once when a template is approved in its first language (from then on the link goes in WhatsApp), and once
 * for each language Meta refused. Without that nobody would know whether the request went anywhere: the
 * templates this replaces were «to be created in WhatsApp Manager» for three weeks and nobody noticed they
 * were not.
 *
 * Runs inside the RLS bypass of the scheduled route. Null — there is no sender on this host, or Meta did not
 * answer what it holds.
 */
export type SigningTemplateUpkeepRun = { submitted: number; held: number; told: number }

type Fetch = typeof fetch

/** What the held templates amount to for a reader: each notice with the key it is said once under. */
export function signingTemplateNotices(held: HeldSigningTemplate[]): Array<{ event: SigningTemplateEvent; kind: SigningTemplateKind; language: string; key: string }> {
  const notices: ReturnType<typeof signingTemplateNotices> = []
  for (const kind of ["invitation", "copy"] as const) {
    const mine = held.filter((template) => template.kind === kind)
    // One approved language is enough for a message to go: the send tries the signer's language, then the others.
    const approved = mine.find((template) => template.status === "APPROVED")
    if (approved) notices.push({ event: "approved", kind, language: approved.language, key: `${kind}:approved` })
    for (const refused of mine.filter((template) => template.status === "REJECTED")) {
      notices.push({ event: "rejected", kind, language: refused.language, key: `${kind}:${refused.language}:rejected` })
    }
  }
  return notices
}

export async function runSigningTemplateUpkeep(
  now: Date = new Date(),
  deps: { fetch?: Fetch; env?: Record<string, string | undefined> } = {},
): Promise<SigningTemplateUpkeepRun | null> {
  const sender = await signingSender(deps.env ?? process.env)
  if (!sender) return null
  const upkeep = await ensureSigningTemplates(sender, { fetch: deps.fetch, now: now.getTime(), env: deps.env })
  if (!upkeep) return null

  const notices = signingTemplateNotices(upkeep.held)
  let told = 0
  if (notices.length) {
    const admins: { id: string; preferredLanguage: string | null }[] = await prisma.user.findMany({
      where: { organizationId: sender.organizationId, isActive: true, role: { in: ["admin", "superadmin"] } },
      orderBy: { id: "asc" },
      select: { id: true, preferredLanguage: true },
    })
    for (const notice of notices) {
      for (const admin of admins) {
        const words = signingTemplateNotificationText(admin.preferredLanguage, notice.event, { kind: notice.kind, language: notice.language })
        const written = await createNotification({
          organizationId: sender.organizationId,
          userId: admin.id,
          type: notice.event === "approved" ? "success" : "warning",
          title: words.title,
          message: words.message,
          entityType: WHATSAPP_NUMBER_NOTIFICATION_ENTITY,
          entityId: sender.id,
          email: true,
          // Said once for good: the same decision is read again every hour.
          idempotencyKey: `whatsapp-signing-template:${sender.id}:${notice.key}`,
        })
        if (written) told += 1
      }
    }
  }
  return { submitted: upkeep.submitted.length, held: upkeep.held.length, told }
}

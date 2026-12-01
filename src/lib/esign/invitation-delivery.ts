/**
 * Getting the signing link to the signers and writing down how it went.
 *
 * One function for every place that hands out a link — the first sending of a
 * contract or of its price protocol and act, the scheduled reminder, «Напомнить»
 * on the card and a corrected number — so a signer is reached the same way
 * each time: WhatsApp when a number is known, e-mail when an address is.
 *
 * Both are best effort and neither stops the other; what happened is kept on
 * the signer row, and the card shows it instead of the old window of long
 * links («доставка по e-mail не гарантируется»).
 *
 * Runs inside the caller's database scope: the tenant's for a route, the
 * bypass for the cron.
 */
import { prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { signingEmail } from "@/lib/contract-lifecycle/notification-text"
import type { Locale } from "@/i18n/routing"
import type { WhatsAppConfig } from "@/lib/whatsapp"
import { sendSigningInvitation, signingSender, type WhatsAppDelivery } from "@/lib/esign/whatsapp-delivery"

export interface InvitedSigner {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  /** The raw signing token: the link ends with it. */
  token: string
}

export interface SignerDelivery {
  signerId: string
  /** null — the signer has no number. */
  whatsapp: "sent" | "failed" | "unavailable" | null
  whatsappError: string | null
  /** null — the signer has no address. */
  email: "sent" | "failed" | null
}

/** `31.12.2026` — the last day a link works, as the invitation prints it. */
export function linkLastDay(expiresAt: Date | null, now: Date = new Date()): string {
  const day = expiresAt ?? new Date(now.getTime() + 30 * 86_400_000)
  return day.toISOString().slice(0, 10).split("-").reverse().join(".")
}

export async function deliverSigningInvitations(
  input: {
    organizationId: string
    /** The company the signer hears from. */
    organizationName: string
    locale: Locale
    /** What is to be signed: the envelope's subject. */
    subject: string
    message: string | null
    expiresAt: Date | null
    baseUrl: string
    kind: "invitation" | "reminder"
    signers: InvitedSigner[]
  },
  deps: {
    /** `undefined` resolves the host's sender; `null` means there is none. */
    sender?: WhatsAppConfig | null
    fetch?: typeof fetch
    now?: () => Date
  } = {},
): Promise<SignerDelivery[]> {
  const now = deps.now ?? (() => new Date())
  const withNumber = input.signers.some((signer) => signer.phone)
  const sender = deps.sender !== undefined ? deps.sender : withNumber ? await signingSender().catch(() => null) : null
  const results: SignerDelivery[] = []

  for (const signer of input.signers) {
    const result: SignerDelivery = { signerId: signer.id, whatsapp: null, whatsappError: null, email: null }
    const data: Record<string, unknown> = {}

    if (signer.phone) {
      let delivery: WhatsAppDelivery
      if (!sender) {
        delivery = { status: "unavailable", reason: "no_sender" }
      } else {
        delivery = await sendSigningInvitation(
          sender,
          {
            to: signer.phone,
            company: input.organizationName,
            document: input.subject,
            validUntil: linkLastDay(input.expiresAt, now()),
            token: signer.token,
            language: input.locale,
          },
          { fetch: deps.fetch },
        ).catch(() => ({ status: "failed", reason: "network" }) as WhatsAppDelivery)
      }
      result.whatsapp = delivery.status
      result.whatsappError = delivery.status === "sent" ? null : delivery.reason
      data.whatsappStatus = delivery.status
      data.whatsappStatusAt = now()
      data.whatsappMessageId = delivery.status === "sent" ? delivery.messageId : null
      data.whatsappError = delivery.status === "sent" ? null : delivery.reason
    }

    if (signer.email) {
      try {
        const email = signingEmail(input.locale, {
          kind: input.kind,
          fullName: signer.fullName,
          subject: input.subject,
          message: input.message,
          signingLink: `${input.baseUrl}/sign/${signer.token}`,
        })
        await sendEmail({ to: signer.email, subject: email.subject, html: email.html, organizationId: input.organizationId, transactional: true })
        result.email = "sent"
        data.emailSentAt = now()
      } catch (error) {
        result.email = "failed"
        console.error("[esign] invitation e-mail failed (non-fatal):", error instanceof Error ? error.name : typeof error)
      }
    }

    if (Object.keys(data).length > 0) {
      try {
        await prisma.esignSigner.updateMany({ where: { id: signer.id, organizationId: input.organizationId }, data })
      } catch (error) {
        console.error("[esign] delivery not recorded:", error instanceof Error ? error.name : typeof error)
      }
    }
    results.push(result)
  }
  return results
}

/**
 * What WhatsApp later says about an invitation — delivered, read, or refused
 * (a number that is not on WhatsApp is refused only here, after the send was
 * accepted). The webhook knows the message id and nothing about the tenant, so
 * the row is found by that id alone; the caller has already checked that the
 * status came for the signing sender's own number.
 */
export async function recordSigningMessageStatus(
  db: Pick<typeof prisma, "esignSigner">,
  messageId: string,
  status: "sent" | "delivered" | "read" | "failed",
  errorCode: number | string | null | undefined,
  now: Date = new Date(),
): Promise<number> {
  if (!messageId) return 0
  // A late «delivered» never overwrites «read», and nothing overwrites «failed».
  const earlier: Record<typeof status, string[]> = {
    sent: [],
    delivered: ["sent"],
    read: ["sent", "delivered"],
    failed: ["sent", "delivered"],
  }
  if (earlier[status].length === 0) return 0
  const updated = await db.esignSigner.updateMany({
    where: { whatsappMessageId: messageId, whatsappStatus: { in: earlier[status] } },
    data: {
      whatsappStatus: status,
      whatsappStatusAt: now,
      whatsappError: status === "failed" ? (errorCode ? `meta_${errorCode}` : "failed") : null,
    },
  })
  return updated.count
}

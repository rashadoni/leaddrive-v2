/**
 * A conversation somebody is having from their phone is not the AI's to continue.
 *
 * On a number that also lives in the WhatsApp Business app the company may let the AI answer by
 * itself (`replyHold: "never"`, the switch on «AI agent»; owner 2026-12-23: «Да, сделай»). The people
 * keep the phone, though, and a person who agreed a price at ten in the morning is owed the
 * customer's «razıyam» at six in the evening: an AI that answers it knows nothing of what was agreed.
 * In the CRM a person takes a conversation by its assignee or by «AI rejimi»; in the app there is
 * nothing to press, so what they wrote is the sign — it arrives as an outbound row marked
 * `business_app` (lib/inbox/whatsapp-app-echo).
 *
 * For a day after a person's last message from the app every automatic sender leaves that one
 * conversation to them. The rest of the number's customers are answered as usual.
 *
 * Asked by the webhook before anything answers and by the backlog sweep (lib/social/ai-autoreply). A
 * read that failed counts as «a person answers»: silence can be put right, a robot talking over a
 * colleague cannot.
 */
import { prisma } from "@/lib/prisma"
import { PERSON_ON_PHONE_HOURS } from "@/lib/inbox/person-on-phone-hours"
import { answersBesideApp } from "@/lib/inbox/whatsapp-reply-hold"
import { BUSINESS_APP_SOURCE } from "@/lib/inbox/whatsapp-app-echo"

export async function personAnswersFromPhone(params: {
  organizationId: string
  conversationId: string | null | undefined
  /** The number's own settings: only a number in the app whose AI was switched on is asked about. */
  settings: unknown
  now?: Date
}): Promise<boolean> {
  if (answersBesideApp(params.settings) !== true) return false
  if (!params.conversationId) return true
  const now = params.now ?? new Date()
  try {
    const written = await prisma.channelMessage.findFirst({
      where: {
        organizationId: params.organizationId,
        conversationId: params.conversationId,
        direction: "outbound",
        createdAt: { gt: new Date(now.getTime() - PERSON_ON_PHONE_HOURS * 60 * 60 * 1000) },
        metadata: { path: ["source"], equals: BUSINESS_APP_SOURCE },
      },
      select: { id: true },
    })
    return written !== null
  } catch (error) {
    console.error("[whatsapp] could not tell whether a person answers from the phone:", error instanceof Error ? error.name : typeof error)
    return true
  }
}

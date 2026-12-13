/**
 * What the organization's own people hear about a document sent from
 * «İmzalar»: your turn to sign, everybody signed, somebody refused, a code
 * that could not be delivered. The signer outside the CRM gets a link instead
 * (src/lib/esign/invitation-delivery.ts).
 *
 * Best effort: a notice never decides a signature.
 */
import { createNotification } from "@/lib/notifications"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"
import { signingNoticeRecipients } from "@/lib/esign/notice-recipients"
import type { Locale } from "@/i18n/routing"

type SignNotice = "your_turn" | "completed" | "declined" | "undelivered"

const TEXT: Record<Locale, Record<SignNotice, (document: string, person: string) => { title: string; message: string }>> = {
  az: {
    your_turn: (d) => ({ title: `İmzanızı gözləyir: ${d}`, message: "Sənədi açın və imzalayın." }),
    completed: (d) => ({ title: `İmzalandı: ${d}`, message: "Hamı imzaladı. Hazır PDF sənədin kartındadır." }),
    declined: (d, p) => ({ title: `İmtina edildi: ${d}`, message: `${p} sənədi imzalamaqdan imtina etdi.` }),
    undelivered: (d, p) => ({ title: `Kod çatmadı: ${d}`, message: `${p} üçün təsdiq kodu WhatsApp-a göndərilmədi. Nömrəni yoxlayın.` }),
  },
  ru: {
    your_turn: (d) => ({ title: `Ждёт вашей подписи: ${d}`, message: "Откройте документ и подпишите." }),
    completed: (d) => ({ title: `Подписано: ${d}`, message: "Подписали все. Готовый PDF — в карточке документа." }),
    declined: (d, p) => ({ title: `Отказ: ${d}`, message: `Отказ подписать: ${p}.` }),
    undelivered: (d, p) => ({ title: `Код не доставлен: ${d}`, message: `Код подтверждения в WhatsApp не ушёл (${p}). Проверьте номер.` }),
  },
  en: {
    your_turn: (d) => ({ title: `Waiting for your signature: ${d}`, message: "Open the document and sign it." }),
    completed: (d) => ({ title: `Signed: ${d}`, message: "Everybody has signed. The finished PDF is on the document's page." }),
    declined: (d, p) => ({ title: `Declined: ${d}`, message: `${p} declined to sign the document.` }),
    undelivered: (d, p) => ({ title: `Code not delivered: ${d}`, message: `The confirmation code for ${p} could not be sent to WhatsApp. Check the number.` }),
  },
}

export function signNoticeText(locale: Locale, kind: SignNotice, document: string, person = "—") {
  return (TEXT[locale] ?? TEXT.az)[kind](document, person)
}

async function tell(
  orgId: string,
  userIds: string[],
  kind: SignNotice,
  document: { id: string; title: string },
  person?: string,
  idempotencyKey?: string,
): Promise<void> {
  const localeOf = await recipientLocales(orgId, userIds)
  await Promise.allSettled(
    userIds.map((userId) => {
      const notice = signNoticeText(localeOf(userId), kind, document.title, person)
      return createNotification({
        organizationId: orgId,
        userId,
        type: kind === "completed" ? "success" : kind === "your_turn" ? "info" : "warning",
        title: notice.title,
        message: notice.message,
        entityType: "sign_document",
        entityId: document.id,
        kind: `signature.${kind}`,
        push: true,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      })
    }),
  )
}

/** To the sender while that person works here, otherwise to administrators and managers. */
export async function notifySignSender(
  orgId: string,
  kind: Exclude<SignNotice, "your_turn">,
  document: { id: string; title: string; createdBy: string | null },
  person?: string,
  idempotencyKey?: string,
): Promise<void> {
  try {
    await tell(orgId, await signingNoticeRecipients(orgId, document.createdBy), kind, document, person, idempotencyKey)
  } catch (error) {
    console.error("[sign-docs] notice not written:", error instanceof Error ? error.name : typeof error)
  }
}

/** To the colleague whose turn it is. */
export async function notifySignTurn(orgId: string, userId: string, document: { id: string; title: string }): Promise<void> {
  try {
    await tell(orgId, [userId], "your_turn", document)
  } catch (error) {
    console.error("[sign-docs] notice not written:", error instanceof Error ? error.name : typeof error)
  }
}

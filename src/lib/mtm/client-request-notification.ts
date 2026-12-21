import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What the people who decide are told when an agent asks to change a doctor
 * (workplace, details, classes, a duplicate) or to add a new client place.
 *
 * Until 2026-12-20 these two told only the agent's direct manager, in English,
 * in the field app alone («Contact change needs review»), while a new doctor and
 * a place on the map rang the CRM bell of everyone who decides. The owner:
 * «когда агенты посылают запрос про нового клиента либо изменение по клиенту —
 * чтоб я мог выбирать, какой роли приходило» — now all four go to the roles the
 * company ticks (agent-request-notify-roles.ts), in their own language.
 *
 * Pure: the bell, the sender and the phone push read it.
 */

/** A change to a doctor; the row's `entityId` is the doctor, whose card holds the request. */
export const MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY = "mtm_contact_change_request"
export const MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_KIND = "mtm.contactChangeRequest.submitted"
export function contactChangeRequestNotificationUrl(contactId: string | null | undefined): string {
  return contactId ? `/mtm/contacts/${encodeURIComponent(contactId)}` : "/mtm/contacts"
}

/** A new client place; decided in «Routes → Approvals». */
export const MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY = "mtm_customer_create_request"
export const MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_KIND = "mtm.customerCreateRequest.submitted"
export const MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_URL = "/mtm/routes?view=approvals"

export type ContactChangeKind = "CONTACT_UPDATE" | "WORKPLACE_UPSERT" | "WORKPLACE_END" | "DUPLICATE_REPORT" | "DICTIONARY_ASSIGNMENTS"

const WHAT: Record<Locale, Record<ContactChangeKind, string>> = {
  az: {
    CONTACT_UPDATE: "məlumatları dəyişmək",
    WORKPLACE_UPSERT: "iş yerini dəyişmək",
    WORKPLACE_END: "iş yerini bitirmək",
    DUPLICATE_REPORT: "təkrar kart olduğunu bildirir",
    DICTIONARY_ASSIGNMENTS: "kateqoriyalarını dəyişmək",
  },
  ru: {
    CONTACT_UPDATE: "изменить данные",
    WORKPLACE_UPSERT: "сменить место работы",
    WORKPLACE_END: "закрыть место работы",
    DUPLICATE_REPORT: "сообщает о дубле карточки",
    DICTIONARY_ASSIGNMENTS: "изменить категории",
  },
  en: {
    CONTACT_UPDATE: "change the details",
    WORKPLACE_UPSERT: "change the workplace",
    WORKPLACE_END: "end a workplace",
    DUPLICATE_REPORT: "reports a duplicate card",
    DICTIONARY_ASSIGNMENTS: "change the categories",
  },
}

const TEXT: Record<Locale, {
  changeTitle: string
  change: (agent: string, doctor: string, what: string) => string
  placeTitle: string
  place: (agent: string, place: string) => string
}> = {
  az: {
    changeTitle: "Həkim üzrə dəyişiklik: agent qərar gözləyir",
    change: (agent, doctor, what) => `${agent} — «${doctor}»: ${what}. Yoxlayın və təsdiq edin və ya rədd edin.`,
    placeTitle: "Yeni müştəri yeri: agent əlavə etməyi xahiş edir",
    place: (agent, place) => `${agent} «${place}» yerini əlavə etməyi xahiş edir. Qərar — «Marşrutlar → Təsdiqlər».`,
  },
  ru: {
    changeTitle: "Изменение по врачу: агент ждёт решения",
    change: (agent, doctor, what) => `${agent} — «${doctor}»: ${what}. Проверьте и одобрите или отклоните.`,
    placeTitle: "Новое место клиента: агент просит добавить",
    place: (agent, place) => `${agent} просит добавить «${place}». Решение — «Маршруты → Согласования».`,
  },
  en: {
    changeTitle: "Change to a doctor: an agent is waiting for a decision",
    change: (agent, doctor, what) => `${agent} — «${doctor}»: ${what}. Check it and approve or reject.`,
    placeTitle: "New client place: an agent asks to add one",
    place: (agent, place) => `${agent} asks to add «${place}». Decide in «Routes → Approvals».`,
  },
}

export function clientRequestNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

export type ClientRequestNotice =
  | { kind: "contactChange"; agentName: string; doctorName: string; change: ContactChangeKind }
  | { kind: "customerCreate"; agentName: string; placeName: string }

/** The text of one recipient's notification, in that recipient's language. */
export function clientRequestNotificationText(
  preferredLanguage: string | null | undefined,
  notice: ClientRequestNotice,
): { title: string; message: string } {
  const locale = clientRequestNotificationLocale(preferredLanguage)
  const text = TEXT[locale]
  const agent = notice.agentName.trim() || "—"
  if (notice.kind === "contactChange") {
    const what = WHAT[locale][notice.change] ?? WHAT[locale].CONTACT_UPDATE
    return { title: text.changeTitle, message: text.change(agent, notice.doctorName.trim() || "—", what) }
  }
  return { title: text.placeTitle, message: text.place(agent, notice.placeName.trim() || "—") }
}

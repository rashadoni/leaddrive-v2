import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * «Yeni həkim»: what the people who decide are told the moment an agent asks
 * for a new doctor to be added.
 *
 * The owner, 2026-10-20: «запросы на нового врача от агента не могу найти,
 * куда пришло». The request had waited twelve days: it was saved and showed in
 * the manager's «Təsdiqlər» and above «Müştərilər», but nobody was told it had
 * come.
 *
 * Pure: the bell (a client component), the sender and the phone push read it.
 */

/** `Notification.entityType` of the row; mapped to the MTM module in the notification taxonomy. */
export const MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY = "mtm_contact_create_request"
export const MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_KIND = "mtm.contactCreateRequest.submitted"
/** The queue the request is decided in: «Sorğular», its doctors (2026-12-29; was the top of the clients page). */
export const MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL = "/mtm/requests?kind=doctor"

// Since 2026-12-29 the doctor works from the moment he is asked for: the manager checks him, he no longer lets him in.
const TEXT: Record<Locale, { title: string; message: (agent: string, doctor: string, clinic: string) => string }> = {
  ru: {
    title: "Новый врач от агента — проверьте",
    message: (agent, doctor, clinic) => `${agent} добавил врача «${doctor}»${clinic ? ` (${clinic})` : ""}. Агент уже может к нему ходить; проверьте и подтвердите или отклоните.`,
  },
  en: {
    title: "A new doctor from an agent — check him",
    message: (agent, doctor, clinic) => `${agent} added the doctor «${doctor}»${clinic ? ` (${clinic})` : ""}. The agent can visit him already; check and approve or reject.`,
  },
  az: {
    title: "Agentdən yeni həkim — yoxlayın",
    message: (agent, doctor, clinic) => `${agent} «${doctor}» həkimini${clinic ? ` (${clinic})` : ""} əlavə etdi. Agent ona artıq vizit edə bilir; yoxlayın və təsdiq edin və ya rədd edin.`,
  },
}

const WAITING: Record<Locale, { title: string; message: (count: number, days: number) => string }> = {
  ru: {
    title: "Заявки на врачей ждут",
    message: (count, days) => `${count} ${count === 1 ? "заявка ждёт" : "заявки ждут"} больше двух дней, самая старая — ${days} дн. Агенты уже ходят к этим врачам.`,
  },
  en: {
    title: "Doctor requests are waiting",
    message: (count, days) => `${count} ${count === 1 ? "request has" : "requests have"} waited over two days, the oldest ${days} days. Agents visit these doctors already.`,
  },
  az: {
    title: "Həkim sorğuları gözləyir",
    message: (count, days) => `${count} sorğu iki gündən çoxdur gözləyir, ən köhnəsi ${days} gündür. Agentlər bu həkimlərə artıq vizit edir.`,
  },
}

/** Once a day, to whoever may decide: how many waited over two days, and how long the oldest. */
export function waitingDoctorRequestsText(preferredLanguage: string | null | undefined, count: number, oldestDays: number) {
  const text = WAITING[contactCreateRequestNotificationLocale(preferredLanguage)]
  return { title: text.title, message: text.message(count, oldestDays) }
}

export function contactCreateRequestNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

/** The text of one recipient's notification, in that recipient's language. */
export function contactCreateRequestNotificationText(
  preferredLanguage: string | null | undefined,
  input: { agentName: string; doctorName: string; clinicName: string },
): { title: string; message: string } {
  const text = TEXT[contactCreateRequestNotificationLocale(preferredLanguage)]
  const agent = input.agentName.trim() || "—"
  const doctor = input.doctorName.trim() || "—"
  return { title: text.title, message: text.message(agent, doctor, input.clinicName.trim()) }
}

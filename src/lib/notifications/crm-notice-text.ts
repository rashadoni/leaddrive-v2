import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What the bell (and its push and letter) says about the CRM's own events: a lead, a deal, a ticket, a conversation
 * that needs a person. Until 2026-12-13 these were Russian for every organization — «Новый контакт» popped over an
 * Azerbaijani screen while a video guide was being recorded.
 *
 * Only the words live here. Which of the three languages a notice goes out in is decided by `notify-in-language.ts`:
 * the person's own, else the organization's. A new notice of the CRM is a function here, never a fixed string at the
 * place that sends it. The words for a task, a contract, a quote and an order are in files of their own.
 */

export type NoticeWords = { title: string; message: string }
export type NoticeText = (locale: Locale) => NoticeWords

const say = (texts: Record<Locale, NoticeWords>): NoticeText => (locale) => texts[locale] ?? texts[defaultLocale]

/**
 * The titles one notice has, in every language. A bell row carries no kind, so whoever has to find a notice again
 * («has the team been told within the hour?») looks for its title — and colleagues may have got it in different ones.
 */
export const titlesInEveryLanguage = (text: NoticeText): string[] => locales.map((locale) => text(locale).title)

const inBrackets = (value: string | null | undefined) => (value ? ` (${value})` : "")

// ── Leads ──────────────────────────────────────────────────────────────────

export function newLeadNotice(lead: { name: string; company?: string | null; source?: string | null }): NoticeText {
  const who = `«${lead.name}»${inBrackets(lead.company)}`
  return say({
    az: { title: "Yeni lid", message: `Lid yaradıldı: ${who}${lead.source ? `, mənbə: ${lead.source}` : ""}` },
    ru: { title: "Новый лид", message: `Создан лид ${who}${lead.source ? ` из ${lead.source}` : ""}` },
    en: { title: "New lead", message: `Lead created: ${who}${lead.source ? `, source: ${lead.source}` : ""}` },
  })
}

export function leadAssignedNotice(lead: { name: string; company?: string | null }): NoticeText {
  const message = `«${lead.name}»${inBrackets(lead.company)}`
  return say({
    az: { title: "Sizə lid təyin olundu", message },
    ru: { title: "Вам назначен лид", message },
    en: { title: "A lead was assigned to you", message },
  })
}

const LEAD_CONVERTED: Record<Locale, string> = { az: "Lid çevrildi!", ru: "Лид конвертирован!", en: "Lead converted!" }

export function leadConvertedNotice(input: { lead: string; deal: string }): NoticeText {
  return say({
    az: { title: LEAD_CONVERTED.az, message: `«${input.lead}» lidi «${input.deal}» sövdələşməsinə çevrildi` },
    ru: { title: LEAD_CONVERTED.ru, message: `Лид «${input.lead}» преобразован в сделку «${input.deal}»` },
    en: { title: LEAD_CONVERTED.en, message: `Lead «${input.lead}» became the deal «${input.deal}»` },
  })
}

/** The words the leads screen uses (`messages/*.json`, leads.status*); a status it does not know is shown as stored. */
const LEAD_STATUS: Record<string, Record<Locale, string>> = {
  new: { az: "Yeni", ru: "Новый", en: "New" },
  contacted: { az: "Əlaqə quruldu", ru: "Связались", en: "Contacted" },
  qualified: { az: "Kvalifikasiya edildi", ru: "Квалифицирован", en: "Qualified" },
  converted: { az: "Çevrildi", ru: "Конвертирован", en: "Converted" },
  lost: { az: "İtirildi", ru: "Потерян", en: "Lost" },
}

export function leadStatusNotice(lead: { name: string; status: string }): NoticeText {
  const status = (locale: Locale) => LEAD_STATUS[lead.status]?.[locale] ?? lead.status
  const title = (locale: Locale, changed: string) => (lead.status === "converted" ? LEAD_CONVERTED[locale] : changed)
  return say({
    az: { title: title("az", "Lid statusu dəyişdi"), message: `«${lead.name}» lidi: status → ${status("az")}` },
    ru: { title: title("ru", "Смена статуса лида"), message: `Лид «${lead.name}»: статус → ${status("ru")}` },
    en: { title: title("en", "Lead status changed"), message: `Lead «${lead.name}»: status → ${status("en")}` },
  })
}

// ── Deals ──────────────────────────────────────────────────────────────────

export function newDealNotice(deal: { name: string; value: number; currency: string | null }): NoticeText {
  const sum = deal.value ? `${deal.value} ${deal.currency ?? ""}`.trim() : null
  return say({
    az: { title: "Yeni sövdələşmə", message: `Sövdələşmə yaradıldı: «${deal.name}»${sum ? `, məbləğ: ${sum}` : ""}` },
    ru: { title: "Новая сделка", message: `Создана сделка «${deal.name}»${sum ? ` на ${sum}` : ""}` },
    en: { title: "New deal", message: `Deal created: «${deal.name}»${sum ? `, amount: ${sum}` : ""}` },
  })
}

/** Stages are the organization's own names, so they are said as they are. */
export function dealStageNotice(deal: { name: string; from: string | null | undefined; to: string; outcome: "won" | "lost" | null }): NoticeText {
  const titles = {
    won: { az: "Sövdələşmə qazanıldı!", ru: "Сделка выиграна!", en: "Deal won!" },
    lost: { az: "Sövdələşmə itirildi", ru: "Сделка проиграна", en: "Deal lost" },
    moved: { az: "Sövdələşmə mərhələsi dəyişdi", ru: "Смена стадии сделки", en: "Deal stage changed" },
  }[deal.outcome ?? "moved"]
  const move = `${deal.from ?? "—"} → ${deal.to}`
  return say({
    az: { title: titles.az, message: `«${deal.name}» sövdələşməsi: ${move}` },
    ru: { title: titles.ru, message: `Сделка «${deal.name}»: ${move}` },
    en: { title: titles.en, message: `Deal «${deal.name}»: ${move}` },
  })
}

export function cashbackDueNotice(input: { deal: string; contact: string | null | undefined; type: string | null; value: number | null }): NoticeText {
  const percent = input.type === "percent"
  return say({
    az: {
      title: "💰 Ödəniləcək keşbek",
      message: `«${input.deal}» sövdələşməsi qazanıldı — keşbek ödəyin: ${input.contact || "kontakt"}, ${percent ? `sövdələşmə məbləğinin ${input.value} faizi` : `$${input.value}`}`,
    },
    ru: {
      title: "💰 Кэшбек к выплате",
      message: `Сделка «${input.deal}» выиграна — выплатить кэшбек ${percent ? `${input.value}% от суммы сделки` : `$${input.value}`} контакту ${input.contact || "Контакт"}`,
    },
    en: {
      title: "💰 Cashback to pay",
      message: `Deal «${input.deal}» is won — pay the cashback: ${input.contact || "the contact"}, ${percent ? `${input.value}% of the deal amount` : `$${input.value}`}`,
    },
  })
}

// ── Tickets and complaints ─────────────────────────────────────────────────

export function newTicketNotice(ticket: { number: string; subject: string; critical: boolean }): NoticeText {
  return say({
    az: { title: `Yeni bilet ${ticket.number}`, message: `${ticket.subject}${ticket.critical ? " (KRİTİK)" : ""}` },
    ru: { title: `Новый тикет ${ticket.number}`, message: `${ticket.subject}${ticket.critical ? " (КРИТИЧЕСКИЙ)" : ""}` },
    en: { title: `New ticket ${ticket.number}`, message: `${ticket.subject}${ticket.critical ? " (CRITICAL)" : ""}` },
  })
}

export function newComplaintNotice(ticket: { number?: string | null; subject?: string | null }): NoticeText {
  const number = ticket.number ? ` ${ticket.number}` : ""
  return say({
    az: { title: `Yeni şikayət${number}`, message: ticket.subject || "Müştəridən şikayət" },
    ru: { title: `Новая жалоба${number}`, message: ticket.subject || "Жалоба от клиента" },
    en: { title: `New complaint${number}`, message: ticket.subject || "A complaint from a customer" },
  })
}

// ── Conversations ──────────────────────────────────────────────────────────

/** The AI stopped and a person has to answer. */
export function botHandedOverNotice(input: { platform: string }): NoticeText {
  return say({
    az: { title: "Bot dialoqu operatora ötürdü", message: `AI köməkçi dialoqu (${input.platform}) operatora ötürdü — insanın cavabı lazımdır` },
    ru: { title: "Бот эскалировал диалог", message: `AI-ассистент передал диалог (${input.platform}) оператору — нужен ответ человека` },
    en: { title: "The bot handed a conversation over", message: `The AI assistant handed the conversation (${input.platform}) to an operator — a person has to answer` },
  })
}

export function escalationKeywordNotice(input: { contact: string; keyword: string; platform: string }): NoticeText {
  return say({
    az: { title: "Dialoqa operator lazımdır", message: `Müştəri ${input.contact} «${input.keyword}» açar sözünü yazdı (${input.platform}) — insanın cavabı lazımdır` },
    ru: { title: "Диалог требует оператора", message: `Клиент ${input.contact} написал ключевое слово «${input.keyword}» (${input.platform}) — нужен ответ человека` },
    en: { title: "A conversation needs an operator", message: `Customer ${input.contact} wrote the keyword «${input.keyword}» (${input.platform}) — a person has to answer` },
  })
}

export function conversationHandedToYouNotice(input: { rule: string; channel: string }): NoticeText {
  return say({
    az: { title: "Yazışma sizə ötürüldü", message: `Bot müştəriyə «${input.rule}» qaydası ilə cavab verdi (${input.channel}) və yazışmanı sizə ötürdü` },
    ru: { title: "Вам передана переписка", message: `Бот ответил клиенту по правилу «${input.rule}» (${input.channel}) и передал переписку вам` },
    en: { title: "A conversation was handed to you", message: `The bot answered the customer by the rule «${input.rule}» (${input.channel}) and handed the conversation to you` },
  })
}

export function aiDraftReadyNotice(input: { channel: string }): NoticeText {
  return say({
    az: { title: "AI cavab qaralaması hazırladı", message: `AI cavabının qaralaması (${input.channel}) yoxlama gözləyir — göndərmək və ya dəyişmək üçün dialoqu açın` },
    ru: { title: "AI подготовил черновик ответа", message: `Черновик AI-ответа (${input.channel}) ждёт проверки — откройте диалог, чтобы отправить или изменить` },
    en: { title: "AI has drafted a reply", message: `The AI reply draft (${input.channel}) is waiting for a check — open the conversation to send or change it` },
  })
}

const AI_DRAFT_TITLES = new Set(titlesInEveryLanguage(aiDraftReadyNotice({ channel: "" })))

/** The employees' bot recognises a waiting draft by its title (telegram-staff/notify). */
export const isAiDraftNoticeTitle = (title: string): boolean => AI_DRAFT_TITLES.has(title)

/** A channel stopped carrying our replies; the provider's own error is said word for word. */
export function deliveryBreakdownNotice(input: { platform: string; failures: number; contact: string; providerError?: string | null }): NoticeText {
  const error = (label: string) => (input.providerError ? ` ${label}: ${input.providerError}` : "")
  return say({
    az: { title: "Cavablar müştəriyə çatmır", message: `${input.platform}: ${input.contact} adlı müştəriyə ardıcıl ${input.failures} cavab çatdırılmadı. Bu dialoqda avtomatik cavablar dayandırılıb.${error("Kanalın xətası")}` },
    ru: { title: "Ответы не доходят до клиента", message: `${input.platform}: ${input.failures} ответа подряд не доставлены клиенту ${input.contact}. Автоответы в этом диалоге остановлены.${error("Ошибка канала")}` },
    en: { title: "Replies do not reach the customer", message: `${input.platform}: ${input.failures} replies in a row were not delivered to ${input.contact}. Auto-replies in this conversation are stopped.${error("Channel error")}` },
  })
}

// ── Monitoring ─────────────────────────────────────────────────────────────

export function coverageBreakageNotice(input: { sources: number; sample: string }): NoticeText {
  return say({
    az: { title: "Monitorinq: məlumat toplanmır", message: `${input.sources} mənbədə toplama problemi var (${input.sample}). Təfərrüatlar — AI xəbərdarlıqlarında.` },
    ru: { title: "Мониторинг: сбой сбора", message: `${input.sources} источник(ов) с проблемами сбора (${input.sample}). Детали — в AI-алертах.` },
    en: { title: "Monitoring: collection is failing", message: `${input.sources} source(s) with collection problems (${input.sample}). Details are in the AI alerts.` },
  })
}

// ── «Marşrut & Sahə» ───────────────────────────────────────────────────────

const VISIT_CHANGE = {
  assigned: say({
    az: { title: "Sizə vizit təyin olundu", message: "Menecer sizə vizit təyin etdi" },
    ru: { title: "Вам назначен визит", message: "Менеджер назначил вам визит" },
    en: { title: "A visit was assigned to you", message: "Your manager assigned a visit to you" },
  }),
  unassigned: say({
    az: { title: "Vizit başqasına verildi", message: "Vizitiniz başqa agentə verildi" },
    ru: { title: "Визит переназначен", message: "Ваш визит передан другому агенту" },
    en: { title: "Visit reassigned", message: "Your visit was given to another agent" },
  }),
  cancelled: say({
    az: { title: "Vizit ləğv edildi", message: "Menecer vizitinizi ləğv etdi" },
    ru: { title: "Визит отменён", message: "Менеджер отменил ваш визит" },
    en: { title: "Visit cancelled", message: "Your manager cancelled your visit" },
  }),
} satisfies Record<string, NoticeText>

export const visitChangeNotice = (change: keyof typeof VISIT_CHANGE): NoticeText => VISIT_CHANGE[change]

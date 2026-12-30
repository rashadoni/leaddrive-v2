import type { PauseReason } from "@/lib/campaigns/whatsapp-pace"
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import { formatDate } from "@/lib/format-date"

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

const RU_DAYS: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "день", few: "дня" }
const russianPlural = new Intl.PluralRules("ru")
const daysIn: Record<Locale, (days: number) => string> = {
  az: (days) => `${days} gün`,
  ru: (days) => `${days} ${RU_DAYS[russianPlural.select(days)] ?? "дней"}`,
  en: (days) => `${days} ${days === 1 ? "day" : "days"}`,
}

// ── Leads ──────────────────────────────────────────────────────────────────

export function newLeadNotice(lead: { name: string; company?: string | null; source?: string | null }): NoticeText {
  const who = `«${lead.name}»${inBrackets(lead.company)}`
  return say({
    az: { title: "Yeni lid", message: `Lid yaradıldı: ${who}${lead.source ? `, mənbə: ${lead.source}` : ""}` },
    ru: { title: "Новый лид", message: `Создан лид ${who}${lead.source ? ` из ${lead.source}` : ""}` },
    en: { title: "New lead", message: `Lead created: ${who}${lead.source ? `, source: ${lead.source}` : ""}` },
  })
}

/** A company on a trial it registered for itself asked for a plan (src/lib/trial/owner-notice.ts). */
export function trialPlanAskedNotice(ask: { company: string; plan: string }): NoticeText {
  return say({
    az: { title: "Sınaq: tarif istəyir", message: `${ask.company} «${ask.plan}» tarifini istəyir` },
    ru: { title: "Проба: просит тариф", message: `${ask.company} просит тариф «${ask.plan}»` },
    en: { title: "Trial: asks for a plan", message: `${ask.company} asks for the “${ask.plan}” plan` },
  })
}

/**
 * A trial on its third day, or two days before its end: what the company has done, so whoever sells
 * knows whether to call. `quietDays` — nobody of the company has signed in for that many days.
 */
export function trialNudgeNotice(trial: { company: string; day: number; leads: number; deals: number; employees?: number; daysLeft: number; quietDays: number | null }): NoticeText {
  const quiet = trial.quietDays !== null
  // A company that took Personnel alone has no leads to count.
  const staff = trial.employees && trial.leads + trial.deals === 0 ? trial.employees : null
  return say({
    az: {
      title: `Sınaq, ${trial.day}-ci gün · ${trial.company}`,
      message: quiet
        ? `${daysIn.az(trial.quietDays ?? 0)} girmir. Sınağın bitməsinə ${daysIn.az(trial.daysLeft)} qalıb.`
        : `${staff ? `Əməkdaşlar: ${staff}` : `Lidlər: ${trial.leads}, sövdələşmələr: ${trial.deals}`}. Sınağın bitməsinə ${daysIn.az(trial.daysLeft)} qalıb — zəng etməyin vaxtıdır.`,
    },
    ru: {
      title: `Проба, день ${trial.day} · ${trial.company}`,
      message: quiet
        ? `Не заходят ${daysIn.ru(trial.quietDays ?? 0)}. До конца пробы — ${daysIn.ru(trial.daysLeft)}.`
        : `${staff ? `Сотрудников: ${staff}` : `Лидов: ${trial.leads}, сделок: ${trial.deals}`}. До конца пробы — ${daysIn.ru(trial.daysLeft)}: самое время позвонить.`,
    },
    en: {
      title: `Trial, day ${trial.day} · ${trial.company}`,
      message: quiet
        ? `Nobody has signed in for ${daysIn.en(trial.quietDays ?? 0)}. The trial ends in ${daysIn.en(trial.daysLeft)}.`
        : `${staff ? `Employees: ${staff}` : `Leads: ${trial.leads}, deals: ${trial.deals}`}. The trial ends in ${daysIn.en(trial.daysLeft)} — a good time to call.`,
    },
  })
}

/** The day's cap of new trials was reached: the sign-up page now sends people to the request form. */
export function trialFullNotice(cap: { count: number }): NoticeText {
  return say({
    az: { title: "Sınaq: günlük hədd doldu", message: `Bu gün ${cap.count} yeni şirkət qeydiyyatdan keçib. Qalanlar sorğu formasını görür.` },
    ru: { title: "Проба: дневной предел исчерпан", message: `Сегодня зарегистрировалось новых компаний: ${cap.count}. Остальные видят форму заявки.` },
    en: { title: "Trial: the day's cap is reached", message: `${cap.count} new companies registered today. The rest see the request form.` },
  })
}

/** `about` — what the customer wants, when a conversation or a call became the lead. */
export function leadAssignedNotice(lead: { name: string; company?: string | null; about?: string | null }): NoticeText {
  const message = lead.about ? `${lead.name}: ${lead.about}`.slice(0, 300) : `«${lead.name}»${inBrackets(lead.company)}`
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

/** What the inbox AI filed a conversation under, when it had no words of its own for it. */
const INQUIRY: Record<string, Record<Locale, string>> = {
  price: { az: "Qiymət sorğusu", ru: "Вопрос о цене", en: "A question about the price" },
  size: { az: "Ölçü sorğusu", ru: "Вопрос о размере", en: "A question about the size" },
  difference: { az: "Məhsul fərqləri", ru: "Чем отличаются товары", en: "How the products differ" },
  credit: { az: "Kredit / taksit marağı", ru: "Интерес к кредиту или рассрочке", en: "Interest in credit or instalments" },
  characteristics: { az: "Xüsusiyyət sorğusu", ru: "Вопрос о характеристиках", en: "A question about the specifications" },
  special_question: { az: "Xüsusi sual", ru: "Особый вопрос", en: "A special question" },
}

export const inboxLeadAssignedNotice = (lead: { name: string; summary: string | null | undefined; category: string }): NoticeText =>
  (locale) => leadAssignedNotice({ name: lead.name, about: lead.summary || INQUIRY[lead.category]?.[locale] || lead.category })(locale)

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

export function ticketCommentNotice(ticket: { number: string; subject: string }): NoticeText {
  return say({
    az: { title: `Biletə şərh yazıldı: ${ticket.subject}`, message: `${ticket.number} — yeni şərh` },
    ru: { title: `Комментарий к тикету: ${ticket.subject}`, message: `${ticket.number} — новый комментарий` },
    en: { title: `A comment on a ticket: ${ticket.subject}`, message: `${ticket.number} — new comment` },
  })
}

/** The steps a support agreement times; the words are the ticketing report's (`milestoneType*`). */
const MILESTONE: Record<string, Record<Locale, string>> = {
  first_response: { az: "İlk cavab", ru: "Первый ответ", en: "First response" },
  problem_identified: { az: "Problem aşkar edildi", ru: "Проблема выявлена", en: "Problem identified" },
  workaround_delivered: { az: "Müvəqqəti həll", ru: "Обходной путь", en: "Workaround delivered" },
  resolution: { az: "Həll", ru: "Решение", en: "Resolution" },
  escalation: { az: "Eskalasiya", ru: "Эскалация", en: "Escalation" },
}

type SupportMilestone = {
  ticket: string
  /** The name the organization gave the step; without one the step's type is said in the reader's language. */
  name: string | null
  type: string
}
const stepOf = (milestone: SupportMilestone, locale: Locale) =>
  milestone.name || MILESTONE[milestone.type]?.[locale] || milestone.type.replace(/_/g, " ")

export function milestoneAtRiskNotice(milestone: SupportMilestone & { due: string }): NoticeText {
  return say({
    az: { title: `Dəstək müddəti bitmək üzrədir: ${milestone.ticket}`, message: `«${stepOf(milestone, "az")}» — son vaxt: ${milestone.due}` },
    ru: { title: `Срок поддержки под угрозой: ${milestone.ticket}`, message: `«${stepOf(milestone, "ru")}» — крайний срок: ${milestone.due}` },
    en: { title: `Support milestone at risk: ${milestone.ticket}`, message: `«${stepOf(milestone, "en")}» is due ${milestone.due}` },
  })
}

export function milestoneMissedNotice(milestone: SupportMilestone & { due: string }): NoticeText {
  return say({
    az: { title: `Dəstək müddəti ötürüldü: ${milestone.ticket}`, message: `«${stepOf(milestone, "az")}» — son vaxt ${milestone.due} idi` },
    ru: { title: `Срок поддержки пропущен: ${milestone.ticket}`, message: `«${stepOf(milestone, "ru")}» — крайний срок был ${milestone.due}` },
    en: { title: `Support milestone missed: ${milestone.ticket}`, message: `«${stepOf(milestone, "en")}» was due ${milestone.due}` },
  })
}

/** For the managers: a premium or enterprise customer was let down. */
export function premiumMilestoneMissedNotice(milestone: SupportMilestone & { company: string | null | undefined }): NoticeText {
  return say({
    az: { title: `Premium dəstək müddəti ötürüldü: ${milestone.ticket}`, message: `«${stepOf(milestone, "az")}» vaxtında edilmədi. Müştəri: ${milestone.company || "göstərilməyib"}` },
    ru: { title: `Пропущен срок премиум-поддержки: ${milestone.ticket}`, message: `«${stepOf(milestone, "ru")}» не сделано в срок. Клиент: ${milestone.company || "не указан"}` },
    en: { title: `Premium support milestone missed: ${milestone.ticket}`, message: `«${stepOf(milestone, "en")}» was missed for ${milestone.company || "the customer"}` },
  })
}

export function milestoneEscalationNotice(milestone: SupportMilestone & { level: number; company?: string | null }): NoticeText {
  const { ticket, level, company } = milestone
  return say({
    az: { title: `Dəstək müddəti gecikir (səviyyə ${level}): ${ticket}`, message: `«${stepOf(milestone, "az")}» gecikir${company ? `. Müştəri: ${company}` : ""}` },
    ru: { title: `Срок поддержки просрочен (уровень ${level}): ${ticket}`, message: `«${stepOf(milestone, "ru")}» просрочено${company ? `. Клиент: ${company}` : ""}` },
    en: { title: `Support milestone escalation L${level}: ${ticket}`, message: `«${stepOf(milestone, "en")}» is overdue${company ? ` for ${company}` : ""}` },
  })
}

// ── Conversations ──────────────────────────────────────────────────────────

const CHANNEL_NAME: Record<string, string> = {
  facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", telegram: "Telegram", tiktok: "TikTok", vkontakte: "VKontakte", sms: "SMS", email: "E-mail",
}
const channelName = (channel: string) => CHANNEL_NAME[channel.toLowerCase()] ?? channel

export function newMessageNotice(input: { channel: string }): NoticeText {
  const channel = channelName(input.channel)
  return say({
    az: { title: "Yeni mesaj", message: `${channel} kanalında yeni mesaj` },
    ru: { title: "Новое сообщение", message: `Новое сообщение в ${channel}` },
    en: { title: "New message", message: `New message in ${channel}` },
  })
}

export function newSmsNotice(input: { from: string }): NoticeText {
  return say({
    az: { title: "Yeni SMS", message: `SMS gəldi: ${input.from}` },
    ru: { title: "Новая SMS", message: `Пришла SMS от ${input.from}` },
    en: { title: "New SMS", message: `Inbound SMS from ${input.from}` },
  })
}

export function newWebChatMessageNotice(input: { visitor: string | null | undefined }): NoticeText {
  return say({
    az: { title: "Yeni mesaj", message: `Saytın çatında yeni mesaj: ${input.visitor || "adsız ziyarətçi"}` },
    ru: { title: "Новое сообщение", message: `Новое сообщение в чате сайта: ${input.visitor || "посетитель без имени"}` },
    en: { title: "New message", message: `New web-chat message from ${input.visitor || "a visitor"}` },
  })
}

/** A letter that came in: an answer to a conversation, or a new one to the support or complaints address. */
export function newEmailNotice(input: { from: string; about: "reply" | "support" | "complaint" }): NoticeText {
  const title = {
    reply: { az: "E-poçtla yeni cavab", ru: "Новый ответ по почте", en: "New email reply" },
    support: { az: "Dəstəyə yeni məktub", ru: "Новое письмо в поддержку", en: "New support email" },
    complaint: { az: "Yeni şikayət məktubu", ru: "Новое письмо с жалобой", en: "New complaint email" },
  }[input.about]
  return say({
    az: { title: title.az, message: `Məktub gəldi: ${input.from}` },
    ru: { title: title.ru, message: `Пришло письмо от ${input.from}` },
    en: { title: title.en, message: `Inbound email from ${input.from}` },
  })
}

export function newCommentNotice(input: { channel: string }): NoticeText {
  const channel = channelName(input.channel)
  return say({
    az: { title: "Yeni şərh", message: `${channel} səhifəsində yeni şərh` },
    ru: { title: "Новый комментарий", message: `Новый комментарий в ${channel}` },
    en: { title: "New comment", message: `New comment on ${channel}` },
  })
}

export function newNoteNotice(input: { author: string | null | undefined }): NoticeText {
  return say({
    az: { title: "Yeni qeyd", message: `Yazışmada daxili qeyd: ${input.author || "həmkarınızdan"}` },
    ru: { title: "Новая заметка", message: `Внутренняя заметка в переписке: ${input.author || "от коллеги"}` },
    en: { title: "New note", message: `${input.author || "A teammate"} added an internal note` },
  })
}

/** The AI stopped and a person has to answer. */
export function botHandedOverNotice(input: { platform: string }): NoticeText {
  return say({
    az: { title: "Bot dialoqu operatora ötürdü", message: `AI köməkçi dialoqu (${input.platform}) operatora ötürdü — insanın cavabı lazımdır` },
    ru: { title: "Бот эскалировал диалог", message: `AI-ассистент передал диалог (${input.platform}) оператору — нужен ответ человека` },
    en: { title: "The bot handed a conversation over", message: `The AI assistant handed the conversation (${input.platform}) to an operator — a person has to answer` },
  })
}

/** A file promised to a customer was refused by the channel (src/lib/inbox/materials/send). */
export function materialNotDeliveredNotice(input: { material: string; channel: string }): NoticeText {
  const channel = channelName(input.channel)
  return say({
    az: { title: "Fayl müştəriyə çatmadı", message: `«${input.material}» (${channel}) göndərilmədi — faylı əl ilə göndərin` },
    ru: { title: "Файл не дошёл до клиента", message: `«${input.material}» (${channel}) не отправлен — отправьте файл вручную` },
    en: { title: "A file did not reach the customer", message: `«${input.material}» (${channel}) was not sent — send the file by hand` },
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

// «Клиент без ответа N минут»: the three notices live in a small file of their own, because the alert's settings
// screen shows the very same words in its live example and must not ship this whole file to the browser.
export { customerUnansweredNotice, customersUnansweredNotice, customersWroteOffHoursNotice } from "@/lib/inbox/unanswered-alert-words"
export { silentCustomerTaskNotice } from "@/lib/inbox/follow-ups-words"

// ── Monitoring ─────────────────────────────────────────────────────────────

export function coverageBreakageNotice(input: { sources: number; sample: string }): NoticeText {
  return say({
    az: { title: "Monitorinq: məlumat toplanmır", message: `${input.sources} mənbədə toplama problemi var (${input.sample}). Təfərrüatlar — AI xəbərdarlıqlarında.` },
    ru: { title: "Мониторинг: сбой сбора", message: `${input.sources} источник(ов) с проблемами сбора (${input.sample}). Детали — в AI-алертах.` },
    en: { title: "Monitoring: collection is failing", message: `${input.sources} source(s) with collection problems (${input.sample}). Details are in the AI alerts.` },
  })
}

/** What happened to the cheap TikTok / Instagram search (src/lib/social/supplier-trouble.ts). */
export type SearchSupplierTrouble = "refused" | "failed" | "changed" | "silent" | "figures"

export function searchSupplierTroubleNotice(input: { platform: string; trouble: SearchSupplierTrouble }): NoticeText {
  const place = input.platform === "tiktok" ? "TikTok" : "Instagram"
  if (input.trouble === "figures") return say({
    az: { title: `Monitorinq: ${place} rəqəmləri gəlmir`, message: `${place} yazıları tapılır, amma baxış və ya bəyənmə sayları gəlmir. Axtarış davam edir.` },
    ru: { title: `Мониторинг: ${place} без цифр`, message: `Записи ${place} находятся, но просмотры или отметки «нравится» не приходят. Поиск продолжается.` },
    en: { title: `Monitoring: ${place} figures are missing`, message: `${place} posts are found, but views or likes do not come with them. The search goes on.` },
  })
  return say({
    az: { title: `Monitorinq: ${place} axtarışı pozuldu`, message: `${place} üzrə əsas axtarış cavab vermədi və ya cavabı dəyişdi. CRM ehtiyat axtarışa keçir — o daha bahadır.` },
    ru: { title: `Мониторинг: сбой поиска ${place}`, message: `Основной поиск ${place} не ответил или его ответ изменился. CRM переходит на запасной поиск — он дороже.` },
    en: { title: `Monitoring: ${place} search failed`, message: `The main ${place} search did not answer or its answer changed. The CRM turns to the spare search, which costs more.` },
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

// ── Invoices and quotes ────────────────────────────────────────────────────

export function invoicePaidNotice(invoice: { number: string }): NoticeText {
  return say({
    az: { title: "Hesab-faktura ödənildi", message: `${invoice.number} nömrəli hesab-faktura tam ödənildi` },
    ru: { title: "Счёт оплачен", message: `Счёт ${invoice.number} оплачен полностью` },
    en: { title: "Invoice paid", message: `Invoice ${invoice.number} is paid in full` },
  })
}

/** The customer wrote back after a WhatsApp reminder; the CRM keeps silent until a person decides (src/lib/invoices/whatsapp). */
export function invoiceReminderAnsweredNotice(invoice: { number: string; customer: string }): NoticeText {
  const who = invoice.customer ? `${invoice.customer}: ` : ""
  return say({
    az: { title: "Müştəri xatırlatmaya cavab yazıb", message: `${who}${invoice.number} nömrəli hesab. CRM ona özü daha yazmır, nə vaxt davam edəcəyini siz seçin` },
    ru: { title: "Клиент ответил на напоминание", message: `${who}счёт ${invoice.number}. Сама CRM ему больше не пишет, выберите, когда продолжить` },
    en: { title: "The customer answered a reminder", message: `${who}invoice ${invoice.number}. The CRM no longer writes by itself: say when to go on` },
  })
}

/** Meta approved the texts of the reminders: from now on they go in WhatsApp. */
export function invoiceWhatsappReadyNotice(): NoticeText {
  return say({
    az: { title: "WhatsApp xatırlatmaları işləyir", message: "Meta mətnləri təsdiqlədi. Ödəniş xatırlatmaları artıq WhatsApp-da gedir" },
    ru: { title: "Напоминания в WhatsApp работают", message: "Meta одобрила тексты. Напоминания об оплате теперь уходят в WhatsApp" },
    en: { title: "WhatsApp reminders work", message: "Meta approved the texts. Payment reminders now go in WhatsApp" },
  })
}

/** Why a recurring invoice that was to send itself stayed a draft (src/lib/invoices/recurring-issue.ts). */
export type RecurringSendProblem = "held" | "smtp" | "failed" | "no_email"

const RECURRING_WHY: Record<RecurringSendProblem, Record<Locale, string>> = {
  held: { az: "müqavilə hələ qüvvəyə minməyib", ru: "договор ещё не вступил в силу", en: "the contract is not in force yet" },
  smtp: { az: "hesablar üçün poçt qoşulmayıb", ru: "не настроена почта для счетов", en: "no mail is set up for invoices" },
  failed: { az: "poçt serveri məktubu qəbul etmədi", ru: "почтовый сервер не принял письмо", en: "the mail server did not take the letter" },
  no_email: { az: "şablonda müştərinin poçtu yoxdur", ru: "в шаблоне нет почты клиента", en: "the schedule has no customer e-mail" },
}

/** A recurring invoice made on its day: sent to the customer, or a draft to look at and send, and why. */
export function recurringInvoiceNotice(input: { template: string; numbers: string[]; sent: boolean; problem?: RecurringSendProblem }): NoticeText {
  const { template, numbers, sent, problem } = input
  const newest = numbers.at(-1) ?? ""
  const many = numbers.length > 1
  const list = numbers.join(", ")
  if (sent) {
    return say({
      az: { title: "Təkrarlanan hesab müştəriyə göndərildi", message: `«${template}»: ${newest} hesabı müştərinin poçtuna göndərildi${many ? `; ötürülmüş günlər üçün qaralamalar: ${numbers.slice(0, -1).join(", ")}` : ""}` },
      ru: { title: "Регулярный счёт отправлен клиенту", message: `«${template}»: счёт ${newest} отправлен на почту клиента${many ? `; черновики за пропущенные даты: ${numbers.slice(0, -1).join(", ")}` : ""}` },
      en: { title: "Recurring invoice sent to the customer", message: `«${template}»: invoice ${newest} was e-mailed to the customer${many ? `; drafts for the missed days: ${numbers.slice(0, -1).join(", ")}` : ""}` },
    })
  }
  if (problem) {
    const why = RECURRING_WHY[problem]
    return say({
      az: { title: "Təkrarlanan hesab göndərilmədi", message: `«${template}»: ${newest} hesabı müştəriyə getmədi — ${why.az}. Qaralama olaraq qalıb.` },
      ru: { title: "Регулярный счёт не отправлен", message: `«${template}»: счёт ${newest} не ушёл клиенту — ${why.ru}. Он остался черновиком.` },
      en: { title: "Recurring invoice not sent", message: `«${template}»: invoice ${newest} did not go to the customer — ${why.en}. It stays a draft.` },
    })
  }
  return say({
    az: { title: "Təkrarlanan hesab hazırdır", message: many ? `«${template}»: qaralamalar ${list} — yoxlayın və müştəriyə göndərin` : `«${template}»: ${newest} qaralaması — yoxlayın və müştəriyə göndərin` },
    ru: { title: "Регулярный счёт готов", message: many ? `«${template}»: черновики ${list} — проверьте и отправьте клиенту` : `«${template}»: черновик ${newest} — проверьте и отправьте клиенту` },
    en: { title: "Recurring invoice ready", message: many ? `«${template}»: drafts ${list} — check them and send them to the customer` : `«${template}»: draft ${newest} — check it and send it to the customer` },
  })
}

export function invoiceOverdueNotice(invoice: { number: string }): NoticeText {
  return say({
    az: { title: "Hesab-fakturanın vaxtı keçib", message: `${invoice.number} nömrəli hesab-faktura vaxtında ödənilməyib` },
    ru: { title: "Счёт просрочен", message: `Счёт ${invoice.number} не оплачен в срок` },
    en: { title: "Invoice overdue", message: `Invoice ${invoice.number} was not paid on time` },
  })
}

/** A quote moved by a colleague on its card; what the customer does by the link is said in cpq/client-link. */
export function quoteStatusNotice(quote: { number: string; status: "sent" | "accepted" | "rejected" }): NoticeText {
  const { number } = quote
  return {
    sent: say({
      az: { title: "Kommersiya təklifi göndərildi", message: `${number} nömrəli təklif müştəriyə göndərildi` },
      ru: { title: "Коммерческое предложение отправлено", message: `КП ${number} отправлено клиенту` },
      en: { title: "Quote sent", message: `Quote ${number} was sent to the customer` },
    }),
    accepted: say({
      az: { title: "Kommersiya təklifi qəbul edildi", message: `Müştəri ${number} nömrəli təkliflə razılaşdı` },
      ru: { title: "Коммерческое предложение принято", message: `Клиент согласился с КП ${number}` },
      en: { title: "Quote accepted", message: `The customer accepted quote ${number}` },
    }),
    rejected: say({
      az: { title: "Kommersiya təklifi rədd edildi", message: `Müştəri ${number} nömrəli təklifdən imtina etdi` },
      ru: { title: "Коммерческое предложение отклонено", message: `Клиент отказался от КП ${number}` },
      en: { title: "Quote rejected", message: `The customer declined quote ${number}` },
    }),
  }[quote.status]
}

// ── Payables and payment orders (finance/telegram-notify) ──────────────────

/** A sum as it is written in the reader's language: «12 500,50 AZN», "12,500.50 AZN". Cents only when there are any. */
function sumIn(locale: Locale, amount: number, currency: string): string {
  const cents = Math.round(amount * 100) % 100 === 0 ? 0 : 2
  const text = amount.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents })
  return `${locale === "en" ? text : text.replace(/[,.]/g, (mark) => (mark === "," ? " " : ","))} ${currency}`
}

/** A bill or an invoice in a list of them. `party` is who is paid or who pays; "" where nobody is named. */
export type FinanceDue = { number: string; party: string; amount: number; currency: string; dueDate: Date | string }

/** What the rows come to, a total for each currency: there are no exchange rates to make one of them. */
function totalsIn(locale: Locale, rows: FinanceDue[]): string {
  const cents = new Map<string, number>()
  for (const row of rows) cents.set(row.currency, (cents.get(row.currency) ?? 0) + Math.round(row.amount * 100))
  return [...cents].map(([currency, total]) => sumIn(locale, total / 100, currency)).join(", ")
}

const OVERDUE = {
  bills: { az: "Gecikmiş ödənişlər", ru: "Просроченные платежи", en: "Overdue payments" },
  invoices: { az: "Gecikmiş hesab-fakturalar", ru: "Просроченные счета", en: "Overdue invoices" },
} satisfies Record<string, Record<Locale, string>>

export function overduePaymentsNotice({ of, rows }: { of: "bills" | "invoices"; rows: FinanceDue[] }): NoticeText {
  const count = rows.length
  const total = (locale: Locale) => totalsIn(locale, rows)
  return say({
    az: { title: OVERDUE[of].az, message: `Sayı: ${count}, cəmi ${total("az")}` },
    ru: { title: OVERDUE[of].ru, message: `Счетов: ${count}, на сумму ${total("ru")}` },
    en: { title: OVERDUE[of].en, message: `${count} ${of === "bills" ? "bill(s)" : "invoice(s)"} for ${total("en")}` },
  })
}

const TO_PAY: Record<Locale, string> = { az: "Ödənilməli", ru: "К оплате", en: "To pay" }
const AWAITING: Record<Locale, string> = { az: "Ödəniş gözlənilir", ru: "Ждём оплаты", en: "Awaiting payment" }

export function upcomingDeadlinesNotice(input: { toPay: number; awaiting: number }): NoticeText {
  const line = (pay: string, wait: string) => [...(input.toPay ? [`${pay}: ${input.toPay}`] : []), ...(input.awaiting ? [`${wait}: ${input.awaiting}`] : [])].join(", ")
  return say({
    az: { title: "Yaxınlaşan ödəniş tarixləri", message: line("ödənilməli", "ödəniş gözlənilir") },
    ru: { title: "Приближаются сроки оплаты", message: line("к оплате", "ждём оплаты") },
    en: { title: "Upcoming deadlines", message: line("to pay", "awaiting payment") },
  })
}

type EnvelopeShortWords = { name: string; lack: number; currency: string; days: number }

/** Money set aside will not be enough by its day (src/lib/finance/envelopes/notice.ts). */
export function envelopeShortNotice(one: EnvelopeShortWords): NoticeText {
  const lack = (locale: Locale) => sumIn(locale, one.lack, one.currency)
  return say({
    az: { title: `«${one.name}» üçün ayrılan pul çatmır`, message: `${lack("az")} çatmır, ${one.days > 0 ? `${daysIn.az(one.days)} qalıb` : "son gün bu gündür"}` },
    ru: { title: `Не хватает отложенного: «${one.name}»`, message: `Не хватает ${lack("ru")}, ${one.days > 0 ? `осталось ${daysIn.ru(one.days)}` : "срок сегодня"}` },
    en: { title: `Not enough set aside: “${one.name}”`, message: `${lack("en")} missing, ${one.days > 0 ? `${daysIn.en(one.days)} left` : "due today"}` },
  })
}

/** New incoming e-qaimə the extension read by itself (src/lib/finance/e-qaime-auto): one word for all that came at once. */
export function eQaimeFreshNotice(came: readonly { party: string; amount: number }[]): NoticeText {
  const who = (locale: Locale) => came.slice(0, 3).map((one) => `${one.party}, ${sumIn(locale, one.amount, "AZN")}`).join("; ")
  const rest = came.length - 3
  return say({
    az: { title: came.length === 1 ? "Yeni e-qaimə" : `${came.length} yeni e-qaimə`, message: `${who("az")}${rest > 0 ? ` və daha ${rest}` : ""}` },
    ru: { title: came.length === 1 ? "Новая накладная с e-Taxes" : `Новые накладные с e-Taxes: ${came.length}`, message: `${who("ru")}${rest > 0 ? ` и ещё ${rest}` : ""}` },
    en: { title: came.length === 1 ? "New e-invoice" : `${came.length} new e-invoices`, message: `${who("en")}${rest > 0 ? ` and ${rest} more` : ""}` },
  })
}

/** Nothing is read until somebody signs in on the tax portal. `since` — when it was read last today; null — not yet today. */
export function eQaimeSignInNotice(since: string | null): NoticeText {
  return say({
    az: { title: "e-Taxes-ə daxil olun", message: since ? `Portal girişi bağlayıb, ${since}-dan sonra qaimələr oxunmur` : "Bu gün hələ daxil olunmayıb, yeni qaimələr gəlmir" },
    ru: { title: "Войдите на e-Taxes", message: since ? `Портал закрыл вход, после ${since} накладные не читаются` : "Сегодня ещё никто не вошёл, новые накладные не приходят" },
    en: { title: "Sign in on e-Taxes", message: since ? `The portal closed the sign-in, nothing has been read since ${since}` : "Nobody has signed in today, new invoices are not coming in" },
  })
}

type PaymentOrderWords = { number: string; counterparty: string; amount: number; currency: string; state: "executed" | "pending" }

export function paymentOrderNotice(order: PaymentOrderWords): NoticeText {
  const message = (locale: Locale) => `${order.number}: ${sumIn(locale, order.amount, order.currency)} — ${order.counterparty}`
  const executed = order.state === "executed"
  return say({
    az: { title: executed ? "Ödəniş tapşırığı icra olundu" : "Ödəniş tapşırığı təsdiq gözləyir", message: message("az") },
    ru: { title: executed ? "Платёжное поручение исполнено" : "Платёжное поручение ждёт согласования", message: message("ru") },
    en: { title: executed ? "Payment order executed" : "Payment order pending", message: message("en") },
  })
}

/** The consent to pay (src/lib/finance/pay): who is asked reads what for, who raised it reads the answer. */
type PayConsentWords = { party: string; about: string; amount: number; currency: string; state: "asked" | "given" | "refused"; by: string | null; reason: string | null }
const CONSENT: Record<PayConsentWords["state"], Record<Locale, string>> = {
  asked: { az: "Ödəniş razılığınızı gözləyir", ru: "Платёж ждёт вашего согласия", en: "A payment waits for your consent" },
  given: { az: "Ödənişə razılıq verildi", ru: "На платёж дано согласие", en: "The payment is agreed to" },
  refused: { az: "Ödənişdən imtina edildi", ru: "В платеже отказано", en: "The payment is refused" },
}

export function payConsentNotice(pay: PayConsentWords): NoticeText {
  const message = (locale: Locale) => {
    const what = `${pay.party}, ${sumIn(locale, pay.amount, pay.currency)}: ${pay.about}`
    const said = [pay.by, pay.reason].filter(Boolean).join(": ")
    return pay.state === "asked" || !said ? what : `${said}. ${what}`
  }
  return say({
    az: { title: CONSENT[pay.state].az, message: message("az") },
    ru: { title: CONSENT[pay.state].ru, message: message("ru") },
    en: { title: CONSENT[pay.state].en, message: message("en") },
  })
}

type BillPaymentWords = { number: string; paid: number; remaining: number; currency: string }

/** What is left of a bill after a payment; a bill paid in full says so. */
function billBalance(locale: Locale, bill: BillPaymentWords): string {
  if (bill.remaining <= 0) return { az: "Tam ödənilib", ru: "Оплачен полностью", en: "Fully paid" }[locale]
  return `${{ az: "Qalıq", ru: "Осталось", en: "Remaining" }[locale]}: ${sumIn(locale, bill.remaining, bill.currency)}`
}

export function billPaymentNotice(bill: BillPaymentWords): NoticeText {
  const message = (locale: Locale) => `${bill.number}: ${sumIn(locale, bill.paid, bill.currency)}. ${billBalance(locale, bill)}`
  return say({
    az: { title: "Hesabın ödənişi qeyd edildi", message: message("az") },
    ru: { title: "Оплата входящего счёта записана", message: message("ru") },
    en: { title: "Bill payment recorded", message: message("en") },
  })
}

// ── The same in the organization's finance chat (Telegram) and its finance letter ──

/** `sum` is drawn in bold between the two texts; `icon` stands before the line in the chat alone. */
export type FinanceLetterLine = { icon?: string; text: string; sum?: string; note?: string }
/** `open` names the link. How a chat and a letter draw all this is in `finance/notice-letter.ts`. */
export type FinanceLetterWords = { subject: string; title: string; groups: Array<{ heading?: string; lines: FinanceLetterLine[] }>; open: string }
export type FinanceLetterText = (locale: Locale) => FinanceLetterWords

const OPEN_IN_CRM: Record<Locale, string> = { az: "CRM-də aç", ru: "Открыть в CRM", en: "Open in the CRM" }
const DECIDE: Record<Locale, string> = { az: "Təsdiqlə və ya rədd et", ru: "Согласовать или отклонить", en: "Approve or reject" }

/** The first `limit` of them, each with its day, and how many more there are. */
function dueLines(locale: Locale, rows: FinanceDue[], limit: number): FinanceLetterLine[] {
  // A due date is a day typed into a form, kept as midnight UTC.
  const due = (row: FinanceDue) => `${{ az: "son tarix", ru: "срок", en: "due" }[locale]} ${formatDate(row.dueDate, locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`
  const left = rows.length - limit
  return [
    ...rows.slice(0, limit).map((row) => ({ text: `${[row.number, row.party].filter(Boolean).join(" — ")}: `, sum: sumIn(locale, row.amount, row.currency), note: ` (${due(row)})` })),
    ...(left > 0 ? [{ text: { az: `və daha ${left}`, ru: `и ещё ${left}`, en: `and ${left} more` }[locale] }] : []),
  ]
}

export function overduePaymentsLetter({ of, rows }: { of: "bills" | "invoices"; rows: FinanceDue[] }): FinanceLetterText {
  return (locale) => {
    const total = totalsIn(locale, rows)
    const title = `${OVERDUE[of][locale]}: ${rows.length}, ${{ az: `cəmi ${total}`, ru: `на сумму ${total}`, en: `${total} in total` }[locale]}`
    return { subject: title, title, groups: [{ lines: dueLines(locale, rows, 10) }], open: OPEN_IN_CRM[locale] }
  }
}

export function upcomingDeadlinesLetter(input: { toPay: FinanceDue[]; awaiting: FinanceDue[]; days: number }): FinanceLetterText {
  return (locale) => {
    const { title, message } = upcomingDeadlinesNotice({ toPay: input.toPay.length, awaiting: input.awaiting.length })(locale)
    const group = (name: string, rows: FinanceDue[]) => (rows.length === 0 ? [] : [{
      heading: `${name}: ${rows.length}, ${totalsIn(locale, rows)}`,
      lines: dueLines(locale, rows, 5),
    }])
    return {
      subject: `${title} — ${message}`,
      title: `${title} (${daysIn[locale](input.days)})`,
      groups: [...group(TO_PAY[locale], input.toPay), ...group(AWAITING[locale], input.awaiting)],
      open: OPEN_IN_CRM[locale],
    }
  }
}

export function envelopeShortLetter(one: EnvelopeShortWords): FinanceLetterText {
  return (locale) => {
    const { title, message } = envelopeShortNotice(one)(locale)
    return { subject: `${title}: ${message}`, title, groups: [{ lines: [{ icon: "💰", text: message }] }], open: OPEN_IN_CRM[locale] }
  }
}

export function paymentOrderLetter(order: PaymentOrderWords & { purpose: string }): FinanceLetterText {
  return (locale) => {
    const { title } = paymentOrderNotice(order)(locale)
    const amount = sumIn(locale, order.amount, order.currency)
    return {
      subject: `${title}: ${order.number} — ${amount}`,
      title,
      groups: [{ lines: [{ icon: "📋", text: order.number }, { icon: "🏢", text: order.counterparty }, { icon: "💰", text: "", sum: amount }, { icon: "📝", text: order.purpose }] }],
      open: order.state === "pending" ? DECIDE[locale] : OPEN_IN_CRM[locale],
    }
  }
}

export function payConsentLetter(pay: PayConsentWords & { number: string }): FinanceLetterText {
  return (locale) => {
    const title = CONSENT[pay.state][locale]
    const amount = sumIn(locale, pay.amount, pay.currency)
    return {
      subject: `${title}: ${pay.party}, ${amount}`,
      title,
      groups: [{ lines: [{ icon: "🏢", text: pay.party }, { icon: "💰", text: "", sum: amount }, { icon: "📝", text: pay.about }, { icon: "📋", text: pay.number }] }],
      open: DECIDE[locale],
    }
  }
}

type CustomerAnswerWords = {
  /** `passed` — the day they promised is behind and the money is not there. */
  said: "paid" | "later" | "question" | "passed"
  number: string; customer: string; amount: number; currency: string; day: string | null
}
const answerDay = (locale: Locale, day: string | null) => (day ? formatDate(`${day}T00:00:00.000Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" }) : "")

/** What a customer said on the page of an invoice. Their own words stay out: a push is read on a locked screen. */
export function customerAnswerNotice(one: CustomerAnswerWords): NoticeText {
  const message = (locale: Locale) => `${one.customer ? `${one.customer}: ` : ""}${one.number}, ${sumIn(locale, one.amount, one.currency)}`
  const day = (locale: Locale) => answerDay(locale, one.day)
  const title: Record<CustomerAnswerWords["said"], Record<Locale, string>> = {
    paid: { az: "Müştəri yazır: hesabı ödəmişik", ru: "Клиент пишет: счёт оплачен", en: "The customer says: the invoice is paid" },
    later: { az: `Müştəri ödəyəcəyi günü yazıb: ${day("az")}`, ru: `Клиент назвал день оплаты: ${day("ru")}`, en: `The customer named the day of payment: ${day("en")}` },
    question: { az: "Müştərinin hesab üzrə sualı var", ru: "У клиента вопрос по счёту", en: "The customer has a question about an invoice" },
    passed: { az: `Müştəri söz verdiyi gün ödəmədi: ${day("az")}`, ru: `Клиент не заплатил в обещанный день: ${day("ru")}`, en: `The customer did not pay on the promised day: ${day("en")}` },
  }
  return say({ az: { title: title[one.said].az, message: message("az") }, ru: { title: title[one.said].ru, message: message("ru") }, en: { title: title[one.said].en, message: message("en") } })
}

/** The same for the chat and the mailbox the company chose: there the question itself may stand. */
export function customerAnswerLetter(one: CustomerAnswerWords & { text: string | null; file: string | null }): FinanceLetterText {
  return (locale) => {
    const { title } = customerAnswerNotice(one)(locale)
    const paid = one.said === "paid" && one.day
    return {
      subject: `${title} — ${one.number}`, title,
      groups: [{ lines: [
        { icon: "📋", text: [one.number, one.customer].filter(Boolean).join(" — ") },
        { icon: "💰", text: "", sum: sumIn(locale, one.amount, one.currency) },
        ...(paid ? [{ icon: "📅", text: `${{ az: "Ödəniş günü", ru: "День оплаты", en: "Paid on" }[locale]}: ${answerDay(locale, one.day)}` }] : []),
        ...(one.file ? [{ icon: "📎", text: one.file }] : []),
        ...(one.text ? [{ icon: "💬", text: one.text.length > 300 ? `${one.text.slice(0, 300)}…` : one.text }] : []),
      ] }],
      open: OPEN_IN_CRM[locale],
    }
  }
}

/** The customer's answer to an act of reconciliation (src/lib/invoices/reconcile, 2026-12-28). */
type ActAnswerWords = { customer: string; agreed: boolean; closing: number; theirs: number | null; currency: string }
export function actAnswerNotice(one: ActAnswerWords): NoticeText {
  const message = (locale: Locale) => {
    const ours = sumIn(locale, one.closing, one.currency)
    if (one.theirs === null) return `${one.customer}, ${ours}`
    const theirs = sumIn(locale, one.theirs, one.currency)
    return `${one.customer}: ${{ az: `sizdə ${ours}, onlarda ${theirs}`, ru: `у вас ${ours}, у них ${theirs}`, en: `you have ${ours}, they have ${theirs}` }[locale]}`
  }
  const title: Record<Locale, string> = one.agreed
    ? { az: "Müştəri üzləşmə aktı ilə razılaşıb", ru: "Клиент согласился с актом сверки", en: "The customer agreed with the statement of account" }
    : { az: "Üzləşmə aktı uyğun gəlmir", ru: "Акт сверки не сходится", en: "The statement of account does not match" }
  return say({ az: { title: title.az, message: message("az") }, ru: { title: title.ru, message: message("ru") }, en: { title: title.en, message: message("en") } })
}
export function actAnswerLetter(one: ActAnswerWords & { by: string; file: string | null }): FinanceLetterText {
  return (locale) => {
    const { title, message } = actAnswerNotice(one)(locale)
    return { subject: `${title} — ${one.customer}`, title, groups: [{ lines: [{ icon: "📋", text: message }, { icon: "👤", text: one.by }, ...(one.file ? [{ icon: "📎", text: one.file }] : [])] }], open: OPEN_IN_CRM[locale] }
  }
}

export function billPaymentLetter(bill: BillPaymentWords & { vendor: string }): FinanceLetterText {
  return (locale) => {
    const { title } = billPaymentNotice(bill)(locale)
    const paid = sumIn(locale, bill.paid, bill.currency)
    return {
      subject: `${title}: ${bill.number} — ${paid}`,
      title,
      groups: [{ lines: [
        { icon: "📋", text: `${bill.number} — ${bill.vendor}` },
        { icon: "💰", text: { az: "Ödənilib: ", ru: "Оплачено: ", en: "Paid: " }[locale], sum: paid },
        { icon: "📊", text: billBalance(locale, bill) },
      ] }],
      open: OPEN_IN_CRM[locale],
    }
  }
}

/** The finance job's message to the chat: a count alone (cron/finance-deadline-job). */
export function contractsExpiredLetter(input: { count: number }): FinanceLetterText {
  return (locale) => {
    const title = `${{ az: "Müddəti bitmiş müqavilələr", ru: "Истёк срок договоров", en: "Contracts that expired" }[locale]}: ${input.count}`
    return { subject: title, title, groups: [], open: OPEN_IN_CRM[locale] }
  }
}

/** The test message an administrator sends from the settings page. */
export function financeChatConnectedLetter(): FinanceLetterText {
  return (locale) => {
    const title = { az: "Maliyyə bildirişləri bu çata qoşulub", ru: "Финансовые уведомления подключены к этому чату", en: "Finance notifications are connected to this chat" }[locale]
    return { subject: title, title, groups: [], open: OPEN_IN_CRM[locale] }
  }
}

// ── Campaigns ──────────────────────────────────────────────────────────────

export function campaignSentNotice(campaign: { name: string; channel: "email" | "sms" | "telegram"; sent: number; total: number }): NoticeText {
  const { name, sent, total } = campaign
  const by = campaign.channel === "email" ? "" : `${channelName(campaign.channel)}: `
  return say({
    az: { title: `Kampaniya göndərildi: ${name}`, message: `${by}${sent} / ${total} alıcıya göndərildi` },
    ru: { title: `Кампания отправлена: ${name}`, message: `${by}отправлено получателям ${sent} из ${total}` },
    en: { title: `Campaign sent: ${name}`, message: `${by}sent to ${sent} of ${total} recipients` },
  })
}

/** Why a campaign was refused, by the code `send-campaign.ts` answers with; a refusal without one keeps the server's sentence. */
function campaignRefusal(refusal: Record<string, unknown>): Record<Locale, string> {
  const raw = typeof refusal.error === "string" && refusal.error ? `${refusal.error.replace(/\.$/, "")}.` : null
  const fields = Array.isArray(refusal.fields) ? refusal.fields.map((field) => `{{${String(field)}}}`).join(", ") : ""
  const channel = channelName(typeof refusal.channel === "string" ? refusal.channel : "")
  const reasons: Record<string, Record<Locale, string>> = {
    SEGMENT_MISSING: { az: "Seqment seçilməyib və ya silinib.", ru: "Сегмент не выбран или удалён.", en: "The segment is not chosen or was deleted." },
    SOURCE_MISSING: { az: "Alıcıların mənbəyi seçilməyib.", ru: "Не выбран источник получателей.", en: "The recipient source is not chosen." },
    UNFILLED_FIELDS: { az: `Mətndə doldurulmayan sahələr var: ${fields}.`, ru: `В тексте есть поля без значения: ${fields}.`, en: `The text has fields with no value: ${fields}.` },
    MAIL_NOT_CONNECTED: { az: "Şirkətin poçtu qoşulmayıb.", ru: "Почта компании не подключена.", en: "The company's mail is not connected." },
    LETTER_EMPTY: { az: "Məktub boşdur.", ru: "Письмо пустое.", en: "The letter is empty." },
    NO_RECIPIENTS: { az: "Göndərmək üçün alıcı yoxdur.", ru: "Нет получателей.", en: "There are no recipients." },
    CHANNEL_NOT_CONNECTED: { az: `${channel} kanalı qoşulmayıb.`, ru: `Канал ${channel} не подключён.`, en: `${channel} is not connected.` },
    AUDIENCE_TOO_LARGE: { az: `Alıcı həddi aşılıb: ən çoxu ${refusal.limit}.`, ru: `Получателей больше предела: не больше ${refusal.limit}.`, en: `Too many recipients: ${refusal.limit} at most.` },
    WHATSAPP_QUALITY_RED: { az: "Meta nömrənin keyfiyyətini aşağı qiymətləndirir.", ru: "Meta оценивает качество номера как низкое.", en: "Meta rates the number's quality as low." },
    WHATSAPP_OVER_LIMIT: { az: `Meta-nın limiti aşılıb: 24 saatda ən çoxu ${refusal.limit} nəfər.`, ru: `Превышен лимит Meta: не больше ${refusal.limit} человек за 24 часа.`, en: `Over Meta's limit: ${refusal.limit} people in 24 hours at most.` },
  }
  return reasons[typeof refusal.code === "string" ? refusal.code : ""]
    ?? { az: raw ?? "Texniki xəta.", ru: raw ?? "Техническая ошибка.", en: raw ?? "A technical error." }
}

/** The CRM stopped a WhatsApp campaign halfway (lib/campaigns/whatsapp-pace); the rest waits for a person. */
export function campaignPausedNotice(campaign: { name: string; reason: PauseReason }): NoticeText {
  const reasons: Record<PauseReason, Record<Locale, string>> = {
    quality_dropped: { az: "Meta nömrənin keyfiyyətini aşağı saldı.", ru: "Meta понизила качество номера.", en: "Meta lowered the number's quality." },
    quality_red: { az: "Meta nömrənin keyfiyyətini aşağı qiymətləndirir.", ru: "Meta оценивает качество номера как низкое.", en: "Meta rates the number's quality as low." },
    spam_limit: { az: "Meta göndərişi məhdudlaşdırdı: alıcılar mesajları bloklayır və ya şikayət edir.", ru: "Meta ограничила отправку: получатели блокируют сообщения или жалуются.", en: "Meta limited the sending: recipients block the messages or complain." },
    policy_block: { az: "Meta qaydaların pozulmasına görə göndərişi müvəqqəti bağladı.", ru: "Meta временно закрыла отправку за нарушение правил.", en: "Meta temporarily blocked the sending for a policy violation." },
    account_locked: { az: "Meta WhatsApp hesabını bağladı.", ru: "Meta заблокировала аккаунт WhatsApp.", en: "Meta locked the WhatsApp account." },
    template_paused: { az: "Meta şablonu keyfiyyətinə görə müvəqqəti dayandırdı.", ru: "Meta приостановила шаблон из-за его качества.", en: "Meta paused the template because of its quality." },
    template_disabled: { az: "Meta şablonu keyfiyyətinə görə söndürdü.", ru: "Meta отключила шаблон из-за его качества.", en: "Meta disabled the template because of its quality." },
  }
  const reason = reasons[campaign.reason]
  return say({
    az: { title: `WhatsApp kampaniyası dayandırıldı: ${campaign.name}`, message: `${reason.az} Qalan alıcılara mesaj getmir. Kampaniyanı açın və qərar verin.` },
    ru: { title: `Рассылка WhatsApp остановлена: ${campaign.name}`, message: `${reason.ru} Остальным получателям сообщения не уходят. Откройте кампанию и решите, что дальше.` },
    en: { title: `WhatsApp campaign stopped: ${campaign.name}`, message: `${reason.en} The remaining recipients get nothing. Open the campaign and decide what to do.` },
  })
}

export function scheduledCampaignNotSentNotice(campaign: { name: string; refusal: Record<string, unknown> }): NoticeText {
  const reason = campaignRefusal(campaign.refusal)
  return say({
    az: { title: `Planlaşdırılmış kampaniya göndərilmədi: ${campaign.name}`, message: `${reason.az} Kampaniya qaralamalara qayıtdı: səbəbi aradan qaldırın və özünüz göndərin.` },
    ru: { title: `Запланированная кампания не отправлена: ${campaign.name}`, message: `${reason.ru} Кампания вернулась в черновики: устраните причину и отправьте её сами.` },
    en: { title: `Scheduled campaign not sent: ${campaign.name}`, message: `${reason.en} The campaign is back in drafts; fix the cause and send it manually.` },
  })
}

export function scheduledCampaignInterruptedNotice(campaign: { name: string }): NoticeText {
  return say({
    az: { title: `Planlaşdırılmış kampaniya yarımçıq qaldı: ${campaign.name}`, message: "Göndəriş yarıda dayandı. Bəzi alıcılar mesajı artıq almış ola bilər — yenidən göndərməzdən əvvəl yoxlayın." },
    ru: { title: `Запланированная кампания прервана: ${campaign.name}`, message: "Отправка остановилась на середине. Часть получателей уже могла получить сообщение — проверьте, прежде чем отправлять снова." },
    en: { title: `Scheduled campaign interrupted: ${campaign.name}`, message: "Sending stopped partway. Some recipients may already have the message — check before sending again." },
  })
}

export function surveyResponseNotice(survey: { name: string }): NoticeText {
  return say({
    az: { title: "Sorğuya yeni cavab", message: `«${survey.name}» sorğusuna yeni cavab gəldi` },
    ru: { title: "Новый ответ на опрос", message: `Пришёл ответ на опрос «${survey.name}»` },
    en: { title: "New survey response", message: `A new response was submitted to «${survey.name}»` },
  })
}

/** Somebody would not recommend the company (0–6 of 10). */
export function surveyLowScoreNotice(answer: { name: string; score: number; client: string | null; comment: string | null }): NoticeText {
  const tail = answer.comment ? `: ${answer.comment.slice(0, 300)}` : ""
  return say({
    az: { title: `Aşağı bal: 10-dan ${answer.score}`, message: `«${answer.name}» sorğusu. ${answer.client || "Adını yazmayan müştəri"}${tail}` },
    ru: { title: `Низкая оценка: ${answer.score} из 10`, message: `Опрос «${answer.name}». ${answer.client || "Клиент не назвался"}${tail}` },
    en: { title: `A low score: ${answer.score} of 10`, message: `Survey «${answer.name}». ${answer.client || "The client gave no name"}${tail}` },
  })
}

// ── Loyalty ────────────────────────────────────────────────────────────────

export function loyaltyTierNotice(input: { tier: string | null | undefined }): NoticeText {
  return say({
    az: { title: "Loyallıq səviyyəsi dəyişdi", message: `Üzvün yeni səviyyəsi: ${input.tier || "təyin olunmayıb"}` },
    ru: { title: "Уровень лояльности изменён", message: `Новый уровень участника: ${input.tier || "не задан"}` },
    en: { title: "Loyalty tier changed", message: `The member's new tier: ${input.tier || "not set"}` },
  })
}

export function loyaltyRedeemedNotice(input: { points: number }): NoticeText {
  return say({
    az: { title: "Loyallıq xalları silindi", message: `Üzvün hesabından silinən xallar: ${input.points}` },
    ru: { title: "Баллы лояльности списаны", message: `Со счёта участника списано баллов: ${input.points}` },
    en: { title: "Loyalty points redeemed", message: `Points redeemed from a member's account: ${input.points}` },
  })
}

// ── What the AI did by itself ──────────────────────────────────────────────

export function ticketAutoAcknowledgedNotice(ticket: { number: string; subject: string; slaPercent: number }): NoticeText {
  const { number, subject, slaPercent } = ticket
  return say({
    az: { title: `Avtomatik cavab göndərildi: ${number}`, message: `AI «${subject}» biletinə cavab verdi (SLA vaxtının ${slaPercent} faizi keçib)` },
    ru: { title: `Отправлен автоответ: ${number}`, message: `AI ответил по тикету «${subject}» (прошло ${slaPercent}% срока SLA)` },
    en: { title: `Auto-acknowledged: ${number}`, message: `AI auto-responded to «${subject}» (SLA ${slaPercent}% elapsed)` },
  })
}

export function dealNeedsFollowUpNotice(deal: { name: string; days: number }): NoticeText {
  return say({
    az: { title: "AI: müştəri ilə əlaqə saxlamaq vaxtıdır", message: `«${deal.name}» sövdələşməsində ${daysIn.az(deal.days)}dür heç nə baş vermir` },
    ru: { title: "AI: пора связаться с клиентом", message: `В сделке «${deal.name}» ничего не происходит ${daysIn.ru(deal.days)}` },
    en: { title: "AI: Follow-up needed", message: `«${deal.name}» has had no activity for ${daysIn.en(deal.days)}` },
  })
}

export function paymentReminderStartedNotice(invoice: { number: string; company: string; days: number }): NoticeText {
  const { number, company, days } = invoice
  return say({
    az: { title: "Ödəniş xatırlatmaları başladı", message: `${number} nömrəli hesab-faktura (${company}) ${daysIn.az(days)} gecikir — müştəri xatırlatma zəncirinə qoşuldu` },
    ru: { title: "Запущены напоминания об оплате", message: `Счёт ${number} (${company}) просрочен на ${daysIn.ru(days)} — клиент записан в цепочку напоминаний` },
    en: { title: "Payment reminders started", message: `Invoice ${number} (${company}) is ${daysIn.en(days)} overdue — enrolled in the reminder journey` },
  })
}

/** The advisor's own words when it has them. */
export function advisorAlertNotice(alert: { title?: unknown; message?: unknown }): NoticeText {
  const own = (value: unknown, words: string) => (typeof value === "string" && value ? value : words)
  return say({
    az: { title: own(alert.title, "AI məsləhətçinin xəbərdarlığı"), message: own(alert.message, "AI məsləhətçi diqqət tələb edən məsələ tapdı.") },
    ru: { title: own(alert.title, "Сигнал AI-советника"), message: own(alert.message, "AI-советник нашёл то, что требует внимания.") },
    en: { title: own(alert.title, "Advisor alert"), message: own(alert.message, "Advisor detected an item that needs attention.") },
  })
}

/** `reasoning` is what the AI wrote about the ticket; the phrases are the customer's. */
export function unhappyCustomerNotice(ticket: { number: string; reasoning?: string | null; phrases: string[] }): NoticeText {
  const message = (nothingSaid: string, label: string) =>
    `${(ticket.reasoning || nothingSaid).replace(/\.$/, "")}.${ticket.phrases.length ? ` ${label}: ${ticket.phrases.join(" · ")}` : ""}`
  return say({
    az: { title: `⚠️ Narazı müştəri: ${ticket.number}`, message: message("AI müştərinin narazı olduğunu gördü", "Müştərinin sözləri") },
    ru: { title: `⚠️ Недовольный клиент: ${ticket.number}`, message: message("AI заметил, что клиент недоволен", "Слова клиента") },
    en: { title: `⚠️ Negative sentiment: ${ticket.number}`, message: message("AI detected a frustrated customer", "Key phrases") },
  })
}

export function viralMentionNotice(mention: { author: string | null | undefined; platform: string; reach: number; engagement: number; negative: boolean }): NoticeText {
  const platform = channelName(mention.platform)
  const { author, reach, engagement, negative } = mention
  return say({
    az: { title: `🚨 Viral paylaşım: ${author || "müəllif naməlumdur"}, ${platform}`, message: `Əhatə: ${reach} · reaksiyalar: ${engagement}${negative ? " · mənfi rəy" : ""}` },
    ru: { title: `🚨 Вирусный пост: ${author || "автор неизвестен"}, ${platform}`, message: `Охват: ${reach} · реакций: ${engagement}${negative ? " · негативный отзыв" : ""}` },
    en: { title: `🚨 Viral: ${author || "unknown author"} on ${platform}`, message: `Reach: ${reach} · engagement: ${engagement}${negative ? " · negative" : ""}` },
  })
}

export function creditLimitNotice(company: { name: string; outstanding: number | string; limit: number | string; currency: string; percentUsed: number }): NoticeText {
  const { name, currency } = company
  const debt = `${company.outstanding} ${currency}`
  const limit = `${company.limit} ${currency}`
  const percent = Math.round(company.percentUsed * 100)
  return say({
    az: { title: `💳 Kredit limiti: ${name}`, message: `Borc ${debt} — kredit limitinin ${percent} faizi (limit ${limit}).` },
    ru: { title: `💳 Кредитный лимит: ${name}`, message: `Долг ${debt} — это ${percent}% кредитного лимита (${limit}).` },
    en: { title: `💳 Credit limit: ${name}`, message: `Outstanding ${debt} is ${percent}% of the credit limit (${limit}).` },
  })
}

export function hotLeadNotice(lead: { name: string | null | undefined; score: number | string }): NoticeText {
  return say({
    az: { title: `🔥 İsti lid: ${lead.name || "adsız"}`, message: `Bal: ${lead.score}. AI bu lidi sizə verdi.` },
    ru: { title: `🔥 Горячий лид: ${lead.name || "без имени"}`, message: `Оценка: ${lead.score}. AI передал этот лид вам.` },
    en: { title: `🔥 Hot lead: ${lead.name || "unknown"}`, message: `Score: ${lead.score}. The AI gave this lead to you.` },
  })
}

/** The approved actions of `ai-auto-actions` and of the advisor; one without words here is said by its code. */
const AI_ACTION: Record<string, Record<Locale, string>> = {
  create_task: { az: "tapşırıq yaradıldı", ru: "создана задача", en: "a task was created" },
  create_alert: { az: "xəbərdarlıq göndərildi", ru: "отправлен сигнал", en: "an alert was sent" },
  create_note: { az: "qeyd yazıldı", ru: "записана заметка", en: "a note was written" },
  draft_followup: { az: "müştəriyə məktub qaralaması hazırlandı", ru: "подготовлен черновик письма клиенту", en: "a follow-up letter was drafted" },
  suggest_budget_change: { az: "büdcə dəyişikliyi təklif olundu", ru: "предложено изменение бюджета", en: "a budget change was suggested" },
  send_template: { az: "müştəriyə cavab göndərildi", ru: "клиенту отправлен ответ", en: "a reply was sent to the customer" },
  enroll_journey: { az: "müştəri xatırlatma zəncirinə qoşuldu", ru: "клиент записан в цепочку напоминаний", en: "the customer was enrolled in the reminder journey" },
  escalate_ticket: { az: "bilet rəhbərə ötürüldü", ru: "тикет передан руководителю", en: "a ticket was escalated" },
  support_escalation: { az: "bilet rəhbərə ötürüldü", ru: "тикет передан руководителю", en: "a ticket was escalated" },
  kb_close_ticket: { az: "biletə bilik bazasından cavab verildi", ru: "на тикет отвечено статьёй базы знаний", en: "a ticket was answered from the knowledge base" },
  post_social_reply: { az: "sosial şəbəkədə cavab yazıldı", ru: "отправлен ответ в соцсети", en: "a social reply was posted" },
  viral_alert: { az: "viral paylaşım haqqında xəbər verildi", ru: "сообщено о вирусном посте", en: "a viral post was reported" },
  credit_warning: { az: "kredit limiti haqqında xəbər verildi", ru: "предупреждение о кредитном лимите", en: "a credit limit warning was sent" },
  merge_contact: { az: "təkrar kontaktlar birləşdirildi", ru: "объединены дубли контактов", en: "duplicate contacts were merged" },
  advance_deal_stage: { az: "sövdələşmə növbəti mərhələyə keçdi", ru: "сделка переведена на следующий этап", en: "a deal moved to the next stage" },
  triage_ticket: { az: "biletin kateqoriyası və prioriteti təyin olundu", ru: "тикету заданы категория и приоритет", en: "a ticket was triaged" },
  priority_update: { az: "biletin prioriteti dəyişdi", ru: "изменён приоритет тикета", en: "a ticket's priority was changed" },
  assign_ticket_owner: { az: "biletə məsul şəxs təyin olundu", ru: "тикету назначен ответственный", en: "a ticket was assigned" },
  assign_task: { az: "tapşırığa icraçı təyin olundu", ru: "задаче назначен исполнитель", en: "a task was assigned" },
  assign_owner: { az: "məsul şəxs təyin olundu", ru: "назначен ответственный", en: "an owner was assigned" },
  reassign_lead: { az: "lid başqa əməkdaşa verildi", ru: "лид передан другому сотруднику", en: "a lead was reassigned" },
  send_meeting_recap: { az: "görüşün xülasəsi müştəriyə göndərildi", ru: "клиенту отправлено резюме встречи", en: "a meeting recap was sent" },
  send_renewal_proposal: { az: "müqavilənin uzadılması təklifi hazırlandı", ru: "подготовлено предложение о продлении договора", en: "a renewal proposal was prepared" },
  invoice_reminder: { az: "ödəniş xatırlatması üçün tapşırıq yaradıldı", ru: "создана задача напомнить об оплате", en: "a payment reminder task was created" },
  contract_review: { az: "müqaviləyə baxış üçün tapşırıq yaradıldı", ru: "создана задача проверить договор", en: "a contract review task was created" },
  campaign_review: { az: "kampaniyaya baxış üçün tapşırıq yaradıldı", ru: "создана задача проверить кампанию", en: "a campaign review task was created" },
  flag_route_issue: { az: "marşrut problemi üzrə tapşırıq yaradıldı", ru: "создана задача по проблеме маршрута", en: "a route issue task was created" },
  kpi_plan_review: { az: "KPI planına baxış üçün tapşırıq yaradıldı", ru: "создана задача проверить план KPI", en: "a KPI plan review task was created" },
}

export function aiActionExecutedNotice(input: { actionType: string }): NoticeText {
  const action = (locale: Locale) => AI_ACTION[input.actionType]?.[locale] ?? input.actionType
  return say({
    az: { title: "AI əməliyyatı icra olundu", message: `Təsdiqlənmiş AI əməliyyatı: ${action("az")}` },
    ru: { title: "Действие AI выполнено", message: `Одобренное действие AI: ${action("ru")}` },
    en: { title: "AI action executed", message: `Approved AI action: ${action("en")}` },
  })
}

/** The morning digest: the bell's title, the letter's, and what stands around the AI's own text in the letter. */
export const DAILY_BRIEFING: Record<Locale, { title: string; hello: (name: string) => string; madeBy: string; open: string }> = {
  az: { title: "Gündəlik AI icmalı", hello: (name) => `Salam, ${name}!`, madeBy: "Da Vinci AI hazırlayıb", open: "CRM-i açın" },
  ru: { title: "Ежедневная AI-сводка", hello: (name) => `Здравствуйте, ${name}!`, madeBy: "Подготовил Da Vinci AI", open: "Открыть CRM" },
  en: { title: "Daily AI Briefing", hello: (name) => `Hi ${name},`, madeBy: "Generated by Da Vinci AI", open: "Open CRM" },
}

export const dailyBriefingNotice = (briefing: string): NoticeText => (locale) => ({ title: (DAILY_BRIEFING[locale] ?? DAILY_BRIEFING[defaultLocale]).title, message: briefing })

/** What «send a test» on the digest settings delivers: an example of each digest, with made-up figures. */
const DIGEST_SAMPLE: Record<"daily_briefing" | "anomaly_alert" | "renewal", NoticeText> = {
  daily_briefing: say({
    az: { title: DAILY_BRIEFING.az.title, message: "📊 Gündəlik icmal (nümunə)\n• Dünən 3 yeni lid (ortadan 2 çox)\n• 125 000 məbləğində sövdələşmə təklif mərhələsinə keçdi\n• 2 biletin SLA vaxtı bitmək üzrədir\n• AI tövsiyə edir: bu gün «Nümunə» MMC ilə əlaqə saxlayın" },
    ru: { title: DAILY_BRIEFING.ru.title, message: "📊 Ежедневная сводка (пример)\n• Вчера 3 новых лида (на 2 больше среднего)\n• Сделки на 125 000 перешли на этап предложения\n• У 2 тикетов подходит срок SLA\n• AI советует: сегодня свяжитесь с ООО «Пример»" },
    en: { title: DAILY_BRIEFING.en.title, message: "📊 Daily briefing (sample)\n• 3 new leads yesterday (+2 vs average)\n• Deals worth 125,000 advanced to Proposal\n• 2 tickets approaching SLA\n• AI recommends: follow up with Sample LLC today" },
  }),
  anomaly_alert: say({
    az: { title: "Anomaliya siqnalı", message: "⚠️ Anomaliya aşkarlandı (nümunə)\n• Son 3 gündə satış hunisi 30 faiz azalıb\n• Qazanılan sövdələşmələrin payı 12 faizdən aşağı düşüb (adətən 24 faiz)\n• Tövsiyə: sövdələşmələrin hansı mərhələdə qaldığını yoxlayın" },
    ru: { title: "Сигнал об аномалии", message: "⚠️ Обнаружена аномалия (пример)\n• Воронка за 3 дня сократилась на 30%\n• Доля выигранных сделок ниже 12% (обычно 24%)\n• Совет: проверьте, на каком этапе застревают сделки" },
    en: { title: "Anomaly Alert", message: "⚠️ Anomaly detected (sample)\n• Pipeline drop of 30% in the last 3 days\n• Win rate fell below 12% (baseline 24%)\n• Suggested action: check which stage the deals are stuck at" },
  }),
  renewal: say({
    az: { title: "Müqavilənin uzadılması", message: "📅 Uzadılma xatırlatması (nümunə)\n• «Nümunə» MMC ilə müqavilə 30 günə bitir\n• Məbləğ: 480 000\n• Tövsiyə: bu həftə müştəri ilə uzadılma barədə danışın" },
    ru: { title: "Продление договора", message: "📅 Напоминание о продлении (пример)\n• Договор с ООО «Пример» закончится через 30 дней\n• Сумма: 480 000\n• Совет: поговорите с клиентом о продлении на этой неделе" },
    en: { title: "Renewal Reminder", message: "📅 Renewal reminder (sample)\n• The contract with Sample LLC ends in 30 days\n• Value: 480,000\n• Suggested action: schedule a renewal call this week" },
  }),
}

/** `checks` — the line the letter adds above the sample. */
export function digestSample(digest: keyof typeof DIGEST_SAMPLE, organization: string, locale: Locale): NoticeWords & { checks: string } {
  const sample = DIGEST_SAMPLE[digest](locale)
  const words = {
    az: { test: "Test", checks: "Bu, çatdırılma kanalını yoxlamaq üçün test mesajıdır." },
    ru: { test: "Тест", checks: "Это тестовое сообщение для проверки канала доставки." },
    en: { test: "Test", checks: "This is a test message to check the delivery channel." },
  }[locale]
  return { title: `🧪 ${words.test}: ${sample.title} — ${organization}`, message: sample.message, checks: words.checks }
}

export function negativeSpikeNotice(input: { count: number; perHour: string }): NoticeText {
  return say({
    az: { title: "Mənfi rəylər kəskin artıb", message: `Son bir saatda mənfi rəy: ${input.count} (adətən saatda ${input.perHour}).` },
    ru: { title: "Всплеск негатива", message: `Негативных упоминаний за последний час: ${input.count} (обычно ${input.perHour} в час).` },
    en: { title: "Negative sentiment spike", message: `${input.count} negative mentions in the last hour (baseline ${input.perHour}/h).` },
  })
}

/** An automation rule with no words of its own. */
export function automationNotice(rule: { title?: unknown; message?: unknown; about: string | null | undefined }): NoticeText {
  const own = (value: unknown, words: string) => (value ? String(value) : words)
  return say({
    az: { title: own(rule.title, "Avtomatlaşdırma"), message: own(rule.message, `Qayda işlədi: ${rule.about || "ad göstərilməyib"}`) },
    ru: { title: own(rule.title, "Автоматизация"), message: own(rule.message, `Сработало правило: ${rule.about || "без названия"}`) },
    en: { title: own(rule.title, "Automation"), message: own(rule.message, `A rule was triggered for ${rule.about || "an item"}`) },
  })
}

// ── Promises to customers and calls ────────────────────────────────────────

export function promiseToCustomerNotice(promise: { task: string }): NoticeText {
  return say({
    az: { title: "Müştəriyə verilən söz", message: promise.task },
    ru: { title: "Обещание клиенту", message: promise.task },
    en: { title: "A promise to a customer", message: promise.task },
  })
}

/** The letter about the same promise. */
export const PROMISE_LETTER: Record<Locale, { subject: (task: string) => string; statedByCustomer: string; standard: string }> = {
  az: { subject: (task) => `Zəngdən sonra öhdəlik: ${task}`, statedByCustomer: "Müştərinin dediyi vaxt", standard: "Son tarix (standart)" },
  ru: { subject: (task) => `Обещание после звонка: ${task}`, statedByCustomer: "Время, которое назвал клиент", standard: "Срок (стандартный)" },
  en: { subject: (task) => `A promise after a call: ${task}`, statedByCustomer: "The time the customer named", standard: "Due (standard)" },
}

/** The promise came due: first whoever made it is told, after a grace period — the managers. */
export function promiseLateNotice(promise: { task: string; tell: "assignee" | "manager" }): NoticeText {
  const toManager = promise.tell === "manager"
  return say({
    az: { title: toManager ? "Öhdəlik icra olunmayıb" : "Müştəriyə verilən söz gecikir", message: promise.task },
    ru: { title: toManager ? "Обещание клиенту не выполнено" : "Обещание клиенту опаздывает", message: promise.task },
    en: { title: toManager ? "A promise to a customer was not kept" : "A promise to a customer is late", message: promise.task },
  })
}

export function callbackUnansweredNotice(): NoticeText {
  return say({
    az: { title: "Yarımçıq söhbət", message: "Avtomatik geri zəng cavabsız qaldı — müştəriyə zəng edin." },
    ru: { title: "Разговор прервался", message: "На автоматический обратный звонок не ответили — позвоните клиенту." },
    en: { title: "An unfinished conversation", message: "The automatic call-back was not answered — call the customer." },
  })
}

/** `personal` — the caller asked for this very person; else somebody has to take the call over from the AI. */
export function callNeedsPersonNotice(call: { personal: boolean; name: string }): NoticeText {
  const { personal, name } = call
  return say({
    az: personal
      ? { title: "Müştəri sizi soruşub", message: `Müştəri sizi soruşub — ${name}` }
      : { title: "Zəngdən sonra insan lazımdır", message: `Müştəri əməkdaşla danışmaq istəyir — ${name}` },
    ru: personal
      ? { title: "Вас спрашивал клиент", message: `Вас спрашивал клиент — ${name}` }
      : { title: "После звонка нужен человек", message: `Клиент хочет поговорить с сотрудником — ${name}` },
    en: personal
      ? { title: "A customer asked for you", message: `A customer asked for you — ${name}` }
      : { title: "A call needs a person", message: `The customer wants to talk to an employee — ${name}` },
  })
}

/**
 * «Razı deyiləm» under an answer of a call's quality checklist: the employee waits for a supervisor's decision.
 * Who it is and nothing of what they wrote — a push is read on a locked screen.
 */
export function checklistDisputeNotice(dispute: { operator: string | null }): NoticeText {
  const who = dispute.operator?.trim() || null
  return say({
    az: { title: "Əməkdaş cavabla razı deyil", message: `${who ?? "Əməkdaş"} zəngin keyfiyyət siyahısındakı cavabla razı deyil. Qərarınızı gözləyir.` },
    ru: { title: "Сотрудник не согласен с ответом", message: `${who ?? "Сотрудник"}: несогласие с ответом в чек-листе качества звонка. Ждёт вашего решения.` },
    en: { title: "An employee disagrees with an answer", message: `${who ?? "An employee"} disagrees with an answer in a call's quality checklist. It waits for your decision.` },
  })
}

/** The customer said on a call that they will complain. When and with whom; their words stand in the call's card. */
export function complaintOnCallNotice(call: { at: string; ai: boolean; operator: string | null }): NoticeText {
  const { at, ai } = call
  const who = call.operator?.trim() || null
  return say({
    az: { title: "Müştəri şikayət etmək istəyir", message: `Zəng ${at}${ai ? ", AI operatorla" : who ? `, əməkdaş: ${who}` : ""}. Müştərinin sözləri zəngin kartındadır.` },
    ru: { title: "Клиент хочет пожаловаться", message: `Звонок ${at}${ai ? ", с ИИ-оператором" : who ? `, сотрудник: ${who}` : ""}. Слова клиента — в карточке звонка.` },
    en: { title: "A customer wants to complain", message: `Call on ${at}${ai ? ", with the AI operator" : who ? `, employee: ${who}` : ""}. The customer's words are in the call's card.` },
  })
}

/** Monday's report on calls. The letter with the numbers is in the mail; the notice opens it in the section. */
export function callsWeeklyReportNotice(report: { period: string; analysed: number; attention: number }): NoticeText {
  const { period, analysed, attention } = report
  return say({
    az: { title: "Zənglərin həftəlik hesabatı", message: `${period}. Təhlil edilib: ${analysed}. Baxılmalı zənglər: ${attention}.` },
    ru: { title: "Недельный отчёт по звонкам", message: `${period}. Разобрано звонков: ${analysed}. Стоит посмотреть: ${attention}.` },
    en: { title: "Weekly report on calls", message: `${period}. Calls analysed: ${analysed}. Worth a look: ${attention}.` },
  })
}

/** Monday's letter about the money ahead. The bell says no sum: a push is read on a locked screen. */
export function moneyWeeklyNotice(state: "short" | "low" | "enough"): NoticeText {
  const text = {
    short: { az: "Növbəti 13 həftədə pul çatmayan həftə var.", ru: "В ближайшие 13 недель есть неделя, когда денег не хватит.", en: "There is a week in the next 13 when the money runs short." },
    low: { az: "Növbəti 13 həftədə pul ehtiyatdan aşağı düşür.", ru: "В ближайшие 13 недель денег станет меньше запаса.", en: "In the next 13 weeks the money falls below the reserve." },
    enough: { az: "Növbəti 13 həftə pul çatır.", ru: "На ближайшие 13 недель денег хватает.", en: "The money lasts the next 13 weeks." },
  }[state]
  return say({
    az: { title: "Həftəlik pul hesabatı", message: text.az },
    ru: { title: "Деньги за неделю", message: text.ru },
    en: { title: "The week's money", message: text.en },
  })
}

/** The night's check of the books found what was in order before (ERP card 048). Whose books and which month; what exactly is on the screen, not on a locked phone. */
export function expressFoundNotice(found: { organization: string; month: string; count: number }): NoticeText {
  const { organization, count } = found
  const month = (locale: Locale) => formatDate(`${found.month}-01T00:00:00Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" }).toLocaleLowerCase(locale).replace(/ г\.$/, "")
  return say({
    az: { title: "Uçotun yoxlanması: baxmaq lazımdır", message: `${organization}, ${month("az")}. Yeni tapılan: ${count}. Nəyi düzəltmək lazım olduğu orada yazılıb.` },
    ru: { title: "Проверка учёта: есть на что посмотреть", message: `${organization}, ${month("ru")}. Новых находок: ${count}. Там же написано, что исправить.` },
    en: { title: "Check of the books: something to look at", message: `${organization}, ${formatDate(`${found.month}-01T00:00:00Z`, "en", { month: "long", year: "numeric", timeZone: "UTC" })}. New: ${count}. It says there what to put right.` },
  })
}
/** The night was asked for and did not come: a check that is off must not pass for a clean one. */
export function expressMissedNotice({ organization, last }: { organization: string; last: string | null }): NoticeText {
  const day = (locale: Locale) => formatDate(`${last}T00:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" })
  return say({
    az: { title: "Gecə yoxlaması keçmədi", message: `${organization}. ${last ? `Sonuncu dəfə ${day("az")} yoxlanıb.` : "Hələ bir dəfə də yoxlanmayıb."} Açın və «Yoxla» düyməsini basın.` },
    ru: { title: "Ночная проверка учёта не прошла", message: `${organization}. ${last ? `Последний раз проверяли ${day("ru")}.` : "Ни одной проверки ещё не было."} Откройте и нажмите «Проверить».` },
    en: { title: "The night check of the books did not run", message: `${organization}. ${last ? `Last checked on ${day("en")}.` : "It has not been checked yet."} Open it and press “Check”.` },
  })
}

/** Goods that will run out before new ones come (ERP card 047c): the first three by name, the rest by number. */
export function supplyOrderNotice({ count, names }: { count: number; names: readonly string[] }): NoticeText {
  const list = names.slice(0, 3).join(", "), rest = Math.max(0, count - 3)
  const ru = { one: "товар", few: "товара" }[russianPlural.select(count) as "one" | "few"] ?? "товаров"
  return say({
    az: { title: `${count} məhsul sifariş olunmalıdır`, message: `${list}${rest ? ` və daha ${rest}` : ""}. Yoxsa yenisi gələnə qədər qurtarar.` },
    ru: { title: `${count} ${ru} пора заказать`, message: `${list}${rest ? ` и ещё ${rest}` : ""}. Иначе закончится раньше, чем приедет новый.` },
    en: { title: `${count} ${count === 1 ? "item has" : "items have"} to be ordered`, message: `${list}${rest ? ` and ${rest} more` : ""}. Or it runs out before the new one comes.` },
  })
}

/** Goods kept for customers end tomorrow or today (ERP card 047f): whoever promised them decides — a longer day, or free. */
export function reserveEndsNotice({ customers, last }: { customers: readonly string[]; last: "today" | "tomorrow" }): NoticeText {
  const list = customers.slice(0, 3).join(", "), rest = Math.max(0, customers.length - 3)
  return say({
    az: { title: last === "today" ? "Saxlanılan malın vaxtı bu gün bitir" : "Saxlanılan malın vaxtı sabah bitir", message: `${list}${rest ? ` və daha ${rest}` : ""}. Uzadın, yoxsa mal sərbəst olacaq.` },
    ru: { title: last === "today" ? "Сегодня кончается срок отложенного товара" : "Завтра кончается срок отложенного товара", message: `${list}${rest ? ` и ещё ${rest}` : ""}. Продлите, или товар станет свободным.` },
    en: { title: last === "today" ? "Goods kept for a customer are free after today" : "Goods kept for a customer are free after tomorrow", message: `${list}${rest ? ` and ${rest} more` : ""}. Keep them longer, or anybody may take them.` },
  })
}
/** A colleague let the goods go (ERP card 047f): whoever promised them hears it at once. */
export function reserveReleasedNotice({ who, customer }: { who: string; customer: string }): NoticeText {
  return say({
    az: { title: "Saxladığınız mal sərbəst buraxıldı", message: `${customer}. Buraxan: ${who}.` },
    ru: { title: "Отложенный вами товар отпустили", message: `${customer}. Отпустил(а): ${who}.` },
    en: { title: "The goods you kept were let go", message: `${customer}. By ${who}.` },
  })
}

/** Monday's report on what was written about the brands. The letter is in the mail; the notice opens the same week. */
export function socialWeeklyReportNotice(report: { period: string; total: number; bad: number }): NoticeText {
  const { period, total, bad } = report
  return say({
    az: { title: "Brendlər haqqında həftəlik hesabat", message: `${period}. Tapılan yazılar: ${total}. Narazı: ${bad}.` },
    ru: { title: "Недельный отчёт о брендах", message: `${period}. Найдено записей: ${total}. Недовольных: ${bad}.` },
    en: { title: "Weekly report on the brands", message: `${period}. Posts found: ${total}. Unhappy: ${bad}.` },
  })
}

/** Something bad was written about a brand. Nothing of its words: the push is read on a locked screen. */
export function socialComplaintNotice(found: { count: number; brands: string[]; places: string[]; author: string | null }): NoticeText {
  const { count, brands, places, author } = found
  const where = (sites: string) => [...brands, places.map((place) => (place === "web" ? sites : place)).join(", "), ...(author ? [author] : [])].filter(Boolean).join(" · ")
  return say({
    az: { title: count === 1 ? "Yeni narazı yazı" : `Yeni narazı yazılar: ${count}`, message: where("Xəbər saytları") },
    ru: { title: count === 1 ? "Новая недовольная запись" : `Новые недовольные записи: ${count}`, message: where("Новостные сайты") },
    en: { title: count === 1 ? "A new unhappy post" : `New unhappy posts: ${count}`, message: where("News sites") },
  })
}

// ── Tasks, territories, contract requests ──────────────────────────────────

/** `words` — the message itself, as the colleague wrote it. */
export function taskMentionNotice(mention: { author: string; task: string; words: string }): NoticeText {
  const { author, task, words } = mention
  return say({
    az: { title: `${author} sizi qeyd etdi: ${task}`, message: words },
    ru: { title: `Вас упомянули в задаче — ${author}: ${task}`, message: words },
    en: { title: `${author} mentioned you: ${task}`, message: words },
  })
}

export function recurringTaskFailedNotice(task: { title: string }): NoticeText {
  return say({
    az: { title: "Təkrarlanan tapşırıq yaradılmadı", message: `«${task.title}» tapşırığının növbətisi yaradılmadı — təkrarlanma dayanmış ola bilər.` },
    ru: { title: "Повторяющаяся задача не создана", message: `Следующая задача «${task.title}» не создалась — повтор мог остановиться.` },
    en: { title: "Recurring task was not created", message: `The next «${task.title}» could not be created — the series may have stopped.` },
  })
}

export function territoryCompanyNotice(input: { company: string; territory: string }): NoticeText {
  const message = `«${input.company}» → ${input.territory}`
  return say({
    az: { title: "Ərazinizdə yeni şirkət", message },
    ru: { title: "Новая компания на вашей территории", message },
    en: { title: "A new company in your territory", message },
  })
}

export function contractRequestNotice(form: { name: string }): NoticeText {
  return say({
    az: { title: `Yeni müqavilə sorğusu: ${form.name}`, message: "Müqavilə sorğusu göndərildi. Müqavilənin qaralaması yaradılıb və baxılmasını gözləyir." },
    ru: { title: `Новая заявка на договор: ${form.name}`, message: "Пришла заявка на договор. Черновик договора создан и ждёт обработки." },
    en: { title: `New contract request: ${form.name}`, message: "A contract request was submitted. A draft contract was created and is waiting to be processed." },
  })
}

/** Another module asked for a contract: it is made, or a requisite is lacking (src/lib/clm/contract-requests.ts). */
export function moduleContractNotice(input: { source: string; party: string; contract: string | null }): NoticeText {
  const { source, party, contract } = input
  return say(contract ? {
    az: { title: `Müqavilənin qaralaması hazırdır: ${contract}`, message: `${party}. ${source} üzrə özü yaradılıb: baxın və imzaya göndərin.` },
    ru: { title: `Черновик договора готов: ${contract}`, message: `${party}. Создан сам по ${source}: проверьте и отправьте на подпись.` },
    en: { title: `The draft contract is ready: ${contract}`, message: `${party}. Made by itself for ${source}: check it and send it for signature.` },
  } : {
    az: { title: `Müqavilə gözləyir: ${party}`, message: `${source} üzrə müqavilə lazımdır, amma rekvizit çatmır. Açın və doldurun.` },
    ru: { title: `Ждёт договор: ${party}`, message: `Нужен договор по ${source}, но не хватает реквизита. Откройте и заполните.` },
    en: { title: `A contract is waiting: ${party}`, message: `${source} needs a contract, but a requisite is missing. Open it and fill it in.` },
  })
}

// ── Orders and the industry modules ────────────────────────────────────────

export function orderReturnNotice(input: { rma: string; order: string }): NoticeText {
  return say({
    az: { title: "Sifarişə qaytarma", message: `${input.order} sifarişi üzrə ${input.rma} qaytarması qeydə alındı` },
    ru: { title: "Возврат по заказу", message: `Оформлен возврат ${input.rma} по заказу ${input.order}` },
    en: { title: "Order return filed", message: `Return ${input.rma} filed for order ${input.order}` },
  })
}

export function orderShippedNotice(input: { order: string }): NoticeText {
  return say({
    az: { title: "Sifariş göndərildi", message: `${input.order} sifarişi üzrə göndəriş yaradıldı` },
    ru: { title: "Заказ отправлен", message: `Создана отгрузка по заказу ${input.order}` },
    en: { title: "Order shipped", message: `Shipment created for order ${input.order}` },
  })
}

/** An employee asks HR for a certificate (src/lib/mtm/certificates-store.ts). Which one is said: it is a request, not a secret. */
export function certificateAskedNotice(ask: { name: string; kind: "work" | "pay" }): NoticeText {
  return say({
    az: { title: "Arayış istəyir", message: `${ask.name}: ${ask.kind === "pay" ? "əmək haqqı barədə arayış" : "iş yerindən arayış"} istəyir` },
    ru: { title: "Просит справку", message: `${ask.name} просит ${ask.kind === "pay" ? "справку о зарплате" : "справку с места работы"}` },
    en: { title: "Asks for a certificate", message: `${ask.name} asks for ${ask.kind === "pay" ? "a salary certificate" : "a certificate of employment"}` },
  })
}

/** An employee answered what HR asked for their personal file, or reports a change (src/lib/mtm/file-requests-store.ts). What is in it is not said. */
export function fileAnswersNotice(sent: { name: string; change: boolean }): NoticeText {
  return say(sent.change ? {
    az: { title: "Məlumatı dəyişib", message: `${sent.name} şəxsi işində dəyişiklik bildirir` },
    ru: { title: "Сообщает об изменении", message: `${sent.name} сообщает об изменении в личном деле` },
    en: { title: "Reports a change", message: `${sent.name} reports a change in their personal file` },
  } : {
    az: { title: "Anketi doldurub", message: `${sent.name} cavablarını göndərib, yoxlamaq qalıb` },
    ru: { title: "Анкета заполнена", message: `${sent.name}: ответы пришли, осталось проверить` },
    en: { title: "The questions are answered", message: `${sent.name} sent the answers: they are left to check` },
  })
}

const DEADLINE_WORDS: Record<Locale, Record<"probation" | "contract" | "document", string>> = {
  az: { probation: "sınaq müddəti bitir", contract: "əmək müqaviləsi bitir", document: "şəxsiyyət sənədinin vaxtı bitir" },
  ru: { probation: "кончается испытательный срок", contract: "кончается трудовой договор", document: "кончается срок удостоверения" },
  en: { probation: "the trial period ends", contract: "the labour contract ends", document: "the identity document expires" },
}
/** Days HR must not miss (src/lib/mtm/personnel-deadlines-store.ts): one by name, several by their number and the first names. */
export function personnelDeadlinesNotice(list: ReadonlyArray<{ name: string; kind: "probation" | "contract" | "document"; dueOn: string }>): NoticeText {
  const line = (locale: Locale) => {
    const day = (value: string) => formatDate(`${value}T12:00:00.000Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" })
    return list.slice(0, 3).map((one) => `${one.name}: ${DEADLINE_WORDS[locale][one.kind]}, ${day(one.dueOn)}`).join("; ") + (list.length > 3 ? ` +${list.length - 3}` : "")
  }
  return say({
    az: { title: list.length > 1 ? `Yaxınlaşan müddətlər: ${list.length}` : "Müddət yaxınlaşır", message: line("az") },
    ru: { title: list.length > 1 ? `Сроки подходят: ${list.length}` : "Подходит срок", message: line("ru") },
    en: { title: list.length > 1 ? `Deadlines ahead: ${list.length}` : "A deadline is near", message: line("en") },
  })
}

export type HiringNoticeWhat = "applied" | "meeting" | "call" | "answer" | "agreed"
/** A vacancy's candidate waits for somebody (src/lib/mtm/hiring-store.ts). Never their name: a notice stays when they are erased. */
export function hiringNotice(what: HiringNoticeWhat, vacancy: string): NoticeText {
  const words = {
    applied: { az: "Yeni namizəd var", ru: "Новый кандидат", en: "A new candidate" },
    meeting: { az: "Bir saata müsahibəniz var", ru: "Через час встреча с кандидатом", en: "You meet a candidate in an hour" },
    call: { az: "Namizədə yenidən zəng edin", ru: "Перезвоните кандидату", en: "Call the candidate again" },
    answer: { az: "Namizəddən cavabı soruşun", ru: "Спросите у кандидата ответ", en: "Ask the candidate for an answer" },
    agreed: { az: "Namizəd razıdır, işə qəbul edin", ru: "Кандидат согласен, можно принимать", en: "The candidate said yes: take them on" },
  }[what]
  return say({ az: { title: words.az, message: vacancy }, ru: { title: words.ru, message: vacancy }, en: { title: words.en, message: vacancy } })
}

/** Nothing about the person in any of them: a notice for everybody must not carry a patient's or a citizen's name. */
const RECORD_FILED = {
  claim: say({
    az: { title: "Yeni sığorta iddiası", message: "Yeni sığorta iddiası qeydə alındı" },
    ru: { title: "Новая страховая претензия", message: "Подана новая страховая претензия" },
    en: { title: "New claim filed", message: "A new insurance claim has been filed" },
  }),
  patient: say({
    az: { title: "Yeni xəstə qeydi", message: "Yeni xəstə qeydi yaradıldı" },
    ru: { title: "Новая карта пациента", message: "Создана новая карта пациента" },
    en: { title: "New patient record", message: "A new patient record has been created" },
  }),
  outage: say({
    az: { title: "Qəza qeydə alındı", message: "Şəbəkədə yeni qəza qeydə alındı" },
    ru: { title: "Зарегистрирована авария", message: "Зарегистрирована новая авария в сети" },
    en: { title: "Outage reported", message: "A new outage has been reported" },
  }),
  subscriber: say({
    az: { title: "Yeni abunəçi", message: "Yeni media abunəçisi əlavə edildi" },
    ru: { title: "Новый подписчик", message: "Добавлен новый подписчик медиа" },
    en: { title: "New subscriber added", message: "A new media subscriber has been added" },
  }),
  publicCase: say({
    az: { title: "Yeni iş açıldı", message: "Dövlət sektoru üzrə yeni iş açıldı" },
    ru: { title: "Открыто новое дело", message: "Открыто новое дело госсектора" },
    en: { title: "New case opened", message: "A new public sector case has been opened" },
  }),
} satisfies Record<string, NoticeText>

export const recordFiledNotice = (record: keyof typeof RECORD_FILED): NoticeText => RECORD_FILED[record]

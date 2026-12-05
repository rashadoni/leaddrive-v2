import type { Locale } from "@/i18n/routing"

/**
 * The letter the campaign wizard writes (`/campaigns/new`), shared by the
 * screen and the send so the preview is the letter.
 *
 * Owner 2026-12-05 (mockup «Маркетинг», «Давай»): a new campaign is four
 * steps — whom, the letter, from whom and the subject, the check. The letter
 * is a ready-made one with the words changed: a heading, a greeting with each
 * customer's own name, the text, an optional button; the company's name and
 * address and the «unsubscribe» link come on their own.
 *
 * The letter lives in `Campaign.flowData.emailLetter` as words, not as HTML:
 * the HTML is drawn here, from escaped words, on the server at send time
 * (`prepareEmailCampaign`) and on the screen for the preview. A letter with
 * neither a heading nor a text is refused (`LETTER_EMPTY`).
 */

export const LETTER_KINDS = ["news", "offer", "invite", "thanks", "comeback", "blank"] as const
export type LetterKind = (typeof LETTER_KINDS)[number]

export type WizardLetter = {
  kind: LetterKind
  heading: string
  body: string
  buttonText: string
  buttonUrl: string
  preheader: string
}

export type StarterLetter = {
  subject: string
  preheader: string
  heading: string
  body: string
  buttonText: string
}

export const LETTER_LIMITS = { heading: 150, body: 5000, buttonText: 60, buttonUrl: 2000, preheader: 150 } as const

/** The colour strip on top of each ready-made letter, so six letters do not look alike. */
export const LETTER_BAND: Record<LetterKind, string> = {
  news: "#0F172A",
  offer: "#C2410C",
  invite: "#1D4ED8",
  thanks: "#15803D",
  comeback: "#6D28D9",
  blank: "#5B6573",
}

const BLANK: StarterLetter = { subject: "", preheader: "", heading: "", body: "", buttonText: "" }

/**
 * Ready-made letters in the language the organization's customers read
 * (`organizationLocale`). `{org}` is the organization's name.
 */
export const STARTER_LETTERS: Record<Locale, Record<LetterKind, StarterLetter>> = {
  ru: {
    news: { subject: "Новости {org}", preheader: "Коротко о том, что у нас изменилось", heading: "У нас новости", body: "Рассказываем коротко, что у нас изменилось.\nБудем рады видеть вас снова.", buttonText: "Подробнее" },
    offer: { subject: "Скидка для вас до конца месяца", preheader: "Покажите это письмо — скидка ваша", heading: "Скидка до конца месяца", body: "Для постоянных клиентов — скидка на следующий заказ.\nПредложение действует до конца месяца.", buttonText: "Воспользоваться" },
    invite: { subject: "Приглашаем вас", preheader: "Будем рады видеть вас", heading: "Приглашаем вас", body: "Мы готовим событие и хотим видеть вас среди гостей.\nМест немного — запишитесь заранее.", buttonText: "Записаться" },
    thanks: { subject: "Спасибо, что вы с нами", preheader: "Нам приятно, что вы выбрали нас", heading: "Спасибо, что вы с нами", body: "Спасибо, что выбрали нас.\nЕсли что-то можно сделать лучше — напишите нам.", buttonText: "" },
    comeback: { subject: "Давно вас не видели", preheader: "Возвращайтесь — мы ждём", heading: "Давно вас не видели", body: "Вы давно у нас не были — мы соскучились.\nВозвращайтесь, будем рады.", buttonText: "Вернуться" },
    blank: BLANK,
  },
  az: {
    news: { subject: "{org}: yeniliklər", preheader: "Bizdə nə dəyişdiyini qısaca danışırıq", heading: "Bizdə yeniliklər var", body: "Bizdə nə dəyişdiyini qısaca danışırıq.\nSizi yenidən görməyə şad olarıq.", buttonText: "Ətraflı" },
    offer: { subject: "Ayın sonunadək sizə endirim", preheader: "Bu məktubu göstərin — endirim sizindir", heading: "Ayın sonunadək endirim", body: "Daimi müştərilərimiz üçün növbəti sifarişə endirim.\nTəklif ayın sonunadək qüvvədədir.", buttonText: "Yararlanın" },
    invite: { subject: "Sizi dəvət edirik", preheader: "Sizi görməyə şad olarıq", heading: "Sizi dəvət edirik", body: "Tədbir hazırlayırıq və sizi qonaqlarımız arasında görmək istəyirik.\nYerlər azdır — əvvəlcədən qeydiyyatdan keçin.", buttonText: "Qeydiyyat" },
    thanks: { subject: "Bizimlə olduğunuz üçün təşəkkür edirik", preheader: "Bizi seçdiyiniz üçün şadıq", heading: "Bizimlə olduğunuz üçün təşəkkür edirik", body: "Bizi seçdiyiniz üçün təşəkkür edirik.\nNəyisə daha yaxşı edə biləriksə, bizə yazın.", buttonText: "" },
    comeback: { subject: "Sizi çoxdandır görmürük", preheader: "Qayıdın — sizi gözləyirik", heading: "Sizi çoxdandır görmürük", body: "Çoxdandır bizə gəlmirsiniz — darıxmışıq.\nQayıdın, sizi görməyə şad olarıq.", buttonText: "Qayıtmaq" },
    blank: BLANK,
  },
  en: {
    news: { subject: "News from {org}", preheader: "A short note on what has changed", heading: "We have news", body: "Here is, in short, what has changed at our place.\nWe would be glad to see you again.", buttonText: "Read more" },
    offer: { subject: "A discount for you until the end of the month", preheader: "Show this email — the discount is yours", heading: "A discount until the end of the month", body: "For our regular customers — a discount on your next order.\nThe offer lasts until the end of the month.", buttonText: "Use it" },
    invite: { subject: "You are invited", preheader: "We would be glad to see you", heading: "You are invited", body: "We are preparing an event and would like to see you among our guests.\nPlaces are few — sign up in advance.", buttonText: "Sign up" },
    thanks: { subject: "Thank you for being with us", preheader: "We are glad you chose us", heading: "Thank you for being with us", body: "Thank you for choosing us.\nIf we can do something better, write to us.", buttonText: "" },
    comeback: { subject: "We haven't seen you in a while", preheader: "Come back — we are waiting", heading: "We haven't seen you in a while", body: "You haven't been with us for a while — we miss you.\nCome back, we will be glad to see you.", buttonText: "Come back" },
    blank: BLANK,
  },
}

/** A ready-made letter with the organization's name put in. */
export function starterLetter(locale: Locale, kind: LetterKind, orgName: string): StarterLetter {
  const starter = STARTER_LETTERS[locale][kind]
  const name = orgName.trim()
  const fill = (text: string) => text.replace(/\{org\}/g, name)
  return {
    subject: fill(starter.subject),
    preheader: fill(starter.preheader),
    heading: fill(starter.heading),
    body: fill(starter.body),
    buttonText: fill(starter.buttonText),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function text(value: unknown, limit: number): string {
  return typeof value === "string" ? value.slice(0, limit) : ""
}

/** The wizard's letter in a campaign's `flowData`, or null when the campaign has none. */
export function readWizardLetter(flowData: unknown): WizardLetter | null {
  if (!isRecord(flowData) || !isRecord(flowData.emailLetter)) return null
  const raw = flowData.emailLetter
  const kind = LETTER_KINDS.includes(raw.kind as LetterKind) ? (raw.kind as LetterKind) : "blank"
  return {
    kind,
    heading: text(raw.heading, LETTER_LIMITS.heading),
    body: text(raw.body, LETTER_LIMITS.body),
    buttonText: text(raw.buttonText, LETTER_LIMITS.buttonText),
    buttonUrl: text(raw.buttonUrl, LETTER_LIMITS.buttonUrl),
    preheader: text(raw.preheader, LETTER_LIMITS.preheader),
  }
}

export function wizardLetterIsEmpty(letter: Pick<WizardLetter, "heading" | "body">): boolean {
  return letter.heading.trim() === "" && letter.body.trim() === ""
}

/** The button's address when it is a web address a customer can open, else null. */
export function letterButtonHref(url: string): string | null {
  const value = url.trim()
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null
    if (parsed.username || parsed.password) return null
    return parsed.href
  } catch {
    return null
  }
}

/** The button is drawn only with both a label and an address that opens. */
export function letterHasButton(letter: Pick<WizardLetter, "buttonText" | "buttonUrl">): boolean {
  return letter.buttonText.trim() !== "" && letterButtonHref(letter.buttonUrl) !== null
}

export type LetterFooter = { companyName: string; address: string }

/** Where the «unsubscribe» line goes in a wizard letter — see `renderWizardLetterHtml`. */
export const LETTER_FOOTER_SLOT = "</body>"

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function paragraphs(body: string): string {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 14px 0;">${block.split("\n").map(escapeHtml).join("<br>")}</p>`)
    .join("")
}

/**
 * The letter as e-mail HTML. Every word is escaped; `{{greeting}}` and the
 * other campaign fields the person typed stay as written and are filled per
 * recipient by `buildCampaignEmail`.
 */
export function renderWizardLetterHtml(letter: WizardLetter, footer: LetterFooter): string {
  const band = LETTER_BAND[letter.kind]
  const company = escapeHtml(footer.companyName.trim())
  const address = escapeHtml(footer.address.trim())
  const href = letterButtonHref(letter.buttonUrl)
  const rows: string[] = []
  rows.push(`<tr><td style="height:6px;line-height:6px;font-size:0;background:${band};border-radius:12px 12px 0 0;">&nbsp;</td></tr>`)
  if (company) rows.push(`<tr><td style="padding:20px 28px 0 28px;font-size:13px;line-height:18px;font-weight:bold;color:#5B6573;">${company}</td></tr>`)
  if (letter.heading.trim()) {
    rows.push(`<tr><td style="padding:12px 28px 0 28px;font-size:24px;line-height:30px;font-weight:bold;color:#151A23;">${escapeHtml(letter.heading.trim())}</td></tr>`)
  }
  rows.push(`<tr><td style="padding:16px 28px 0 28px;font-size:15px;line-height:23px;color:#151A23;">{{greeting}}</td></tr>`)
  if (letter.body.trim()) {
    rows.push(`<tr><td style="padding:12px 28px 0 28px;font-size:15px;line-height:23px;color:#151A23;">${paragraphs(letter.body)}</td></tr>`)
  }
  if (href && letter.buttonText.trim()) {
    rows.push(`<tr><td style="padding:8px 28px 4px 28px;"><a href="${href.replace(/"/g, "%22")}" style="display:inline-block;background:#151A23;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;line-height:20px;padding:12px 22px;border-radius:8px;">${escapeHtml(letter.buttonText.trim())}</a></td></tr>`)
  }
  const footerLines = [company, address].filter(Boolean).join("<br>")
  if (footerLines) {
    rows.push(`<tr><td style="padding:20px 28px 24px 28px;"><div style="border-top:1px solid #E6E8EC;padding-top:14px;font-size:12px;line-height:18px;color:#5B6573;">${footerLines}</div></td></tr>`)
  } else {
    rows.push(`<tr><td style="padding:0 0 24px 0;font-size:0;line-height:0;">&nbsp;</td></tr>`)
  }
  const preheader = letter.preheader.trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(letter.preheader.trim())}</div>`
    : ""
  return [
    preheader,
    `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4F5F7;"><tr><td align="center" style="padding:24px 12px;">`,
    `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#FFFFFF;border-radius:12px;font-family:Arial,Helvetica,sans-serif;">`,
    rows.join(""),
    // `</body>` here is where `applyUnsubscribeToEmail` puts the «unsubscribe»
    // line: under the card, on the grey. The parser drops the stray end tag
    // (`sendEmail` sanitizes the letter) and keeps the line in this cell.
    `</table>${LETTER_FOOTER_SLOT}</td></tr></table>`,
  ].join("")
}

/** Every text of the letter a recipient reads — what the unfilled-field check reads. */
export function wizardLetterTexts(letter: WizardLetter): string[] {
  return [letter.heading, letter.body, letter.buttonText, letter.preheader]
}

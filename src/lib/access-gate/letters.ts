import { APP_URL } from "@/lib/domains"
import { sendEmail } from "@/lib/email"
import { COMPANY_EMAIL } from "@/lib/constants"
import { STAFFDRIVE_DOMAIN } from "@/lib/brand"
import { emailFrame, escapeHtml, partnerSender, singleLine } from "@/lib/demo-center/email"
import { demoBrandOf, demoBrandText } from "@/lib/demo-center/brand"
import { letterLocale } from "@/lib/demo-center/letter-words"
import { TRIAL_DAYS } from "@/lib/trial/trial"
import { askTags, type AskKind, type AskView } from "./rules"

/**
 * The gate's three letters: to the owner — who asks, with «allow» and «refuse»; to the person — the
 * trial is open (the demo's own letter is demo-center/email.ts), or a polite no.
 *
 * The owner's is in Russian: he reads it. The person's is in the language they asked in.
 */

const appUrl = () => APP_URL.replace(/\/$/, "")

/** Where the owner decides; `refuse` opens the page on that question. The page does nothing by itself. */
export const decisionUrl = (token: string, refuse = false) => `${appUrl()}/allow/${encodeURIComponent(token)}${refuse ? "?no=1" : ""}`

const row = (label: string, value: string) =>
  `<tr><td style="padding:6px 14px 6px 0;color:#667069;vertical-align:top">${label}</td><td style="padding:6px 0;font-weight:600">${escapeHtml(value)}</td></tr>`

const tag = (text: string, good: boolean) =>
  `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 11px;border-radius:999px;font-size:13px;font-weight:700;${good ? "background:#e3f5ec;color:#0b7a4b" : "background:#fff3d6;color:#8a5a00"}">${escapeHtml(text)}</span>`

const ASKED_FOR: Record<AskKind, { subject: string; title: string; allow: string }> = {
  demo: { subject: "Просят демо", title: "Просят показать демо", allow: "Разрешить демо" },
  trial: { subject: "Просят пробный доступ", title: "Просят пробный доступ на 14 дней", allow: "Разрешить доступ" },
}

export async function sendOwnerAskLetter(view: AskView, token: string): Promise<{ success: boolean; error?: string }> {
  const words = ASKED_FOR[view.kind]
  const button = (href: string, text: string, main: boolean) =>
    `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 10px 10px 0;text-decoration:none;font-weight:700;padding:13px 24px;border-radius:999px;${main ? "background:#d45420;color:#fff7ef;border:2px solid #d45420" : "background:#fffdf8;color:#17221d;border:2px solid #cfcabd"}">${text}</a>`
  const sent = await sendEmail({
    to: COMPANY_EMAIL,
    subject: `${words.subject}: ${singleLine(view.company)}`,
    transactional: true,
    replyTo: view.email,
    // The buttons decide for whoever holds the letter: a mail log keeps that it went, not the address.
    oneTimeLink: true,
    html: emailFrame(`
      <p style="margin:0 0 6px;font-size:14px;color:#667069">${words.title}${view.site ? ` · с сайта ${escapeHtml(view.site)}` : ""}</p>
      <h1 style="margin:0 0 14px;font-size:26px;line-height:1.25">${escapeHtml(view.company)}</h1>
      <p style="margin:0 0 14px">${askTags(view).map((item) => tag(item.text, item.good)).join("")}</p>
      <table style="border-collapse:collapse;font-size:15px">
        ${row("Имя", view.person)}
        ${view.jobTitle ? row("Должность", view.jobTitle) : ""}
        ${row("Телефон", view.phone || "—")}
        ${row("Почта", view.email)}
        ${row("Интересует", view.wants.join(", ") || "—")}
        ${view.message ? row("Пишет", view.message) : ""}
      </table>
      <p style="margin:24px 0 4px">${button(decisionUrl(token), words.allow, true)}${button(decisionUrl(token, true), "Отказать", false)}</p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#667069">Кнопка откроет страницу с этими же данными, там вы подтвердите ответ. Пока вы не разрешили, у клиента ничего не открыто.</p>
    `, { footer: "Не пересылайте это письмо: кто его откроет, тот и сможет разрешить доступ." }),
  })
  return sent as { success: boolean; error?: string }
}

const REFUSAL = {
  az: {
    subject: "Sorğunuz haqqında", hello: (name: string) => `Salam, ${name}.`,
    demo: "LeadDrive demosuna marağınız üçün təşəkkür edirik. Bu dəfə demonu aça bilmirik.",
    trial: "Proqramımıza marağınız üçün təşəkkür edirik. Bu dəfə sınaq girişini aça bilmirik.",
    more: "Sualınız varsa, bu məktuba cavab yazın.", footer: "Bu məktub sorğunuza cavab olaraq göndərilib.",
  },
  ru: {
    subject: "О вашей заявке", hello: (name: string) => `Здравствуйте, ${name}.`,
    demo: "Спасибо за интерес к демо LeadDrive. В этот раз открыть его мы не сможем.",
    trial: "Спасибо за интерес к нашей программе. В этот раз открыть пробный доступ мы не сможем.",
    more: "Если есть вопросы, ответьте на это письмо.", footer: "Это письмо — ответ на вашу заявку.",
  },
  en: {
    subject: "About your request", hello: (name: string) => `Hello, ${name}.`,
    demo: "Thank you for your interest in the LeadDrive demo. We are not able to open it this time.",
    trial: "Thank you for your interest in our program. We are not able to open a trial this time.",
    more: "If you have a question, reply to this letter.", footer: "This letter answers your request.",
  },
} as const

export async function sendRefusalLetter(input: { kind: AskKind; to: string; name: string; locale: string; source?: string | null }): Promise<{ success: boolean; error?: string }> {
  const words = REFUSAL[letterLocale(input.locale)]
  const brand = demoBrandOf(input.source)
  const say = (text: string) => demoBrandText(text, brand)
  const sent = await sendEmail({
    to: input.to,
    ...(await partnerSender(brand)),
    subject: words.subject,
    transactional: true,
    ...(brand ? {} : { replyTo: COMPANY_EMAIL }),
    html: emailFrame(`
      <p style="margin:0 0 14px;font-size:15px;line-height:1.7">${escapeHtml(words.hello(input.name))}</p>
      <p style="margin:0 0 14px;font-size:15px;line-height:1.7">${say(words[input.kind])}</p>
      <p style="margin:0;font-size:15px;line-height:1.7">${words.more}</p>
    `, { brand, footer: words.footer }),
  })
  return sent as { success: boolean; error?: string }
}

const TRIAL_OPEN = {
  az: {
    subject: (brand: string) => `${brand}: sınaq girişiniz açıqdır`, title: `${TRIAL_DAYS} günlük sınaq sizin üçün açıqdır`, hello: (name: string) => `Salam, ${name}.`,
    text: (company: string) => `${company} üçün giriş hazırdır. Qalıb bir addım: düyməni basın və parol təyin edin.`,
    button: "Parol təyin et və daxil ol", login: (email: string) => `Giriş adınız: ${email}`,
    rules: "Link 7 gün işləyir və yalnız sizin üçündür. 14 gün parolu təyin etdiyiniz gündən sayılır.", footer: "Bu məktub yalnız sizin ünvanınıza göndərilib. Linki paylaşmayın.",
  },
  ru: {
    subject: (brand: string) => `${brand}: пробный доступ открыт`, title: `${TRIAL_DAYS} дней пробного доступа открыты`, hello: (name: string) => `Здравствуйте, ${name}.`,
    text: (company: string) => `Доступ для ${company} готов. Остался один шаг: нажмите кнопку и задайте пароль.`,
    button: "Задать пароль и войти", login: (email: string) => `Ваш логин: ${email}`,
    rules: "Ссылка работает 7 дней и только для вас. 14 дней считаются с дня, когда вы зададите пароль.", footer: "Это письмо отправлено только на ваш адрес. Не передавайте ссылку.",
  },
  en: {
    subject: (brand: string) => `${brand}: your trial is open`, title: `Your ${TRIAL_DAYS}-day trial is open`, hello: (name: string) => `Hello, ${name}.`,
    text: (company: string) => `Access for ${company} is ready. One step is left: press the button and set a password.`,
    button: "Set a password and sign in", login: (email: string) => `Your sign-in: ${email}`,
    rules: "The link works for 7 days and only for you. The 14 days count from the day you set the password.", footer: "This letter was sent to your address only. Do not share the link.",
  },
} as const

/** The allowed trial's letter. A person StaffDrive sent opens the program at StaffDrive's own address. */
export async function sendTrialAllowedLetter(input: { to: string; name: string; company: string; locale: string; cameFrom: string | null; invite: string }): Promise<{ success: boolean; error?: string }> {
  const locale = letterLocale(input.locale)
  const words = TRIAL_OPEN[locale]
  const staffdrive = input.cameFrom === "staffdrive"
  const url = `${staffdrive ? `https://app.${STAFFDRIVE_DOMAIN}` : appUrl()}/start?lang=${locale}&go=${encodeURIComponent(input.invite)}`
  const sent = await sendEmail({
    to: input.to,
    subject: words.subject(staffdrive ? "StaffDrive" : "LeadDrive"),
    ...(staffdrive ? { fromName: "StaffDrive" } : {}),
    transactional: true,
    replyTo: COMPANY_EMAIL,
    oneTimeLink: true,
    html: emailFrame(`
      <h1 style="margin:0 0 16px;font-size:26px;line-height:1.25">${words.title}</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7">${escapeHtml(words.hello(input.name))} ${escapeHtml(words.text(input.company))}</p>
      <a href="${escapeHtml(url)}" style="display:inline-block;background:#d45420;color:#fff7ef;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:999px">${words.button}</a>
      <p style="margin:20px 0 0;font-size:14px;font-weight:600">${escapeHtml(words.login(input.to))}</p>
      <p style="margin:10px 0 0;font-size:13px;line-height:1.6;color:#667069">${words.rules}</p>
    `, { footer: words.footer }),
  })
  return sent as { success: boolean; error?: string }
}

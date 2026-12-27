import { APP_URL } from "@/lib/domains"
import { sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { demoBrandOf, demoBrandText, type DemoBrand } from "./brand"
import { letterLocale, letterMoment } from "./letter-words"

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function singleLine(value: string): string {
  return value.replace(/[\r\n]+/gu, " ").trim()
}

const DEFAULT_FOOTER = "Bu məktub yalnız sizin korporativ ünvanınıza göndərilib. Linki paylaşmayın."

export function emailFrame(content: string, { footer = DEFAULT_FOOTER, brand = null }: { footer?: string; brand?: DemoBrand | null } = {}): string {
  return `
    <div style="background:#f5f3ee;padding:32px 16px;font-family:Arial,sans-serif;color:#17221d">
      <div style="max-width:600px;margin:0 auto;background:#fffdf8;border:1px solid #dfddd4;border-radius:18px;overflow:hidden">
        <div style="padding:22px 28px;border-bottom:1px solid #ebe8df;font-weight:700;color:#c84b1b">${escapeHtml(brand?.company ?? "LeadDrive")}</div>
        <div style="padding:30px 28px">${content}</div>
        <div style="padding:18px 28px;background:#f3f0e8;color:#667069;font-size:12px;line-height:1.5">
          ${escapeHtml(footer)}
        </div>
      </div>
    </div>`
}

/**
 * How a partner's letter leaves: under the partner's name, and from the
 * partner's own address once some organisation here has proven that domain
 * («Настройки → Почта компании», src/lib/company-mail — one domain belongs to
 * one organisation). Until then the address is the platform's shared one.
 */
export async function partnerSender(brand: DemoBrand | null): Promise<{ fromName?: string; organizationId?: string }> {
  if (!brand) return {}
  const mail = await runWithRlsBypass(() =>
    prisma.orgMailDomain.findFirst({
      where: { domain: brand.site, status: "verified", organization: { isActive: true } },
      select: { organizationId: true },
    }),
  ).catch(() => null)
  return { fromName: brand.company, ...(mail ? { organizationId: mail.organizationId } : {}) }
}

const ACCESS_WORDS = {
  az: {
    subject: "LeadDrive demosu sizin üçün açıqdır",
    forCompany: (company: string) => `${company} üçün hazırlanıb`,
    title: "Demo sizin üçün açıqdır",
    hello: (name: string) => `Salam, ${name}.`,
    text: "Sorğunuza baxdıq və LeadDrive demosunu açdıq. Demoda sizi gözləyir:",
    button: "Demonu aç",
    rules: (until: string) => `Link şəxsidir: ${until} tarixinədək işləyir və demo onu açdığınız brauzerdə qalır. Linki paylaşmayın, ekranı yazmayın — hər ekranda şirkətinizin adı var. Bu sorğunu siz göndərməmisinizsə, məktubu nəzərə almayın.`,
    footer: "Bu məktub yalnız sizin ünvanınıza göndərilib. Linki paylaşmayın.",
  },
  ru: {
    subject: "Демо LeadDrive открыто для вас",
    forCompany: (company: string) => `Подготовлено для ${company}`,
    title: "Демо открыто для вас",
    hello: (name: string) => `Здравствуйте, ${name}.`,
    text: "Мы посмотрели вашу заявку и открыли демо LeadDrive. В демо вас ждёт:",
    button: "Открыть демо",
    rules: (until: string) => `Ссылка личная: работает до ${until}, и демо остаётся в том браузере, где вы её открыли. Не передавайте ссылку и не записывайте экран — на каждом экране стоит название вашей компании. Если заявку отправляли не вы, просто не отвечайте на письмо.`,
    footer: "Это письмо отправлено только на ваш адрес. Не передавайте ссылку.",
  },
  en: {
    subject: "Your LeadDrive demo is open",
    forCompany: (company: string) => `Prepared for ${company}`,
    title: "Your demo is open",
    hello: (name: string) => `Hello, ${name}.`,
    text: "We have looked at your request and opened the LeadDrive demo. Inside the demo:",
    button: "Open the demo",
    rules: (until: string) => `The link is personal: it works until ${until}, and the demo stays in the browser you open it in. Do not share the link or record the screen — your company's name is on every screen. If you did not send this request, ignore this letter.`,
    footer: "This letter was sent to your address only. Do not share the link.",
  },
} as const

/**
 * The letter that opens the demo — sent only after the owner has allowed it
 * (src/lib/access-gate; owner, 2026-12-27). The link goes to the one address
 * on the request, and pressing the button on the page it opens proves that
 * address (`demo-access/[token]/confirm`) — there is no second email.
 */
export async function sendDemoAccessEmail(input: {
  to: string
  name: string
  company: string
  token: string
  moduleNames: string[]
  linkExpiresAt: Date
  locale?: string | null
  /** The partner whose demo this is (brand.ts); absent — LeadDrive's own. */
  brand?: DemoBrand | null
}) {
  const brand = input.brand ?? null
  const say = (text: string) => demoBrandText(text, brand)
  const words = ACCESS_WORDS[letterLocale(input.locale)]
  const demoUrl = `${APP_URL.replace(/\/$/, "")}/demo-access/${encodeURIComponent(input.token)}`
  const modules = input.moduleNames.map((name) => `<li style="margin:7px 0">${escapeHtml(name)}</li>`).join("")
  const rules = words.rules(letterMoment(input.linkExpiresAt))

  return sendEmail({
    to: input.to,
    ...(await partnerSender(brand)),
    subject: say(words.subject),
    transactional: true,
    // The link opens the demo for whoever presses it: a mail log keeps that the letter went, not the link.
    oneTimeLink: true,
    html: emailFrame(`
      <p style="margin:0 0 8px;font-size:14px;color:#667069">${escapeHtml(words.forCompany(input.company))}</p>
      <h1 style="margin:0 0 16px;font-size:28px;line-height:1.2;color:#17221d">${words.title}</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7">${escapeHtml(words.hello(input.name))} ${say(words.text)}</p>
      <ul style="margin:0 0 24px;padding-left:22px;font-size:14px;line-height:1.5">${modules}</ul>
      <a href="${escapeHtml(demoUrl)}" style="display:inline-block;background:#d45420;color:#fff7ef;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:999px">${words.button}</a>
      <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#667069">${escapeHtml(rules)}</p>
    `, { brand, footer: words.footer }),
    text: [
      words.hello(input.name),
      say(words.text),
      input.moduleNames.join(", "),
      `${words.button}: ${demoUrl}`,
      rules,
    ].join("\n\n"),
  })
}

/**
 * «Demo açıldı»: the prospect the owner had allowed opened the link and confirmed the address
 * (src/lib/demo-center/email-confirmation.ts). The request itself reached him before, with the
 * buttons (src/lib/access-gate/letters.ts) — this one only says that the demo is being looked at.
 */
export async function sendDemoOpenedNotification(input: {
  to: string
  requestId: string
  name: string
  company: string
  email: string
  phone?: string | null
}) {
  const adminUrl = `${APP_URL.replace(/\/$/, "")}/admin/demo-requests/${encodeURIComponent(input.requestId)}`
  const row = (label: string, value: string) => `<tr><td style="padding:6px 14px 6px 0;color:#667069">${label}</td><td style="padding:6px 0;font-weight:600">${escapeHtml(value)}</td></tr>`
  return sendEmail({
    to: input.to,
    subject: `Демо открыли: ${singleLine(input.company)}`,
    transactional: true,
    replyTo: input.email,
    html: emailFrame(`
      <h1 style="margin:0 0 12px;font-size:24px">Клиент открыл демо</h1>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#1f6b45;font-weight:700">Почта подтверждена: он перешёл по ссылке из письма. Хорошее время позвонить.</p>
      <table style="border-collapse:collapse;font-size:14px">
        ${row("Компания", input.company)}
        ${row("Имя", input.name)}
        ${row("Телефон", input.phone || "—")}
        ${row("Почта", input.email)}
      </table>
      <p style="margin:24px 0 0"><a href="${escapeHtml(adminUrl)}" style="color:#c84b1b;font-weight:700">Что он смотрит — в Demo Center</a></p>
    `, { footer: "Это письмо отправлено вам, потому что вы разрешили это демо." }),
  })
}

/**
 * «Saytdan yeni demo sorğusu» for the partner who runs the site the form sits
 * on (src/lib/demo-center/site-partner.ts): which site, which company, when,
 * and how to reach the person — name, phone and email (owner, 2026-12-21; from
 * 2026-11-25 until then the letter named only the site, the company and the
 * time). The job title and the message stay in Demo Center.
 *
 * It carries the partner's own name, like the letter their visitor gets.
 * It leaves the moment the request is stored, so the address is not confirmed
 * yet, and the letter says so. No reply-to: a «Reply» would look like an answer
 * to the site and land with the prospect, so the letter asks to write or call
 * them directly.
 */
export async function sendDemoRequestPartnerNotification(input: {
  to: string
  site: string
  company: string
  name: string
  email: string
  phone?: string | null
  at: Date
}) {
  const site = singleLine(input.site)
  const brand = demoBrandOf(input.site)
  const company = singleLine(input.company)
  const row = (label: string, value: string) => `<tr><td style="padding:6px 14px 6px 0;color:#667069">${label}</td><td style="padding:6px 0;font-weight:600">${escapeHtml(singleLine(value))}</td></tr>`
  const when = new Intl.DateTimeFormat("az-AZ", {
    timeZone: "Asia/Baku",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(input.at)
  return sendEmail({
    to: input.to,
    ...(await partnerSender(brand)),
    subject: `${site} — yeni demo sorğusu`,
    transactional: true,
    html: emailFrame(`
      <h1 style="margin:0 0 12px;font-size:24px">Saytdan yeni demo sorğusu</h1>
      <p style="margin:0 0 18px;font-size:15px;line-height:1.6">${escapeHtml(site)} saytındakı formadan <strong>${escapeHtml(company)}</strong> şirkəti demo istədi — ${escapeHtml(when)} (Bakı vaxtı).</p>
      <table style="border-collapse:collapse;font-size:15px">
        ${row("Ad", input.name)}
        ${row("Telefon", input.phone || "yazılmayıb")}
        ${row("E-poçt", input.email)}
      </table>
      <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#667069">E-poçt hələ təsdiqlənməyib. Bu məktuba cavab müştəriyə çatmır: ona birbaşa yazın və ya zəng edin.</p>
    `, { footer: `Bu məktub ${site} saytının demo formasından avtomatik göndərilib.`, brand }),
  })
}

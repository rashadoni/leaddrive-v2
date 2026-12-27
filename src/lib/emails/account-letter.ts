/**
 * The letters about getting in — a new password, a new company's first sign-in — under the name the program carries
 * for that company (lib/brand.ts) and in its language. Until 2026-12-27 both went out in English to everyone.
 */
import { BRAND_NAME, type Brand } from "@/lib/brand"
import type { Locale } from "@/i18n/routing"

const LOOK: Record<Brand, { button: string; radius: string; mark: string }> = {
  leaddrive: { button: "#c2410c", radius: "8px", mark: "" },
  staffdrive: { button: "#d9421f", radius: "12px", mark: "border-bottom:4px solid #ffc533;padding-bottom:14px;" },
}

export function escapeLetter(value: unknown): string {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function letter(brand: Brand, locale: Locale, body: { title: string; text: string[]; facts?: Array<[string, string]>; button: string; url: string; foot: string[] }): string {
  const look = LOOK[brand]
  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#ffffff;color:#231a14;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:16px;line-height:1.5;">
<div style="max-width:520px;margin:0 auto;">
<p style="margin:0 0 22px;font-size:20px;font-weight:700;${look.mark}">${BRAND_NAME[brand]}</p>
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;">${body.title}</h1>
${body.text.map((line) => `<p style="margin:0 0 14px;">${line}</p>`).join("\n")}
${(body.facts ?? []).map(([name, value]) => `<p style="margin:0 0 10px;"><span style="color:#66584c;">${name}:</span> <strong>${value}</strong></p>`).join("\n")}
<p style="margin:22px 0;"><a href="${body.url}" style="display:inline-block;padding:13px 24px;background:${look.button};color:#ffffff;font-weight:700;text-decoration:none;border-radius:${look.radius};">${body.button}</a></p>
${body.foot.map((line) => `<p style="margin:0 0 8px;color:#66584c;font-size:14px;">${line}</p>`).join("\n")}
</div></body></html>`
}

const PRODUCT_OF: Record<Locale, string> = {
  az: "StaffDrive LeadDrive məhsuludur.", ru: "StaffDrive — продукт LeadDrive.", en: "StaffDrive is a LeadDrive product.",
}

const RESET: Record<Locale, { subject: string; hello: (name: string) => string; text: (company: string) => string; button: string; foot: string }> = {
  az: {
    subject: "Yeni şifrə təyin edin", hello: (name) => `Salam, ${name}.`,
    text: (company) => `${company ? `<strong>${company}</strong> üçün yeni` : "Yeni"} şifrə istəmisiniz. Düymə bir saat işləyir.`,
    button: "Yeni şifrə təyin et", foot: "Bunu siz istəməmisinizsə, məktubu nəzərə almayın.",
  },
  ru: {
    subject: "Задайте новый пароль", hello: (name) => `Здравствуйте, ${name}.`,
    text: (company) => `Вы попросили новый пароль${company ? ` для <strong>${company}</strong>` : ""}. Кнопка работает один час.`,
    button: "Задать новый пароль", foot: "Если вы этого не просили, не обращайте внимания на это письмо.",
  },
  en: {
    subject: "Set a new password", hello: (name) => `Hello ${name}.`,
    text: (company) => `You asked for a new password${company ? ` for <strong>${company}</strong>` : ""}. The button works for one hour.`,
    button: "Set a new password", foot: "If you did not ask for this, ignore this letter.",
  },
}

export function passwordResetLetter(input: { brand: Brand; locale: Locale; name: string; company: string; url: string }): { subject: string; html: string } {
  const words = RESET[input.locale]
  return {
    subject: input.company ? `${words.subject} · ${input.company}` : words.subject,
    html: letter(input.brand, input.locale, {
      title: words.subject,
      text: [words.hello(escapeLetter(input.name)), words.text(escapeLetter(input.company))],
      button: words.button, url: escapeLetter(input.url),
      foot: [words.foot, ...(input.brand === "staffdrive" ? [PRODUCT_OF[input.locale]] : [])],
    }),
  }
}

const WELCOME: Record<Locale, { subject: (brand: string) => string; text: string; address: string; email: string; password: string; plan: string; button: string; foot: string }> = {
  az: { subject: (brand) => `${brand} hazırdır`, text: "Şirkətiniz üçün hər şey açıqdır. Bu məlumatlarla daxil olun:", address: "Ünvan", email: "E-poçt", password: "Müvəqqəti şifrə", plan: "Tarif", button: "Daxil ol", foot: "İlk girişdən sonra şifrəni dəyişin." },
  ru: { subject: (brand) => `${brand} готов к работе`, text: "Для вашей компании всё открыто. Войдите с этими данными:", address: "Адрес", email: "Почта", password: "Временный пароль", plan: "Тариф", button: "Войти", foot: "После первого входа смените пароль." },
  en: { subject: (brand) => `${brand} is ready`, text: "Everything is open for your company. Sign in with these details:", address: "Address", email: "Email", password: "Temporary password", plan: "Plan", button: "Sign in", foot: "Change the password after your first sign-in." },
}

export function welcomeLetter(input: { brand: Brand; locale: Locale; companyName: string; loginUrl: string; adminEmail: string; tempPassword: string; planName: string }): { subject: string; html: string } {
  const words = WELCOME[input.locale]
  const title = words.subject(BRAND_NAME[input.brand])
  return {
    subject: `${title} · ${input.companyName}`,
    html: letter(input.brand, input.locale, {
      title, text: [`<strong>${escapeLetter(input.companyName)}</strong>`, words.text],
      facts: ([[words.address, input.loginUrl], [words.email, input.adminEmail], [words.password, input.tempPassword], [words.plan, input.planName]] as Array<[string, string]>)
        .map(([name, value]) => [name, escapeLetter(value)]),
      button: words.button, url: escapeLetter(input.loginUrl),
      foot: [words.foot, ...(input.brand === "staffdrive" ? [PRODUCT_OF[input.locale]] : [])],
    }),
  }
}

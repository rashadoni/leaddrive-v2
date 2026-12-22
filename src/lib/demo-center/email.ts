import { APP_URL } from "@/lib/domains"
import { sendEmail } from "@/lib/email"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { demoBrandOf, demoBrandText, type DemoBrand } from "./brand"

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/gu, " ").trim()
}

const DEFAULT_FOOTER = "Bu məktub yalnız sizin korporativ ünvanınıza göndərilib. Linki paylaşmayın."

function emailFrame(content: string, { footer = DEFAULT_FOOTER, brand = null }: { footer?: string; brand?: DemoBrand | null } = {}): string {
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
async function partnerSender(brand: DemoBrand | null): Promise<{ fromName?: string; organizationId?: string }> {
  if (!brand) return {}
  const mail = await runWithRlsBypass(() =>
    prisma.orgMailDomain.findFirst({
      where: { domain: brand.site, status: "verified", organization: { isActive: true } },
      select: { organizationId: true },
    }),
  ).catch(() => null)
  return { fromName: brand.company, ...(mail ? { organizationId: mail.organizationId } : {}) }
}

/**
 * The one email a prospect gets: confirm the address and the demo opens.
 * Pressing the button on the page the link opens is the confirmation
 * (`demo-access/[token]/confirm`) — no second email with a code.
 */
export async function sendDemoAccessEmail(input: {
  to: string
  name: string
  company: string
  token: string
  moduleNames: string[]
  linkExpiresAt: Date
  /** The partner whose demo this is (brand.ts); absent — LeadDrive's own. */
  brand?: DemoBrand | null
}) {
  const brand = input.brand ?? null
  const say = (text: string) => demoBrandText(text, brand)
  const demoUrl = `${APP_URL.replace(/\/$/, "")}/demo-access/${encodeURIComponent(input.token)}`
  const safeName = escapeHtml(input.name)
  const safeCompany = escapeHtml(input.company)
  const safeUrl = escapeHtml(demoUrl)
  const modules = input.moduleNames.map((name) => `<li style="margin:7px 0">${escapeHtml(name)}</li>`).join("")
  const expiry = new Intl.DateTimeFormat("az-AZ", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Baku" })
    .format(input.linkExpiresAt)

  return sendEmail({
    to: input.to,
    ...(await partnerSender(brand)),
    subject: say("LeadDrive demo — e-poçtunuzu təsdiqləyin"),
    transactional: true,
    // The link opens the demo for whoever presses it: a mail log keeps that the letter went, not the link.
    oneTimeLink: true,
    html: emailFrame(`
      <p style="margin:0 0 8px;font-size:14px;color:#667069">${safeCompany} üçün hazırlanıb</p>
      <h1 style="margin:0 0 16px;font-size:28px;line-height:1.2;color:#17221d">E-poçtunuzu təsdiqləyin — demo açılacaq</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.7">Salam, ${safeName}. ${say("LeadDrive demosunu istədiyiniz üçün təşəkkür edirik.")} Demoda sizi gözləyir:</p>
      <ul style="margin:0 0 24px;padding-left:22px;font-size:14px;line-height:1.5">${modules}</ul>
      <a href="${safeUrl}" style="display:inline-block;background:#d45420;color:#fff7ef;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:999px">E-poçtu təsdiqlə və demonu aç</a>
      <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#667069">Linkə keçin və səhifədəki düyməni basın — e-poçtunuz təsdiqlənəcək və demo həmin brauzerdə açılacaq. Link ${escapeHtml(expiry)} tarixinədək işləyir. Bu sorğunu siz göndərməmisinizsə, məktubu nəzərə almayın: təsdiq olmadan demo açılmır.</p>
    `, { brand }),
    text: [
      `Salam, ${input.name}.`,
      say("LeadDrive demosunu açmaq üçün e-poçtunuzu təsdiqləyin."),
      `Demoda: ${input.moduleNames.join(", ")}`,
      `Linkə keçin və səhifədəki düyməni basın: ${demoUrl}`,
      `Link ${expiry} tarixinədək işləyir.`,
      "Bu sorğunu siz göndərməmisinizsə, məktubu nəzərə almayın: təsdiq olmadan demo açılmır.",
    ].join("\n\n"),
  })
}

/**
 * The owner's «Yeni demo sorğusu». `confirmed`: the prospect opened the link
 * and confirmed the address (src/lib/demo-center/email-confirmation.ts).
 * `link_not_sent`: the link could not go out, so nobody can confirm, and the
 * request would otherwise wait unseen.
 */
export async function sendDemoRequestNotification(input: {
  to: string
  confirmation: "confirmed" | "link_not_sent"
  requestId: string
  name: string
  company: string
  email: string
  phone?: string | null
  jobTitle?: string | null
  message?: string | null
  requestedModuleNames: string[]
}) {
  const adminUrl = `${APP_URL.replace(/\/$/, "")}/admin/demo-requests/${encodeURIComponent(input.requestId)}`
  const row = (label: string, value: string) => `<tr><td style="padding:6px 14px 6px 0;color:#667069">${label}</td><td style="padding:6px 0;font-weight:600">${escapeHtml(value)}</td></tr>`
  return sendEmail({
    to: input.to,
    subject: `Yeni demo sorğusu — ${singleLine(input.company)}`,
    transactional: true,
    replyTo: input.email,
    html: emailFrame(`
      <h1 style="margin:0 0 12px;font-size:24px">Yeni demo sorğusu</h1>
      ${input.confirmation === "confirmed"
        ? `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#1f6b45;font-weight:700">E-poçt təsdiqləndi: müştəri məktubdakı linkə keçib demonu açdı.</p>`
        : `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#a33a1a;font-weight:700">Demo linkini göndərə bilmədik, e-poçt təsdiqlənməyib. Müştəri ilə özünüz əlaqə saxlayın.</p>`}
      <table style="border-collapse:collapse;font-size:14px">
        ${row("Ad", input.name)}
        ${row("Şirkət", input.company)}
        ${row("Vəzifə", input.jobTitle || "—")}
        ${row("E-poçt", input.email)}
        ${row("Telefon", input.phone || "—")}
        ${row("Maraqlandığı modullar", input.requestedModuleNames.join(", ") || "Göstərilməyib")}
        ${row("Mesaj", input.message || "—")}
      </table>
      <p style="margin:24px 0 0"><a href="${escapeHtml(adminUrl)}" style="color:#c84b1b;font-weight:700">Sorğunu Demo Center-də aç</a></p>
    `),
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

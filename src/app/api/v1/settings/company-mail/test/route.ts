import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { sendEmail } from "@/lib/email"
import { MAIL_NOT_CONNECTED } from "@/lib/email-sender"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { verifiedCompanyMail } from "@/lib/company-mail/sender"

/**
 * «Пробное письмо себе»: one letter from the company's connected address to the person who pressed —
 * only to them, whatever the request says — so they see it as a customer does.
 */
const TEXT = {
  ru: { subject: "Пробное письмо", body: (from: string) => `Это пробное письмо. Ваши клиенты получают письма с адреса ${from}, а их ответы приходят туда, куда указано в «Почте компании».` },
  en: { subject: "Test letter", body: (from: string) => `This is a test letter. Your customers get letters from ${from}, and their replies go where “Company mail” says.` },
  az: { subject: "Sınaq məktubu", body: (from: string) => `Bu sınaq məktubudur. Müştəriləriniz məktubları ${from} ünvanından alır, cavabları isə «Şirkət poçtu»nda göstərilən ünvana gəlir.` },
} as const

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export const POST = withRlsAuth("settings", "write", async (_req, auth) => {
  const company = await verifiedCompanyMail(auth.orgId)
  if (!company) return NextResponse.json({ ...MAIL_NOT_CONNECTED }, { status: 422 })
  const [user, org] = await Promise.all([
    prisma.user.findFirst({ where: { id: auth.userId, organizationId: auth.orgId }, select: { email: true } }),
    prisma.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } }),
  ])
  const to = (user?.email || "").trim()
  if (!to.includes("@")) return NextResponse.json({ error: "Your account has no e-mail address.", code: "NO_OWN_ADDRESS" }, { status: 422 })
  const locale = organizationLocale(org?.settings)
  const words = TEXT[locale as keyof typeof TEXT] ?? TEXT.ru
  const result = await sendEmail({
    to,
    subject: words.subject,
    html: `<p>${escapeHtml(words.body(company.fromEmail))}</p>`,
    organizationId: auth.orgId,
    sentBy: auth.userId,
    transactional: true,
    companyMailOnly: true,
  })
  if (!result.success) {
    return NextResponse.json({ error: result.error || "The test letter was not sent.", code: "TEST_NOT_SENT" }, { status: 502 })
  }
  return NextResponse.json({ success: true, data: { to } })
})

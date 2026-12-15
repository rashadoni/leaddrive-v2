/**
 * An invoice to its customer by e-mail — the one way it goes: the «Send» button (POST /api/v1/invoices/[id]/send) and a
 * recurring invoice that sends itself (src/lib/invoices/recurring-issue.ts) both come here, so neither can skip what the
 * other checks: a contract not yet in force keeps its invoice (src/lib/clm/invoice-hold.ts), the card-payment button
 * goes in when the organization takes cards, and the invoice becomes «sent» only once the mail server took it.
 */
import { prisma } from "@/lib/prisma"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { generateInvoiceHtml, getEmailTemplate } from "@/lib/invoice-html"
import { invoiceSettingsWithStamp } from "@/lib/company-marks"
import { assertSafeMailHeaderValue, createSecureSmtpTransport } from "@/lib/secure-smtp"
import { ensureInvoiceViewToken, invoicePageUrl, onlinePaymentAvailability } from "@/lib/payments/kapitalbank/invoice-checkout"
import { invoiceHeldByContract } from "@/lib/clm/invoice-hold"

export type SendInvoiceOutcome =
  | { sent: true }
  | { sent: false; code: "NOT_FOUND" }
  | { sent: false; code: "HELD"; hold: NonNullable<Awaited<ReturnType<typeof invoiceHeldByContract>>> }
  | { sent: false; code: "SMTP_NOT_CONFIGURED" }

export interface SendInvoiceInput {
  recipientEmail: string
  subject?: string
  message?: string
}

/** Throws only when the mail server refused or could not be reached; every reason known before that is an outcome. */
export async function sendInvoiceToClient(orgId: string, invoiceId: string, input: SendInvoiceInput): Promise<SendInvoiceOutcome> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: orgId },
    include: { items: { orderBy: { sortOrder: "asc" } }, company: true, contact: true },
  })
  if (!invoice) return { sent: false, code: "NOT_FOUND" }
  const hold = await invoiceHeldByContract(orgId, invoice.contractId)
  if (hold) return { sent: false, code: "HELD", hold }

  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true, name: true } })
  const settings = (org?.settings as Record<string, unknown>) || {}
  const smtp = settings.smtp as Record<string, unknown> | undefined
  const invoiceSettings = (settings.invoice as Record<string, unknown>) || {}

  const smtpHost = (smtp?.smtpHost || smtp?.host) as string | undefined
  const smtpPort = Number(smtp?.smtpPort || smtp?.port) || 587
  const smtpUser = (smtp?.smtpUser || smtp?.user) as string | undefined
  const smtpPass = (smtp?.smtpPass || smtp?.pass) as string | undefined
  // Sanitize CRLF to prevent email header injection
  const stripCrlf = (s: string) => s.replace(/[\r\n]/g, "")
  const smtpFrom = stripCrlf(((smtp?.fromEmail || smtp?.from || smtpUser) as string) || "")
  const fromName = stripCrlf((smtp?.fromName as string) || (invoiceSettings.companyName as string) || org?.name || "LeadDrive")
  if (!smtpHost) return { sent: false, code: "SMTP_NOT_CONFIGURED" }

  const transporter = createSecureSmtpTransport({ host: smtpHost, port: smtpPort, user: smtpUser, pass: smtpPass })

  const lang = (invoice.documentLanguage as string) || "az"
  const locale = lang === "ru" ? "ru-RU" : lang === "en" ? "en-US" : "az-AZ"
  const formatMoney = (n: unknown) => Number(n || 0).toLocaleString(locale, { minimumFractionDigits: 2 })
  const formatDate = (dt: unknown) => dt ? new Date(dt as string).toLocaleDateString(locale) : "—"

  // A card-payment button when the organization takes card payments and this invoice can be paid by card. A failure
  // here never stops the e-mail.
  let payUrl: string | undefined
  try {
    if ((await onlinePaymentAvailability(orgId, invoice)).available) {
      const token = await ensureInvoiceViewToken(orgId, invoiceId)
      if (token) payUrl = invoicePageUrl(token, lang)
    }
  } catch (error) {
    console.error("[invoices/send] pay link failed", error)
  }

  // The e-mail in the document's language, with the organization's own templates if it has them.
  const customEmailTemplates = (invoiceSettings.emailTemplates as Record<string, Record<string, string>>) || undefined
  const emailData = getEmailTemplate(lang, {
    orgName: fromName,
    invoiceNumber: invoice.invoiceNumber || "",
    total: formatMoney(invoice.totalAmount),
    currency: (invoice.currency as string) || DEFAULT_CURRENCY,
    dueDate: formatDate(invoice.dueDate),
    customMessage: input.message || undefined,
    payUrl,
  }, customEmailTemplates)

  const subject = assertSafeMailHeaderValue("Subject", input.subject || emailData.subject)
  const invoiceHtml = generateInvoiceHtml(invoice, org?.name || "", await invoiceSettingsWithStamp(orgId, invoiceSettings), true)

  await transporter.sendMail({
    from: `"${fromName}" <${smtpFrom}>`,
    to: assertSafeMailHeaderValue("Recipient", input.recipientEmail),
    subject,
    html: emailData.html,
    attachments: [{ filename: `${invoice.invoiceNumber || "invoice"}.html`, content: Buffer.from(invoiceHtml, "utf-8"), contentType: "text/html" }],
  })

  await prisma.invoice.updateMany({
    where: { id: invoiceId, organizationId: orgId },
    data: { status: invoice.status === "draft" ? "sent" : invoice.status, sentAt: new Date(), recipientEmail: input.recipientEmail },
  })
  return { sent: true }
}

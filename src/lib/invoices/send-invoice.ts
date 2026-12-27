/**
 * An invoice to its customer by e-mail — the one way it goes: the «Send» button (POST /api/v1/invoices/[id]/send) and a
 * recurring invoice that sends itself (src/lib/invoices/recurring-issue.ts) both come here, so neither can skip what the
 * other checks: a contract not yet in force keeps its invoice (src/lib/clm/invoice-hold.ts), the card-payment button
 * goes in when the organization takes cards, and the invoice becomes «sent» only once the mail server took it.
 *
 * Where it leaves from: the organization's verified domain («Почта компании»), else its own SMTP box, else the platform's
 * address under its name. Until 2026-12-27 only the SMTP box was asked, and a company with its own domain connected
 * could send no invoice at all. The file is the PDF of src/lib/invoice-pdf.ts.
 */
import { randomBytes } from "node:crypto"
import { unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { verifiedCompanyMail } from "@/lib/company-mail/sender"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { sendEmail } from "@/lib/email"
import { getEmailTemplate } from "@/lib/invoice-html"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { invoiceSettingsWithStamp } from "@/lib/company-marks"
import { assertSafeMailHeaderValue, createSecureSmtpTransport } from "@/lib/secure-smtp"
import { ensureInvoiceViewToken, invoicePageUrl, onlinePaymentAvailability } from "@/lib/payments/kapitalbank/invoice-checkout"
import { invoiceHeldByContract } from "@/lib/clm/invoice-hold"
import { reminderLocale, reminderSubject, reminderText } from "@/lib/invoices/reminder-words"
import { decimalToNumber } from "@/lib/prisma-decimal"

export type SendInvoiceOutcome =
  | { sent: true }
  | { sent: false; code: "NOT_FOUND" }
  | { sent: false; code: "HELD"; hold: NonNullable<Awaited<ReturnType<typeof invoiceHeldByContract>>> }
  /** Neither a domain of its own, nor an SMTP box, nor the platform's address: there is nowhere to send from. */
  | { sent: false; code: "MAIL_NOT_CONNECTED" }

/** The mail server refused the letter or could not be reached: the invoice stays as it was. */
export class InvoiceMailRefusedError extends Error {}

export interface SendInvoiceInput {
  recipientEmail: string
  subject?: string
  message?: string
  /** «Xatırlat» (src/lib/invoices/remind.ts): the letter says what is left to pay, and the invoice stays in the state it is in. */
  reminder?: boolean
}

/** What a person typed is words, never markup. */
const asHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, "<br>")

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
  const ownDomain = await verifiedCompanyMail(orgId)
  const ownBox = !!smtpHost && !ownDomain
  // From the platform's address the customer's answer would reach nobody of the company.
  const companyEmail = typeof invoiceSettings.companyEmail === "string" ? invoiceSettings.companyEmail.trim() : ""
  const replyTo = !ownDomain && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(companyEmail) ? companyEmail : undefined

  const lang = (invoice.documentLanguage as string) || "az"
  const locale = lang === "ru" ? "ru-RU" : lang === "en" ? "en-US" : "az-AZ"
  const formatMoney = (n: unknown) => Number(n || 0).toLocaleString(locale, { minimumFractionDigits: 2 })
  const formatDate = (dt: unknown) => dt ? new Date(dt as string).toLocaleDateString(locale) : "—"

  // The page of the invoice, with a card-payment button when the organization takes cards and this one can be paid so.
  // A failure here never stops the e-mail: the PDF is in it.
  let payUrl: string | undefined
  let viewUrl: string | undefined
  try {
    const token = await ensureInvoiceViewToken(orgId, invoiceId)
    if (token) viewUrl = invoicePageUrl(token, lang)
    if (viewUrl && (await onlinePaymentAvailability(orgId, invoice)).available) payUrl = viewUrl
  } catch (error) {
    console.error("[invoices/send] pay link failed", error)
  }

  // The e-mail in the document's language, with the organization's own templates if it has them.
  const customEmailTemplates = (invoiceSettings.emailTemplates as Record<string, Record<string, string>>) || undefined
  const words = reminderLocale(lang)
  const reminder = input.reminder ? { subject: reminderSubject(invoice.invoiceNumber, words), body: asHtml((input.message?.trim() || reminderText({
    number: invoice.invoiceNumber, balance: decimalToNumber(invoice.balanceDue), currency: invoice.currency,
    dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? null, late: !!invoice.dueDate && invoice.dueDate.getTime() < Date.now() - 86_400_000,
  // The letter greets by itself.
  }, words)).replace(/^(?:Salam|Здравствуйте|Hello)!\s*/, "")) } : null
  const emailData = getEmailTemplate(lang, {
    orgName: fromName,
    invoiceNumber: invoice.invoiceNumber || "",
    total: formatMoney(reminder ? invoice.balanceDue : invoice.totalAmount),
    currency: (invoice.currency as string) || DEFAULT_CURRENCY,
    dueDate: formatDate(invoice.dueDate),
    customMessage: !reminder && input.message ? asHtml(input.message) : undefined,
    payUrl,
    viewUrl,
  }, reminder ? { [lang]: { ...customEmailTemplates?.[lang], body: reminder.body } } : customEmailTemplates)

  const subject = assertSafeMailHeaderValue("Subject", input.subject || reminder?.subject || emailData.subject)
  const to = assertSafeMailHeaderValue("Recipient", input.recipientEmail)
  const pdf = Buffer.from(generateInvoicePdf({
    invoice: invoice as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: org?.name || "", settings: await invoiceSettingsWithStamp(orgId, invoiceSettings),
  }))
  const filename = invoicePdfFilename(invoice.invoiceNumber)

  if (ownBox) {
    try {
      const transporter = createSecureSmtpTransport({ host: smtpHost, port: smtpPort, user: smtpUser, pass: smtpPass })
      await transporter.sendMail({
        from: `"${fromName}" <${smtpFrom}>`, to, subject, html: emailData.html,
        attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
      })
    } catch (error) {
      throw new InvoiceMailRefusedError(error instanceof Error ? error.message : "SMTP refused the letter")
    }
  } else {
    // `sendEmail` takes a file by its path, and only from /tmp or the mail's own folder.
    const file = path.join("/tmp", `invoice-${invoiceId.replace(/[^\w-]/g, "")}-${randomBytes(6).toString("hex")}.pdf`)
    await writeFile(file, pdf, { mode: 0o600 })
    try {
      const result = await sendEmail({ to, subject, html: emailData.html, replyTo, organizationId: orgId, transactional: true, contactId: invoice.contactId ?? undefined, attachments: [{ filename, path: file }] })
      if (!result.success) {
        if (result.error === "SMTP not configured") return { sent: false, code: "MAIL_NOT_CONNECTED" }
        throw new InvoiceMailRefusedError(result.error ?? "the letter was not taken")
      }
    } finally {
      await unlink(file).catch(() => {})
    }
  }

  if (reminder) return { sent: true }
  await prisma.invoice.updateMany({
    where: { id: invoiceId, organizationId: orgId },
    data: { status: invoice.status === "draft" ? "sent" : invoice.status, sentAt: new Date(), recipientEmail: input.recipientEmail },
  })
  return { sent: true }
}

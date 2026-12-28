/**
 * An invoice to its customer by e-mail — the one way it goes: the «Send» button (POST /api/v1/invoices/[id]/send) and a
 * recurring invoice that sends itself (src/lib/invoices/recurring-issue.ts) both come here, so neither can skip what the
 * other checks: a contract not yet in force keeps its invoice (src/lib/clm/invoice-hold.ts), the card-payment button
 * goes in when the organization takes cards, and the invoice becomes «sent» only once the mail server took it.
 *
 * Where it leaves from is mail-out.ts, what it says is letter.ts, the file is the PDF of src/lib/invoice-pdf.ts.
 */
import { prisma } from "@/lib/prisma"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { invoiceSettingsWithPictures } from "@/lib/company-marks"
import { fillLetter, letterHtml, letterOf, letterSubject, letterValues } from "@/lib/invoices/letter"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { InvoiceMailRefusedError, invoiceMailRoad, mailInvoice } from "@/lib/invoices/mail-out"
import { sheetLanguage } from "@/lib/invoices/sheet-words"
import { appBaseUrl, ensureInvoiceViewToken, invoicePageUrl, onlinePaymentAvailability } from "@/lib/payments/kapitalbank/invoice-checkout"
import { invoiceHeldByContract } from "@/lib/clm/invoice-hold"
import { reminderSubject, reminderText } from "@/lib/invoices/reminder-words"
import { decimalToNumber } from "@/lib/prisma-decimal"

export { InvoiceMailRefusedError }

export type SendInvoiceOutcome =
  | { sent: true }
  | { sent: false; code: "NOT_FOUND" }
  | { sent: false; code: "HELD"; hold: NonNullable<Awaited<ReturnType<typeof invoiceHeldByContract>>> }
  /** Neither a domain of its own, nor an SMTP box, nor the platform's address: there is nowhere to send from. */
  | { sent: false; code: "MAIL_NOT_CONNECTED" }

export interface SendInvoiceInput {
  recipientEmail: string
  subject?: string
  message?: string
  /** «Xatırlat» (src/lib/invoices/remind.ts): the letter says what is left to pay, and the invoice stays in the state it is in. */
  reminder?: boolean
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
  const invoiceSettings = (settings.invoice as Record<string, unknown>) || {}
  const road = await invoiceMailRoad(orgId, org?.name, settings)
  const company = road.fromName || (typeof invoiceSettings.companyName === "string" && invoiceSettings.companyName.trim()) || org?.name || "LeadDrive"
  const language = sheetLanguage(invoice.documentLanguage)

  // The page of the invoice, with a card-payment button when the organization takes cards and this one can be paid so.
  // A failure here never stops the e-mail: the PDF is in it.
  let link: { url: string; pays: boolean } | undefined
  try {
    const token = await ensureInvoiceViewToken(orgId, invoiceId)
    if (token) link = { url: invoicePageUrl(token, language), pays: (await onlinePaymentAvailability(orgId, invoice)).available }
  } catch (error) {
    console.error("[invoices/send] pay link failed", error)
  }

  // The company's own letter in the language of the document; a reminder says only what is left to pay.
  const values = letterValues(language, { company, number: invoice.invoiceNumber || "", amount: decimalToNumber(invoice.totalAmount), currency: (invoice.currency as string) || DEFAULT_CURRENCY, dueDate: invoice.dueDate })
  const text = input.reminder
    ? input.message?.trim() || reminderText({
        number: invoice.invoiceNumber, balance: decimalToNumber(invoice.balanceDue), currency: invoice.currency,
        dueDate: invoice.dueDate?.toISOString().slice(0, 10) ?? null, late: !!invoice.dueDate && invoice.dueDate.getTime() < Date.now() - 86_400_000,
      }, language)
    : fillLetter(letterOf(invoiceSettings, language).text, values)
  const logo = publicLogoPath(orgId, invoiceSettings)
  const outcome = await mailInvoice(orgId, road, {
    to: input.recipientEmail,
    subject: input.subject || (input.reminder ? reminderSubject(invoice.invoiceNumber, language) : letterSubject(language, invoice.invoiceNumber || "", company)),
    html: letterHtml({ language, company, number: invoice.invoiceNumber || "", text, message: input.reminder ? undefined : input.message, color: invoiceSettings.accentColor, logoUrl: logo && appBaseUrl() ? `${appBaseUrl()}${logo}` : undefined, link }),
    pdf: Buffer.from(generateInvoicePdf({
      invoice: invoice as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: org?.name || "", settings: await invoiceSettingsWithPictures(orgId, invoiceSettings, true),
    })),
    filename: invoicePdfFilename(invoice.invoiceNumber),
    contactId: invoice.contactId ?? undefined,
  })
  if (outcome === "nowhere") return { sent: false, code: "MAIL_NOT_CONNECTED" }

  if (input.reminder) return { sent: true }
  await prisma.invoice.updateMany({
    where: { id: invoiceId, organizationId: orgId },
    data: { status: invoice.status === "draft" ? "sent" : invoice.status, sentAt: new Date(), recipientEmail: input.recipientEmail },
  })
  return { sent: true }
}

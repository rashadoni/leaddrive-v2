/**
 * The way a letter of invoices leaves (src/lib/invoices/send-invoice.ts): the organization's verified domain («Почта
 * компании»), else its own SMTP box, else the platform's address under its name. The settings page names the address and
 * sends its trial letter by the same road, so what it says is what happens.
 */
import { randomBytes } from "node:crypto"
import { unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { verifiedCompanyMail } from "@/lib/company-mail/sender"
import { sendEmail } from "@/lib/email"
import { platformSenderAddress } from "@/lib/email-sender"
import { assertSafeMailHeaderValue, createSecureSmtpTransport } from "@/lib/secure-smtp"

/** The mail server refused the letter or could not be reached: what was to be sent stays as it was. */
export class InvoiceMailRefusedError extends Error {}

export interface MailRoad {
  via: "domain" | "smtp" | "platform"
  /** Empty — the platform has no address of its own here: there is nowhere to send from. */
  address: string
  /** An answer of the customer goes here: from the platform's address it would reach nobody of the company. */
  replyTo?: string
  fromName: string
  smtp?: { host: string; port: number; user?: string; pass?: string }
}

const word = (value: unknown) => (typeof value === "string" ? value.trim() : "")
// A line break in a header would let a second header in.
const oneLine = (value: string) => value.replace(/[\r\n]/g, "")

export async function invoiceMailRoad(orgId: string, organizationName: string | null | undefined, settings: Record<string, unknown>): Promise<MailRoad> {
  const smtp = (settings.smtp ?? {}) as Record<string, unknown>
  const invoice = (settings.invoice ?? {}) as Record<string, unknown>
  const fromName = oneLine(word(smtp.fromName) || word(invoice.companyName) || organizationName || "LeadDrive")
  const domain = await verifiedCompanyMail(orgId)
  if (domain) return { via: "domain", address: domain.fromEmail, fromName }
  const own = word(invoice.companyEmail)
  const replyTo = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(own) ? own : undefined
  const host = word(smtp.smtpHost) || word(smtp.host)
  if (host) {
    const user = word(smtp.smtpUser) || word(smtp.user) || undefined
    const pass = (typeof smtp.smtpPass === "string" && smtp.smtpPass) || (typeof smtp.pass === "string" && smtp.pass) || undefined
    return { via: "smtp", address: oneLine(word(smtp.fromEmail) || word(smtp.from) || user || ""), replyTo, fromName, smtp: { host, port: Number(smtp.smtpPort || smtp.port) || 587, user, pass } }
  }
  return { via: "platform", address: platformSenderAddress() ?? "", replyTo, fromName }
}

/** Throws `InvoiceMailRefusedError` when the server did not take it; «nowhere» — there is no road. */
export async function mailInvoice(orgId: string, road: MailRoad, letter: { to: string; subject: string; html: string; /** Without them the letter goes alone. */ pdf?: Buffer; filename?: string; contactId?: string }): Promise<"sent" | "nowhere"> {
  const subject = assertSafeMailHeaderValue("Subject", letter.subject)
  const to = assertSafeMailHeaderValue("Recipient", letter.to)
  if (road.smtp) {
    try {
      const transporter = createSecureSmtpTransport(road.smtp)
      await transporter.sendMail({
        from: `"${road.fromName}" <${road.address}>`, to, subject, html: letter.html,
        ...(letter.pdf ? { attachments: [{ filename: letter.filename, content: letter.pdf, contentType: "application/pdf" }] } : {}),
      })
      return "sent"
    } catch (error) {
      throw new InvoiceMailRefusedError(error instanceof Error ? error.message : "SMTP refused the letter")
    }
  }
  // `sendEmail` takes a file by its path, and only from /tmp or the mail's own folder.
  const file = letter.pdf ? path.join("/tmp", `invoice-${randomBytes(12).toString("hex")}.pdf`) : null
  if (file && letter.pdf) await writeFile(file, letter.pdf, { mode: 0o600 })
  try {
    const result = await sendEmail({ to, subject, html: letter.html, replyTo: road.replyTo, organizationId: orgId, transactional: true, contactId: letter.contactId, ...(file ? { attachments: [{ filename: letter.filename ?? "invoice.pdf", path: file }] } : {}) })
    if (result.success) return "sent"
    if (result.error === "SMTP not configured") return "nowhere"
    throw new InvoiceMailRefusedError(result.error ?? "the letter was not taken")
  } finally {
    if (file) await unlink(file).catch(() => {})
  }
}

/**
 * POST /api/v1/settings/invoice/trial-letter { language, text } — «Özümə göndər» of «Maliyyə parametrləri»: the letter as it
 * is on the screen, saved or not, with an invented invoice in it, by the very road a customer's letter goes
 * (src/lib/invoices/mail-out.ts). Only to the person who pressed: an address in the request is not even read.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { invoiceSettingsWithPictures } from "@/lib/company-marks"
import { organizationToday } from "@/lib/finance/today"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf"
import { invoiceDefaults } from "@/lib/invoices/defaults"
import { fillLetter, LETTER_MAX, letterHtml, letterSubject, letterValues, unknownPlaces } from "@/lib/invoices/letter"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { InvoiceMailRefusedError, invoiceMailRoad, mailInvoice } from "@/lib/invoices/mail-out"
import { sampleInvoice } from "@/lib/invoices/sample"
import { SHEET_LANGUAGES } from "@/lib/invoices/sheet-words"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { appBaseUrl } from "@/lib/payments/kapitalbank/invoice-checkout"
import { prisma } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"

const bodySchema = z.object({ language: z.enum(SHEET_LANGUAGES), text: z.string().trim().min(1).max(LETTER_MAX) }).strict()

export const POST = withRlsAuth("settings", "write", async (req, { orgId, userId }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || unknownPlaces(parsed.data.text).length > 0) return NextResponse.json({ error: "Not a letter", code: "LETTER_PLACE" }, { status: 400 })
  const person = userId ? ((await prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { email: true } })) as { email: string } | null) : null
  if (!person?.email) return NextResponse.json({ error: "Nobody to send to", code: "NO_ADDRESS" }, { status: 400 })
  if (!checkRateLimit(`trial-letter:${orgId}:${userId}`, { maxRequests: 5, windowMs: 60_000 })) return NextResponse.json({ error: "Too many letters", code: "RATE_LIMITED" }, { status: 429 })

  const { language, text } = parsed.data
  const org = (await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })) as { name: string; settings: unknown } | null
  const settings = (org?.settings ?? {}) as Record<string, unknown>
  const own = (settings.invoice ?? {}) as Record<string, unknown>
  const road = await invoiceMailRoad(orgId, org?.name, settings)
  const company = road?.fromName || org?.name || "LeadDrive"
  const defaults = invoiceDefaults(settings)
  const sample = sampleInvoice(language, {
    number: await generateInvoiceNumber(orgId), terms: defaults.paymentTerms, currency: await resolveOrgDefaultCurrency(orgId),
    vat: defaults.includeVat ? vatPercent(defaults.taxRate) : null, today: organizationToday(settings, new Date()).today.toISOString().slice(0, 10),
  })
  const logo = publicLogoPath(orgId, own)
  try {
    const outcome = await mailInvoice(orgId, road, {
      to: person.email, subject: letterSubject(language, sample.number, company),
      html: letterHtml({
        language, company, number: sample.number, color: own.accentColor, logoUrl: logo && appBaseUrl() ? `${appBaseUrl()}${logo}` : undefined,
        text: fillLetter(text, letterValues(language, { company, number: sample.number, amount: sample.total, currency: sample.currency, dueDate: `${sample.dueDate}T00:00:00.000Z` })),
        // There is no invoice behind it: the button opens the settings it was sent from.
        link: appBaseUrl() ? { url: `${appBaseUrl()}/finance/settings?tab=letter`, pays: false } : undefined,
      }),
      pdf: Buffer.from(generateInvoicePdf({
        orgName: org?.name ?? "", settings: await invoiceSettingsWithPictures(orgId, own, true),
        invoice: {
          invoiceNumber: sample.number, documentLanguage: language, currency: sample.currency, company: { name: sample.customer, voen: sample.customerVoen }, items: sample.lines,
          issueDate: `${sample.issueDate}T00:00:00.000Z`, dueDate: `${sample.dueDate}T00:00:00.000Z`, subtotal: sample.subtotal, discountAmount: 0, includeVat: sample.vat !== null, taxRate: (sample.vat ?? 0) / 100, taxAmount: sample.tax, totalAmount: sample.total, paidAmount: 0,
        },
      })),
      filename: invoicePdfFilename(sample.number),
    })
    if (outcome === "nowhere") return NextResponse.json({ error: "Mail is not connected", code: "MAIL_NOT_CONNECTED" }, { status: 409 })
    return NextResponse.json({ success: true, data: { to: person.email } })
  } catch (error) {
    if (!(error instanceof InvoiceMailRefusedError)) throw error
    console.warn("[settings/invoice/trial-letter] refused", error.message)
    return NextResponse.json({ error: "The mail server did not take it", code: "MAIL_FAILED" }, { status: 502 })
  }
})

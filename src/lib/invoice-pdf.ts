/**
 * An invoice as a PDF: the sheet of the screen (src/components/invoices/invoice-sheet.tsx) drawn with jsPDF — the same
 * places in the same order, the same words (src/lib/invoices/sheet-words.ts), the company's logo and colour, and, on what
 * goes to the customer, the signature and the stamp. It leaves by e-mail, is downloaded from the customer's page and stands
 * in one file with a contract and its papers (src/lib/clm/contract-pack-pdf.ts).
 *
 * Until 2026-12-28 there were two more invoices beside the sheet — a page of HTML and a PDF of its own — in another colour
 * and with other words; the logo stood on neither.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { companySigner } from "@/lib/company-signer"
import { formatDate } from "@/lib/format-date"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import { sheetLanguage, SHEET_WORDS } from "@/lib/invoices/sheet-words"
import { vatPercent } from "@/lib/invoices/vat-rate"

export interface InvoicePdfInput {
  invoice: Record<string, unknown> & {
    invoiceNumber: string
    currency: string
    items: Array<Record<string, unknown>>
    company?: Record<string, unknown> | null
  }
  orgName: string
  /** `settings.invoice` with its pictures (`invoiceSettingsWithPictures`). */
  settings: Record<string, unknown>
}

type Rgb = [number, number, number]
const INK: Rgb = [31, 26, 22]
const MUTED: Rgb = [107, 98, 91]
const LINE: Rgb = [226, 220, 214]
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")
const picture = (value: unknown) => (typeof value === "string" && value.startsWith("data:image/") ? value : "")

export function invoiceMoney(value: unknown, lang: string): string {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return "—"
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".")
  const sign = amount < 0 ? "-" : ""
  return lang === "en" ? `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}` : `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

/** «10 yanvar 2027»: a day kept at midnight UTC, in the language of the document. */
export function invoiceDate(value: unknown, lang: string): string {
  if (!value) return "—"
  return formatDate(value as string | Date, lang === "en" ? "en-GB" : lang, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) || "—"
}

/** The name of the file: the invoice's number without what a file name cannot carry. */
export function invoicePdfFilename(invoiceNumber: string | null | undefined): string {
  return `${(invoiceNumber || "invoice").replace(/[^\w.\-]/g, "_").slice(0, 80)}.pdf`
}

const MARGIN = 18
const TOP = 18
/** Height of one line of text at a size, in mm. */
const step = (size: number) => size * 0.48

export function generateInvoicePdf({ invoice, orgName, settings }: InvoicePdfInput): Uint8Array {
  const lang = sheetLanguage(invoice.documentLanguage)
  const w = SHEET_WORDS[lang]
  const accent = rgb(sheetHex(settings.accentColor))
  const money = (value: unknown) => invoiceMoney(value, lang)

  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const right = doc.internal.pageSize.getWidth() - MARGIN
  const bottom = doc.internal.pageSize.getHeight() - 18
  const width = right - MARGIN
  let y = TOP

  /** Writes lines at a place and returns the height they took; long ones are wrapped to `wide`. */
  const write = (value: string, x: number, at: number, options: { size?: number; bold?: boolean; color?: Rgb; wide?: number; align?: "left" | "right" } = {}) => {
    const { size = 9.5, bold = false, color = INK, wide, align = "left" } = options
    doc.setFont(FONT, bold ? "bold" : "normal")
    doc.setFontSize(size)
    doc.setTextColor(...color)
    const lines = (wide ? doc.splitTextToSize(value, wide) : [value]) as string[]
    lines.forEach((line, index) => doc.text(line, x, at + index * step(size), { align }))
    return lines.length * step(size)
  }
  /** A picture inside a box, by its own proportions; returns its width, 0 when jsPDF cannot read it. */
  const draw = (data: string, name: string, x: number, at: number, box: { w: number; h: number }) => {
    try {
      const own = doc.getImageProperties(data)
      const scale = Math.min(box.w / own.width, box.h / own.height)
      const size = { w: own.width * scale, h: own.height * scale }
      doc.addImage(data, data.startsWith("data:image/png") ? "PNG" : "JPEG", x, at + (box.h - size.h) / 2, size.w, size.h, name)
      return size.w
    } catch {
      return 0
    }
  }
  const rule = (from: number, to: number, at: number, color: Rgb, thick = 0.2) => {
    doc.setDrawColor(...color)
    doc.setLineWidth(thick)
    doc.line(from, at, to, at)
  }
  const page = () => { doc.addPage(); y = TOP }
  const room = (height: number) => { if (y + height > bottom) page() }

  // ── Who it is from, and what it is ──
  const name = text(settings.companyName) || orgName
  const voen = text(settings.companyVoen) || text(invoice.sellerVoen)
  const logo = picture(settings.companyLogoUrl)
  const logoWidth = logo ? draw(logo, "invoice-logo", MARGIN, y - 4, { w: 34, h: 15 }) : 0
  if (!logoWidth) {
    doc.setFillColor(...accent)
    doc.roundedRect(MARGIN, y - 4, 13, 13, 3, 3, "F")
    doc.setFont(FONT, "bold")
    doc.setFontSize(17)
    doc.setTextColor(255, 255, 255)
    doc.text(sheetLetter(name), MARGIN + 6.5, y + 4.7, { align: "center" })
  }
  const sellerX = MARGIN + (logoWidth || 13) + 4.5
  const headRight = 62
  let sellerY = y
  sellerY += write(name || w.from, sellerX, sellerY, { size: 11.5, bold: true, wide: right - headRight - sellerX - 4 })
  for (const line of [voen && `VÖEN ${voen}`, text(settings.companyAddress), text(settings.companyPhone), text(settings.companyEmail)]) {
    if (line) sellerY += write(line, sellerX, sellerY, { size: 8.5, color: MUTED, wide: right - headRight - sellerX - 4 })
  }
  write(w.invoice, right, y + 1, { size: 16, bold: true, color: accent, align: "right" })
  write(text(invoice.invoiceNumber), right, y + 8, { size: 10, bold: true, align: "right" })
  write(invoiceDate(invoice.issueDate, lang), right, y + 13, { size: 8.5, color: MUTED, align: "right" })
  y = Math.max(sellerY, y + 15) + 8

  // ── To whom, and by when ──
  const buyer = invoice.company ?? null
  let buyerY = y
  buyerY += write(w.to, MARGIN, buyerY, { size: 8.5, color: MUTED })
  buyerY += write(text(buyer?.name) || text(invoice.recipientName) || "—", MARGIN, buyerY + 0.6, { size: 10.5, bold: true, wide: width * 0.58 }) + 0.6
  const buyerVoen = text(invoice.voen) || text(buyer?.voen)
  for (const line of [buyerVoen && `VÖEN ${buyerVoen}`, text(buyer?.address)]) if (line) buyerY += write(line, MARGIN, buyerY, { size: 8.5, color: MUTED, wide: width * 0.58 })
  write(w.due, right, y, { size: 8.5, color: MUTED, align: "right" })
  write(invoiceDate(invoice.dueDate, lang), right, y + step(8.5) + 0.6, { size: 10.5, bold: true, align: "right" })
  y = Math.max(buyerY, y + 11) + 6

  // ── The lines ──
  const items = invoice.items
  const sumX = right
  const priceX = right - 34
  const countX = priceX - 34
  const nameWide = countX - 18 - MARGIN
  const head = () => {
    write(w.service, MARGIN, y, { size: 8.5, color: MUTED })
    write(w.count, countX, y, { size: 8.5, color: MUTED, align: "right" })
    write(w.price, priceX, y, { size: 8.5, color: MUTED, align: "right" })
    write(w.sum, sumX, y, { size: 8.5, color: MUTED, align: "right" })
    y += 2.6
    rule(MARGIN, right, y, accent, 0.6)
    y += 5.6
  }
  head()
  for (const item of items) {
    doc.setFontSize(9.5)
    const title = doc.splitTextToSize(text(item.name) || w.noName, nameWide) as string[]
    doc.setFontSize(8)
    const about = text(item.description) ? (doc.splitTextToSize(text(item.description), nameWide) as string[]) : []
    const height = Math.max(title.length * step(9.5) + about.length * step(8), step(9.5) + (Number(item.discount) > 0 ? step(8) : 0))
    if (y + height > bottom - 6) { page(); head() }
    const quantity = String(item.quantity ?? "").replace(".", lang === "en" ? "." : ",")
    write(quantity, countX, y, { align: "right" })
    write(money(item.unitPrice), priceX, y, { align: "right" })
    if (Number(item.discount) > 0) write(`−${String(item.discount).replace(".", lang === "en" ? "." : ",")}%`, priceX, y + step(9.5), { size: 8, color: MUTED, align: "right" })
    write(money(item.total), sumX, y, { align: "right" })
    title.forEach((line, index) => write(line, MARGIN, y + index * step(9.5)))
    about.forEach((line, index) => write(line, MARGIN, y + title.length * step(9.5) + index * step(8), { size: 8, color: MUTED }))
    y += height
    rule(MARGIN, right, y - 1, LINE)
    y += 5
  }

  // ── The totals ──
  const off = Number(invoice.discountAmount) > 0
  const rows: Array<[string, string]> = []
  if (off || invoice.includeVat) rows.push([off ? w.subtotal : w.net, money(invoice.subtotal)])
  if (off) rows.push([w.discount, `−${money(invoice.discountAmount)}`])
  if (invoice.includeVat) rows.push([`${w.vat} ${String(vatPercent(Number(invoice.taxRate))).replace(".", lang === "en" ? "." : ",")}%`, money(invoice.taxAmount)])
  const part = Number(invoice.paidAmount) > 0
  room(rows.length * 5.2 + 12 + (part ? 12 : 0))
  const totalsX = right - 78
  y += 1
  for (const [label, value] of rows) {
    write(label, totalsX, y, { color: MUTED })
    write(value, right, y, { align: "right" })
    y += 5.2
  }
  const strong = (label: string, value: unknown) => {
    rule(totalsX, right, y - 2, accent, 0.6)
    y += 4
    write(label, totalsX, y, { size: 12, bold: true, color: accent })
    write(`${money(value)} ${invoice.currency}`, right, y, { size: 12, bold: true, color: accent, align: "right" })
    y += 7
  }
  strong(w.pay, invoice.totalAmount)
  if (part) {
    write(w.paid, totalsX, y, { color: MUTED })
    write(money(invoice.paidAmount), right, y, { align: "right" })
    y += 5.2
    strong(w.left, invoice.balanceDue)
  }

  // ── Our bank, and who signs ──
  const bank = [
    text(settings.bankAccount) && `IBAN ${text(settings.bankAccount)}`,
    [text(settings.bankCode) && `${w.bankCode} ${text(settings.bankCode)}`, text(settings.bankSwift) && `SWIFT ${text(settings.bankSwift)}`].filter(Boolean).join(", "),
    text(settings.bankVoen) && `VÖEN ${text(settings.bankVoen)}`,
    text(settings.bankCorrAccount) && `${w.corr} ${text(settings.bankCorrAccount)}`,
  ].filter((line): line is string => !!line)
  const signer = companySigner(settings)
  const stamp = picture(settings.companyStampUrl)
  const signature = picture(settings.signerSignatureUrl)
  const signs = signer.name || signer.title || stamp || signature
  if (bank.length || text(settings.bankName) || signs) {
    room(Math.max(12 + bank.length * 4.4, signs ? (stamp ? 48 : signature ? 32 : 22) : 0) + 6)
    y += 3
    rule(MARGIN, right, y, LINE)
    y += 7
    const half = width * 0.55
    let bankY = y
    if (bank.length || text(settings.bankName)) {
      bankY += write(w.bank, MARGIN, bankY, { size: 8.5, color: MUTED })
      if (text(settings.bankName)) bankY += write(text(settings.bankName), MARGIN, bankY + 0.6, { size: 10, bold: true, wide: half - 6 }) + 0.6
      for (const line of bank) bankY += write(line, MARGIN, bankY, { size: 8.5, color: MUTED, wide: half - 6 })
    }
    const signX = MARGIN + half + 4
    let signY = y
    if (signs) {
      if (signer.title) signY += write(signer.title, signX, signY, { size: 8.5, color: MUTED, wide: right - signX })
      if (signer.name) signY += write(signer.name, signX, signY + 0.6, { size: 10, bold: true, wide: right - signX }) + 0.6
      if (signature || stamp) {
        const drawn = signature ? draw(signature, "invoice-signature", signX, signY - 1 + (stamp ? 8 : 0), { w: 36, h: 16 }) : 0
        if (stamp) draw(stamp, "invoice-stamp", signX + (drawn ? drawn - 7 : 0), signY - 2, { w: 34, h: 34 })
        signY += stamp ? 34 : 17
      } else {
        rule(signX, right, signY + 8, MUTED)
        signY += 10
      }
    }
    y = Math.max(bankY, signY) + 5
  }

  // ── The terms and the note at the bottom ──
  for (const note of [text(invoice.notes), text(invoice.termsAndConditions) || text(settings.termsAndConditions), text(invoice.footerNote) || text(settings.footerNote)]) {
    if (!note) continue
    doc.setFont(FONT, "normal")
    doc.setFontSize(8.5)
    for (const line of doc.splitTextToSize(note, width) as string[]) {
      room(0)
      write(line, MARGIN, y, { size: 8.5, color: MUTED })
      y += step(8.5)
    }
    y += 2
  }

  // «N / M» on every page of a long one.
  const pages = doc.getNumberOfPages()
  if (pages > 1) for (let n = 1; n <= pages; n++) {
    doc.setPage(n)
    write(`${n} / ${pages}`, right, doc.internal.pageSize.getHeight() - 9, { size: 8, color: MUTED, align: "right" })
  }
  return new Uint8Array(doc.output("arraybuffer"))
}

/**
 * An invoice as a PDF (owner 2026-12-20, «сделай» on «общий PDF пакета документов»): the same sheet the invoice's own
 * page prints (src/lib/invoice-html.ts) — seller, buyer, the lines, the totals with VAT, our bank, who signs and the
 * stamp — drawn with jsPDF, so it can stand in one file with the contract, its appendix and its act
 * (src/lib/clm/contract-pack-pdf.ts). The words are invoice-html's own (`getInvoiceLabels`).
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { getInvoiceLabels } from "@/lib/invoice-html"
import { companySigner } from "@/lib/company-signer"
import { paymentTermsKey } from "@/lib/invoices/payment-terms"

export interface InvoicePdfInput {
  invoice: Record<string, unknown> & {
    invoiceNumber: string
    currency: string
    items: Array<Record<string, unknown>>
    company?: Record<string, unknown> | null
  }
  orgName: string
  /** `settings.invoice`, with the stamp as a picture (`invoiceSettingsWithStamp`) when it is to be printed. */
  settings: Record<string, unknown>
}

const TEAL: [number, number, number] = [8, 145, 178]
const PALE: [number, number, number] = [240, 253, 250]

const NAME_WORD: Record<string, { name: string; address: string }> = {
  az: { name: "Ad", address: "Ünvan" },
  ru: { name: "Название", address: "Адрес" },
  en: { name: "Name", address: "Address" },
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

export function invoiceMoney(value: unknown, lang: string): string {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return "—"
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".")
  const sign = amount < 0 ? "-" : ""
  return lang === "en" ? `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}` : `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

export function invoiceDate(value: unknown): string {
  if (!value) return "—"
  const date = new Date(value as string)
  if (Number.isNaN(date.getTime())) return "—"
  const two = (n: number) => String(n).padStart(2, "0")
  return `${two(date.getUTCDate())}.${two(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`
}

/** The name of the file: the invoice's number without what a file name cannot carry. */
export function invoicePdfFilename(invoiceNumber: string | null | undefined): string {
  return `${(invoiceNumber || "invoice").replace(/[^\w.\-]/g, "_").slice(0, 80)}.pdf`
}

export function generateInvoicePdf(input: InvoicePdfInput): Uint8Array {
  const { invoice, settings } = input
  const lang = text(invoice.documentLanguage) === "ru" ? "ru" : text(invoice.documentLanguage) === "en" ? "en" : "az"
  const L = getInvoiceLabels(lang)
  const W = NAME_WORD[lang]
  const money = (value: unknown) => `${invoiceMoney(value, lang)} ${invoice.currency}`

  const companyName = text(settings.companyName) || input.orgName
  const companyAddress = text(settings.companyAddress)
  const companyVoen = text(settings.companyVoen) || text(invoice.sellerVoen)
  const buyer = (invoice.company ?? null) as Record<string, unknown> | null
  const buyerVoen = text(invoice.voen) || text(buyer?.voen)
  const signer = companySigner(settings)
  const stamp = typeof settings.companyStampUrl === "string" && settings.companyStampUrl.startsWith("data:image/") ? settings.companyStampUrl : ""

  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 15
  const width = pageWidth - margin * 2
  const bottom = pageHeight - 18

  // ── The band: our name and the invoice's number ──
  doc.setFillColor(...TEAL)
  doc.rect(0, 0, pageWidth, 26, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont(FONT, "bold")
  doc.setFontSize(13)
  doc.text(doc.splitTextToSize(companyName, width * 0.6) as string[], margin, 11)
  doc.setFont(FONT, "normal")
  doc.setFontSize(8)
  const sub = [companyVoen && `VÖEN: ${companyVoen}`, companyAddress].filter(Boolean).join(" · ")
  if (sub) doc.text(doc.splitTextToSize(sub, width * 0.6)[0] as string, margin, 20)
  doc.setFont(FONT, "bold")
  doc.setFontSize(15)
  doc.text(L.invoiceTitle.toLocaleUpperCase(lang === "az" ? "tr" : lang), pageWidth - margin, 12, { align: "right" })
  doc.setFont(FONT, "normal")
  doc.setFontSize(9)
  doc.text(`# ${invoice.invoiceNumber}`, pageWidth - margin, 19, { align: "right" })

  // ── Dates ──
  let y = 32
  doc.setTextColor(...TEAL)
  doc.setFontSize(8.5)
  const dates = [
    `${L.date}: ${invoiceDate(invoice.issueDate)}`,
    `${L.dueDate}: ${invoiceDate(invoice.dueDate)}`,
    text(invoice.paymentTerms) && `${L.paymentTermsLabel}: ${L.paymentTerms[paymentTermsKey(text(invoice.paymentTerms))] ?? text(invoice.paymentTerms)}`,
    text(settings.companyEmail) && `${L.email}: ${text(settings.companyEmail)}`,
    text(settings.companyPhone) && `${L.phone}: ${text(settings.companyPhone)}`,
  ].filter(Boolean) as string[]
  doc.text(doc.splitTextToSize(dates.join("    "), width) as string[], margin, y)
  y += 7

  // ── Seller and buyer ──
  const boxWidth = (width - 6) / 2
  const partyRows = (rows: Array<[string, string]>) => rows.filter(([, v]) => v)
  const seller = partyRows([[W.name, companyName], ["VÖEN", companyVoen], [W.address, companyAddress]])
  const client = partyRows([
    [W.name, text(buyer?.name) || "—"],
    ["VÖEN", buyerVoen],
    [W.address, text(buyer?.address)],
    [L.email, text(buyer?.email)],
    [L.phone, text(buyer?.phone)],
  ])
  const box = (x: number, title: string, rows: Array<[string, string]>): number => {
    doc.setFontSize(8.5)
    const wrapped = rows.map(([k, v]) => [k, doc.splitTextToSize(v, boxWidth - 26) as string[]] as const)
    const height = 7 + wrapped.reduce((sum, [, lines]) => sum + lines.length * 4, 0) + 3
    doc.setFillColor(...PALE)
    doc.setDrawColor(178, 235, 242)
    doc.rect(x, y, boxWidth, height, "FD")
    doc.setFillColor(...TEAL)
    doc.rect(x, y, boxWidth, 5.5, "F")
    doc.setTextColor(255, 255, 255)
    doc.setFont(FONT, "bold")
    doc.setFontSize(7.5)
    doc.text(title.toLocaleUpperCase(lang === "az" ? "tr" : lang), x + 3, y + 3.9)
    let row = y + 10
    for (const [k, lines] of wrapped) {
      doc.setFont(FONT, "normal")
      doc.setTextColor(14, 116, 144)
      doc.setFontSize(8.5)
      doc.text(`${k}:`, x + 3, row)
      doc.setTextColor(34, 34, 34)
      doc.setFont(FONT, "bold")
      doc.text(lines, x + 24, row)
      row += lines.length * 4
    }
    return height
  }
  const partiesHeight = Math.max(box(margin, L.seller, seller), box(margin + boxWidth + 6, L.buyer, client))
  y += partiesHeight + 6

  // ── The lines ──
  const items = invoice.items
  const withDiscount = items.some((item) => Number(item.discount) > 0)
  const cols = withDiscount
    ? [{ w: 8, a: "left" }, { w: 0, a: "left" }, { w: 16, a: "right" }, { w: 30, a: "right" }, { w: 16, a: "right" }, { w: 32, a: "right" }]
    : [{ w: 8, a: "left" }, { w: 0, a: "left" }, { w: 16, a: "right" }, { w: 32, a: "right" }, { w: 34, a: "right" }]
  cols[1].w = width - cols.reduce((s, c) => s + c.w, 0)
  const head = withDiscount ? ["#", L.itemName, L.qty, L.price, L.disc, L.sum] : ["#", L.itemName, L.qty, L.price, L.sum]
  const header = () => {
    doc.setFillColor(...TEAL)
    doc.rect(margin, y, width, 6.5, "F")
    doc.setTextColor(255, 255, 255)
    doc.setFont(FONT, "bold")
    doc.setFontSize(7.5)
    let x = margin
    head.forEach((title, i) => {
      const c = cols[i]
      doc.text(title, c.a === "right" ? x + c.w - 2 : x + 2, y + 4.4, { align: c.a as "left" | "right" })
      x += c.w
    })
    y += 6.5
  }
  header()
  items.forEach((item, index) => {
    doc.setFontSize(8.5)
    const name = doc.splitTextToSize(text(item.name) || "—", cols[1].w - 4) as string[]
    const description = text(item.description) ? (doc.splitTextToSize(text(item.description), cols[1].w - 4) as string[]) : []
    const height = 3 + (name.length + description.length) * 4
    if (y + height > bottom - 30) {
      doc.addPage()
      y = 18
      header()
    }
    if (index % 2 === 1) {
      doc.setFillColor(...PALE)
      doc.rect(margin, y, width, height, "F")
    }
    const cells = withDiscount
      ? [String(index + 1), "", String(item.quantity ?? ""), money(item.unitPrice), Number(item.discount) > 0 ? `${item.discount}%` : "—", money(item.total)]
      : [String(index + 1), "", String(item.quantity ?? ""), money(item.unitPrice), money(item.total)]
    let x = margin
    cells.forEach((cell, i) => {
      const c = cols[i]
      if (i === 1) {
        doc.setTextColor(51, 51, 51)
        doc.setFont(FONT, "normal")
        doc.text(name, x + 2, y + 4.5)
        if (description.length) {
          doc.setTextColor(150, 150, 150)
          doc.setFontSize(7.5)
          doc.text(description, x + 2, y + 4.5 + name.length * 4)
          doc.setFontSize(8.5)
        }
      } else {
        const last = i === cells.length - 1
        doc.setTextColor(...(last ? TEAL : i === 0 ? ([170, 170, 170] as [number, number, number]) : ([51, 51, 51] as [number, number, number])))
        doc.setFont(FONT, last ? "bold" : "normal")
        doc.text(cell, c.a === "right" ? x + c.w - 2 : x + 2, y + 4.5, { align: c.a as "left" | "right" })
      }
      x += c.w
    })
    doc.setDrawColor(224, 242, 241)
    doc.line(margin, y + height, margin + width, y + height)
    y += height
  })

  // ── The totals ──
  y += 4
  const totals: Array<[string, string, boolean]> = [[L.subtotal, money(invoice.subtotal), false]]
  if (Number(invoice.discountAmount) > 0) totals.push([L.discount, `−${money(invoice.discountAmount)}`, false])
  if (invoice.includeVat) totals.push([`${L.vat} ${Math.round(Number(invoice.taxRate) * 10000) / 100}%`, money(invoice.taxAmount), false])
  totals.push([L.total, money(invoice.totalAmount), true])
  if (Number(invoice.paidAmount) > 0) {
    totals.push([L.paid, money(invoice.paidAmount), false])
    totals.push([L.balance, money(invoice.balanceDue), true])
  }
  const totalsWidth = 78
  if (y + totals.length * 7 > bottom) {
    doc.addPage()
    y = 18
  }
  for (const [label, value, strong] of totals) {
    const x = margin + width - totalsWidth
    if (strong) {
      doc.setFillColor(...TEAL)
      doc.rect(x, y, totalsWidth, 7, "F")
      doc.setTextColor(255, 255, 255)
      doc.setFont(FONT, "bold")
      doc.setFontSize(10)
    } else {
      doc.setDrawColor(178, 235, 242)
      doc.rect(x, y, totalsWidth, 7, "S")
      doc.setTextColor(85, 85, 85)
      doc.setFont(FONT, "normal")
      doc.setFontSize(9)
    }
    doc.text(label, x + 3, y + 4.8)
    doc.text(value, x + totalsWidth - 3, y + 4.8, { align: "right" })
    y += 7
  }
  y += 6

  // ── Our bank, and who signs ──
  const bank = partyRows([
    ["Bank", text(settings.bankName)],
    ["VÖEN", text(settings.bankVoen)],
    ["Kod", text(settings.bankCode)],
    ["SWIFT", text(settings.bankSwift)],
    ["M/H", text(settings.bankCorrAccount)],
    ["H/H", text(settings.bankAccount)],
  ])
  const signHeight = stamp ? 62 : 34
  if (y + Math.max(signHeight, 12 + bank.length * 4.5) > bottom) {
    doc.addPage()
    y = 18
  }
  if (bank.length) box(margin, L.bank, bank)
  const sx = margin + boxWidth + 6
  doc.setDrawColor(178, 235, 242)
  doc.rect(sx, y, boxWidth, signHeight, "S")
  doc.setFillColor(...TEAL)
  doc.rect(sx, y, boxWidth, 5.5, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont(FONT, "bold")
  doc.setFontSize(7.5)
  doc.text(L.stamp.toLocaleUpperCase(lang === "az" ? "tr" : lang), sx + 3, y + 3.9)
  let sy = y + 9
  if (stamp) {
    try {
      const kind = stamp.startsWith("data:image/png") ? "PNG" : "JPEG"
      doc.addImage(stamp, kind, sx + boxWidth / 2 - 18, sy, 36, 36, "invoice-stamp")
    } catch {
      // a picture jsPDF cannot read: the line and the name stay
    }
    sy += 38
  } else sy += 10
  doc.setDrawColor(51, 51, 51)
  doc.line(sx + boxWidth / 2 - 30, sy, sx + boxWidth / 2 + 30, sy)
  doc.setTextColor(...TEAL)
  doc.setFont(FONT, "bold")
  doc.setFontSize(9)
  if (signer.name) doc.text(signer.name, sx + boxWidth / 2, sy + 5, { align: "center" })
  doc.setTextColor(119, 119, 119)
  doc.setFont(FONT, "normal")
  doc.setFontSize(8)
  if (signer.title) doc.text(signer.title, sx + boxWidth / 2, sy + 9, { align: "center" })
  y += signHeight + 6

  // ── Terms and the note ──
  const terms = text(invoice.termsAndConditions) || text(settings.termsAndConditions)
  const note = text(invoice.footerNote) || text(settings.footerNote)
  if (terms || note) {
    doc.setFontSize(8)
    doc.setTextColor(140, 140, 140)
    const lines = [...(terms ? (doc.splitTextToSize(`${L.terms}: ${terms}`, width) as string[]) : []), ...(note ? (doc.splitTextToSize(note, width) as string[]) : [])]
    for (const line of lines) {
      if (y > bottom) {
        doc.addPage()
        y = 18
      }
      doc.text(line, margin, y)
      y += 3.8
    }
  }

  // «page N / M» on every page
  const pages = doc.getNumberOfPages()
  if (pages > 1) {
    for (let n = 1; n <= pages; n++) {
      doc.setPage(n)
      doc.setFontSize(7.5)
      doc.setTextColor(150, 150, 150)
      doc.text(`${n} / ${pages}`, pageWidth - margin, pageHeight - 8, { align: "right" })
    }
  }
  return new Uint8Array(doc.output("arraybuffer"))
}

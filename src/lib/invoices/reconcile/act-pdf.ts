/**
 * The act of reconciliation as a PDF: what the customer reads by the link, on paper with places for both signatures and
 * stamps. An answer by the link is no signature: whoever needs one prints this and signs it.
 */
import jsPDF from "jspdf"
import { companySigner } from "@/lib/company-signer"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import type { Statement } from "@/lib/invoices/reconcile/rules"
import { ACT_WORDS, actPeriod, actResult, moveName } from "@/lib/invoices/reconcile/words"
import { sheetDay, sheetMoney, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

export interface ActPdfInput {
  statement: Statement
  currency: string
  language: SheetLanguage
  customer: string
  orgName: string
  /** `settings.invoice` with its logo (`invoiceSettingsWithPictures`, unsigned). */
  settings: Record<string, unknown>
  /** Who agreed by the link and when. */
  agreed?: { by: string; at: string } | null
}

type Rgb = [number, number, number]
const INK: Rgb = [31, 26, 22], MUTED: Rgb = [107, 98, 91], LINE: Rgb = [226, 220, 214], SOFT: Rgb = [246, 242, 238]
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")
const plain = (value: string) => value.replaceAll("\u00a0", " ")
const step = (size: number) => size * 0.48
const MARGIN = 18, TOP = 18, ROW = 7

export const actPdfFilename = (language: SheetLanguage, to: string): string => `${ACT_WORDS[language].file}-${to}.pdf`

export function generateActPdf({ statement, currency, language, customer, orgName, settings, agreed }: ActPdfInput): Uint8Array {
  const w = ACT_WORDS[language], accent = rgb(sheetHex(settings.accentColor)), company = text(settings.companyName) || orgName
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const right = doc.internal.pageSize.getWidth() - MARGIN, bottom = doc.internal.pageSize.getHeight() - 18, width = right - MARGIN
  let y = TOP

  const write = (value: string, x: number, at: number, { size = 9.5, bold = false, color = INK, wide, align = "left" }: { size?: number; bold?: boolean; color?: Rgb; wide?: number; align?: "left" | "right" } = {}) => {
    doc.setFont(FONT, bold ? "bold" : "normal")
    doc.setFontSize(size)
    doc.setTextColor(...color)
    const lines = (wide ? doc.splitTextToSize(plain(value), wide) : [plain(value)]) as string[]
    lines.forEach((line, index) => doc.text(line, x, at + index * step(size), { align }))
    return lines.length * step(size)
  }
  const rule = (at: number, color: Rgb, thick = 0.2, from = MARGIN, to = right) => { doc.setDrawColor(...color); doc.setLineWidth(thick); doc.line(from, at, to, at) }
  const page = () => { doc.addPage(); y = TOP }

  // ── Whose act it is, and of which days ──
  const logo = text(settings.companyLogoUrl)
  let drawn = 0
  if (logo.startsWith("data:image/")) {
    try {
      const own = doc.getImageProperties(logo), scale = Math.min(34 / own.width, 14 / own.height)
      drawn = own.width * scale
      doc.addImage(logo, logo.startsWith("data:image/png") ? "PNG" : "JPEG", MARGIN, y - 4, drawn, own.height * scale, "act-logo")
    } catch { drawn = 0 }
  }
  if (!drawn) {
    drawn = 13
    doc.setFillColor(...accent)
    doc.roundedRect(MARGIN, y - 4, 13, 13, 3, 3, "F")
    doc.setFont(FONT, "bold"); doc.setFontSize(17); doc.setTextColor(255, 255, 255)
    doc.text(sheetLetter(company), MARGIN + 6.5, y + 4.7, { align: "center" })
  }
  const nameX = MARGIN + drawn + 4.5
  let nameY = y + write(company, nameX, y, { size: 11.5, bold: true, wide: right - nameX - 70 })
  for (const line of [text(settings.companyVoen) && `VÖEN ${text(settings.companyVoen)}`, text(settings.companyAddress)]) if (line) nameY += write(line, nameX, nameY, { size: 8.5, color: MUTED, wide: right - nameX - 70 })
  write(w.title, right, y + 1, { size: 16, bold: true, color: accent, align: "right" })
  write(actPeriod(statement, language), right, y + 8, { size: 9.5, align: "right" })
  y = Math.max(nameY, y + 13) + 7
  y += write(w.parties, MARGIN, y, { size: 8.5, color: MUTED }) + 0.6
  y += write(`${company}  /  ${customer}`, MARGIN, y, { size: 10.5, bold: true, wide: width }) + 6

  // ── The lines ──
  const paidX = right - 2, chargedX = right - 38, nameAt = MARGIN + 34, nameWide = chargedX - 26 - nameAt
  const money = (value: number) => sheetMoney(value, language)
  const head = () => {
    write(w.date, MARGIN + 2, y, { size: 8.5, color: MUTED })
    write(w.document, nameAt, y, { size: 8.5, color: MUTED })
    write(w.charged, chargedX, y, { size: 8.5, color: MUTED, align: "right" })
    write(w.paid, paidX, y, { size: 8.5, color: MUTED, align: "right" })
    y += 2.4
    rule(y, accent, 0.6)
    y += 5
  }
  const strong = (label: string, charged: string, paid: string) => {
    if (y + ROW > bottom) { page(); head() }
    doc.setFillColor(...SOFT)
    doc.rect(MARGIN, y - 4.6, width, ROW, "F")
    write(label, MARGIN + 2, y, { bold: true })
    if (charged) write(charged, chargedX, y, { bold: true, align: "right" })
    if (paid) write(paid, paidX, y, { bold: true, align: "right" })
    y += ROW
  }
  head()
  strong(w.opening, statement.opening >= 0 ? money(statement.opening) : "", statement.opening < 0 ? money(-statement.opening) : "")
  if (statement.lines.length === 0) { write(w.none, MARGIN + 2, y, { color: MUTED }); y += ROW }
  for (const move of statement.lines) {
    doc.setFont(FONT, "normal"); doc.setFontSize(9.5)
    const name = doc.splitTextToSize(moveName(move, language), nameWide) as string[]
    const height = ROW + (name.length - 1) * step(9.5)
    if (y + height > bottom) { page(); head() }
    write(sheetDay(move.day, language), MARGIN + 2, y, { size: 8.5, color: MUTED })
    name.forEach((line, index) => write(line, nameAt, y + index * step(9.5)))
    write(money(move.amount), move.kind === "invoice" ? chargedX : paidX, y, { align: "right" })
    y += height
    rule(y - 4.6, LINE)
  }
  strong(w.turnover, money(statement.charged), money(statement.paid))

  // ── What it comes to, and who signs: the result never stands alone on a page without the signatures ──
  if (y + 58 > bottom) page()
  y += 5
  const result = actResult(statement, { company, customer }, currency, language, true)
  y += write(result.text, MARGIN, y, { size: 12, bold: true, wide: width })
  if (result.debtor) y += write(result.debtor, MARGIN, y + 0.8, { size: 10.5, wide: width }) + 0.8
  if (agreed) y += write(`${w.agreed}: ${agreed.by}, ${sheetDay(agreed.at, language)}`, MARGIN, y + 2, { size: 9.5, color: MUTED, wide: width }) + 2
  y += 9
  const signer = companySigner(settings), half = width / 2 - 6
  for (const [x, side, who] of [[MARGIN, company, [signer.title || w.boss, signer.name].filter(Boolean).join(", ")], [MARGIN + half + 12, customer, ""]] as const) {
    let at = y + write(side, x, y, { size: 10, bold: true, wide: half })
    if (who) at += write(who, x, at + 0.4, { size: 8.5, color: MUTED, wide: half })
    rule(y + 27, MUTED, 0.25, x, x + half)
    write(w.sign, x, y + 31, { size: 8.5, color: MUTED })
  }

  const pages = doc.getNumberOfPages()
  if (pages > 1) for (let n = 1; n <= pages; n++) { doc.setPage(n); write(`${n} / ${pages}`, right, doc.internal.pageSize.getHeight() - 9, { size: 8, color: MUTED, align: "right" }) }
  return new Uint8Array(doc.output("arraybuffer"))
}

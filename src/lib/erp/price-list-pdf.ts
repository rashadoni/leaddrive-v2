/** «Прайс-лист» of one kind of price as PDF (ERP card 047g, rule B-638): what a customer is given — the goods and their prices, and nothing of what they were bought for. */
import { formatFigure, SCALE, type PriceMode } from "@/lib/erp/document-math"
import { MARGIN, pdfPage, type Align } from "@/lib/erp/sheet-pdf"

export type PriceListLanguage = "az" | "ru" | "en"
const WORDS: Record<PriceListLanguage, { title: string; columns: [string, string, string, string]; vat: Record<PriceMode, string>; retail: string; from: (day: string) => string }> = {
  az: { title: "Qiymət cədvəli", columns: ["№", "Məhsul", "Ölçü vahidi", "Qiymət, ₼"], vat: { on_top: "Qiymətlər ƏDV-siz göstərilib.", in_sum: "Qiymətlərə ƏDV daxildir." }, retail: "Pərakəndə", from: (day) => `${day} tarixinə` },
  ru: { title: "Прайс-лист", columns: ["№", "Товар", "Единица", "Цена, ₼"], vat: { on_top: "Цены указаны без НДС.", in_sum: "НДС входит в цену." }, retail: "Розничная", from: (day) => `на ${day}` },
  en: { title: "Price list", columns: ["No.", "Item", "Unit", "Price, ₼"], vat: { on_top: "Prices are without VAT.", in_sum: "VAT is included in the prices." }, retail: "Retail", from: (day) => `as of ${day}` },
}
const ALIGNS: Align[] = ["center", "left", "center", "right"]

export interface PrintedList { organization: string; kind: string; day: string; mode: PriceMode; rows: readonly { name: string; unit: string; price: string }[] }
export function priceListPdf(list: PrintedList, language: PriceListLanguage): Uint8Array {
  const page = pdfPage(), { doc, bold, width, bottom } = page, words = WORDS[language], widths = [12, width - 12 - 28 - 30, 28, 30]
  const day = list.day.split("-").reverse().join(".")
  let y = MARGIN + 4
  bold(true)
  doc.setFontSize(16)
  doc.text(words.title, MARGIN, y)
  bold(false)
  doc.setFontSize(10)
  y = page.text([[list.organization, list.kind || words.retail, words.from(day)].filter(Boolean).join(" · ")], MARGIN, y + 7)
  const head = () => { bold(true); doc.setFontSize(9); y += page.row(MARGIN, y, widths, words.columns, ALIGNS); bold(false) }
  head()
  list.rows.forEach((row, index) => {
    const cells = [String(index + 1), row.name, row.unit, formatFigure(row.price, SCALE.price)]
    // A row is never cut between two sheets; each new one begins with the headings.
    if (y + page.height(widths, cells) > bottom) { doc.addPage(); y = MARGIN; head() }
    y += page.row(MARGIN, y, widths, cells, ALIGNS)
  })
  if (y + 8 > bottom) { doc.addPage(); y = MARGIN }
  page.text([words.vat[list.mode]], MARGIN, y + 6)
  return page.bytes()
}

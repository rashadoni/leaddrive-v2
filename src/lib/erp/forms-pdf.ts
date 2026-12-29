/** The balance sheet and the profit report on paper (ERP card 047o, rule D-16.8): the official form in Azerbaijani, every line of it, with the place for both signatures. */
import { balanceRows, natureRows, profitByNatureRows, profitRows, type FormRow, type FormsView } from "@/lib/erp/forms"
import { dayAz, formColumn, formTitle, lineName, paperFigure, PAPER, yearAz } from "@/lib/erp/form-words"
import { MARGIN, pdfPage, type Align } from "@/lib/erp/sheet-pdf"

const ALIGNS: Align[] = ["center", "left", "center", "right", "right"]

export function formPdf(view: FormsView, form: "balance" | "profit", byNature = false): Uint8Array {
  const page = pdfPage(), { doc, bold, width } = page
  const middle = MARGIN + width / 2, right = MARGIN + width, widths = [17, width - 17 - 15 - 60, 15, 30, 30]
  let y = MARGIN
  doc.setDrawColor(60, 60, 60)
  doc.setFontSize(7.5)
  y = page.text(page.wrap(PAPER.annex(form === "balance" ? 1 : 2), 95), right, y, "right", 3.2) + 2
  bold(true); doc.setFontSize(12)
  y = page.text([formTitle(form, "az")], middle, y + 2, "center", 5)
  bold(false); doc.setFontSize(8.5)
  y = page.text([formTitle(form === "balance" ? "balanceKind" : byNature ? "natureKind" : "profitKind", "az"), dayAz(view.day)], middle, y, "center", 4.2) + 2
  for (const [key, label] of PAPER.head) {
    doc.text(label, MARGIN, y)
    const lines = page.wrap(view.head[key], width - 62)
    page.text(lines, MARGIN + 60, y, "left", 3.6)
    y += (lines.length - 1) * 3.6
    doc.line(MARGIN + 60, y + 0.9, right, y + 0.9)
    y += 4.6
  }
  doc.setFontSize(7.5)
  // A sheet that is not ready says so itself: it is handed about without the screen it came from.
  if (view.steps.length) { bold(true); doc.text(PAPER.draft, MARGIN, y); bold(false) }
  doc.text(PAPER.unit, right, y, { align: "right" })
  y += 1.5
  const top = (name: string) => { bold(true); y += page.row(MARGIN, y, widths, [formColumn("code", "az"), name, formColumn("note", "az"), formColumn("now", "az"), formColumn("before", "az")], ["center", "center", "center", "center", "center"]); bold(false) }
  const table = (rows: readonly FormRow[], name: string) => {
    doc.setFontSize(7.5)
    top(name)
    for (const row of rows) {
      const heading = row.kind === "head" || row.kind === "group", texts = [row.code, lineName(row.key, "az"), "", heading ? "" : paperFigure(row.now), heading ? "" : paperFigure(row.before)]
      bold(row.kind !== "line")
      if (y + page.height(widths, texts) > page.bottom) { doc.addPage(); y = MARGIN; top(name); bold(row.kind !== "line") }
      y += page.row(MARGIN, y, widths, texts, ALIGNS)
    }
    bold(false)
  }
  if (form === "balance") table(balanceRows(view.balance), formColumn("line", "az"))
  else if (byNature) table(profitByNatureRows(view.profit, view.nature), formColumn("figure", "az"))
  else {
    table(profitRows(view.profit), formColumn("figure", "az"))
    const title = page.wrap(formTitle("nature", "az"), width)
    if (y + 60 > page.bottom) { doc.addPage(); y = MARGIN }
    bold(true); doc.setFontSize(8.5)
    y = page.text(title, middle, y + 7, "center", 4) - 1
    bold(false)
    table(natureRows(view.nature), formColumn("figure", "az"))
  }
  if ((form === "balance" ? view.balance : byNature ? view.nature : view.profit).before === null || (form === "profit" && !byNature && (view.nature.now === null || view.nature.before === null))) { doc.setFontSize(7.5); doc.text(PAPER.unknown, MARGIN, y + 4); y += 4 }
  // The signatures do not part from one another.
  if (y + 30 > page.bottom) { doc.addPage(); y = MARGIN }
  doc.setFontSize(9)
  y += 10
  for (const [label, name] of [[PAPER.director, view.head.director], [PAPER.accountant, view.head.accountant]]) {
    doc.text(label, MARGIN, y)
    doc.line(MARGIN + 32, y + 0.8, MARGIN + 92, y + 0.8)
    if (name) doc.text(name, MARGIN + 97, y)
    y += 8
  }
  doc.text(`“____” ____________________ ${yearAz(Number(view.day.slice(0, 4)) + (view.month.endsWith("-12") ? 1 : 0))} il`, MARGIN, y)
  return page.bytes()
}

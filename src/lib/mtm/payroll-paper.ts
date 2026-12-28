/**
 * The papers of an approved month (src/lib/mtm/payroll-store.ts): a person's payslip, the pay sheet people sign, and the
 * list a bank is given. In Azerbaijani, like every paper of Personnel. Drawn from the frozen slips: what is printed is what
 * was approved, whatever has changed since.
 */
import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { buildXlsxWorkbook } from "@/lib/export/tabular"
import { protectMtmExcelText } from "@/lib/mtm/excel-contract"
import { payText } from "@/lib/mtm/positions"
import type { PayrollHow, PayrollLine } from "@/lib/mtm/payroll"
import { payMonthName, type ApprovedRun, type FrozenSlip } from "@/lib/mtm/payroll-store"

const LINES: Record<string, string> = {
  salary: "Maaş", addition: "Əvəzetmə əlavəsi", leave: "Məzuniyyət", sick: "Xəstəlik", other: "Digər ödənişli buraxılış", trip: "Ezamiyyət günləri", overtime: "Artıq iş", offday: "İstirahət və bayram günü iş", night: "Gecə işi", bonus: "Mükafat",
  incomeTax: "Gəlir vergisi", social: "Sosial sığorta (DSMF)", unemployment: "İşsizlikdən sığorta", medical: "İcbari tibbi sığorta", leavePaid: "Məzuniyyət pulu", advance: "Avans",
}
const day = (value: string) => value.split("-").reverse().join(".")
const hours = (minutes: number) => `${Math.floor(minutes / 60)} saat${minutes % 60 ? ` ${minutes % 60} dəq` : ""}`
const percent = (value: number) => String(value).replace(".", ",")
/** The month in a sentence: «dekabr 2026». */
const inWords = (month: string) => `${payMonthName(month, "az").toLocaleLowerCase("az")} ${month.slice(0, 4)}`
export function paperLine(line: PayrollLine): { label: string; how: string } {
  const key = line.key.split(".")[0], label = line.key.startsWith("adjust.") ? `Düzəliş: ${inWords(line.key.slice(7))}` : line.name ?? LINES[key] ?? key
  return { label, how: line.how ? howText(line, line.how) : line.hand && !line.name ? "Mühasib yazıb" : "" }
}
function howText(line: Pick<PayrollLine, "cents">, how: PayrollHow): string {
  switch (how.kind) {
    case "salary": return how.worked === how.of ? `Bütün ${how.of} iş günü işlənib` : `${payText(how.monthly)} : ${how.of} iş günü × ${how.worked} işlənmiş gün`
    case "leave": case "leaveFloor": {
      const mean = `Orta aylıq ${payText(how.monthly)} : 30,4 × ${how.days} gün`, by = how.compared
      if (!by) return mean
      const own = `${by.last === null ? `Maaşla ${by.workDays} iş günü` : `Maaş ${payText(by.last)} : ${by.of} iş günü × ${by.workDays} gün`} = ${payText(by.floor)}`
      return `${mean} = ${payText(by.average)}\n${own}\n${how.kind === "leaveFloor" ? `Maaşdan az ödənilmir, fərq ${payText(line.cents - by.average)}` : "Böyük olan ödənilir"}`
    }
    case "trip": return `İki ayın qazancı ${payText(how.earned)} : ${how.workDays} iş günü × ${how.days} gün`
    case "sick": return `Bir gün ${payText(how.daily)} × ${how.days} gün, şirkətin hesabına`
    case "overtime": return `${hours(how.minutes)}, saatlıq tarifin 2 misli. Ayın norması ${hours(how.norm)}`
    case "offday": return [how.within ? `norma daxilində ${hours(how.within)}, 1 misli` : "", how.over ? `normadan artıq ${hours(how.over)}, 2 misli` : ""].filter(Boolean).join("; ")
    case "night": return `${hours(how.minutes)}, saatlıq tarifə +${how.rate} %`
    case "tax": return how.relief ? `${payText(how.base)} gəlirdən ${payText(how.relief)} güzəşt çıxılıb` : `${payText(how.base)} gəlirdən`
    case "share": return `${percent(how.percent)} %, vergidən sonra qalan ${payText(how.of)} məbləğdən`
    case "order": return how.number ? `Əmr № ${how.number}` : ""
    case "on": return day(how.day)
    case "adjust": return `Hesablanıb ${payText(how.gross)}, tutulub ${payText(how.withheld)}`
  }
}

const LEFT = 20, RIGHT = 190, BOTTOM = 280
export function drawPayslip(run: Pick<ApprovedRun, "month" | "paidOn" | "company">, slip: FrozenSlip): { bytes: Buffer; fileName: string } {
  const doc = new jsPDF({ unit: "mm", format: "a4" }), { result } = slip
  registerUnicodeFont(doc)
  let y = 24
  const room = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 24 } }
  const text = (value: string, x: number, size: number, bold = false, align: "left" | "right" = "left") => { doc.setFont(PDF_FONT, bold ? "bold" : "normal"); doc.setFontSize(size); doc.text(value, x, y, { align }) }
  text(run.company.company, LEFT, 11); y += 10
  text(`Hesablama vərəqəsi, ${inWords(run.month)}`, LEFT, 16, true); y += 8
  text([slip.person.name, slip.person.position, slip.person.unit].filter(Boolean).join(", "), LEFT, 11); y += 6
  text(`Ödəniş günü: ${day(run.paidOn)}`, LEFT, 11); y += 10
  const block = (title: string, section: PayrollLine["section"], total: number | null) => {
    const lines = result.lines.filter((one) => one.section === section)
    if (!lines.length) return
    room(18); text(title, LEFT, 11, true)
    if (total !== null) text(payText(total), RIGHT, 11, true, "right")
    y += 2.5; doc.setDrawColor(190); doc.line(LEFT, y, RIGHT, y); y += 5.5
    for (const one of lines) {
      const { label, how } = paperLine(one), note = how ? doc.setFontSize(9).splitTextToSize(how, 125) as string[] : []
      room(6 + note.length * 4.2); text(label, LEFT, 10.5); text(payText(one.cents), RIGHT, 10.5, false, "right"); y += 4.4
      if (note.length) { doc.setTextColor(95); for (const part of note) { text(part, LEFT, 9); y += 4.2 } doc.setTextColor(0) }
      y += 1.6
    }
    y += 3
  }
  block("Hesablanıb", "paid", result.gross); block("Vergi və sığorta", "withheld", result.withheld); block("Tutulub", "held", result.held); block("Artıq verilib", "given", result.given); block("Keçən ayların düzəlişi", "adjust", result.adjust)
  room(20); y += 2; doc.setDrawColor(60); doc.setLineWidth(0.5); doc.line(LEFT, y, RIGHT, y); doc.setLineWidth(0.2); y += 8
  text("Alacaq", LEFT, 14, true); text(`${payText(result.pay)} ${slip.currency}`, RIGHT, 14, true, "right")
  return { bytes: Buffer.from(doc.output("arraybuffer")), fileName: `Hesablama vərəqəsi ${run.month} ${fileSafe(slip.person.name)}.pdf` }
}
const fileSafe = (value: string) => value.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)

const titleOf = (run: Pick<ApprovedRun, "month" | "kind">) => (run.kind === "advance" ? `Avans, ${inWords(run.month)}` : `Əmək haqqı, ${inWords(run.month)}`)
/** The sheet people sign for the money: everybody, with who is paid through the bank said in place of the signature. */
export function drawPaySheet(run: ApprovedRun): { bytes: Buffer; fileName: string } {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" }), columns = run.kind === "advance" ? [{ at: 20, name: "№" }, { at: 30, name: "Ad, soyad, vəzifə" }, { at: 190, name: "Məbləğ", right: true }, { at: 205, name: "İmza" }]
    : [{ at: 20, name: "№" }, { at: 30, name: "Ad, soyad, vəzifə" }, { at: 130, name: "Hesablanıb", right: true }, { at: 155, name: "Tutulub", right: true }, { at: 182, name: "Artıq verilib", right: true }, { at: 212, name: "Veriləcək", right: true }, { at: 220, name: "İmza" }]
  registerUnicodeFont(doc)
  const end = 277
  let y = 22
  const cell = (index: number, value: string, bold = false) => { doc.setFont(PDF_FONT, bold ? "bold" : "normal"); doc.text(value, columns[index].at, y, { align: columns[index].right ? "right" : "left" }) }
  const head = () => { doc.setFontSize(9.5); columns.forEach((column, index) => cell(index, column.name, true)); y += 2.5; doc.setDrawColor(90); doc.line(20, y, end, y); y += 6 }
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11); doc.text(run.company.company, 20, y); y += 8
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(15); doc.text(`Ödəniş cədvəli. ${titleOf(run)}`, 20, y); y += 7
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(10.5); doc.text(`Ödəniş günü: ${day(run.paidOn)}`, 20, y); y += 9
  head()
  run.slips.forEach(({ slip }, index) => {
    const { result, person } = slip, who = doc.setFontSize(10).splitTextToSize([person.name, person.position].filter(Boolean).join(", "), run.kind === "advance" ? 120 : 72) as string[]
    if (y + who.length * 4.6 + 6 > 196) { doc.addPage(); y = 20; head() }
    doc.setFontSize(10); cell(0, String(index + 1)); doc.setFont(PDF_FONT, "normal"); doc.text(who, 30, y)
    const sums = run.kind === "advance" ? [result.pay] : [result.gross, result.withheld + result.held, result.given, result.pay]
    sums.forEach((cents, at) => cell(at + 2, payText(cents), at === sums.length - 1)); cell(columns.length - 1, slip.account ? "bank vasitəsilə" : "")
    y += Math.max(1, who.length) * 4.6 + 2.6; doc.setDrawColor(205); doc.line(20, y - 1.6, end, y - 1.6); y += 3.4
  })
  if (y > 165) { doc.addPage(); y = 24 }
  y += 4; doc.setFontSize(11.5); doc.setFont(PDF_FONT, "bold")
  for (const [currency, cents] of totalsByCurrency(run)) { doc.text(`Cəmi: ${payText(cents)} ${currency}, ${run.slips.filter((one) => one.slip.currency === currency).length} nəfər`, 20, y); y += 7 }
  y += 10; doc.setFont(PDF_FONT, "normal"); doc.setFontSize(10.5)
  doc.text(`${run.company.directorTitle?.trim() || "Direktor"} ____________________ ${run.company.director ?? ""}`, 20, y); doc.text("Baş mühasib ____________________", 170, y)
  return { bytes: Buffer.from(doc.output("arraybuffer")), fileName: `Ödəniş cədvəli ${run.month}${run.kind === "advance" ? " avans" : ""}.pdf` }
}
function totalsByCurrency(run: ApprovedRun): Array<[string, number]> {
  const sums = new Map<string, number>()
  for (const { slip } of run.slips) sums.set(slip.currency, (sums.get(slip.currency) ?? 0) + slip.result.pay)
  return [...sums]
}

/** The list for the bank: those who have an account and something to receive; the others are paid by the sheet. */
export async function buildBankList(run: ApprovedRun): Promise<{ bytes: Buffer; fileName: string }> {
  const rows = run.slips.filter(({ slip }) => slip.account && slip.result.pay > 0).map(({ slip }, index) => [index + 1, protectMtmExcelText(slip.person.name), slip.account, protectMtmExcelText(slip.bank ?? ""), slip.result.pay / 100, slip.currency, titleOf(run)])
  const book = buildXlsxWorkbook([{ name: titleOf(run), headers: ["№", "Ad, soyad", "Hesab (IBAN)", "Bank", "Məbləğ", "Valyuta", "Təyinat"], rows }])
  book.worksheets[0].getColumn(5).numFmt = "#,##0.00"
  return { bytes: Buffer.from(await book.xlsx.writeBuffer()), fileName: `Bank siyahısı ${run.month}${run.kind === "advance" ? " avans" : ""}.xlsx` }
}

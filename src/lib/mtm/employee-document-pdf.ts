/**
 * The page added after a file sent from the employee's card for signature: who signs, in order, and a box
 * for each of them. The boxes are the places «İmzalar» puts the signatures in — measured from the same
 * numbers (SIGNATURE_PAGE in src/lib/mtm/employee-documents.ts), so a signature lands in its box. A file is
 * never written on: the page goes after its last one.
 */
import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { SIGNATURE_PAGE } from "@/lib/mtm/employee-documents"
import type { Locale } from "@/i18n/routing"

const WORDS: Record<Locale, { heading: string; employee: string; company: string; sign: string; anyone: string; acknowledged: string }> = {
  az: { heading: "İmza səhifəsi", employee: "Əməkdaş · tanış oldum", company: "Şirkət adından", sign: "imza", anyone: "Əməkdaş", acknowledged: "tanış oldum" },
  ru: { heading: "Страница подписей", employee: "Сотрудник · ознакомлен(а)", company: "От имени компании", sign: "подпись", anyone: "Сотрудник", acknowledged: "ознакомлен(а)" },
  en: { heading: "Signature page", employee: "Employee · acknowledged", company: "On behalf of the company", sign: "signature", anyone: "Employee", acknowledged: "acknowledged" },
}

export function buildSignaturePage(input: { title: string; company: string; locale: Locale; signers: Array<{ fullName: string; employee: boolean; position?: string | null }> }): Buffer {
  const words = WORDS[input.locale] ?? WORDS.az
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  registerUnicodeFont(doc)
  const { left, right, top, row, box } = SIGNATURE_PAGE, center = (left + right) / 2
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11); doc.setTextColor(90)
  doc.text(doc.splitTextToSize(input.company, right - left) as string[], center, 22, { align: "center" })
  doc.setTextColor(20); doc.setFont(PDF_FONT, "bold"); doc.setFontSize(15)
  doc.text(words.heading, center, 32, { align: "center" })
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11)
  doc.text((doc.splitTextToSize(input.title, right - left) as string[]).slice(0, 2), center, 40, { align: "center" })
  input.signers.forEach((signer, index) => {
    const rowTop = top + index * row, line = rowTop + 30
    doc.setFont(PDF_FONT, "bold"); doc.setFontSize(11)
    // A sending «Hamıya göndər» shares one page: the employee is not named on it — their name is in the
    // signature and on the sheet «İmzalar» adds to the signed copy.
    const anyone = !signer.fullName.trim()
    doc.text((doc.splitTextToSize(anyone ? words.anyone : `${index + 1}. ${signer.fullName}`, 66) as string[]).slice(0, 2), left, rowTop + 12)
    doc.setFont(PDF_FONT, "normal"); doc.setFontSize(9.5); doc.setTextColor(90)
    const role = anyone ? words.acknowledged : signer.employee ? words.employee : [words.company, signer.position].filter(Boolean).join(" · ")
    doc.text((doc.splitTextToSize(role, 66) as string[]).slice(0, 2), left, rowTop + 22)
    doc.setTextColor(20); doc.setDrawColor(60)
    doc.line(left + 70, line, right, line)
    doc.setDrawColor(215); doc.setLineDashPattern([1, 1], 0)
    doc.rect(left + 70, line - box, right - left - 70, box - 2)
    doc.setLineDashPattern([], 0)
    doc.setFontSize(8.5); doc.setTextColor(120)
    doc.text(words.sign, left + 70, line + 4)
    doc.setTextColor(20)
  })
  return Buffer.from(doc.output("arraybuffer"))
}

/** «Сверка остатков» on paper (ERP card 042a, rule A-76): each account by the previous program and as entered here, the difference, and who signed it. */
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { MARGIN, pdfPage, type Align } from "@/lib/erp/sheet-pdf"

const WORDS = {
  az: { title: "Qalıqların tutuşdurulması", organization: "Təşkilat", day: "Tarix", account: "Hesab", name: "Ad", old: "Köhnə proqramda", here: "Daxil edilib", difference: "Fərq", dt: "Dt", kt: "Kt", others: "Burada hələ aparılmayan hesablar", reason: "Fərqin səbəbi", signed: "Qalıqlar yoxlanıb", waits: "Hələ imzalanmayıb" },
  ru: { title: "Сверка остатков", organization: "Организация", day: "Дата", account: "Счёт", name: "Наименование", old: "В прежней программе", here: "Введено", difference: "Разница", dt: "Дт", kt: "Кт", others: "Счета, которые здесь пока не ведутся", reason: "Причина разницы", signed: "Остатки сверены", waits: "Ещё не подписано" },
  en: { title: "Comparison of the balances", organization: "Organization", day: "Date", account: "Account", name: "Name", old: "In the old program", here: "Entered", difference: "Difference", dt: "Dt", kt: "Kt", others: "Accounts not kept here yet", reason: "The reason of the difference", signed: "The balances are checked", waits: "Not signed yet" },
} as const
export type CheckPaperLocale = keyof typeof WORDS
const WIDTHS = [22, 62, 33, 33, 32]
const ALIGNS: Align[] = ["left", "left", "right", "right", "right"]

export function openingCheckPdf(check: OpeningCheck, locale: CheckPaperLocale): { title: string; bytes: Uint8Array } {
  const words = WORDS[locale]
  const page = pdfPage()
  const { doc, bold } = page
  const date = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".")
  /** «48 200,00 Dt»: the side is said, a balance has no minus on paper. */
  const sided = (sum: string | null) => (sum === null ? "—" : Number(sum) === 0 ? "0,00" : `${formatFigure(sum.replace("-", ""), SCALE.money)} ${sum.startsWith("-") ? words.kt : words.dt}`)
  let y = MARGIN + 4
  bold(true); doc.setFontSize(14)
  y = page.text([words.title], MARGIN, y) + 3
  bold(false); doc.setFontSize(9)
  y = page.text([`${words.organization}: ${check.legalEntityName}`, `${words.day}: ${date(check.openingOn)}`], MARGIN, y) + 3
  const row = (texts: readonly string[]) => {
    if (y + page.height(WIDTHS, texts) > page.bottom) { doc.addPage(); y = MARGIN }
    y += page.row(MARGIN, y, WIDTHS, texts, ALIGNS)
  }
  bold(true); row([words.account, words.name, words.old, words.here, words.difference]); bold(false)
  for (const one of check.rows) row([one.account, one.name, sided(one.old), sided(one.entered), Number(one.difference) === 0 ? "" : formatFigure(one.difference, SCALE.money).replace("-", "−")])
  if (check.others.length) {
    y += 6
    if (y + 12 > page.bottom) { doc.addPage(); y = MARGIN + 4 }
    bold(true); y = page.text([words.others], MARGIN, y) + 0.5; bold(false)
    for (const one of check.others) row([one.account, one.name, sided(one.balance), "", ""])
  }
  const { signature } = check
  const lines = [
    ...(signature?.reason ? page.wrap(`${words.reason}: ${signature.reason}`, page.width) : []),
    signature?.holds ? `${words.signed}: ${signature.signedBy}, ${date(signature.signedAt)} ${signature.signedAt.slice(11, 16)}` : words.waits,
  ]
  y += 8
  if (y + lines.length * 5 > page.bottom) { doc.addPage(); y = MARGIN + 4 }
  page.text(lines, MARGIN, y)
  return { title: `${words.title} ${date(check.openingOn)}`, bytes: page.bytes() }
}

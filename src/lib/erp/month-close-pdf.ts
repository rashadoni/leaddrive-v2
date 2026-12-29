/** «Отчет о выполнении операций» of «Закрытие месяца» on paper (ERP card 044, rule D-7.17): a sheet of four numbered lists, not a table. */
import { reportLists, REPORT_LISTS, type MonthOperation } from "@/lib/erp/month-close"
import type { MonthClose } from "@/lib/erp/month-close-store"
import { MARGIN, pdfPage } from "@/lib/erp/sheet-pdf"

const MONTHS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"]
/** The lists by the program's own names; the heading of the sheet is in Russian in its Azerbaijani version too. */
export const REPORT_WORDS = {
  az: { done: "Yerinə yetirilmiş əməliyyatlar siyahısı", failed: "Xətalarla yerinə yetirilmiş əməliyyatlar siyahısı", none: "Yerinə yetirilməmiş əməliyyatlar siyahısı", repeat: "Təkrar yerinə yetirilməsi tövsiyyə edilən əməliyyatlar siyahısı", empty: "Əməliyyat yoxdur", repost: "Ay ərzində sənədlərin təkrar keçirilməsi", cost_adjustment: "Nomenklaturanın dəyərinin düzəlişi", wear: "Əsas vəsaitlərin amortizasiyası", rates: "Valyuta vəsaitlərinin yenidən qiymətləndirilməsi", output_cost: "Hesabların bağlanması 202", profit: "Hesabların bağlanması 711, 712, 721, 6 və 7 qrup. Mənfəət vergisinin hesablanması" },
  ru: { done: "Список выполненных операций", failed: "Список операций, выполненных с ошибками", none: "Список невыполненных операций", repeat: "Список операций, которые рекомендуется выполнить повторно", empty: "Операций нет", repost: "Перепроведение документов за месяц", cost_adjustment: "Корректировка стоимости номенклатуры", wear: "Амортизация и износ основных средств", rates: "Переоценка валютных средств", output_cost: "Закрытие счетов 202", profit: "Закрытие счетов 711, 712, 721, 6 и 7 группы. Расчет налога на прибыль" },
  en: { done: "Operations carried out", failed: "Operations carried out with errors", none: "Operations not carried out", repeat: "Operations to be repeated", empty: "No operations", repost: "Documents of the month posted again", cost_adjustment: "Adjustment of the cost of goods", wear: "Depreciation of fixed assets", rates: "Revaluation of foreign currency", output_cost: "Closing of accounts 202", profit: "Closing of accounts 711, 712, 721, groups 6 and 7. Profit tax" },
} as const satisfies Record<string, Record<(typeof REPORT_LISTS)[number] | MonthOperation | "empty", string>>
export type ReportLocale = keyof typeof REPORT_WORDS

/** «Закрытие месяца за Ноябрь 2026 г.» and «на 20.12.2026». */
export const reportHeading = (close: Pick<MonthClose, "month">, today: string) =>
  [`Закрытие месяца за ${MONTHS_RU[Number(close.month.slice(5)) - 1]} ${close.month.slice(0, 4)} г.`, `на ${today.split("-").reverse().join(".")}`]

export function monthReportPdf(close: MonthClose, today: string, locale: ReportLocale): { title: string; bytes: Uint8Array } {
  const words = REPORT_WORDS[locale]
  const page = pdfPage()
  const { doc, bold } = page
  const [title, day] = reportHeading(close, today)
  let y = MARGIN + 4
  doc.setFontSize(9)
  y = page.text([close.legalEntityName], MARGIN, y) + 3
  bold(true); doc.setFontSize(14)
  y = page.text([title], MARGIN, y) + 1
  bold(false); doc.setFontSize(9)
  y = page.text([day], MARGIN, y) + 5
  const lists = reportLists(close.operations)
  for (const list of REPORT_LISTS) {
    const rows = lists[list].map((one, index) => `${index + 1}. ${words[one.operation]}`)
    bold(true); y = page.text(page.wrap(words[list], page.width), MARGIN, y) + 1; bold(false)
    y = page.text(rows.length ? rows : [words.empty], MARGIN + 4, y) + 5
  }
  return { title: `${title.replace(/ г\.$/, "")}`, bytes: page.bytes() }
}

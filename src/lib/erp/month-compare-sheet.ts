/** «Сверка с прежней программой» as a table and a file (ERP card 048, rules D-8.1, D-8.4, D-4.3): four figures of each account here, there and between them. */
import { SCALE } from "@/lib/erp/document-math"
import { FIGURES, isEmptyRow, shownAs, type CompareRow, type SaidFigures } from "@/lib/erp/month-compare"
import type { MonthCompare } from "@/lib/erp/month-compare-store"
import { periodText, type Sheet, type SheetCell, type SheetRow, type Words } from "@/lib/erp/report-sheet"
import { lastDayOf } from "@/lib/erp/vat-offset"

export function compareSheet(compare: MonthCompare, t: Words, locale: string): Sheet {
  const cells = (row: CompareRow, of: SaidFigures): SheetCell[] => FIGURES.map((one) => (of[one] === null ? "" : { figure: shownAs(row, one, of[one]!), scale: SCALE.money }))
  return {
    title: t("titles.compare", { period: periodText({ from: `${compare.month}-01`, to: lastDayOf(compare.month) }, locale) }),
    lines: [t("chosen.organization", { name: compare.legalEntityName })],
    columns: [{ key: "account", label: t("compare.account") }, { key: "figure", label: t("compare.figure") }, ...FIGURES.map((one) => ({ key: one, label: t(`compare.${one}`), right: true }))],
    rows: compare.rows.filter((row) => !isEmptyRow(row)).flatMap((row): SheetRow[] => [
      { key: `${row.account}|here`, level: 1, cells: [`${row.account} ${row.name}`.trim(), t("compare.here"), ...cells(row, row.here)] },
      ...(row.manual ? [{ key: `${row.account}|manual`, level: 1, cells: ["", t("compare.manual"), ...cells(row, row.manual)] }] : []),
      ...(row.outside ? [{ key: `${row.account}|outside`, level: 1, cells: ["", t("compare.outside"), ...cells(row, row.outside)] }] : []),
      { key: `${row.account}|said`, level: 1, cells: ["", t("compare.said"), ...cells(row, row.said)] },
      { key: `${row.account}|difference`, level: 1, total: true, cells: ["", t("compare.difference"), ...cells(row, row.difference)] },
    ]),
  }
}

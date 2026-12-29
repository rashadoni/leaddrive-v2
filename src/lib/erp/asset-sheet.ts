/** «Ведомость амортизации» as a sheet (ERP card 047h, rule B-650): one for the screen and the Excel file. The words are `erpReports.assets`. */
import type { AssetSheet, AssetSheetRow } from "@/lib/erp/assets-store"
import { SCALE } from "@/lib/erp/document-math"
import { ASSET_IN_KIND } from "@/lib/erp/documents"
import type { Sheet, SheetCell, Words } from "@/lib/erp/report-sheet"
import { formatDate } from "@/lib/format-date"

const sum = (figure: string): SheetCell => ({ figure, scale: SCALE.money })
/** Nothing happened: the cell is empty, as in the program. */
const moved = (figure: string): SheetCell => (/[1-9]/.test(figure) ? sum(figure) : "")
const cells = (row: Omit<AssetSheetRow, "id" | "number" | "name">): SheetCell[] =>
  [sum(row.before.cost), sum(row.before.worn), sum(row.before.left), moved(row.came), moved(row.worn), moved(row.went), moved(row.wornOff), sum(row.after.cost), sum(row.after.worn), sum(row.after.left)]

export function assetSheet(report: AssetSheet, organization: string, t: Words, locale: string): Sheet {
  const month = (value: string) => formatDate(`${value}-01T00:00:00Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" })
  const column = (key: string, over?: string) => ({ key, label: t(`assets.columns.${key}`), right: true, ...(over ? { over: t(`assets.over.${over}`) } : {}) })
  return {
    title: t("assets.title"),
    lines: [organization && t("chosen.organization", { name: organization }), report.from === report.to ? month(report.from) : `${month(report.from)} – ${month(report.to)}`].filter(Boolean) as string[],
    columns: [
      { key: "name", label: t("assets.columns.name") },
      ...["cost", "worn", "left"].map((key) => ({ ...column(key, "before"), key: `before-${key}` })), column("came", "during"), column("wear", "during"), column("went", "during"), column("wornOff", "during"),
      ...["cost", "worn", "left"].map((key) => ({ ...column(key, "after"), key: `after-${key}` })),
    ],
    rows: [
      ...report.rows.map((row) => ({ key: row.id, level: 1, cells: [{ document: { kind: ASSET_IN_KIND, id: row.id }, text: `${row.name}, ${row.number}` }, ...cells(row)] as SheetCell[] })),
      ...(report.rows.length ? [{ key: "total", level: 1, total: true, cells: [t("assets.total"), ...cells(report.total)] as SheetCell[] }] : []),
    ],
  }
}

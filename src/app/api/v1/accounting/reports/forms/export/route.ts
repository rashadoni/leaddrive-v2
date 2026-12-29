import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment, type SheetSpec } from "@/lib/export/tabular"
import { balanceRows, natureRows, profitByNatureRows, profitRows, type FormRow } from "@/lib/erp/forms"
import { formsAsked } from "@/lib/erp/forms-request"
import { readForms } from "@/lib/erp/forms-store"
import { formColumn, formLocale, formTitle, lineName, PAPER } from "@/lib/erp/form-words"
import { answer, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const DRAFT = { az: PAPER.draft, ru: "ПРЕДВАРИТЕЛЬНО. Отчёт ещё не готов, цифры могут измениться.", en: "DRAFT. The report is not ready yet and its figures may change." } as const

/** Both reports as an Excel file, in the reader's language (ERP card 047o, rule D-16.8). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const { month, entity } = await formsAsked(req, auth.orgId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const view = await readForms(auth.orgId, entity.id, month), locale = formLocale(req.cookies.get("NEXT_LOCALE")?.value)
  const sheet = (name: "balance" | "profit" | "nature", rows: readonly FormRow[], own = formTitle(name, locale)): SheetSpec => ({
    name: own, headers: [formColumn("code", locale), formColumn(name === "balance" ? "line" : "figure", locale), formColumn("now", locale), formColumn("before", locale)],
    rows: [...rows.map((row) => [row.code, lineName(row.key, locale), row.now === null ? "" : Number(row.now), row.before === null ? "" : Number(row.before)]), ...(view.steps.length ? [["", DRAFT[locale], "", ""]] : [])],
  })
  const workbook = buildXlsxWorkbook([sheet("balance", balanceRows(view.balance)), sheet("profit", profitRows(view.profit)), sheet("nature", natureRows(view.nature)), sheet("profit", profitByNatureRows(view.profit, view.nature), formTitle("natureKind", locale).replace(/[()]/g, ""))])
  return new Response(new Uint8Array(Buffer.from(await workbook.xlsx.writeBuffer())), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": contentDispositionAttachment(`balance_${view.day}.xlsx`), "Cache-Control": "private, no-store" },
  })
}))

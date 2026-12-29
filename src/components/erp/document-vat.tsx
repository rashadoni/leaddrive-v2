"use client"

/**
 * The VAT of a document of a company that pays none (ERP card 047m, rules A-13, A-13a): of a receipt it lies in the cost of what was bought, of a sale there is none. The program
 * takes the tick off when the day is changed and says nothing; here it is said, with the way to put it back.
 */
import { useTranslations } from "next-intl"
import { AlertTriangle } from "lucide-react"
import type { DocumentWork } from "@/components/erp/document-state"
import { Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"

/** The day was changed, and the VAT stands apart again. */
function Left({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.steps.noVat")
  return (
    <div role="status" className="flex w-full flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl bg-orange-50 px-4 py-3 text-sm leading-snug dark:bg-orange-950/40" data-testid="vat-left">
      <AlertTriangle className="size-5 shrink-0 text-orange-700 dark:text-orange-300" aria-hidden />
      <span className="min-w-0 flex-1 basis-56">{t("left")}</span>
      <Button variant="outline" className="min-h-10 bg-card" onClick={() => work.change({ vatInCost: true })} data-testid="vat-back">{t("back")}</Button>
    </div>
  )
}
/** In the steps: what becomes of the VAT, in two answers; nothing — the company pays VAT, and the tick stands nowhere. */
export function VatOfCompany({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.steps.noVat")
  const { kind, form, exempt, editable, change } = work
  if (!form || !(exempt || form.vatInCost)) return null
  if (kind === "sale") return <p className="w-full py-3 text-sm leading-snug text-muted-foreground" data-testid="sale-without-vat">{t("sale")}</p>
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{t("title")}</dt>
      <dd className="m-0 flex flex-wrap gap-2" role="group" aria-label={t("title")} data-testid="vat-in-cost">
        {([true, false] as const).map((inCost) => <Pill key={String(inCost)} on={form.vatInCost === inCost} onPress={() => { if (editable) change({ vatInCost: inCost }) }} testId={`vat-in-cost-${inCost}`}>{t(inCost ? "inCost" : "apart")}</Pill>)}
      </dd>
      {form.vatLeft && editable ? <Left work={work} /> : <p className="w-full text-sm leading-snug text-muted-foreground" data-testid="vat-in-cost-means">{t(form.vatInCost ? "inCostMeans" : "apartMeans")}</p>}
    </div>
  )
}
/** In the table: «ƏDV qiymətə daxil et», as the window «Sənəddə qiymətlər» of the program has it. */
export function VatTick({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.steps.noVat")
  const { kind, form, editable, change } = work
  if (!form || kind !== "receipt") return null
  return (
    <div className="mt-3 space-y-2.5">
      <label className="flex w-fit items-center gap-2 text-sm"><input type="checkbox" checked={form.vatInCost} disabled={!editable} onChange={(event) => change({ vatInCost: event.target.checked })} className="size-4" data-testid="sheet-vat-in-cost" />{t("tick")}</label>
      {form.vatLeft && editable && <Left work={work} />}
    </div>
  )
}

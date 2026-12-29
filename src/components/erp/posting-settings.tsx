"use client"

/**
 * «Проведение документов» (ERP card 013, rules A-29, A-30). One switch is shown: stock is not written off below what
 * is there, off and closed until rule B-314 is seen; the page says it on an example, and names the month the cost is counted from. The program's two other switches of this form are not shown:
 * reports always read the postings in force, and the time of a document is set by the program.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { useMonthInside } from "@/components/erp/month-field"
import { SettingsPage } from "@/components/erp/settings-page"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { BLOCK, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { capitalMonth } from "@/lib/erp/month-cases"
import type { PostingSettings } from "@/lib/erp/warehouses"
import { cn } from "@/lib/utils"

export function PostingSettingsForm() {
  const t = useTranslations("erpWarehouse")
  const problemText = useErpProblem()
  const said = useTranslations("erpWork.settings.postingPage")
  const locale = useLocale()
  const month = useMonthInside()
  const modules = useOrgModules()
  const [answer, setAnswer] = useState<{ settings: PostingSettings; costFrom?: string | null } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    warehouseRequest<{ settings: PostingSettings; costFrom?: string | null }>("/posting-settings").then(setAnswer, (error) => setFailed(problemText(error)))
  }, [problemText])
  return (
    <SettingsPage title={t("posting.title")} description={t("posting.subtitle")} back={{ href: "/accounting/settings", label: t("posting.back") }}>
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}
      {!answer ? (!failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>) : (
        <div className="@container"><div className="grid gap-4 @[52rem]:grid-cols-[1.35fr_1fr]" data-testid="posting-form">
          <section className={cn(BLOCK, "space-y-4")}>
            <h2 className="text-xl font-extrabold leading-tight">{said("ask")}</h2>
            <div className="space-y-3 rounded-2xl border-2 border-primary bg-primary/8 p-4">
              <b className="block text-lg font-bold leading-snug" data-testid="stock-answer">{said(answer.settings.allowNegativeStock ? "yes" : "no")}</b>
              {/* Seven are asked for and five are there. */}
              <span className="flex h-11 w-full gap-1 text-sm font-bold tabular-nums" aria-hidden>
                <span className="grid grow-[5] place-items-center rounded-lg bg-emerald-600 px-2 text-white">{said("have")}</span>
                <span className="grid grow-[2] place-items-center rounded-lg border-2 border-dashed border-destructive/60 px-2 text-destructive">{said("lack")}</span>
              </span>
              {!answer.settings.allowNegativeStock && <p className="text-sm leading-snug text-muted-foreground">{said("noText")}</p>}
            </div>
            <label className="flex items-start gap-3" data-setting="allowNegativeStock">
              <input type="checkbox" className="mt-0.5 size-5 accent-primary" checked={answer.settings.allowNegativeStock} disabled={!answer.settings.allowNegativeStockOpen} readOnly aria-describedby="negative-stock-why" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t("posting.allowNegativeStock")}</span>
                <span id="negative-stock-why" className="mt-1 block text-sm leading-snug text-muted-foreground">{t(answer.settings.allowNegativeStock ? "posting.negativeOn" : "posting.negativeOff")}</span>
                {!answer.settings.allowNegativeStockOpen && <span className="mt-1 block text-sm leading-snug text-muted-foreground" data-testid="negative-stock-closed">{t("posting.closedUntilLook")}</span>}
              </span>
            </label>
          </section>
          <section className={cn(BLOCK, "flex flex-col gap-4")} data-testid="posting-cost">
            <div className="flex items-start gap-3"><Picture name="cost" /><h2 className="min-w-0 text-xl font-extrabold leading-tight">{said("costAsk")}</h2></div>
            <p className="text-2xl font-extrabold leading-tight">{answer.costFrom ? capitalMonth(locale, said("costFrom", { month: month(answer.costFrom.slice(0, 7)) })) : said("costNone")}</p>
            <p className="text-sm leading-snug text-muted-foreground">{said("costText")}</p>
            {modules.has("accounting") && <Button asChild variant="outline" className="mt-auto min-h-11"><Link href="/accounting/cost">{said(answer.costFrom ? "costOpen" : "costSet")}</Link></Button>}
          </section>
        </div></div>
      )}
    </SettingsPage>
  )
}

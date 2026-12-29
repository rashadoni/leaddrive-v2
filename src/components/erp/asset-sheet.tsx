"use client"

/** «Ведомость амортизации» (ERP card 047h, rule B-650): the accountant's look of «Оборудование» — a period, a row a thing, the Excel file. */
import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Download, Loader2 } from "lucide-react"
import { MonthField } from "@/components/erp/month-field"
import { ROWS_AT_ONCE, ReportSheet } from "@/components/erp/report-frame"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { assetSheet } from "@/lib/erp/asset-sheet"
import type { AssetSheet } from "@/lib/erp/assets-store"
import { cn } from "@/lib/utils"

type Answer = AssetSheet & { legalEntities: { id: string; name: string }[]; legalEntityId: string }

export function AssetSheetView({ organization, locale }: { organization: string; locale: string }) {
  const t = useTranslations("erpReports")
  const problemText = useErpProblem()
  const [asked, setAsked] = useState<{ from: string; to: string } | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(true)
  const [shown, setShown] = useState(ROWS_AT_ONCE)
  const query = new URLSearchParams({ organization, ...(asked ?? {}) }).toString()
  useEffect(() => {
    let live = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the sheet says that it is being asked anew
    setBusy(true)
    erpRequest<Answer>(`/assets/sheet?${query}`).then((next) => { if (live) { setAnswer(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [query, problemText])
  const sheet = useMemo(() => (answer ? assetSheet(answer, answer.legalEntities.length > 1 ? answer.legalEntities.find((one) => one.id === answer.legalEntityId)?.name ?? "" : "", t, locale) : null), [answer, t, locale])
  const put = (more: Partial<{ from: string; to: string }>) => { if (answer) { const next = { from: answer.from, to: answer.to, ...asked, ...more }; setAsked(next.from > next.to ? (more.from ? { from: next.from, to: next.from } : { from: next.to, to: next.to }) : next) } }
  return (
    <div className="space-y-3" data-testid="assets-sheet">
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
      {!answer ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div> : (
        <>
          <section className={cn(BLOCK, "flex flex-wrap items-center gap-x-5 gap-y-3")}>
            <span className="inline-flex flex-wrap items-center gap-2 text-sm font-medium">{t("assets.from")} <MonthField value={asked?.from ?? answer.from} onChange={(from) => put({ from })} label={t("assets.from")} testId="assets-from" /></span>
            <span className="inline-flex flex-wrap items-center gap-2 text-sm font-medium">{t("assets.to")} <MonthField value={asked?.to ?? answer.to} onChange={(to) => put({ to })} label={t("assets.to")} testId="assets-to" /></span>
            <Button asChild variant="outline" className="ml-auto min-h-11"><a href={`/api/v1/accounting/assets/sheet/export?${query}`} data-testid="assets-file"><Download className="size-4" aria-hidden /> Excel</a></Button>
          </section>
          {sheet && <ReportSheet sheet={sheet} busy={busy} shown={shown} onMore={() => setShown((now) => now + ROWS_AT_ONCE)} />}
        </>
      )}
    </div>
  )
}

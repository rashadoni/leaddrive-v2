"use client"

/** «Износ за месяц» (ERP card 047h, rules B-643–B-645; the owner's drawing docs/mockups/erp-equipment): how much the month takes, whose expense it is, each thing by itself. The closing of the month writes it. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { assetAddress, AssetPicture, BackTo, homeAddress, useMonthWords, wearAddress } from "@/components/erp/asset-parts"
import { entriesAddress } from "@/components/erp/document-entries"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useMonthName } from "@/components/erp/month-field"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { WearMonthView } from "@/lib/erp/assets-store"
import { MONTH_CLOSE_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { MONTH, monthBy } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

export function AssetMonthPage({ filter }: { filter?: ReactNode }) {
  const t = useTranslations("erpWork.assets")
  const problemText = useErpProblem()
  const nameOf = useMonthName()
  const words = useMonthWords()
  const query = useSearchParams()
  const [organization] = useLegalEntityFilter()
  const [month, setMonth] = useState(() => { const said = query?.get("month") ?? ""; return MONTH.test(said) ? said : "" })
  const [data, setData] = useState<(WearMonthView & { mayClose: boolean }) | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<WearMonthView & { mayClose: boolean }>(`/assets/month?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(month ? { month } : {}) })}`).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, month, problemText])
  const go = (next: string) => { setMonth(next); window.history.replaceState(null, "", wearAddress(next, organization)) }
  const arrow = "inline-flex min-h-11 items-center gap-1 rounded-full border bg-card px-4 text-sm font-semibold hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="asset-month-page">
      <div className="flex flex-wrap items-center justify-between gap-3"><BackTo href={homeAddress(organization)}>{t("name")}</BackTo>{filter}</div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div> : (
        <>
          <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
            <Picture name="asset-machine" from="accounting" size="lg" />
            <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="asset-month-title">{t("monthTitle", words(data.month))}</h1><p className="text-muted-foreground" data-testid="asset-month-state">{t(`monthStates.${data.state}`)}</p></div>
            <strong className="whitespace-nowrap text-3xl font-extrabold tabular-nums" data-testid="asset-month-total">{manat(data.total)}</strong>
          </section>
          <div className="flex justify-between gap-3">
            {data.month > data.months.from ? <button type="button" className={arrow} onClick={() => go(monthBy(data.month, -1))} data-testid="asset-month-back"><ChevronLeft className="size-4" aria-hidden /> {nameOf(monthBy(data.month, -1))}</button> : <span />}
            {data.month < data.months.to && <button type="button" className={arrow} onClick={() => go(monthBy(data.month, 1))} data-testid="asset-month-on">{nameOf(monthBy(data.month, 1))} <ChevronRight className="size-4" aria-hidden /></button>}
          </div>
          {!data.rows.length ? <section className={BLOCK} data-testid="asset-month-none"><p className="text-lg font-bold">{t("monthNone")}</p><p className="text-muted-foreground">{t("monthNoneText")}</p></section> : (
            <div className="grid items-start gap-4 @[56rem]:grid-cols-2">
              <section className={BLOCK} data-testid="asset-month-places">
                <h2 className="mb-3 text-xl font-extrabold leading-tight">{t("whereTo")}</h2>
                <ul className="space-y-2.5">
                  {data.places.map((one) => (
                    <li key={one.place} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-2xl bg-muted/60 px-4 py-3" data-testid={`asset-month-${one.place}`}>
                      <b className="text-lg font-bold leading-snug">{t(`places.${one.place}.goes`)}</b><strong className="text-xl font-extrabold tabular-nums">{manat(one.amount)}</strong>
                      <span className="col-span-2 break-words text-sm text-muted-foreground">{one.names.slice(0, 4).join(", ")}{one.names.length > 4 && ` +${one.names.length - 4}`}</span>
                    </li>
                  ))}
                </ul>
                {data.state === "written"
                  ? <p className="mt-4 flex flex-wrap items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300" data-testid="asset-month-written"><Check className="size-5" aria-hidden /> {t("written")}{data.documentId && <Link href={entriesAddress(data.documentId)} className={cn("ml-auto inline-flex min-h-10 items-center text-sm hover:underline", GO)}>{t("entries")}</Link>}</p>
                  : data.mayClose && <Button asChild className="mt-4 min-h-12 w-full text-base font-semibold"><Link href={`${MONTH_CLOSE_PAGE}?${new URLSearchParams({ month: data.month, [ORGANIZATION_PARAM]: data.legalEntityId })}`} data-testid="asset-month-close">{t("closeMonth", words(data.month))}</Link></Button>}
              </section>
              <section className={BLOCK}>
                <h2 className="mb-1 text-xl font-extrabold leading-tight">{t("eachThing")}</h2>
                <ul className="divide-y" data-testid="asset-month-rows">
                  {data.rows.map((one) => (
                    <li key={one.id}><Link href={assetAddress(one.id)} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <AssetPicture kind={one.kind} /><span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{one.name}</b><span className="text-sm text-muted-foreground">{t(`places.${one.place}.into`)}{one.itemGroupName && ` · ${one.itemGroupName}`}</span></span>
                      <strong className="whitespace-nowrap text-lg font-bold tabular-nums">{manat(one.amount)}</strong>
                    </Link></li>
                  ))}
                </ul>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}

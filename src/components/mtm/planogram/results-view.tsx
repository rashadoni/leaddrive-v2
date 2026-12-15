"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, ChevronLeft, ChevronRight } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { PercentBar } from "@/components/mtm/planogram/percent-bar"
import { planogramRequest, refusalKey } from "@/components/mtm/planogram/planogram-client"
import { PackPicture } from "@/components/mtm/planogram/shelf-rack"
import { formatDate } from "@/lib/format-date"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"

type Pack = { productId: string; name: string; imageId: string | null }
type Results = {
  week: { monday: string; sunday: string; current: boolean }
  percent: number | null
  /** Own packs among all that stand on the shelves; null — nobody counted this week. */
  share: number | null
  previousPercent: number | null
  checkedStores: number
  plannedStores: number
  stores: { customerId: string; name: string; agentName: string; percent: number; share: number | null; lacks: Pack[] }[]
  products: (Pack & { missing: number; few: number; tasked: boolean })[]
}

export function ResultsView() {
  const t = useTranslations("mtmPlanograms")
  const locale = useLocale()
  const [week, setWeek] = useState<string | null>(null)
  const [data, setData] = useState<Results | null>(null)
  const [failure, setFailure] = useState("")
  const [giving, setGiving] = useState("")

  const read = useCallback(async () => {
    const answer = await planogramRequest<Results>(`/results${week ? `?week=${week}` : ""}`)
    if (!answer.ok) return setFailure(refusalKey(answer))
    setFailure("")
    setData(answer.data)
  }, [week])
  useEffect(() => { void read() }, [read])

  async function give(product: Results["products"][number]) {
    if (!data) return
    setGiving(product.productId)
    const answer = await planogramRequest<{ tasks: number; withoutAgent: number }>("/results", "POST", { productId: product.productId, week: data.week.monday })
    setGiving("")
    if (!answer.ok) return void toast.error(t(refusalKey(answer)))
    if (answer.data.tasks) toast.success(t("tasksGiven", { count: answer.data.tasks }))
    else toast.message(t(answer.data.withoutAgent ? "tasksNoAgent" : "tasksAlready"))
    await read()
  }

  if (failure) return <div className="rounded-xl border border-border bg-card p-6 text-sm"><p>{t(failure)}</p><Button variant="outline" className="mt-3" onClick={() => void read()}>{t("retry")}</Button></div>
  if (!data) return <div className="h-96 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" aria-busy="true" />

  const day = (key: string) => formatDate(`${key}T12:00:00Z`, locale, { day: "numeric", month: "long", timeZone: "UTC" })
  const dates = `${day(data.week.monday)} – ${day(data.week.sunday)}`
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => setWeek(addDateKeyDays(data.week.monday, -7))}><ChevronLeft aria-hidden="true" />{t("weekBefore")}</Button>
        <span className="px-1 text-sm font-medium tabular-nums">{dates}</span>
        {!data.week.current ? <Button variant="outline" onClick={() => setWeek(addDateKeyDays(data.week.monday, 7))}>{t("weekAfter")}<ChevronRight aria-hidden="true" /></Button> : null}
      </div>
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <h2 className="text-xl font-semibold">
          {data.percent === null ? t(data.week.current ? "nothingThisWeek" : "nothingThatWeek") : t(data.week.current ? "headline" : "headlinePast", { percent: data.percent })}
        </h2>
        <dl className="flex flex-wrap gap-x-7 gap-y-1 text-sm">
          {data.previousPercent !== null ? <div className="flex items-baseline gap-2"><dt className="text-muted-foreground">{t("lastWeek")}</dt><dd className="text-base font-semibold tabular-nums">{data.previousPercent} %</dd></div> : null}
          {data.share !== null ? <div className="flex items-baseline gap-2"><dt className="text-muted-foreground">{t("share")}</dt><dd className="text-base font-semibold tabular-nums">{data.share} %</dd></div> : null}
          <div className="flex items-baseline gap-2"><dt className="text-muted-foreground">{t("checked")}</dt><dd className="text-base font-semibold tabular-nums">{t("checkedOf", { checked: data.checkedStores, planned: data.plannedStores })}</dd></div>
        </dl>
      </section>

      {data.stores.length ? (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
          <section className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5">
            <h2 className="text-base font-semibold">{t("weakestFirst")}</h2>
            <div role="table" aria-label={t("weakestFirst")} className="mt-3 text-sm">
              <div role="row" className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,.7fr)] gap-4 border-b border-border pb-2 text-muted-foreground md:grid">
                {(["store", "match", "lacks"] as const).map((key) => <span key={key} role="columnheader">{t(key)}</span>)}
              </div>
              {data.stores.map((store) => (
                <div key={store.customerId} role="row" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-border py-2.5 last:border-b-0 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,.7fr)]">
                  <span role="cell" className="min-w-0"><span className="block font-semibold">{store.name}</span><span className="block text-muted-foreground">{store.agentName}</span>{store.share !== null ? <span className="block text-muted-foreground tabular-nums">{t("shareOf", { percent: store.share })}</span> : null}</span>
                  <span role="cell" className="flex items-center gap-3"><span className="w-12 font-semibold tabular-nums">{store.percent} %</span><PercentBar percent={store.percent} className="hidden flex-1 md:block" /></span>
                  <span role="cell" className="col-span-2 flex flex-wrap items-center gap-1.5 md:col-span-1">
                    {store.lacks.slice(0, 6).map((pack) => <span key={pack.productId} title={pack.name}><PackPicture imageId={pack.imageId} className="h-9 w-7" /><span className="sr-only">{pack.name}</span></span>)}
                    {store.lacks.length > 6 ? <span className="text-muted-foreground">+{store.lacks.length - 6}</span> : null}
                    {!store.lacks.length ? (store.percent === 100 ? <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" aria-hidden="true" />{t("allThere")}</span> : <span className="text-muted-foreground">{t("onlyFew")}</span>) : null}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <section className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5">
            <h2 className="text-base font-semibold">{t("mostMissing")}</h2>
            {data.products.length ? (
              <ul className="mt-2 divide-y divide-border text-sm">
                {data.products.slice(0, 12).map((product) => (
                  <li key={product.productId} className="flex flex-wrap items-center gap-3 py-3">
                    <PackPicture imageId={product.imageId} className="h-12 w-10 shrink-0" />
                    <span className="min-w-32 flex-1">
                      <span className="block font-semibold">{product.name}</span>
                      <span className="block text-muted-foreground">{[product.missing ? t("missingIn", { count: product.missing }) : "", product.few ? t("fewIn", { count: product.few }) : ""].filter(Boolean).join(", ")}</span>
                    </span>
                    {product.missing ? (product.tasked
                      ? <span className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" aria-hidden="true" />{t("taskGiven")}</span>
                      : <Button variant="outline" disabled={giving === product.productId} onClick={() => void give(product)}>{t("giveTask")}</Button>) : null}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-muted-foreground">{t("nothingMissing")}</p>}
          </section>
        </div>
      ) : <p className="rounded-xl border border-border bg-card p-5 text-sm">{t("resultsHow")}</p>}
    </div>
  )
}

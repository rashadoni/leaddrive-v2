"use client"

/** «Подорожало» (ERP card 047g, rule B-635; the owner's drawing docs/mockups/erp-prices): what was bought dearer while its price stood still — was, is, will be —, and one press for all of them. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { BackLink, DayChoice, PriceBar, priceItemAddress, PRICES_ADDRESS, PriceStepper, useFrom } from "@/components/erp/price-parts"
import { WrittenBand } from "@/components/erp/prices"
import { figure } from "@/components/erp/payment-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { PriceMode } from "@/lib/erp/document-math"
import { RETAIL, stays, type PriceStep } from "@/lib/erp/prices"
import type { DearerRow, Written } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

interface Answer { rows: DearerRow[]; mode: PriceMode; step: PriceStep; today: string }

export function PriceRisePage() {
  const t = useTranslations("erpWork.prices")
  const guide = useScreenGuide("prices")
  const problemText = useErpProblem()
  const [data, setData] = useState<Answer | null>(null)
  /** What a person changed: a price of their own, or null — the price stays as it is. */
  const [said, setSaid] = useState<Record<string, string | null>>({})
  const [from, setFrom] = useState("")
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [written, setWritten] = useState<Written | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true
    warehouseRequest<Answer>("/prices/dearer").then((next) => { if (live) { setData(next); setFrom((now) => now || next.today); setSaid({}); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, turn])
  const since = useFrom(data?.today ?? "")
  const priceOf = (row: DearerRow) => (row.id in said ? said[row.id] : row.offer)
  const chosen = (data?.rows ?? []).flatMap((row) => { const price = priceOf(row); return price === null || price === row.price ? [] : [{ itemId: row.id, price }] })
  const kept = (data?.rows ?? []).filter((row) => !chosen.some((one) => one.itemId === row.id)).map((row) => row.id)
  const write = async () => {
    setBusy(true)
    let done: Written | null = null
    try {
      if (chosen.length) done = await warehouseRequest<Written>("/prices", { method: "POST", body: { kindId: RETAIL, from, prices: chosen } })
      if (kept.length) await warehouseRequest("/prices/keep", { method: "POST", body: { itemIds: kept } })
      setTurn((now) => now + 1)
    } catch (error) {
      setFailed(problemText(error))
      // The prices went in, «Qalsın» did not: the list is read again, so that a second press does not send them twice.
      if (done) setTurn((now) => now + 1)
    } finally { setWritten(done); setBusy(false) }
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="price-rise-page">
      <BackLink href={PRICES_ADDRESS}>{t("name")}</BackLink>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="price" size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="rise-title">{t(data && !data.rows.length ? "rise.none" : "rise.title")}</h1>
          <p className="text-muted-foreground">{t(data && !data.rows.length ? "rise.noneMeans" : "rise.means")}</p>
          <GuideButton guide={guide} />
        </div>
      </section>
      <GuidePanel guide={guide} />
      {written && data && <WrittenBand written={written} today={data.today} retail />}
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="rise-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : data.rows.length > 0 && (
        <>
          <div className="grid gap-4 @[46rem]:grid-cols-2 @[72rem]:grid-cols-3" data-testid="rise-cards">
            {data.rows.map((row) => {
              const price = priceOf(row), stands = price === null
              return (
                <section key={row.id} className={cn(BLOCK, "flex flex-col gap-4")} data-testid={`rise-${row.id}`}>
                  <div className="flex items-center gap-3"><Badge name={row.name} />
                    <div className="min-w-0"><h2 className="break-words text-lg font-bold leading-tight"><Link href={priceItemAddress(row.id)} className="hover:underline">{row.name}</Link></h2>
                      <p className="text-sm text-muted-foreground">{t.rich("rise.bought", { before: figure(row.before), now: figure(row.purchase), s: (text) => <s>{text}</s>, b: (text) => <b className="text-orange-800 dark:text-orange-300">{text}</b> })}</p></div>
                  </div>
                  <dl className="grid flex-1 content-start gap-2">
                    {([["was", row.price, row.before, row.stoodStays], ["is", row.price, row.purchase, row.stays], ["will", price ?? row.price, row.purchase, stays(price ?? row.price, row.purchase, row.rate, data.mode)]] as const).map(([key, one, purchase, left]) => (
                      <div key={key} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2"><dt className="text-sm leading-tight text-muted-foreground"><b className="font-semibold text-foreground">{t(`rise.${key}`)}</b><br /><span className="tabular-nums">{figure(one)} ₼</span></dt><dd className="m-0"><PriceBar purchase={purchase} stays={left} testId={`rise-${key}`} /></dd></div>
                    ))}
                  </dl>
                  {stands
                    ? <div className="flex flex-wrap items-center gap-2.5"><span className="flex-1 font-semibold" data-testid="rise-stands">{t("rise.stands", { price: figure(row.price) })}</span><Button variant="outline" className="min-h-12" onClick={() => setSaid((now) => ({ ...now, [row.id]: row.offer }))} data-testid={`rise-change-${row.id}`}>{t("rise.change")}</Button></div>
                    : <div className="flex flex-wrap items-center gap-2.5"><span className="min-w-44 flex-1"><PriceStepper wide value={price} step={data.step} label={t("rise.newOf", { name: row.name })} onChange={(next) => setSaid((now) => ({ ...now, [row.id]: next }))} testId={`rise-price-${row.id}`} /></span><Button variant="outline" className="min-h-12" onClick={() => setSaid((now) => ({ ...now, [row.id]: null }))} data-testid={`rise-keep-${row.id}`}>{t("rise.keep")}</Button></div>}
                </section>
              )
            })}
          </div>
          {data.mode === "in_sum" && <p className="text-sm text-muted-foreground">{t("vatInside")}</p>}
          <section className={cn(BLOCK, "grid items-end gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_21rem]")} data-testid="rise-foot">
            <div className={cn(!chosen.length && "opacity-50")}><h2 className="mb-2 text-lg font-bold leading-tight">{t("from.name")}</h2><DayChoice today={data.today} value={from} onChange={setFrom} /></div>
            <Button className="min-h-14 w-full whitespace-normal text-base font-semibold" disabled={busy} onClick={() => void write()} data-testid="rise-write">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {chosen.length ? t("put", { since: since(from), count: chosen.length }) : t("rise.keepAll")}</Button>
          </section>
        </>
      )}
      {data && !data.rows.length && <Button asChild variant="outline" className="min-h-11"><Link href={PRICES_ADDRESS}>{t("toList")}</Link></Button>}
    </div>
  )
}

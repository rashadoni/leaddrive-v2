"use client"

/** «Таможня и доставка» (ERP card 047k, rule D-14.8): what came from abroad and waits for its declaration, what the goods really cost, and what is between us and the customs. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Loader2 } from "lucide-react"
import { sumIn } from "@/components/erp/currency-parts"
import { landedPaperAddress, newLandedAddress, payCustoms, PriceBar, PriceLegend, WAY_PICTURE, type PricePart } from "@/components/erp/landed-parts"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isForeign } from "@/lib/erp/currency"
import type { LandedBorder, LandedHome, LandedSource } from "@/lib/erp/landed"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"
import { plainQuantity } from "@/lib/erp/warehouse-work"

export function LandedPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.landed")
  const guide = useScreenGuide("landed")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<LandedHome | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<LandedHome>(`/landed${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`)
      .then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const waits = data?.waiting.length ?? 0
  const nothing = data && !waits && !data.papers.length
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="landed-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="customs" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="landed-title">{waits ? t("titleWaits", { count: waits }) : t("name")}</h1>
          <p className="text-muted-foreground">{t("means")}</p>
          <GuideButton guide={guide} />
        </div>
        {filter}
        {data?.mayWrite && !nothing && (
          <div className="flex flex-wrap gap-2.5 max-sm:w-full">
            <Button asChild variant="outline" className="min-h-12 px-5 text-base max-sm:grow"><Link href={newLandedAddress("customs", organization)} data-testid="landed-customs">{t("addCustoms")}</Link></Button>
            <Button asChild variant={waits ? "outline" : "default"} className={cn("min-h-12 px-5 text-base max-sm:grow", !waits && "font-semibold")}><Link href={newLandedAddress("carriage", organization)} data-testid="landed-carriage">{t("addCarriage")}</Link></Button>
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="landed-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : nothing ? <Nothing mayWrite={data.mayWrite} organization={organization} /> : (
        <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            {waits > 0 && (
              <section className={BLOCK} data-testid="landed-waiting">
                <h2 className="text-xl font-extrabold leading-snug">{t("waiting")}</h2><p className="mb-1 text-muted-foreground">{t("waitingText")}</p>
                <ul className="divide-y">{data.waiting.map((one) => <Waiting key={one.id} source={one} today={data.today} organization={organization} mayWrite={data.mayWrite} />)}</ul>
              </section>
            )}
            {data.goods.length > 0 && <Costs home={data} />}
          </div>
          <div className="space-y-4">
            {data.customs.map((one) => <Border key={one.contractId} border={one} named={data.customs.length > 1} quiet={waits > 0} mayPay={data.mayWrite} />)}
            {data.papers.length > 0 && <Papers home={data} />}
          </div>
        </div>
      )}
    </div>
  )
}

function Waiting({ source, today, organization, mayWrite }: { source: LandedSource; today: string; organization: string; mayWrite: boolean }) {
  const t = useTranslations("erpWork.landed")
  const { day } = useDays(today, true)
  const [first, ...others] = source.goods
  return (
    <li className="flex flex-wrap items-center gap-x-3.5 gap-y-3 py-3.5" data-testid={`waits-${source.id}`}>
      <Badge name={source.counterpartyName} round />
      <span className="min-w-0 flex-1 basis-44"><b className="block break-words font-bold leading-snug">{source.counterpartyName}</b>
        <span className="block break-words text-sm leading-snug text-muted-foreground">{[t("came", { day: day(source.date) }), first ? others.length ? t("goodsMore", { name: first.name, count: others.length }) : first.name : ""].filter(Boolean).join(" · ")}</span></span>
      <span className="ml-auto text-right"><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{isForeign(source.currency) ? sumIn(source.currencyAmount, source.currency) : manat(source.amount)}</b>{isForeign(source.currency) && <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(source.amount)}</span>}</span>
      {mayWrite && <span className="flex gap-2 max-sm:w-full">
        <Button asChild variant="outline" className="min-h-11 px-5 max-sm:grow"><Link href={newLandedAddress("carriage", organization, source.id)} data-testid={`carriage-${source.id}`}>{t("carriage")}</Link></Button>
        <Button asChild className="min-h-11 px-5 font-semibold max-sm:grow"><Link href={newLandedAddress("customs", organization, source.id)} data-testid={`customs-${source.id}`}>{t("customs")}</Link></Button>
      </span>}
    </li>
  )
}

/** What a unit was bought for and what it costs with everything: the longest bar is the dearest one. */
function Costs({ home }: { home: LandedHome }) {
  const t = useTranslations("erpWork.landed")
  const perOne = (sum: string, quantity: string) => (Number(quantity) > 0 ? String(Number(sum) / Number(quantity)) : "0")
  const some = (part: "duties" | "carriage") => home.goods.some((one) => Number(one[part]) > 0)
  const legend: PricePart[] = ["bought", ...(some("duties") ? ["customs" as const] : []), ...(some("carriage") ? ["carriage" as const] : [])]
  return (
    <section className={BLOCK} data-testid="landed-costs">
      <div className="mb-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-1.5"><h2 className="text-xl font-extrabold leading-snug">{t("costs")}</h2><PriceLegend parts={legend} /></div>
      <ul className="divide-y">{home.goods.map((one) => {
        const more = Number(one.unitBefore) > 0 ? Math.round((Number(one.unitAfter) / Number(one.unitBefore) - 1) * 100) : 0
        return (
          <li key={`${one.sourceId}-${one.itemId}`} className="space-y-2 py-3.5" data-testid={`cost-${one.itemId}`}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"><b className="min-w-0 break-words font-bold leading-snug">{one.name}</b>
              <span className="ml-auto whitespace-nowrap tabular-nums"><span className="text-muted-foreground">{manat(one.unitBefore)}</span><ArrowRight className="mx-1.5 inline size-4 text-muted-foreground" aria-hidden /><b className="text-lg font-extrabold">{manat(one.unitAfter)}</b></span></span>
            <PriceBar parts={[{ part: "bought", sum: perOne(one.amount, one.quantity) }, { part: "customs", sum: perOne(one.duties, one.quantity) }, { part: "carriage", sum: perOne(one.carriage, one.quantity) }]} />
            <span className="block text-sm text-muted-foreground">{t("dearerBy", { percent: more, quantity: `${plainQuantity(one.quantity)} ${one.unit}`.trim() })}</span>
          </li>
        )
      })}</ul>
    </section>
  )
}

/** What is between an organization and the customs: a debt with its button, or money that lies there ahead. */
function Border({ border, named, quiet, mayPay }: { border: LandedBorder; /** There are several organizations: whose it is. */ named: boolean; /** Something else is the first to be done. */ quiet: boolean; mayPay: boolean }) {
  const t = useTranslations("erpWork.landed")
  const owed = Number(border.owed), state = owed > 0 ? "owed" : owed < 0 ? "ahead" : "even"
  return (
    <section className={BLOCK} data-testid={`border-${border.legalEntityId}`}>
      <h2 className="text-xl font-extrabold leading-snug">{t(`border.${state}`)}</h2>
      {named && <p className="text-muted-foreground">{border.legalEntityName}</p>}
      {owed !== 0 && <p className={cn("mt-1 text-3xl font-extrabold tabular-nums", owed < 0 && "text-emerald-700 dark:text-emerald-300")} data-testid="border-sum">{manat(border.owed.replace("-", ""))}</p>}
      <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(`borderText.${state}`)}</p>
      {mayPay && owed > 0 && <Button asChild variant={quiet ? "outline" : "default"} className="mt-3 min-h-12 w-full text-base font-semibold"><Link href={payCustoms(border, border.owed)} data-testid="border-pay">{t("payCustoms")}</Link></Button>}
    </section>
  )
}

function Papers({ home }: { home: LandedHome }) {
  const t = useTranslations("erpWork.landed")
  const { day } = useDays(home.today)
  const [all, setAll] = useState(false)
  const shown = all ? home.papers : home.papers.slice(0, 6)
  return (
    <section className={BLOCK} data-testid="landed-papers">
      <h2 className="mb-1 text-xl font-extrabold leading-snug">{t("papers")}</h2>
      <ul className="divide-y">{shown.map((one) => (
        <li key={one.id}><Link href={landedPaperAddress(one.id)} className="-mx-2 flex items-center gap-3.5 rounded-xl px-2 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`paper-${one.id}`}>
          <Picture name={WAY_PICTURE[one.way]} from="accounting" size="sm" />
          <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{one.way === "customs" ? t("customs") : one.counterpartyName || t("carriage")}{one.state === "draft" && <> <Tag tone="hot">{t("draft")}</Tag></>}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{t("forGoods", { day: day(one.date), name: one.sourceName })}</span></span>
          <b className={cn("whitespace-nowrap text-lg font-bold tabular-nums", one.state === "draft" && "text-muted-foreground")}>{manat(one.cost)}</b>
        </Link></li>
      ))}</ul>
      {home.papers.length > 6 && <Button variant="ghost" className="mt-1 min-h-10 font-semibold" onClick={() => setAll(!all)} data-testid="papers-all">{t(all ? "less" : "more", { count: home.papers.length })}</Button>}
    </section>
  )
}

/** Nothing has come from abroad and nobody was paid for the way: what this page is for, on sums anybody can count in the head. */
function Nothing({ mayWrite, organization }: { mayWrite: boolean; organization: string }) {
  const t = useTranslations("erpWork.landed")
  const steps = [["bought", "100", "10000.00", "bought"], ["customs", "15", "1500.00", "customs"], ["carriage", "5", "500.00", "carriage"]] as const
  return (
    <section className={cn(BLOCK, "grid gap-5 @[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]")} data-testid="landed-nothing">
      <div className="flex flex-col gap-4">
        <div><h2 className="text-xl font-extrabold leading-snug">{t("nothing")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{t("nothingText")}</p></div>
        {mayWrite && <div className="mt-auto flex flex-wrap gap-2.5">
          <Button asChild className="min-h-12 grow px-5 text-base font-semibold"><Link href={newLandedAddress("carriage", organization)} data-testid="first-carriage">{t("addCarriage")}</Link></Button>
          <Button asChild variant="outline" className="min-h-12 grow px-5 text-base"><Link href={newLandedAddress("customs", organization)} data-testid="first-customs">{t("addCustoms")}</Link></Button>
        </div>}
      </div>
      <div className="space-y-3 rounded-2xl bg-[#fdf1e7] p-4 dark:bg-orange-950/30" data-testid="landed-example">
        <b className="block font-bold">{t("example.title")}</b>
        <ul className="grid gap-2.5 @[34rem]:grid-cols-3">{steps.map(([key, one, sum, part]) => (
          <li key={key} className="rounded-xl bg-card px-4 py-3"><span className="mb-1 block h-1.5 w-10 rounded-full" style={{ background: { bought: "#c6b5a2", customs: "#ea580c", carriage: "#3f9fe0" }[part] }} aria-hidden /><span className="block font-semibold leading-snug">{t(`example.${key}`)}</span><b className="block text-lg font-extrabold tabular-nums">{manat(sum)}</b><span className="block text-sm text-muted-foreground">{t("example.each", { sum: manat(`${one}.00`) })}</span></li>
        ))}</ul>
        <PriceBar parts={[{ part: "bought", sum: "100" }, { part: "customs", sum: "15" }, { part: "carriage", sum: "5" }]} />
        <p className="leading-snug">{t.rich("example.result", { b: (words) => <b>{words}</b> })}</p>
      </div>
    </section>
  )
}

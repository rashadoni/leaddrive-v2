"use client"

/**
 * «Оборудование» (ERP card 047h, rules B-641–B-650; the owner's drawing docs/mockups/erp-equipment): what the company works with, one card a thing — what it cost, what
 * of it has gone into the costs and what is left. «Cədvəl» is the accountant's sheet of a period.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Loader2, Plus } from "lucide-react"
import { assetAddress, AssetPicture, newAssetAddress, percentText, roundManat, useMonthWords, wearAddress, WearBar } from "@/components/erp/asset-parts"
import { AssetSheetView } from "@/components/erp/asset-sheet"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, LookSwitch, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { AssetLine, AssetsHome } from "@/lib/erp/assets-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

type Answer = AssetsHome & { mayWrite: boolean }

export function AssetsPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.assets")
  const locale = useLocale()
  const guide = useScreenGuide("assets")
  const problemText = useErpProblem()
  const monthWords = useMonthWords()
  const [organization] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<Answer>(`/assets${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const empty = data && !data.assets.length
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="assets-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <AssetPicture kind="machine" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="assets-title">{data && !empty ? t("title", { sum: roundManat(data.totals.left) }) : t("name")}</h1>
          <p className="text-muted-foreground">{t("means")}</p>
          <GuideButton guide={guide} />
        </div>
        {filter}
        {data && !empty && look && <LookSwitch look={look} onChange={setLook} />}
        {data?.mayWrite && !empty && <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={newAssetAddress(organization)} data-testid="asset-new">{t("take")}</Link></Button>}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="assets-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <>
          {data.waiting > 0 && data.mayWrite && (
            <Link href={newAssetAddress(organization)} className={cn(BLOCK, "flex flex-wrap items-center justify-between gap-3 border-primary/40 bg-primary/5 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} data-testid="assets-waiting">
              <span className="min-w-0 flex-1 basis-60 font-bold leading-snug">{t("waiting", { count: data.waiting })}<span className="block font-normal text-muted-foreground">{t("waitingText")}</span></span>
              <span className={cn("inline-flex items-center gap-1.5 font-semibold", GO)}>{t("which")} <ArrowRight className="size-4" aria-hidden /></span>
            </Link>
          )}
          {empty ? <Empty mayWrite={data.mayWrite} organization={organization} gone={data.gone.length > 0} /> : look === "sheet" ? <AssetSheetView organization={data.legalEntityId} locale={locale} /> : (
            <>
              <div className="grid grid-cols-2 gap-3 @[46rem]:grid-cols-3">
                <Figure name={t("bought")} sum={roundManat(data.totals.cost)} testId="assets-cost" />
                <Figure name={t("wornOut")} sum={roundManat(data.totals.worn)} testId="assets-worn" />
                <Link href={wearAddress(data.next.month, organization)} className={cn(BLOCK, "flex flex-wrap items-end justify-between gap-x-4 border-border transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @max-[46rem]:col-span-full")} data-testid="assets-next">
                  <span><span className="block text-muted-foreground">{t("nextMonth", monthWords(data.next.month))}</span><b className="block text-2xl font-extrabold tabular-nums">{manat(data.next.amount)}</b></span><span className={cn("inline-flex min-h-8 items-center text-sm font-semibold", GO)}>{t("whereTo")}</span>
                </Link>
              </div>
              <div className="grid gap-3 @[40rem]:grid-cols-2 @[66rem]:grid-cols-3" data-testid="assets-cards">
                {data.assets.map((one) => <Card key={one.id} asset={one} />)}
                {data.mayWrite && (
                  <Link href={newAssetAddress(organization)} className="flex min-h-36 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-border p-4 text-center hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <b className="flex items-center gap-1.5 text-lg font-extrabold"><Plus className="size-5" aria-hidden /> {t("take")}</b><span className="text-muted-foreground">{t("takeText")}</span>
                  </Link>
                )}
              </div>
            </>
          )}
          {data.gone.length > 0 && look !== "sheet" && <Gone assets={data.gone} today={data.today} />}
        </>
      )}
    </div>
  )
}

const Figure = ({ name, sum, testId }: { name: string; sum: string; testId: string }) => <div className={BLOCK} data-testid={testId}><span className="block text-muted-foreground">{name}</span><b className="block text-2xl font-extrabold tabular-nums">{sum}</b></div>

function Card({ asset }: { asset: AssetLine }) {
  const t = useTranslations("erpWork.assets")
  return (
    <Link href={assetAddress(asset.id)} data-testid={`asset-${asset.id}`} className={cn(BLOCK, "flex flex-col justify-between gap-4 border-2 border-transparent transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      <span className="flex items-center gap-3.5">
        <AssetPicture kind={asset.kind} />
        <span className="min-w-0"><b className="block break-words text-lg font-bold leading-snug">{asset.name}{Number(asset.quantity) > 1 && <span className="whitespace-nowrap font-semibold text-muted-foreground"> · {t("pieces", { count: Number(asset.quantity) })}</span>}</b>
          <span className="block text-sm text-muted-foreground">{t(`places.${asset.place}.short`)} · {t("aYear", { percent: percentText(asset.percent) })}</span></span>
      </span>
      <WearBar cost={asset.cost} worn={asset.worn} left={asset.left} />
    </Link>
  )
}

function Gone({ assets, today }: { assets: readonly AssetLine[]; today: string }) {
  const t = useTranslations("erpWork.assets")
  const { day } = useDays(today)
  return (
    <details className={BLOCK} data-testid="assets-gone">
      <summary className={cn("min-h-8 cursor-pointer font-bold", GO)}>{t("gone", { count: assets.length })}</summary>
      <ul className="mt-2 divide-y">
        {assets.map((one) => (
          <li key={one.id}><Link href={assetAddress(one.id)} className="-mx-2 flex flex-wrap items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-muted/60">
            <AssetPicture kind={one.kind} size="sm" /><span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{one.name}</b><span className="text-sm text-muted-foreground">{t(`reasons.${one.gone!.reason}.was`)}, {day(one.gone!.on)}</span></span>
            <span className="tabular-nums text-muted-foreground">{roundManat(one.cost)}</span>
          </Link></li>
        ))}
      </ul>
    </details>
  )
}

/** Nothing is here yet: the two ways a thing comes into the books. */
function Empty({ mayWrite, organization, gone }: { mayWrite: boolean; organization: string; gone: boolean }) {
  const t = useTranslations("erpWork.assets")
  return (
    <section className={cn(BLOCK, "grid gap-5 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")} data-testid="assets-empty">
      <div className="flex flex-col items-start justify-center gap-3">
        <h2 className="text-xl font-extrabold leading-snug">{t(gone ? "noneLeft" : "none")}</h2><p className="max-w-prose text-muted-foreground">{t("noneText")}</p>
        {mayWrite && <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={newAssetAddress(organization)} data-testid="asset-new">{t("take")}</Link></Button>}
      </div>
      <div className="space-y-3 rounded-2xl bg-muted/50 p-4" aria-hidden>
        <span className="flex items-center gap-3.5"><AssetPicture kind="vehicle" /><span><b className="block font-bold">{t("example.name")}</b><span className="text-sm text-muted-foreground">{t("places.sales.short")} · {t("aYear", { percent: "25" })}</span></span></span>
        <WearBar cost="24000" worn="6000" left="18000" />
      </div>
    </section>
  )
}

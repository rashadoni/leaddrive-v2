"use client"

/**
 * «İşə başlayın» (ERP card 042a; rules A-03, A-76; the owner's pictures docs/mockups/erp-opening-check): what the learning left behind, what goes and what stays — in
 * numbers, before anything is pressed — and the work begun. Nothing is chosen beforehand, and what cannot be taken back is asked once more.
 */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, X } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { CheckHead } from "@/components/erp/opening-check"
import { useOpeningCheck, type OpeningCheckWork } from "@/components/erp/opening-check-state"
import { Back, Failed, Page, useWholeDay, Waiting } from "@/components/erp/opening-parts"
import { checkPage, homePage } from "@/components/erp/opening-state"
import { GO, manat } from "@/components/erp/payment-parts"
import { Block, BLOCK, Picture, Tile, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import type { TrialGroup } from "@/lib/erp/opening-check"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { cn } from "@/lib/utils"

const DRAWING: Record<TrialGroup, readonly [PictureFolder, string]> = { receipts: ["warehouse", "receive"], sales: ["warehouse", "sale"], money: ["accounting", "bank"], stock: ["warehouse", "transfer"], entries: ["warehouse", "manual"], other: ["warehouse", "documents"] }
type Fate = "erase" | "keep"

export function OpeningStartPage() {
  const t = useTranslations("erpWork.opening")
  const [organization] = useLegalEntityFilter()
  const work = useOpeningCheck(organization)
  const { data, check, failed, code } = work
  const [fate, setFate] = useState<Fate | null>(null)
  const back = <Back href="/accounting">{t("backToBooks")}</Back>
  if (!organization || code === "OPENING_DAY_REQUIRED") return <Page>{back}<section className={BLOCK}><p data-testid="start-no-day">{t("noDay")} <Link href={organization ? homePage(organization) : homePage("").split("?")[0]} className={cn("font-semibold hover:underline", GO)}>{t("chooseDay")}</Link></p></section></Page>
  if (!data || !check) return <Page>{back}{failed ? <Failed text={failed} /> : <Waiting />}</Page>
  return (
    <Page>
      {back}
      <CheckHead check={check} at="start" />
      <Failed text={failed} />
      {check.state === "live" ? <Working check={check} /> : (
        <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
          <div className="grid gap-4"><Trial check={check} fate={fate} onFate={data.maySign ? setFate : null} /><Fates check={check} fate={fate} /></div>
          <Begin work={work} check={check} fate={fate} maySign={data.maySign} />
        </div>
      )}
    </Page>
  )
}

function Trial({ check, fate, onFate }: { check: OpeningCheck; fate: Fate | null; onFate: ((fate: Fate) => void) | null }) {
  const t = useTranslations("erpWork.opening.start")
  const { trial } = check
  if (!trial.total) return <Block title={t("noTrial")} testId="start-no-trial"><p className="leading-snug text-muted-foreground">{t("noTrialText")}</p></Block>
  const choice = (one: Fate) => (
    <button type="button" aria-pressed={fate === one} onClick={() => onFate?.(one)} disabled={!onFate} data-testid={`start-${one}`} className={cn("grid gap-0.5 rounded-2xl border-2 px-4 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", fate === one ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:bg-muted")}><b className="text-lg leading-snug">{t(one)}</b><span className="text-sm leading-snug text-muted-foreground">{t(`${one}Text`)}</span></button>
  )
  /** The last tile takes the place that would stay empty. */
  const kinds = trial.groups.length
  return (
    <section className={cn(BLOCK, "space-y-4")} data-testid="start-trial">
      <div><h2 className="text-xl font-bold leading-tight">{t("trial", { count: trial.total })}</h2><p className="text-muted-foreground">{t("trialText")}</p></div>
      <ul className={cn("grid grid-cols-2 gap-2.5", kinds === 4 ? "@[52rem]:grid-cols-4" : kinds > 2 && "@[52rem]:grid-cols-3")}>{trial.groups.map(({ group, count }, index) => <li key={group} className={cn("flex items-center gap-3 rounded-2xl bg-muted/60 p-3", index === kinds - 1 && index % 2 === 0 && (kinds === 3 ? "@max-[52rem]:col-span-2" : "col-span-2"))} data-testid={`trial-${group}`}><Picture name={DRAWING[group][1]} from={DRAWING[group][0]} size="sm" /><span className="min-w-0"><b className="block text-xl font-extrabold leading-tight tabular-nums">{count}</b><span className="block break-words text-sm leading-tight text-muted-foreground">{t(`groups.${group}`, { count })}</span></span></li>)}</ul>
      <div className="grid gap-3 @[40rem]:grid-cols-2">{choice("erase")}{choice("keep")}</div>
      {fate === "keep" && trial.earlier > 0 && <p className="rounded-xl bg-primary/10 px-3.5 py-2.5 text-sm leading-snug" data-testid="start-earlier">{t("earlier", { count: trial.earlier })}</p>}
    </section>
  )
}

/** «Silinəcək» and «Qalacaq»: in numbers, before the press. */
function Fates({ check, fate }: { check: OpeningCheck; fate: Fate | null }) {
  const t = useTranslations("erpWork.opening.start")
  const { day } = useDays()
  const { trial, kept } = check
  const goes = fate === "erase" ? [t("goesDocuments", { count: trial.total }), t("goesMoves")] : []
  const stays = [...(check.hasBalances ? [t("staysBalances", { day: day(check.openingOn) })] : []), ...(fate === "keep" ? [t("staysTrial", { count: trial.total })] : []), t("staysDirectories", { items: kept.items, companies: kept.companies, contracts: kept.contracts }), t("staysRules")]
  const list = (some: readonly string[], good: boolean) => <ul className="mt-2.5 space-y-2">{some.map((one) => <li key={one} className="flex gap-2.5 leading-snug">{good ? <Check className="mt-0.5 size-4.5 shrink-0 text-emerald-700 dark:text-emerald-400" strokeWidth={3} aria-hidden /> : <X className={cn("mt-0.5 size-4.5 shrink-0", GO)} strokeWidth={3} aria-hidden />}{one}</li>)}</ul>
  return (
    <section className={cn(BLOCK, "grid gap-5", goes.length > 0 && "@[40rem]:grid-cols-2")} data-testid="start-fates">
      {goes.length > 0 && <div data-testid="start-goes"><h2 className="text-lg font-bold">{t("goes")}</h2>{list(goes, false)}</div>}
      <div data-testid="start-stays"><h2 className="text-lg font-bold">{t("stays")}</h2>{list(stays, true)}</div>
    </section>
  )
}

function Begin({ work, check, fate, maySign }: { work: OpeningCheckWork; check: OpeningCheck; fate: Fate | null; maySign: boolean }) {
  const t = useTranslations("erpWork.opening.start")
  const { moment } = useDays()
  const wholeDay = useWholeDay()
  const [asks, setAsks] = useState<"start" | "trial" | "all" | null>(null)
  const [more, setMore] = useState(false)
  const { signature, trial } = check
  const signed = signature?.holds === true
  const chosen = !trial.total || fate !== null
  const erases = trial.total > 0 && fate === "erase"
  const point = (done: boolean, name: string, text: string, href: string, testId: string) => (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" data-testid={testId}>
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", done ? "bg-emerald-600 text-white" : "bg-primary/15")} aria-hidden>{done ? <Check className="size-4.5" strokeWidth={3} /> : <span className={cn("font-extrabold", GO)}>!</span>}</span>
      <span className="min-w-0"><b className="block leading-snug">{name}</b><span className="block text-sm leading-snug text-muted-foreground">{text}</span>{!done && <Link href={href} className={cn("text-sm font-semibold hover:underline", GO)} data-testid={`${testId}-go`}>{t("goThere")}</Link>}</span>
    </li>
  )
  const go = async () => {
    const done = asks === "start" ? await work.start(erases) : await work.erase(asks === "trial")
    if (done !== null) setAsks(null)
  }
  return (
    <section className={cn("space-y-4 rounded-2xl border p-5", signed ? "border-emerald-600/25 bg-emerald-600/10" : "bg-card shadow-xs")} data-testid="start-begin">
      <h2 className="text-center text-xl font-bold leading-tight">{t("from", { day: wholeDay(check.startsOn) })}</h2>
      <ul className="divide-y divide-border/70">
        {point(check.hasBalances || signed, t(check.hasBalances || signed ? "balances" : "balancesTodo"), check.hasBalances ? manat(check.total) : signed ? t("newFirm") : t("balancesNone"), homePage(check.legalEntityId), "start-balances")}
        {point(signed, t(signed ? "checked" : "checkedTodo"), signed ? `${signature!.signedBy}, ${moment(signature!.signedAt)}` : t(signature ? "checkedVoid" : "checkedNone"), checkPage(check.legalEntityId), "start-checked")}
      </ul>
      {!maySign ? <p className="font-semibold leading-snug" data-testid="start-chief">{t("chief")}</p> : asks ? (
        <div className="space-y-3 rounded-2xl bg-card p-4" role="alertdialog" aria-label={t("sure")} data-testid="start-sure">
          <p className="font-semibold leading-snug">{asks === "start" ? (erases ? t("sureErase", { count: trial.total }) : t("sureStart")) : asks === "trial" ? t("sureTrial", { count: trial.total }) : t("sureAll", { count: trial.total })}</p>
          <div className="flex flex-wrap gap-2"><Button className="min-h-12 flex-1" onClick={() => void go()} disabled={work.busy} data-testid="start-yes">{work.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(asks === "start" ? "yesStart" : "yesErase")}</Button><Button variant="outline" className="min-h-12 bg-card" onClick={() => setAsks(null)} disabled={work.busy} data-testid="start-no">{t("no")}</Button></div>
        </div>
      ) : (
        <>
          <Button className="min-h-13 w-full whitespace-normal text-base" disabled={!signed || !chosen} onClick={() => setAsks("start")} data-testid="start-press">{t(erases ? "eraseAndStart" : "start")}</Button>
          <p className="text-center text-sm leading-snug text-muted-foreground" data-testid="start-note">{t(!signed ? "needsSign" : !chosen ? "needsChoice" : "noWayBack")}</p>
          <div className="space-y-2 border-t border-border/70 pt-3">
            <button type="button" onClick={() => setMore((before) => !before)} aria-expanded={more} className={cn("inline-flex min-h-10 items-center gap-1 text-sm font-semibold", GO)} data-testid="start-more">{t("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></button>
            {more && <div className="grid gap-2" data-testid="start-erase">
              {trial.total > 0 && <Button variant="outline" className="h-auto min-h-11 whitespace-normal bg-card" onClick={() => setAsks("trial")} data-testid="erase-trial">{t("eraseTrial")}</Button>}
              {(trial.total > 0 || check.hasBalances) && <Button variant="outline" className="h-auto min-h-11 whitespace-normal bg-card" onClick={() => setAsks("all")} data-testid="erase-all">{t("eraseAll")}</Button>}
              {!trial.total && !check.hasBalances && <p className="text-sm text-muted-foreground">{t("nothingToErase")}</p>}
            </div>}
          </div>
        </>
      )}
    </section>
  )
}

/** The work has begun: what is done every day is one press away. */
function Working({ check }: { check: OpeningCheck }) {
  const t = useTranslations("erpWork.opening.start")
  const modules = useOrgModules()
  const { moment } = useDays()
  const wholeDay = useWholeDay()
  return (
    <section className={cn(BLOCK, "space-y-5")} data-testid="start-working">
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-7" strokeWidth={3} aria-hidden /></span>
        <div className="min-w-0 flex-1 basis-60"><h2 className="text-2xl font-extrabold leading-tight">{t("working", { day: wholeDay(check.startsOn) })}</h2>{check.startedAt && <p className="text-muted-foreground">{t("startedBy", { name: check.startedBy, moment: moment(check.startedAt) })}</p>}</div>
      </div>
      <div className="grid gap-3 @[44rem]:grid-cols-3">
        {modules.has("warehouse") && <Tile picture="receive" name={t("today.receipt")} text={t("today.receiptText")} href={`${DOCUMENT_PAGES.receipt}/new`} testId="work-receipt" />}
        {modules.has("warehouse") && <Tile picture="sale" name={t("today.sale")} text={t("today.saleText")} href={`${DOCUMENT_PAGES.sale}/new`} testId="work-sale" />}
        <Tile picture="bank" from="accounting" name={t("today.bank")} text={t("today.bankText")} href="/accounting/bank" testId="work-bank" />
      </div>
    </section>
  )
}

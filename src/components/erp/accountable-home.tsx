"use client"

/** «У кого деньги?» (ERP card 047i, rules D-12.1, D-12.2; the owner's drawing docs/mockups/erp-accountable): a card of each employee with our money, how long he has had it, and the one thing to do about it. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { giveAddress, newReportAddress, personAddress, reportAddress } from "@/components/erp/accountable-parts"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isBelow, type AccountableHome, type PersonMoney } from "@/lib/erp/accountable"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

type Answer = AccountableHome & { mayWrite: boolean }
/** Money that has waited this long is asked about. */
const LONG_DAYS = 10

export function AccountablePage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.accountable")
  const guide = useScreenGuide("accountable")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<Answer>(`/accountable${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const others = data?.known.filter((one) => !data.people.some((own) => own.id === one.id)) ?? []
  const nobody = data && !data.people.length
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="accountable-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="accountable" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="accountable-title">{!data || nobody ? t("name") : Number(data.held) > 0 ? t("title", { sum: manat(data.held) }) : t("titleOwed", { sum: manat(data.owed) })}</h1>
          <p className="text-muted-foreground">{t("means")}</p>
          <GuideButton guide={guide} />
        </div>
        {filter}
        {data?.mayWrite && !nobody && <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={giveAddress(organization)} data-testid="accountable-give">{t("give")}</Link></Button>}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="accountable-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <>
          {nobody ? <Nobody mayWrite={data.mayWrite} organization={organization} again={others.length > 0} /> : (
            <div className="grid gap-3 @[38rem]:grid-cols-2 @[64rem]:grid-cols-3" data-testid="accountable-cards">{data.people.map((one) => <Card key={one.id} person={one} organization={organization} mayWrite={data.mayWrite} />)}</div>
          )}
          {others.length > 0 && (
            <section className={cn(BLOCK, "flex flex-wrap items-center gap-x-5 gap-y-2.5")} data-testid="accountable-clear">
              <b className="font-bold">{t("clear")}</b>
              {others.slice(0, 24).map((one) => <Link key={one.id} href={personAddress(one.id, organization)} className="inline-flex min-h-10 items-center gap-2 rounded-full pr-2 hover:underline"><Badge name={one.name} round size="sm" />{one.name}</Link>)}
            </section>
          )}
        </>
      )}
    </div>
  )
}

function Card({ person, organization, mayWrite }: { person: PersonMoney; organization: string; mayWrite: boolean }) {
  const t = useTranslations("erpWork.accountable")
  const owed = isBelow(person.held), long = !owed && (person.last?.days ?? 0) >= LONG_DAYS
  const since = person.last ? t("since", { days: person.last.days }) : ""
  return (
    <article className={cn(BLOCK, "flex flex-col justify-between gap-4")} data-testid={`accountable-${person.id}`}>
      <Link href={personAddress(person.id, organization)} className="-m-1.5 flex items-center gap-3.5 rounded-xl p-1.5 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Badge name={person.name} round />
        <span className="min-w-0"><b className="block break-words text-lg font-bold leading-snug">{person.name}</b>
          <span className={cn("block break-words text-sm leading-snug", long ? cn("font-semibold", GO) : "text-muted-foreground")}>{owed ? t("ownMoney") : [since, person.last?.purpose].filter(Boolean).join(" · ")}</span></span>
      </Link>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="text-muted-foreground">{t(owed ? "weOwe" : "holds")}</span><b className={cn("text-3xl font-extrabold tabular-nums", owed && "text-red-700 dark:text-red-300")} data-testid={`accountable-held-${person.id}`}>{manat(person.held.replace("-", ""))}</b></p>
      {mayWrite && <Button asChild variant={person.draft ? "outline" : "default"} className="min-h-12 w-full text-base font-semibold"><Link href={person.draft ? reportAddress(person.draft) : owed ? giveAddress(organization, { person: person.id, sum: person.held.replace("-", "") }) : newReportAddress(person.id, organization)} data-testid={`accountable-act-${person.id}`}>{t(person.draft ? "finishReport" : owed ? "payHim" : "takeReport")}</Link></Button>}
    </article>
  )
}

/** Nobody has our money: what this page is for, in three steps of one trip. */
function Nobody({ mayWrite, organization, again }: { mayWrite: boolean; organization: string; again: boolean }) {
  const t = useTranslations("erpWork.accountable")
  return (
    <section className={cn(BLOCK, "grid gap-5 @[52rem]:grid-cols-2")} data-testid="accountable-nobody">
      <div className="flex flex-col items-start justify-center gap-3">
        <h2 className="text-xl font-extrabold leading-snug">{t(again ? "allClear" : "none")}</h2><p className="max-w-prose text-muted-foreground">{t("noneText")}</p>
        {mayWrite && <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={giveAddress(organization)} data-testid="accountable-give">{t("give")}</Link></Button>}
      </div>
      <ol className="grid gap-2 rounded-2xl bg-muted/50 p-4" aria-label={t("example.name")}>
        {([["accountable", "given"], ["spent-fuel", "spent"], ["cash", "back"]] as const).map(([picture, step]) => <li key={step} className="flex items-center gap-3.5"><Picture name={picture} from="accounting" size="sm" /><span className="min-w-0 flex-1 leading-snug">{t(`example.${step}`)}</span><b className="whitespace-nowrap tabular-nums">{t(`example.${step}Sum`)}</b></li>)}
      </ol>
    </section>
  )
}

"use client"

/** One employee (ERP card 047i, rule D-12.1; the owner's drawing docs/mockups/erp-accountable): how much of our money is with him, and everything that was given, spent and brought back — the latest first. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { accountableAddress, giveAddress, newReportAddress, reportAddress } from "@/components/erp/accountable-parts"
import { BackTo } from "@/components/erp/asset-parts"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isBelow, isNothing, type PersonStory, type StoryRow } from "@/lib/erp/accountable"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

const DRAWING: Record<StoryRow["kind"], string> = { given: "accounting/accountable", report: "accounting/spent-other", back: "accounting/cash", entry: "warehouse/manual" }

export function AccountablePersonPage({ id, filter }: { id: string; filter?: ReactNode }) {
  const t = useTranslations("erpWork.accountable")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<{ person: PersonStory; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const { day } = useDays(data?.person.today)
  useEffect(() => {
    let live = true
    erpRequest<{ person: PersonStory; mayWrite: boolean }>(`/accountable/people/${encodeURIComponent(id)}${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, organization, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={accountableAddress(organization)}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const { person, mayWrite } = data, owed = isBelow(person.held), none = isNothing(person.held)
  const main = person.draft ? { href: reportAddress(person.draft), text: t("finishReport") } : owed ? { href: giveAddress(organization, { person: id, sum: person.held.replace("-", "") }), text: t("payHim") } : none ? { href: giveAddress(organization, { person: id }), text: t("give") } : { href: newReportAddress(id, organization), text: t("takeReport") }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="accountable-person-page">
      <div className="flex flex-wrap items-center justify-between gap-3"><BackTo href={accountableAddress(organization)}>{t("name")}</BackTo>{filter}</div>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-3")}>
        <Badge name={person.name} round />
        <div className="min-w-0 flex-1 basis-60"><h1 className="break-words text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="person-title">{person.name}</h1>
          <p className={cn("text-lg", owed ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")} data-testid="person-held">{none ? t("holdsNothing") : t(owed ? "weOweSum" : "holdsSum", { sum: manat(person.held.replace("-", "")) })}</p></div>
        {mayWrite && <div className="flex flex-wrap gap-2.5 max-sm:w-full">
          {!none && !owed && <Button asChild variant="outline" className="min-h-12 px-5 text-base max-sm:grow"><Link href={giveAddress(organization, { person: id, back: "1" })} data-testid="person-back">{t("backIt")}</Link></Button>}
          {!none && <Button asChild variant="outline" className="min-h-12 px-5 text-base max-sm:grow"><Link href={owed ? newReportAddress(id, organization) : giveAddress(organization, { person: id })} data-testid="person-more">{t(owed ? "takeReport" : "giveMore")}</Link></Button>}
          <Button asChild className="min-h-12 px-6 text-base font-semibold max-sm:w-full"><Link href={main.href} data-testid="person-main">{main.text}</Link></Button>
        </div>}
      </section>
      <div className="grid grid-cols-3 gap-3">{(["given", "spent", "back"] as const).map((one) => <div key={one} className={cn(BLOCK, "max-sm:p-3")} data-testid={`total-${one}`}><span className="block text-muted-foreground max-sm:text-sm">{t(`totals.${one}`)}</span><b className="block break-words text-xl font-extrabold tabular-nums sm:text-2xl">{manat(person[one])}</b></div>)}</div>
      <section className={BLOCK} data-testid="person-story">
        <h2 className="mb-2 text-xl font-extrabold leading-snug">{t("story")}</h2>
        {!person.rows.length ? <p className="text-muted-foreground">{t("nothingYet")}</p> : (
          <ul className="divide-y">{person.rows.map((row) => {
            const from = row.document === "bank_in" || row.document === "bank_out"
            return (
              <li key={row.id}><Link href={row.document === "expense_report" ? reportAddress(row.id) : `${BOOK_PAGES[row.document]}/${row.id}`} className="-mx-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-xl px-2 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`story-${row.id}`}>
                <Picture name={DRAWING[row.kind]} size="sm" />
                <span className="min-w-0 flex-1 basis-40"><b className="block font-bold leading-snug">{t(`did.${row.kind === "given" || row.kind === "back" ? `${row.kind}${from ? "Bank" : ""}` : row.kind}` as never)}{row.state === "draft" && <> <Tag tone="hot">{t("states.draft")}</Tag></>}</b><span className="block break-words text-sm text-muted-foreground">{[day(row.date), row.note].filter(Boolean).join(" · ")}</span></span>
                <span className="ml-auto text-right"><b className={cn("block whitespace-nowrap text-lg font-bold tabular-nums", row.held === null && "text-muted-foreground")}>{row.plus ? "+" : "−"}{manat(row.amount)}</b>{row.held !== null && <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{t(isBelow(row.held) ? "thenOwed" : "thenHeld", { sum: manat(row.held.replace("-", "")) })}</span>}</span>
              </Link></li>
            )
          })}</ul>
        )}
      </section>
    </div>
  )
}

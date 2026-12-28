"use client"

/** What both looks of «Закрытие месяца» take (ERP card 044): the refusal, how far the closing has come, the documents that were refused. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ErpError, useErpProblem } from "@/components/erp/request"
import { useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { BOOK_PAGES, ofAccounting } from "@/lib/erp/documents"
import type { MonthProblem } from "@/lib/erp/month-close-store"

export const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="month-failed">{text}</p> : null)
export function Bar({ done, total }: { done: number; total: number }) {
  return <span className="mt-2.5 block h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${total ? Math.max(4, Math.min(100, (done / total) * 100)) : 4}%` }} /></span>
}

/** The documents the books refused, each with the reason and the way to it; a group or a product of the workshop has no document, and is said by its name. */
export function Problems({ problems, now }: { problems: readonly MonthProblem[]; now: string }) {
  const t = useTranslations("erpWork.monthClose")
  const kinds = useTranslations("erpDocuments.kinds")
  const problemText = useErpProblem()
  const modules = useOrgModules()
  const { day } = useDays(now.slice(0, 10), true)
  return (
    <ul className="mt-3 grid gap-2" data-testid="month-problems">{problems.map((one) => (
      <li key={`${one.code}|${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl bg-card px-3.5 py-2.5">
        <div className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{one.number ? t("problem", { kind: kinds(one.kind), number: one.number, day: day(one.date) }) : one.name || t("general")}</b><span className="block text-sm leading-snug text-muted-foreground">{t.has(`reasons.${one.code}` as never) ? t(`reasons.${one.code}` as never) : problemText(new ErpError(one.code, 409))}</span></div>
        {one.number && (modules.has("warehouse") || ofAccounting(one.kind)) && <Button asChild variant="outline" className="min-h-10 bg-card"><Link href={`${BOOK_PAGES[one.kind]}/${one.id}`}>{t("open")}</Link></Button>}
      </li>
    ))}</ul>
  )
}

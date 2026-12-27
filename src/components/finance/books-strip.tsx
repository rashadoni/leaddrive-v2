"use client"

/**
 * «Bunu Mühasibatda aparırlar»: what «Finance» does not do because «Бухгалтерия» does (owner 2026-12-27: «разведи „Финансы“
 * с „Бухгалтерией“»), in one line with the way there. A person the accounting is closed to is told whose work it is.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowUpRight } from "lucide-react"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

/** Whether this person opens the accounting: a link into it is drawn only then. */
export const useBooksOpen = (): boolean => useOrgModules().has("accounting")

export function BooksStrip({ title, text, act, href, testId }: { title: string; text: string; act: string; href: string; testId: string }) {
  const t = useTranslations("financeBooks")
  const open = useBooksOpen()
  return (
    <section className={cn(PANEL, "flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 @[760px]:px-5")} data-testid={testId}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/modules/accounting.svg" alt="" className="h-10 w-10 shrink-0" />
      <div className="min-w-0 flex-[1_1_240px]"><b className="block text-[15.5px] font-semibold leading-snug">{title}</b><span className="block text-[14.5px] leading-snug text-muted-foreground">{text}</span></div>
      {open
        ? <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[480px]:w-full"><Link href={href} data-testid={`${testId}-go`}>{act}<ArrowUpRight aria-hidden /></Link></Button>
        : <span className="text-[14px] font-medium text-muted-foreground" data-testid={`${testId}-closed`}>{t("accountant")}</span>}
    </section>
  )
}

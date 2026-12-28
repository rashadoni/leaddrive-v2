"use client"

/**
 * The «Finance» panel (owner 2026-12-27, docs/mockups/finance-bank — «Давай, строй»). The module opens on it: how much there
 * is and what will be left, what waits for a person today — a row a kind, a button a row — the money by month with what it
 * went on, and the sections. The former «Overview» is its lower half; every figure of it opens the payments it is made of.
 */
import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { CircleHelp, Download } from "lucide-react"
import { DidYouKnow } from "@/components/did-you-know"
import { HelpButton } from "@/components/help/help-button"
import { PANEL } from "@/components/invoices/board/kit"
import { SetupHelperInvite } from "@/components/setup-helper/setup-helper-invite"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { Button } from "@/components/ui/button"
import { useLocale } from "next-intl"
import { sumText } from "@/components/invoices/board/kit"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { useFinanceAccess, useFinancePanel } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import type { FinancePanel as PanelData } from "@/lib/finance/panel-types"
import { BooksStrip } from "../books-strip"
import { FirstMoney } from "./first-money"
import { MoneyMonths } from "./money-months"
import { MoneyToday } from "./money-today"
import { PanelTodo } from "./panel-todo"
import { PanelWall } from "./panel-wall"

export function FinancePanel() {
  const t = useTranslations("finance.panel")
  const nav = useTranslations("nav")
  const router = useRouter()
  const { canWrite, canDelete } = useFinanceAccess()
  const [currency, setCurrency] = useState<string | null>(null)
  const [year, setYear] = useState<number | null>(null)
  const [guide, setGuide] = useState(false)
  const { data, isError, refetch } = useFinancePanel(currency)
  useAutoTour("finance")

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="finance-panel">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight @max-[620px]:basis-full">{nav("finance")}<TourReplayButton tourId="finance" /><HelpButton slug="finance-overview" variant="label" /></h1>
        {data && !data.empty && <>
          <Button variant="ghost" className="h-11 !rounded-xl text-[15px] max-[420px]:px-1.5" aria-expanded={guide} data-testid="panel-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
          <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={`/api/finance/dashboard/export?year=${year ?? data.today.slice(0, 4)}`} download data-testid="panel-excel"><Download aria-hidden />Excel</a></Button>
        </>}
      </header>
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="panel-guide-text">
          {["money", "today", "months"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
        </section>
      )}
      <DidYouKnow page="finance" />
      <SetupHelperInvite home="finance" />

      {isError && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("loadFailed")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>}
      {!data && !isError && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-72 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-80 animate-pulse rounded-[22px] bg-muted" /></div>}
      {data && (data.empty ? <FirstMoney canWrite={canWrite} /> : <>
        <MoneyToday data={data} canWrite={canWrite} onCurrency={setCurrency} />
        <PanelTodo todo={data.todo} canWrite={canWrite} director={canDelete} />
        <InBooks books={data.books} />
        <MoneyMonths year={year} currency={currency ?? data.currency} onYear={setYear} onOpen={(query) => router.push(`/finance/bank?${query}`)} />
        <PanelWall data={data} />
      </>)}
    </div>
  )
}

/** What the accounting has that is in no figure above: the bank's lines to be answered there and the debts by delivery notes. */
function InBooks({ books }: { books: PanelData["books"] }) {
  const t = useTranslations("financeBooks")
  const locale = useLocale()
  if (!books || (books.waiting === 0 && books.owe.count === 0 && books.owed.count === 0)) return null
  const sum = (amount: number) => sumText(amount, "AZN", locale)
  const debts = books.owe.count + books.owed.count > 0
  const text = [
    books.waiting > 0 && t("panel.waits", { count: books.waiting }), books.owe.count > 0 && t("panel.owe", { sum: sum(books.owe.amount) }),
    books.owed.count > 0 && t("panel.owed", { sum: sum(books.owed.amount) }), debts && t("panel.apart"),
  ].filter(Boolean).join(" ")
  return <BooksStrip testId="panel-books" title={t("panel.title")} text={text} act={t(books.waiting > 0 ? "bank.act" : "panel.act")} href={books.waiting > 0 ? BOOKS_PLACES.statement : BOOKS_PLACES.debts} />
}

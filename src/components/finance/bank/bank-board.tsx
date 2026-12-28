"use client"

/**
 * «Bank» (owner 2026-12-27, docs/mockups/finance-bank — «Давай, строй»): the company's own money on one screen. The
 * statement goes in; what the CRM found is confirmed at one press; the rest is asked one question at a time; every payment
 * that came or went — of the bank and of the cash desk — is one list. The former «Payments» lives here.
 *
 * The open view and what is picked stand in the address, so a figure of the panel opens exactly its payments and «Back»
 * returns to it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, CircleHelp, Upload } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { usePageJob } from "@/lib/client/page-job"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { useBank, useExpenses, useFinanceAccess } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { BooksStrip, useBooksOpen } from "../books-strip"
import { BankEnvelopeAsks } from "../funds/asks"
import { AccountsView } from "./accounts-view"
import { BankHero, type HeroMode } from "./bank-hero"
import { useBankWords } from "./kit"
import { BankExpenses } from "./expenses"
import { MoneyFeed } from "./money-feed"
import { Questions } from "./questions"

const VIEWS = ["questions", "money", "expenses", "accounts"] as const
type View = (typeof VIEWS)[number]

export function BankBoard() {
  const words = useBankWords()
  const { t } = words
  const books = useTranslations("financeBooks")
  const params = useSearchParams()
  const { canWrite, canDelete } = useFinanceAccess()
  const { data, isError, refetch, dataUpdatedAt } = useBank("todo", null)
  const booksOpen = useBooksOpen()
  // Every account is kept in the accounting: its statement is uploaded and answered there, and nothing is asked here.
  const there = !!data && data.accounts.length > 0 && data.accounts.every((account) => account.inBooks)
  const [mode, setMode] = useState<HeroMode>(null)
  const [guide, setGuide] = useState(false)
  /** Lines the CRM is sure of and the person is not: they are asked about like the others. */
  const [doubted, setDoubted] = useState<ReadonlySet<string>>(new Set())
  const [question, setQuestion] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)
  /** Expenses worth a look that nobody has answered (docs/mockups/owner-money). */
  const toLook = useExpenses().data?.findings.filter((one) => !one.answer).length ?? 0

  const asked = params?.get("view")
  const go = useCallback((next: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value); else query.delete(key)
    window.history.pushState(null, "", `/finance/bank${query.size > 0 ? `?${query}` : ""}`)
  }, [])

  const upload = useCallback((account: string | null = null) => { setMode({ kind: "upload", account }); top.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }) }, [])
  usePageJob("bank-statement", canWrite && !!data && !there, () => upload())

  const sure = (data?.lines ?? []).filter((line) => line.sure && !doubted.has(line.id))
  const asks = (data?.lines ?? []).filter((line) => !line.sure || doubted.has(line.id))
  // Where the screen opens is decided once: answering the last question does not throw the person into another view.
  const [first, setFirst] = useState<View | null>(null)
  if (data && first === null) setFirst(asks.length > 0 ? "questions" : "money")
  const views = VIEWS.filter((one) => one !== "questions" || !there)
  const view: View = views.find((one) => one === asked) ?? (there ? "money" : first ?? "money")

  // «Check» on the panel opens what is to be confirmed.
  const check = params?.get("check") === "1"
  const [checked, setChecked] = useState(false)
  if (check && data && canWrite && !checked) { setChecked(true); if (sure.length > 0) setMode({ kind: "pick" }) }
  useEffect(() => {
    if (!check || !checked) return
    const query = new URLSearchParams(window.location.search)
    query.delete("check")
    window.history.replaceState(null, "", `/finance/bank${query.size > 0 ? `?${query}` : ""}`)
  }, [check, checked])

  const answer = (lineId: string) => {
    if (sure.some((line) => line.id === lineId)) { setMode({ kind: "pick" }); top.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }) }
    else { setQuestion(lineId); go({ view: "questions" }) }
  }

  return (
    <div ref={top} className="grid scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="bank-board">
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="h-11 !rounded-xl px-3 text-[15px]"><Link href="/finance" data-testid="bank-back"><ArrowLeft aria-hidden />{t("back")}</Link></Button>
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight">{t("title")}<HelpButton slug="finance-bank" variant="label" /></h1>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px] max-[420px]:px-1.5" aria-expanded={guide} data-testid="bank-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
        {there && booksOpen && <Button asChild data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px] max-[480px]:flex-1"><Link href={BOOKS_PLACES.statement} data-testid="bank-upload-there"><Upload aria-hidden />{t("upload")}</Link></Button>}
        {canWrite && data && data.accounts.length > 0 && !there && <Button data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px] max-[480px]:flex-1" data-testid="bank-upload" onClick={() => upload()}><Upload aria-hidden />{t("upload")}</Button>}
      </header>
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="bank-guide-text">
          {["upload", "finds", "confirm"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
        </section>
      )}

      {isError && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>}
      {!data && !isError && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-64 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>}

      {data && <>
        <BankHero data={data} sure={sure} asks={asks.length} mode={mode} canWrite={canWrite} onMode={setMode} onAnswer={() => go({ view: "questions" })}
          there={there || (sure.length + asks.length === 0 && (data.books?.waiting ?? 0) > 0)} booksOpen={booksOpen} onDoubt={(ids) => setDoubted((now) => new Set([...now, ...ids]))} onAccount={(id) => go({ view: "money", account: id, currency: null, category: null, side: null, period: null })} />
        {data.books && data.books.waiting > 0 && sure.length + asks.length > 0 && <BooksStrip testId="bank-books" title={books("bank.title")} text={books("bank.waits", { count: data.books.waiting })} act={books("bank.act")} href={BOOKS_PLACES.statement} />}
        <BankEnvelopeAsks stamp={dataUpdatedAt} canWrite={canWrite} />
        <div role="tablist" aria-label={t("title")} className="inline-flex gap-1 justify-self-start rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:grid max-[640px]:w-full max-[640px]:grid-cols-2 dark:bg-muted">
          {views.map((id) => (
            <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`view-${id}`} aria-selected={view === id} onClick={() => go({ view: id, ...(id === "money" ? {} : { account: null, currency: null, category: null, side: null, period: null }) })}
              className={cn("min-h-10 flex-auto rounded-[10px] px-3 text-[14.5px] font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-[420px]:px-1 max-[420px]:text-[13px] max-[420px]:tracking-tight sm:px-4", view === id ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}
            >{t(`view.${id}`)}{id === "questions" && asks.length > 0 && <b className="ml-1.5 inline-grid min-h-[21px] min-w-[21px] place-items-center rounded-full bg-[#c8460b] px-1.5 text-[12.5px] text-white" data-testid="asks-count">{asks.length}</b>}{id === "expenses" && toLook > 0 && <b className="ml-1.5 inline-grid min-h-[21px] min-w-[21px] place-items-center rounded-full bg-[#c8460b] px-1.5 text-[12.5px] text-white" data-testid="look-count">{toLook}</b>}</button>
          ))}
        </div>
        {view === "questions" ? <Questions lines={asks} found={sure.length} accounts={data.accounts} canWrite={canWrite} at={question} onAt={setQuestion} onMoney={() => go({ view: "money" })} />
          : view === "expenses" ? <BankExpenses />
          : view === "accounts" ? <AccountsView data={data} canWrite={canWrite} canDelete={canDelete} onUpload={upload} onAccount={(id) => go({ view: "money", account: id, period: null })} />
          : <MoneyFeed canWrite={canWrite} canDelete={canDelete} go={go} onAnswer={answer} />}
      </>}
    </div>
  )
}

"use client"

/**
 * «Кассовая книга» (ERP card 037; rules D-39, D-40): it writes itself from the documents of the cash desk — a sheet for each day that has one.
 * The sheet on the screen is the sheet of the PDF; the PDF puts two copies of every day side by side.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { LedgerPage, OrganizationSelect, Refused } from "@/components/erp/ledger-parts"
import { thisMonth } from "@/components/erp/ledger-state"
import { PrintLanguageSwitch, usePrintLanguage } from "@/components/erp/print-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK, Picture, Pill, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { cashSheet, type CashBook, type CashBookDay } from "@/lib/erp/cash-book"
import type { LedgerPeriod } from "@/lib/erp/ledger-reports-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { PrintLanguage } from "@/lib/erp/sum-words"
import { cn } from "@/lib/utils"

export const CASH_BOOK_PAGE = "/accounting/cash/book"
interface Answer { book: CashBook; today: string; organizations: { id: string; name: string }[] }

function useCashBook(asked: string) {
  const problemText = useErpProblem()
  const [period, setPeriod] = useState<LedgerPeriod | null>(null)
  const [chosen, setOrganization] = useState<string | null>(null)
  const organization = chosen ?? asked
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const query = new URLSearchParams({ ...(period ?? {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString()
  useEffect(() => {
    let live = true
    erpRequest<Answer>(`/cash-book${query ? `?${query}` : ""}`).then((read) => { if (live) { setAnswer(read); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, query])
  return { answer, failed, period, setPeriod, organization: answer?.book.legalEntityId ?? organization, setOrganization }
}
type Work = ReturnType<typeof useCashBook>

/** «Сегодня · Этот месяц · Другой период», the sheet of a day, the days one after another. */
function BookOfDays({ work }: { work: Work }) {
  const t = useTranslations("erpWork.cashBook")
  const { answer, failed, setPeriod } = work
  const [language] = usePrintLanguage()
  const { day } = useDays(answer?.today)
  const [other, setOther] = useState<LedgerPeriod | null>(null)
  const [at, setAt] = useState<string | null>(null)
  const pick = useCallback((next: LedgerPeriod) => { setOther(null); setAt(null); setPeriod(next) }, [setPeriod])
  if (!answer) return failed ? <Refused text={failed} /> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>
  const { book, today } = answer
  const month = thisMonth(today)
  const is = (one: LedgerPeriod) => other === null && book.period.from === one.from && book.period.to === one.to
  const [ofToday, ofMonth] = [{ from: today, to: today }, { from: month.from, to: today }]
  const index = Math.max(0, at === null ? book.days.length - 1 : book.days.findIndex((one) => one.day === at))
  const shown: CashBookDay | undefined = book.days[index]
  const wrong = other !== null && (!other.from || !other.to || other.from > other.to)
  const field = (part: "from" | "to") => <label className="grid gap-1 text-sm font-medium">{t(part)}<input type="date" value={other?.[part] ?? ""} onChange={(event) => setOther((before) => before && { ...before, [part]: event.target.value })} data-testid={`book-${part}`} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("period")}>
        <Pill on={is(ofToday)} onPress={() => pick(ofToday)} testId="book-today">{t("today")}</Pill>
        <Pill on={is(ofMonth)} onPress={() => pick(ofMonth)} testId="book-month">{t("month")}</Pill>
        <Pill on={other !== null || !is(ofToday) && !is(ofMonth)} onPress={() => setOther(other ? null : book.period)} testId="book-other">{t("other")}</Pill>
        <OrganizationSelect organizations={answer.organizations} value={work.organization} onPick={(id) => { setAt(null); work.setOrganization(id) }} every={false} />
      </div>
      {other && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (!wrong) pick(other) }}>{field("from")}{field("to")}<Button type="submit" className="min-h-11" disabled={wrong} data-testid="book-show">{t("show")}</Button></form>}
      {failed && <Refused text={failed} />}
      {!shown ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl bg-muted/60 px-4 py-10 text-center" data-testid="book-empty"><Picture name="cash" from="accounting" /><b className="text-lg leading-tight">{t("empty")}</b><span className="max-w-sm text-muted-foreground">{t("emptyText")}</span></div>
      ) : (
        <>
          <CashPaper book={book} day={shown} language={language} />
          {book.days.length > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2" data-testid="book-days">
              <Button variant="outline" className="min-h-10" disabled={index === 0} onClick={() => setAt(book.days[index - 1].day)} data-testid="book-before"><ChevronLeft className="size-4" aria-hidden /> {t("before")}</Button>
              <span className="text-center text-sm font-semibold max-sm:order-first max-sm:basis-full" aria-live="polite">{t("sheet", { day: day(shown.day), n: index + 1, all: book.days.length })}</span>
              <Button variant="outline" className="min-h-10" disabled={index === book.days.length - 1} onClick={() => setAt(book.days[index + 1].day)} data-testid="book-after">{t("after")} <ChevronRight className="size-4" aria-hidden /></Button>
            </div>
          )}
          <Button asChild className="mt-auto min-h-12 w-full text-base font-semibold"><a href={`/api/v1/accounting/cash-book/export?${new URLSearchParams({ ...book.period, lang: language, [ORGANIZATION_PARAM]: book.legalEntityId })}`} target="_blank" rel="noopener" data-testid="book-pdf">{t("pdf")}</a></Button>
        </>
      )}
    </div>
  )
}

/** The sheet of a day as it is printed: black on white in the dark theme too. */
export function CashPaper({ book, day, language }: { book: CashBook; day: CashBookDay; language: PrintLanguage }) {
  const sheet = cashSheet(book, day, language)
  const RIGHT = [false, false, false, true, true]
  // On a phone the account stands under the words, and the headings are said short.
  const short = (name: string, index: number) => (index === 0 ? "№" : name.split(",")[0])
  return (
    <article lang={language} className="@container rounded-lg border bg-white p-4 text-[#1c1a18] shadow-md sm:p-5" data-testid="cash-paper" data-day={day.day}>
      <p className="text-center text-xs text-[#6b655e]">{sheet.organization}</p>
      <h3 className="mb-3 text-center text-lg font-bold leading-tight">{sheet.title}</h3>
      <table className="w-full table-fixed border-collapse text-sm @max-[30rem]:text-xs">
        <colgroup><col className="w-[12%] @[30rem]:w-[13%]" /><col /><col className="w-[17%] @max-[30rem]:hidden" /><col className="w-[25%] @[30rem]:w-[18%]" /><col className="w-[25%] @[30rem]:w-[18%]" /></colgroup>
        <thead><tr className="border-b border-[#cfc9c1] align-bottom text-[0.7rem] leading-tight">{sheet.columns.map((name, index) => <th key={name} className={cn("break-words px-1 pb-1.5 font-semibold", RIGHT[index] ? "text-right" : "text-left", index === 2 && "@max-[30rem]:hidden")}><span className="@max-[30rem]:hidden">{name}</span><span className="@[30rem]:hidden" aria-hidden>{short(name, index)}</span></th>)}</tr></thead>
        <tbody>
          {sheet.rows.map((row, line) => (
            <tr key={line} className={cn("border-b border-[#e4dfd8] align-top", row.bold && "font-bold")}>{row.cells.map((cell, index) => <td key={index} className={cn("break-words px-1 py-1.5 leading-snug", RIGHT[index] && "whitespace-nowrap text-right tabular-nums", index === 2 && "@max-[30rem]:hidden")}>{cell}{index === 1 && row.cells[2] && <span className="block text-[#6b655e] @[30rem]:hidden" aria-hidden>{row.cells[2]}</span>}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs leading-snug text-[#6b655e]">{sheet.checked}</p>
      <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-[#6b655e]">{[sheet.cashier, sheet.accountant].map((one) => <span key={one.word}>{one.word} ____________ {one.name}</span>)}</p>
    </article>
  )
}

/** The book beside other papers. */
export function CashBookCard({ side }: { side?: ReactNode }) {
  const t = useTranslations("erpWork.cashBook")
  const work = useCashBook("")
  return (
    <section className={cn(BLOCK, "flex flex-col gap-4")} data-testid="cash-book-card">
      <div className="flex flex-wrap items-center gap-4"><Picture name="cash" from="accounting" size="lg" /><div className="min-w-0 flex-1 basis-52"><h2 className="text-xl font-extrabold leading-tight">{t("title")}</h2><p className="text-muted-foreground">{t("text")}</p></div>{side}</div>
      <BookOfDays work={work} />
    </section>
  )
}
/** The page the button of the cash journal opens. */
export function CashBookPage() {
  const t = useTranslations("erpWork.cashBook")
  const params = useSearchParams()
  const work = useCashBook(params.get(ORGANIZATION_PARAM) ?? "")
  return (
    <LedgerPage picture="cash" from="accounting" title={t("title")} text={t("text")} guide="cashBook" back={{ href: "/accounting/cash", label: t("back") }} side={<PrintLanguageSwitch />} testId="cash-book">
      <section className={cn(BLOCK, "mx-auto flex w-full max-w-4xl flex-col")}><BookOfDays work={work} /></section>
    </LedgerPage>
  )
}

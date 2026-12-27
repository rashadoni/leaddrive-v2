"use client"

/**
 * «Bank», the view «Xərclərə nəzər» (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): expenses of the last year worth a
 * look. The program points at them, the person answers, and the answer is remembered; nothing is paid, cancelled or
 * asked back from here.
 */
import { useLocale, useTranslations } from "next-intl"
import { Copy, Repeat, RotateCcw, TrendingUp, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { useAnswerExpense, useExpenses, useFinanceAccess } from "@/lib/finance/hooks"
import type { ExpenseKind } from "@/lib/finance/bank-statement/expenses"
import type { ExpenseAnswerWord, ExpensePage } from "@/lib/finance/bank-statement/expenses-store"
import { dayText, sumText } from "@/lib/finance/forecast/letter-text"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

type Finding = ExpensePage["findings"][number]
const PICTURE: Record<ExpenseKind, LucideIcon> = { double: Copy, dearer: TrendingUp, monthly: Repeat }

/** Sums of different currencies are never added: «1 240 ₼ · 89 $». */
function perCurrency(rows: readonly { amount: number; currency: string }[], locale: string): string | null {
  const sums = new Map<string, number>()
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0) + row.amount)
  return sums.size === 0 ? null : [...sums].map(([currency, amount]) => sumText(amount, currency, locale)).join(" · ")
}

export function BankExpenses() {
  const t = useTranslations("bankExpenses")
  const locale = useLocale()
  const { data, isError, refetch } = useExpenses()

  if (isError) return <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>
  if (!data) return <div role="status" aria-label={t("loading")} className="h-72 animate-pulse rounded-3xl bg-muted" />
  if (!data.read) return <section className={cn(PANEL, "p-6 text-muted-foreground")} data-testid="expenses-no-bank">{t("noBank")}</section>

  const open = data.findings.filter((one) => !one.answer)
  const answered = data.findings.filter((one) => one.answer)
  const back = data.findings.filter((one) => one.kind === "double" && one.answer === "act")
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="bank-expenses">
      <section className={cn(PANEL, "grid items-center gap-5 p-5 @[760px]:p-7 @[860px]:grid-cols-[minmax(0,1fr)_auto] @[860px]:gap-8")}>
        <div className="grid gap-1.5">
          <p className="text-muted-foreground">{t("hero.over")}</p>
          <strong className="text-2xl font-bold leading-[1.15] tracking-tight [text-wrap:balance] @[760px]:text-[28px]" data-testid="expenses-headline">{open.length > 0 ? t("hero.look", { count: open.length }) : answered.length > 0 ? t("hero.done") : t("hero.clean")}</strong>
          <p className="max-w-[62ch] text-muted-foreground">{t("hero.yours")}</p>
        </div>
        <dl className="flex flex-wrap gap-x-7 gap-y-3 border-t border-border pt-3.5 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0">
          <div><dt className="text-sm text-muted-foreground">{t("hero.monthly")}</dt><dd className="text-xl font-bold tracking-tight tabular-nums @[760px]:text-[25px]" data-testid="expenses-monthly">{perCurrency(data.regular, locale) ?? t("hero.none")}</dd><dd className="text-[13px] text-muted-foreground">{t("hero.payments", { count: data.regular.length })}</dd></div>
          {back.length > 0 && <div><dt className="text-sm text-muted-foreground">{t("hero.back")}</dt><dd className="text-xl font-bold tracking-tight tabular-nums @[760px]:text-[25px]" data-testid="expenses-back">{perCurrency(back, locale)}</dd><dd className="text-[13px] text-muted-foreground">{t("hero.asked", { count: back.length })}</dd></div>}
        </dl>
      </section>

      {open.length > 0 && <div className="grid items-stretch gap-4 @[720px]:grid-cols-2 @[1120px]:grid-cols-3">{open.map((one) => <FindingCard key={one.key} finding={one} />)}</div>}

      {data.regular.length > 0 && (
        <section className={cn(PANEL, "overflow-hidden")} data-testid="expenses-regular">
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pb-2 pt-5 @[760px]:px-6"><h3 className="text-lg font-bold tracking-tight">{t("regular.title")}</h3><span className="text-sm text-muted-foreground">{t("regular.found")}</span></header>
          <ul>{data.regular.map((one) => (
            <li key={one.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-t px-4 py-3 @[760px]:grid-cols-[minmax(0,1fr)_220px_130px] @[760px]:px-6">
              <p className="min-w-0"><b className="block break-words font-semibold">{one.name}</b>{one.purpose && <span className="block break-words text-sm text-muted-foreground">{one.purpose}</span>}</p>
              <p className="text-sm text-muted-foreground @max-[760px]:col-start-1 @max-[760px]:row-start-2">{t("regular.when", { day: one.dayOfMonth, months: one.months })}</p>
              <b className="whitespace-nowrap text-right font-semibold tabular-nums @max-[760px]:row-span-2 @max-[760px]:row-start-1 @max-[760px]:[grid-column:2]">{sumText(one.amount, one.currency, locale)}</b>
            </li>
          ))}</ul>
        </section>
      )}

      {answered.length > 0 && (
        <section className={cn(PANEL, "overflow-hidden")} data-testid="expenses-answered">
          <h3 className="px-4 pb-2 pt-5 text-lg font-bold tracking-tight @[760px]:px-6">{t("answered.title")}</h3>
          <ul>{answered.map((one) => <AnsweredRow key={one.key} finding={one} />)}</ul>
        </section>
      )}
    </div>
  )
}

function useAnswer() {
  const t = useTranslations("bankExpenses")
  const answer = useAnswerExpense()
  return { busy: answer.isPending, say: (key: string, word: ExpenseAnswerWord | null) => answer.mutate({ key, answer: word }, { onError: () => toast.error(t("notSaved")) }) }
}

function FindingCard({ finding }: { finding: Finding }) {
  const t = useTranslations("bankExpenses")
  const locale = useLocale()
  const { canWrite } = useFinanceAccess()
  const { busy, say } = useAnswer()
  const Icon = PICTURE[finding.kind]
  const money = (amount: number) => sumText(amount, finding.currency, locale)
  const [first, last] = [finding.lines[0], finding.lines[finding.lines.length - 1]]
  const text = finding.kind === "double" ? (first.on === last.on ? t("double.sameDay", { day: dayText(first.on, locale) }) : t("double.days", { from: dayText(first.on, locale), to: dayText(last.on, locale) }))
    : finding.kind === "dearer" ? t("dearer.text", { months: finding.months!, was: money(finding.was!), now: money(finding.now!), percent: finding.percent!, year: money(finding.amount * 12) })
      : t("monthly.text", { months: finding.months!, total: money(finding.total!) })
  return (
    <article className={cn(PANEL, "flex flex-col gap-3 p-5")} data-testid="expense" data-kind={finding.kind}>
      <header className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] bg-[#fff1e6] text-[#b23c05] dark:bg-white/10 dark:text-[#ffb98f]"><Icon aria-hidden className="h-5 w-5" /></span>
        <div className="min-w-0"><h3 className="font-semibold leading-snug">{t(`${finding.kind}.title`)}</h3><p className="break-words text-sm text-muted-foreground">{finding.name}</p></div>
      </header>
      <strong className="text-[26px] font-bold leading-none tracking-tight tabular-nums">{t(`${finding.kind}.sum`, { sum: money(finding.amount) })}</strong>
      <p className="text-[15px] text-muted-foreground">{text}</p>
      <ul className="rounded-[14px] bg-muted/60 px-3.5 py-1 text-sm">{finding.lines.map((line) => (
        <li key={line.id} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-2 last:border-0"><span className="min-w-0"><b className="block font-semibold">{formatDate(new Date(`${line.on}T00:00:00.000Z`), locale, { timeZone: "UTC" })}</b>{line.purpose && <span className="block break-words text-muted-foreground">{line.purpose}</span>}</span><span className="whitespace-nowrap font-semibold tabular-nums">−{money(line.amount)}</span></li>
      ))}</ul>
      {canWrite && <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <Button className="h-auto min-h-11 flex-auto whitespace-normal !rounded-xl" disabled={busy} data-testid="expense-act" onClick={() => say(finding.key, "act")}>{t(`${finding.kind}.act`)}</Button>
        <Button variant="outline" className="h-auto min-h-11 flex-auto whitespace-normal !rounded-xl" disabled={busy} data-testid="expense-fine" onClick={() => say(finding.key, "fine")}>{t(`${finding.kind}.fine`)}</Button>
      </div>}
    </article>
  )
}

function AnsweredRow({ finding }: { finding: Finding }) {
  const t = useTranslations("bankExpenses")
  const locale = useLocale()
  const { canWrite } = useFinanceAccess()
  const { busy, say } = useAnswer()
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-3 @[760px]:px-6">
      <p className="min-w-0 flex-1 basis-60"><b className="block break-words font-semibold">{finding.name}, {t(`${finding.kind}.sum`, { sum: sumText(finding.amount, finding.currency, locale) })}</b><span className="text-sm text-muted-foreground">{t(`${finding.kind}.${finding.answer}`)}</span></p>
      {canWrite && <Button variant="ghost" className="!rounded-xl" disabled={busy} data-testid="expense-undo" onClick={() => say(finding.key, null)}><RotateCcw aria-hidden />{t("answered.undo")}</Button>}
    </li>
  )
}

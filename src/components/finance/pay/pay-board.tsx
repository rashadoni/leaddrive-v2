"use client"

/**
 * «Biz ödəyirik» (owner 2026-12-27, docs/mockups/we-pay — «Давай, строй»): suppliers' bills, payment orders and new
 * e-qaimə in one list, in the order they need somebody; whether the money is enough; whose consent is waited for. Which
 * view is open and what is picked stand in the address, so «Back» returns to it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { CircleHelp, Download, Plus, Search } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { FIELD, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { cents } from "@/lib/finance/open-items"
import { groupOrder, matches, OWED_GROUPS, PAY_GROUPS, type PayBucket, type PayGroup, type PayRow } from "@/lib/finance/pay/board"
import type { PayBoardAnswer } from "@/lib/finance/pay/store"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { usePageJob } from "@/lib/client/page-job"
import { cn } from "@/lib/utils"
import { BooksStrip } from "../books-strip"
import { FirstPayment } from "./first-payment"
import { askPay, PAY_API, usePayWords } from "./kit"
import { MonthlyPayments } from "./monthly-view"
import { PayHero } from "./pay-hero"
import { PayRowView } from "./pay-row"
import { RuleStrip } from "./rule-strip"
import { SuppliersView } from "./suppliers-view"

const VIEWS = ["payments", "suppliers", "monthly"] as const
type View = (typeof VIEWS)[number]
/** Drawn at once in a group; the rest by «Show more». */
const STEP = 25

export function PayBoard() {
  const words = usePayWords()
  const { t, books, locale, money } = words
  const router = useRouter()
  const params = useSearchParams()
  const { canWrite, canDelete } = useFinanceAccess()
  const asked = (key: string) => params?.get(key) ?? ""
  const view: View = VIEWS.find((one) => one === asked("view")) ?? "payments"
  const group = PAY_GROUPS.find((one) => one === asked("group")) ?? null
  const bucket = /^[0-3]$/.test(asked("bucket")) ? (Number(asked("bucket")) as PayBucket) : null
  const go = useCallback((next: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value); else query.delete(key)
    window.history.pushState(null, "", `/finance/pay${query.size > 0 ? `?${query}` : ""}`)
  }, [])
  usePageJob("bill-file", canWrite, () => router.push("/finance/pay/new?read=1"))

  const [board, setBoard] = useState<PayBoardAnswer | null>(null)
  const [failed, setFailed] = useState(false)
  const [allPaid, setAllPaid] = useState(false)
  const [search, setSearch] = useState("")
  const [guide, setGuide] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState<Partial<Record<PayGroup, number>>>({})

  // Only the latest question is answered on the screen: a slow answer to the previous one is not laid over it.
  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const answer = await askPay<PayBoardAnswer>(`${PAY_API}${allPaid ? "?paid=all" : ""}`)
      if (mine === latest.current) { setBoard(answer); setFailed(false) }
    } catch { if (mine === latest.current) setFailed(true) }
  }, [allPaid])
  useEffect(() => { void read() }, [read])

  const pick = (next: Record<string, string | null>) => { setOpen(null); setShown({}); go(next) }
  const found = (board?.rows ?? []).filter((row) => !search.trim() || matches(row, search))
  const inBucket = (row: PayRow) => bucket === null || (OWED_GROUPS.includes(row.group) && row.bucket === bucket && row.currency === board?.currency)
  const order = groupOrder(board?.mayRule === true)
  const parts = order.filter((id) => !group || id === group).map((id) => ({ id, rows: found.filter((row) => row.group === id && inBucket(row)) })).filter((part) => part.rows.length > 0)
  const count = (id: PayGroup) => board?.rows.filter((row) => row.group === id).length ?? 0
  const sums = (id: PayGroup, rows: readonly PayRow[]) => {
    const by = new Map<string, number>()
    for (const row of rows) by.set(row.currency, cents((by.get(row.currency) ?? 0) + (OWED_GROUPS.includes(id) ? row.balance : row.total)))
    return [...by].map(([currency, sum]) => money(sum, currency)).join(" + ")
  }
  const file = `${PAY_API}/export?${new URLSearchParams(Object.entries({ lang: locale, group, search: search.trim(), paid: allPaid ? "all" : null }).filter((pair): pair is [string, string] => !!pair[1]))}`
  const steps = (
    <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="pay-guide-text">
      {["comes", "agree", "pay"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
    </section>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="pay-board">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight @max-[720px]:basis-full">{t("title")}<HelpButton slug="finance-bills" variant="label" /></h1>
        {board && !board.empty && <>
          <Button variant="ghost" className="h-11 !rounded-xl text-[15px] max-[420px]:px-1.5" aria-expanded={guide} data-testid="pay-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
          <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:hidden"><a href={file} data-testid="pay-file"><Download aria-hidden />Excel</a></Button>
          {canWrite && <Button asChild data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px] max-[480px]:flex-1 max-[420px]:px-3"><Link href="/finance/pay/new" data-testid="pay-new"><Plus aria-hidden />{t("new")}</Link></Button>}
        </>}
      </header>
      {guide && steps}

      {failed && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>}
      {!board && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-64 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>}
      {board?.empty && <><FirstPayment canWrite={canWrite} />{steps}</>}

      {board && !board.empty && <>
        <PayHero board={board} canWrite={canWrite} bucket={view === "payments" ? bucket : null} onBucket={(next) => pick({ view: null, group: null, bucket: next === null ? null : String(next) })} onDone={() => void read()} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
          <div role="tablist" aria-label={t("title")} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:w-full dark:bg-muted">
            {VIEWS.map((id) => (
              <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`view-${id}`} aria-selected={view === id} onClick={() => { setSearch(""); pick({ view: id === "payments" ? null : id, group: null, bucket: null }) }}
                className={cn("min-h-10 flex-auto whitespace-nowrap rounded-[10px] px-3 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-[420px]:px-1.5 max-[420px]:text-[13.5px] sm:px-4", view === id ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}
              >{t(`view.${id}`)}</button>
            ))}
          </div>
          {view !== "monthly" && (
            <label className={cn(FIELD, "ml-auto flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
              <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setShown({}) }} data-testid="pay-search" placeholder={t("search")} aria-label={t("search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
            </label>
          )}
          {view === "payments" && (
            <div className="flex basis-full flex-wrap gap-2" role="group" aria-label={t("groups")}>
              <Filter pressed={!group && bucket === null} count={board.rows.length} onClick={() => pick({ group: null, bucket: null })} testId="group-all">{t("group.all")}</Filter>
              {order.filter((id) => count(id) > 0).map((id) => <Filter key={id} pressed={group === id} count={count(id)} onClick={() => pick({ group: id, bucket: null })} testId={`group-${id}`}>{t(`group.${id}`)}</Filter>)}
            </div>
          )}
        </div>
        {board.books && board.books.count > 0 && view !== "monthly" && <BooksStrip testId="pay-books" title={books("pay.more", { count: board.books.count, sum: money(board.books.amount, "AZN") })} text={books("pay.moreText")} act={books("panel.act")} href={BOOKS_PLACES.debts} />}
        {view === "payments" && <RuleStrip rule={board.rule} currency={board.currency} mayRule={board.mayRule} onSaved={() => void read()} />}
        <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")}>
          {view === "monthly" ? <MonthlyPayments canWrite={canWrite} canDelete={canDelete} onChanged={() => void read()} />
            : view === "suppliers" ? <SuppliersView rows={board.rows} search={search.trim()} />
            : <>
              {parts.length === 0 && <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="pay-none"><p className="text-muted-foreground">{t("nothingFound")}</p><Button variant="outline" onClick={() => { setSearch(""); pick({ group: null, bucket: null }) }}>{t("reset")}</Button></div>}
              {parts.map((part) => {
                const limit = shown[part.id] ?? STEP
                return (
                  <div key={part.id} data-testid={`part-${part.id}`}>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pb-1.5 pt-4 @[760px]:px-3.5">
                      <h2 className="text-[17px] font-bold tracking-tight">{t(part.id === "paid" && !allPaid ? "group.paidThisMonth" : `group.${part.id}`)}</h2>
                      <span className="text-[14.5px] font-medium text-muted-foreground tabular-nums">{t("payments", { count: part.rows.length })}, {sums(part.id, part.rows)}</span>
                    </div>
                    {part.rows.slice(0, limit).map((row, index) => (
                      <PayRowView key={row.key} row={row} first={index === 0} open={open === row.key} canWrite={canWrite} director={board.mayRule} accounts={board.accounts} envelopes={board.envelopes} card={row.party.companyId ? board.requisites[row.party.companyId] ?? null : null} onOpen={(next) => setOpen(next ? row.key : null)} onDone={() => void read()} />
                    ))}
                    {part.rows.length > limit && <div className="px-3 pb-1 pt-2"><Button variant="outline" className="h-10 !rounded-xl" data-testid={`more-${part.id}`} onClick={() => setShown({ ...shown, [part.id]: limit + 100 })}>{t("showMore", { count: part.rows.length - limit })}</Button></div>}
                  </div>
                )
              })}
              {board.earlier && !allPaid && bucket === null && (!group || group === "paid") && <div className="px-3 pb-1 pt-3"><Button variant="ghost" className="h-10 !rounded-xl" data-testid="pay-earlier" onClick={() => setAllPaid(true)}>{t("earlier")}</Button></div>}
              {board.truncated && <p className="px-4 pt-3 text-sm text-muted-foreground">{t("truncated")}</p>}
            </>}
        </section>
      </>}
    </div>
  )
}

function Filter({ pressed, count, onClick, children, testId }: { pressed: boolean; count: number; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" data-crm-color-role="toggle" data-testid={testId} aria-pressed={pressed} onClick={onClick} className={cn("inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", pressed ? "border-[#241811] bg-[#241811] text-[#fff8f2] dark:border-[#ffe3cf] dark:bg-[#ffe3cf] dark:text-[#5a2003]" : "bg-card hover:border-foreground/40")}>
      {children}<b className={cn("tabular-nums", !pressed && "text-muted-foreground")}>{count}</b>
    </button>
  )
}

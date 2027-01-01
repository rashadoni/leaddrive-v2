"use client"

/**
 * «Счета» (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»): what the customers owe, the invoices in the order
 * they need somebody, who owes, and what is made every month. Which view is open and what is picked stand in the address:
 * a figure of the finance panel opens exactly the list it counts, and «Back» returns to it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { BarChart3, CircleHelp, Download, Loader2, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { useShippedInvoices } from "@/components/invoices/invoice-shipment"
import { BOARD_GROUPS, type AgeBucket, type BoardGroup, type CustomerDebt } from "@/lib/invoices/board"
import type { BoardAnswer } from "@/lib/invoices/board-store"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { cn } from "@/lib/utils"
import type { InvoiceAct } from "./actions"
import { BoardHero } from "./board-hero"
import { CustomersView } from "./customers-view"
import { FirstInvoice } from "./first-invoice"
import { InvoiceRow } from "./invoice-row"
import { askInvoices, FIELD, PANEL, useInvoiceWords } from "./kit"
import { MonthlyBoard } from "../monthly/monthly-board"
import { ReconcileBoard } from "../reconcile/reconcile-board"
import { InvoiceFigures } from "./invoice-figures"

const VIEWS = ["bills", "customers", "monthly", "figures", "reconcile"] as const
type View = (typeof VIEWS)[number]
const STEP = 20

export function InvoiceBoard() {
  const words = useInvoiceWords()
  const { t, locale, money } = words
  const m = useTranslations("invoiceMonthly")
  const r = useTranslations("invoiceReconcile")
  const params = useSearchParams()
  const { canWrite, canExport } = useInvoiceAccess()
  useAutoTour("invoices")
  const view: View = (VIEWS as readonly string[]).includes(params?.get("view") ?? "") ? (params!.get("view") as View) : "bills"
  const group = (BOARD_GROUPS as readonly string[]).includes(params?.get("group") ?? "") ? (params!.get("group") as BoardGroup) : null
  const askedAge = params?.get("age")
  const age = askedAge && /^[0-3]$/.test(askedAge) ? (Number(askedAge) as AgeBucket) : null
  const currency = params?.get("currency") ?? null
  const dealId = params?.get("dealId") ?? null
  const go = useCallback((next: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value); else query.delete(key)
    window.history.pushState(null, "", `/invoices${query.size > 0 ? `?${query}` : ""}`)
  }, [])

  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => { const timer = setTimeout(() => setSearch(typed.trim()), 250); return () => clearTimeout(timer) }, [typed])
  const [take, setTake] = useState(STEP)
  const [board, setBoard] = useState<BoardAnswer | null>(null)
  const [customers, setCustomers] = useState<{ customers: CustomerDebt[]; count: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [guide, setGuide] = useState(false)
  const [open, setOpen] = useState<{ id: string; act: InvoiceAct } | null>(null)
  const shipped = useShippedInvoices()

  // Only the latest question is answered on the screen: a slow answer to the previous one is not laid over it.
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    const query = new URLSearchParams()
    if (group) query.set("group", group)
    if (age !== null) { query.set("age", String(age)); if (currency) query.set("currency", currency) }
    if (dealId) query.set("dealId", dealId)
    if (search && view === "bills") query.set("search", search)
    query.set("take", String(take))
    try {
      const [bills, owing] = await Promise.all([
        askInvoices<BoardAnswer>(`/api/v1/invoices/board?${query}`),
        view === "customers" ? askInvoices<{ customers: CustomerDebt[]; count: number }>(`/api/v1/invoices/board?view=customers${search ? `&search=${encodeURIComponent(search)}` : ""}`) : null,
      ])
      if (mine !== asked.current) return
      setBoard(bills)
      if (owing) setCustomers(owing)
      setFailed(false)
    } catch {
      if (mine === asked.current) setFailed(true)
    }
  }, [group, age, currency, dealId, search, take, view])
  useEffect(() => { void read() }, [read])

  const reset = () => { setTyped(""); setTake(STEP); go({ group: null, age: null, currency: null, dealId: null }) }
  const pick = (next: Record<string, string | null>) => { setOpen(null); setTake(STEP); go(next) }
  const monthly = view === "monthly", reconcile = view === "reconcile"
  /** Two views have a hero, an empty page and figures of their own. */
  const own = monthly || reconcile
  // A company may have set up what writes itself before its first invoice: that view has its own empty page.
  const bare = board?.empty === true && !own
  const all = board ? BOARD_GROUPS.reduce((sum, id) => sum + board.counts[id], 0) : 0
  const picked = new URLSearchParams(Object.entries({ lang: locale, group, age: age === null ? null : String(age), currency: age === null ? null : currency, dealId, search }).filter((pair): pair is [string, string] => !!pair[1]))
  const file = `/api/v1/invoices/board/export?${picked}`

  const guideSteps = monthly ? ["once", "goes", "change"] : reconcile ? ["made", "answers", "finds"] : ["write", "send", "paid"]
  const say = monthly ? m : reconcile ? r : t
  const steps = (
    <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="board-guide-text">
      {guideSteps.map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{say(`guide.${step}`)}</b><span className="text-muted-foreground">{say(`guide.${step}Text`)}</span></p>)}
    </section>
  )
  const tabs = (
    <div role="tablist" aria-label={t("title")} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:w-full max-[480px]:grid max-[480px]:grid-cols-2 dark:bg-muted">
      {(["bills", "customers", "monthly", "reconcile"] as const).map((id) => (
        <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`view-${id}`} aria-selected={view === id} onClick={() => { setTyped(""); pick({ view: id === "bills" ? null : id, group: null, age: null, currency: null, period: null }) }}
          className={cn("min-h-10 flex-auto whitespace-nowrap rounded-[10px] px-3 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4 max-[480px]:min-w-0 max-[480px]:whitespace-normal max-[480px]:px-1.5 max-[480px]:text-sm max-[480px]:leading-tight max-[480px]:[overflow-wrap:anywhere]", view === id ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}
        >{t(`view.${id}`)}</button>
      ))}
    </div>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="invoice-board">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 max-[640px]:flex-wrap text-2xl font-bold tracking-tight @max-[1080px]:basis-full">{t("title")}<TourReplayButton tourId="invoices" /><HelpButton slug={reconcile ? "invoices-reconcile" : monthly ? "invoices-recurring" : "invoices"} variant="label" /></h1>
        {!bare && <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" aria-expanded={guide} data-testid="board-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>}
        {!bare && <>
          {!own && <>
            <Button variant={view === "figures" ? "selected" : "ghost"} className="h-11 !rounded-xl text-[15px] max-[640px]:hidden" aria-pressed={view === "figures"} onClick={() => pick({ view: view === "figures" ? null : "figures" })}><BarChart3 aria-hidden />{t("view.figures")}</Button>
            <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:flex-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <Link href="/invoices/whatsapp" title={t("whatsapp")} aria-label={t("whatsapp")} data-testid="board-whatsapp"><img src="/icons/documents/whatsapp.svg" alt="" className="h-5 w-5" /><span className="min-[641px]:@max-[1240px]:hidden">{t("whatsapp")}</span><span className="hidden min-[641px]:@max-[1240px]:inline">WhatsApp</span></Link>
            </Button>
            {canExport && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px] max-[640px]:hidden"><a href={file} data-testid="board-file"><Download aria-hidden />Excel</a></Button>}
          </>}
          {canWrite && <Button asChild data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px] max-[480px]:flex-1" data-tour-id="invoices-new"><Link href={monthly ? "/invoices/recurring/new" : "/invoices/create"}><Plus aria-hidden />{monthly ? m("new") : t("new")}</Link></Button>}
        </>}
      </header>

      {guide && !bare && steps}

      {failed && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>}
      {!board && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-56 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>}
      {bare && <><FirstInvoice canWrite={canWrite} />{steps}</>}

      {board && !bare && <>
        {view !== "figures" && !own && <BoardHero board={board} age={view === "bills" ? age : null} canWrite={canWrite} picking={params?.get("remind") === "1"} onAge={(next, of) => pick({ view: null, group: null, age: next === null ? null : String(next), currency: next === null ? null : of })} onDone={() => void read()} />}
        {view === "figures" ? <InvoiceFigures /> : monthly ? <MonthlyBoard canWrite={canWrite} tabs={tabs} /> : reconcile ? <ReconcileBoard canWrite={canWrite} tabs={tabs} /> : <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
            {tabs}
            <label className={cn(FIELD, "ml-auto flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
              <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
              <input value={typed} onChange={(event) => { setTyped(event.target.value); setTake(STEP) }} data-testid="board-search" placeholder={t("search")} aria-label={t("search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
            </label>
            {view === "bills" && (
              <div className="flex basis-full flex-wrap gap-2" role="group" aria-label={t("groups")}>
                <Filter pressed={!group && age === null} count={all} onClick={() => pick({ group: null, age: null, currency: null })} testId="group-all">{t("group.all")}</Filter>
                {BOARD_GROUPS.filter((id) => board.counts[id] > 0).map((id) => <Filter key={id} pressed={group === id} count={board.counts[id]} onClick={() => pick({ group: id, age: null, currency: null })} testId={`group-${id}`}>{t(`group.${id}`)}</Filter>)}
              </div>
            )}
          </div>
          <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-tour-id="invoices-list">
            {view === "customers" ? customers ? <CustomersView customers={customers.customers} count={customers.count} /> : <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p>
              : board.groups.length === 0 ? <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="board-none"><p className="text-muted-foreground">{t("nothingFound")}</p><Button variant="outline" onClick={reset}>{t("reset")}</Button></div>
              : board.groups.map((part) => (
                <div key={part.id} data-testid={`part-${part.id}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pb-1.5 pt-4 @[760px]:px-3.5">
                    <h2 className="text-[17px] font-bold tracking-tight">{t(part.id === "paid" && !group && !search ? "group.paidThisMonth" : `group.${part.id}`)}</h2>
                    <span className="text-[14.5px] font-medium text-muted-foreground tabular-nums">{t("bills", { count: part.count })}, {part.sums.map((sum) => money(sum.amount, sum.currency)).join(" + ")}</span>
                  </div>
                  {part.rows.map((row, index) => <InvoiceRow key={row.id} row={row} first={index === 0} canWrite={canWrite} shipped={shipped ? shipped.has(row.id) : null} open={open?.id === row.id ? open.act : null} onOpen={(act) => setOpen(act ? { id: row.id, act } : null)} onDone={() => void read()} />)}
                  {part.count > part.rows.length && <div className="px-3 pb-1 pt-2"><Button variant="outline" className="h-10 !rounded-xl" data-testid={`more-${part.id}`} onClick={() => setTake(take + 50)}>{t("showMore", { count: part.count - part.rows.length })}</Button></div>}
                </div>
              ))}
            {board.truncated && view === "bills" && <p className="px-4 pt-3 text-sm text-muted-foreground">{t("truncated")}</p>}
          </section>
        </>}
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

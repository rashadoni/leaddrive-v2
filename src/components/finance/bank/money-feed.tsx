"use client"

/**
 * «Gələn və gedən pul»: every payment that came or went, of the bank and of the cash desk, in one list — the former
 * registry of payments. The three figures above it are of the rows below it, whatever is picked (lib/finance/money).
 */
import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { FileText, Loader2, RotateCcw, Search, X } from "lucide-react"
import { toast } from "sonner"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { Face, FIELD, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { getCurrencySymbol } from "@/lib/currency"
import { useMoneyList, useUndoMoney } from "@/lib/finance/hooks"
import type { MoneyRow } from "@/lib/finance/money/money"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { useBooksOpen } from "../books-strip"
import { MONEY_TONE, moneyState, useBankWords } from "./kit"

const STEP = 30
const KEYS = ["period", "currency", "account", "category", "side"] as const

export function MoneyFeed({ canWrite, canDelete, go, onAnswer }: { canWrite: boolean; canDelete: boolean; go: (next: Record<string, string | null>) => void; onAnswer: (lineId: string) => void }) {
  const words = useBankWords()
  const { t, locale, signed, day } = words
  const params = useSearchParams()
  const asked = Object.fromEntries(KEYS.map((key) => [key, params?.get(key) ?? null])) as Record<(typeof KEYS)[number], string | null>
  const [search, setSearch] = useState("")
  const [typed, setTyped] = useState("")
  const [limit, setLimit] = useState(STEP)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { const timer = setTimeout(() => { setSearch(typed.trim()); setLimit(STEP) }, 250); return () => clearTimeout(timer) }, [typed])

  const query = new URLSearchParams([...KEYS.flatMap((key) => (asked[key] ? [[key, asked[key]!]] : [])), ...(search ? [["search", search]] : []), ["limit", String(limit)]]).toString()
  const { data, isError, isFetching, refetch } = useMoneyList(query)
  const pick = (next: Record<string, string | null>) => { setOpen(null); setLimit(STEP); go({ view: "money", ...next }) }

  if (isError && !data) return <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>
  if (!data) return <div role="status" aria-label={t("loading")} className="h-96 animate-pulse rounded-[22px] bg-muted" />

  const place = (id: string | null) => { const one = data.accounts.find((account) => account.id === id); return one ? one.name ?? t("acc.desk") : null }
  const period = (id: string) => (id.length === 4 ? t("money.whole", { year: id }) : monthName(id, locale, id.slice(0, 4) !== data.today.slice(0, 4)))
  const filtered = !!(asked.account || asked.category || asked.side || search)
  const figure = (side: "in" | "out", label: string, sum: number, tone?: string) => (
    <button type="button" data-crm-color-role="toggle" data-testid={`side-${side}`} aria-pressed={asked.side === side} onClick={() => pick({ side: asked.side === side ? null : side })} className="grid gap-0.5 rounded-2xl px-2.5 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-orange-50 aria-pressed:ring-1 aria-pressed:ring-orange-300 @[760px]:px-4 dark:aria-pressed:bg-orange-500/15">
      <span className="text-[14.5px] font-medium text-muted-foreground">{label}</span><b className={cn(FIGURE, tone)}>{signed(side === "in" ? sum : -sum, data.currency)}</b>
    </button>
  )
  const days = [...new Set(data.rows.map((row) => row.on))]
  const dayTitle = (on: string) => (on === data.today ? t("money.today") : on === before(data.today) ? t("money.yesterday") : day(on))

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="money-feed" aria-busy={isFetching}>
      <div className="flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label={t("money.periods")} className="flex flex-[1_1_300px] flex-wrap gap-2">
          {data.periods.map((id) => <Chip key={id} pressed={data.period === id} testId={`period-${id}`} onClick={() => pick({ period: id })}>{period(id)}</Chip>)}
        </div>
        <label className={cn(FIELD, "flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
          <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
          <input value={typed} onChange={(event) => setTyped(event.target.value)} data-testid="money-search" placeholder={t("money.search")} aria-label={t("money.search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
        </label>
      </div>

      <section className={cn(PANEL, "grid grid-cols-3 p-1.5")} data-testid="money-figures">
        {figure("in", t("money.came"), data.figures.came, MONEY_TONE.good)}
        {figure("out", t("money.went"), data.figures.went)}
        <div className="grid gap-0.5 px-2.5 py-2.5 @[760px]:px-4"><span className="text-[14.5px] font-medium text-muted-foreground">{t("money.left")}</span><b className={cn(FIGURE, data.figures.left < 0 && "text-red-700 dark:text-red-400")} data-testid="money-left">{signed(data.figures.left, data.currency)}</b></div>
      </section>

      <div className="flex flex-wrap gap-2">
        <div role="group" aria-label={t("money.places")} className="contents">
          <Chip pressed={!asked.account && asked.side !== "missing" && asked.side !== "take"} testId="account-all" onClick={() => pick({ account: null, ...(asked.side === "missing" || asked.side === "take" ? { side: null } : {}) })}>{t("money.allAccounts")}</Chip>
          {data.accounts.map((one) => <Chip key={one.id} pressed={asked.account === one.id} testId={`account-${one.id}`} onClick={() => pick({ account: one.id, currency: null })}>{one.name ?? t("acc.desk")}</Chip>)}
        </div>
        {(data.missing > 0 || asked.side === "missing") && <Chip pressed={asked.side === "missing"} testId="side-missing" onClick={() => pick({ side: asked.side === "missing" ? null : "missing" })}>{t("money.missing")}<b className="tabular-nums">{data.missing}</b></Chip>}
        {(data.take > 0 || asked.side === "take") && <Chip pressed={asked.side === "take"} testId="side-take" onClick={() => pick({ side: asked.side === "take" ? null : "take" })}>{words.books("money.toTake")}<b className="tabular-nums">{data.take}</b></Chip>}
        {asked.category && <Chip pressed testId="category" onClick={() => pick({ category: null })}>{words.category(asked.category)}<X className="h-3.5 w-3.5" aria-hidden /></Chip>}
        {data.currencies.length > 1 && !asked.account && (
          <div role="group" aria-label={t("money.currency")} className="ml-auto inline-flex gap-1 rounded-full bg-[#e4e1de] p-0.5 dark:bg-muted">
            {data.currencies.map((code) => <button key={code} type="button" data-crm-color-role="toggle" data-testid={`currency-${code}`} aria-pressed={data.currency === code} aria-label={code} onClick={() => pick({ currency: code })} className={cn("min-h-9 min-w-10 rounded-full px-3 text-[14.5px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", data.currency === code ? "bg-card shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}>{getCurrencySymbol(code)}</button>)}
          </div>
        )}
      </div>

      <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-testid="money-rows">
        {data.rows.length === 0 && (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="money-none"><p className="text-muted-foreground">{t(filtered ? "money.nothing" : "money.nothingHere")}</p>{filtered && <Button variant="outline" onClick={() => { setTyped(""); setSearch(""); pick({ account: null, category: null, side: null }) }}>{t("money.reset")}</Button>}</div>
        )}
        {days.map((on) => (
          <div key={on} data-day={on}>
            <h2 className="px-2 pb-1.5 pt-4 text-[17px] font-bold tracking-tight @[760px]:px-3.5">{dayTitle(on)}</h2>
            {data.rows.filter((row) => row.on === on).map((row, index) => <Row key={row.key} row={row} first={index === 0} account={place(row.account)} open={open === row.key} canWrite={canWrite} canDelete={canDelete} onOpen={() => setOpen(open === row.key ? null : row.key)} onAnswer={onAnswer} />)}
          </div>
        ))}
        {data.total > data.rows.length && <div className="px-3 pb-1 pt-3"><Button variant="outline" className="h-10 !rounded-xl" disabled={isFetching} data-testid="money-more" onClick={() => setLimit(limit + 100)}>{isFetching && <Loader2 className="animate-spin" aria-hidden />}{t("money.more", { count: Math.min(100, data.total - data.rows.length) })}</Button></div>}
      </section>
    </div>
  )
}

const WARM = "border-orange-200 bg-orange-50 text-orange-800 hover:border-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"
const FIGURE = "whitespace-nowrap text-[14.5px] font-bold tracking-tight tabular-nums max-[380px]:text-[13px] @[620px]:text-[19px] @[860px]:text-[23px]"
const before = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)

/** «Dekabr»; a month of another year says which. */
export function monthName(id: string, locale: string, withYear = false): string {
  const name = formatDate(`${id.slice(0, 7)}-01T00:00:00.000Z`, locale, { month: "long", timeZone: "UTC" })
  return `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)}${withYear ? ` ${id.slice(0, 4)}` : ""}`
}

export function Chip({ pressed, onClick, children, testId }: { pressed: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" data-crm-color-role="toggle" data-testid={testId} aria-pressed={pressed} onClick={onClick} className={cn("inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-left text-sm font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", pressed ? "border-[#241811] bg-[#241811] text-[#fff8f2] dark:border-[#ffe3cf] dark:bg-[#ffe3cf] dark:text-[#5a2003]" : "bg-card hover:border-foreground/40")}>{children}</button>
  )
}

function Row({ row, first, account, open, canWrite, canDelete, onOpen, onAnswer }: { row: MoneyRow; first: boolean; account: string | null; open: boolean; canWrite: boolean; canDelete: boolean; onOpen: () => void; onAnswer: (lineId: string) => void }) {
  const words = useBankWords()
  const { t, signed } = words
  const booksOpen = useBooksOpen()
  const side = row.amount < 0 ? "out" : "in"
  const state = moneyState(row, words, account)
  const kind = words.category(row.category, side)
  // The bank names nobody for its own fee: the row is called by what it is.
  const name = row.who ?? (row.category && row.state !== "new" ? kind : t("ask.nobody"))
  const documents = row.parts?.filter((part) => part.number) ?? []
  const what = documents.length > 0 ? t("split.row", { count: documents.length, numbers: documents.map((part) => part.number).join(", ") }) : row.what ?? row.doc?.number ?? (row.who ? kind : "")
  return (
    <Fragment>
      <div className={rowClass(first)} data-testid="money-row" data-key={row.key} data-state={row.state}>
        <Face name={name} />
        <button type="button" onClick={onOpen} className="group min-w-[33%] flex-1 basis-0 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <b className="block truncate text-[15.5px] font-semibold underline-offset-4 group-hover:underline">{name}</b><span className="block truncate text-[13.5px] leading-snug text-muted-foreground">{what}</span>
        </button>
        <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", MONEY_TONE[state.tone])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b>{state.sub && <span className="block truncate text-[13.5px] leading-snug text-muted-foreground">{state.sub}</span>}</div>
        <b className={cn("order-1 whitespace-nowrap text-right text-[16.5px] font-bold tabular-nums tracking-tight @[760px]:order-none", !row.counted ? "text-muted-foreground" : side === "in" && MONEY_TONE.good)}>{signed(row.amount, row.currency)}</b>
        {row.books?.wants && booksOpen
          ? <Button asChild variant="outline" data-crm-color-role="status" className={cn(ROW_BUTTON, WARM)}><Link href={row.books.href} data-testid="row-books">{words.books(`money.${row.books.wants}`)}</Link></Button>
          : row.line && canWrite
          ? <Button variant="outline" data-crm-color-role="status" data-testid="row-check" className={cn(ROW_BUTTON, WARM)} onClick={() => onAnswer(row.line!.id)}>{t("money.check")}</Button>
          : <Button variant="outline" data-testid="row-open" aria-expanded={open} className={ROW_BUTTON} onClick={onOpen}>{t(open ? "close" : "open")}</Button>}
      </div>
      {open && <Details row={row} account={account} kind={kind} canDelete={canDelete} onDone={onOpen} />}
    </Fragment>
  )
}

function Details({ row, account, kind, canDelete, onDone }: { row: MoneyRow; account: string | null; kind: string; canDelete: boolean; onDone: () => void }) {
  const words = useBankWords()
  const { t, books } = words
  const booksOpen = useBooksOpen()
  const undo = useUndoMoney()
  const [asking, setAsking] = useState(false)
  const fact = (label: string, value: string) => <div className="min-w-0"><dt className="text-[13.5px] text-muted-foreground">{label}</dt><dd className="font-semibold leading-snug [overflow-wrap:anywhere]">{value}</dd></div>
  const byBank = row.undo?.kind === "line"
  const take = async () => {
    try { await undo.mutateAsync(row.undo!); toast.success(t("undone")); onDone() } catch (error) { toast.error(words.refusal(error)); setAsking(false) }
  }
  return (
    <div className="mx-1 mb-2 grid gap-4 rounded-2xl bg-[#f7f5f3] p-4 @[760px]:ml-[74px] @[760px]:mr-3.5 dark:bg-white/[0.06]" data-testid="money-details">
      <dl className="grid grid-cols-2 gap-x-5 gap-y-3 @[1010px]:grid-cols-4">
        {!row.parts && fact(t("money.what"), kind)}
        {!row.parts && fact(t("money.doc"), row.doc?.number ?? t("money.noDoc"))}
        {fact(t("money.account"), account ?? t("money.noAccount"))}
        {row.state !== "new" && row.state !== "nodate" && fact(t(byBank ? "money.confirmedBy" : "money.by"), row.doc?.kind === "books" ? books("name") : row.by ?? t("money.nobody"))}
      </dl>
      {row.parts && (
        <div className="grid gap-1" data-testid="money-parts">
          <span className="text-[13.5px] text-muted-foreground">{t("split.divided")}</span>
          <ul className="max-w-[640px]">
            {row.parts.map((part) => (
              <li key={part.key} className="flex items-baseline justify-between gap-4 border-t py-2 first:border-t-0">
                {part.href ? <Link href={part.href} className="min-w-0 font-semibold underline decoration-foreground/30 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-current">{part.number}</Link> : <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{words.category(part.category, row.amount < 0 ? "out" : "in")}</span>}
                <b className="whitespace-nowrap font-bold tabular-nums">{words.money(Math.abs(part.amount), row.currency)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
      {row.what && <p className="text-[14.5px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{row.what}</p>}
      <div className="flex flex-wrap items-center gap-2.5">
        {asking ? <>
          <p className="basis-full text-[14.5px] font-medium">{t(byBank ? "money.sureLine" : "money.sure")}</p>
          <Button variant="destructive" className="h-11 !rounded-xl" disabled={undo.isPending} data-testid="take-back-yes" onClick={() => void take()}>{undo.isPending && <Loader2 className="animate-spin" aria-hidden />}{t("money.yesTakeBack")}</Button>
          <Button variant="outline" className="h-11 !rounded-xl" onClick={() => setAsking(false)}>{t("cancel")}</Button>
        </> : <>
          {row.doc && (row.doc.kind !== "books" || booksOpen) && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><Link href={row.doc.href} data-testid="money-doc"><FileText aria-hidden />{t(`money.open${row.doc.kind === "invoice" ? "Invoice" : row.doc.kind === "bill" ? "Bill" : row.doc.kind === "books" ? "Paper" : "Order"}`)}</Link></Button>}
          {row.undo && canDelete && <Button variant="outline" className="h-11 !rounded-xl text-[15px]" data-testid="take-back" onClick={() => setAsking(true)}><RotateCcw aria-hidden />{t(byBank ? "money.wrong" : "money.takeBack")}</Button>}
          {row.undo && !canDelete && <span className="text-[14px] text-muted-foreground">{t("money.adminOnly")}</span>}
          {row.books?.wants && !booksOpen && <span className="text-[14px] text-muted-foreground">{books("accountant")}</span>}
          {!row.undo && (row.state === "hand" || row.doc?.kind === "books") && <span className="text-[14px] text-muted-foreground">{t("money.inBooks")}</span>}
        </>}
      </div>
    </div>
  )
}

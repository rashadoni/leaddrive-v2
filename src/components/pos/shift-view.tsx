"use client"

/**
 * «Növbə və çeklər» — the cashier's shift (mock `docs/mockups/trial-and-pos`, the shift screen): what
 * was sold for cash and by card, what the drawer should hold, the count at the close, the shift's
 * receipts with a return by each, and the last shifts. On the right — that no e-kassa device is
 * connected and what a real fiscal receipt needs from outside.
 *
 * The close does not wait for the money to match: the counted amount is written beside the expected
 * one, with the cashier's note — the difference is the fact the owner wants to see.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, PlugZap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { fromCents, readMoney, toCents } from "@/lib/pos/sale"
import type { PosContext, ReceiptView, ShiftFigures, ShiftView } from "@/lib/pos/store"
import { posDay, posMoney, posTime } from "@/lib/pos/text"
import { ReceiptPaper } from "./receipt-paper"
import { RefundDialog } from "./refund-dialog"

interface ShiftData {
  shift: ShiftView | null
  figures?: ShiftFigures
  receipts?: ReceiptView[]
}
type PastShift = ShiftView & { figures: ShiftFigures }

const CARD = "rounded-2xl border border-border bg-card"
const FIELD = "h-12 w-full rounded-xl border border-input bg-background px-4 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring"

async function read<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(path)
    const json = await response.json().catch(() => null)
    return response.ok && json?.success ? (json.data as T) : null
  } catch {
    return null
  }
}

export function PosShift() {
  const t = useTranslations("pos.shift")
  const tr = useTranslations("pos.refund")
  const tp = useTranslations("pos")
  const locale = useLocale()
  const [context, setContext] = useState<PosContext | null>(null)
  const [maySell, setMaySell] = useState(false)
  const [data, setData] = useState<ShiftData | null>(null)
  const [past, setPast] = useState<PastShift[]>([])
  const [shown, setShown] = useState<string | null>(null)
  const [counted, setCounted] = useState("")
  const [note, setNote] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState<{ shift: ShiftView; figures: ShiftFigures } | null>(null)
  const [opened, setOpened] = useState<ReceiptView | null>(null)
  const [refund, setRefund] = useState<ReceiptView | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async (shiftId: string | null) => {
    const [till, shift, shifts] = await Promise.all([
      read<{ context: PosContext; maySell: boolean }>("/api/v1/pos/till"),
      read<ShiftData>(shiftId ? `/api/v1/pos/shift?id=${encodeURIComponent(shiftId)}` : "/api/v1/pos/shift"),
      read<{ shifts: PastShift[] }>("/api/v1/pos/shifts"),
    ])
    if (!till || !shift) return setFailed(true)
    setContext(till.context)
    setMaySell(till.maySell)
    setData(shift)
    setPast(shifts?.shifts ?? [])
  }, [])
  useEffect(() => { void load(shown) }, [load, shown])

  if (failed) return <p className="rounded-2xl border border-destructive/40 bg-destructive/10 px-5 py-4 text-sm text-destructive" data-testid="pos-shift-failed">{tp("loadFailed")}</p>
  if (!context || !data) return <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="pos-shift-loading"><Loader2 className="h-4 w-4 animate-spin" /></p>

  const money = (amount: number) => posMoney(amount, context.currency, locale)
  const shift = closed?.shift ?? data.shift
  const figures = closed?.figures ?? data.figures
  const receipts = data.receipts ?? []
  const open = !!shift && !shift.closedAt
  const typed = readMoney(counted)
  const difference = figures && typed !== null ? toCents(typed) - toCents(figures.expectedCash) : null

  const close = async () => {
    if (busy) return
    if (typed === null) return setProblem(t("count.badAmount"))
    setBusy(true)
    setProblem(null)
    try {
      const response = await fetch("/api/v1/pos/shift/close", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ countedCash: counted, note }) })
      const json = await response.json().catch(() => null)
      if (response.ok && json?.success) { setClosed(json.data); void load(json.data.shift.id); return }
      setProblem(t(json?.code === "BAD_AMOUNT" ? "count.badAmount" : "count.failed"))
    } catch {
      setProblem(t("count.failed"))
    } finally {
      setBusy(false)
    }
  }

  const tile = (label: string, value: string, sub: string, testId: string) => (
    <div className="rounded-xl border border-border bg-background px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 whitespace-nowrap text-2xl font-extrabold tabular-nums" data-testid={testId}>{value}</div>
      <div className="text-xs text-muted-foreground">{sub}</div>
    </div>
  )
  const drawerRow = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-3 text-sm"><span>{label}</span><span className="whitespace-nowrap tabular-nums">{value}</span></div>
  )

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,1fr)]" data-testid="pos-shift">
      <div className="grid min-w-0 gap-5">
        {!shift || !figures ? (
          <section className={`${CARD} grid justify-items-start gap-3 p-6`} data-testid="pos-shift-none">
            <h2 className="text-xl font-bold">{t("none.title")}</h2>
            <p className="max-w-xl text-sm text-muted-foreground">{t("none.text")}</p>
            <Button asChild><Link href="/pos">{t("none.toTill")}</Link></Button>
          </section>
        ) : (
          <section className={`${CARD} min-w-0 overflow-hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="text-xl font-bold" data-testid="pos-shift-title">{closed ? t("closed.title", { number: shift.number }) : t("current", { number: shift.number })}</h2>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${open ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`} data-testid="pos-shift-state">
                {open ? t("openSince", { time: posTime(shift.openedAt), name: shift.openedByName }) : t("closedAt", { day: posDay(shift.closedAt as string), time: posTime(shift.closedAt as string) })}
              </span>
            </div>
            <div className="grid gap-4 p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                {tile(t("tiles.receipts"), String(figures.receipts), t("tiles.returns", { count: figures.returns }), "pos-shift-receipts")}
                {tile(t("tiles.sales"), money(figures.sales), t("tiles.inShift"), "pos-shift-sales")}
                {tile(t("tiles.cash"), money(figures.cash), t("tiles.count", { count: figures.cashReceipts }), "pos-shift-cash")}
                {tile(t("tiles.card"), money(figures.card), t("tiles.count", { count: figures.cardReceipts }), "pos-shift-card")}
              </div>
              <div className="grid gap-1.5 rounded-xl border border-border bg-muted/40 px-4 py-3">
                {drawerRow(t("drawer.opening"), money(shift.openingCash))}
                {drawerRow(t("drawer.cashSales"), `+ ${money(figures.cash)}`)}
                {drawerRow(t("drawer.cashReturns"), `− ${money(figures.cashReturns)}`)}
                <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-border pt-2">
                  <span className="font-semibold">{t("drawer.expected")}</span>
                  <span className="whitespace-nowrap text-2xl font-extrabold tabular-nums" data-testid="pos-shift-expected">{money(shift.expectedCash ?? figures.expectedCash)}</span>
                </div>
              </div>

              {open && maySell && shown === null ? (
                <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void close() }}>
                  <label className="grid gap-1.5 text-sm font-semibold">
                    {t("count.label")}
                    <span className="flex flex-wrap items-center gap-3">
                      <input className={`${FIELD} max-w-[240px]`} inputMode="decimal" value={counted} placeholder="0,00" aria-invalid={!!problem} onChange={(event) => { setCounted(event.target.value); setProblem(null) }} data-testid="pos-counted" />
                      {difference !== null ? (
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${difference === 0 ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400"}`} data-testid="pos-difference">
                          {difference === 0 ? t("count.noDiff") : difference < 0 ? t("count.short", { amount: money(fromCents(-difference)) }) : t("count.over", { amount: money(fromCents(difference)) })}
                        </span>
                      ) : null}
                    </span>
                  </label>
                  <label className="grid gap-1.5 text-sm font-semibold">
                    {t("count.note")}
                    <input className={FIELD} value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} data-testid="pos-close-note" />
                  </label>
                  {problem ? <p className="text-sm font-medium text-destructive" role="alert" data-testid="pos-close-problem">{problem}</p> : null}
                  <Button type="submit" className="h-12 justify-self-start px-6 text-[15px] font-bold" disabled={busy} data-testid="pos-close">
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{busy ? t("count.closing") : t("count.close")}
                  </Button>
                </form>
              ) : !open && shift.countedCash !== null && shift.expectedCash !== null ? (
                <div className="grid justify-items-start gap-3">
                  <p className="text-sm" data-testid="pos-closed-text">{t("closed.text", { counted: money(shift.countedCash), expected: money(shift.expectedCash) })}{shift.closeNote ? ` ${shift.closeNote}` : ""}</p>
                  {closed ? <Button asChild variant="outline"><Link href="/pos">{t("closed.toTill")}</Link></Button> : null}
                </div>
              ) : null}
            </div>
          </section>
        )}

        {shift ? (
          <section className={`${CARD} min-w-0 overflow-hidden`} data-testid="pos-receipts">
            <div className="border-b border-border px-5 py-4"><h2 className="text-lg font-bold">{t("receipts.title")}</h2></div>
            <div className="grid p-5">
              {said ? <p className="mb-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-medium" role="status" data-testid="pos-receipts-said">{said}</p> : null}
              {receipts.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("receipts.none")}</p>
              ) : receipts.map((receipt) => {
                const left = toCents(receipt.total) - toCents(receipt.returned)
                return (
                  <div key={receipt.id} className="grid gap-3 border-b border-border py-3 last:border-b-0" data-testid={`pos-receipt-${receipt.number}`}>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <span className="w-14 whitespace-nowrap text-sm font-bold tabular-nums">№ {receipt.number}</span>
                      <span className="w-12 whitespace-nowrap text-sm text-muted-foreground">{posTime(receipt.createdAt)}</span>
                      <span className="whitespace-nowrap text-sm">{receipt.kind === "refund" ? t("receipts.refund") : t("receipts.sale")}</span>
                      <span className="ml-auto whitespace-nowrap text-sm font-bold tabular-nums">{receipt.kind === "refund" ? "− " : ""}{money(receipt.total)}</span>
                      {/* On a phone the note and the buttons take a row of their own under the receipt's line. */}
                      <span className="flex basis-full flex-wrap items-center justify-end gap-2 sm:basis-auto">
                        {receipt.returned > 0 ? <span className="mr-auto text-xs text-muted-foreground sm:mr-0">{t("receipts.returned", { amount: money(receipt.returned) })}</span> : null}
                        <Button type="button" variant="outline" size="sm" onClick={() => setOpened(opened?.id === receipt.id ? null : receipt)} data-testid={`pos-receipt-open-${receipt.number}`}>
                          {opened?.id === receipt.id ? t("receipts.close") : t("receipts.open")}
                        </Button>
                        {receipt.kind === "sale" && maySell && left > 0 ? (
                          <Button type="button" variant="outline" size="sm" onClick={() => { setSaid(null); setRefund(receipt) }} data-testid={`pos-receipt-refund-${receipt.number}`}>{t("receipts.refundAction")}</Button>
                        ) : null}
                      </span>
                    </div>
                    {opened?.id === receipt.id ? <ReceiptPaper receipt={receipt} company={context.company} /> : null}
                  </div>
                )
              })}
            </div>
          </section>
        ) : null}
      </div>

      <div className="grid min-w-0 gap-5">
        <section className={`${CARD} grid gap-3 p-5`} data-testid="pos-ekassa">
          <div className="flex items-center gap-2"><PlugZap className="h-5 w-5 text-amber-600" /><h2 className="text-lg font-bold">{t("ekassa.title")}</h2></div>
          <p className="text-sm text-muted-foreground">{t("ekassa.text")}</p>
          <ol className="grid gap-2">
            {(["n1", "n2", "n3"] as const).map((key, index) => (
              <li key={key} className="flex gap-3 rounded-xl border border-border px-4 py-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-border text-xs font-bold">{index + 1}</span>
                <span className="text-sm"><span className="font-semibold">{t(`ekassa.${key}`)}</span><span className="block text-muted-foreground">{t(`ekassa.${key}d`)}</span></span>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${CARD} min-w-0 overflow-hidden`} data-testid="pos-history">
          <div className="border-b border-border px-5 py-4"><h2 className="text-lg font-bold">{t("history.title")}</h2></div>
          <div className="grid p-5">
            {past.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("history.none")}</p>
            ) : past.map((row) => {
              const gap = row.countedCash !== null && row.expectedCash !== null ? toCents(row.countedCash) - toCents(row.expectedCash) : null
              return (
                <div key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2.5 text-sm last:border-b-0" data-testid={`pos-history-${row.number}`}>
                  <span className="w-10 whitespace-nowrap font-bold tabular-nums">№ {row.number}</span>
                  <span className="min-w-[9rem] flex-1 break-words">{row.openedByName}<span className="block text-xs text-muted-foreground">{posDay(row.openedAt)} {posTime(row.openedAt)}{row.closedAt ? ` — ${posTime(row.closedAt)}` : ` · ${t("history.stillOpen")}`}</span></span>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{money(row.figures.sales)}</span>
                  {gap !== null && gap !== 0 ? <span className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-400">{gap < 0 ? "− " : "+ "}{money(fromCents(Math.abs(gap)))}</span> : null}
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setClosed(null); setOpened(null); setShown(row.closedAt ? row.id : null) }} data-testid={`pos-history-show-${row.number}`}>{t("history.show")}</Button>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {refund ? (
        <RefundDialog
          receipt={refund}
          onClose={() => setRefund(null)}
          onDone={(result) => {
            setRefund(null)
            setSaid([`${tr("title", { number: refund.number })}: ${money(result.receipt.total)}`, result.points === "taken_back" ? tr("pointsBack") : result.points === "kept" ? tr("pointsKept") : ""].filter(Boolean).join(" · "))
            void load(shown)
          }}
        />
      ) : null}
    </div>
  )
}

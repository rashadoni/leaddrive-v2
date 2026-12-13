"use client"

import { useCallback, useEffect, useState, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { leaveOrderText } from "@/lib/mtm/leave-order-text"
import { LEAVE_ORDER_NOTICE_DAYS, type LeaveOrderDraft, type LeaveOrderRow, type LeaveOrders as Orders } from "@/lib/mtm/leave-contract"
import { LEAVE_API, leaveNumber, leaveProblem, leaveRange, leaveRequest } from "./leave-format"

/** Leave orders: the approved leaves still without one, the journal, and the paper itself. */
export function LeaveOrders({ onDone, focus }: { onDone: (message: string) => void; focus: string | null }) {
  const t = useTranslations("personnelLeave"), locale = useLocale()
  const [data, setData] = useState<Orders | null>(null), [problem, setProblem] = useState<string | null>(null), [selected, setSelected] = useState<string | null>(focus)
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await leaveRequest<Orders>(`${LEAVE_API}/orders`, { signal })
      if (result.ok) { setData(result.data); setProblem(null) } else setProblem(leaveProblem(result.code))
    } catch { /* the screen was left */ }
  }, [])
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort() }, [load])
  if (!data) return problem ? <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p><Button type="button" variant="outline" className="min-h-10 rounded-full" onClick={() => void load()}>{t("retry")}</Button></div>
    : <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
  // `focus` names a leave (from the employee's page) or an order.
  const draft = data.waiting.find(item => item.leaveRequestId === selected), order = data.orders.find(item => item.id === selected || (item.leaveRequestId === selected && !item.voidedAt))
  const paper = draft ?? order ?? data.waiting[0] ?? data.orders[0]
  const dates = (item: { from: string; to: string; days: number }) => `${leaveRange(item.from, item.to, locale)} · ${t("days", { count: item.days, text: leaveNumber(item.days, locale) })}`
  const isOrder = (item: LeaveOrderDraft | LeaveOrderRow): item is LeaveOrderRow => "id" in item
  const entry = (item: LeaveOrderDraft | LeaveOrderRow) => { const id = isOrder(item) ? item.id : item.leaveRequestId, current = item === paper
    return <li key={id}><button type="button" aria-current={current ? "true" : undefined} data-testid={`leave-order-item-${id}`} onClick={() => setSelected(id)} className={`grid min-h-14 w-full gap-0.5 border-t border-border/60 px-5 py-3 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${current ? "bg-muted font-semibold" : ""}`}>
      <span>{item.facts.employee}</span><span className="text-[13px] font-normal text-muted-foreground">{isOrder(item) ? `№ ${item.number} · ` : ""}{dates(item)}</span>
      {isOrder(item) && (item.voidedAt || item.leaveCancelled) ? <span className="text-[13px] font-semibold text-rose-700 dark:text-rose-300">{t(item.voidedAt ? "orderVoided" : "orderLeaveCancelled")}</span> : null}</button></li> }
  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(270px,340px)_minmax(0,1fr)]" data-testid="leave-orders">
    <section aria-label={t("ordersTitle")} className="overflow-hidden rounded-2xl border bg-card max-lg:order-2">
      <h2 className={`px-5 py-3.5 text-sm font-semibold ${data.waiting.length ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>{data.waiting.length ? t("ordersWaiting", { count: data.waiting.length }) : t("ordersNoneWaiting")}</h2>
      <ul>{data.waiting.map(entry)}</ul>
      <h2 className="border-t px-5 py-3.5 text-sm font-semibold">{t("ordersJournal")}</h2>
      {data.orders.length ? <ul>{data.orders.map(entry)}</ul> : <p className="border-t border-border/60 px-5 py-3 text-sm text-muted-foreground">{t("ordersEmpty")}</p>}
    </section>
    {paper ? isOrder(paper) ? <OrderView key={paper.id} order={paper} onDone={async message => { await load(); onDone(message) }} />
      : <DraftView key={paper.leaveRequestId} draft={paper} number={data.nextNumber} today={data.today} onDone={async (message, id) => { await load(); if (id) setSelected(id); onDone(message) }} />
      : <p className="rounded-2xl border bg-card p-5 text-sm text-muted-foreground">{t("ordersStart")}</p>}
  </div>
}

function DraftView({ draft, number: next, today, onDone }: { draft: LeaveOrderDraft; number: string; today: string; onDone: (message: string, id?: string) => Promise<void> }) {
  const t = useTranslations("personnelLeave")
  const [number, setNumber] = useState(next), [issuedOn, setIssuedOn] = useState(today), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const late = draft.noticeDays < LEAVE_ORDER_NOTICE_DAYS, hired = Boolean(draft.workYear.from)
  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setProblem(null)
    const result = await leaveRequest<{ order: LeaveOrderRow }>(`${LEAVE_API}/orders`, { method: "POST", json: { leaveRequestId: draft.leaveRequestId, number: number.trim(), issuedOn } })
    if (!result.ok) { setBusy(false); setProblem(leaveProblem(result.code)); return }
    await onDone(t("orderIssued", { number: result.data.order.number }), result.data.order.id)
  }
  return <div className="space-y-4">
    <form onSubmit={issue} className="flex flex-wrap items-end gap-3" data-testid="leave-order-form">
      <label className="grid gap-1 text-[13px] text-muted-foreground">{t("orderNumber")}<Input required maxLength={32} className="min-h-10 w-28" value={number} disabled={busy} onChange={event => setNumber(event.target.value)} /></label>
      <label className="grid gap-1 text-[13px] text-muted-foreground">{t("orderDate")}<Input required type="date" className="min-h-10 w-40" value={issuedOn} disabled={busy} onChange={event => setIssuedOn(event.target.value)} /></label>
      <Button type="submit" className="min-h-10 rounded-full px-5" disabled={busy || !hired || !number.trim()}>{t(busy ? "saving" : "issueOrder")}</Button>
      <p className={`basis-full text-sm ${late || !hired ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground"}`}>{!hired ? t("problemHireRequired") : late ? t("orderLate", { days: LEAVE_ORDER_NOTICE_DAYS }) : t("orderOnTime", { count: draft.noticeDays })}</p>
      {problem ? <p role="alert" className="basis-full text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : null}
    </form>
    <Paper paper={{ ...draft, number: number.trim() || null, issuedOn }} draft />
  </div>
}

function OrderView({ order, onDone }: { order: LeaveOrderRow; onDone: (message: string) => Promise<void> }) {
  const t = useTranslations("personnelLeave")
  const [voiding, setVoiding] = useState(false), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  async function cancel() {
    if (reason.trim().length < 3) { setProblem("problemReason"); return }
    setBusy(true); setProblem(null)
    const result = await leaveRequest(`${LEAVE_API}/orders/${encodeURIComponent(order.id)}/void`, { method: "POST", json: { reason: reason.trim() } })
    setBusy(false)
    if (!result.ok) { setProblem(leaveProblem(result.code)); return }
    setVoiding(false); await onDone(t("orderVoidedDone", { number: order.number }))
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Button asChild className="min-h-10 rounded-full px-5"><a href={`${LEAVE_API}/orders/${encodeURIComponent(order.id)}/pdf`} download>{t("downloadPdf")}</a></Button>
      {order.voidedAt || voiding ? null : <Button type="button" variant="outline" className="min-h-10 rounded-full px-5" onClick={() => setVoiding(true)}>{t("voidOrder")}</Button>}
      {order.voidedAt ? <p className="text-sm text-rose-700 dark:text-rose-300">{t("orderVoided")}: {order.voidReason}</p> : order.leaveCancelled ? <p className="text-sm text-rose-700 dark:text-rose-300">{t("orderLeaveCancelledHint")}</p> : null}
    </div>
    {voiding ? <div className="flex flex-wrap items-center gap-2"><Input autoFocus aria-label={t("voidReason")} placeholder={t("voidReason")} maxLength={1000} className="min-h-10 min-w-0 flex-1 basis-56" value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
      <Button type="button" variant="outline" className="min-h-10 rounded-full" disabled={busy} onClick={() => void cancel()}>{t("voidOrder")}</Button><Button type="button" variant="ghost" className="min-h-10" disabled={busy} onClick={() => { setVoiding(false); setProblem(null) }}>{t("cancel")}</Button>
      <p className="basis-full text-[13px] text-muted-foreground">{t("voidHint")}</p></div> : null}
    {problem ? <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : null}
    <Paper paper={{ ...order, voided: Boolean(order.voidedAt) }} />
  </div>
}

/** The sheet as it prints: white paper in either theme, Azerbaijani in any language. */
function Paper({ paper, draft = false }: { paper: Parameters<typeof leaveOrderText>[0]; draft?: boolean }) {
  const t = useTranslations("personnelLeave"), text = leaveOrderText(paper, draft)
  return <div className="space-y-3"><article lang="az" data-testid="leave-order-paper" className="mx-auto max-w-[700px] border border-zinc-300 bg-white px-6 py-8 text-[15px] leading-relaxed text-zinc-900 shadow-lg sm:px-14 sm:py-12">
    <p className="text-center">{text.company}</p><h3 className="text-center text-xl font-bold">{text.title}</h3><p className="text-center">{text.date}</p>
    <p className="mt-6 font-bold">{text.subject}</p><p className="mt-2">{text.basis}</p>
    <dl className="my-5 border-t border-zinc-300">{text.rows.map(([label, value]) => <div key={label} className="grid border-b border-zinc-300 py-1.5 sm:grid-cols-[200px_minmax(0,1fr)]"><dt className="text-zinc-600 sm:text-zinc-900">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl>
    <p>{text.payment}</p>
    <div className="mt-14 grid gap-x-8 gap-y-10 text-[13px] sm:grid-cols-2"><p className="border-t border-zinc-800 pt-1.5">{text.director}</p><p className="border-t border-zinc-800 pt-1.5">{text.acquainted}</p></div>
  </article><p className="mx-auto max-w-[700px] text-[13px] text-muted-foreground">{t("paperSample")}</p></div>
}

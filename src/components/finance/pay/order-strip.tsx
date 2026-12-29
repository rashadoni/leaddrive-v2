"use client"

/** The supplier order a bill is for: ordered, arrived, billed — and, where they do not agree, why it may be paid all the same. */
import { useState } from "react"
import Link from "next/link"
import { AlertTriangle, Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { BillOrder } from "@/lib/finance/order-bills"
import { cn } from "@/lib/utils"
import { askPay, LINK, usePayWords } from "./kit"

const REASONS = { early: ["prepaid", "arrived"], over: ["extra", "delivery"], currency: ["agreed"], supplier: ["agreed"] } as const

export function OrderStrip({ purchase, billId, currency, canWrite, open, onDone }: { purchase: BillOrder; billId: string; currency: string; canWrite: boolean; /** Still to be paid. */ open: boolean; onDone: () => void }) {
  const { t, money, day, refusal } = usePayWords()
  const [asking, setAsking] = useState(false), [why, setWhy] = useState(""), [busy, setBusy] = useState(false)
  const { check, ok } = purchase, problem = check.problem
  const most = Math.max(purchase.ordered, purchase.received, purchase.billed, 0.01)
  const allow = async () => {
    setBusy(true)
    try { await askPay(`/api/finance/payables/${billId}/order`, "PUT", { allow: why }); toast.success(t("order.allowed")); setAsking(false); onDone() } catch (error) { toast.error(refusal(error)) } finally { setBusy(false) }
  }
  const bars = [["ordered", purchase.ordered], ["received", purchase.received], ["billed", purchase.billed]] as const
  return (
    <section className={cn(PANEL, "grid scroll-mt-6 gap-4 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @[760px]:gap-7 @[760px]:p-5", check.blocked && open && "ring-2 ring-red-600/70")} id="pay-order" data-testid="pay-order" data-problem={problem ?? "none"}>
      <div className="grid content-start gap-2.5">
        <h2 className="flex items-center gap-3 text-[18px] font-bold leading-tight tracking-tight">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/warehouse/receive.svg" alt="" className="h-9 w-9 shrink-0" />{t("order.title")} <Link href={`/procurement/orders/${purchase.id}`} className={LINK}>{purchase.number}</Link>
        </h2>
        {!problem ? <p className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400" data-testid="pay-order-agree"><Check className="h-5 w-5 shrink-0" aria-hidden />{t("order.agree")}</p>
          : <p className={cn("flex gap-2.5 font-semibold", check.blocked ? "text-red-700 dark:text-red-400" : "text-muted-foreground")} data-testid="pay-order-problem"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />{t(`order.problem.${problem}`, { sum: money(check.excess, currency) })}</p>}
        {ok && problem && !check.blocked && <p className="text-[15px] text-muted-foreground" data-testid="pay-order-ok">{[ok.by, day(ok.at)].filter(Boolean).join(", ")}: «{ok.reason}»</p>}
        {check.blocked && open && canWrite && !asking && <div><p className="mb-2.5 text-[15px] text-muted-foreground">{t("order.waits")}</p><Button className="h-11 !rounded-xl" data-testid="pay-order-ask" onClick={() => setAsking(true)}>{t("order.pay")}</Button></div>}
        {asking && (
          <form className="grid gap-3" data-testid="pay-order-form" onSubmit={(event) => { event.preventDefault(); if (why.trim() && !busy) void allow() }}>
            <b>{t("order.why")}</b>
            <div className="flex flex-wrap gap-2">{REASONS[problem ?? "early"].map((id) => { const text = t(`order.reason.${id}`); return <button key={id} type="button" aria-pressed={why === text} onClick={() => setWhy(text)} className="min-h-11 rounded-xl border-2 px-3.5 text-[15px] font-semibold hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-orange-600 aria-pressed:bg-orange-50 dark:aria-pressed:bg-orange-500/15">{text}</button> })}</div>
            <textarea rows={2} maxLength={500} value={why} aria-label={t("order.why")} placeholder={t("order.own")} data-testid="pay-order-why" onChange={(event) => setWhy(event.target.value)} className="w-full resize-y rounded-xl border bg-background px-3.5 py-2.5 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="flex flex-wrap gap-2"><Button type="submit" className="h-11 !rounded-xl" disabled={busy || !why.trim()} data-testid="pay-order-yes">{busy && <Loader2 className="animate-spin" aria-hidden />}{t("order.yes")}</Button><Button type="button" variant="outline" className="h-11 !rounded-xl" onClick={() => setAsking(false)}>{t("close")}</Button></div>
          </form>
        )}
      </div>
      <dl className="grid content-center gap-3">
        {bars.map(([id, value]) => (
          <div key={id} className="grid gap-1" data-testid={`pay-order-${id}`}>
            <div className="flex items-baseline justify-between gap-3"><dt className="text-[15px] text-muted-foreground">{t(`order.${id}`)}</dt><dd className="font-semibold tabular-nums">{money(value, currency)}</dd></div>
            <span aria-hidden className="block h-2.5 overflow-hidden rounded-full bg-muted"><i className={cn("block h-full rounded-full", id === "billed" && problem ? "bg-red-600" : id === "ordered" ? "bg-foreground/35" : "bg-emerald-600")} style={{ width: `${(value / most) * 100}%` }} /></span>
          </div>
        ))}
      </dl>
    </section>
  )
}

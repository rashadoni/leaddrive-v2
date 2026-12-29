"use client"

/** The dark band of a supplier order: what is ordered and from whom, how it stands, the one thing to do now, when it arrives. */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Ban, CalendarCheck, CalendarClock, Check, Factory, Loader2, Mail, PackageCheck, Pencil, Send, ThumbsDown, ThumbsUp, Truck } from "lucide-react"
import { dayInputValue } from "@/components/procurement/format"
import { HERO, LIGHT, QUIET, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { RecordWay } from "@/components/record-card/way"
import { cn } from "@/lib/utils"
import { WAY, bandActs, dateNeedsReason, isClosed, isEditable, linesIn, orderGroup, pendingStep, wayOf, type OrderAct, type OrderDetail, type OrderMay, type OrderStep } from "./model"

/** What is asked inside the band before it is done. */
export type OrderAsk = "reject" | "cancel" | "date" | "budget" | "tender"
const FIELD = "min-h-[50px] w-full rounded-xl border-0 bg-[#fff8f1] px-3.5 text-base text-[#2a1c12] placeholder:text-[#8a7566] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

/** Whole days from the reader's day to the expected one; negative — it has passed. */
const daysTo = (value: string | null) => (value ? Math.round((Date.parse(`${dayInputValue(value)}T00:00:00Z`) - Date.parse(`${localDay()}T00:00:00Z`)) / 86_400_000) : null)

export function OrderHero({ order, may, me, busy, asking, short, onAsk, onYes, onAct, approver, mayOpenRequest }: {
  order: OrderDetail
  may: OrderMay
  me: string
  busy: boolean
  asking: OrderAsk | null
  /** By how much the budget is not enough; the sums only for those who see prices. */
  short?: { over: number; currency: string; name: string } | null
  onAsk: (ask: OrderAsk | null) => void
  onYes: (ask: OrderAsk, answer: { text: string; day: string }) => void
  onAct: (act: OrderAct) => void
  /** Who decides a step: a person's name or a role in words. */
  approver: (step: OrderStep) => string
  mayOpenRequest: boolean
}) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const { day } = useCardDays()
  const band = useRef<HTMLElement>(null)
  const [text, setText] = useState(""), [when, setWhen] = useState("")
  useEffect(() => {
    if (!asking) return
    setText(""); setWhen(dayInputValue(order.expectedDeliveryAt))
    band.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
    // Filled once per question: a fresh reading of the order must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking])

  const group = orderGroup(order, may), step = pendingStep(order)
  const refused = order.approvals.find((one) => one.status === "rejected")
  const left = daysTo(order.expectedDeliveryAt), closed = isClosed(order), over = !closed && left !== null && left < 0
  const total = order.totalAmount === null ? null : sumText(Number(order.totalAmount), order.currency, locale)
  const got = linesIn(order)

  const sub = group === "waiting" && order.anotherPerson ? t("samePerson")
    : group === "waiting" && step ? [t("text.waiting", { who: approver(step), n: step.stepNo, all: order.approvals.length }), may.purchase && order.createdById === me ? t("ownOrder") : ""].filter(Boolean).join(" ")
    : group === "decide" ? (total ? t("text.decide", { sum: total }) : t("text.decidePlain"))
    : group === "rejected" && refused?.comment ? t("text.rejectedBy", { who: (refused.actedById && order.people?.[refused.actedById]) || approver(refused), reason: refused.comment })
    : group === "cancelled" && order.cancelReason ? order.cancelReason
    : group === "other_day" ? t("text.other_day", { day: day(order.supplierDay ?? null), note: order.supplierNote ? `«${order.supplierNote}»` : "" })
    : group === "refused" ? (order.supplierNote ? `«${order.supplierNote}»` : t("text.refused"))
    : group === "partial" ? t("text.partial", { count: got, all: order.items.length })
    : t(`text.${group}`)

  const LOOK: Record<OrderAct, { icon: ReactNode; label: string }> = {
    submit: { icon: <Send aria-hidden />, label: td("submit") },
    lines: { icon: <Pencil aria-hidden />, label: td("editLines") },
    seen: { icon: <Check aria-hidden />, label: tc("acknowledge") },
    approve: { icon: <ThumbsUp aria-hidden />, label: td("approve") },
    reject: { icon: <ThumbsDown aria-hidden />, label: td("reject") },
    send: { icon: <Send aria-hidden />, label: td("sendTitle") },
    email: { icon: <Mail aria-hidden />, label: td("emailAgain") },
    in_production: { icon: <Factory aria-hidden />, label: t("making") },
    in_transit: { icon: <Truck aria-hidden />, label: t("onTheWay") },
    receive: { icon: <PackageCheck aria-hidden />, label: td("receive") },
    stock: { icon: <PackageCheck aria-hidden />, label: t("toWarehouse") },
    agree_day: { icon: <CalendarCheck aria-hidden />, label: t("agreeDay") },
    date: { icon: <CalendarClock aria-hidden />, label: td("changeDate") },
    cancel: { icon: <Ban aria-hidden />, label: td("cancelOrder") },
  }
  const buttons = bandActs(order, may).map((act, index) => (
    <button
      key={act} type="button" data-testid={`order-act-${act}`} disabled={busy} onClick={() => (act === "reject" || act === "date" || act === "cancel" ? onAsk(act) : onAct(act))}
      className={index === 0 ? cn(LIGHT, "max-w-full max-[480px]:w-full") : cn(QUIET, "max-[480px]:flex-1 max-[480px]:px-2")}
    >{LOOK[act].icon}<span>{LOOK[act].label}</span></button>
  ))

  const reasonNeeded = asking !== "date" || dateNeedsReason(order)
  const ask = asking === "reject" ? { title: td("rejectReason"), text: t("ask.rejectText"), yes: td("reject") }
    : asking === "tender" ? { title: t("ask.tender"), text: t("ask.tenderText"), yes: t("ask.budgetYes") }
    : asking === "budget" ? { title: t("ask.budget"), text: short ? t("ask.budgetSum", { sum: sumText(short.over, short.currency, locale), name: short.name }) : t("ask.budgetText"), yes: t("ask.budgetYes") }
    : asking === "cancel" ? { title: td("cancelReason"), text: t("ask.cancelText"), yes: td("cancelOrder") }
    : { title: t("ask.date"), text: reasonNeeded ? t("ask.dateText") : "", yes: tc("save") }
  const ready = (!reasonNeeded || text.trim() !== "") && (asking !== "date" || when !== "")

  const way = wayOf(order)
  const wayLabel = (key: (typeof WAY)[number], here: boolean) => t(`stage.${
    here && order.status === "rejected" ? "rejected" : here && order.status === "in_production" ? "in_production" : here && order.status === "partially_received" ? "partial" : key === "received" && order.status === "cancelled" ? "cancelled" : key}`)

  return (
    <section ref={band} className={cn(HERO, "scroll-mt-24")} data-testid="order-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,280px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><Truck className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" data-testid="order-title"><Link href={`/procurement/suppliers/${order.supplier.id}`} className="underline-offset-4 hover:underline">{order.supplier.name}</Link></h1>
              <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]">
                {order.number}{order.revision > 1 && ` · ${td("revision", { n: order.revision })}`}
                {order.request && <> · {mayOpenRequest ? <Link href={`/procurement/requests/${order.request.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{t("request", { number: order.request.number })}</Link> : t("request", { number: order.request.number })}</>}
                {order.deal && <> · {tc("deal")}: <Link href={`/deals/${order.deal.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{order.deal.name}</Link></>}
              </p>
            </div>
          </div>
          {asking ? (
            <form className="mt-2 grid max-w-[560px] gap-3" data-testid="order-ask" data-ask={asking} onSubmit={(event) => { event.preventDefault(); if (ready && !busy) onYes(asking, { text: text.trim(), day: when }) }} onKeyDown={(event) => { if (event.key === "Escape") onAsk(null) }}>
              <p className="text-[22px] font-bold leading-tight">{ask.title}</p>
              {ask.text && <p className="max-w-[60ch] text-[#dcc9ba]">{ask.text}</p>}
              {asking === "date" && <input type="date" autoFocus aria-label={tc("expected")} data-testid="order-ask-day" value={when} onChange={(event) => setWhen(event.target.value)} className={cn(FIELD, "[color-scheme:light]")} />}
              {reasonNeeded && <input autoFocus={asking !== "date"} aria-label={asking === "date" ? td("dateReason") : ask.title} placeholder={asking === "date" ? td("dateReason") : t("reason")} data-testid="order-ask-text" value={text} maxLength={500} onChange={(event) => setText(event.target.value)} className={FIELD} />}
              <div className="flex flex-wrap gap-2.5">
                <button type="submit" data-testid="order-ask-yes" disabled={busy || !ready} className={LIGHT}>{busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{ask.yes}</button>
                <button type="button" data-testid="order-ask-no" disabled={busy} onClick={() => onAsk(null)} className={QUIET}>{t("ask.no")}</button>
              </div>
            </form>
          ) : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", ["late", "changed", "rejected", "refused", "other_day"].includes(group) && "text-[#ffb3a8]")} data-testid="order-state">{t(`state.${group}`)}</p>
            <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="order-sub">{sub}</p>
            {order.dealChangedAt && group !== "changed" && !closed && <p className="font-semibold text-[#ffb3a8]" data-testid="order-deal-changed">{tc("dealChanged")}</p>}
            {order.supplierBlock && isEditable(order) && <p className="font-semibold text-[#ffb3a8]" data-testid="order-supplier-block">{t(order.supplierBlock === "SUPPLIER_CLOSED" ? "supplierClosed" : "supplierNew")} <Link href={`/procurement/suppliers/${order.supplier.id}`} className="underline underline-offset-4">{t("openSupplier")}</Link></p>}
            {buttons.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>}
          </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{order.receivedAt ? t("arrived") : tc("expected")}</span>
          <strong className={cn("text-[28px] font-bold leading-none tracking-[-0.03em]", over && "text-[#ffb3a8]")} data-testid="order-expected">{order.receivedAt ? day(order.receivedAt) : order.expectedDeliveryAt ? day(order.expectedDeliveryAt) : t("noDay")}</strong>
          {!closed && left !== null && <span className={cn("text-sm font-semibold", over ? "text-[#ffb3a8]" : "text-[#fff8f2]")} data-testid="order-left">{left < 0 ? t("passed", { count: -left }) : left === 0 ? t("today") : t("left", { count: left })}</span>}
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            {total !== null && <div className="min-w-0"><dt className="text-[#dcc9ba]">{tc("total")}</dt><dd className="font-semibold tabular-nums" data-testid="order-total">{total}</dd></div>}
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("linesIn")}</dt><dd className="font-semibold" data-testid="order-in">{t("of", { count: got, all: order.items.length })}</dd></div>
          </dl>
        </div>
      </div>
      <RecordWay label={t("way")} current={way.current} stages={WAY.map((key, index) => ({ key, label: wayLabel(key, index === way.current), day: day(way.at[index]), passed: way.passed[index] }))} />
    </section>
  )
}

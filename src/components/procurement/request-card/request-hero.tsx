"use client"

/** The dark band of a purchase request: what is being bought and for whom, how it stands, the one thing to do now, by when. */
import { useEffect, useRef, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDown, Check, Hand, Loader2, PackageCheck, Plus, Send, ShoppingCart, Truck } from "lucide-react"
import { HERO, LIGHT, QUIET, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { cn } from "@/lib/utils"
import { bandActs, daysTo, isLate, isOpen, liveOrders, orderToOpen, quoteTotal, type RequestAct, type RequestDetail, type RequestGroup, type RequestQuote } from "./model"

export type RequestAsk = { kind: "order"; quote: RequestQuote } | { kind: "close" } | { kind: "cancel" }

export function RequestHero({ request, group, best, may, seesPrices, busy, asking, onAsk, onYes, onAct }: {
  request: RequestDetail
  group: RequestGroup
  best: RequestQuote | null
  may: { request: boolean; purchase: boolean; readOrders: boolean }
  seesPrices: boolean
  busy: boolean
  asking: RequestAsk | null
  onAsk: (ask: RequestAsk | null) => void
  onYes: (ask: RequestAsk) => void
  onAct: (act: "send" | "take" | "seen" | "quote" | "compare") => void
}) {
  const t = useTranslations("procurement.requestCard")
  const td = useTranslations("procurement.requestDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const { day } = useCardDays()
  const way = useRef<HTMLOListElement>(null), band = useRef<HTMLElement>(null)
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [request.status])
  // A supplier is chosen far down the page: the question about it is asked here.
  useEffect(() => { if (asking) band.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }, [asking])

  const orders = liveOrders(request), order = orderToOpen(request)
  const left = daysTo(request.neededBy, localDay())
  const open = request.status === "draft" || isOpen(request.status)
  const over = open && group !== "received" && left !== null && left < 0
  const status = (value: string) => tc(`orderStatus.${value}` as never)
  const orderLine = order ? [`${order.number}, ${order.supplier.name}: ${status(order.status)}.`, order.expectedDeliveryAt && order.status !== "received" ? t(isLate(order) ? "wasExpected" : "expected", { day: day(order.expectedDeliveryAt) }) : ""].filter(Boolean).join(" ") : ""
  const sub = group === "submitted" ? t(may.purchase ? "text.submitted" : "text.waiting")
    : group === "quotes" ? (request.quotes.length > 0 ? t("text.noLive") : t("text.quotes"))
    : group === "choose" ? (best && seesPrices ? t("text.best", { name: best.supplier.name, sum: sumText(quoteTotal(best), best.currency, locale) }) : t("text.choose"))
    : group === "ordered" || group === "late" ? orderLine
    : t(`text.${group}`)

  const quiet = cn(QUIET, "max-[480px]:flex-1 max-[480px]:px-2")
  const LOOK: Record<RequestAct, { icon: ReactNode; label: string }> = {
    send: { icon: <Send aria-hidden />, label: td("send") },
    take: { icon: <Hand aria-hidden />, label: td("take") },
    seen: { icon: <Check aria-hidden />, label: tc("acknowledge") },
    quote: { icon: <Plus aria-hidden />, label: td("addQuote") },
    order: { icon: <ShoppingCart aria-hidden />, label: best ? t("orderFrom", { name: best.supplier.name }) : td("makeOrder") },
    compare: { icon: <ArrowDown aria-hidden />, label: t("compare") },
    openOrder: { icon: <Truck aria-hidden />, label: t("openOrder", { number: order?.number ?? "" }) },
    close: { icon: <PackageCheck aria-hidden />, label: t("closeRequest") },
  }
  const buttons = bandActs(group, { ...may, best: best !== null && seesPrices }).map((act, index) => {
    const look = LOOK[act], className = index === 0 ? cn(LIGHT, "max-w-full max-[480px]:w-full [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere]") : quiet
    if (act === "openOrder") return order && <Link key={act} href={`/procurement/orders/${order.id}`} data-testid="request-act-openOrder" className={className}>{look.icon}<span>{look.label}</span></Link>
    return (
      <button
        key={act} type="button" data-testid={`request-act-${act}`} disabled={busy} className={className}
        onClick={() => (act === "order" ? best && onAsk({ kind: "order", quote: best }) : act === "close" ? onAsk({ kind: "close" }) : onAct(act))}
      >{look.icon}<span>{look.label}</span></button>
    )
  })

  const ask = asking?.kind === "order"
    ? { title: t("ask.order", { name: asking.quote.supplier.name }), text: seesPrices ? t("ask.orderText", { sum: sumText(quoteTotal(asking.quote), asking.quote.currency, locale) }) : t("ask.orderPlain"), yes: td("makeOrder") }
    : asking?.kind === "close" ? { title: t("ask.close"), text: t(group === "received" ? "ask.closeDone" : "ask.closeText"), yes: t("closeRequest") }
    : { title: td("confirmCancel"), text: t("ask.cancelText"), yes: td("cancelRequest") }

  const spent = new Map<string, number>()
  for (const one of orders) if (one.totalAmount !== null) spent.set(one.currency, (spent.get(one.currency) ?? 0) + Number(one.totalAmount))

  const ended = request.status === "cancelled"
  const stages = [
    { key: "draft", at: request.createdAt },
    { key: "submitted", at: request.submittedAt },
    { key: "in_progress", at: null },
    { key: "ordered", at: null },
    { key: ended ? "cancelled" : "closed", at: null },
  ]
  const current = stages.findIndex((stage) => stage.key === request.status)

  return (
    <section ref={band} className={cn(HERO, "scroll-mt-24")} data-testid="request-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,280px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><ShoppingCart className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" data-testid="request-title">{request.title}</h1>
              <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]">
                {request.number}{request.deal && <> · {tc("deal")}: <Link href={`/deals/${request.deal.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{request.deal.name}</Link></>}
              </p>
            </div>
          </div>
          {asking ? (
            <div className="mt-2 grid gap-3" data-testid="request-ask" data-ask={asking.kind} onKeyDown={(event) => { if (event.key === "Escape") onAsk(null) }}>
              <p className="text-[22px] font-bold leading-tight [overflow-wrap:anywhere]">{ask.title}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]">{ask.text}</p>
              <div className="flex flex-wrap gap-2.5">
                <button type="button" autoFocus data-testid="request-ask-yes" disabled={busy} onClick={() => onYes(asking)} className={LIGHT}>
                  {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{ask.yes}
                </button>
                <button type="button" data-testid="request-ask-no" disabled={busy} onClick={() => onAsk(null)} className={QUIET}>{t("ask.no")}</button>
              </div>
            </div>
          ) : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", (group === "late" || group === "changed") && "text-[#ffb3a8]")} data-testid="request-state">{t(`state.${group}`)}</p>
            <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="request-sub">{sub}</p>
            {buttons.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>}
          </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{tc("neededBy")}</span>
          <strong className={cn("text-[28px] font-bold leading-none tracking-[-0.03em]", over && "text-[#ffb3a8]")} data-testid="request-needed">{request.neededBy ? day(request.neededBy) : t("noDay")}</strong>
          {open && group !== "received" && left !== null && <span className={cn("text-sm font-semibold", over ? "text-[#ffb3a8]" : "text-[#fff8f2]")} data-testid="request-left">{left < 0 ? t("passed", { count: -left }) : left === 0 ? t("today") : t("left", { count: left })}</span>}
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{td("items")}</dt><dd className="font-semibold">{request.items.length}</dd></div>
            {spent.size > 0
              ? <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("ordered")}</dt><dd className="font-semibold tabular-nums" data-testid="request-spent">{[...spent].map(([currency, sum]) => sumText(sum, currency, locale)).join(" + ")}</dd></div>
              : orders.length > 0
                ? <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("orders")}</dt><dd className="font-semibold">{orders.length}</dd></div>
                : <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("quotes")}</dt><dd className="font-semibold">{request.quotes.length}</dd></div>}
          </dl>
        </div>
      </div>
      <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={t("way")}>
        {stages.map((stage, index) => {
          const here = index === current
          return (
            <li
              key={stage.key} aria-current={here ? "step" : undefined} data-stage={stage.key}
              className={cn(
                "-mr-[11px] flex min-h-[56px] min-w-[7.4rem] flex-1 flex-col items-center justify-center bg-white/[0.07] px-4 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:text-sm",
                index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
                here && "bg-[#ffdcc4] text-[#6b2703]",
              )}
            >
              {/* A cancelled request did not go through the steps in between: they are not ticked. */}
              <span className="flex items-center gap-1.5">{index < current && (!ended || stage.at) && <Check className="h-4 w-4 shrink-0" aria-hidden />}{t(`stage.${stage.key}`)}</span>
              {stage.at && <span className="text-[11px] font-medium opacity-85 @[760px]:text-xs">{day(stage.at)}</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

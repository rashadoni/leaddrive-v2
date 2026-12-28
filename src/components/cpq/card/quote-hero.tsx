"use client"

/** The dark band of a quote: for whom, how it stands, the one thing to do now, for how much and until when. */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CalendarClock, Check, CopyPlus, FileText, Loader2, MessageCircle, Plus, Send, ThumbsDown, UserPlus } from "lucide-react"
import { HERO, LIGHT, QUIET, fieldClass, localDay, sumText } from "@/components/invoices/board/kit"
import { useCardDays } from "@/components/tasks/card/kit"
import { lastOf, unansweredQuestions, type QuoteHistoryRow } from "@/components/cpq/quote-delivery"
import type { QuoteStatus } from "@/lib/cpq/types"
import { lastDayOf } from "@/lib/cpq/client-quote"
import { cn } from "@/lib/utils"
import { bandActs, quoteDaysLeft, quoteGroup, type QuoteAct } from "./model"

export interface HeroQuote {
  status: QuoteStatus
  currency: string
  validUntil: string | null
  createdAt: string
  sentAt: string | null
  viewedAt: string | null
  acceptedAt: string | null
  rejectedAt: string | null
  rejectedReason: string | null
  viewCount?: number | null
  lastViewedAt?: string | null
  silenceRemindedAt?: string | null
  spawnedContract?: { id: string; contractNumber: string } | null
}

/** The steps that end a quote. None can be taken back, so each is asked about in the band first. */
export type QuoteEnd = "accepted" | "rejected" | "expired"

const personOf = (row: QuoteHistoryRow | null) => (row ? [row.personName, row.personTitle].filter(Boolean).join(", ") : "")

export function QuoteHero({ quote, history, buyer, about, total, totalLabel, lineCount, hasClient, canWrite, sending, busy, asking, onAsk, onEnd, onAct }: {
  quote: HeroQuote
  history: readonly QuoteHistoryRow[]
  /** The company or the person it is for; null — nobody is named yet. */
  buyer: string | null
  /** Under the name: to whom exactly, and the deal. */
  about: ReactNode
  /** The contract sum of what is on the screen, by the same count as the totals beside the lines. */
  total: number
  totalLabel: string
  lineCount: number
  hasClient: boolean
  canWrite: boolean
  /** The send panel is open: the band does not offer to open it again. */
  sending: boolean
  busy: boolean
  asking: QuoteEnd | null
  onAsk: (end: QuoteEnd | null) => void
  onEnd: (end: QuoteEnd, reason: string) => void
  onAct: (act: Exclude<QuoteAct, "agreed" | "refused" | "expire" | "contract">) => void
}) {
  const t = useTranslations("quotesDetail.card")
  const tq = useTranslations("quotesDetail")
  const locale = useLocale()
  const { day, moment } = useCardDays()
  const [reason, setReason] = useState("")
  const way = useRef<HTMLOListElement>(null)
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [quote.status])

  const today = localDay()
  const questions = unansweredQuestions(history)
  const group = quoteGroup({ status: quote.status, validUntil: quote.validUntil, lineCount, hasClient, questions: questions.length }, today)
  const left = quoteDaysLeft(quote.validUntil, today)
  const open = quote.status === "draft" || quote.status === "sent" || quote.status === "viewed"
  const passed = open && left !== null && left < 0
  const lastDay = lastDayOf(quote.validUntil)

  const sent = lastOf(history, "sent"), to = sent?.recipient ?? ""
  const how = sent?.channel === "email" ? tq("delivery.how_email", { to }) : sent?.channel === "whatsapp" ? tq("delivery.how_whatsapp", { to }) : sent?.channel === "link" ? tq("delivery.how_link") : tq("delivery.how_manual")
  const sentLine = quote.sentAt ? `${how} · ${moment(quote.sentAt)}.` : ""
  const waiting = tq(quote.silenceRemindedAt ? "delivery.waitingReminded" : "delivery.waiting")
  const opens = quote.viewCount ?? 0
  const end = quote.status === "accepted" || quote.status === "rejected" ? lastOf(history, quote.status) : null
  const by = end && !end.userName ? personOf(end) : end?.userName ? t("markedBy", { name: end.userName }) : ""
  const endedAt = quote.status === "accepted" ? quote.acceptedAt : quote.rejectedAt
  const endLine = [by, endedAt ? moment(endedAt) : ""].filter(Boolean).join(" · ")
  const sub = group === "empty" ? t("emptyText")
    : group === "client" ? t("clientText")
    : group === "ready" ? tq("send.lead")
    : group === "question" ? `«${questions[0].body ?? ""}»${questions[0].personName ? ` — ${questions[0].personName}` : ""}`
    : group === "over" ? t("overText", { day: day(lastDay) })
    : group === "sent" ? `${sentLine} ${waiting}`.trim()
    : group === "opened" ? `${opens > 0 && quote.lastViewedAt ? t("openedLine", { count: opens, when: moment(quote.lastViewedAt) }) : sentLine} ${waiting}`.trim()
    : group === "accepted" ? [endLine && `${endLine}.`, quote.spawnedContract ? tq("acceptedBannerContract", { number: quote.spawnedContract.contractNumber }) : tq("acceptedBannerNoContract")].filter(Boolean).join(" ")
    : group === "rejected" ? [endLine && `${endLine}.`, quote.rejectedReason && t("because", { reason: quote.rejectedReason })].filter(Boolean).join(" ")
    : t("expiredText")

  const quiet = cn(QUIET, "max-[480px]:flex-1 max-[480px]:gap-1.5 max-[480px]:px-1.5 max-[480px]:text-[14.5px]")
  const LOOK: Record<QuoteAct, { icon: ReactNode; label: string; testId: string }> = {
    lines: { icon: <Plus aria-hidden />, label: t("addLines"), testId: "quote-hero-lines" },
    client: { icon: <UserPlus aria-hidden />, label: t("pickClient"), testId: "quote-hero-client" },
    send: { icon: <Send aria-hidden />, label: tq("send.open"), testId: "quote-send-open" },
    again: { icon: <Send aria-hidden />, label: tq("delivery.sendAgain"), testId: "quote-send-again" },
    answer: { icon: <MessageCircle aria-hidden />, label: tq("delivery.answerButton"), testId: "quote-hero-answer" },
    extend: { icon: <CalendarClock aria-hidden />, label: t("extend"), testId: "quote-hero-extend" },
    agreed: { icon: <Check aria-hidden />, label: t("agreed"), testId: "quote-step-accepted" },
    refused: { icon: <ThumbsDown aria-hidden />, label: t("refused"), testId: "quote-step-rejected" },
    expire: { icon: <CalendarClock aria-hidden />, label: t("expire"), testId: "quote-step-expired" },
    contract: { icon: <FileText aria-hidden />, label: tq("toast.viewContract"), testId: "quote-hero-contract" },
    version: { icon: <CopyPlus aria-hidden />, label: t("newVersion"), testId: "quote-hero-version" },
  }
  const buttons = bandActs(group, { contract: !!quote.spawnedContract, write: canWrite }).map((act, index) => {
    const look = LOOK[act], className = index === 0 ? cn(LIGHT, "max-[480px]:w-full") : quiet
    if (act === "contract") return <Link key={act} href={`/contracts/${quote.spawnedContract!.id}`} data-testid={look.testId} className={className}>{look.icon}{look.label}</Link>
    return (
      <button
        key={act} type="button" data-testid={look.testId} disabled={busy || (sending && (act === "send" || act === "again"))} className={className}
        onClick={() => (act === "agreed" ? onAsk("accepted") : act === "refused" ? onAsk("rejected") : act === "expire" ? onAsk("expired") : onAct(act))}
      >{look.icon}{look.label}</button>
    )
  })

  const ask = asking === "accepted" ? { title: tq("acceptDialog.title"), text: tq("acceptDialog.description"), yes: tq("acceptDialog.confirm") }
    : asking === "rejected" ? { title: t("refuseAsk"), text: t("refuseText"), yes: t("refuseYes") }
    : { title: t("expireAsk"), text: t("expireText"), yes: t("expireYes") }

  const stages = [
    { key: "draft", label: t("stage.draft"), at: quote.createdAt },
    { key: "sent", label: t("stage.sent"), at: quote.sentAt },
    { key: "viewed", label: t("stage.viewed"), at: quote.viewedAt },
    { key: "end", label: t(open ? "stage.end" : `stage.${quote.status}`), at: quote.acceptedAt ?? quote.rejectedAt },
  ]
  const current = open ? stages.findIndex((stage) => stage.key === quote.status) : 3
  const bad = group === "over" || group === "rejected"

  return (
    <section className={HERO} data-testid="quote-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><FileText className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h2 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]" data-testid="quote-buyer">{buyer ?? t("noClient")}</h2>
              {about && <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]">{about}</p>}
            </div>
          </div>
          {asking && open ? (
            <div className="mt-2 grid gap-3" data-testid="quote-ask" data-ask={asking} onKeyDown={(event) => { if (event.key === "Escape") onAsk(null) }}>
              <p className="text-[22px] font-bold leading-tight">{ask.title}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]">{ask.text}</p>
              {asking === "rejected" && (
                <textarea
                  autoFocus id="rejectreason" rows={3} maxLength={5000} value={reason} onChange={(event) => setReason(event.target.value)}
                  aria-label={t("refuseAsk")} placeholder={t("refusePlaceholder")} className={cn(fieldClass(true), "max-w-[60ch]")}
                />
              )}
              <div className="flex flex-wrap gap-2.5">
                <button type="button" autoFocus={asking !== "rejected"} data-testid="quote-ask-yes" disabled={busy || (asking === "rejected" && !reason.trim())} onClick={() => onEnd(asking, reason.trim())} className={LIGHT}>
                  {busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{ask.yes}
                </button>
                <button type="button" disabled={busy} onClick={() => onAsk(null)} className={QUIET}>{tq("rejection.cancel")}</button>
              </div>
            </div>
          ) : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", bad && "text-[#ffb3a8]")} data-testid="quote-state">{t(`state.${group}`)}</p>
            {sub && <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="quote-sub">{sub}</p>}
            {buttons.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>}
          </>}
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{totalLabel}</span>
          <strong className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere] @[1010px]:text-[34px]" data-testid="quote-total">{sumText(total, quote.currency, locale)}</strong>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            <div className="min-w-0">
              <dt className="text-[#dcc9ba]">{t("validUntil")}</dt>
              <dd className={cn("font-semibold", passed && "text-[#ffb3a8]")} data-testid="quote-valid">
                {lastDay ? day(lastDay) : t("noTerm")}
                {open && left !== null && <span className="block font-normal">{left < 0 ? t("passed", { days: -left }) : left === 0 ? t("lastDay") : t("daysLeft", { days: left })}</span>}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[#dcc9ba]">{quote.status === "draft" ? t("lines") : t("opens")}</dt>
              <dd className="font-semibold" data-testid="quote-opens">{quote.status === "draft" ? lineCount : opens > 0 ? t("times", { count: opens }) : quote.viewedAt ? tq("delivery.openedYes") : tq("delivery.openedNever")}</dd>
            </div>
          </dl>
        </div>
      </div>
      {/* The way of a quote is told, not pressed: «sent» and «opened» are marked by the CRM itself. */}
      <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={t("way")}>
        {stages.map((stage, index) => {
          const here = index === current
          return (
            <li
              key={stage.key} aria-current={here ? "step" : undefined} data-stage={stage.key}
              className={cn(
                "-mr-[11px] flex min-h-[56px] min-w-[6.6rem] flex-1 flex-col items-center justify-center bg-white/[0.07] px-3 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:text-sm",
                index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
                here && "bg-[#ffdcc4] text-[#6b2703]",
              )}
            >
              <span className="flex items-center gap-1.5">{index < current && stage.at && <Check className="h-4 w-4 shrink-0" aria-hidden />}{stage.label}</span>
              {stage.at && <span className="text-[11px] font-medium opacity-85 @[760px]:text-xs">{day(stage.at)}</span>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

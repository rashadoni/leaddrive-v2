"use client"

/** The dark band of a ticket: whose it is, how it stands, the one thing to do now, how much time is left. */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Check, CheckCheck, LifeBuoy, Loader2, Lock, MessageCircle, RotateCcw, UserPlus, Zap } from "lucide-react"
import { HERO, LIGHT, QUIET } from "@/components/invoices/board/kit"
import { useCardDays } from "@/components/tasks/card/kit"
import { cn } from "@/lib/utils"
import { lastWord, spanOf, ticketGroup, type CardMessage, type StandingTicket } from "./model"

export interface HeroTicket extends StandingTicket {
  subject: string
  createdAt: string
  resolvedAt: string | null
  closedAt: string | null
  slaFirstResponseDueAt: string | null
  assigneeName?: string | null
  comments: readonly CardMessage[]
}

/** «5 ч 20 мин», «3 дня 4 ч»: two units at most. */
export function useSpan() {
  const t = useTranslations("tickets.card")
  return (ms: number): string => {
    const { days, hours, minutes } = spanOf(ms)
    if (days > 0) return hours > 0 && days < 7 ? `${t("days", { days })} ${t("hours", { hours })}` : t("days", { days })
    return hours > 0 ? (minutes > 0 ? `${t("hours", { hours })} ${t("minutes", { minutes })}` : t("hours", { hours })) : t("minutes", { minutes })
  }
}

export function TicketHero({ ticket, from, stages, now, busy, closesAt, onStatus, onReopen, onReply, onNote, onTake, onAuto }: {
  ticket: HeroTicket
  /** Who asks and through what: «Aysel Məmmədova, WhatsApp». */
  from: string
  stages: readonly { key: string; label: string }[]
  now: number
  busy: boolean
  /** When a solved ticket closes on its own, while the customer is asked to confirm. */
  closesAt: string | null
  onStatus: (status: string) => void
  onReopen: () => void
  onReply: () => void
  onNote: () => void
  onTake: () => void
  onAuto: () => void
}) {
  const t = useTranslations("tickets.card")
  const tt = useTranslations("tickets")
  const { moment } = useCardDays()
  const span = useSpan()
  const way = useRef<HTMLOListElement>(null)
  // The question belongs to the stage it was asked at: a ticket that moved on drops it.
  const [askedAt, setAskedAt] = useState<string | null>(null)
  const asking = askedAt === ticket.status
  const setAsking = (on: boolean) => setAskedAt(on ? ticket.status : null)
  // Six stages do not fit a phone: the one the ticket stands in is brought into sight.
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [ticket.status])

  const last = lastWord(ticket.comments)
  const group = ticketGroup(ticket, last, now)
  const late = group === "late"
  const over = ticket.slaDueAt ? now - Date.parse(ticket.slaDueAt) : 0
  const asked = t("askedAt", { when: moment(last?.from === "customer" ? last.at : ticket.createdAt) })
  const customerWaits = last ? last.from === "customer" : !ticket.firstResponseAt
  const headline = late ? t("late", { span: span(over) }) : t(`state.${group}`)
  const sub = late ? [t("dueWas", { when: moment(ticket.slaDueAt!) }), !ticket.assignedTo ? t("nobodyYet") : customerWaits ? t("waitsAnswer") : ""].filter(Boolean).join(" ")
    : group === "free" || group === "answer" ? asked
    : group === "work" || group === "waiting" ? (last ? t("answeredAt", { when: moment(last.at) }) : "")
    : group === "solved" ? (closesAt ? t("closesAt", { when: moment(closesAt) }) : ticket.resolvedAt ? t("solvedAt", { when: moment(ticket.resolvedAt) }) : "")
    : ticket.closedAt ? t("closedAt", { when: moment(ticket.closedAt) }) : ""

  const quiet = cn(QUIET, "max-[480px]:flex-1 max-[480px]:gap-1.5 max-[480px]:px-1.5 max-[480px]:text-[14.5px]")
  const press = (id: string, testId: string, icon: ReactNode, label: string, onClick: () => void, main: boolean) => (
    <button key={id} type="button" data-testid={testId} disabled={busy} onClick={onClick} className={main ? cn(LIGHT, "max-[480px]:w-full") : quiet}>{main && busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : icon}{label}</button>
  )
  const take = () => press("take", "ticket-quick-assign-self", <UserPlus aria-hidden />, t("take"), onTake, true)
  const auto = () => press("auto", "ticket-hero-auto", <Zap aria-hidden />, t("auto"), onAuto, false)
  const reply = (main: boolean) => press("reply", "ticket-hero-reply", <MessageCircle aria-hidden />, t("reply"), onReply, main)
  const note = () => press("note", "ticket-hero-note", <Lock aria-hidden />, t("note"), onNote, false)
  const solve = (main: boolean) => press("solve", "ticket-hero-solve", <Check aria-hidden />, t("solve"), () => setAsking(true), main)
  const buttons = group === "closed" ? [press("reopen", "ticket-hero-reopen", <RotateCcw aria-hidden />, t("reopen"), onReopen, true)]
    // While the customer is asked, closing by hand would answer for them: the way back is the one to offer.
    : group === "solved" ? (closesAt ? [press("back", "ticket-hero-back", <RotateCcw aria-hidden />, t("back"), () => onStatus("in_progress"), true), reply(false)] : [press("close", "ticket-hero-close", <CheckCheck aria-hidden />, t("close"), () => onStatus("closed"), true), press("back", "ticket-hero-back", <RotateCcw aria-hidden />, t("back"), () => onStatus("in_progress"), false)])
    : !ticket.assignedTo ? [take(), auto(), reply(false)]
    : group === "answer" || (late && customerWaits) ? [reply(true), note(), solve(false)]
    : [solve(true), reply(false), note()]

  const open = group !== "solved" && group !== "closed"
  const ended = ticket.resolvedAt ?? ticket.closedAt
  const [measure, figure] = open && ticket.slaDueAt ? (late ? [t("lateBy"), span(over)] : [t("left"), span(-over)])
    : !open && ended ? [t("solvedIn"), span(Date.parse(ended) - Date.parse(ticket.createdAt))]
    : [t("age"), span(now - Date.parse(ticket.createdAt))]
  const firstLate = !ticket.firstResponseAt && ticket.slaFirstResponseDueAt !== null && Date.parse(ticket.slaFirstResponseDueAt) <= now
  const current = stages.findIndex((stage) => stage.key === ticket.status)

  return (
    <section className={HERO} data-testid="ticket-hero" data-group={group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-[#7a2c03]"><LifeBuoy className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h2 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{ticket.subject}</h2>
              <p className="mt-0.5 text-sm text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="ticket-from">{from}</p>
            </div>
          </div>
          {asking ? (
            <div className="mt-2 grid gap-3" data-testid="ticket-solve-ask" onKeyDown={(event) => { if (event.key === "Escape") setAsking(false) }}>
              <p className="text-[22px] font-bold leading-tight">{t("solveAsk")}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]">{t("solveText")}</p>
              <div className="flex flex-wrap gap-2.5">
                <button type="button" autoFocus data-testid="ticket-solve-yes" disabled={busy} onClick={() => onStatus("resolved")} className={LIGHT}>{busy && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{t("solveYes")}</button>
                <button type="button" disabled={busy} onClick={() => setAsking(false)} className={QUIET}>{t("cancel")}</button>
              </div>
            </div>
          ) : <>
            <p className={cn("mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", late && "text-[#ffb3a8]")} data-testid="ticket-state">{headline}</p>
            {sub && <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="ticket-sub">{sub}</p>}
            <div className="mt-2 flex flex-wrap gap-2.5">{buttons}</div>
          </>}
        </div>
        <div data-tour-id="ticket-header-sla" className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{measure}</span>
          <strong className={cn("text-[32px] font-bold leading-none tracking-[-0.03em] tabular-nums @[1010px]:text-[36px]", late && "text-[#ffb3a8]")} data-testid="ticket-measure">{figure}</strong>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm">
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("firstAnswer")}</dt><dd className={cn("font-semibold", firstLate && "text-[#ffb3a8]")}>{ticket.firstResponseAt ? moment(ticket.firstResponseAt) : ticket.slaFirstResponseDueAt ? t("until", { when: moment(ticket.slaFirstResponseDueAt) }) : t("notYet")}</dd></div>
            <div className="min-w-0"><dt className="text-[#dcc9ba]">{t("answers")}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{ticket.assigneeName || t("nobody")}</dd></div>
          </dl>
        </div>
      </div>
      <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={tt("statusProgress")}>
        {stages.map((stage, index) => {
          const here = index === current
          return (
            <li key={stage.key} className="-mr-[11px] flex min-w-[6.6rem] flex-1 last:mr-0">
              <button
                type="button" disabled={busy} aria-current={here ? "step" : undefined} data-stage={stage.key} data-crm-color-role="status"
                onClick={() => { if (here) return; if (stage.key === "resolved") setAsking(true); else onStatus(stage.key) }}
                className={cn(
                  "flex min-h-[52px] w-full items-center justify-center gap-2 bg-white/[0.07] px-3 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] transition-colors hover:bg-white/[0.16] focus-visible:outline-none focus-visible:underline motion-reduce:transition-none @[760px]:text-sm",
                  index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
                  here && "bg-[#ffdcc4] text-[#6b2703] hover:bg-[#ffdcc4]",
                )}
              >
                {current > index && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}
                <span className="min-w-0 [overflow-wrap:break-word]">{stage.label}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

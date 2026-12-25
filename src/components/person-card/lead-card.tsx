"use client"

/**
 * The lead's card (owner 2026-12-25, docs/mockups/lead-card-2 — «Давай, строй»): a dark band that says who he is, how long
 * he waits and what to press; a wall of live widgets of one size; the facts as one strip; one history. Everything stands
 * once. The result of a call is chosen in the call itself: the stage and the seller's report used to be two more places
 * to fill in after it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, CalendarPlus, Check, CircleSlash, LifeBuoy, Mail, MessageCircle, Phone, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { LeadAiCallAction } from "@/components/leads/lead-ai-call-action"
import { LeadBrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { LeadManualCallAction } from "@/components/leads/lead-manual-call-action"
import { MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { modelConversionProbability } from "@/lib/leads/conversion-probability"
import { interestParts, readRequestNotes } from "@/lib/leads/request-notes"
import { LEAD_WAY, type LeadStep } from "@/lib/person-card/lead-model"
import type { LeadCard as LeadCardData } from "@/lib/person-card/read-lead"
import { cn } from "@/lib/utils"
import { usePersonCard } from "./contact-card"
import { channelName, sendJson, showBlock, useMoments, WidgetWall } from "./kit"
import { HeroStep, LeadHero, QUIET, ScoreDial } from "./lead-hero"
import { LeadMeetings } from "./lead-meetings"
import { FirstMessageWidget, OpenTool, percent, ScoreWidget, ToolsWidget, WantWidget, WhatsAppSign, type LeadTool, type LeadWant } from "./lead-widgets"
import { CallPanel, type OutcomeCode, type StepView } from "./main-step"
import { touchWords, type HeadPoint } from "./person-head"
import { PersonHistory } from "./history"
import { ConversationWidget, TasksWidget, TicketsWidget } from "./widgets-talk"

/** The lead as this reader may see it: a hidden field is null. */
export interface LeadOnCard extends LeadWant {
  contactName: string
  company?: { id?: string | null; name: string } | null
  source?: string | null
  email: string | null
  phone: string | null
  phoneWhatsApp: string | null
  status: string
  createdAt: string
  score: number
  scoreDetails: unknown
  scored: boolean
}

const digits = (phone: string) => phone.replace(/\D/g, "")
const OUTCOMES: readonly OutcomeCode[] = ["interested", "potential", "askedPrice", "callLater", "noResult", "notSold", "sold"]
/** The outcomes the sales reports count (`Lead.salesCallOutcomes`); the rest are words of the talk. */
const REPORTED: Partial<Record<OutcomeCode, string>> = { interested: "interested", potential: "potential", sold: "sold", notSold: "not_sold", noResult: "no_result" }

/** Three in a row, two on a narrower card, one on a phone; the last one takes what is left, so a row has no hole. */
const WALL = "grid items-stretch gap-4 @[680px]:grid-cols-2 @[1000px]:grid-cols-3"
const lastSpan = (count: number) => cn(
  count % 2 === 1 && "@[680px]:[&>:last-child]:col-span-2",
  count % 3 === 0 ? "@[1000px]:[&>:last-child]:col-span-1" : count % 3 === 1 ? "@[1000px]:[&>:last-child]:col-span-3" : "@[1000px]:[&>:last-child]:col-span-2",
)

export function LeadCard({ lead, orgId, userId, mayReport, mayEdit, showScore, currency, back, head, facts, tools, extra, extraMore, onEdit, onConvert, onDelete, onChanged }: {
  lead: LeadOnCard
  orgId?: string
  userId?: string | null
  /** The responsible seller and the managers: only they set the result of a sales call. */
  mayReport: boolean
  /** Field by field, as this role may write them. */
  mayEdit: { value: boolean; priority: boolean; notes: boolean }
  /** The score is not hidden from this role. */
  showScore: boolean
  currency: string
  back: ReactNode
  /** The buttons beside «Daha çox»: the films, the help, the edit window. */
  head: ReactNode
  facts: ReactNode
  tools: readonly LeadTool[]
  extra?: ReactNode
  extraMore?: MoreItem[]
  onEdit: () => void
  onConvert: () => void
  onDelete: () => void
  onChanged: () => Promise<void> | void
}) {
  const t = useTranslations("personCard")
  const router = useRouter()
  const { has } = useOrgModules()
  const { waiting, moment } = useMoments()
  const { card, failed, reload } = usePersonCard<LeadCardData>(`/api/v1/leads/${lead.id}/card`)
  const [version, setVersion] = useState(0)
  const [calling, setCalling] = useState(false)
  const [draft, setDraft] = useState("")
  const [first, setFirst] = useState<string | null>(null)
  const [meetWanted, setMeetWanted] = useState(0)
  const [tool, setTool] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)

  const refresh = useCallback(() => { setVersion((now) => now + 1); void reload() }, [reload])
  const changed = () => { refresh(); void onChanged() }
  // The lead was changed on the page itself — edited, scored, by voice: what to do now may be another thing.
  const known = `${lead.status}|${lead.phone}|${lead.phoneWhatsApp}`
  useEffect(() => { void reload() }, [known, reload])

  const can = card?.can
  const talk = card?.conversation ?? null
  const answersHere = Boolean(talk?.answerable && can?.reply)
  const phones = [lead.phone, lead.phoneWhatsApp].filter((phone): phone is string => Boolean(phone?.trim())).filter((phone, index, all) => all.findIndex((other) => digits(other) === digits(phone)) === index)
  const closed = lead.status === "converted" || lead.status === "lost"

  const move = async (status: string) => {
    if (status === "converted") { onConvert(); return }
    setMoving(true)
    try { await sendJson(`/api/v1/leads/${lead.id}`, "PUT", { status }); toast.success(t("lead.moved", { stage: t(`lead.stage.${status}`) })); changed() } catch { toast.error(t("w.failed")) } finally { setMoving(false) }
  }
  const at = LEAD_WAY.indexOf(lead.status as (typeof LEAD_WAY)[number])
  const points = LEAD_WAY.map((stage, index): HeadPoint => ({
    title: t(`lead.stage.${stage}`), sub: index === at ? t("lead.here") : "", tone: index < at ? "done" : index === at ? (stage === "converted" ? "done" : "now") : "todo",
    press: can?.edit && lead.status !== "converted" && index !== at ? { hint: t("lead.moveTo", { stage: t(`lead.stage.${stage}`) }), run: () => void move(stage), disabled: moving || (stage === "converted" && !can.convert), testId: `lead-stage-${stage}` } : undefined,
  }))

  const startCall = () => { setCalling(true); requestAnimationFrame(() => document.getElementById("card-now")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })) }
  const openMeetings = () => { setMeetWanted((now) => now + 1); showBlock("meetings") }
  const answer = () => showBlock("chat", "card-answer")
  const write = () => { if (talk) { answer(); return } setFirst((now) => now ?? t("chat.ready.meet")); showBlock("chat", "card-first") }
  const finishTask = async (id: string) => { try { await sendJson(`/api/v1/tasks/${id}`, "PATCH", { status: "completed" }); changed() } catch { toast.error(t("w.failed")) } }

  /** A talk moves a new lead on and is counted in the seller's report; the talk itself is already saved. */
  const report = async ({ talked, outcomes, words }: { talked: boolean; outcomes: readonly OutcomeCode[]; words: string }) => {
    if (!can?.edit) return
    const stages = [talked ? "sales_contacted" : "unable_to_contact", ...outcomes.map((code) => REPORTED[code]).filter((code): code is string => Boolean(code))]
    const forward = talked && lead.status === "new" ? { status: "contacted" } : null
    const save = (body: object) => sendJson(`/api/v1/leads/${lead.id}`, "PATCH", body)
    try {
      if (mayReport) await save({ ...forward, salesCallOutcomes: stages, customerStageReason: words.slice(0, 2000) })
      else if (forward) await save(forward)
    } catch {
      // The report was refused (the lead has another seller by now): that he was talked to is still true.
      if (mayReport && forward) await save(forward).catch(() => {})
      toast.error(t("lead.outcomeKept"))
    }
  }

  // His own words first; a list of what he ticked in the form is shown as a list below, not said as a sentence. The note is
  // quoted only where it is all there is: a form of the site puts the message there, later it is the seller's.
  const request = readRequestNotes(lead.notes)
  const said = request.message ?? (lead.interest ? (interestParts(lead.interest).length > 0 ? null : lead.interest) : request.note || null)

  const view = (step: LeadStep): StepView => {
    const k = (part: string, values?: Record<string, string | number>) => t(`step.${step.code}.${part}`, values)
    const base = { id: step.code, go: k("go"), short: k("short") }
    switch (step.code) {
      case "lead_call": return { ...base, title: k("title", { time: waiting(step.since) }), quote: said, why: k("why"), icon: <Phone aria-hidden />, run: startCall }
      case "add_phone": return { ...base, title: k("title"), why: k("why"), icon: <Phone aria-hidden />, run: onEdit }
      case "reply": return { ...base, title: k("title", { time: waiting(step.since) }), quote: step.text || null, why: k("why", { channel: channelName(step.channel) }), icon: <MessageCircle aria-hidden />, run: answersHere ? answer : () => router.push(`/inbox?conversation=${encodeURIComponent(step.conversationId)}`) }
      case "meet": return { ...base, title: k("title"), why: k("why"), icon: <CalendarPlus aria-hidden />, run: openMeetings }
      case "convert": return { ...base, title: k(step.why === "qualified" ? "titleQualified" : step.why === "met" ? "titleMet" : "titleSpoken"), why: k("why"), icon: <ArrowRight aria-hidden />, run: onConvert }
      case "open_deal": return { ...base, title: k("title"), why: k("why", { name: step.deal.name }), icon: <ArrowRight aria-hidden />, run: () => router.push(`/deals/${step.deal.id}`) }
      case "ticket": return { ...base, title: k("title"), quote: step.ticket.subject, why: k("why", { number: step.ticket.number }), icon: <LifeBuoy aria-hidden />, run: () => router.push(`/tickets/${step.ticket.id}`) }
      default: return { ...base, title: k(step.task.late ? "titleLate" : "titleToday"), quote: step.task.title, why: k("why"), icon: <Check aria-hidden />, run: () => void finishTask(step.task.id) }
    }
  }
  const step = card?.steps[0] ? view(card.steps[0]) : undefined
  const next = card?.meetings?.[0]
  const done = lead.status === "lost" ? t("lead.lost") : next ? t("step.doneMeeting", { when: moment(next.startsAt) }) : lead.status === "converted" ? t("lead.closedDeal") : t("step.doneWhy")
  const fast = useMemo(() => ["checking", "callYou"].map((code) => t(`chat.fast.${code}`)), [t])

  const meetingPhone = lead.phoneWhatsApp || lead.phone
  const meetingClient = card?.meetings !== null && can?.meetings && meetingPhone ? { type: "lead" as const, id: lead.id, name: lead.contactName, phone: meetingPhone, email: lead.email } : null
  const ready = (["price", "offer", "invite"] as const).map((code) => t(`task.ready.${code}`))
  const opened = tools.find((one) => one.id === tool)
  const wall: ReactNode[] = card ? [
    <WantWidget key="want" lead={lead} currency={currency} mayEdit={mayEdit} saidAbove={!calling && step?.quote === request.message} onSaved={changed} />,
    showScore && <ScoreWidget key="score" lead={lead} scored={lead.scored} mayAsk={Boolean(can?.edit)} onScored={async () => { await onChanged(); refresh() }} />,
    card.tasks && (card.tasks.length > 0 || can?.tasks) && <TasksWidget key="tasks" tasks={card.tasks} ready={ready} about={{ relatedType: "lead", relatedId: lead.id }} userId={userId} mayWrite={Boolean(can?.tasks)} onChanged={changed} />,
    talk ? <ConversationWidget key="chat" talk={talk} person={{ leadId: lead.id }} draft={draft} onDraft={setDraft} fast={fast} mayReply={Boolean(can?.reply)} onSent={changed} />
      : can?.edit && (phones.length > 0 || lead.email) && <FirstMessageWidget key="chat" phone={lead.phoneWhatsApp || phones[0] || null} email={lead.email} draft={first} onDraft={setFirst} />,
    card.meetings && (card.meetings.length > 0 || meetingClient) && <LeadMeetings key="meetings" meetings={card.meetings} client={meetingClient} wanted={meetWanted} onChanged={changed} />,
    card.tickets && card.tickets.length > 0 && <TicketsWidget key="tickets" tickets={card.tickets} />,
    tools.length > 0 && <ToolsWidget key="davinci" tools={tools} open={tool} onOpen={setTool} />,
  ].filter(Boolean) : []
  const quiet = (
    <>
      {phones.length > 0 && step?.id !== "lead_call" && <button type="button" data-testid="card-act-call" onClick={startCall} className={QUIET}><Phone aria-hidden />{t("act.call")}</button>}
      {step?.id !== "reply" && (talk ? <button type="button" data-testid="card-act-write" onClick={write} className={QUIET}><MessageCircle aria-hidden />{t("act.write")}</button>
        : phones.length > 0 && can?.edit && <button type="button" data-testid="card-act-write" onClick={write} className={QUIET}><WhatsAppSign className="h-6 w-6" /><span className="max-sm:hidden">{t("act.whatsapp")}</span><span className="sm:hidden">WhatsApp</span></button>)}
      {lead.email && <a href={`mailto:${lead.email}`} data-testid="card-act-email" className={QUIET}><Mail aria-hidden /><span className="max-sm:hidden">{t("write.email")}</span><span className="sm:hidden">{t("facts.email")}</span></a>}
    </>
  )
  const more: MoreItem[] = [
    ...(can?.convert && !closed ? [{ id: "convert", label: t("more.convert"), sub: t("more.convertSub"), icon: <ArrowRight />, onClick: onConvert, testId: "lead-convert-open" }] : []),
    ...(extraMore ?? []),
    ...(can?.edit && !closed ? [{ id: "lost", label: t("more.lost"), sub: t("more.lostSub"), icon: <CircleSlash />, onClick: () => void move("lost"), testId: "lead-lost" }] : []),
    ...(can?.remove ? [{ id: "delete", label: t("more.delete"), sub: t("more.deleteSub"), icon: <Trash2 />, onClick: onDelete, danger: true, testId: "lead-delete-open" }] : []),
  ]

  return (
    <WidgetWall.Provider value>
      <div className="flex flex-col gap-4 @container" data-testid="lead-card">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto">{back}</span>
          {head}
          <MoreActions items={more} testId="lead-more" className="flex-none" triggerClassName="min-h-10 rounded-lg px-3.5 text-sm max-sm:px-2.5" />
        </div>
        <LeadHero
          name={lead.contactName} company={lead.company} source={lead.source} phone={lead.phone ?? lead.phoneWhatsApp} email={lead.email} tag={lead.status === "lost" ? t("lead.stage.lost") : undefined} way={points} wayLabel={t("lead.pathLabel")}
          lastTouch={card ? (card.lastTouch ? touchWords(t, card.lastTouch, moment(card.lastTouch.at)) : null) : undefined}
          dial={showScore ? <ScoreDial score={lead.scored ? percent(lead.score) : null} chance={lead.scored ? modelConversionProbability(lead.scoreDetails) : null} /> : null}
        >
          {failed && !card ? (
            <div role="alert" data-testid="card-failed" className="flex flex-col items-start gap-3">
              <h2 className="text-2xl font-bold leading-tight">{t("failed.title")}</h2>
              <p className="text-[15px] text-[#dcc9ba]">{t("failed.why")}</p>
              <button type="button" onClick={() => void reload()} className={QUIET}>{t("feed.retry")}</button>
            </div>
          ) : !card ? (
            <div role="status" className="flex flex-col gap-3"><span className="h-9 w-3/5 animate-pulse rounded-xl bg-white/15" /><span className="h-11 w-4/5 animate-pulse rounded-xl bg-white/10" /><span className="h-[52px] w-44 animate-pulse rounded-xl bg-white/15" /></div>
          ) : calling ? (
            <CallPanel
              look="panel" target={{ kind: "lead", id: lead.id, name: lead.contactName }} phones={phones} outcomes={OUTCOMES} oneOf={["sold", "notSold", "noResult"]} userId={userId} mayTask={Boolean(can?.tasks)} also={report}
              ways={has("voip") && phones.length > 0 ? <><LeadBrowserCallAction leadId={lead.id} phone={lead.phone} /><LeadManualCallAction leadId={lead.id} phone={lead.phone} /><LeadAiCallAction leadId={lead.id} organizationId={orgId} /></> : undefined}
              onClose={() => setCalling(false)} onSaved={() => { setCalling(false); changed() }}
            />
          ) : <HeroStep step={step} done={done} doneTitle={lead.status === "lost" ? t("lead.lostTitle") : undefined} quiet={quiet} />}
        </LeadHero>

        {card ? <div data-tour-id="lead-widgets" data-testid="lead-wall" className={cn(WALL, lastSpan(wall.length))}>{wall}</div>
          : !failed && <div aria-hidden className={WALL}>{[0, 1, 2].map((one) => <span key={one} className="h-72 animate-pulse rounded-[22px] bg-muted" />)}</div>}
        {opened && <OpenTool key={opened.id} tool={opened} onClose={() => setTool(null)} />}
        {extra}
        {facts}
        <div data-tour-id="lead-history" className="min-w-0">
          <PersonHistory wide api={`/api/v1/leads/${lead.id}/timeline`} about={{ relatedType: "lead", relatedId: lead.id }} mayNote={can?.notes ?? false} version={version} onNoted={changed} />
        </div>
      </div>
      {step && !calling && <PhoneBar step={step} other={step.id !== "lead_call" ? (phones.length > 0 ? { label: t("act.call"), run: startCall } : null) : talk ? { label: t("act.write"), run: write } : can?.edit ? { label: "WhatsApp", run: write } : null} />}
    </WidgetWall.Provider>
  )
}

/** On a phone the main button follows the reader once it has left the screen; room is left for Da Vinci's own button. */
function PhoneBar({ step, other }: { step: StepView; other: { label: string; run: () => void } | null }) {
  const [away, setAway] = useState(false)
  const watcher = useRef<IntersectionObserver | null>(null)
  useEffect(() => {
    const acts = document.getElementById("card-acts")
    if (!acts || typeof IntersectionObserver === "undefined") return
    watcher.current = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting && entry.boundingClientRect.top < 0))
    watcher.current.observe(acts)
    return () => watcher.current?.disconnect()
  }, [step.id])
  if (!away) return null
  return (
    <div data-testid="card-phone-bar" className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t bg-card px-3 pb-[calc(12px+env(safe-area-inset-bottom))] pr-[92px] pt-3 shadow-[0_-14px_30px_-20px_rgb(30_18_8/0.6)] sm:hidden">
      <Button size="lg" data-crm-accent="" onClick={step.run} className="h-12 min-w-0 flex-[1.4] gap-2 px-3 text-[15px] [&_svg]:size-[18px]">{step.icon}<span className="truncate">{step.go}</span></Button>
      {other && <Button size="lg" variant="outline" onClick={other.run} className="h-12 min-w-0 flex-1 gap-2 px-3 text-[15px]"><span className="truncate">{other.label}</span></Button>}
    </div>
  )
}

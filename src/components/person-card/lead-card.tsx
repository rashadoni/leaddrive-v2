"use client"

/**
 * The lead's card, of the same parts as the contact's (contact-card.tsx): who he is and the stage he is at, the one thing
 * to do now, the score with what makes it, live widgets, one history. The result of a call is chosen in the call itself:
 * the stage and the seller's report used to be two more places to fill in after it.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, CalendarPlus, Check, CircleSlash, LifeBuoy, ListTodo, Loader2, Mail, MessageCircle, Phone, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { LeadAiCallAction } from "@/components/leads/lead-ai-call-action"
import { LeadBrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { LeadManualCallAction } from "@/components/leads/lead-manual-call-action"
import { ActionTile, MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { getLeadScoreFactorLabel } from "@/lib/leads/score-factor-labels"
import { LEAD_WAY, scoreLines, type LeadStep } from "@/lib/person-card/lead-model"
import type { LeadCard as LeadCardData } from "@/lib/person-card/read-lead"
import { cn } from "@/lib/utils"
import { usePersonCard } from "./contact-card"
import { Ask, channelName, Chip, FOOT_BUTTON, GROWING_FIELD, Ring, sendJson, showBlock, useMoments, Widget } from "./kit"
import { CallPanel, MainStep, type OutcomeCode, type StepView } from "./main-step"
import { PersonHead, touchWords, type HeadPoint } from "./person-head"
import { PersonHistory } from "./history"
import { ConversationWidget, MeetingsWidget, TasksWidget, TicketsWidget } from "./widgets-talk"

/** The lead as this reader may see it: a hidden field is null. */
export interface LeadOnCard {
  id: string
  contactName: string
  company?: { id?: string | null; name: string } | null
  email: string | null
  phone: string | null
  phoneWhatsApp: string | null
  status: string
  createdAt: string
  score: number
  scoreDetails: unknown
  scored: boolean
  interest: string | null
  notes: string | null
  estimatedValue: number | null
  product: string | null
  priority: string | null
}

const digits = (phone: string) => phone.replace(/\D/g, "")
const OUTCOMES: readonly OutcomeCode[] = ["interested", "potential", "askedPrice", "callLater", "noResult", "notSold", "sold"]
/** The outcomes the sales reports count (`Lead.salesCallOutcomes`); the rest are words of the talk. */
const REPORTED: Partial<Record<OutcomeCode, string>> = { interested: "interested", potential: "potential", sold: "sold", notSold: "not_sold", noResult: "no_result" }

export function LeadCard({ lead, orgId, userId, mayReport, currency, head, facts, extra, extraMore, onEdit, onConvert, onDelete, onChanged }: {
  lead: LeadOnCard
  orgId?: string
  userId?: string | null
  /** The responsible seller and the managers: only they set the result of a sales call. */
  mayReport: boolean
  currency: string
  head: ReactNode
  facts: ReactNode
  extra?: ReactNode
  extraMore?: MoreItem[]
  onEdit: () => void
  onConvert: () => void
  onDelete: () => void
  onChanged: () => void
}) {
  const t = useTranslations("personCard")
  const router = useRouter()
  const { has } = useOrgModules()
  const { waiting, moment } = useMoments()
  const { card, failed, reload } = usePersonCard<LeadCardData>(`/api/v1/leads/${lead.id}/card`)
  const [version, setVersion] = useState(0)
  const [calling, setCalling] = useState(false)
  const [writing, setWriting] = useState(false)
  const [draft, setDraft] = useState("")
  const [asked, setAsked] = useState({ tasks: false, meetings: false })
  const [moving, setMoving] = useState(false)

  const refresh = useCallback(() => { setVersion((now) => now + 1); void reload() }, [reload])
  const changed = () => { refresh(); onChanged() }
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

  const startCall = () => { setWriting(false); setCalling(true); requestAnimationFrame(() => document.getElementById("card-now")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })) }
  const openTasks = () => { setAsked((now) => ({ ...now, tasks: true })); showBlock("tasks", "card-new-task") }
  const openMeetings = () => { setAsked((now) => ({ ...now, meetings: true })); showBlock("meetings") }
  const answer = () => showBlock("chat", "card-answer")
  const write = () => { if (talk) answer(); else { setCalling(false); setWriting(true) } }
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

  const view = (step: LeadStep): StepView => {
    const k = (part: string, values?: Record<string, string | number>) => t(`step.${step.code}.${part}`, values)
    const base = { id: step.code, go: k("go"), short: k("short") }
    switch (step.code) {
      case "lead_call": return { ...base, title: k("title", { time: waiting(step.since) }), quote: lead.interest || lead.notes, why: k("why"), icon: <Phone aria-hidden />, run: startCall }
      case "add_phone": return { ...base, title: k("title"), why: k("why"), icon: <Phone aria-hidden />, run: onEdit }
      case "reply": return { ...base, title: k("title", { time: waiting(step.since) }), quote: step.text || null, why: k("why", { channel: channelName(step.channel) }), icon: <MessageCircle aria-hidden />, run: answersHere ? answer : () => router.push(`/inbox?conversation=${encodeURIComponent(step.conversationId)}`) }
      case "meet": return { ...base, title: k("title"), why: k("why"), icon: <CalendarPlus aria-hidden />, run: openMeetings }
      case "convert": return { ...base, title: k(step.why === "qualified" ? "titleQualified" : step.why === "met" ? "titleMet" : "titleSpoken"), why: k("why"), icon: <ArrowRight aria-hidden />, run: onConvert }
      case "open_deal": return { ...base, title: k("title"), why: k("why", { name: step.deal.name }), icon: <ArrowRight aria-hidden />, run: () => router.push(`/deals/${step.deal.id}`) }
      case "ticket": return { ...base, title: k("title"), quote: step.ticket.subject, why: k("why", { number: step.ticket.number }), icon: <LifeBuoy aria-hidden />, run: () => router.push(`/tickets/${step.ticket.id}`) }
      default: return { ...base, title: k(step.task.late ? "titleLate" : "titleToday"), quote: step.task.title, why: k("why"), icon: <Check aria-hidden />, run: () => void finishTask(step.task.id) }
    }
  }
  const steps = (card?.steps ?? []).map(view)
  const next = card?.meetings?.[0]
  const done = lead.status === "lost" ? t("lead.lost") : next ? t("step.doneMeeting", { when: moment(next.startsAt) }) : lead.status === "converted" ? t("lead.closedDeal") : t("step.doneWhy")
  const fast = useMemo(() => ["checking", "callYou"].map((code) => t(`chat.fast.${code}`)), [t])

  const meetingPhone = lead.phoneWhatsApp || lead.phone
  const meetingClient = card?.meetings !== null && can?.meetings && meetingPhone ? { type: "lead" as const, id: lead.id, name: lead.contactName, phone: meetingPhone, email: lead.email } : null
  const showTasks = Boolean(card?.tasks && (card.tasks.length > 0 || asked.tasks))
  const showMeetings = Boolean(card?.meetings && (card.meetings.length > 0 || (asked.meetings && meetingClient) || (meetingClient && card.steps.some((step) => step.code === "meet"))))
  const absent = card ? [
    ...(card.meetings && !showMeetings && meetingClient ? [{ id: "meeting", label: t("act.meet"), run: openMeetings }] : []),
    ...(card.tasks && !showTasks && can?.tasks ? [{ id: "task", label: t("act.task"), run: openTasks }] : []),
  ] : []
  const more: MoreItem[] = [
    ...(can?.convert && !closed ? [{ id: "convert", label: t("more.convert"), sub: t("more.convertSub"), icon: <ArrowRight />, onClick: onConvert, testId: "lead-convert-open" }] : []),
    ...(extraMore ?? []),
    ...(can?.edit && !closed ? [{ id: "lost", label: t("more.lost"), sub: t("more.lostSub"), icon: <CircleSlash />, onClick: () => void move("lost"), testId: "lead-lost" }] : []),
    ...(can?.remove ? [{ id: "delete", label: t("more.delete"), sub: t("more.deleteSub"), icon: <Trash2 />, onClick: onDelete, danger: true, testId: "lead-delete-open" }] : []),
  ]
  const tile = "min-h-14 flex-[1_1_calc(50%-6px)] items-center py-2 sm:flex-[1_1_calc(50%-6px)]"

  return (
    <div className="flex flex-col gap-4 @container" data-testid="lead-card">
      <PersonHead
        name={lead.contactName} company={lead.company} phone={lead.phone ?? lead.phoneWhatsApp} email={lead.email} points={points} pathLabel={t("lead.pathLabel")} actions={head}
        tags={lead.status === "lost" ? <span className="rounded-full bg-red-100 px-2.5 py-1 text-[13px] font-semibold leading-none text-red-800 dark:bg-red-500/15 dark:text-red-300">{t("lead.stage.lost")}</span> : undefined}
        lastTouch={card ? (card.lastTouch ? touchWords(t, card.lastTouch, moment(card.lastTouch.at)) : null) : undefined}
      />

      {failed && !card && (
        <section role="alert" data-testid="card-failed" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-4">
          <span className="min-w-0 flex-1"><b className="block font-semibold">{t("failed.title")}</b><span className="text-sm text-muted-foreground">{t("failed.why")}</span></span>
          <Button variant="outline" onClick={() => void reload()}>{t("feed.retry")}</Button>
        </section>
      )}
      {!card && !failed && <div role="status" className="grid gap-4 @[900px]:grid-cols-[minmax(0,1fr)_400px]"><span className="h-56 animate-pulse rounded-2xl bg-muted" /><span className="h-56 animate-pulse rounded-2xl bg-muted" /></div>}

      {card && (
        <>
          <div id="card-now" className="grid scroll-mt-24 gap-4 @[900px]:grid-cols-[minmax(0,1fr)_400px]">
            <div data-tour-id="lead-step" className="grid min-w-0">
              {calling ? (
                <CallPanel
                  target={{ kind: "lead", id: lead.id, name: lead.contactName }} phones={phones} outcomes={OUTCOMES} oneOf={["sold", "notSold", "noResult"]} userId={userId} mayTask={Boolean(can?.tasks)} also={report}
                  ways={has("voip") && phones.length > 0 ? <><LeadBrowserCallAction leadId={lead.id} phone={lead.phone} /><LeadManualCallAction leadId={lead.id} phone={lead.phone} /><LeadAiCallAction leadId={lead.id} organizationId={orgId} /></> : undefined}
                  onClose={() => setCalling(false)} onSaved={() => { setCalling(false); changed() }}
                />
              ) : writing ? (
                <section data-testid="card-write" className="flex min-w-0 flex-col justify-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 sm:p-6 dark:border-orange-500/25 dark:bg-orange-500/10">
                  <h2 className="text-xl font-bold leading-snug">{t("write.title")}</h2>
                  <p className="text-[15px] text-muted-foreground">{phones.length > 0 || lead.email ? t("write.hint") : t("write.none")}</p>
                  <div className="flex flex-wrap gap-2">
                    {phones.length > 0 && <Button asChild size="lg" className="h-12 gap-2 px-5 text-base"><a href={`https://wa.me/${digits(lead.phoneWhatsApp || phones[0])}`} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden className="h-5 w-5" />{t("write.whatsapp")}</a></Button>}
                    {lead.email && <Button asChild size="lg" variant="outline" className="h-12 gap-2 px-5 text-base"><a href={`mailto:${lead.email}`}><Mail aria-hidden className="h-5 w-5" />{t("write.email")}</a></Button>}
                    <Button size="lg" variant="ghost" className="h-12" onClick={() => setWriting(false)}>{t("call.back")}</Button>
                  </div>
                </section>
              ) : <MainStep steps={steps} done={done} />}
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <div data-tour-id="lead-mood"><ScoreBox lead={lead} /></div>
              <div data-tour-id="lead-actions" className="flex flex-wrap gap-3">
                <ActionTile testId="card-act-call" className={tile} icon={<Phone />} tint="green" title={t("act.call")} sub="" hint={t("act.callHint")} onClick={startCall} />
                <ActionTile testId="card-act-write" className={tile} icon={<MessageCircle />} tint="orange" title={t("act.write")} sub="" hint={t("act.writeHint")} onClick={write} />
                {meetingClient && <ActionTile testId="card-act-meet" className={tile} icon={<CalendarPlus />} tint="slate" title={t("act.meet")} sub="" hint={t("act.meetHint")} onClick={openMeetings} />}
                {can?.tasks && <ActionTile testId="card-act-task" className={tile} icon={<ListTodo />} tint="slate" title={t("act.task")} sub="" hint={t("act.taskHint")} onClick={openTasks} />}
                <MoreActions items={more} testId="lead-more" className="basis-full sm:flex-[1_1_100%]" triggerClassName="min-h-11" />
              </div>
            </div>
          </div>

          <section data-tour-id="lead-widgets" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-1"><h2 className="text-lg font-bold">{t("lead.widgets")}</h2><span className="text-sm text-muted-foreground">{t("w.here")}</span></div>
            <div className="flex flex-wrap items-stretch gap-4">
              {talk && <ConversationWidget talk={talk} person={{ leadId: lead.id }} draft={draft} onDraft={setDraft} fast={fast} mayReply={Boolean(can?.reply)} onSent={changed} />}
              <WantWidget lead={lead} currency={currency} mayEdit={Boolean(can?.edit)} onSaved={changed} />
              {card.tickets && card.tickets.length > 0 && <TicketsWidget tickets={card.tickets} />}
              {showTasks && <TasksWidget tasks={card.tasks!} about={{ relatedType: "lead", relatedId: lead.id }} userId={userId} mayWrite={Boolean(can?.tasks)} onChanged={changed} />}
              {showMeetings && <MeetingsWidget meetings={card.meetings!} client={meetingClient} onChanged={changed} />}
            </div>
            {absent.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">{t("w.none")}</span>
                {absent.map((one) => <Chip key={one.id} icon={<Plus aria-hidden />} testId={`card-add-${one.id}`} onClick={one.run}>{one.label}</Chip>)}
              </div>
            )}
          </section>
        </>
      )}

      <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_400px]">
        <div data-tour-id="lead-history" className="min-w-0">
          <PersonHistory api={`/api/v1/leads/${lead.id}/timeline`} about={{ relatedType: "lead", relatedId: lead.id }} mayNote={can?.notes ?? false} version={version} onNoted={changed} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">{facts}</div>
      </div>
      {extra}
    </div>
  )
}

/** The score, a word for it, and the parts that raise and lower it most. */
function ScoreBox({ lead }: { lead: LeadOnCard }) {
  const t = useTranslations("personCard")
  const tl = useTranslations("leads")
  const score = Math.min(100, Math.max(0, Math.round(lead.score || 0)))
  const level = score >= 70 ? "strong" : score >= 40 ? "middle" : "weak"
  const lines = lead.scored ? scoreLines(lead.scoreDetails) : []
  return (
    <section data-testid="card-mood" data-level={lead.scored ? level : "unknown"} className="flex items-center gap-4 rounded-2xl border bg-card p-4">
      <Ring percent={lead.scored ? score : 0} color={level === "strong" ? "stroke-emerald-600 dark:stroke-emerald-400" : level === "middle" ? "stroke-amber-500" : "stroke-orange-600"}>
        <span className="text-2xl font-bold tabular-nums">{lead.scored ? score : "–"}</span>
        {lead.scored && <span className="mt-1 text-[13px] text-muted-foreground">/ 100</span>}
      </Ring>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-1 text-base font-semibold leading-tight">{lead.scored ? t(`lead.${level}`) : t("lead.noScore")}<Ask text={t("lead.scoreHint")} /></h2>
        {lines.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-1">
            {lines.map((line) => (
              <li key={line.key} className="flex items-start gap-1.5 text-sm leading-snug">
                {line.value >= 50 ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <X aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />}
                <span className={cn(line.value >= 50 && "text-muted-foreground")}>{getLeadScoreFactorLabel(line.key, tl)}: {line.value}%</span>
              </li>
            ))}
          </ul>
        ) : !lead.scored && <p className="mt-1 text-sm leading-snug text-muted-foreground">{t("lead.noScoreWhy")}</p>}
      </div>
    </section>
  )
}

/** What he asked for, and the note of the one who talked to him — changed in place. */
function WantWidget({ lead, currency, mayEdit, onSaved }: { lead: LeadOnCard; currency: string; mayEdit: boolean; onSaved: () => void }) {
  const t = useTranslations("personCard")
  const tl = useTranslations("leads")
  const { amount } = useMoments()
  const [note, setNote] = useState(lead.notes ?? "")
  const [busy, setBusy] = useState(false)
  // The note may be changed elsewhere (the edit window, by voice); what is being typed here is not thrown away.
  const [seen, setSeen] = useState(lead.notes)
  if (seen !== lead.notes) { if (note === (seen ?? "")) setNote(lead.notes ?? ""); setSeen(lead.notes) }
  const dirty = note.trim() !== (lead.notes ?? "").trim()
  const save = async () => {
    setBusy(true)
    try { await sendJson(`/api/v1/leads/${lead.id}`, "PATCH", { notes: note.trim() || null }); toast.success(t("lead.noteSaved")); onSaved() } catch { toast.error(t("w.failed")) } finally { setBusy(false) }
  }
  const priority = lead.priority && ["low", "medium", "high"].includes(lead.priority) ? tl(`priority${lead.priority[0].toUpperCase()}${lead.priority.slice(1)}` as "priorityLow") : lead.priority
  const rows: Array<[string, string | null]> = [[t("lead.interest"), lead.interest], [t("lead.value"), lead.estimatedValue ? amount(lead.estimatedValue, currency) : null], [t("lead.product"), lead.product], [t("lead.priority"), priority]]
  return (
    <Widget
      id="want" icon="crm" title={t("lead.want")} hint={t("lead.wantHint")}
      foot={mayEdit ? (
        <form className="flex w-full items-end gap-2" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <Textarea id="lead-note" rows={1} value={note} maxLength={5000} onChange={(event) => setNote(event.target.value)} aria-label={t("lead.note")} placeholder={t("lead.note")} className={GROWING_FIELD} />
          {dirty && <Button type="submit" variant="outline" disabled={busy} data-testid="lead-note-save" className={cn(FOOT_BUTTON, "h-11")}>{busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{t("lead.noteSave")}</Button>}
        </form>
      ) : undefined}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {rows.filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-[13px] text-muted-foreground">{label}</dt><dd className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{value}</dd></div>)}
      </dl>
      {!mayEdit && lead.notes && <p className="whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]">{lead.notes}</p>}
    </Widget>
  )
}

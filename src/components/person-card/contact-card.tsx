"use client"

/**
 * The contact's card (owner 2026-12-24: «карта контакта либо лида отстала от развития сильно» → mock-up
 * docs/mockups/contact-lead-cards → «Давай, строй»): who this is and the path, the one thing to do now, how things stand,
 * live widgets where the work is done in place, one history, and the facts beside it.
 *
 * What the card says is decided on the server (src/lib/person-card/model.ts); every press goes to its own section's route
 * and the card is read again.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Cake, CalendarPlus, Check, FileSignature, FileText, Handshake, LifeBuoy, ListTodo, Mail, MessageCircle, Phone, Plus, Wallet } from "lucide-react"
import { toast } from "sonner"
import { BrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { ClickToCallButton } from "@/components/call-widget"
import { DealForm } from "@/components/deal-form"
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"
import { ActionTile, MoreActions, type MoreItem } from "@/components/record-actions/record-actions"
import { Button } from "@/components/ui/button"
import type { CardStep } from "@/lib/person-card/model"
import type { PersonCard } from "@/lib/person-card/read"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { channelName, Chip, sendJson, showBlock, useMoments } from "./kit"
import { CallPanel, MainStep, type OutcomeCode, type StepView } from "./main-step"
import { MoodBox } from "./mood-box"
import { PersonHead, touchWords, usePathPoints } from "./person-head"
import { PersonHistory } from "./history"
import { ConversationWidget, MeetingsWidget, ReviewsWidget, TasksWidget, TicketsWidget } from "./widgets-talk"
import { ContractsWidget, DealsWidget, LoyaltyWidget, MoneyWidget, QuoteWidget, type MoneyForm } from "./widgets-sale"

export interface ContactOnCard { id: string; fullName: string; position?: string | null; email?: string | null; phone?: string | null; phones?: string[]; company?: { id: string; name: string } | null }

const OUTCOMES: Record<string, readonly OutcomeCode[]> = {
  review_call: ["sorry", "willFix", "unhappy", "refund"],
  quote_ask: ["agrees", "discount", "boss", "later"],
  pay: ["willPay", "needsTime", "disputes"],
  other: ["interested", "askedPrice", "callLater", "notInterested"],
}

export function usePersonCard<T = PersonCard>(url: string) {
  const [card, setCard] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++reads.current
    try {
      const response = await fetch(url)
      const body = (await response.json()) as { data?: T }
      if (mine !== reads.current) return
      if (!response.ok || !body.data) throw new Error(String(response.status))
      setCard(body.data); setFailed(false)
    } catch { if (mine === reads.current) setFailed(true) }
  }, [url])
  useEffect(() => { void reload() }, [reload])
  return { card, failed, reload }
}

const digits = (phone: string) => phone.replace(/\D/g, "")

export function ContactCard({ contact, orgId, userId, head, facts, extra, extraMore, onChanged }: {
  /** What this reader may see of the contact: a hidden field is not passed. */
  contact: ContactOnCard
  orgId?: string
  userId?: string | null
  /** The buttons beside the name: the tour, the help, «Redaktə et». */
  head: ReactNode
  /** The facts beside the history; the card adds what it knows: how far the birthday is, and the greeting. */
  facts: (about: { birthday: PersonCard["birthday"]; greet?: () => void }) => ReactNode
  extra?: ReactNode
  extraMore?: MoreItem[]
  onChanged: () => void
}) {
  const t = useTranslations("personCard")
  const router = useRouter()
  const { has } = useOrgModules()
  const { waiting, amount, day, moment } = useMoments()
  const { card, failed, reload } = usePersonCard(`/api/v1/contacts/${contact.id}/card`)
  const points = usePathPoints(card?.path ?? [])
  const [version, setVersion] = useState(0)
  /** Why the call is made: the outcomes offered after it follow the reason. */
  const [call, setCall] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [draft, setDraft] = useState("")
  const [money, setMoney] = useState<MoneyForm>(null)
  const [dealOpen, setDealOpen] = useState(false)
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [asked, setAsked] = useState<{ tasks: boolean; meetings: boolean }>({ tasks: false, meetings: false })

  const changed = () => { setVersion((now) => now + 1); void reload(); onChanged() }
  const phones = [contact.phone, ...(contact.phones ?? [])].filter((phone): phone is string => Boolean(phone?.trim())).filter((phone, index, all) => all.indexOf(phone) === index)
  const can = card?.can
  const talk = card?.conversation ?? null
  const answersHere = Boolean(talk?.answerable && can?.reply)

  const startCall = (reason: string) => { setWriting(false); setCall(reason); requestAnimationFrame(() => document.getElementById("card-now")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })) }
  const answer = (text?: string) => { if (text) setDraft(text); showBlock("chat", "card-answer") }
  const write = () => { if (talk) { showBlock("chat", "card-answer") } else { setCall(null); setWriting(true) } }
  const openTasks = () => { setAsked((now) => ({ ...now, tasks: true })); showBlock("tasks", "card-new-task") }
  const openMeetings = () => { setAsked((now) => ({ ...now, meetings: true })); showBlock("meetings") }
  const openMoney = (form: MoneyForm) => { setMoney(form); showBlock("money") }
  const greet = () => {
    const text = t("chat.fast.greeting")
    if (answersHere) answer(text)
    else if (contact.phone) window.open(`https://wa.me/${digits(contact.phone)}?text=${encodeURIComponent(text)}`, "_blank", "noopener")
    else if (contact.email) window.location.href = `mailto:${contact.email}?body=${encodeURIComponent(text)}`
  }
  const canGreet = answersHere || Boolean(contact.phone || contact.email)
  const finishTask = async (id: string) => { try { await sendJson(`/api/v1/tasks/${id}`, "PATCH", { status: "completed" }); changed() } catch { toast.error(t("w.failed")) } }

  const view = (step: CardStep): StepView => {
    const k = (part: string, values?: Record<string, string | number>) => t(`step.${step.code}.${part}`, values)
    const base = { id: step.code, go: k("go") }
    switch (step.code) {
      case "review_call": return { ...base, title: k("title", { score: step.review.score, max: step.review.max }), quote: step.review.comment, why: step.previous !== null && step.previous > step.review.score ? k("whyFell", { previous: step.previous }) : k("why"), short: k("short"), icon: <Phone aria-hidden />, run: () => startCall("review_call") }
      case "reply": return { ...base, title: k("title", { time: waiting(step.since) }), quote: step.text || null, why: k("why", { channel: channelName(step.channel) }), short: k("short"), icon: <MessageCircle aria-hidden />, run: answersHere ? () => answer() : () => router.push(`/inbox?conversation=${encodeURIComponent(step.conversationId)}`) }
      case "pay": { const debt = amount(step.invoice.due, step.invoice.currency); return { ...base, title: k("title", { amount: debt, days: step.invoice.overdueDays }), why: k("why", { number: step.invoice.number }), short: k("short", { amount: debt }), icon: <Wallet aria-hidden />, run: () => openMoney(contact.email ? "remind" : "pay") } }
      case "quote_ask": return { ...base, title: step.quote.viewCount > 0 ? k("titleSeen", { count: step.quote.viewCount }) : k("titleUnseen"), why: k("why", { number: step.quote.number, amount: amount(step.quote.amount, step.quote.currency), date: step.quote.sentAt ? day(step.quote.sentAt) : "" }), short: k("short"), icon: <Phone aria-hidden />, run: () => startCall("quote_ask") }
      case "ticket": return { ...base, title: k("title"), quote: step.ticket.subject, why: k("why", { number: step.ticket.number }), short: k("short"), icon: <LifeBuoy aria-hidden />, run: () => router.push(`/tickets/${step.ticket.id}`) }
      case "task": return { ...base, title: k(step.task.late ? "titleLate" : "titleToday"), quote: step.task.title, why: k("why"), short: k("short"), icon: <Check aria-hidden />, run: () => void finishTask(step.task.id) }
      case "birthday": return { ...base, title: k(step.inDays === 0 ? "title0" : "title1"), why: k("why"), short: k("short"), icon: <Cake aria-hidden />, run: greet }
      case "first_deal": return { ...base, title: k("title"), why: k("why"), short: k("short"), icon: <Handshake aria-hidden />, run: () => setDealOpen(true) }
      default: return { ...base, title: k("title"), why: k("why"), short: k("short"), icon: <Phone aria-hidden />, run: () => startCall("first_call") }
    }
  }
  // Waiting for the greeting of somebody with no way to reach him is not a thing to do.
  const steps = (card?.steps ?? []).filter((step) => step.code !== "birthday" || canGreet).map(view)
  const next = card?.meetings?.[0]
  const done = next ? t("step.doneMeeting", { when: moment(next.startsAt) }) : t("step.doneWhy")

  const fast = useMemo(() => {
    const codes = card?.steps.map((step) => step.code) ?? []
    return [codes.includes("reply") ? "checking" : null, codes.includes("quote_ask") ? "quote" : null, codes.includes("pay") ? "pay" : null, codes.includes("birthday") ? "greeting" : null, "callYou"]
      .filter((code): code is string => code !== null).slice(0, 3).map((code) => t(`chat.fast.${code}`))
  }, [card?.steps, t])

  const meetingClient = card?.meetings !== null && can?.meetings && contact.phone ? { type: "contact" as const, id: contact.id, name: contact.fullName, phone: contact.phone, email: contact.email ?? null } : null
  const showTasks = Boolean(card?.tasks && (card.tasks.length > 0 || asked.tasks))
  const showMeetings = Boolean(card?.meetings && (card.meetings.length > 0 || (asked.meetings && meetingClient)))
  const showDeals = Boolean(card?.deals?.length)
  const absent = card ? [
    ...(card.deals && !showDeals && can?.deals ? [{ id: "deal", label: t("act.deal"), run: () => setDealOpen(true) }] : []),
    ...(card.meetings && !showMeetings && meetingClient ? [{ id: "meeting", label: t("act.meet"), run: openMeetings }] : []),
    ...(card.tasks && !showTasks && can?.tasks ? [{ id: "task", label: t("act.task"), run: openTasks }] : []),
  ] : []

  const more: MoreItem[] = [
    ...(can?.quotes ? [{ id: "quote", label: t("more.quote"), sub: t("more.quoteSub"), icon: <FileText />, onClick: () => setQuoteOpen(true), testId: "card-more-quote" }] : []),
    ...(can?.contracts ? [{ id: "contract", label: t("more.contract"), sub: t("more.contractSub"), icon: <FileSignature />, onClick: () => router.push(`/contracts/new?contact=${encodeURIComponent(contact.id)}`), testId: "card-more-contract" }] : []),
    ...(can?.tasks && can?.deals ? [{ id: "task", label: t("more.task"), sub: t("more.taskSub"), icon: <ListTodo />, onClick: openTasks, testId: "card-more-task" }] : []),
    ...(extraMore ?? []),
  ]
  const tile = "min-h-14 flex-[1_1_calc(50%-6px)] items-center py-2 sm:flex-[1_1_calc(50%-6px)]"

  return (
    <div className="flex flex-col gap-4 @container" data-testid="contact-card">
      <PersonHead
        name={contact.fullName} role={contact.position} company={contact.company} phone={contact.phone} email={contact.email} points={points} pathLabel={t("head.pathLabel")} actions={head}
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
            <div data-tour-id="contact-step" className="grid min-w-0">
              {call ? (
                <CallPanel
                  key={call} target={{ kind: "contact", id: contact.id, name: contact.fullName }} phones={phones} outcomes={OUTCOMES[call] ?? OUTCOMES.other} userId={userId} mayTask={Boolean(can?.tasks)}
                  ways={has("voip") && contact.phone ? <><BrowserCallAction contactId={contact.id} phone={contact.phone} /><ClickToCallButton phone={contact.phone} contactId={contact.id} contactName={contact.fullName} showLabel label={t("call.byStation")} onError={(said) => toast.error(said)} className="h-11 gap-2 border bg-card px-4" /></> : undefined}
                  onClose={() => setCall(null)} onSaved={() => { setCall(null); changed() }}
                />
              ) : writing ? (
                <section data-testid="card-write" className="flex min-w-0 flex-col justify-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 sm:p-6 dark:border-orange-500/25 dark:bg-orange-500/10">
                  <h2 className="text-xl font-bold leading-snug">{t("write.title")}</h2>
                  <p className="text-[15px] text-muted-foreground">{contact.phone || contact.email ? t("write.hint") : t("write.none")}</p>
                  <div className="flex flex-wrap gap-2">
                    {contact.phone && <Button asChild size="lg" className="h-12 gap-2 px-5 text-base"><a href={`https://wa.me/${digits(contact.phone)}`} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden className="h-5 w-5" />{t("write.whatsapp")}</a></Button>}
                    {contact.email && <Button asChild size="lg" variant="outline" className="h-12 gap-2 px-5 text-base"><a href={`mailto:${contact.email}`}><Mail aria-hidden className="h-5 w-5" />{t("write.email")}</a></Button>}
                    <Button size="lg" variant="ghost" className="h-12" onClick={() => setWriting(false)}>{t("call.back")}</Button>
                  </div>
                </section>
              ) : <MainStep steps={steps} done={done} />}
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <div data-tour-id="contact-mood"><MoodBox mood={card.mood} /></div>
              <div data-tour-id="contact-actions" className="flex flex-wrap gap-3">
                <ActionTile testId="card-act-call" className={tile} icon={<Phone />} tint="green" title={t("act.call")} sub="" hint={t("act.callHint")} onClick={() => startCall(card.steps[0]?.code ?? "other")} />
                <ActionTile testId="card-act-write" className={tile} icon={<MessageCircle />} tint="orange" title={t("act.write")} sub="" hint={t("act.writeHint")} onClick={write} />
                {meetingClient && <ActionTile testId="card-act-meet" className={tile} icon={<CalendarPlus />} tint="slate" title={t("act.meet")} sub="" hint={t("act.meetHint")} onClick={openMeetings} />}
                {can?.deals
                  ? <ActionTile testId="card-act-deal" className={tile} icon={<Handshake />} tint="slate" title={t("act.deal")} sub="" hint={t("act.dealHint")} onClick={() => setDealOpen(true)} />
                  : can?.tasks && <ActionTile testId="card-act-task" className={tile} icon={<ListTodo />} tint="slate" title={t("act.task")} sub="" hint={t("act.taskHint")} onClick={openTasks} />}
                <MoreActions items={more} testId="card-more" className="basis-full sm:flex-[1_1_100%]" triggerClassName="min-h-11" />
              </div>
            </div>
          </div>

          <section data-tour-id="contact-widgets" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-1">
              <h2 className="text-lg font-bold">{t("w.title")}</h2>
              <span className="text-sm text-muted-foreground">{t("w.here")}</span>
            </div>
            <div className="flex flex-wrap items-stretch gap-4 empty:hidden">
              {talk && <ConversationWidget talk={talk} person={{ contactId: contact.id }} draft={draft} onDraft={setDraft} fast={fast} mayReply={Boolean(can?.reply)} onSent={changed} />}
              {card.reviews && card.reviews.length > 0 && <ReviewsWidget reviews={card.reviews} />}
              {card.tickets && card.tickets.length > 0 && <TicketsWidget tickets={card.tickets} />}
              {card.money && <MoneyWidget money={card.money} email={contact.email ?? null} mayPay={Boolean(can?.pay)} form={money} onForm={setMoney} onChanged={changed} />}
              {card.quote && <QuoteWidget quote={card.quote} mayWrite={Boolean(can?.quotes)} />}
              {showDeals && <DealsWidget deals={card.deals!} mayWrite={Boolean(can?.deals)} onNew={() => setDealOpen(true)} onChanged={changed} />}
              {showTasks && <TasksWidget tasks={card.tasks!} about={{ relatedType: "contact", relatedId: contact.id }} userId={userId} mayWrite={Boolean(can?.tasks)} onChanged={changed} />}
              {showMeetings && <MeetingsWidget meetings={card.meetings!} client={meetingClient} onChanged={changed} />}
              {card.contracts && card.contracts.length > 0 && <ContractsWidget contracts={card.contracts} />}
              {card.loyalty && <LoyaltyWidget loyalty={card.loyalty} />}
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
        <div data-tour-id="contact-history" className="min-w-0">
          <PersonHistory api={`/api/v1/contacts/${contact.id}/timeline`} about={{ relatedType: "contact", relatedId: contact.id, contactId: contact.id }} mayNote={can?.notes ?? false} version={version} onNoted={changed} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">{facts({ birthday: card?.birthday ?? null, greet: canGreet ? greet : undefined })}</div>
      </div>
      {extra}

      {dealOpen && <DealForm open onOpenChange={setDealOpen} orgId={orgId} onSaved={() => { setDealOpen(false); changed() }} initialData={{ contactId: contact.id, contact: { id: contact.id, fullName: contact.fullName }, ...(contact.company ? { companyId: contact.company.id, company: contact.company } : {}) }} />}
      {quoteOpen && <QuoteCreateDialog open onOpenChange={setQuoteOpen} initialCustomer={{ kind: "person", id: contact.id, label: contact.fullName, detail: contact.company?.name ?? null, companyId: contact.company?.id ?? null }} onCreated={(id) => router.push(`/quotes/${id}`)} />}
    </div>
  )
}


"use client"

/** What is done with the person: the conversation, his reviews, tasks, meetings and tickets. */
import { useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { CalendarPlus, Check, Loader2, Plus, SendHorizontal } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MeetingDialog } from "@/components/inbox/customer-panel/meeting-dialog"
import { formatDate, formatTime, formatWeekday } from "@/lib/format-date"
import { highScore, lowScore, type CardConversation, type CardMeeting, type CardReview, type CardTask, type CardTicket } from "@/lib/person-card/model"
import { cn } from "@/lib/utils"
import { CardRequestError, channelName, Chip, FOOT_BUTTON, GROWING_FIELD, Pill, sendJson, useMoments, Widget } from "./kit"

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

/* ── The conversation ── */

export function ConversationWidget({ talk, person, draft, onDraft, fast, mayReply, onSent }: {
  talk: CardConversation
  person: { contactId: string } | { leadId: string }
  draft: string
  onDraft: (text: string) => void
  fast: readonly string[]
  mayReply: boolean
  onSent: () => void
}) {
  const t = useTranslations("personCard")
  const { moment, waiting } = useMoments()
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  // One press is one message: the same words sent again after a broken connection carry the same key.
  const operation = useRef<{ text: string; key: string } | null>(null)
  const send = async () => {
    const text = draft.trim()
    if (!text || busy) return
    if (operation.current?.text !== text) operation.current = { text, key: crypto.randomUUID() }
    setBusy(true)
    setRefused(null)
    try {
      await sendJson("/api/v1/inbox", "POST", { to: talk.to, body: text, channel: talk.channel, conversationId: talk.id, ...person, deliveryIdempotencyKey: operation.current.key })
      operation.current = null
      onDraft("")
      toast.success(t("chat.sent"))
      onSent()
    } catch (error) {
      const code = error instanceof CardRequestError ? JSON.stringify(error.body) : ""
      setRefused(/outside_window|24/.test(code) ? t("chat.refusedWindow") : t("chat.refused"))
    } finally { setBusy(false) }
  }
  const open = `/inbox?conversation=${encodeURIComponent(talk.id)}`
  return (
    <Widget
      id="chat" icon="omni" wide title={t("chat.title")} hint={t("chat.hint")}
      pill={talk.waitingSince ? <Pill tone="bad" testId="card-chat-waiting">{t("chat.waiting", { time: waiting(talk.waitingSince) })}</Pill> : <Pill>{channelName(talk.channel)}</Pill>}
      foot={talk.answerable && mayReply ? (
        <form className="flex w-full flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void send() }}>
          <div className="flex flex-wrap gap-2">
            {fast.map((text) => <Chip key={text} hint={t("chat.fastHint")} onClick={() => { onDraft(text); document.getElementById("card-answer")?.focus() }}>{text}</Chip>)}
          </div>
          {refused && <p role="alert" data-testid="card-chat-refused" className="text-sm leading-snug text-red-700 dark:text-red-300">{refused}</p>}
          <div className="flex items-end gap-2">
            <Textarea
              id="card-answer" rows={1} value={draft} aria-label={t("chat.placeholder")} placeholder={t("chat.placeholder")} onChange={(event) => onDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }}
              className={GROWING_FIELD}
            />
            <Button type="submit" variant="outline" disabled={busy || !draft.trim()} data-testid="card-answer-send" className="h-11 gap-2 px-4 font-semibold">{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <SendHorizontal aria-hidden className="h-4 w-4" />}{t("chat.send")}</Button>
          </div>
          <Link href={open} className="w-fit text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{t("chat.inbox")}</Link>
        </form>
      ) : (
        <>
          {!talk.answerable && <span className="w-full text-sm text-muted-foreground">{t("chat.elsewhere")}</span>}
          <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={open}>{t("chat.inbox")}</Link></Button>
        </>
      )}
    >
      <ul className="flex flex-col gap-2">
        {talk.messages.map((message) => (
          <li key={message.id} className={cn("max-w-[86%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-snug [overflow-wrap:anywhere]", message.inbound ? "self-start rounded-bl-md bg-muted" : "self-end rounded-br-md bg-emerald-100 text-emerald-950 dark:bg-emerald-500/20 dark:text-emerald-50")}>
            {message.body || "…"}
            <span className="mt-1 block text-[13px] opacity-75">{[moment(message.at), message.auto ? t("chat.auto") : message.author].filter(Boolean).join(", ")}</span>
          </li>
        ))}
      </ul>
    </Widget>
  )
}

/* ── Reviews ── */

const scoreTone = (review: CardReview): "bad" | "good" | "plain" => (lowScore(review) ? "bad" : highScore(review) ? "good" : "plain")
const SCORE: Record<"bad" | "good" | "plain", string> = {
  bad: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
  good: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  plain: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
}

export function ReviewsWidget({ reviews }: { reviews: readonly CardReview[] }) {
  const t = useTranslations("personCard")
  const { day } = useMoments()
  const last = reviews[0]
  // Only answers on the same scale are drawn as one line: seven of ten and seven of seven are not one step apart.
  const same = reviews.filter((review) => review.max === last.max).slice(0, 4).reverse()
  const before = same.length > 1 ? same[same.length - 2] : null
  const change = before ? last.score - before.score : 0
  return (
    <Widget
      id="reviews" icon="marketing" title={t("rev.title")} hint={t("rev.hint")}
      pill={change !== 0 ? <Pill tone={change < 0 ? "bad" : "good"}>{t(change < 0 ? "rev.fell" : "rev.rose", { n: Math.abs(change) })}</Pill> : undefined}
      foot={<Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/surveys/${last.surveyId}`}>{t("rev.all")}</Link></Button>}
    >
      <ol className="flex items-start">
        {same.map((review, index) => (
          <li key={review.id} className={cn("flex items-start", index > 0 && "flex-1")}>
            {index > 0 && <span aria-hidden className="mt-[22px] h-1 min-w-3 flex-1 rounded-full bg-muted" />}
            <span className="flex w-16 flex-col items-center gap-1 text-center">
              <span className={cn("grid h-12 w-12 place-items-center rounded-2xl text-lg font-bold tabular-nums", SCORE[scoreTone(review)], index === same.length - 1 && "ring-2 ring-current ring-offset-2 ring-offset-card")}>{review.score}</span>
              <span className="text-[13px] leading-tight text-muted-foreground">{day(review.at)}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className={cn("text-[15px] leading-relaxed [overflow-wrap:anywhere]", !last.comment && "text-muted-foreground")}>{last.comment ? `«${last.comment}»` : t("rev.noWords")}</p>
      {before?.comment && <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{day(before.at)}: «{before.comment}»</p>}
    </Widget>
  )
}

/* ── Tasks ── */

export function TasksWidget({ tasks, about, userId, mayWrite, ready, onChanged }: { tasks: readonly CardTask[]; about: { relatedType: "contact" | "lead"; relatedId: string }; userId?: string | null; mayWrite: boolean; /** Tasks given by one press, on the day chosen under them. */ ready?: readonly string[]; onChanged: () => void }) {
  const t = useTranslations("personCard")
  const { day } = useMoments()
  const [title, setTitle] = useState("")
  const [when, setWhen] = useState<"today" | "tomorrow" | "week">("today")
  const [busy, setBusy] = useState<string | null>(null)
  // What was pressed is shown at once; the server's answer replaces it when the card is read again.
  const [ticked, setTicked] = useState<Record<string, boolean>>({})
  const isDone = (task: CardTask) => ticked[task.id] ?? task.done
  const tick = async (task: CardTask) => {
    const done = !isDone(task)
    setTicked((now) => ({ ...now, [task.id]: done }))
    try { await sendJson(`/api/v1/tasks/${task.id}`, "PATCH", { status: done ? "completed" : "todo" }); onChanged() }
    catch { setTicked((now) => ({ ...now, [task.id]: !done })); toast.error(t("w.failed")) }
  }
  const add = async (words = title) => {
    const text = words.trim()
    if (!text || busy) return
    const due = new Date()
    if (when !== "today") due.setDate(due.getDate() + (when === "tomorrow" ? 1 : 7))
    // The end of the working day; today after five — the end of the day itself, or it would be born overdue.
    if (when === "today" && due.getHours() >= 17) due.setHours(23, 59, 0, 0); else due.setHours(18, 0, 0, 0)
    setBusy("new")
    try { await sendJson("/api/v1/tasks", "POST", { title: text.slice(0, 200), dueDate: due.toISOString(), ...about, ...(userId ? { assignedTo: userId } : {}) }); if (words === title) setTitle(""); onChanged() }
    catch { toast.error(t("w.failed")) } finally { setBusy(null) }
  }
  // Three rows of the widget are its work: a long list offers nothing more.
  const offered = (ready ?? []).filter((text) => !tasks.some((task) => task.title === text)).slice(0, Math.max(0, 4 - tasks.length))
  return (
    <Widget
      id="tasks" icon={ready ? "kabinet/approvals" : "boards"} title={t("task.title")} hint={t("task.hint")} pill={tasks.length ? <Pill tone={tasks.every(isDone) ? "good" : tasks.some((task) => task.late && !isDone(task)) ? "bad" : "plain"}>{tasks.filter(isDone).length} / {tasks.length}</Pill> : undefined}
      foot={mayWrite ? (
        <form className="flex w-full flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void add() }}>
          {(title.trim() || ready) && (
            <div className="flex flex-wrap items-center gap-2">
              {!ready && <span className="text-sm text-muted-foreground">{t("task.when")}</span>}
              {(["today", "tomorrow", "week"] as const).map((key) => <Chip key={key} pressed={when === key} onClick={() => setWhen(key)}>{t(`task.${key}`)}</Chip>)}
            </div>
          )}
          <div className="flex gap-2">
            <Input id="card-new-task" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} aria-label={t("task.new")} placeholder={t("task.new")} className="h-11 flex-1 text-[15px]" />
            <Button type="submit" variant="outline" disabled={!title.trim() || busy !== null} data-testid="card-task-add" className="h-11 gap-1.5 px-4"><Plus aria-hidden className="h-4 w-4" />{t("task.add")}</Button>
          </div>
        </form>
      ) : undefined}
    >
      {tasks.length > 0 && (
        <ul className="flex flex-col">
          {tasks.map((task) => {
            const done = isDone(task)
            return (
              <li key={task.id} className="flex items-start gap-3 py-1.5">
                <button
                  type="button" role="checkbox" data-crm-color-role="status" aria-checked={done} disabled={!mayWrite} data-testid={`card-task-${task.id}`} aria-label={t(done ? "task.undone" : "task.done", { title: task.title })} onClick={() => void tick(task)}
                  className={cn("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", done ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/50 hover:border-emerald-600")}
                >{done && <Check aria-hidden className="h-4 w-4" />}</button>
                <span className="min-w-0">
                  <Link href={`/tasks/${task.id}`} className={cn("block text-[15px] font-medium leading-snug underline-offset-4 [overflow-wrap:anywhere] hover:underline", done && "text-muted-foreground line-through")}>{task.title}</Link>
                  <span className={cn("text-[13px]", task.late && !done ? "text-red-700 dark:text-red-300" : "text-muted-foreground")}>{task.due ? (task.late && !done ? t("task.late", { date: day(task.due) }) : day(task.due)) : t("task.noDate")}</span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {ready && mayWrite && offered.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {offered.map((text) => (
            <li key={text}><button type="button" disabled={busy !== null} data-testid="card-task-ready" onClick={() => void add(text)} className={READY_ROW}><Plus aria-hidden className="text-orange-700 dark:text-orange-300" />{text}</button></li>
          ))}
        </ul>
      )}
    </Widget>
  )
}

/** A thing done by one press, as a row of a widget. */
export const READY_ROW = "flex min-h-11 w-full items-center gap-2.5 rounded-xl border bg-card px-3.5 py-2 text-left text-[15px] font-medium leading-snug transition-colors hover:border-foreground/30 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&_svg]:h-[18px] [&_svg]:w-[18px] [&_svg]:shrink-0"

/* ── Meetings ── */

export function MeetingsWidget({ meetings, client, onChanged }: { meetings: readonly CardMeeting[]; client: { type: "contact" | "lead"; id: string; name: string; phone: string; email: string | null } | null; onChanged: () => void }) {
  const t = useTranslations("personCard")
  const { locale } = useMoments()
  const [day, setDay] = useState<string | null>(null)
  const week = Array.from({ length: 7 }, (_, index) => { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + index); return date })
  const taken = new Set(meetings.map((meeting) => localDay(new Date(meeting.startsAt))))
  return (
    <Widget id="meetings" icon="meetings" title={t("meet.title")} hint={t("meet.hint")}>
      {meetings.map((meeting) => (
        <div key={meeting.id} className="flex items-center gap-3">
          <span className="flex w-14 shrink-0 flex-col overflow-hidden rounded-xl border text-center">
            <span className="bg-orange-700 py-0.5 text-[13px] font-semibold text-white">{formatDate(meeting.startsAt, locale, { month: "short" })}</span>
            <span className="py-1 text-xl font-bold leading-none tabular-nums">{new Date(meeting.startsAt).getDate()}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-lg font-bold leading-tight tabular-nums">{formatTime(meeting.startsAt, locale)}</span>
            <span className="block text-[15px] leading-snug">{meeting.title}</span>
            {meeting.host && <span className="block text-[13px] text-muted-foreground">{meeting.host}</span>}
          </span>
        </div>
      ))}
      {client && (
        <div className="mt-auto flex flex-col gap-2">
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarPlus aria-hidden className="h-4 w-4" />{t("meet.pick")}</span>
          <div className="grid grid-cols-7 gap-1">
            {week.map((date) => {
              const key = localDay(date)
              return (
                <button
                  key={key} type="button" data-testid={`card-day-${key}`} aria-label={t("meet.on", { date: formatDate(date, locale, { day: "numeric", month: "long" }) })} onClick={() => setDay(key)}
                  className="relative flex min-h-12 flex-col items-center justify-center rounded-xl bg-muted/70 text-[15px] font-semibold leading-tight transition-colors hover:bg-foreground hover:text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="text-[12px] font-medium opacity-75">{formatWeekday(date, locale)}</span>{date.getDate()}
                  {taken.has(key) && <span aria-hidden className="absolute bottom-1 h-1.5 w-1.5 rounded-full bg-orange-600" />}
                </button>
              )
            })}
          </div>
          <MeetingDialog open={day !== null} day={day ?? undefined} onOpenChange={(open) => { if (!open) { setDay(null); onChanged() } }} client={client} />
        </div>
      )}
    </Widget>
  )
}

/* ── Tickets ── */

export function TicketsWidget({ tickets }: { tickets: readonly CardTicket[] }) {
  const t = useTranslations("personCard")
  const { day } = useMoments()
  return (
    <Widget id="tickets" icon="support" title={t("tic.title")} hint={t("tic.hint")} pill={<Pill tone={tickets.some((ticket) => ticket.late) ? "bad" : "warn"}>{t("tic.open", { n: tickets.length })}</Pill>}>
      <ul className="flex flex-col gap-2.5">
        {tickets.map((ticket) => (
          <li key={ticket.id} className="min-w-0">
            <Link href={`/tickets/${ticket.id}`} className="block text-[15px] font-medium leading-snug underline-offset-4 [overflow-wrap:anywhere] hover:underline">{ticket.subject}</Link>
            <span className={cn("text-[13px]", ticket.late ? "text-red-700 dark:text-red-300" : "text-muted-foreground")}>{ticket.number} · {ticket.late ? t("tic.late") : day(ticket.at)}</span>
          </li>
        ))}
      </ul>
    </Widget>
  )
}

"use client"

/**
 * A meeting is made where it is needed (owner 2026-12-25): a day, a free hour, one button. The hours are read when a day is
 * pressed, not with every opened card: the answer may ask the host's own calendar. Everything else a booking can carry —
 * the host, extras, a note — is in the full window, one press away.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { CalendarCheck, Clock, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { BOOKING_ERROR_KEYS } from "@/components/booking/booking-meeting-actions"
import { MeetingDialog } from "@/components/inbox/customer-panel/meeting-dialog"
import { Button } from "@/components/ui/button"
import { Select } from "@/components/ui/select"
import { bookingRequestIdentity, completeBookingRequest } from "@/lib/booking/client-identity"
import { formatDate, formatTime, formatWeekday } from "@/lib/format-date"
import type { CardMeeting } from "@/lib/person-card/model"
import { cn } from "@/lib/utils"
import { FOOT_BUTTON, Pill, useMoments, Widget } from "./kit"

export interface MeetingClient { type: "contact" | "lead"; id: string; name: string; phone: string; email: string | null }
interface Context { timezone: string; pages: Array<{ id: string; title: string; hostIds: string[]; isActive: boolean }> }
interface Slot { startsAt: string }

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
/** So many hours stand at once; the rest of a long day waits behind a word. */
const HOURS_SHOWN = 8
const TEAL = "bg-teal-50 text-teal-900 dark:bg-teal-500/15 dark:text-teal-100"

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" })
  const body = (await response.json().catch(() => null)) as { data?: T; code?: string } | null
  if (!response.ok || !body?.data) throw new Error(body?.code ?? String(response.status))
  return body.data
}

export function LeadMeetings({ meetings, client, wanted, onChanged }: {
  meetings: readonly CardMeeting[]
  /** null — nobody can be booked: no number, or no right to. */
  client: MeetingClient | null
  /** Grows when the card's main button asks for a meeting: the first day opens by itself. */
  wanted: number
  onChanged: () => void
}) {
  const t = useTranslations("personCard")
  const { locale } = useMoments()
  return (
    <Widget
      id="meetings" icon="meetings" title={t("meet.title")} hint={t("meet.hintHere")} pill={meetings.length ? <Pill tone="good">{t("meet.set")}</Pill> : undefined}
    >
      {meetings.map((meeting) => (
        <div key={meeting.id} className={cn("flex flex-wrap items-center gap-3.5 rounded-2xl p-3.5", TEAL)}>
          <span className="w-14 shrink-0 overflow-hidden rounded-xl bg-card text-center text-foreground">
            <span className="block bg-teal-700 py-0.5 text-[13px] font-semibold text-white">{formatDate(meeting.startsAt, locale, { month: "short" })}</span>
            <span className="block py-1 text-2xl font-bold leading-none tabular-nums">{new Date(meeting.startsAt).getDate()}</span>
          </span>
          <span className="min-w-0 flex-[1_1_140px]">
            <span className="block text-lg font-bold leading-tight tabular-nums first-letter:uppercase">{formatWeekday(meeting.startsAt, locale)}, {formatTime(meeting.startsAt, locale)}</span>
            <span className="block text-[15px] leading-snug [overflow-wrap:anywhere]">{meeting.title}</span>
            {meeting.host && <span className="block text-sm opacity-80">{meeting.host}</span>}
          </span>
          <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/meetings?booking=${encodeURIComponent(meeting.id)}`}>{t("meet.open")}</Link></Button>
        </div>
      ))}
      {client && <Picker client={client} wanted={wanted} more={meetings.length > 0} taken={meetings.map((meeting) => localDay(new Date(meeting.startsAt)))} onBooked={onChanged} />}
    </Widget>
  )
}

function Picker({ client, wanted, more, taken, onBooked }: { client: MeetingClient; wanted: number; /** There is a meeting already: another one is offered quietly. */ more: boolean; taken: readonly string[]; onBooked: () => void }) {
  const t = useTranslations("personCard")
  const tb = useTranslations("booking")
  const ti = useTranslations("inboxPanel")
  const { locale } = useMoments()
  const queries = useQueryClient()
  const week = Array.from({ length: 7 }, (_, index) => { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + index); return date })
  const [day, setDay] = useState<string | null>(null)
  const [chosenPage, setPage] = useState<string | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [full, setFull] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const pick = (next: string) => { setDay(next); setStart(null); setAll(false); setRefused(null) }
  useEffect(() => { if (wanted > 0) setDay((now) => now ?? localDay(new Date())) }, [wanted])

  const context = useQuery({ queryKey: ["inbox-panel-booking-context"], enabled: day !== null, retry: false, queryFn: ({ signal }) => read<Context>("/api/v1/bookings/context", signal) })
  const pages = context.data?.pages.filter((page) => page.isActive && page.hostIds.length > 0) ?? []
  const pageId = pages.some((page) => page.id === chosenPage) ? chosenPage : pages[0]?.id ?? null
  const free = useQuery({
    queryKey: ["booking-create-slots", pageId, day, ""], enabled: day !== null && pageId !== null, retry: false,
    queryFn: ({ signal }) => read<{ days: Array<{ slots: Slot[] }> }>(`/api/v1/bookings/availability?${new URLSearchParams({ pageId: pageId!, day: day! })}`, signal),
  })
  const slots = free.data?.days.flatMap((item) => item.slots) ?? []
  const clock = (iso: string) => formatTime(iso, locale, { hour: "2-digit", minute: "2-digit", timeZone: context.data?.timezone })
  const reading = context.isFetching || free.isFetching

  const book = async () => {
    if (!start || !pageId || busy) return
    setBusy(true)
    setRefused(null)
    try {
      const request = { startsAt: start, name: client.name, phone: client.phone, email: client.email ?? "", note: "", client: { type: client.type, id: client.id } }
      const identity = await bookingRequestIdentity(`staff-create:${pageId}`, { ...request, hostUserId: null })
      const response = await fetch("/api/v1/bookings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...request, ...identity, pageId, locale }) })
      const body = (await response.json().catch(() => ({}))) as { success?: boolean; code?: string }
      if (!response.ok || !body.success) {
        setRefused(tb(BOOKING_ERROR_KEYS[body.code ?? ""] ?? "errSave"))
        if (body.code === "SLOT_TAKEN") { setStart(null); void free.refetch() }
        return
      }
      completeBookingRequest(`staff-create:${pageId}`)
      toast.success(ti("meetingSaved"))
      // The hour is taken now: left chosen, one more press would book it a second time.
      setDay(null)
      setStart(null)
      void queries.invalidateQueries({ queryKey: ["booking-create-slots"] })
      onBooked()
    } catch { setRefused(tb("commandUnconfirmed")) } finally { setBusy(false) }
  }

  return (
    <>
      {more && <p className="mt-1 text-sm text-muted-foreground">{t("meet.another")}</p>}
      <div className="grid grid-cols-7 gap-1.5" role="group" aria-label={t("meet.pick")}>
        {week.map((date) => {
          const key = localDay(date)
          return (
            <button
              key={key} type="button" data-crm-color-role="toggle" data-testid={`card-day-${key}`} aria-pressed={day === key} aria-label={formatDate(date, locale, { day: "numeric", month: "long" })} onClick={() => pick(key)}
              className={cn("relative flex min-h-14 flex-col items-center justify-center rounded-xl border leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", day === key ? "border-transparent bg-teal-700 text-white" : "hover:border-foreground/30 hover:bg-muted/50")}
            >
              <span className={cn("text-[12px] font-medium", day !== key && "text-muted-foreground")}>{formatWeekday(date, locale)}</span>
              <span className="text-lg font-bold tabular-nums">{date.getDate()}</span>
              {taken.includes(key) && <span aria-hidden className={cn("absolute bottom-1 h-1.5 w-1.5 rounded-full", day === key ? "bg-white" : "bg-teal-700 dark:bg-teal-300")} />}
            </button>
          )
        })}
      </div>
      {pages.length > 1 && <Select aria-label={t("meet.what")} data-testid="card-meet-page" value={pageId ?? ""} onChange={(event) => { setPage(event.target.value); setStart(null); setRefused(null) }} className="h-10 text-[15px]">{pages.map((page) => <option key={page.id} value={page.id}>{page.title}</option>)}</Select>}
      {day === null ? !more && <p className={cn("flex min-h-24 flex-1 items-center justify-center gap-2.5 rounded-2xl px-4 py-3 text-center text-[15px] font-medium leading-snug", TEAL)}><Clock aria-hidden className="h-5 w-5 shrink-0" />{t("meet.first")}</p>
        : reading ? <span role="status" aria-label={ti("meetingLoading")} className="grid grid-cols-4 gap-1.5">{Array.from({ length: HOURS_SHOWN }, (_, index) => <span key={index} className="h-10 animate-pulse rounded-xl bg-muted" />)}</span>
        : context.isError ? <p role="alert" className="text-[15px] text-muted-foreground">{ti("meetingNoAccess")}</p>
        : pages.length === 0 ? <p className="text-[15px] leading-relaxed text-muted-foreground">{ti("meetingNoServices")} <Link href="/meetings/services" className="font-medium text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{ti("meetingServicesLink")}</Link></p>
        : free.isError ? <p role="alert" className="text-[15px] text-muted-foreground">{tb(BOOKING_ERROR_KEYS[free.error.message] ?? "errLoad")}</p>
        : slots.length === 0 ? <p className="text-[15px] leading-relaxed text-muted-foreground">{t("meet.noHours")}</p>
        : (
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={tb("chooseTime")}>
            {(all ? slots : slots.slice(0, HOURS_SHOWN)).map((slot) => (
              <button
                key={slot.startsAt} type="button" data-crm-color-role="toggle" data-testid="card-hour" aria-pressed={start === slot.startsAt} onClick={() => { setStart(slot.startsAt); setRefused(null) }}
                className={cn("min-h-10 rounded-xl border text-[15px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", start === slot.startsAt ? cn("border-teal-700 dark:border-teal-300", TEAL) : "hover:border-foreground/30 hover:bg-muted/50")}
              >{clock(slot.startsAt)}</button>
            ))}
          </div>
        )}
      {refused && <p role="alert" data-testid="card-meet-refused" className="text-sm leading-snug text-red-700 dark:text-red-300">{refused}</p>}
      {(day !== null || !more) && <div className="mt-auto flex flex-col gap-1.5 pt-1">
        <Button variant="outline" disabled={!start || busy} data-testid="card-meet-book" onClick={() => void book()} className={cn("h-11 gap-2 text-[15px] font-semibold", start && "border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-200")}>
          {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <CalendarCheck aria-hidden className="h-4 w-4" />}{start ? t("meet.book", { date: formatDate(start, locale, { day: "numeric", month: "long", timeZone: context.data?.timezone }), time: clock(start) }) : t("meet.pickBoth")}
        </Button>
        {pages.length > 0 && (
          <span className="flex flex-wrap justify-between gap-x-4">
            {!all && slots.length > HOURS_SHOWN && !reading && <button type="button" data-testid="card-hours-all" onClick={() => setAll(true)} className={WORD}>{t("meet.allHours", { n: slots.length })}</button>}
            <button type="button" data-testid="card-meet-full" onClick={() => setFull(true)} className={WORD}>{t("meet.full")}</button>
          </span>
        )}
      </div>}
      <MeetingDialog open={full} day={day ?? undefined} client={client} onOpenChange={(open) => { if (!open) { setFull(false); onBooked() } }} />
    </>
  )
}
const WORD = "min-h-8 w-fit rounded text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

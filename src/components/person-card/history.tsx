"use client"

/** One history: a line to write what happened, the kinds as filters, and every row opening in place. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Banknote, CalendarCheck, ChevronDown, ClipboardList, FileText, Handshake, LifeBuoy, Loader2, Mail, MessageCircle, Phone, PhoneMissed, Repeat, Star, StickyNote, Ticket, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { formatTime } from "@/lib/format-date"
import type { FeedGroup, FeedItem } from "@/lib/person-card/feed"
import { cn } from "@/lib/utils"
import { Ask, channelName, Chip, FOOT_BUTTON, GROWING_FIELD, sendJson, useMoments, WALL_PANEL } from "./kit"

const ICON: Record<FeedItem["kind"], ReactNode> = {
  call: <Phone />, message: <MessageCircle />, email: <Mail />, note: <StickyNote />, task: <ClipboardList />, ticket: <LifeBuoy />, deal: <Handshake />, quote: <FileText />, contract: <FileText />,
  invoice: <Banknote />, payment: <Banknote />, meeting: <CalendarCheck />, event: <Ticket />, review: <Star />, form: <FileText />, converted: <Repeat />, points: <Star />,
}
const TINT: Record<FeedItem["tone"], string> = {
  plain: "bg-muted text-muted-foreground",
  good: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  bad: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  warn: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
}

function useRowWords() {
  const t = useTranslations("personCard")
  const { amount, moment } = useMoments()
  return (item: FeedItem): { title: string; sub: string | null } => {
    const { meta } = item
    const money = typeof meta.amount === "number" && meta.amount > 0 && typeof meta.currency === "string" ? amount(meta.amount, meta.currency) : null
    const title = item.title ?? ""
    const k = (key: string, values?: Record<string, string | number>) => t(`feed.kind.${key}`, values)
    switch (item.kind) {
      case "call": return { title: meta.answered ? k("callTalked", { minutes: String(meta.minutes ?? 0) }) : k(meta.direction === "inbound" ? "callMissedIn" : "callMissedOut"), sub: item.title }
      case "message": return { title: Number(meta.count ?? 1) > 1 ? k("messages", { channel: channelName(String(meta.channel ?? "")), n: Number(meta.count) }) : k(meta.direction === "inbound" ? "messageIn" : "messageOut", { channel: channelName(String(meta.channel ?? "")) }), sub: null }
      case "email": return { title: k(meta.campaign ? "emailCampaign" : meta.direction === "inbound" ? "emailIn" : "emailOut"), sub: item.title }
      // A call promised for an hour keeps its hour: the promise is the point of the row.
      case "note": return { title: title || k("note"), sub: typeof meta.scheduledAt === "string" ? t("feed.planned", { when: moment(meta.scheduledAt) }) : null }
      case "task": return { title: k("task", { title }), sub: null }
      case "ticket": return { title: k("ticket", { number: String(meta.number ?? "") }), sub: item.title }
      case "deal": {
        const to = String(meta.to ?? "")
        if (meta.change === "stage") return { title: k("dealStage", { stage: to }), sub: title }
        if (meta.change === "value") return { title: k("dealValue", { value: typeof meta.currency === "string" ? amount(Number(to), meta.currency) : to }), sub: title }
        if (meta.change === "owner") return { title: k("dealOwner"), sub: title }
        return { title: k("deal", { title }), sub: money }
      }
      case "quote": return { title: k(`quote_${meta.step}`, { number: title }), sub: money }
      case "contract": return { title: k("contract", { number: String(meta.number ?? "") }), sub: item.title }
      case "invoice": return { title: k("invoice", { number: title }), sub: money }
      case "payment": return { title: k("payment", { amount: money ?? "" }), sub: item.title }
      case "meeting": return { title: k(meta.status === "no_show" ? "meeting_no_show" : meta.status === "cancelled" ? "meeting_cancelled" : "meeting", { title }), sub: null }
      case "event": return { title: k(meta.status === "attended" ? "event_attended" : "event", { title }), sub: null }
      case "review": return { title: typeof meta.score === "number" ? k("review", { score: meta.score, max: Number(meta.max) }) : k("reviewNoScore"), sub: item.title }
      case "form": return { title: k("form"), sub: item.title }
      default: return { title: k("converted"), sub: null }
    }
  }
}

/** An invoice's or a payment's day carries no hour; «00:00» would be read as one. */
const atMidnight = (iso: string) => { const at = new Date(iso); return (at.getHours() === 0 && at.getMinutes() === 0) || /T00:00:00/.test(iso) }

const dayKey = (iso: string) => new Date(iso).toDateString()

export function PersonHistory({ api, about, mayNote, version, wide, onNoted }: {
  /** `/api/v1/contacts/<id>/timeline`, or the lead's. */
  api: string
  about: { relatedType: "contact" | "lead"; relatedId: string; contactId?: string }
  mayNote: boolean
  /** Grows when something was done on the card: the first page is read again. */
  version: number
  /** The whole width of the card: the note is written beside the heading. */
  wide?: boolean
  onNoted: () => void
}) {
  const t = useTranslations("personCard")
  const words = useRowWords()
  const { day, locale } = useMoments()
  const [group, setGroup] = useState<FeedGroup | null>(null)
  const [groups, setGroups] = useState<FeedGroup[]>([])
  const [items, setItems] = useState<FeedItem[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [state, setState] = useState<"idle" | "more" | "failed">("idle")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  // Only the newest reading is applied: an answer to the filter left a moment ago must not cover this one.
  const reads = useRef(0)

  const read = useCallback(async (kind: FeedGroup | null, before: string | null) => {
    const mine = ++reads.current
    if (before) setState("more")
    try {
      const query = new URLSearchParams({ ...(kind ? { group: kind } : {}), ...(before ? { before } : {}) }).toString()
      const response = await fetch(`${api}${query ? `?${query}` : ""}`)
      const body = (await response.json()) as { success?: boolean; data?: { items: FeedItem[]; next: string | null; groups: FeedGroup[] } }
      if (mine !== reads.current) return
      if (!response.ok || !body.data) throw new Error(String(response.status))
      const page = body.data
      setItems((now) => (before && now ? [...now, ...page.items.filter((item) => !now.some((one) => one.id === item.id))] : page.items))
      setNext(page.next)
      setGroups(page.groups)
      setState("idle")
    } catch { if (mine === reads.current) setState("failed") }
  }, [api])
  useEffect(() => { void read(group, null) }, [read, group, version])

  const save = async () => {
    const text = note.trim()
    if (!text || saving) return
    setSaving(true)
    try {
      const [first, ...rest] = text.split("\n")
      const long = first.length > 160
      await sendJson("/api/v1/activities", "POST", { type: "note", subject: long ? `${first.slice(0, 157)}…` : first, description: long ? text : rest.join("\n").trim() || undefined, ...about })
      setNote(""); toast.success(t("feed.noted")); onNoted()
    } catch { toast.error(t("w.failed")) } finally { setSaving(false) }
  }

  let shownDay = ""
  let leadShown = false
  return (
    <section id="card-history" data-testid="card-history" className={cn("flex min-w-0 flex-col bg-card", wide ? WALL_PANEL : "gap-4 rounded-2xl border p-4 sm:p-5")}>
      <div className={wide ? "flex flex-wrap items-center gap-x-5 gap-y-3" : "contents"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <h2 className={cn("flex items-center text-lg font-bold", wide ? "gap-3" : "gap-1")}>{wide && <img src="/icons/kabinet/clock.svg" alt="" className="h-11 w-11" />}{t("feed.title")}<Ask text={t("feed.hint")} /></h2>
      {mayNote && (
        <form className={cn("flex items-end gap-2", wide && "min-w-0 flex-[1_1_360px]")} onSubmit={(event) => { event.preventDefault(); void save() }}>
          <Textarea id="card-note" rows={1} value={note} onChange={(event) => setNote(event.target.value)} aria-label={t("feed.kind.note")} placeholder={t("feed.note")} className={GROWING_FIELD} />
          <Button type="submit" variant="outline" disabled={saving || !note.trim()} data-testid="card-note-save" className="h-11 gap-2 px-4 font-semibold">{saving && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{t("feed.write")}</Button>
        </form>
      )}
      </div>
      {groups.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {[null, ...groups].map((one) => <Chip key={one ?? "all"} pressed={group === one} testId={`card-feed-${one ?? "all"}`} onClick={() => { setOpen(null); setGroup(one) }}>{one === null ? t("feed.all") : t(one === "note" ? "feed.notes" : `feed.${one}`)}</Chip>)}
        </div>
      )}
      {items === null && state !== "failed" && <div role="status" className="flex flex-col gap-3" aria-label={t("feed.title")}>{[0, 1, 2].map((row) => <span key={row} className="h-12 animate-pulse rounded-xl bg-muted" />)}</div>}
      {items?.length === 0 && state === "idle" && <p className="py-4 text-[15px] text-muted-foreground">{t("feed.empty")}</p>}
      {items && items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((item) => {
            const { title, sub } = words(item)
            const key = dayKey(item.at)
            const heading = key !== shownDay ? day(item.at) : null
            shownDay = key
            const leadLine = item.lead && !leadShown
            leadShown ||= item.lead
            const long = (item.text?.length ?? 0) > 110
            const openable = Boolean(item.href) || long
            const opened = open === item.id
            const body = (
              <>
                <span aria-hidden className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl [&_svg]:h-5 [&_svg]:w-5", TINT[item.tone])}>{item.kind === "call" && !item.meta.answered ? <PhoneMissed /> : ICON[item.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{title}</span>
                    <time dateTime={item.at} className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{atMidnight(item.at) ? "" : formatTime(item.at, locale)}</time>
                  </span>
                  {(sub || item.by) && <span className="block text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">{[sub, item.by].filter(Boolean).join(" · ")}</span>}
                  {item.text && <span className={cn("mt-1 block whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]", !opened && "line-clamp-2")}>{item.text}</span>}
                </span>
                {openable && <ChevronDown aria-hidden className={cn("mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform", opened && "rotate-180")} />}
              </>
            )
            return (
              <li key={item.id} data-testid="card-feed-row" data-kind={item.kind} data-lead={item.lead || undefined}>
                {leadLine && <p data-testid="card-feed-lead" className="mb-1 mt-4 flex items-center gap-2 rounded-xl bg-orange-50 px-3 py-2 text-sm font-medium text-orange-900 dark:bg-orange-500/10 dark:text-orange-200"><Undo2 aria-hidden className="h-4 w-4 shrink-0" />{t("feed.lead")}</p>}
                {heading && <p className="mb-1 mt-3 text-sm font-semibold text-muted-foreground first-letter:uppercase">{heading}</p>}
                {openable
                  ? <button type="button" aria-expanded={opened} onClick={() => setOpen(opened ? null : item.id)} className="flex w-full items-start gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</button>
                  : <div className="flex items-start gap-3 p-2">{body}</div>}
                {opened && item.href && <Link href={item.href} className="mb-2 ml-[60px] inline-flex items-center gap-1.5 rounded text-sm font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{t("feed.full")}<ArrowRight aria-hidden className="h-4 w-4" /></Link>}
              </li>
            )
          })}
        </ul>
      )}
      {state === "failed" && <div role="alert" className="flex flex-wrap items-center gap-3 text-[15px]"><span>{t("feed.failed")}</span><Button variant="outline" size="sm" className={FOOT_BUTTON} onClick={() => { setState("idle"); void read(group, null) }}>{t("feed.retry")}</Button></div>}
      {next && state !== "failed" && <Button variant="outline" disabled={state === "more"} data-testid="card-feed-more" onClick={() => void read(group, next)} className="h-10 w-fit gap-2">{state === "more" && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{t("feed.more")}</Button>}
    </section>
  )
}

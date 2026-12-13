"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AtSign, Bell, Check, Download, Lock, MessageCircle, Paperclip, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { formatDate, formatTime } from "@/lib/format-date"
import { insertMention, mentionCandidates, mentionedIds, mentionQueryAt } from "@/lib/tasks/mentions"
import {
  DISCUSSION_FILE_ACCEPT,
  excerpt,
  fileRefusal,
  FILES_PER_MESSAGE,
  isPicture,
  mentionPieces,
  MESSAGE_MAX,
  type DiscussionFile,
  type DiscussionMessage,
  type DiscussionPerson,
  type DiscussionRecord,
} from "@/lib/discussions/model"
import type { Discussion, OutgoingMessage, SendProblem } from "./use-discussion"
import type { PanelPlace } from "./record-discussion"

const AVATAR = ["bg-[#334155]", "bg-[#9d174d]", "bg-[#0f766e]", "bg-[#1d4ed8]", "bg-[#6d28d9]", "bg-[#92400e]", "bg-[#3f6212]", "bg-[#155e75]"]
const MINE = "border-[#fbdcc6] bg-[#fff3ea] dark:border-[#54382a] dark:bg-[#33231a]"
const ACCENT = "text-[#a03f09] dark:text-[#fdba74]"

/** The same person has the same colour everywhere. */
function avatarColour(id: string): string {
  let sum = 0
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 9973
  return AVATAR[sum % AVATAR.length]
}
const messageIn = (feed: HTMLElement | null, id: string) =>
  [...(feed?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])].find((one) => one.dataset.messageId === id) ?? null
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0] ?? "").join("").toLocaleUpperCase("az") || "?"

function Avatar({ person, small }: { person: DiscussionPerson | null; small?: boolean }) {
  const name = person?.name ?? ""
  return (
    <span title={name || undefined} aria-hidden="true" className={cn("grid shrink-0 place-items-center rounded-full font-bold text-white", person ? avatarColour(person.id) : "bg-[#64748b]", small ? "h-[26px] w-[26px] text-[10.5px]" : "h-8 w-8 text-xs")}>
      {initials(name)}
    </span>
  )
}

function fileSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
const extensionOf = (name: string) => (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "").slice(0, 4).toUpperCase()
function fileColour(name: string): string {
  const extension = extensionOf(name)
  if (extension === "PDF") return "bg-[#fde8e8] text-[#b91c1c] dark:bg-[#472020] dark:text-[#fca5a5]"
  if (extension.startsWith("DOC")) return "bg-[#e0ecff] text-[#1d4ed8] dark:bg-[#1e2f52] dark:text-[#93c5fd]"
  if (extension.startsWith("XLS") || extension === "CSV") return "bg-[#dcfce7] text-[#166534] dark:bg-[#17362a] dark:text-[#86efac]"
  return "bg-muted text-muted-foreground"
}

/** Words of a message: people it called stand out, an address can be opened. */
function MessageText({ text, mentions }: { text: string; mentions: readonly DiscussionPerson[] }) {
  return (
    <>
      {mentionPieces(text, mentions).map((piece, index) =>
        piece.mention ? <span key={index} className={cn("font-bold", ACCENT)}>{piece.text}</span>
          : piece.text.split(/(https?:\/\/[^\s<>"«»]+[^\s<>"«».,;:!?)])/g).map((part, at) =>
            at % 2 === 1
              ? <a key={`${index}-${at}`} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 [overflow-wrap:anywhere]">{part}</a>
              : part))}
    </>
  )
}

/** The gate hands one person only a few files at a time; a refused picture waits and asks again. */
function Picture({ file }: { file: DiscussionFile }) {
  const [attempt, setAttempt] = useState(0)
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (retry.current) clearTimeout(retry.current) }, [])
  return (
    <a href={file.url} target="_blank" rel="noreferrer" title={file.name} data-testid="discussion-picture" className="mt-1.5 block overflow-hidden rounded-lg border bg-muted first:mt-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={attempt ? `${file.url}?try=${attempt}` : file.url}
        alt={file.name}
        loading="lazy"
        onError={() => { if (attempt < 6) retry.current = setTimeout(() => setAttempt((n) => n + 1), 700 * (attempt + 1) + Math.floor(Math.random() * 500)) }}
        className="max-h-56 min-h-16 w-full object-cover"
      />
    </a>
  )
}

function FileRow({ name, detail, href, children }: { name: string; detail: string; href?: string; children?: ReactNode }) {
  const body = (
    <>
      <span aria-hidden="true" className={cn("grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[7px] text-[10.5px] font-bold", fileColour(name))}>{extensionOf(name)}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]">{name}</span>
        <span className="block text-[12.5px] text-muted-foreground">{detail}</span>
      </span>
    </>
  )
  return (
    <span className="mt-1.5 flex items-center gap-2.5 rounded-[9px] border bg-card px-2.5 py-2 first:mt-0" data-testid="discussion-file">
      {href ? <a href={href} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2.5 text-foreground">{body}</a> : body}
      {children}
    </span>
  )
}

const dayKey = (iso: string) => { const at = new Date(iso); return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}` }

/** A message waiting in the composer: what is answered, what is edited, a file — with the way to take it back. */
function Held({ title, text, action, onCancel }: { title: string; text?: string; action: string; onCancel: () => void }) {
  return (
    <div className="mb-1.5 flex items-start gap-2 rounded-lg bg-muted px-2.5 py-1.5 text-[13px]" data-testid="discussion-held">
      <div className="min-w-0 flex-1">
        <span className="block font-semibold [overflow-wrap:anywhere]">{title}</span>
        {text && <span className="block text-muted-foreground [overflow-wrap:anywhere]">{text}</span>}
      </div>
      <button type="button" onClick={onCancel} className="shrink-0 font-semibold text-muted-foreground hover:text-foreground">{action}</button>
    </div>
  )
}

const ACTIONS =
  "flex gap-3.5 text-[13px] font-semibold text-muted-foreground min-h-[26px] items-center mt-0.5 " +
  "[@media(hover:hover)]:absolute [@media(hover:hover)]:-bottom-4 [@media(hover:hover)]:right-2 [@media(hover:hover)]:z-[1] [@media(hover:hover)]:mt-0 [@media(hover:hover)]:whitespace-nowrap " +
  "[@media(hover:hover)]:rounded-lg [@media(hover:hover)]:border [@media(hover:hover)]:bg-card [@media(hover:hover)]:px-2.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:shadow-sm " +
  "[@media(hover:hover)]:group-hover/message:opacity-100 [@media(hover:hover)]:group-focus-within/message:opacity-100"

export function DiscussionPanel({ record, title, place, open, focus, discussion, onClose }: {
  record: DiscussionRecord
  title: string
  place: PanelPlace
  open: boolean
  /** Open on this message (a notification); `at` changes with every opening. */
  focus: { messageId: string | null; at: number }
  discussion: Discussion
  onClose: () => void
}) {
  const t = useTranslations("discussion")
  const locale = useLocale()
  const { view, failed, divider, outbox, people, load, loadOlder, readPeople, send, deliver, discard, change, follow } = discussion
  const [text, setText] = useState("")
  const [caret, setCaret] = useState(0)
  const [picked, setPicked] = useState<DiscussionPerson[]>([])
  const [files, setFiles] = useState<File[]>([])
  const [replyTo, setReplyTo] = useState<DiscussionMessage | null>(null)
  const [editing, setEditing] = useState<DiscussionMessage | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const [choice, setChoice] = useState(0)
  const [menuClosed, setMenuClosed] = useState(false)
  const [lit, setLit] = useState<string | null>(null)
  const [newBelow, setNewBelow] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const placed = useRef<number | null>(null)
  const heightBefore = useRef<number | null>(null)
  const nearEnd = useRef(true)

  const messages = useMemo(() => view?.messages ?? [], [view])
  const lastId = messages.at(-1)?.id ?? null
  const me = view?.me ?? null

  useEffect(() => { if (open && !people) void readPeople() }, [open, people, readPeople])
  // On a phone the keyboard would cover what the person came to read.
  useEffect(() => { if (open && place !== "full") box.current?.focus({ preventScroll: true }) }, [open, focus.at, place])

  const jumpTo = (messageId: string) => {
    const target = messageIn(feed.current, messageId)
    if (!target) { void load(messageId); return }
    target.scrollIntoView?.({ block: "center" })
    setLit(messageId)
  }
  useEffect(() => {
    if (!lit) return
    const timer = setTimeout(() => setLit(null), 2500)
    return () => clearTimeout(timer)
  }, [lit])

  // Where the feed stands: on the message it was opened for, on «Yeni mesajlar» when they do not all fit, otherwise
  // at the end; a page loaded above leaves the reader where he was, and a new message moves only who is at the end.
  useLayoutEffect(() => {
    const element = feed.current
    if (!element || !view || !open) return
    if (heightBefore.current !== null) {
      element.scrollTop += element.scrollHeight - heightBefore.current
      heightBefore.current = null
      return
    }
    if (placed.current !== focus.at) {
      const wanted = focus.messageId ? messageIn(element, focus.messageId) : null
      if (focus.messageId && !wanted && messages.length > 0 && placed.current === null) return
      placed.current = focus.at
      element.scrollTop = element.scrollHeight
      if (wanted) {
        wanted.scrollIntoView?.({ block: "center" })
        setLit(focus.messageId)
        return
      }
      const line = element.querySelector<HTMLElement>("[data-new-messages]")
      if (line && line.offsetTop - element.offsetTop < element.scrollTop) element.scrollTop = line.offsetTop - element.offsetTop - 12
      return
    }
    if (nearEnd.current) element.scrollTop = element.scrollHeight
    else setNewBelow(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the feed moves when messages do, not when the view object is new
  }, [lastId, outbox.length, messages.length, focus.at, open, view === null])

  const query = useMemo(() => {
    const found = mentionQueryAt(text, caret)
    // «@Leyla Əliyeva 7% ver»: the name is already chosen, the rest is the message.
    return found && !picked.some((person) => found.query.startsWith(person.name)) ? found : null
  }, [text, caret, picked])
  const candidates = useMemo(() => {
    if (!query) return []
    const start = query.query.trim().toLocaleLowerCase("az")
    return mentionCandidates(people ?? [], query.query, 50)
      .sort((a, b) => Number(b.name.toLocaleLowerCase("az").startsWith(start)) - Number(a.name.toLocaleLowerCase("az").startsWith(start)))
      .slice(0, 6)
  }, [people, query])
  const menu = Boolean(query) && !menuClosed && people !== null && (candidates.length > 0 || !query!.query.includes(" "))
  const selected = Math.min(choice, Math.max(0, candidates.length - 1))

  const type = (next: string, at: number) => { setText(next); setCaret(at); setChoice(0); setMenuClosed(false); setNote(null) }
  const placeCaret = (at: number) => requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at, at) })
  const pick = (person: DiscussionPerson) => {
    if (!query) return
    const next = insertMention(text, query.start, caret, person)
    setPicked((list) => (list.some((one) => one.id === person.id) ? list : [...list, person]))
    type(next.text, next.caret)
    placeCaret(next.caret)
  }
  const reset = () => { setText(""); setCaret(0); setPicked([]); setFiles([]); setReplyTo(null); setEditing(null); setNote(null) }

  const addFiles = (chosen: readonly File[]) => {
    const good: File[] = []
    for (const file of chosen) {
      // A heavy picture is made smaller before it is sent; only then is its size judged.
      const refusal = fileRefusal(file.type.startsWith("image/") ? { name: file.name, size: Math.min(file.size, 1) || 0 } : file)
      if (refusal) setNote({ text: t(`fileRefused.${refusal}`, { name: file.name }), bad: true })
      else good.push(file)
    }
    if (files.length + good.length > FILES_PER_MESSAGE) setNote({ text: t("tooManyFiles", { count: FILES_PER_MESSAGE }), bad: true })
    setFiles((list) => [...list, ...good].slice(0, FILES_PER_MESSAGE))
  }

  const ready = Boolean(text.trim()) || (files.length > 0 && !editing)
  const submit = async () => {
    if (busy) return
    if (!ready) { setNote({ text: t(editing ? "cannotBeEmpty" : "writeFirst"), bad: false }); box.current?.focus(); return }
    const mentions = picked.filter((person) => mentionedIds(text, picked).includes(person.id))
    if (editing) {
      setBusy(true)
      const saved = await change(editing.id, { text, mentions })
      setBusy(false)
      if (saved) reset()
      else setNote({ text: t("notSaved"), bad: true })
      return
    }
    nearEnd.current = true
    send({ text: text.trim(), mentions, files, replyTo })
    reset()
    box.current?.focus()
    if (mentions.length > 0) setNote({ text: t("told", { names: mentions.map((person) => person.name.split(" ")[0]).join(", "), count: mentions.length }), bad: false })
  }
  const remove = async (messageId: string) => {
    setBusy(true)
    const gone = await change(messageId, null)
    setBusy(false)
    setRemoving(null)
    if (!gone) setNote({ text: t("notSaved"), bad: true })
    if (editing?.id === messageId || replyTo?.id === messageId) reset()
  }
  const toggleFollow = async () => {
    if (!view) return
    const done = await follow(!view.following)
    setNote(done ? { text: t(view.following ? "willNotTell" : "willTell"), bad: false } : { text: t("notSaved"), bad: true })
  }

  const dayLabel = (iso: string) => {
    const key = dayKey(iso)
    if (key === dayKey(new Date().toISOString())) return t("today")
    if (key === dayKey(new Date(Date.now() - 86_400_000).toISOString())) return t("yesterday")
    const year = new Date(iso).getFullYear() !== new Date().getFullYear()
    return formatDate(iso, locale, { day: "numeric", month: "long", ...(year ? { year: "numeric" as const } : {}) })
  }
  const problemText = (problem: SendProblem | undefined) =>
    !problem ? t("problem.server")
      : problem.code === "too_big" || problem.code === "type" || problem.code === "content" || problem.code === "empty"
        ? t(`fileRefused.${problem.code}`, { name: problem.fileName ?? "" })
        : t(`problem.${problem.code}`)

  const quote = (message: { id: string; author: DiscussionPerson | null; text: string | null; removed: boolean; files: number }) => (
    <button type="button" onClick={() => jumpTo(message.id)} data-testid="discussion-quote" className="mb-1.5 block w-full border-l-[3px] border-primary py-px pl-2 text-left text-[13px] text-muted-foreground">
      <span className="block font-semibold text-foreground">{message.author?.name ?? t("gone")}</span>
      <span className="line-clamp-2 [overflow-wrap:anywhere]">{message.removed ? t("removed") : message.text || t("filesOnly", { count: message.files })}</span>
    </button>
  )

  const followers = view?.followers ?? []
  return (
    <aside
      aria-label={t("title")}
      data-testid="discussion-panel"
      data-place={place}
      hidden={!open}
      onKeyDown={(event) => { if (event.key === "Escape" && !menu && !event.defaultPrevented) { event.stopPropagation(); onClose() } }}
      className={cn(
        "flex min-w-0 flex-col border-l bg-card text-sm text-foreground shadow-[-8px_0_24px_rgba(15,27,45,0.06)] [&[hidden]]:hidden",
        place === "beside" && "relative h-full w-[420px]",
        place === "over" && "absolute inset-y-0 right-0 z-40 w-[420px] max-w-full shadow-[-12px_0_40px_rgba(15,27,45,0.18)]",
        place === "full" && "fixed inset-0 z-50 h-dvh border-0 shadow-none",
      )}
    >
      <header className="grid flex-none gap-2.5 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-bold leading-tight">{t("title")}</h2>
            <div className="truncate text-[13px] text-muted-foreground" title={title}>{title}</div>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 px-3 max-sm:h-10" onClick={onClose} data-testid="discussion-close">
            <X className="h-4 w-4" /> {t("close")}
          </Button>
        </div>
        <div className="flex min-h-8 items-center gap-2">
          {followers.length > 0 && (
            <span className="flex" title={followers.map((person) => person.name).join(", ")}>
              {followers.slice(0, 4).map((person, index) => (
                <span key={person.id} className={cn("rounded-full ring-2 ring-card", index > 0 && "-ml-1")}><Avatar person={person} small /></span>
              ))}
            </span>
          )}
          <span className="min-w-0 flex-1 text-[13px] text-muted-foreground" data-testid="discussion-followers">
            {view ? (followers.length > 0 ? t("followers", { count: followers.length }) : t("noFollowers")) : ""}
          </span>
          <Hint text={t(view?.following ? "followingHint" : "followHint")} align="end">
            <Button variant="outline" size="sm" className="gap-1.5 px-3 max-sm:h-10" aria-pressed={view?.following ?? false} disabled={!view} onClick={() => void toggleFollow()} data-testid="discussion-follow">
              {view?.following ? <Check className="h-4 w-4" /> : <Bell className="h-4 w-4" />} {t(view?.following ? "following" : "follow")}
            </Button>
          </Hint>
        </div>
      </header>

      <div
        ref={feed}
        tabIndex={0}
        role="log"
        aria-label={t("messages")}
        data-testid="discussion-feed"
        onScroll={(event) => {
          const element = event.currentTarget
          nearEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
          if (nearEnd.current) setNewBelow(false)
        }}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background px-4 pb-4 pt-3.5 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {failed && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-[13px]" role="alert">
            {t("notLoaded")}
            <Button variant="outline" size="sm" className="px-3" onClick={() => void load()}>{t("again")}</Button>
          </div>
        )}
        {!view && !failed && <p className="text-muted-foreground">{t("loading")}</p>}
        {view && messages.length === 0 && outbox.length === 0 && (
          <div className="grid h-full place-content-center justify-items-center gap-2 p-5 text-center" data-testid="discussion-empty">
            <MessageCircle className="h-11 w-11 text-primary" strokeWidth={1.5} />
            <b className="text-base">{t("emptyTitle")}</b>
            <p className="max-w-[290px] text-muted-foreground">{t(`empty.${record}`)}</p>
          </div>
        )}
        {(messages.length > 0 || outbox.length > 0) && (
          <p className="mb-2 flex items-center justify-center gap-2 text-center text-[13px] text-muted-foreground"><Lock className="h-4 w-4 shrink-0" /> {t("staffOnly")}</p>
        )}
        {view?.older && (
          <div className="mb-2 text-center">
            <Button variant="outline" size="sm" className="px-3" data-testid="discussion-older" onClick={() => { heightBefore.current = feed.current?.scrollHeight ?? null; void loadOlder() }}>{t("older")}</Button>
          </div>
        )}

        {messages.map((message, index) => {
          const mine = Boolean(me) && message.author?.id === me?.id
          const day = index === 0 || dayKey(messages[index - 1].createdAt) !== dayKey(message.createdAt) ? dayLabel(message.createdAt) : null
          return (
            <div key={message.id}>
              {message.id === divider ? (
                <div data-new-messages="" className={cn("my-3 flex items-center gap-2.5 text-[12.5px] font-bold before:h-px before:flex-1 before:bg-primary/45 after:h-px after:flex-1 after:bg-primary/45", ACCENT)}>{t("newMessages")}</div>
              ) : day ? (
                <div className="my-3 flex items-center gap-2.5 text-[12.5px] text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">{day}</div>
              ) : null}
              <div className={cn("group/message mb-4 flex gap-2", mine && "flex-row-reverse")} data-testid="discussion-message" data-message-id={message.id} data-mine={mine || undefined}>
                {!mine && <Avatar person={message.author} />}
                <div className="relative min-w-0 max-w-[84%]">
                  <div className={cn("mb-0.5 text-[13px] text-muted-foreground", mine && "text-right")}>
                    {!mine && <><b className="font-semibold text-foreground">{message.author?.name ?? t("gone")}</b> · </>}
                    {formatTime(message.createdAt, locale)}
                    {message.edited && ` · ${t("edited")}`}
                  </div>
                  <div className={cn(
                    "border px-3 py-2 transition-shadow duration-500 [overflow-wrap:anywhere]",
                    mine ? `rounded-[14px_4px_14px_14px] ${MINE}` : "rounded-[4px_14px_14px_14px] bg-card",
                    lit === message.id && "shadow-[0_0_0_3px_hsl(var(--primary)/0.45)]",
                  )}>
                    {message.removed ? <span className="italic text-muted-foreground">{t("removed")}</span> : (
                      <>
                        {message.replyTo && quote(message.replyTo)}
                        {message.text && <div className="whitespace-pre-wrap leading-normal"><MessageText text={message.text} mentions={message.mentions} /></div>}
                        {message.files.map((file) => isPicture(file.mimeType)
                          ? <Picture key={file.id} file={file} />
                          : (
                            <FileRow key={file.id} name={file.name} detail={`${extensionOf(file.name)} · ${fileSize(file.size)}`} href={file.url}>
                              <a href={`${file.url}?download=1`} download={file.name} aria-label={t("download", { name: file.name })} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Download className="h-4 w-4" /></a>
                            </FileRow>
                          ))}
                      </>
                    )}
                  </div>
                  {!message.removed && (
                    <div className={cn(ACTIONS, mine && "justify-end", removing === message.id && "[@media(hover:hover)]:opacity-100")}>
                      {removing === message.id ? (
                        <>
                          <span>{t("removeAsk")}</span>
                          <button type="button" data-testid="discussion-remove-yes" disabled={busy} onClick={() => void remove(message.id)} className="py-1 text-red-700 hover:underline dark:text-red-300">{t("remove")}</button>
                          <button type="button" onClick={() => setRemoving(null)} className="py-1 hover:text-foreground hover:underline">{t("keep")}</button>
                        </>
                      ) : (
                        <>
                          <button type="button" data-testid="discussion-reply" onClick={() => { if (editing) reset(); setReplyTo(message); box.current?.focus() }} className="py-1 hover:text-foreground hover:underline">{t("reply")}</button>
                          {mine && (
                            <>
                              {message.text !== null && (
                                <button type="button" data-testid="discussion-edit" onClick={() => {
                                  reset(); setEditing(message); setPicked(message.mentions); type(message.text ?? "", message.text?.length ?? 0); placeCaret(message.text?.length ?? 0)
                                }} className="py-1 hover:text-foreground hover:underline">{t("edit")}</button>
                              )}
                              <button type="button" data-testid="discussion-remove" onClick={() => setRemoving(message.id)} className="py-1 hover:text-foreground hover:underline">{t("remove")}</button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}

        {outbox.map((message: OutgoingMessage) => (
          <div key={message.clientMessageId} className="mb-4 flex flex-row-reverse" data-testid="discussion-outgoing" data-state={message.state}>
            <div className="min-w-0 max-w-[84%]">
              <div className={cn("border px-3 py-2 [overflow-wrap:anywhere] rounded-[14px_4px_14px_14px]", MINE, message.state === "sending" && "opacity-70")}>
                {message.replyTo && quote({ id: message.replyTo.id, author: message.replyTo.author, text: message.replyTo.text && excerpt(message.replyTo.text), removed: message.replyTo.removed, files: message.replyTo.files.length })}
                {message.text && <div className="whitespace-pre-wrap leading-normal"><MessageText text={message.text} mentions={message.mentions} /></div>}
                {message.files.map((entry, index) => <FileRow key={index} name={entry.file.name} detail={fileSize(entry.file.size)} />)}
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-end gap-x-3 text-[13px] text-muted-foreground" role="status">
                {message.state === "sending" ? t("sending") : (
                  <>
                    <span className="text-red-700 dark:text-red-300">{problemText(message.problem)}</span>
                    <button type="button" data-testid="discussion-resend" onClick={() => void deliver(message)} className="py-1 font-semibold text-foreground hover:underline">{t("resend")}</button>
                    <button type="button" onClick={() => discard(message.clientMessageId)} className="py-1 font-semibold hover:text-foreground hover:underline">{t("discard")}</button>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="relative flex-none border-t px-3 pb-3 pt-2.5 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {newBelow && (
          <div className="absolute inset-x-0 -top-11 flex justify-center">
            <Button variant="outline" size="sm" className="px-3 shadow-md" data-testid="discussion-to-end" onClick={() => { const element = feed.current; if (element) element.scrollTop = element.scrollHeight; setNewBelow(false) }}>{t("newMessages")} ↓</Button>
          </div>
        )}
        {menu && (
          <div role="listbox" aria-label={t("callHint")} data-testid="discussion-mentions" className="absolute inset-x-3 bottom-[calc(100%-4px)] z-10 rounded-xl border bg-card p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.2)]">
            <p className="px-2 py-1 text-[12.5px] text-muted-foreground">{t(`${candidates.length > 0 ? "who" : "nobody"}.${record}`)}</p>
            {candidates.map((person, index) => (
              <button
                key={person.id}
                type="button"
                role="option"
                aria-selected={index === selected}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(person)}
                className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left font-semibold hover:bg-muted max-sm:py-2.5", index === selected && "bg-muted")}
              >
                <Avatar person={person} /> <span className="min-w-0 truncate">{person.name}</span>
              </button>
            ))}
          </div>
        )}
        {editing && <Held title={t("editingNow")} action={t("cancel")} onCancel={reset} />}
        {replyTo && <Held title={t("replyingTo", { name: replyTo.author?.name ?? t("gone") })} text={replyTo.text ? excerpt(replyTo.text, 70) : t("filesOnly", { count: replyTo.files.length })} action={t("cancel")} onCancel={() => setReplyTo(null)} />}
        {files.map((file, index) => <Held key={`${file.name}-${index}`} title={file.name} text={fileSize(file.size)} action={t("takeOff")} onCancel={() => setFiles((list) => list.filter((_, at) => at !== index))} />)}
        {note && <p role="status" data-testid="discussion-note" className={cn("mb-1.5 px-1 text-[13px]", note.bad ? "text-red-700 dark:text-red-300" : "text-muted-foreground")}>{note.text}</p>}

        <div className="rounded-xl border border-input bg-card p-2 focus-within:border-primary focus-within:shadow-[0_0_0_3px_hsl(var(--primary)/0.18)]">
          <textarea
            ref={box}
            rows={2}
            value={text}
            maxLength={MESSAGE_MAX}
            aria-label={t("message")}
            placeholder={t("placeholder")}
            data-testid="discussion-text"
            onChange={(event) => type(event.target.value, event.target.selectionStart ?? event.target.value.length)}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
            onPaste={(event) => {
              // A screenshot pasted into the box goes with the message.
              const pasted = editing ? [] : [...event.clipboardData.files]
              if (pasted.length > 0) { event.preventDefault(); addFiles(pasted) }
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (menu && candidates.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault()
                setChoice((selected + (event.key === "ArrowDown" ? 1 : candidates.length - 1)) % candidates.length)
              } else if (menu && candidates.length > 0 && (event.key === "Enter" || event.key === "Tab")) {
                event.preventDefault()
                pick(candidates[selected])
              } else if (menu && event.key === "Escape") {
                event.preventDefault()
                setMenuClosed(true)
              } else if (event.key === "Enter" && !event.shiftKey && place !== "full") {
                // On a phone Enter is a new line: there is a button to send with.
                event.preventDefault()
                void submit()
              }
            }}
            className="block max-h-[150px] min-h-[50px] w-full resize-none bg-transparent px-1.5 py-1 text-[15px] leading-normal outline-none [field-sizing:content] placeholder:text-muted-foreground max-sm:text-base"
          />
          <div className="flex items-center gap-1.5">
            <input ref={picker} type="file" multiple accept={DISCUSSION_FILE_ACCEPT} className="hidden" data-testid="discussion-file-input" onChange={(event) => { addFiles([...(event.target.files ?? [])]); event.target.value = "" }} />
            <Button variant="outline" size="sm" className="gap-1.5 px-3 max-sm:h-10" disabled={Boolean(editing)} onClick={() => picker.current?.click()} data-testid="discussion-attach">
              <Paperclip className="h-4 w-4" /> {t("file")}
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5 px-3 max-sm:h-10" data-testid="discussion-call" onClick={() => {
              const at = box.current?.selectionStart ?? text.length
              const gap = at > 0 && !/\s/.test(text[at - 1] ?? " ") ? " " : ""
              type(`${text.slice(0, at)}${gap}@${text.slice(at)}`, at + gap.length + 1)
              placeCaret(at + gap.length + 1)
            }}>
              <AtSign className="h-4 w-4" /> {t("call")}
            </Button>
            <Button size="sm" aria-disabled={!ready || busy} className={cn("ml-auto px-4 max-sm:h-10", (!ready || busy) && "opacity-50")} data-testid="discussion-send" onClick={() => void submit()}>
              {t(editing ? "save" : "send")}
            </Button>
          </div>
        </div>
      </div>
    </aside>
  )
}

"use client"

/**
 * One request as a conversation with what stands around it (owner 2026-12-27, mock-up docs/mockups/service-desk): the four
 * steps of its way, the words as in a messenger, the time as a ring, who is on it, and the steps done by one press.
 * The page keeps every rule and request; these parts only show and call back.
 */
import type { ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { BookOpen, Check, FileText, ListChecks, Loader2, Lock, Mail, Paperclip, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Chip, Pill, Ring } from "@/components/person-card/kit"
import { ChatHistoryView } from "@/components/tickets/chat-history-view"
import { DESK_BUTTON, Face, PANEL, Picture, RING_COLOR, Words, useStretch } from "@/components/support/desk/parts"
import { formatDateTime } from "@/lib/format-date"
import { formatFileSize } from "@/lib/format-file-size"
import { agentCommentView, parseChatDescription } from "@/lib/ticketing/chat-transcript"
import type { DeskTone } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

const STEPS = ["came", "taken", "answered", "solved"] as const

export function CasePath({ step, done }: { step: 0 | 1 | 2 | 3; done: boolean }) {
  const t = useTranslations("serviceDesk.case")
  return (
    <ol aria-label={t("path")} data-testid="case-path" data-step={step} className={cn(PANEL, "grid grid-cols-4 gap-1.5 sm:gap-2")}>
      {STEPS.map((name, index) => (
        <li key={name} aria-current={index === step ? "step" : undefined} className={cn("grid justify-items-center gap-2 text-center text-[13px] font-semibold leading-tight sm:text-sm", index > step && "text-muted-foreground")}>
          <span aria-hidden className={cn("h-2 w-full rounded-full", index > step ? "bg-muted" : index === step && !done ? "bg-orange-600" : "bg-emerald-600")} />
          {t(`step.${name}`)}
        </li>
      ))}
    </ol>
  )
}

export interface CaseFile { id: string; fileName: string; originalName: string; mimeType?: string | null; fileSize: number }
export interface CaseComment { id: string; comment: string; userId: string | null; userName?: string | null; isInternal: boolean; createdAt: string; attachments?: CaseFile[] }

const IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])

function Files({ files, mine }: { files?: CaseFile[]; mine: boolean }) {
  const locale = useLocale()
  if (!files?.length) return null
  return (
    <div className={cn("mt-1.5 flex flex-wrap gap-2", mine && "justify-end")}>
      {files.map((file) => {
        const href = `/uploads/tickets/${encodeURIComponent(file.fileName)}`
        return IMAGES.has(file.mimeType ?? "") ? (
          <a key={file.id} href={href} target="_blank" rel="noreferrer" data-testid="ticket-comment-image" className="block w-fit max-w-sm overflow-hidden rounded-2xl border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={href} alt={file.originalName} loading="lazy" decoding="async" className="max-h-60 object-contain" />
          </a>
        ) : (
          <a key={file.id} href={href} target="_blank" rel="noreferrer" className="flex min-h-11 max-w-sm items-center gap-2 rounded-2xl border bg-card px-3.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Paperclip aria-hidden className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{file.originalName}</span><span className="shrink-0 text-muted-foreground">{formatFileSize(file.fileSize, locale)}</span>
          </a>
        )
      })}
    </div>
  )
}

/** The conversation: the customer on the left, the team on the right, a note for colleagues in yellow. */
export function CaseChat({ customer, description, createdAt, comments }: { customer: string; description: string | null; createdAt: string; comments: CaseComment[] }) {
  const t = useTranslations("serviceDesk.case")
  const tt = useTranslations("tickets")
  const locale = useLocale()
  const when = (at: string) => <time dateTime={at} className="tabular-nums">{formatDateTime(at, locale)}</time>
  const opened = parseChatDescription(description)
  return (
    <div className="grid gap-3" data-testid="case-chat">
      {opened ? <ChatHistoryView parsed={opened} /> : description?.trim() ? <Words by={<>{customer}{when(createdAt)}</>}>{description}</Words> : <p className="text-[15px] text-muted-foreground">{t("noWords")}</p>}
      {comments.map((comment) => {
        const view = agentCommentView(comment)
        const fromCustomer = view.kind === "email" || (view.kind === "chat" && view.role === "customer") || (view.kind === "plain" && !comment.userId && !comment.isInternal)
        const author = fromCustomer ? customer
          : view.kind === "chat" ? tt(view.role === "operator" ? "chatHistoryOperator" : "chatHistoryAssistant")
          : view.kind === "system" ? t("system") : comment.userName || t("system")
        const note = comment.isInternal
        return (
          <div key={comment.id} data-testid="case-message" data-side={note ? "note" : fromCustomer ? "customer" : "team"}>
            <Words tone={note ? "note" : fromCustomer ? "them" : "us"} by={<>
              {note && <span className="inline-flex items-center gap-1 font-semibold"><Lock aria-hidden className="h-3 w-3" />{t("onlyTeam")}</span>}
              <span>{author}</span>
              {view.kind === "email" && <span className="inline-flex items-center gap-1"><Mail aria-hidden className="h-3 w-3" />{tt("viaEmailBadge")}</span>}
              {view.kind === "chat" && view.channel && <span>{view.channel}</span>}
              {when(comment.createdAt)}
            </>}>{view.text}</Words>
            <Files files={comment.attachments} mine={!fromCustomer} />
          </div>
        )
      })}
    </div>
  )
}

export function CaseTime({ time, priority, urgent }: { time: { tone: DeskTone; leftMs: number; percent: number } | null; priority: string; urgent: boolean }) {
  const t = useTranslations("serviceDesk.case")
  const say = useStretch()
  return (
    <section className={cn(PANEL, "grid gap-3")} data-testid="case-time" data-tone={time?.tone ?? "none"}>
      <h2 className="text-lg font-bold">{t("time")}</h2>
      <div className="flex items-center gap-4">
        <Ring percent={time ? time.percent : 0} color={RING_COLOR[time?.tone ?? "good"]} size={96}>
          {time?.tone === "done" ? <Check aria-hidden className="h-7 w-7 text-emerald-700 dark:text-emerald-300" /> : <span className="max-w-[70px] text-center text-[15px] font-extrabold leading-tight tabular-nums">{time ? say(time.leftMs) : "—"}</span>}
        </Ring>
        <div className="grid justify-items-start gap-2 text-[15px] leading-snug">
          <p>{t(time ? `timeSays.${time.tone}` : "timeSays.none")}</p>
          <Pill tone={urgent ? "bad" : "plain"}>{priority}</Pill>
        </div>
      </div>
    </section>
  )
}

const PEOPLE_SHOWN = 6

export function CasePeople({ people, assigned, assignedName, busy, mayWrite, onGive, onFind }: {
  people: Array<{ id: string; name?: string | null; email?: string | null }>
  assigned: string | null
  assignedName?: string | null
  busy: boolean
  mayWrite: boolean
  onGive: (id: string) => void
  onFind: () => void
}) {
  const t = useTranslations("serviceDesk.case")
  const near = [...people].sort((a, b) => Number(b.id === assigned) - Number(a.id === assigned)).slice(0, PEOPLE_SHOWN)
  return (
    <section className={cn(PANEL, "grid gap-3")} data-testid="case-people">
      <h2 className="flex items-center gap-2 text-lg font-bold">{t("who")}{busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />}</h2>
      {assigned && <p className="flex items-center gap-2.5 font-semibold"><Face name={assignedName} size="sm" />{assignedName}</p>}
      {mayWrite && <div className="flex flex-wrap gap-2">{near.map((person) => <Chip key={person.id} pressed={person.id === assigned} disabled={busy} testId={`case-give-${person.id}`} onClick={() => { if (person.id !== assigned) onGive(person.id) }}>{(person.name || person.email || "—").split(/\s+/)[0]}</Chip>)}</div>}
      {mayWrite && !assigned && <Button type="button" variant="outline" data-testid="case-find" disabled={busy} onClick={onFind} className={cn(DESK_BUTTON, "justify-self-start")}>{t("find")}</Button>}
    </section>
  )
}

export function CaseHelper({ loading, result, error, state, onSummary, onSteps, onClose }: {
  loading: string | null
  result: { type: string; text: string } | null
  error: string
  /** Said instead of the buttons when the assistant is off or does not answer. */
  state: ReactNode
  onSummary: () => void
  onSteps: () => void
  onClose: () => void
}) {
  const t = useTranslations("serviceDesk.case")
  const tc = useTranslations("common")
  const spin = <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
  return (
    <section className={cn(PANEL, "grid gap-3")} data-testid="case-helper">
      <h2 className="flex items-center gap-2.5 text-lg font-bold"><Picture name="modules/davinci" className="h-8 w-8" />{t("helper")}</h2>
      {state ?? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" data-tour-id="ticket-ai-summary" disabled={loading !== null} onClick={onSummary} className={DESK_BUTTON}>{loading === "summary" ? spin : <FileText aria-hidden />}{t("tellShort")}</Button>
          <Button type="button" variant="outline" data-tour-id="ticket-ai-steps" disabled={loading !== null} onClick={onSteps} className={DESK_BUTTON}>{loading === "steps" ? spin : <ListChecks aria-hidden />}{t("whatNext")}</Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      {result && (
        <div data-testid="case-helper-says" className="relative rounded-2xl bg-muted/60 py-3 pl-4 pr-12 text-[15px] leading-relaxed">
          <p className="whitespace-pre-wrap">{result.text}</p>
          <button type="button" aria-label={tc("close")} onClick={onClose} className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden className="h-4 w-4" /></button>
        </div>
      )}
    </section>
  )
}

export function CaseCustomer({ name, href, email, phone, company, before }: { name: string; href: string | null; email?: string | null; phone?: string | null; company?: string | null; before: Array<{ id: string; subject: string; href: string }> }) {
  const t = useTranslations("serviceDesk.case")
  return (
    <section className={cn(PANEL, "grid gap-3")} data-testid="case-customer">
      <h2 className="text-lg font-bold">{t("customer")}</h2>
      <div className="flex items-center gap-3">
        <Face name={name} />
        <div className="min-w-0">
          {href ? <a href={href} className="block truncate rounded font-bold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{name}</a> : <p className="truncate font-bold">{name}</p>}
          {company && company !== name && <p className="truncate text-sm text-muted-foreground">{company}</p>}
        </div>
      </div>
      {(email || phone) && <p className="grid gap-0.5 text-sm [overflow-wrap:anywhere]">{phone && <a className="w-fit underline-offset-4 hover:underline" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}{email && <a className="w-fit underline-offset-4 hover:underline" href={`mailto:${email}`}>{email}</a>}</p>}
      {before.length > 0 && (
        <div className="grid gap-0.5 border-t pt-2.5 text-sm">
          <h3 className="text-muted-foreground">{t("before")}</h3>
          {before.slice(0, 3).map((item) => <a key={item.id} href={item.href} className="w-fit max-w-full truncate rounded py-1 font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.subject}</a>)}
        </div>
      )}
    </section>
  )
}

/** A step done by one press: what it is and what it will change, before the press. */
export function QuickStep({ picture, title, hint, busy, onClick, testId, buttonRef }: { picture: string; title: string; hint: string; busy?: boolean; onClick: () => void; testId?: string; buttonRef?: React.Ref<HTMLButtonElement> }) {
  return (
    <button ref={buttonRef} type="button" data-testid={testId} disabled={busy} onClick={onClick} className="flex min-h-11 items-center gap-3 rounded-2xl border bg-card px-3.5 py-3 text-left transition-colors motion-reduce:transition-none hover:border-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
      {busy ? <Loader2 aria-hidden className="h-6 w-6 shrink-0 animate-spin motion-reduce:animate-none" /> : <Picture name={picture} className="h-10 w-10" />}
      <span className="min-w-0"><span className="block font-bold leading-tight">{title}</span><span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{hint}</span></span>
    </button>
  )
}

/** An article as /api/v1/kb sends it: the category is the whole row, not its name. Written out as it came, it took the card down. */
export interface CaseArticle { id: string; title: string; category?: { name: string } | null }

/** Articles that may answer this request. */
export function CaseArticles({ articles }: { articles: readonly CaseArticle[] }) {
  const t = useTranslations("tickets")
  if (!articles.length) return null
  return (
    <section className={cn(PANEL, "grid gap-2")} data-testid="case-articles">
      <h2 className="flex items-center gap-2 text-sm font-bold"><BookOpen className="h-4 w-4" aria-hidden />{t("kbArticles")}</h2>
      {articles.slice(0, 3).map((article) => (
        <Link key={article.id} href={`/knowledge-base/${article.id}`} className="block min-h-11 rounded-xl p-2 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">
          <span className="line-clamp-1 text-sm font-medium">{article.title}</span>
          <span className="line-clamp-1 text-xs text-muted-foreground">{article.category?.name || t("generalCategory")}</span>
        </Link>
      ))}
    </section>
  )
}

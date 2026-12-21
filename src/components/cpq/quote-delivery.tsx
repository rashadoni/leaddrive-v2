"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ExternalLink, MessageCircleQuestion, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { quoteClientPath } from "@/lib/cpq/client-quote"

/**
 * The quote on its way to the customer, on the quote card (owner 2026-12-06, mock «КП клиенту по ссылке»):
 * the strip under the header — sent how and when, whether the customer opened it, what they answered —
 * and «Что было с этим предложением», the history in the order it happened. Both read the rows the
 * server keeps (`quote_events`, `GET /api/v1/quotes/[id]` → `history`); nothing here is guessed.
 */

export interface QuoteHistoryRow {
  id: string
  kind: string
  at: string
  channel: string | null
  recipient: string | null
  userName: string | null
  personName: string | null
  personTitle: string | null
  body: string | null
  /** On an answer: the question it answers. */
  answerToId?: string | null
}

function useWhen() {
  const locale = useLocale()
  return (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—"
}

const who = (row: Pick<QuoteHistoryRow, "personName" | "personTitle">) => [row.personName, row.personTitle].filter(Boolean).join(", ")

/** The last row of a kind — the history is oldest first. */
export const lastOf = (history: readonly QuoteHistoryRow[], kind: string) => [...history].reverse().find((row) => row.kind === kind) ?? null

/** The customer's questions nobody has answered yet, oldest first. */
export const unansweredQuestions = (history: readonly QuoteHistoryRow[]) =>
  history.filter((row) => row.kind === "question" && !history.some((other) => other.kind === "answer" && other.answerToId === row.id))

/**
 * The customer's question on the quote's strip, and the manager's answer to it (owner 2026-12-11: «первый
 * вариант»): the answer stands under the question on the customer's page, and the customer gets a letter at
 * the address the quote was e-mailed to — or, sent by WhatsApp, a ready message the manager sends.
 */
export function QuoteQuestionAnswer({ quoteId, question, canAnswer, onAnswered }: {
  quoteId: string
  question: QuoteHistoryRow
  canAnswer: boolean
  onAnswered: () => void | Promise<void>
}) {
  const t = useTranslations("quotesDetail.delivery")
  const locale = useLocale()
  const when = useWhen()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(null)

  async function send() {
    if (!text.trim()) {
      setProblem(t("answerEmpty"))
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch(`/api/v1/quotes/${quoteId}/answers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: question.id, text, locale: locale === "ru" || locale === "en" ? locale : "az" }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        setProblem(body?.code === "ALREADY_ANSWERED" ? t("answerAlready") : t("answerFailed"))
        if (body?.code === "ALREADY_ANSWERED") await onAnswered()
        return
      }
      const data = body?.data ?? {}
      if (data.emailedTo) toast.success(t("answeredEmail", { to: data.emailedTo }))
      else if (data.emailFailed) toast.warning(t("answeredEmailFailed"))
      else toast.success(t("answeredPage"))
      setText("")
      if (data.whatsappUrl) {
        // The quote went by the manager's own WhatsApp: the message is ready, the manager sends it.
        setWhatsappUrl(data.whatsappUrl)
        return
      }
      setOpen(false)
      await onAnswered()
    } catch {
      setProblem(t("answerFailed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 dark:border-amber-700 dark:bg-amber-950/40" data-testid="quote-question">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <MessageCircleQuestion className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-xs text-amber-800 dark:text-amber-200">
            {question.personName ? t("questionFrom", { name: question.personName }) : t("question")} · {when(question.at)}
          </div>
          <div className="whitespace-pre-line break-words text-sm font-medium" data-testid="quote-question-text">«{question.body}»</div>
        </div>
        {canAnswer && !open && !whatsappUrl && (
          <Button size="sm" onClick={() => setOpen(true)} data-testid="quote-question-answer">{t("answerButton")}</Button>
        )}
      </div>
      {open && !whatsappUrl && (
        <div className="flex flex-col gap-2">
          <textarea
            className="min-h-[84px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={2000}
            placeholder={t("answerPlaceholder")}
            aria-label={t("answerPlaceholder")}
            autoFocus
            data-testid="quote-question-answer-text"
          />
          <p className="text-xs text-muted-foreground">{t("answerHint")}</p>
          {problem && <p className="text-sm text-destructive" role="alert">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void send()} disabled={busy} data-testid="quote-question-answer-send">{t("answerSend")}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setProblem(null) }} disabled={busy}>{t("answerCancel")}</Button>
          </div>
        </div>
      )}
      {whatsappUrl && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">{t("answeredWhatsapp")}</span>
          <Button asChild size="sm" data-testid="quote-question-whatsapp">
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={() => { setWhatsappUrl(null); setOpen(false); void onAnswered() }}>{t("answerWhatsappButton")}</a>
          </Button>
        </div>
      )}
    </div>
  )
}

export function QuoteDeliveryStrip({ quote, history, canSend, onSendAgain, onAnswered }: {
  quote: { id?: string; status: string; sentAt: string | null; viewCount?: number | null; lastViewedAt?: string | null; silenceRemindedAt?: string | null; trackingToken: string | null }
  history: readonly QuoteHistoryRow[]
  canSend: boolean
  onSendAgain: () => void
  /** Reads the quote again after an answer; without it the strip offers no answer. */
  onAnswered?: () => void | Promise<void>
}) {
  const t = useTranslations("quotesDetail.delivery")
  const when = useWhen()
  const sent = lastOf(history, "sent")
  const to = sent?.recipient ?? ""
  const how = sent?.channel === "email" ? t("how_email", { to })
    : sent?.channel === "whatsapp" ? t("how_whatsapp", { to })
    : sent?.channel === "link" ? t("how_link") : t("how_manual")
  const waitingQuestions = unansweredQuestions(history)
  const opened = quote.viewCount && quote.viewCount > 0
    ? t("openedTimes", { count: quote.viewCount, when: when(quote.lastViewedAt ?? null) })
    : quote.status === "viewed" ? t("openedYes") : t("openedNever")
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border border-border bg-card px-4 py-3" data-testid="quote-delivery-strip">
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{t("sent")}</div>
        <div className="text-sm font-medium" data-testid="quote-delivery-sent">{how} · {when(quote.sentAt)}</div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{t("opened")}</div>
        <div className="text-sm font-medium" data-testid="quote-delivery-opened">{opened}</div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{t("answer")}</div>
        <div className={waitingQuestions.length > 0 ? "text-sm font-medium text-amber-700 dark:text-amber-300" : "text-sm font-medium"} data-testid="quote-delivery-answer">
          {waitingQuestions.length > 0 ? t("questionsWaiting", { count: waitingQuestions.length }) : quote.silenceRemindedAt ? t("waitingReminded") : t("waiting")}
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {quote.trackingToken && (
          <Button asChild variant="ghost" size="sm">
            <a href={quoteClientPath(quote.trackingToken)} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-1 h-4 w-4" />
              {t("clientPage")}
            </a>
          </Button>
        )}
        {canSend && (
          <Button variant="outline" size="sm" onClick={onSendAgain} data-testid="quote-send-again">
            <Send className="mr-1 h-4 w-4" />
            {t("sendAgain")}
          </Button>
        )}
      </div>
      {quote.id && waitingQuestions.map((question) => (
        <QuoteQuestionAnswer key={question.id} quoteId={quote.id!} question={question} canAnswer={canSend && !!onAnswered} onAnswered={onAnswered ?? (() => undefined)} />
      ))}
    </div>
  )
}

export function QuoteHistory({ history }: { history: readonly QuoteHistoryRow[] }) {
  const t = useTranslations("quotesDetail.history")
  const when = useWhen()
  if (history.length === 0) return null

  const line = (row: QuoteHistoryRow): { head: string; tail: string | null } => {
    switch (row.kind) {
      case "sent": {
        const to = row.recipient ?? ""
        const head = row.channel === "email" ? t("sent_email", { to })
          : row.channel === "whatsapp" ? t("sent_whatsapp", { to })
          : row.channel === "link" ? t("sent_link") : t("sent_manual")
        return { head, tail: row.userName }
      }
      case "opened":
        return { head: t("opened"), tail: null }
      case "question":
        return { head: row.personName ? t("questionFrom", { name: row.personName }) : t("question"), tail: row.body ? `«${row.body}»` : null }
      case "answer":
        return { head: row.userName ? t("answerBy", { name: row.userName }) : t("answer"), tail: row.body ? `«${row.body}»` : null }
      case "accepted":
        return row.userName ? { head: t("accepted_manual"), tail: row.userName } : { head: t("accepted_client"), tail: who(row) || null }
      case "rejected":
        return row.userName ? { head: t("rejected_manual"), tail: row.userName } : { head: t("rejected_client"), tail: who(row) || null }
      case "reminder":
        return { head: t("reminder"), tail: null }
      default:
        return { head: row.kind, tail: null }
    }
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4" data-testid="quote-history" aria-labelledby="quote-history-title">
      <h2 id="quote-history-title" className="text-base font-semibold">{t("title")}</h2>
      <ol className="mt-2 divide-y divide-border">
        {history.map((row) => {
          const { head, tail } = line(row)
          return (
            <li key={row.id} className="flex gap-4 py-2.5 text-sm" data-quote-history={row.kind}>
              <time className="w-32 shrink-0 text-xs leading-5 text-muted-foreground" dateTime={row.at}>{when(row.at)}</time>
              <span className="min-w-0 break-words">
                <span className="font-medium">{head}</span>
                {tail ? <span className="text-muted-foreground"> — {tail}</span> : null}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

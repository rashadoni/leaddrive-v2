"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { MessageCircleQuestion } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Block, useCardDays } from "@/components/tasks/card/kit"

/**
 * What went on between the quote and its customer (owner 2026-12-06, mock «КП клиенту по ссылке»): the
 * customer's question with the manager's answer, and «Что было с этим предложением», the history in the order
 * it happened. Both read the rows the server keeps (`quote_events`, `GET /api/v1/quotes/[id]` → `history`);
 * nothing here is guessed. How it was sent and whether it was opened the band says (`card/quote-hero.tsx`).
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

const who = (row: Pick<QuoteHistoryRow, "personName" | "personTitle">) => [row.personName, row.personTitle].filter(Boolean).join(", ")

/** The last row of a kind — the history is oldest first. */
export const lastOf = (history: readonly QuoteHistoryRow[], kind: string) => [...history].reverse().find((row) => row.kind === kind) ?? null

/** The customer's questions nobody has answered yet, oldest first. */
export const unansweredQuestions = (history: readonly QuoteHistoryRow[]) =>
  history.filter((row) => row.kind === "question" && !history.some((other) => other.kind === "answer" && other.answerToId === row.id))

/**
 * The customer's question under the quote's band, and the manager's answer to it (owner 2026-12-11: «первый
 * вариант»): the answer stands under the question on the customer's page, and the customer gets a letter at
 * the address the quote was e-mailed to — or, sent by WhatsApp, a ready message the manager sends.
 */
export function QuoteQuestionAnswer({ quoteId, question, canAnswer, startOpen = false, onAnswered }: {
  quoteId: string
  question: QuoteHistoryRow
  canAnswer: boolean
  /** «Ответить» was pressed in the band: the field is open and has the cursor. */
  startOpen?: boolean
  onAnswered: () => void | Promise<void>
}) {
  const t = useTranslations("quotesDetail.delivery")
  const locale = useLocale()
  const { moment } = useCardDays()
  const [open, setOpen] = useState(startOpen)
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
    <div className="flex w-full flex-col gap-2 rounded-[22px] border border-amber-300 bg-amber-50 px-4 py-3.5 dark:border-amber-700 dark:bg-amber-950/40" data-testid="quote-question">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <MessageCircleQuestion className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-xs text-amber-800 dark:text-amber-200">
            {question.personName ? t("questionFrom", { name: question.personName }) : t("question")} · {moment(question.at)}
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

export function QuoteHistory({ history }: { history: readonly QuoteHistoryRow[] }) {
  const t = useTranslations("quotesDetail.history")
  const { moment } = useCardDays()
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
    <Block title={t("title")} testId="quote-history">
      <ol className="-my-2.5 divide-y divide-border">
        {history.map((row) => {
          const { head, tail } = line(row)
          return (
            <li key={row.id} className="flex gap-4 py-2.5 text-sm" data-quote-history={row.kind}>
              <time className="w-32 shrink-0 text-xs leading-5 text-muted-foreground" dateTime={row.at}>{moment(row.at)}</time>
              <span className="min-w-0 break-words">
                <span className="font-medium">{head}</span>
                {tail ? <span className="text-muted-foreground"> — {tail}</span> : null}
              </span>
            </li>
          )
        })}
      </ol>
    </Block>
  )
}

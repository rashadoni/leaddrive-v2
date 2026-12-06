"use client"

import { useLocale, useTranslations } from "next-intl"
import { ExternalLink, Send } from "lucide-react"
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
}

function useWhen() {
  const locale = useLocale()
  return (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—"
}

const who = (row: Pick<QuoteHistoryRow, "personName" | "personTitle">) => [row.personName, row.personTitle].filter(Boolean).join(", ")

/** The last row of a kind — the history is oldest first. */
export const lastOf = (history: readonly QuoteHistoryRow[], kind: string) => [...history].reverse().find((row) => row.kind === kind) ?? null

export function QuoteDeliveryStrip({ quote, history, canSend, onSendAgain }: {
  quote: { status: string; sentAt: string | null; viewCount?: number | null; lastViewedAt?: string | null; silenceRemindedAt?: string | null; trackingToken: string | null }
  history: readonly QuoteHistoryRow[]
  canSend: boolean
  onSendAgain: () => void
}) {
  const t = useTranslations("quotesDetail.delivery")
  const when = useWhen()
  const sent = lastOf(history, "sent")
  const to = sent?.recipient ?? ""
  const how = sent?.channel === "email" ? t("how_email", { to })
    : sent?.channel === "whatsapp" ? t("how_whatsapp", { to })
    : sent?.channel === "link" ? t("how_link") : t("how_manual")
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
        <div className="text-sm font-medium">{quote.silenceRemindedAt ? t("waitingReminded") : t("waiting")}</div>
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

"use client"

import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Brain } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { readJsonSafely } from "@/lib/http/read-json-safely"
import { channelLabel } from "@/lib/inbox-channels"
import { formatDate } from "@/lib/format-date"
import { PanelCard } from "./panel-card"

export type AiMemoryView = {
  enabled: boolean
  summary: { text: string; writtenAt: string | null } | null
  reads: { messages: number; all: boolean }
  card: { lead: boolean; deal: boolean; quote: boolean; meeting: boolean; task: boolean; channels: string[] }
  forgottenAt: string | null
  forgottenByName: string | null
  mayForget: boolean
}

const KINDS = ["lead", "deal", "quote", "meeting", "task"] as const

/**
 * The answer as the card can draw it, or null. A partial answer (a release half-way through a deploy,
 * a proxy's error page with a 200) leaves the panel without the block, never with a broken one.
 */
export function readAiMemoryView(raw: unknown): AiMemoryView | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  const reads = value.reads as Record<string, unknown> | undefined
  const card = value.card as Record<string, unknown> | undefined
  if (typeof value.enabled !== "boolean" || !reads || typeof reads.messages !== "number" || !card) return null
  const summary = value.summary as Record<string, unknown> | null | undefined
  return {
    enabled: value.enabled,
    summary: summary && typeof summary.text === "string" && summary.text.trim()
      ? { text: summary.text.trim(), writtenAt: typeof summary.writtenAt === "string" ? summary.writtenAt : null }
      : null,
    reads: { messages: Math.max(0, Math.floor(reads.messages)), all: reads.all === true },
    card: {
      lead: card.lead === true, deal: card.deal === true, quote: card.quote === true, meeting: card.meeting === true, task: card.task === true,
      channels: Array.isArray(card.channels) ? card.channels.filter((item): item is string => typeof item === "string" && Boolean(item)) : [],
    },
    forgottenAt: typeof value.forgottenAt === "string" ? value.forgottenAt : null,
    forgottenByName: typeof value.forgottenByName === "string" && value.forgottenByName ? value.forgottenByName : null,
    mayForget: value.mayForget === true,
  }
}

/**
 * «AI nəyi xatırlayır» — what the inbox AI reads when it answers this customer (lib/inbox/ai-memory-view):
 * the very text of its summary of the earlier messages, how many of the messages it reads, which CRM
 * facts it is given — and «Yaddaşı sil». Drawn only where the company's AI remembers its customers.
 *
 * `threadConversationIds`: every stored conversation of the open customer's feed. «Yaddaşı sil» acts on
 * all of them, as «AI rejimi» does: the employee erased what the AI knows of this customer, not of one
 * of his channels.
 */
export function AiMemoryCard({ conversationId, threadConversationIds = [], headers, refreshKey = 0 }: {
  conversationId: string | null | undefined
  threadConversationIds?: readonly string[]
  headers: Record<string, string>
  refreshKey?: number
}) {
  const t = useTranslations("inboxPanel")
  const locale = useLocale()
  // What was read, and for which conversation: an answer is drawn only for the conversation it is about,
  // so a card moved to the next customer never shows the last one's memory while its own is on the way.
  const [answer, setAnswer] = useState<{ id: string; view: AiMemoryView | null } | null>(null)
  const [askingFor, setAskingFor] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!conversationId) return
    const id = conversationId
    // The answer for a conversation the person has already left is dropped.
    let alive = true
    fetch(`/api/v1/inbox/conversations/${encodeURIComponent(id)}/ai-memory`, { headers })
      .then(async (res) => (res.ok ? readAiMemoryView((await readJsonSafely<{ data?: unknown }>(res))?.data) : null))
      .catch(() => null)
      .then((view) => { if (alive) setAnswer({ id, view }) })
    return () => { alive = false }
  }, [conversationId, headers, refreshKey, reload])

  const view = answer && answer.id === conversationId ? answer.view : null
  if (!view || !view.enabled || !conversationId) return null
  const asking = askingFor === conversationId

  const day = (iso: string) => formatDate(new Date(iso), locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  const kinds = [
    ...KINDS.filter((kind) => view.card[kind]).map((kind) => t(`memoryKind.${kind}`)),
    ...view.card.channels.map((channel) => t("memoryOtherChannel", { channel: channelLabel(channel) })),
  ]
  const reads = view.reads.messages === 0 ? t("memoryReadsNothing")
    : view.reads.all ? t("memoryReadsAll", { count: view.reads.messages })
      : t("memoryReadsLast", { count: view.reads.messages })
  const somethingToForget = view.reads.messages > 0 || Boolean(view.summary)

  const forget = async () => {
    const ids = [...new Set([conversationId, ...threadConversationIds])]
    const results = await Promise.all(ids.map(async (target) => {
      try {
        const res = await fetch(`/api/v1/inbox/conversations/${encodeURIComponent(target)}/ai-memory`, { method: "DELETE", headers })
        return res.ok
      } catch {
        return false
      }
    }))
    // What the AI remembers now is read again either way: part of the customer's feed may have been erased.
    setReload((n) => n + 1)
    // The dialog shows the refusal and stays open; nothing is claimed that did not happen.
    if (results.some((ok) => !ok)) throw new Error(t("memoryForgetFailed"))
    toast.success(t("memoryForgetDone"))
  }

  return (
    <PanelCard title={t("memoryTitle")} icon={<Brain className="h-3 w-3" aria-hidden />} testId="inbox-panel-ai-memory">
      <div className="space-y-2 text-xs">
        {view.summary ? (
          <div data-testid="ai-memory-summary" className="rounded-xl bg-muted/50 px-2.5 py-2">
            <b className="block text-[11px] font-semibold">{t("memoryEarlier")}</b>
            <p className="mt-0.5 whitespace-pre-line break-words leading-snug text-foreground/90">{view.summary.text}</p>
            {view.summary.writtenAt ? (
              <small className="mt-1 block text-[10.5px] text-muted-foreground">{t("memoryWritten", { date: day(view.summary.writtenAt) })}</small>
            ) : null}
          </div>
        ) : null}

        <p data-testid="ai-memory-reads" className="break-words leading-snug text-foreground/90">
          {reads}
          {!view.reads.all && !view.summary ? <> {t("memorySummaryLater")}</> : null}
        </p>

        {kinds.length > 0 ? (
          <p data-testid="ai-memory-crm" className="break-words leading-snug text-muted-foreground">
            {t("memoryCrm")}: {kinds.join(", ")}.
          </p>
        ) : null}

        {view.forgottenAt ? (
          <p data-testid="ai-memory-forgotten" className="break-words leading-snug text-muted-foreground">
            {t("memoryForgotten", { date: day(view.forgottenAt) })}
            {view.forgottenByName ? <> {t("memoryForgottenBy", { name: view.forgottenByName })}</> : null}
          </p>
        ) : null}

        {view.mayForget && somethingToForget ? (
          <Button type="button" variant="outline" size="sm" className="h-8 w-full text-xs" data-testid="ai-memory-forget" onClick={() => setAskingFor(conversationId)}>
            {t("memoryForget")}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => setAskingFor(open ? conversationId : null)}
        onConfirm={forget}
        title={t("memoryForgetTitle")}
        description={t("memoryForgetText")}
        confirmLabel={t("memoryForget")}
        loadingLabel={t("memoryForgetting")}
      />
    </PanelCard>
  )
}

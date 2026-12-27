"use client"

import { useLocale, useTranslations } from "next-intl"
import { Lock, Paperclip } from "lucide-react"
import { Face } from "@/components/invoices/board/kit"
import { useCardDays } from "@/components/tasks/card/kit"
import { ChatBubble } from "@/components/tickets/chat-history-view"
import { LinkedText } from "@/components/ui/linked-text"
import { formatFileSize } from "@/lib/format-file-size"
import { agentCommentView } from "@/lib/ticketing/chat-transcript"
import { cn } from "@/lib/utils"

export interface MessageFile { id: string; fileName: string; originalName: string; fileSize: number; mimeType: string }
export interface TicketMessageData { id: string; userId: string | null; userName?: string | null; comment: string; isInternal: boolean; createdAt: string; attachments?: MessageFile[] }

/** Photos a browser draws: shown in the comment, not as a paperclip link. */
const isInlineImage = (mimeType: string | null | undefined): boolean => /^image\/(jpeg|png|webp|gif)$/i.test(mimeType ?? "")

function Files({ files, className }: { files?: MessageFile[]; className?: string }) {
  const locale = useLocale()
  if (!files?.length) return null
  return (
    <div className={cn("mt-2 grid gap-2", className)}>
      {files.map((file) => {
        const href = `/uploads/tickets/${encodeURIComponent(file.fileName)}`
        // A customer's photo shows itself, as in the inbox; a click opens it full size.
        return isInlineImage(file.mimeType) ? (
          <a key={file.id} href={href} target="_blank" rel="noreferrer" data-testid="ticket-comment-image" className="block w-fit max-w-sm overflow-hidden rounded-xl border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={href} alt={file.originalName} loading="lazy" decoding="async" className="max-h-60 object-contain" />
          </a>
        ) : (
          <a key={file.id} href={href} target="_blank" rel="noreferrer" className="flex min-h-11 max-w-sm items-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Paperclip className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file.originalName}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.fileSize, locale)}</span>
          </a>
        )
      })}
    </div>
  )
}

/**
 * Who wrote it (chat-transcript.ts): synced WhatsApp and web chat messages are messenger bubbles, as in the request's own
 * transcript; people, team notes, e-mail replies and what the product wrote itself (under «System») stand under a name.
 */
export function TicketMessage({ message }: { message: TicketMessageData }) {
  const t = useTranslations("tickets")
  const tc = useTranslations("common")
  const { moment } = useCardDays()
  const view = agentCommentView(message)
  if (view.kind === "chat") {
    return (
      <li>
        <ChatBubble
          sender={view.role === "customer" ? "customer" : "bot"}
          label={view.role === "customer" ? t("chatHistoryCustomer") : view.role === "operator" ? t("chatHistoryOperator") : t("chatHistoryAssistant")}
          channel={view.channel} text={view.text} footer={<span className="text-[13px] text-muted-foreground">{moment(message.createdAt)}</span>}
        />
        <Files files={message.attachments} className="ml-9" />
      </li>
    )
  }
  const name = message.userName || tc("system")
  return (
    <li className="flex gap-3">
      <Face name={name} size="h-9 w-9 text-xs" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <b className="font-semibold">{name}</b>
          <span className="text-[13px] text-muted-foreground">{moment(message.createdAt)}</span>
          {message.isInternal && <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"><Lock className="h-3 w-3" aria-hidden />{t("internalBadge")}</span>}
          {view.kind === "email" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t("viaEmailBadge")}</span>}
        </p>
        <p className={cn("mt-1 w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-sm px-3.5 py-2 [overflow-wrap:anywhere]", message.isInternal ? "bg-amber-50 dark:bg-amber-950/30" : !message.userId && view.kind !== "system" ? "border" : "bg-muted")}><LinkedText text={view.text} /></p>
        <Files files={message.attachments} />
      </div>
    </li>
  )
}

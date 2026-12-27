"use client"

import { useState, type RefObject } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { Face } from "@/components/invoices/board/kit"
import { LinkedText } from "@/components/ui/linked-text"
import { cn } from "@/lib/utils"
import { Block, useCardDays } from "./kit"

export interface CardComment { id: string; content: string; isSystem: boolean; createdAt: string; user?: { id: string; name: string } | null }

const SHOWN = 5

/** The team's talk about the task, oldest first, so the answer is written under the last word. */
export function TaskComments({ taskId, orgId, comments, inputRef, onRefresh }: { taskId: string; orgId?: string; comments: CardComment[]; inputRef: RefObject<HTMLTextAreaElement | null>; onRefresh: () => void }) {
  const t = useTranslations("tasks")
  const { moment } = useCardDays()
  const [text, setText] = useState("")
  const [posting, setPosting] = useState(false)
  const [all, setAll] = useState(false)
  const inOrder = [...comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const earlier = all ? 0 : Math.max(0, inOrder.length - SHOWN)

  const post = async () => {
    if (!text.trim() || posting) return
    setPosting(true)
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {}) },
        body: JSON.stringify({ content: text.trim() }),
      })
      if (!res.ok) throw new Error()
      setText("")
      onRefresh()
    } catch { toast.error(t("updateFailed")) } finally { setPosting(false) }
  }

  return (
    <Block title={t("comments")} testId="task-comments" side={comments.length > 0 && <span className="text-sm font-semibold tabular-nums text-muted-foreground">{comments.length}</span>}>
      {earlier > 0 && <button type="button" onClick={() => setAll(true)} className="mb-1 min-h-11 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("card.earlier", { count: earlier })}</button>}
      {inOrder.length > 0 && (
        <ul className="mb-3 grid gap-3">
          {inOrder.slice(earlier).map((comment) => (
            <li key={comment.id} className={cn("flex gap-3", comment.isSystem && "opacity-70")}>
              <Face name={comment.user?.name ?? "LD"} size="h-9 w-9 text-xs" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2"><b className="font-semibold">{comment.user?.name || t("card.system")}</b><span className="text-[13px] text-muted-foreground">{moment(comment.createdAt)}</span></p>
                <p className="mt-1 w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-muted px-3.5 py-2 [overflow-wrap:anywhere]"><LinkedText text={comment.content} /></p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2 rounded-[14px] border p-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={inputRef} value={text} onChange={(event) => setText(event.target.value)} rows={text.includes("\n") || text.length > 60 ? 3 : 1}
          onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void post() }}
          aria-label={t("addComment")} placeholder={t("card.writeTeam")} disabled={posting}
          className="min-h-9 w-full min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base outline-none placeholder:text-muted-foreground"
        />
        <button type="button" onClick={() => void post()} disabled={!text.trim() || posting} aria-label={t("postComment")} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-foreground px-3 text-sm font-semibold text-background transition-opacity disabled:opacity-40">
          {posting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}<span className="hidden @[640px]:inline">{t("postComment")}</span>
        </button>
      </div>
    </Block>
  )
}

"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { CheckSquare, ChevronDown, Loader2, Plus, Square, X } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Block } from "./kit"
import { checklistOf, type CardCheck } from "./model"

/** The steps of a task: the next one stands out, the done ones fold into a line. */
export function TaskChecklist({ taskId, orgId, items, onRefresh }: { taskId: string; orgId?: string; items: CardCheck[]; onRefresh: () => void }) {
  const t = useTranslations("tasks")
  const [text, setText] = useState("")
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(false)
  const { done, total, next } = checklistOf(items)

  const send = async (method: string, body?: object, query = "") => {
    try {
      const res = await fetch(`/api/v1/tasks/${taskId}/checklist${query}`, {
        method,
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(orgId ? { "x-organization-id": orgId } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      if (!res.ok) throw new Error()
      return true
    } catch { toast.error(t("updateFailed")); return false } finally { onRefresh() }
  }
  const add = async () => {
    if (!text.trim() || adding) return
    setAdding(true)
    if (await send("POST", { title: text.trim() })) setText("")
    setAdding(false)
  }

  const row = (item: CardCheck) => {
    const isNext = item.id === next?.id
    return (
      <li key={item.id} data-next={isNext || undefined} className={cn("group flex min-h-11 items-center gap-1", isNext ? "-mx-2 rounded-xl bg-orange-50 px-2 dark:bg-orange-500/10" : "border-t first:border-t-0 [[data-next]+&]:border-t-0")}>
        <button type="button" role="checkbox" aria-checked={item.completed} onClick={() => void send("PATCH", { id: item.id, completed: !item.completed })} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {item.completed ? <CheckSquare className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden /> : <Square className={cn("h-5 w-5 shrink-0", isNext ? "text-orange-700 dark:text-orange-300" : "text-muted-foreground")} aria-hidden />}
          <span className={cn("min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]", item.completed && "text-muted-foreground line-through", isNext && "font-semibold")}>{item.title}</span>
          {isNext && <span className="shrink-0 text-[13px] font-semibold text-orange-800 max-[480px]:sr-only dark:text-orange-300">{t("card.next")}</span>}
        </button>
        <button type="button" aria-label={`${t("attachRemove")}: ${item.title}`} onClick={() => void send("DELETE", undefined, `?itemId=${item.id}`)} className="grid h-11 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-opacity hover:text-red-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"><X className="h-4 w-4" aria-hidden /></button>
      </li>
    )
  }

  return (
    <Block title={t("checklist")} testId="task-checklist" side={total > 0 && <span className="text-sm font-semibold tabular-nums text-muted-foreground">{t("card.checksOf", { done, total })}</span>}>
      {total === 0 && <p className="text-muted-foreground">{t("card.checksEmpty")}</p>}
      {done > 0 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="checks-done" className="flex min-h-11 w-full items-center gap-3 rounded-lg text-left font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronDown className={cn("h-5 w-5 shrink-0 text-emerald-700 transition-transform dark:text-emerald-400", open && "rotate-180")} aria-hidden />{t("card.checksFolded", { count: done })}
        </button>
      )}
      {open && done > 0 && <ul>{items.filter((item) => item.completed).map(row)}</ul>}
      {next && <ul>{items.filter((item) => !item.completed).map(row)}</ul>}
      <div className="mt-3 flex min-h-[46px] items-center gap-2 rounded-[14px] border px-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-ring">
        <Plus className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="text" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void add() }}
          aria-label={t("addChecklistItem")} placeholder={total === 0 ? t("card.firstCheck") : t("addChecklistItem")} disabled={adding}
          className="min-h-11 w-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        {text.trim() && <button type="button" onClick={() => void add()} disabled={adding} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[10px] bg-foreground px-3.5 text-sm font-semibold text-background disabled:opacity-50">{adding && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{t("card.add")}</button>}
      </div>
    </Block>
  )
}

"use client"

/** Da Vinci's past conversations: a column on the left of the centred window, the whole window on a phone and at the
 *  side. Only the reader's own are ever here (src/lib/ai/conversations.ts). */
import { useState } from "react"
import { Loader2, SquarePen, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"

export interface ConversationHead { id: string; title: string; lastAt: string }

interface ListText {
  start: string; today: string; yesterday: string; week: string; earlier: string
  empty: string; more: string; failed: string; again: string
  remove: string; removeAsk: string; removeYes: string; removeNo: string; removeFailed: string
}
const TEXT: Record<string, ListText> = {
  az: {
    start: "Yeni söhbət", today: "Bu gün", yesterday: "Dünən", week: "Son 7 gün", earlier: "Daha əvvəl",
    empty: "Söhbətləriniz burada qalacaq. Onları yalnız siz görürsünüz.", more: "Daha çox göstər",
    failed: "Söhbətlər açılmadı.", again: "Yenidən yoxla",
    remove: "Söhbəti sil", removeAsk: "Söhbət silinsin?", removeYes: "Sil", removeNo: "Saxla", removeFailed: "Silinmədi. Yenidən yoxlayın.",
  },
  ru: {
    start: "Новый разговор", today: "Сегодня", yesterday: "Вчера", week: "Последние 7 дней", earlier: "Раньше",
    empty: "Ваши разговоры останутся здесь. Их видите только вы.", more: "Показать ещё",
    failed: "Разговоры не загрузились.", again: "Попробовать снова",
    remove: "Удалить разговор", removeAsk: "Удалить разговор?", removeYes: "Удалить", removeNo: "Оставить", removeFailed: "Не удалилось. Попробуйте ещё раз.",
  },
  en: {
    start: "New conversation", today: "Today", yesterday: "Yesterday", week: "Last 7 days", earlier: "Earlier",
    empty: "Your conversations stay here. Only you see them.", more: "Show more",
    failed: "Conversations did not load.", again: "Try again",
    remove: "Delete conversation", removeAsk: "Delete this conversation?", removeYes: "Delete", removeNo: "Keep", removeFailed: "Not deleted. Please try again.",
  },
}

type Group = "today" | "yesterday" | "week" | "earlier"
const DAY = 86_400_000
const dayStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()

/** By the calendar days of whoever reads, not by 24-hour steps. */
export function conversationGroup(lastAt: string, now = new Date()): Group {
  const days = Math.round((dayStart(now) - dayStart(new Date(lastAt))) / DAY)
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "week" : "earlier"
}

export function ConversationList({ conversations, currentId, locale, state, more, onStart, onOpen, onMore, onAgain, onRemove }: {
  conversations: ConversationHead[]
  currentId: string | null
  locale: string
  state: "loading" | "ready" | "failed"
  more: boolean
  onStart: () => void
  onOpen: (id: string) => void
  onMore: () => void
  onAgain: () => void
  /** False — the server did not remove it. */
  onRemove: (id: string) => Promise<boolean>
}) {
  const text = TEXT[locale] ?? TEXT.ru
  const [asking, setAsking] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const groups = (["today", "yesterday", "week", "earlier"] as const)
    .map((group) => ({ group, rows: conversations.filter((row) => conversationGroup(row.lastAt) === group) }))
    .filter(({ rows }) => rows.length > 0)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="ai-conversations">
      <div className="p-3">
        <Button type="button" variant="outline" className="h-11 w-full justify-start gap-2 sm:h-10" onClick={onStart}>
          <SquarePen className="h-4 w-4" />
          {text.start}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {state === "loading" && conversations.length === 0 && (
          <Loader2 className="mx-auto mt-4 h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
        )}
        {state === "failed" && (
          <div className="space-y-2 px-2 pt-2 text-sm text-muted-foreground">
            <p>{text.failed}</p>
            <Button type="button" variant="outline" size="sm" onClick={onAgain}>{text.again}</Button>
          </div>
        )}
        {state === "ready" && conversations.length === 0 && (
          <p className="px-2 pt-2 text-sm leading-relaxed text-muted-foreground">{text.empty}</p>
        )}
        {groups.map(({ group, rows }) => (
          <section key={group} className="mt-4 first:mt-1">
            <h4 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{text[group]}</h4>
            <ul>
              {rows.map((row) => asking === row.id ? (
                <li key={row.id} className="rounded-lg bg-muted px-2 py-2"
                  onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setAsking(null) } }}>
                  <p className="text-sm">{problem === row.id ? text.removeFailed : text.removeAsk}</p>
                  <div className="mt-2 flex gap-2">
                    <Button type="button" size="sm" variant="destructive" autoFocus onClick={async () => {
                      const removed = await onRemove(row.id)
                      setProblem(removed ? null : row.id)
                      if (removed) setAsking(null)
                    }}>{text.removeYes}</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setAsking(null)}>{text.removeNo}</Button>
                  </div>
                </li>
              ) : (
                <li key={row.id} className={`group flex items-center rounded-lg ${row.id === currentId ? "bg-muted" : "hover:bg-muted/60"}`}>
                  <button
                    type="button"
                    aria-current={row.id === currentId ? "true" : undefined}
                    title={row.title}
                    onClick={() => onOpen(row.id)}
                    className={`min-h-11 min-w-0 flex-1 truncate rounded-lg px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-9 ${row.id === currentId ? "font-medium" : ""}`}
                  >
                    {row.title}
                  </button>
                  <Button
                    type="button" variant="ghost" size="icon" aria-label={`${text.remove}: ${row.title}`} title={text.remove}
                    className="h-11 w-10 shrink-0 text-muted-foreground sm:h-9 sm:w-8 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-focus-within:inline-flex [@media(hover:hover)]:group-hover:inline-flex"
                    onClick={() => { setProblem(null); setAsking(row.id) }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {more && state !== "failed" && (
          <Button type="button" variant="ghost" size="sm" className="mt-3 w-full text-muted-foreground" onClick={onMore}>{text.more}</Button>
        )}
      </div>
    </div>
  )
}

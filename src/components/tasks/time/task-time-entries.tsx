"use client"

/**
 * Whose time a task took, entry by entry, in its card (owner, 2026-12-13).
 * One's own entry is corrected or removed where it stands — an administrator,
 * anyone's; the server holds the same rule (`mayEdit` comes from it).
 */

import { useState } from "react"
import { useTranslations } from "next-intl"
import { LogTimeForm, type TimeDraft } from "@/components/tasks/time/log-time-form"
import { useDuration } from "@/components/tasks/time/use-duration"

export interface TimeEntry {
  id: string
  source: string
  startedAt: string
  endedAt: string | null
  minutes: number | null
  note: string | null
  day: string
  mayEdit: boolean
  user: { id: string; name: string } | null
}
const SHOWN = 3
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toLocaleUpperCase("az")).join("")

export function TaskTimeEntries({ entries, totalMinutes, today, onEdit, onRemove }: {
  entries: readonly TimeEntry[]
  totalMinutes: number
  today: string
  onEdit: (entryId: string, draft: TimeDraft) => Promise<string | null | undefined>
  onRemove: (entryId: string) => Promise<void>
}) {
  const t = useTranslations("taskTime")
  const { duration, day } = useDuration()
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const finished = entries.filter((entry) => entry.endedAt)
  if (finished.length === 0) return null
  const shown = all ? finished : finished.slice(0, SHOWN)

  return (
    <section className="my-4" data-testid="task-time-entries">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{t("entries")}</h3>
        <span className="text-xs text-muted-foreground">{t("entriesCount", { count: finished.length })}</span>
      </div>
      <ul>
        {shown.map((entry) => editing === entry.id ? (
          <li key={entry.id} className="border-t py-2.5">
            <LogTimeForm
              today={today} initial={{ minutes: entry.minutes ?? 0, day: entry.day, note: entry.note }}
              onCancel={() => setEditing(null)}
              onSubmit={async (draft) => { const refused = await onEdit(entry.id, draft); if (!refused) setEditing(null); return refused }}
            />
          </li>
        ) : (
          <li key={entry.id} data-testid="task-time-entry" className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-2.5 border-t py-2.5 text-sm">
            <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">{entry.user ? initials(entry.user.name) : "—"}</span>
            <div className="min-w-0">
              <p className="truncate font-medium">
                {entry.user?.name ?? t("noPerson")}
                {entry.source === "timer" && <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{t("byTimer")}</span>}
              </p>
              <p className="text-xs text-muted-foreground">{day(entry.day)}, {day(entry.day, { weekday: "long" })}</p>
              {entry.note && <p className="mt-0.5 break-words text-[13px]">{entry.note}</p>}
            </div>
            <div className="text-right">
              <p className="whitespace-nowrap font-semibold tabular-nums">{duration(entry.minutes ?? 0)}</p>
              {entry.mayEdit && (asking === entry.id ? (
                <p className="mt-0.5 whitespace-nowrap text-xs">
                  {t("confirmRemove")}{" "}
                  <button type="button" className="font-medium text-destructive hover:underline" data-testid="time-entry-remove-yes" onClick={() => { setAsking(null); void onRemove(entry.id) }}>{t("yes")}</button>{" "}
                  <button type="button" className="text-muted-foreground hover:underline" onClick={() => setAsking(null)}>{t("no")}</button>
                </p>
              ) : (
                <p className="mt-0.5 space-x-2.5 whitespace-nowrap text-xs text-muted-foreground">
                  <button type="button" className="hover:text-foreground hover:underline" data-testid="time-entry-edit" onClick={() => setEditing(entry.id)}>{t("edit")}</button>
                  <button type="button" className="hover:text-foreground hover:underline" data-testid="time-entry-remove" onClick={() => setAsking(entry.id)}>{t("remove")}</button>
                </p>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {finished.length > SHOWN && (
        <button type="button" className="block w-full border-t py-2 text-left text-sm font-medium text-muted-foreground hover:text-foreground hover:underline" onClick={() => setAll(!all)} data-testid="time-entries-more">
          {all ? t("showLess") : t("showAll", { count: finished.length })}
        </button>
      )}
      <p className="flex justify-between border-t pt-2.5 text-sm font-semibold"><span>{t("total")}</span><span className="tabular-nums">{duration(totalMinutes)}</span></p>
    </section>
  )
}

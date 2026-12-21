"use client"

/**
 * «Vaxt yaz» — how much, which day, a note if one is wanted (owner,
 * 2026-12-13). The same three fields in the task card and on «Vaxtım», where
 * the task is picked too; also the form a written entry is corrected in.
 * Under the amount stands what was understood: «90» is an hour and a half.
 */

import { useId, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { clockText, parseDuration } from "@/lib/tasks/time-entries"
import { useDuration } from "@/components/tasks/time/use-duration"

export interface TimeDraft { taskId?: string; minutes: number; day: string; note: string }

const inputClass = "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus:ring-2 focus:ring-ring/30"

export function LogTimeForm({ title, today, initial, tasks, onSubmit, onCancel }: {
  title?: string
  /** The organization's calendar day — the latest one time can be written for. */
  today: string
  initial?: { minutes: number; day: string; note: string | null }
  /** Offered when the form does not belong to one task. */
  tasks?: readonly { id: string; label: string }[]
  /** Resolves to a message when the server refused, to nothing when it is saved. */
  onSubmit: (draft: TimeDraft) => Promise<string | null | undefined>
  onCancel: () => void
}) {
  const t = useTranslations("taskTime")
  const { duration } = useDuration()
  const id = useId()
  const [amount, setAmount] = useState(initial ? clockText(initial.minutes) : "")
  const [day, setDay] = useState(initial?.day ?? today)
  const [note, setNote] = useState(initial?.note ?? "")
  const [taskId, setTaskId] = useState("")
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  const minutes = parseDuration(amount)
  const amountMissing = !minutes
  const taskMissing = !!tasks && !taskId
  const dayWrong = !day || day > today

  const submit = async () => {
    setTried(true)
    if (amountMissing || taskMissing || dayWrong || saving) return
    setSaving(true)
    setRefusal(null)
    const refused = await onSubmit({ ...(tasks ? { taskId } : {}), minutes, day, note: note.trim() })
    setSaving(false)
    if (refused) setRefusal(refused)
  }

  return (
    <form
      data-testid="log-time-form"
      onSubmit={(e) => { e.preventDefault(); void submit() }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel() } }}
      className="rounded-lg border bg-muted/30 p-3.5"
    >
      {title && <p className="mb-2.5 text-sm font-semibold">{title}</p>}
      {tasks && (
        <div className="mb-3">
          <label htmlFor={`${id}-task`} className="mb-1 block text-xs text-muted-foreground">{t("task")}</label>
          <select id={`${id}-task`} data-testid="log-time-task" value={taskId} onChange={(e) => setTaskId(e.target.value)} className={inputClass} aria-invalid={tried && taskMissing}>
            <option value="">{t("pickTask")}</option>
            {tasks.map((task) => <option key={task.id} value={task.id}>{task.label}</option>)}
          </select>
          {tried && taskMissing && <p className="mt-1 text-xs text-destructive">{t("taskMissing")}</p>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[8.5rem_10rem_minmax(0,1fr)]">
        <div>
          <label htmlFor={`${id}-amount`} className="mb-1 block text-xs text-muted-foreground">{t("amount")}</label>
          <input
            id={`${id}-amount`} data-testid="log-time-amount" autoFocus autoComplete="off" placeholder="1:30"
            value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputClass} font-medium tabular-nums`} aria-invalid={tried && amountMissing}
          />
        </div>
        <div>
          <label htmlFor={`${id}-day`} className="mb-1 block text-xs text-muted-foreground">{t("day")}</label>
          <input id={`${id}-day`} data-testid="log-time-day" type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} aria-invalid={dayWrong} />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <label htmlFor={`${id}-note`} className="mb-1 block text-xs text-muted-foreground">{t("note")}</label>
          <input id={`${id}-note`} data-testid="log-time-note" autoComplete="off" maxLength={500} placeholder={t("notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </div>
      </div>
      <p className={`mt-1.5 text-xs ${(tried || amount) && amountMissing ? "text-destructive" : "text-muted-foreground"}`} data-testid="log-time-hint" role={tried && amountMissing ? "alert" : undefined}>
        {minutes ? `= ${duration(minutes)}` : amount || tried ? t("amountWrong") : t("amountHint")}
      </p>
      {dayWrong && day > today && <p className="mt-1 text-xs text-destructive" role="alert">{t("dayAhead")}</p>}
      {refusal && <p className="mt-1 text-xs text-destructive" role="alert">{refusal}</p>}
      <div className="mt-3 flex gap-2 max-sm:[&>*]:flex-1">
        <Button type="submit" size="sm" disabled={saving} data-testid="log-time-save">{t("save")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>{t("cancel")}</Button>
      </div>
    </form>
  )
}

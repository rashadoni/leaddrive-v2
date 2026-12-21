"use client"

/**
 * Changing a record from its title (owner 2026-12-21: «где менять название сделки… оно не кликается, нет кнопки
 * карандаша»). Editing was an item under «Daha çox», and the title did nothing when pressed.
 *
 * - `RecordEditButton` — «Redaktə et» in words at the end of the title row of every card; it opens the record's
 *   whole form. It is not repeated under «Daha çox».
 * - `EditableRecordName` — the name itself with a pencil: pressed, it is typed right in the title. Where a name is
 *   not typed at all (deal names assembled by the organisation's rule), pressing leads to where its parts are changed.
 */
import { useEffect, useRef, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"

export function RecordEditButton({ label, hint, onClick, testId, className }: { label: string; hint?: string; onClick: () => void; testId?: string; className?: string }) {
  return (
    <Hint text={hint}>
      <Button type="button" variant="outline" className={cn("h-9 shrink-0 gap-1.5", className)} onClick={onClick} data-testid={testId}>
        <Pencil className="h-4 w-4" />{label}
      </Button>
    </Hint>
  )
}

export function EditableRecordName({ name, canEdit, onSave, instead, maxLength = 200, testId = "record-name" }: {
  name: string
  canEdit: boolean
  /** Saves the name; the text to show when it was refused, `null` when saved. */
  onSave: (name: string) => Promise<string | null>
  /** The name is not typed here: what pressing it does, and the line that says why. */
  instead?: { onClick: () => void; hint: string }
  maxLength?: number
  testId?: string
}) {
  const t = useTranslations("recordActions")
  const tc = useTranslations("common")
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const editing = draft !== null
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select() } }, [editing])

  if (!canEdit) return <h1 className="line-clamp-2 min-w-0 break-words text-xl font-bold tracking-tight">{name}</h1>

  const close = () => { setDraft(null); setError("") }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || draft === null) return
    const next = draft.trim()
    if (!next) { setError(t("nameEmpty")); input.current?.focus(); return }
    if (next === name) { close(); return }
    setBusy(true)
    setError("")
    const refused = await onSave(next)
    setBusy(false)
    if (refused) setError(refused)
    else close()
  }

  if (draft !== null) {
    return (
      <form onSubmit={(event) => void save(event)} className="flex w-full min-w-0 flex-col gap-1" data-testid={`${testId}-form`}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            ref={input}
            value={draft}
            maxLength={maxLength}
            aria-label={tc("name")}
            aria-invalid={error ? true : undefined}
            onChange={(event) => { setDraft(event.target.value); setError("") }}
            onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.preventDefault(); close() } }}
            className="h-10 min-w-0 flex-[1_1_260px] text-lg font-bold sm:max-w-xl"
          />
          <Button type="submit" disabled={busy} className="h-10 gap-1.5" data-testid={`${testId}-save`}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}{tc("save")}
          </Button>
          <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={close}>{tc("cancel")}</Button>
        </div>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      </form>
    )
  }

  return (
    <h1 className="min-w-0 text-xl font-bold tracking-tight">
      <Hint text={instead?.hint ?? t("renameHint")}>
        <button
          type="button"
          data-testid={testId}
          onClick={() => (instead ? instead.onClick() : setDraft(name))}
          className="flex max-w-full items-center gap-2 rounded-lg py-0.5 pr-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="line-clamp-2 min-w-0 break-words">{name}</span>
          <Pencil aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </Hint>
    </h1>
  )
}

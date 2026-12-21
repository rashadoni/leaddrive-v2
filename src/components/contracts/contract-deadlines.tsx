"use client"

/**
 * «Сроки и обязательства» on the contract card (owner 2026-12-02, mock «Договор после подписи»,
 * «Давай»): who does what by when, who of our people watches it, when to remind them. A deadline is
 * a day, every month, or after an event; the other side's obligations are watched the same way. What
 * the contract AI found in the text is offered with «Добавить в сроки», which fills the form.
 *
 * The rules — src/lib/clm/contract-deadlines.ts; the routes — /api/v1/contracts/[id]/milestones.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Plus, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import {
  alreadyAdded,
  daysLeft,
  deadlineInputProblem,
  deadlineState,
  DEFAULT_REMIND_DAYS,
  draftFromObligation,
  isOpen,
  isWaitingForEvent,
  sortDeadlines,
  urgentDeadline,
  type DeadlineInput,
  type FoundObligation,
} from "@/lib/clm/contract-deadlines"

type Translate = (key: string, values?: Record<string, string | number>) => string

export interface DeadlineRecord {
  id: string
  label: string
  status: string
  dueAt: string | null
  completedAt: string | null
  ownerUserId: string | null
  party: string
  repeat: string | null
  eventText: string | null
  eventAt: string | null
  afterEventDays: number | null
  afterEventWorkingDays: boolean
  remindDaysBefore: number | null
  clauseRef: string | null
}

interface Person {
  id: string
  name: string | null
  email: string
  /** Opens the contracts module: only those are offered as the one who watches (api/v1/contracts/people). */
  opens?: boolean
}

export interface DeadlinesSummary {
  open: number
  overdue: number
  next: string | null
  /** The deadline «Что сделать сейчас» names (src/lib/clm/contract-deadlines.ts `urgentDeadline`). */
  urgent: { id: string; label: string; party: string; dueAt: string; due: string; state: "overdue" | "soon"; days: number } | null
}

const REMIND_CHOICES = [0, 1, 2, 3, 7, 14, 30, 60, 90]
const EMPTY: DeadlineInput & { ownerUserId: string } = {
  label: "",
  party: "ours",
  when: "date",
  dueAt: null,
  eventText: null,
  afterEventDays: null,
  afterEventWorkingDays: true,
  remindDaysBefore: DEFAULT_REMIND_DAYS,
  clauseRef: null,
  ownerUserId: "",
}

type Form = typeof EMPTY & { editing: string | null; fromAi?: boolean }

export function ContractDeadlines({
  contractId,
  canWrite,
  canDelete,
  currentUserId = null,
  onSummary,
  onRemind,
}: {
  contractId: string
  canWrite: boolean
  canDelete: boolean
  /** The person may mark their own deadline done even without the right to edit contracts. */
  currentUserId?: string | null
  onSummary?: (summary: DeadlinesSummary) => void
  /** «Напомнить клиенту» on a deadline the other side missed: the card opens a claim letter about it. */
  onRemind?: (row: DeadlineRecord) => void
}) {
  const t = useTranslations("contractDeadlines") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const locale = useLocale()
  const [rows, setRows] = useState<DeadlineRecord[] | null>(null)
  // a read that failed is not «no deadlines» (audit 2026-12-05)
  const [loadFailed, setLoadFailed] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  // What the contract AI found in the text: null until read; `extracted` — a reading exists.
  const [found, setFound] = useState<FoundObligation[] | null>(null)
  const [extracted, setExtracted] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [form, setForm] = useState<Form | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/milestones`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success || !Array.isArray(json.data)) throw new Error("load")
      setRows(json.data)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
      // what was on screen stays; a first read that failed has nothing to show
      setRows((prev) => prev ?? [])
    }
  }, [contractId])

  useEffect(() => {
    void load()
    // the contracts module's own list (not the boards'): an organization with Contracts alone has its people too
    fetch("/api/v1/contracts/people")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setPeople(Array.isArray(json?.data) ? json.data : []))
      .catch(() => setPeople([]))
    fetch(`/api/v1/contracts/${contractId}/extract`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const data = json?.data
        setExtracted(Boolean(data && data.status === "completed"))
        setFound(data && data.status === "completed" && Array.isArray(data.extractedObligations) ? data.extractedObligations : [])
      })
      .catch(() => setFound(null))
  }, [contractId, load])

  const now = useMemo(() => new Date(), [rows])
  const sorted = useMemo(() => sortDeadlines(rows ?? []), [rows])
  const open = sorted.filter((row) => isOpen(row))
  const done = sorted.filter((row) => row.status === "completed")
  const personName = (id: string | null) => {
    const person = people.find((p) => p.id === id)
    return person ? person.name || person.email : null
  }
  const day = (value: string | Date) => {
    const d = new Date(value)
    return formatDate(d, locale, d.getUTCFullYear() === now.getUTCFullYear()
      ? { day: "2-digit", month: "2-digit", timeZone: "UTC" }
      : { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
  }

  useEffect(() => {
    if (!rows || !onSummary) return
    const overdue = open.filter((row) => deadlineState(row, now) === "overdue").length
    const firstDated = open.find((row) => row.dueAt !== null)
    const urgent = urgentDeadline(open, now)
    onSummary({
      open: open.length,
      overdue,
      next: firstDated?.dueAt ? day(firstDated.dueAt) : null,
      urgent: urgent && urgent.row.dueAt
        ? { id: urgent.row.id, label: urgent.row.label, party: urgent.row.party, dueAt: urgent.row.dueAt, due: day(urgent.row.dueAt), state: urgent.state, days: urgent.days }
        : null,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows])

  const labels = (rows ?? []).map((row) => row.label)
  const offers = (found ?? []).filter((item) => item.label.trim() && !alreadyAdded(item, labels)).slice(0, 5)

  const openForm = (seed?: Partial<Form>) => {
    setForm({ ...EMPTY, editing: null, ...seed })
    setFormError(null)
    setConfirmDelete(false)
  }
  const editRow = (row: DeadlineRecord) =>
    openForm({
      editing: row.id,
      label: row.label,
      party: row.party === "counterparty" ? "counterparty" : "ours",
      when: row.repeat === "monthly" ? "monthly" : isWaitingForEvent(row) ? "event" : "date",
      dueAt: row.dueAt ? row.dueAt.slice(0, 10) : null,
      eventText: row.eventText,
      afterEventDays: row.afterEventDays,
      afterEventWorkingDays: row.afterEventWorkingDays,
      remindDaysBefore: row.remindDaysBefore ?? DEFAULT_REMIND_DAYS,
      clauseRef: row.clauseRef,
      ownerUserId: row.ownerUserId ?? "",
    })

  const refusal = (code: unknown) =>
    code === "OWNER_NOT_FOUND" ? t("errOwner")
      : code === "DEADLINE_NOT_OPEN" ? t("errNotOpen")
        : code === "DEADLINE_NOT_WAITING" ? t("errNotWaiting")
          : code === "DEADLINE_DATE" || code === "DEADLINE_REPEAT" ? t("errDate")
            : code === "DEADLINE_FORBIDDEN" ? t("errForbidden")
            : t("errSave")

  const save = async () => {
    if (!form) return
    const problem = deadlineInputProblem(form)
    if (problem) {
      setFormError(t(problem === "label" ? "errLabel" : problem === "date" ? "errDate" : problem === "event" ? "errEvent" : "errSave"))
      return
    }
    setSaving(true)
    setFormError(null)
    const event = form.when === "event"
    const payload = {
      label: form.label.trim(),
      party: form.party,
      repeat: form.when === "monthly" ? "monthly" : null,
      dueAt: event ? null : form.dueAt,
      eventText: event ? form.eventText?.trim() ?? null : null,
      afterEventDays: event ? form.afterEventDays ?? 0 : null,
      afterEventWorkingDays: event ? form.afterEventWorkingDays : false,
      remindDaysBefore: form.remindDaysBefore,
      clauseRef: form.clauseRef?.trim() || null,
      ownerUserId: form.ownerUserId || null,
      // «Сроки и обязательства» says where a deadline came from: this one the contract AI found, a person confirmed.
      ...(form.fromAi && !form.editing ? { metadata: { foundByAi: true } } : {}),
    }
    try {
      const res = await fetch(form.editing ? `/api/v1/contracts/${contractId}/milestones/${form.editing}` : `/api/v1/contracts/${contractId}/milestones`, {
        method: form.editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFormError(refusal(json.code))
        return
      }
      toast.success(t("saved"))
      setForm(null)
      await load()
    } catch {
      setFormError(t("errSave"))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!form?.editing) return
    setSaving(true)
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/milestones/${form.editing}`, { method: "DELETE" })
      if (!res.ok) {
        setFormError(t("errSave"))
        return
      }
      toast.success(t("deleted"))
      setForm(null)
      await load()
    } catch {
      setFormError(t("errSave"))
    } finally {
      setSaving(false)
    }
  }

  const progress = async (row: DeadlineRecord, step: "done" | "event") => {
    setBusy(row.id)
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/milestones/${row.id}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast.error(refusal(json.code))
        await load()
        return
      }
      const next: DeadlineRecord = json.data
      if (step === "event") toast.success(t("eventDone", { date: next.dueAt ? day(next.dueAt) : "—" }))
      else if (next.status === "completed") toast.success(t("doneOnce"))
      else toast.success(t("doneMonthly", { date: next.dueAt ? day(next.dueAt) : "—" }))
      await load()
    } catch {
      toast.error(t("errSave"))
    } finally {
      setBusy(null)
    }
  }

  const findWithAi = async () => {
    setExtracting(true)
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/extract`, { method: "POST" })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        // The route's own words are English; the person reads why in theirs.
        toast.error(t(res.status === 403 ? "aiOff" : res.status === 429 ? "aiLimit" : res.status === 413 ? "aiTooLong" : res.status === 400 ? "aiNoText" : "aiError"))
        return
      }
      const obligations = Array.isArray(json?.data?.extractedObligations) ? json.data.extractedObligations : []
      setFound(obligations)
      setExtracted(true)
      if (obligations.filter((item: FoundObligation) => !alreadyAdded(item, labels)).length === 0) toast.info(t("aiNothing"))
    } catch {
      toast.error(t("aiError"))
    } finally {
      setExtracting(false)
    }
  }

  const whenText = (row: DeadlineRecord) => {
    if (row.status === "completed") return { main: row.completedAt ? day(row.completedAt) : "—", sub: t("doneSub") }
    if (isWaitingForEvent(row)) return { main: t("waiting"), sub: t("waitingSub") }
    const left = daysLeft(row, now) ?? 0
    const sub = row.repeat === "monthly" && left >= 0
      ? t("monthly")
      : left < 0 ? t("overdueBy", { days: -left }) : left === 0 ? t("today") : t("inDays", { days: left })
    return { main: day(row.dueAt!), sub }
  }

  const renderRow = (row: DeadlineRecord) => {
    const state = deadlineState(row, now)
    const when = whenText(row)
    const owner = personName(row.ownerUserId)
    const theirs = row.party === "counterparty"
    const waiting = isWaitingForEvent(row)
    return (
      <div
        key={row.id}
        className={cn("grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 sm:grid-cols-[7rem_minmax(0,1fr)_auto]", state === "done" && "opacity-70")}
        data-testid={`deadline-${row.id}`}
        data-state={state}
      >
        <div>
          <div className={cn("text-sm font-bold", state === "overdue" && "text-destructive")}>{when.main}</div>
          <div className={cn("text-xs", state === "overdue" ? "text-destructive" : "text-muted-foreground")}>{when.sub}</div>
        </div>
        <div className="min-w-0">
          <div className={cn("text-sm font-semibold", state === "done" && "line-through")}>
            {row.eventText && (waiting || row.eventAt) ? t("eventArrow", { event: row.eventText, label: row.label }) : row.label}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("rounded-md px-1.5 py-px font-semibold", theirs ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" : "bg-muted text-foreground")}>
              {theirs ? t("partyTheirs") : t("partyOurs")}
            </span>
            <span>{owner ? (theirs ? t("watches", { name: owner }) : owner) : t("ownerNone")}</span>
            {row.repeat === "monthly" && <span>· {t("monthly")}</span>}
            {waiting && row.afterEventDays ? (
              <span>· {t(row.afterEventWorkingDays ? "afterWorkingDays" : "afterDays", { days: row.afterEventDays })}</span>
            ) : null}
            {isOpen(row) && !waiting && (
              <span>· {(row.remindDaysBefore ?? DEFAULT_REMIND_DAYS) === 0 ? t("remindSameDay") : t("remind", { days: row.remindDaysBefore ?? DEFAULT_REMIND_DAYS })}</span>
            )}
            {row.clauseRef && <span className="rounded-md border px-1.5 py-px">{t("clause", { ref: row.clauseRef })}</span>}
          </div>
        </div>
        {(canWrite || (currentUserId !== null && row.ownerUserId === currentUserId)) && (
          <div className="col-span-2 flex flex-wrap items-start gap-1.5 sm:col-span-1 sm:justify-end">
            {isOpen(row) && (waiting ? (
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy === row.id} onClick={() => void progress(row, "event")}>
                {busy === row.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{t("happened")}
              </Button>
            ) : (
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy === row.id} onClick={() => void progress(row, "done")}>
                {busy === row.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{t("done")}
              </Button>
            ))}
            {canWrite && onRemind && theirs && state === "overdue" && (
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => onRemind(row)} data-testid={`deadline-remind-${row.id}`}>
                {t("remindClient")}
              </Button>
            )}
            {canWrite && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => editRow(row)}>{t("edit")}</Button>}
          </div>
        )}
      </div>
    )
  }

  const choice = (on: boolean) => (on ? "selected" : "outline") as "selected" | "outline"
  const formBlock = form && (
    <div className="grid gap-3 rounded-xl border bg-muted/30 p-3 sm:grid-cols-3" data-testid="deadline-form">
      <p className="text-sm font-bold sm:col-span-3">{form.editing ? t("formEdit") : t("formNew")}</p>
      <div className="space-y-1 sm:col-span-3">
        <Label htmlFor="deadline-label" className="text-xs">{t("fWhat")}</Label>
        <Input id="deadline-label" value={form.label} placeholder={t("fWhatPlaceholder")} onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium">{t("fParty")}</span>
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="sm" className="h-8" variant={choice(form.party === "ours")} onClick={() => setForm({ ...form, party: "ours" })}>{t("partyOursLong")}</Button>
          <Button type="button" size="sm" className="h-8" variant={choice(form.party === "counterparty")} onClick={() => setForm({ ...form, party: "counterparty" })}>{t("partyTheirsLong")}</Button>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="deadline-owner" className="text-xs">{t("fOwner")}</Label>
        <select id="deadline-owner" value={form.ownerUserId} onChange={(e) => setForm({ ...form, ownerUserId: e.target.value })} className="flex h-9 w-full rounded-lg border border-input bg-card px-2 text-sm">
          <option value="">{t("fOwnerNone")}</option>
          {people
            .filter((person) => person.opens !== false || person.id === form.ownerUserId)
            .map((person) => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium">{t("fWhen")}</span>
        <div className="flex flex-wrap gap-1">
          {(["date", "monthly", "event"] as const).map((when) => (
            <Button key={when} type="button" size="sm" className="h-8" variant={choice(form.when === when)} onClick={() => setForm({ ...form, when })}>
              {t(when === "date" ? "whenDate" : when === "monthly" ? "whenMonthly" : "whenEvent")}
            </Button>
          ))}
        </div>
      </div>
      {form.when === "event" ? (
        <>
          <div className="space-y-1">
            <Label htmlFor="deadline-event" className="text-xs">{t("fEvent")}</Label>
            <Input id="deadline-event" value={form.eventText ?? ""} placeholder={t("fEventPlaceholder")} onChange={(e) => setForm({ ...form, eventText: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="deadline-days" className="text-xs">{t("fAfterDays")}</Label>
            <div className="flex items-center gap-2">
              <Input id="deadline-days" type="number" min={0} max={365} className="w-20" value={form.afterEventDays ?? ""} onChange={(e) => setForm({ ...form, afterEventDays: e.target.value === "" ? null : Number(e.target.value) })} />
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={form.afterEventWorkingDays} onChange={(e) => setForm({ ...form, afterEventWorkingDays: e.target.checked })} />
                {t("fWorking")}
              </label>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-1">
          <Label htmlFor="deadline-date" className="text-xs">{form.when === "monthly" ? t("fFirstDate") : t("fDate")}</Label>
          <Input id="deadline-date" type="date" value={form.dueAt ?? ""} onChange={(e) => setForm({ ...form, dueAt: e.target.value || null })} />
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="deadline-remind" className="text-xs">{t("fRemind")}</Label>
        <select id="deadline-remind" value={form.remindDaysBefore ?? DEFAULT_REMIND_DAYS} onChange={(e) => setForm({ ...form, remindDaysBefore: Number(e.target.value) })} className="flex h-9 w-full rounded-lg border border-input bg-card px-2 text-sm">
          {REMIND_CHOICES.map((days) => <option key={days} value={days}>{days === 0 ? t("remindSameDayOption") : t("remindOption", { days })}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="deadline-clause" className="text-xs">{t("fClause")}</Label>
        <Input id="deadline-clause" value={form.clauseRef ?? ""} placeholder={t("fClausePlaceholder")} onChange={(e) => setForm({ ...form, clauseRef: e.target.value })} />
      </div>
      {formError && <p className="text-sm text-destructive sm:col-span-3" role="alert">{formError}</p>}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <Button type="button" size="sm" onClick={() => void save()} disabled={saving} data-testid="deadline-save">
          {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setForm(null)}>{tc("cancel")}</Button>
        {form.editing && canDelete && (confirmDelete ? (
          <span className="ml-auto flex items-center gap-2 text-sm">
            {t("deleteConfirm")}
            <Button type="button" size="sm" variant="destructive" onClick={() => void remove()} disabled={saving}>{t("delete")}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>{tc("cancel")}</Button>
          </span>
        ) : (
          <Button type="button" size="sm" variant="ghost" className="ml-auto text-destructive" onClick={() => setConfirmDelete(true)}>{t("delete")}</Button>
        ))}
      </div>
    </div>
  )

  return (
    <div className="space-y-3" data-testid="contract-deadlines">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
        {canWrite && !form && (
          <Button size="sm" variant="outline" onClick={() => openForm()} data-testid="deadline-add">
            <Plus className="mr-1 h-3.5 w-3.5" />{t("add")}
          </Button>
        )}
      </div>

      {rows === null ? (
        <div className="flex justify-center py-4 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
      ) : loadFailed && open.length === 0 && done.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="deadlines-load-failed">
          <p role="alert" className="text-destructive">{t("loadFailed")}</p>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void load()} data-testid="deadlines-retry">{t("retry")}</Button>
        </div>
      ) : open.length === 0 && done.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div>{open.map(renderRow)}</div>
      )}

      {done.length > 0 && (
        <div>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setShowDone(!showDone)}>
            {showDone ? t("hideDone") : t("showDone", { count: done.length })}
          </Button>
          {showDone && <div>{done.map(renderRow)}</div>}
        </div>
      )}

      {canWrite && offers.length > 0 && (
        <div className="space-y-2 rounded-xl border border-dashed border-blue-400/70 bg-blue-50/60 p-3 dark:bg-blue-950/30" data-testid="deadline-ai-offers">
          <p className="flex items-center gap-1.5 text-sm font-bold text-blue-800 dark:text-blue-300"><Sparkles className="h-4 w-4" />{t("aiFound")}</p>
          {offers.map((item, index) => (
            <div key={`${item.label}-${index}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 flex-1 basis-60">
                {item.label}
                {item.dueDateText && <span className="text-muted-foreground"> — {item.dueDateText}</span>}
              </span>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openForm({ ...draftFromObligation(item), fromAi: true })}>{t("aiAdd")}</Button>
            </div>
          ))}
        </div>
      )}
      {canWrite && found !== null && !extracted && !form && (
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void findWithAi()} disabled={extracting}>
          {extracting ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1 h-3.5 w-3.5" />}
          {extracting ? t("aiFinding") : t("aiFind")}
        </Button>
      )}

      {formBlock}
    </div>
  )
}

"use client"

/**
 * «Сроки и обязательства» of all contracts (owner 2026-12-02, mock «Договор после подписи»; made to explain itself
 * 2026-12-05, mock «Договоры: четыре экрана», «Давай»).
 *
 * /contracts/milestones — every open deadline in groups: overdue, the next seven days, the rest of this month,
 * later, and the ones waiting for an event. Two kinds of rows, one list:
 *   - the dates contracts have by themselves — «из договора»: a contract's end, the last day to object to its
 *     auto-renewal, the day an invoice is due (src/lib/clm/contract-auto-deadlines.ts). Nothing is stored; a row
 *     leads to the step that removes it («Продлить», «Решить», «Напомнить клиенту»);
 *   - the deadlines people added — by hand, or from what the contract AI found on a contract's card. «Готово» and
 *     «Наступило» work here as on the card.
 * Each row says where it came from. A plain deadline (a day) is added here; a monthly one or one counted from an
 * event — on the contract's card. An empty page says how deadlines come to be instead of «нет сроков».
 * Opens on everybody's: a contract's own dates are watched by its author, so «Мои» alone would hide most of the
 * list from whoever leads. The rules — src/lib/clm/contract-deadlines.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import { AlertTriangle, Bell, Check, Info, Loader2, Plus, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { moneyText } from "@/lib/clm/contract-documents"
import { daysLeft, deadlineGroup, isWaitingForEvent, type DeadlineGroup } from "@/lib/clm/contract-deadlines"
import type { AutoDeadlineRow, DeadlineContractOption } from "@/lib/clm/contract-auto-deadlines"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface Row {
  id: string
  contractId: string
  contractNumber: string | null
  contractTitle: string | null
  companyName: string | null
  label: string
  dueAt: string | null
  completedAt: string | null
  status: string
  ownerName: string | null
  ownerUserId: string | null
  party: string
  repeat: string | null
  eventText: string | null
  eventAt: string | null
  afterEventDays: number | null
  afterEventWorkingDays: boolean
  remindDaysBefore: number | null
  clauseRef: string | null
  createdByName?: string | null
  foundByAi?: boolean
}

/** One line of the page: a deadline somebody added, or a date a contract has by itself. */
type Item =
  | { id: string; group: DeadlineGroup; ownerUserId: string | null; added: Row; auto?: undefined }
  | { id: string; group: DeadlineGroup; ownerUserId: string | null; auto: AutoDeadlineRow; added?: undefined }

type From = "all" | "contract" | "added"
interface Person { id: string; name: string | null; email: string; opens: boolean }
interface AddForm { label: string; contractId: string; dueAt: string; party: "ours" | "counterparty"; ownerUserId: string }

const GROUPS: DeadlineGroup[] = ["overdue", "week", "month", "later", "waiting"]
/** The route's largest page, and how many pages are read at most (10 000 open deadlines). */
const DEADLINES_PAGE = 200
const DEADLINES_MAX_PAGES = 50
const AS_OPEN_DAY = { status: "pending", repeat: null, eventText: null, eventAt: null, afterEventDays: null, afterEventWorkingDays: false, remindDaysBefore: null }
const SELECT = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm"

export default function ContractDeadlinesPage() {
  const t = useTranslations("contractDeadlines") as unknown as Translate
  const tp = useTranslations("contractDeadlinesPage") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const locale = useLocale()
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const role = (session?.user as { role?: string } | undefined)?.role ?? null
  // whoever edits contracts marks any deadline; anyone else — the ones they watch
  const canWrite = Boolean(role && checkPermission(role as Role, "contracts", "write"))
  const [mine, setMine] = useState(false)
  const [from, setFrom] = useState<From>("all")
  const [rows, setRows] = useState<Row[] | null>(null)
  const [auto, setAuto] = useState<AutoDeadlineRow[]>([])
  const [invoicesShown, setInvoicesShown] = useState(false)
  const [contracts, setContracts] = useState<DeadlineContractOption[]>([])
  const [contractsTotal, setContractsTotal] = useState(0)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<string | null>(null)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [form, setForm] = useState<AddForm | null>(null)
  const [formError, setFormError] = useState<{ label?: string; contract?: string; date?: string; save?: string }>({})
  const [saving, setSaving] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)

  const load = useCallback(async () => {
    setFailed(false)
    const answer = async (url: string) => {
      const res = await fetch(url)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      return json
    }
    const read = async (url: string) => (await answer(url)).data
    // Every open deadline, page by page (the route gives 200 at a time): the page used to read the first 200 and
    // stay silent about the rest (owner 2026-12-07, «пофикси»).
    const readAdded = async (): Promise<Row[]> => {
      const url = (page: number) => `/api/v1/contract-milestones?open=1&pageSize=${DEADLINES_PAGE}&page=${page}`
      const first = await answer(url(1))
      const pages = Math.min(Number(first.pagination?.totalPages) || 1, DEADLINES_MAX_PAGES)
      const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => read(url(i + 2))))
      return [first.data, ...rest].flat() as Row[]
    }
    try {
      // Both lists are read whole: «Мои» and «откуда» are counted and filtered here, so the buttons carry numbers.
      const [added, own] = await Promise.all([
        readAdded(),
        read("/api/v1/contract-milestones/automatic"),
      ])
      setRows(added)
      setAuto((own.rows ?? []) as AutoDeadlineRow[])
      setInvoicesShown(own.invoices === true)
      setContracts((own.contracts ?? []) as DeadlineContractOption[])
      setContractsTotal(Number(own.contractsTotal) || 0)
    } catch {
      setFailed(true)
      setRows([])
      setAuto([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const now = useMemo(() => new Date(), [rows])
  const day = (value: string) => {
    const d = new Date(value)
    return formatDate(d, locale, d.getUTCFullYear() === now.getUTCFullYear()
      ? { day: "2-digit", month: "2-digit", timeZone: "UTC" }
      : { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
  }
  const todayIso = now.toISOString().slice(0, 10)
  const fullDay = (value: string) => formatDate(new Date(value), locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })

  const items = useMemo(() => {
    const list: Item[] = []
    for (const row of rows ?? []) {
      const group = deadlineGroup(row, now)
      if (group) list.push({ id: row.id, group, ownerUserId: row.ownerUserId, added: row })
    }
    for (const row of auto) {
      const group = deadlineGroup({ ...AS_OPEN_DAY, dueAt: row.dueAt }, now)
      if (group) list.push({ id: row.id, group, ownerUserId: row.ownerUserId, auto: row })
    }
    const at = (item: Item) => (item.auto ? item.auto.dueAt : item.added.dueAt) ?? "9999"
    return list.sort((a, b) => at(a).localeCompare(at(b)))
  }, [rows, auto, now])

  const isMine = (item: Item) => userId !== null && item.ownerUserId === userId
  const whose = mine ? items.filter(isMine) : items
  const shown = whose.filter((item) => from === "all" || (from === "contract") === Boolean(item.auto))
  const grouped = new Map<DeadlineGroup, Item[]>()
  for (const item of shown) grouped.set(item.group, [...(grouped.get(item.group) ?? []), item])

  const progress = async (row: Row, step: "done" | "event") => {
    setBusy(row.id)
    try {
      const res = await fetch(`/api/v1/contracts/${row.contractId}/milestones/${row.id}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast.error(t(json.code === "DEADLINE_NOT_WAITING" ? "errNotWaiting" : json.code === "DEADLINE_NOT_OPEN" ? "errNotOpen" : json.code === "DEADLINE_FORBIDDEN" ? "errForbidden" : "errSave"))
      } else if (step === "event") {
        toast.success(t("eventDone", { date: json.data.dueAt ? day(json.data.dueAt) : "—" }))
      } else {
        toast.success(json.data.status === "completed" ? t("doneOnce") : t("doneMonthly", { date: json.data.dueAt ? day(json.data.dueAt) : "—" }))
      }
      await load()
    } catch {
      // no answer at all (the network): said in words, the row stays as it was
      toast.error(t("errSave"))
    } finally {
      setBusy(null)
    }
  }

  // «Решить» on the last day to object: the same two answers as the contract's card, by its own route.
  const decide = async (row: AutoDeadlineRow, action: "keep" | "stop") => {
    setBusy(row.id)
    try {
      const res = await fetch(`/api/v1/contracts/${row.contractId}/auto-renewal`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast.error(tp("decideFailed"))
      } else if (action === "keep") {
        toast.success(tp("keptDone", { date: row.renewal ? fullDay(row.renewal.nextEnd) : "—" }))
      } else {
        toast.success(tp("stoppedDone", { date: row.renewal ? fullDay(row.renewal.end) : "—" }))
      }
      setDeciding(null)
      await load()
    } catch {
      toast.error(tp("decideFailed"))
    } finally {
      setBusy(null)
    }
  }

  const openForm = () => {
    setForm({ label: "", contractId: contracts.length === 1 ? contracts[0].id : "", dueAt: "", party: "ours", ownerUserId: userId ?? "" })
    setFormError({})
    if (people === null) {
      fetch("/api/v1/contracts/people")
        .then((res) => res.json())
        .then((json) => setPeople(Array.isArray(json?.data) ? (json.data as Person[]).filter((person) => person.opens) : []))
        .catch(() => setPeople([]))
    }
  }

  const save = async () => {
    if (!form) return
    const problems: typeof formError = {}
    if (!form.label.trim()) problems.label = tp("errLabel")
    if (!form.contractId) problems.contract = tp("errContract")
    if (!form.dueAt) problems.date = tp("errDate")
    else if (form.dueAt < todayIso) problems.date = tp("errPast")
    setFormError(problems)
    if (problems.label || problems.contract || problems.date) return
    setSaving(true)
    try {
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(form.contractId)}/milestones`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: form.label.trim(), dueAt: form.dueAt, party: form.party, ownerUserId: form.ownerUserId || null }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFormError({ save: t(json.code === "OWNER_NOT_FOUND" ? "errOwner" : json.code === "DEADLINE_DATE" ? "errDate" : "errSave") })
        return
      }
      toast.success(tp("addedDone", { date: fullDay(form.dueAt) }))
      setForm(null)
      setFresh(json.data?.id ?? null)
      // the new deadline must not be hidden by a filter the person forgot about
      setFrom("all")
      if (form.ownerUserId !== userId) setMine(false)
      await load()
    } catch {
      setFormError({ save: t("errSave") })
    } finally {
      setSaving(false)
    }
  }

  const choice = (on: boolean) => (on ? "selected" : "outline") as "selected" | "outline"
  const count = (list: Item[]) => <span className="ml-1 opacity-70">{list.length}</span>
  const contractText = (number: string | null, title: string | null, party: string | null) => [number || title, party].filter(Boolean).join(" · ")
  const act = "h-7 px-2.5 text-xs"

  const sourceChip = (item: Item) => {
    if (item.auto) {
      const row = item.auto
      const hint = row.kind === "notice" && row.renewal
        ? tp("hintNotice", { end: fullDay(row.renewal.end), days: Math.round((new Date(row.renewal.end).getTime() - new Date(row.dueAt).getTime()) / 86_400_000) })
        : tp(row.kind === "invoice" ? "hintInvoice" : "hintEnd")
      return (
        <Hint text={hint}>
          <span tabIndex={0} className="inline-flex cursor-help items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-px font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" data-testid={`deadline-source-${item.id}`}>
            <Check className="h-3 w-3" aria-hidden />{tp("srcContract")}
          </span>
        </Hint>
      )
    }
    const name = item.added.createdByName
    if (item.added.foundByAi) {
      return (
        <Hint text={tp("hintAi")}>
          <span tabIndex={0} className="inline-flex cursor-help items-center gap-1 rounded-md bg-blue-50 px-1.5 py-px font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300" data-testid={`deadline-source-${item.id}`}>
            <Sparkles className="h-3 w-3" aria-hidden />{name ? tp("srcAi", { name }) : tp("srcAiNoName")}
          </span>
        </Hint>
      )
    }
    return <span className="rounded-md border px-1.5 py-px" data-testid={`deadline-source-${item.id}`}>{name ? tp("srcManual", { name }) : tp("srcManualNoName")}</span>
  }

  const partyChip = (theirs: boolean) => (
    <span className={cn("rounded-md px-1.5 py-px font-semibold", theirs ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" : "bg-muted text-foreground")}>
      {theirs ? tp("sideTheirs") : tp("sideOurs")}
    </span>
  )

  const autoLine = (item: Item & { auto: AutoDeadlineRow }) => {
    const row = item.auto
    const left = daysLeft({ dueAt: row.dueAt }, now) ?? 0
    const overdue = item.group === "overdue"
    const label = row.kind === "invoice" && row.invoice
      ? tp("autoInvoice", { number: row.invoice.number, amount: `${moneyText(row.invoice.amount)} ${row.invoice.currency}` })
      : tp(row.kind === "notice" ? "autoNotice" : "autoEnd")
    const sub = row.kind === "notice" && row.renewal ? tp("autoNoticeSub", { date: fullDay(row.renewal.nextEnd) }) : row.kind === "end" ? tp("autoEndSub") : null
    const href = `/contracts/${row.contractId}`
    return (
      <div key={item.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 sm:grid-cols-[7rem_minmax(0,1fr)_auto]" data-testid={`deadline-auto-${row.id}`}>
        <div>
          <div className={cn("text-sm font-bold tabular-nums", overdue && "text-destructive")}>{day(row.dueAt)}</div>
          <div className={cn("text-xs", overdue ? "text-destructive" : "text-muted-foreground")}>
            {left < 0 ? t("overdueBy", { days: -left }) : left === 0 ? t("today") : t("inDays", { days: left })}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold">{label}</div>
          {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Link href={href} className="font-semibold text-foreground hover:underline">{contractText(row.contractNumber, row.contractTitle, row.counterpartyName)}</Link>
            {sourceChip(item)}
            {partyChip(row.party === "counterparty")}
            {row.ownerName && <span>{t("watches", { name: row.ownerName })}</span>}
          </div>
        </div>
        <div className="col-span-2 flex flex-wrap items-start gap-1.5 sm:col-span-1 sm:justify-end">
          {!canWrite ? (
            <Button asChild size="sm" variant="outline" className={act}><Link href={href}>{tp("actOpen")}</Link></Button>
          ) : row.kind === "end" ? (
            <Button asChild size="sm" variant="outline" className={act}><Link href={`${href}?renew=1`} data-testid={`deadline-renew-${row.contractId}`}>{tp("actRenew")}</Link></Button>
          ) : row.kind === "invoice" ? (
            row.contractInForce && row.invoice ? (
              <Button asChild size="sm" variant="outline" className={act}>
                <Link href={`${href}?letter=claim&invoiceNo=${encodeURIComponent(row.invoice.number)}&invoiceDue=${encodeURIComponent(row.dueAt.slice(0, 10))}`} data-testid={`deadline-remind-${row.id}`}>{t("remindClient")}</Link>
              </Button>
            ) : (
              <Button asChild size="sm" variant="outline" className={act}><Link href={href}>{tp("actOpen")}</Link></Button>
            )
          ) : deciding === row.id ? (
            <>
              <Button size="sm" variant="outline" className={act} disabled={busy === row.id} onClick={() => void decide(row, "keep")} data-testid={`deadline-keep-${row.contractId}`}>{tp("actKeep")}</Button>
              <Button size="sm" variant="outline" className={act} disabled={busy === row.id} onClick={() => void decide(row, "stop")} data-testid={`deadline-stop-${row.contractId}`}>{tp("actStop")}</Button>
            </>
          ) : (
            <Button size="sm" variant="outline" className={act} onClick={() => setDeciding(row.id)} data-testid={`deadline-decide-${row.contractId}`}>{tp("actDecide")}</Button>
          )}
        </div>
      </div>
    )
  }

  const addedLine = (item: Item & { added: Row }) => {
    const row = item.added
    const left = daysLeft(row, now)
    const waiting = isWaitingForEvent(row)
    const theirs = row.party === "counterparty"
    const overdue = item.group === "overdue"
    return (
      <div key={item.id} className={cn("grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 sm:grid-cols-[7rem_minmax(0,1fr)_auto]", fresh === row.id && "rounded-md bg-primary/5 ring-2 ring-primary/30")} data-testid={`deadline-row-${row.id}`}>
        <div>
          <div className={cn("text-sm font-bold tabular-nums", overdue && "text-destructive")}>{row.dueAt ? day(row.dueAt) : t("waiting")}</div>
          <div className={cn("text-xs", overdue ? "text-destructive" : "text-muted-foreground")}>
            {waiting ? t("waitingSub") : left !== null && left < 0 ? t("overdueBy", { days: -left }) : left === 0 ? t("today") : row.repeat === "monthly" ? t("monthly") : t("inDays", { days: left ?? 0 })}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold">{row.eventText && waiting ? t("eventArrow", { event: row.eventText, label: row.label }) : row.label}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Link href={`/contracts/${row.contractId}`} className="font-semibold text-foreground hover:underline">{contractText(row.contractNumber, row.contractTitle, row.companyName)}</Link>
            {sourceChip(item)}
            {partyChip(theirs)}
            <span>{row.ownerName ? t("watches", { name: row.ownerName }) : t("ownerNone")}</span>
            {row.clauseRef && <span className="rounded-md border px-1.5 py-px">{t("clause", { ref: row.clauseRef })}</span>}
          </div>
        </div>
        <div className="col-span-2 flex flex-wrap items-start gap-1.5 sm:col-span-1 sm:justify-end">
          {/* the other side missed it: a claim letter from the contract's card, about this deadline */}
          {canWrite && theirs && overdue && (
            <Button asChild size="sm" variant="outline" className={act}>
              <Link href={`/contracts/${row.contractId}?letter=claim&milestone=${encodeURIComponent(row.id)}`} data-testid={`deadline-remind-${row.id}`}>{t("remindClient")}</Link>
            </Button>
          )}
          {(canWrite || (userId !== null && row.ownerUserId === userId)) && <Button size="sm" variant="outline" className={act} disabled={busy === row.id} onClick={() => void progress(row, waiting ? "event" : "done")}>
            {busy === row.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {waiting ? t("happened") : t("done")}
          </Button>}
        </div>
      </div>
    )
  }

  const fieldError = (text?: string) => text && (
    <p className="flex items-center gap-1 text-xs text-destructive" role="alert"><AlertTriangle className="h-3 w-3" aria-hidden />{text}</p>
  )

  const addForm = form && (
    <section className="rounded-xl border-2 border-primary/60 bg-card shadow-sm" data-testid="deadline-page-form" aria-label={t("formNew")}>
      <h2 className="px-4 pt-3.5 text-base font-bold">{t("formNew")}</h2>
      <div className="grid gap-3 px-4 py-3 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="dl-label" className="text-sm font-semibold">{tp("fWhat")}</label>
          <Input id="dl-label" autoFocus value={form.label} placeholder={tp("fWhatPlaceholder")} aria-invalid={Boolean(formError.label)} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          {fieldError(formError.label)}
        </div>
        <div className="space-y-1">
          <label htmlFor="dl-contract" className="text-sm font-semibold">{tp("fContract")}</label>
          <select id="dl-contract" className={SELECT} value={form.contractId} aria-invalid={Boolean(formError.contract)} onChange={(event) => setForm({ ...form, contractId: event.target.value })}>
            <option value="">{tp("fContractPick")}</option>
            {contracts.map((c) => <option key={c.id} value={c.id}>{contractText(c.contractNumber, c.title, c.counterpartyName)}</option>)}
          </select>
          {fieldError(formError.contract)}
        </div>
        <div className="space-y-1">
          <label htmlFor="dl-date" className="text-sm font-semibold">{tp("fDate")}</label>
          <Input id="dl-date" type="date" min={todayIso} value={form.dueAt} aria-invalid={Boolean(formError.date)} onChange={(event) => setForm({ ...form, dueAt: event.target.value })} />
          {fieldError(formError.date)}
        </div>
        <div className="space-y-1">
          <span className="block text-sm font-semibold">{t("fParty")}</span>
          <div className="flex gap-1" role="group" aria-label={t("fParty")}>
            <Button type="button" size="sm" variant={choice(form.party === "ours")} aria-pressed={form.party === "ours"} onClick={() => setForm({ ...form, party: "ours" })}>{t("partyOursLong")}</Button>
            <Button type="button" size="sm" variant={choice(form.party === "counterparty")} aria-pressed={form.party === "counterparty"} onClick={() => setForm({ ...form, party: "counterparty" })}>{t("partyTheirsLong")}</Button>
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor="dl-owner" className="text-sm font-semibold">{tp("fOwner")}</label>
          <select id="dl-owner" className={SELECT} value={form.ownerUserId} onChange={(event) => setForm({ ...form, ownerUserId: event.target.value })}>
            <option value="">{t("fOwnerNone")}</option>
            {(people ?? []).map((person) => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-muted/40 px-4 py-3">
        <p className="flex min-w-0 flex-1 basis-64 items-start gap-1.5 text-xs text-muted-foreground"><Bell className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{tp("formNote")}</p>
        <div className="flex flex-wrap items-center gap-2">
          {fieldError(formError.save)}
          <Button type="button" variant="outline" onClick={() => setForm(null)}>{tc("cancel")}</Button>
          <Button type="button" onClick={() => void save()} disabled={saving} data-testid="deadline-page-save">
            {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}{t("add")}
          </Button>
        </div>
      </div>
    </section>
  )

  // An empty page says how deadlines come to be; the one button is the step that makes the first one.
  const ways = (
    <section className="flex flex-col items-center gap-5 rounded-xl border bg-card px-5 py-8 text-center" data-testid="deadlines-empty">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight">{tp("waysTitle")}</h2>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-muted-foreground">{tp(contractsTotal === 0 ? "waysTextNone" : "waysTextSome")}</p>
      </div>
      <div className="grid w-full max-w-4xl gap-4 text-left sm:grid-cols-3 sm:gap-0 sm:divide-x">
        <div className="space-y-1 sm:px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"><Check className="h-4 w-4" aria-hidden /></span>
          <p className="flex flex-wrap items-center gap-2 pt-1 text-[15px] font-bold">{tp("way1")}<span className="rounded-full bg-emerald-50 px-2 py-px text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">{tp("way1Tag")}</span></p>
          <p className="text-sm text-muted-foreground">{tp(invoicesShown ? "way1Text" : "way1TextNoInvoices")}</p>
        </div>
        <div className="space-y-1 sm:px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border bg-muted text-muted-foreground"><Plus className="h-4 w-4" aria-hidden /></span>
          <p className="pt-1 text-[15px] font-bold">{tp("way2")}</p>
          <p className="text-sm text-muted-foreground">{tp("way2Text")}</p>
        </div>
        <div className="space-y-1 sm:px-5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border bg-muted text-muted-foreground"><Sparkles className="h-4 w-4" aria-hidden /></span>
          <p className="pt-1 text-[15px] font-bold">{tp("way3")}</p>
          <p className="text-sm text-muted-foreground">{tp("way3Text")}</p>
        </div>
      </div>
      {canWrite && (contracts.length > 0 ? (
        !form && <Button size="lg" onClick={openForm} data-testid="deadlines-empty-add"><Plus className="mr-1 h-4 w-4" />{t("add")}</Button>
      ) : contractsTotal === 0 ? (
        <div className="flex flex-col items-center gap-1.5">
          <Button asChild size="lg"><Link href="/contracts/new" data-testid="deadlines-first-contract"><Plus className="mr-1 h-4 w-4" />{tp("firstButton")}</Link></Button>
          <span className="text-xs text-muted-foreground">{tp("firstButtonNote")}</span>
        </div>
      ) : null)}
    </section>
  )

  const nothingAtAll = rows !== null && !failed && items.length === 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {tp("title")}
            <HelpButton slug="contracts-milestones" variant="label" />
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{tp("subtitle")}</p>
        </div>
        {canWrite && !form && !nothingAtAll && contracts.length > 0 && (
          <Button onClick={openForm} data-testid="deadline-page-add"><Plus className="mr-1 h-4 w-4" />{t("add")}</Button>
        )}
      </div>

      {addForm}

      {rows === null ? (
        <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : failed ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">{tp("loadError")}</p>
      ) : nothingAtAll ? (
        ways
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <div className="flex gap-1" role="group" aria-label={tp("whoseLabel")}>
              <Button size="sm" variant={choice(!mine)} aria-pressed={!mine} onClick={() => setMine(false)} data-testid="deadlines-everybody">{tp("everybody")}{count(items)}</Button>
              <Button size="sm" variant={choice(mine)} aria-pressed={mine} onClick={() => setMine(true)} data-testid="deadlines-mine">{tp("mine")}{count(items.filter(isMine))}</Button>
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label={tp("fromLabel")}>
              <Button size="sm" variant={choice(from === "all")} aria-pressed={from === "all"} onClick={() => setFrom("all")}>{tp("fromAll")}</Button>
              <Button size="sm" variant={choice(from === "contract")} aria-pressed={from === "contract"} onClick={() => setFrom("contract")} data-testid="deadlines-from-contract">{tp("fromContract")}{count(whose.filter((item) => item.auto))}</Button>
              <Button size="sm" variant={choice(from === "added")} aria-pressed={from === "added"} onClick={() => setFrom("added")} data-testid="deadlines-from-added">{tp("fromAdded")}{count(whose.filter((item) => item.added))}</Button>
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground" data-testid="deadlines-none">
              <p>{tp("noneFiltered")}</p>
              <Button size="sm" variant="outline" onClick={() => { setMine(false); setFrom("all") }}>{tp("showAll")}</Button>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border bg-card p-4">
              {GROUPS.filter((group) => grouped.has(group)).map((group) => (
                <section key={group} data-testid={`deadlines-group-${group}`}>
                  <h2 className={cn("mb-1 text-xs font-bold uppercase tracking-wide", group === "overdue" ? "text-destructive" : "text-muted-foreground")}>
                    {tp(`group_${group}`, { count: grouped.get(group)!.length })}
                  </h2>
                  {grouped.get(group)!.map((item) => (item.auto ? autoLine(item) : addedLine(item)))}
                </section>
              ))}
            </div>
          )}

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{tp(invoicesShown ? "footAuto" : "footAutoNoInvoices")}</p>
        </>
      )}
    </div>
  )
}

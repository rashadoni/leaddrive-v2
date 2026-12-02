"use client"

/**
 * «Сроки и обязательства» of all contracts (owner 2026-12-02, mock «Договор после подписи», «Давай»).
 *
 * /contracts/milestones — every open deadline in groups: overdue, the next seven days, the rest of
 * this month, later, and the ones waiting for an event. Opens on the person's own («Мои»); «Все» is
 * for whoever leads. «Готово» and «Наступило» work here as on the card; a deadline is made and edited
 * on its contract's card. The rules — src/lib/clm/contract-deadlines.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { daysLeft, deadlineGroup, isWaitingForEvent, type DeadlineGroup } from "@/lib/clm/contract-deadlines"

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
}

const GROUPS: DeadlineGroup[] = ["overdue", "week", "month", "later", "waiting"]

export default function ContractDeadlinesPage() {
  const t = useTranslations("contractDeadlines") as unknown as Translate
  const tp = useTranslations("contractDeadlinesPage") as unknown as Translate
  const locale = useLocale()
  const { data: session } = useSession()
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const role = (session?.user as { role?: string } | undefined)?.role ?? null
  // whoever edits contracts marks any deadline; anyone else — the ones they watch
  const canWrite = Boolean(role && checkPermission(role as Role, "contracts", "write"))
  const [mine, setMine] = useState(true)
  const [party, setParty] = useState<"all" | "ours" | "counterparty">("all")
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setFailed(false)
    const query = new URLSearchParams({ open: "1", pageSize: "200" })
    if (mine) query.set("mine", "1")
    if (party !== "all") query.set("party", party)
    try {
      const res = await fetch(`/api/v1/contract-milestones?${query}`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setRows(json.data)
    } catch {
      setFailed(true)
      setRows([])
    }
  }, [mine, party])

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
  const grouped = useMemo(() => {
    const map = new Map<DeadlineGroup, Row[]>()
    for (const row of rows ?? []) {
      const group = deadlineGroup(row, now)
      if (!group) continue
      map.set(group, [...(map.get(group) ?? []), row])
    }
    return map
  }, [rows, now])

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
    } finally {
      setBusy(null)
    }
  }

  const choice = (on: boolean) => (on ? "selected" : "outline") as "selected" | "outline"
  const total = rows?.length ?? 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {tp("title")}
            <HelpButton slug="contracts-milestones" variant="label" />
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{tp("subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1" role="group" aria-label={tp("whoseLabel")}>
            <Button size="sm" variant={choice(mine)} onClick={() => setMine(true)}>{tp("mine")}</Button>
            <Button size="sm" variant={choice(!mine)} onClick={() => setMine(false)}>{tp("everybody")}</Button>
          </div>
          <div className="flex gap-1" role="group" aria-label={tp("sideLabel")}>
            <Button size="sm" variant={choice(party === "all")} onClick={() => setParty("all")}>{tp("bothSides")}</Button>
            <Button size="sm" variant={choice(party === "ours")} onClick={() => setParty("ours")}>{t("partyOursLong")}</Button>
            <Button size="sm" variant={choice(party === "counterparty")} onClick={() => setParty("counterparty")}>{t("partyTheirsLong")}</Button>
          </div>
        </div>
      </div>

      {rows === null ? (
        <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : failed ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">{tp("loadError")}</p>
      ) : total === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground" data-testid="deadlines-empty">{mine ? tp("emptyMine") : tp("empty")}</p>
      ) : (
        <div className="space-y-4 rounded-xl border bg-card p-4">
          {GROUPS.filter((group) => grouped.has(group)).map((group) => (
            <section key={group} data-testid={`deadlines-group-${group}`}>
              <h2 className={cn("mb-1 text-xs font-bold uppercase tracking-wide", group === "overdue" ? "text-destructive" : "text-muted-foreground")}>
                {tp(`group_${group}`, { count: grouped.get(group)!.length })}
              </h2>
              {grouped.get(group)!.map((row) => {
                const left = daysLeft(row, now)
                const waiting = isWaitingForEvent(row)
                const theirs = row.party === "counterparty"
                return (
                  <div key={row.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 sm:grid-cols-[7rem_minmax(0,1fr)_auto]" data-testid={`deadline-row-${row.id}`}>
                    <div>
                      <div className={cn("text-sm font-bold", group === "overdue" && "text-destructive")}>{row.dueAt ? day(row.dueAt) : t("waiting")}</div>
                      <div className={cn("text-xs", group === "overdue" ? "text-destructive" : "text-muted-foreground")}>
                        {waiting ? t("waitingSub") : left !== null && left < 0 ? t("overdueBy", { days: -left }) : left === 0 ? t("today") : row.repeat === "monthly" ? t("monthly") : t("inDays", { days: left ?? 0 })}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{row.eventText && waiting ? t("eventArrow", { event: row.eventText, label: row.label }) : row.label}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <Link href={`/contracts/${row.contractId}`} className="font-semibold text-primary hover:underline">
                          {[row.contractNumber || row.contractTitle, row.companyName].filter(Boolean).join(" · ")}
                        </Link>
                        <span className={cn("rounded-md px-1.5 py-px font-semibold", theirs ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" : "bg-muted text-foreground")}>
                          {theirs ? t("partyTheirs") : t("partyOurs")}
                        </span>
                        {!mine && <span>{row.ownerName ?? t("ownerNone")}</span>}
                        {row.clauseRef && <span className="rounded-md border px-1.5 py-px">{t("clause", { ref: row.clauseRef })}</span>}
                      </div>
                    </div>
                    <div className="col-span-2 flex flex-wrap items-start gap-1.5 sm:col-span-1 sm:justify-end">
                      {/* the other side missed it: a claim letter from the contract's card, about this deadline */}
                      {canWrite && theirs && group === "overdue" && (
                        <Button asChild size="sm" variant="outline" className="h-7 px-2.5 text-xs">
                          <Link href={`/contracts/${row.contractId}?letter=claim&milestone=${encodeURIComponent(row.id)}`} data-testid={`deadline-remind-${row.id}`}>{t("remindClient")}</Link>
                        </Button>
                      )}
                      {(canWrite || (userId !== null && row.ownerUserId === userId)) && <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy === row.id} onClick={() => void progress(row, waiting ? "event" : "done")}>
                        {busy === row.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        {waiting ? t("happened") : t("done")}
                      </Button>}
                    </div>
                  </div>
                )
              })}
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

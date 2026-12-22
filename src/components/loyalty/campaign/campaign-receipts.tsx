"use client"

/** Receipts of a campaign: the queue for a person first — the photo, what was read from it, accept or reject. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, HelpCircle, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { EntryFilter, StaffEntry } from "@/lib/loyalty/campaign/admin"
import { REJECT_REASONS, type CheckValue } from "@/lib/loyalty/campaign/check"
import { Mark, Notice, ask, dayText, momentText, type Tone } from "./campaign-parts"

const FILTERS: EntryFilter[] = ["review", "approved", "rejected", "winners", "all"]
const TONE: Record<StaffEntry["status"], Tone> = { review: "wait", approved: "good", rejected: "bad" }

export function CampaignReceipts({ id, mayManage, waiting, onChanged }: { id: string; mayManage: boolean; waiting: number; onChanged: () => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const [filter, setFilter] = useState<EntryFilter>("review")
  const [rows, setRows] = useState<StaffEntry[] | null>(null)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  // A receipt decided here stays where it was, with its answer, until another list is opened: the queue is asked for
  // again right after the decision, and the row would leave from under the person's eyes.
  const decided = useRef(new Set<string>())
  // Only the newest read is shown: an answer that comes after another list was chosen belongs to the list left behind.
  const reads = useRef(0)

  const load = useCallback(async (page: number) => {
    const read = ++reads.current
    const answer = await ask<{ entries: StaffEntry[]; more: boolean }>(`/${encodeURIComponent(id)}/entries?filter=${filter}&page=${page}`)
    if (read !== reads.current) return
    setFailed(!answer.ok)
    if (!answer.ok) return
    setMore(answer.data.more)
    setRows((now) => {
      const kept = (now ?? []).filter((row) => page > 0 || decided.current.has(row.id))
      return [...kept, ...answer.data.entries.filter((row) => !kept.some((old) => old.id === row.id))]
    })
  }, [id, filter])

  // A new receipt in the queue (the campaign is asked for every 20 s) brings the list again.
  useEffect(() => {
    void load(0)
  }, [load, waiting])

  function pick(next: EntryFilter) {
    setFilter(next)
    decided.current.clear()
    setRows(null)
    setOpen(null)
    // The same list pressed again is asked for again: the effect above answers only to a new one.
    if (next === filter) void load(0)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("tabs.receipts")}>
        {FILTERS.map((key) => <Button key={key} size="sm" variant={filter === key ? "selected" : "outline"} aria-pressed={filter === key} onClick={() => pick(key)} data-testid={`receipts-${key}`}>{t(`filters.${key}`)}{key === "review" && waiting > 0 ? ` · ${waiting}` : ""}</Button>)}
      </div>
      {failed && <Notice tone="bad">{t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load(0)}>{t("retry")}</Button></Notice>}
      {!rows && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>}
      {rows?.length === 0 && <Notice tone="calm">{filter === "review" ? t("queueEmpty") : t("listEmpty")}</Notice>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-border overflow-clip rounded-xl border border-border bg-card" data-testid="receipts-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40" data-testid="receipt-row">
                <span className="w-32 tabular-nums text-muted-foreground">{momentText(row.at)}</span>
                <b className="font-semibold tabular-nums">{row.phone}</b>
                <span className="min-w-0 flex-1 text-muted-foreground">{row.store ?? row.read?.store ?? ""}</span>
                {row.reason && <span>{t(`reasons.${row.reason}`)}</span>}
                {row.result === "won" && <span className="font-medium">{row.prize}</span>}
                <Mark tone={TONE[row.status]}>{t(`entry.${row.status}`)}</Mark>
                <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open === row.id ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {open === row.id && (
                <ReceiptDetail campaignId={id} entry={row} mayManage={mayManage} onDecided={(entry) => {
                  decided.current.add(entry.id)
                  setRows((now) => now?.map((old) => (old.id === entry.id ? entry : old)) ?? null)
                  onChanged()
                }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {more && rows && <Button variant="outline" onClick={() => void load(Math.ceil(rows.length / 40))}>{t("more")}</Button>}
    </div>
  )
}

function CheckLine({ value, children }: { value: CheckValue; children: React.ReactNode }) {
  const Icon = value === "ok" ? Check : value === "fail" ? X : HelpCircle
  const color = value === "ok" ? "text-emerald-700 dark:text-emerald-300" : value === "fail" ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-200"
  return <li className="flex items-start gap-2"><Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} aria-hidden /><span>{children}</span></li>
}

function ReceiptDetail({ campaignId, entry, mayManage, onDecided }: { campaignId: string; entry: StaffEntry; mayManage: boolean; onDecided: (entry: StaffEntry) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const photo = `/api/v1/loyalty-campaigns/${encodeURIComponent(campaignId)}/entries/${encodeURIComponent(entry.id)}/photo`
  const { read, checks } = entry

  async function decide(body: { approve: true } | { approve: false; reason: string }) {
    if (busy) return
    setBusy(true)
    setNote(null)
    const answer = await ask<{ entry: StaffEntry; told: boolean }>(`/${encodeURIComponent(campaignId)}/entries/${encodeURIComponent(entry.id)}`, body)
    setBusy(false)
    if (!answer.ok) return setNote({ ok: false, text: t.has(`errors.${answer.code}`) ? t(`errors.${answer.code}`) : t("errors.FAILED") })
    setRejecting(false)
    setNote({ ok: true, text: `${body.approve ? t("decided.approved") : t("decided.rejected")} ${answer.data.told ? t("decided.told") : t("decided.onPage")}` })
    onDecided(answer.data.entry)
  }

  return (
    <div className="grid gap-6 border-t border-border bg-muted/20 p-4 sm:p-5 lg:grid-cols-2" data-testid="receipt-detail">
      <div>
        {entry.hasPhoto ? (
          <a href={photo} target="_blank" rel="noopener noreferrer" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element -- a sealed file, unsealed for this person only */}
            <img src={photo} alt={t("detail.photo")} className="max-h-[34rem] w-full rounded-lg border border-border bg-white object-contain" />
            <span className="mt-2 inline-block text-sm font-medium text-primary">{t("detail.big")}</span>
          </a>
        ) : <Notice tone="calm">{t("detail.noPhoto")}</Notice>}
      </div>
      <div className="space-y-5 text-sm">
        {checks && (
          <div>
            <h3 className="mb-2 font-semibold">{t("detail.checks")}</h3>
            <ul className="space-y-1.5">
              <CheckLine value={checks.readable}>{t("detail.readable")}</CheckLine>
              <CheckLine value={checks.day}>{t("detail.day")}{read?.day ? `: ${dayText(read.day)}` : ""}</CheckLine>
              <CheckLine value={checks.items}>{t("detail.items", { found: checks.found })}{checks.doubtful > 0 ? ` ${t("detail.doubtful", { count: checks.doubtful })}` : ""}</CheckLine>
              <CheckLine value={checks.unused}>{t("detail.unused")}</CheckLine>
            </ul>
          </div>
        )}
        {read && read.items.length > 0 ? (
          <div>
            <h3 className="mb-2 font-semibold">{t("detail.read")}</h3>
            <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {([["store", read.store], ["time", read.time], ["number", read.number], ["fiscalId", read.fiscalId], ["total", read.total ? `${read.total} ₼` : null]] as const).map(([key, value]) => value ? <div key={key} className="contents"><dt className="text-muted-foreground">{t(`detail.${key}`)}</dt><dd className="break-all font-medium">{value}</dd></div> : null)}
            </dl>
            <ul className="space-y-1 border-t border-border pt-3">
              {read.items.map((item, index) => (
                <li key={index} className="flex justify-between gap-4"><span className={item.product ? "font-semibold" : ""}>{item.text} × {item.quantity}</span><span className={item.product ? "text-emerald-700 dark:text-emerald-300" : item.doubtful ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground"}>{item.product ? t("detail.counted") : item.doubtful ? t("detail.maybe") : "—"}</span></li>
              ))}
            </ul>
          </div>
        ) : <Notice tone="calm">{t("detail.notRead")}</Notice>}
        {entry.reviewedBy && <p className="text-muted-foreground">{t("detail.reviewed", { name: entry.reviewedBy, at: entry.reviewedAt ? momentText(entry.reviewedAt) : "" })}</p>}
        {entry.result && <p className="font-medium">{entry.result === "won" ? (entry.code ? t("detail.won", { prize: entry.prize ?? "", code: entry.code }) : t("detail.wonPrize", { prize: entry.prize ?? "" })) : t("detail.lost")}</p>}
        {note && <Notice tone={note.ok ? "good" : "bad"} testId="receipt-note">{note.text}</Notice>}
        {entry.status === "review" && mayManage && (
          rejecting ? (
            <div>
              <p className="mb-2 font-semibold">{t("detail.whyReject")}</p>
              <div className="flex flex-wrap gap-2">
                {REJECT_REASONS.map((reason) => <Button key={reason} size="sm" variant="destructive-outline" aria-disabled={busy} onClick={() => void decide({ approve: false, reason })} data-testid={`reject-${reason}`}>{t(`reasons.${reason}`)}</Button>)}
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>{t("cancel")}</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button aria-disabled={busy} onClick={() => void decide({ approve: true })} data-testid="receipt-approve"><Check /> {t("detail.approve")}</Button>
              <Button variant="outline" aria-disabled={busy} onClick={() => setRejecting(true)} data-testid="receipt-reject"><X /> {t("detail.reject")}</Button>
            </div>
          )
        )}
      </div>
    </div>
  )
}

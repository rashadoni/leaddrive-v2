"use client"

/** Receipts of a campaign: the queue for a person first — the photo, what was read from it, accept or reject. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Ban, CalendarX, Check, CheckCircle2, ChevronDown, CircleHelp, CircleX, Clock, Copy, EyeOff, Gift, HelpCircle, Layers, Loader2, Maximize2, PackageX, PenLine, ReceiptText, ScanLine, ShieldAlert, Smartphone, X, type LucideIcon } from "lucide-react"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"
import { Button } from "@/components/ui/button"
import type { EntryFilter, StaffEntry } from "@/lib/loyalty/campaign/admin"
import { REJECT_REASONS, type CheckValue } from "@/lib/loyalty/campaign/check"
import { Mark, Notice, ask, dayText, momentText, type Tone } from "./campaign-parts"

const FILTERS: Array<{ key: EntryFilter; icon: LucideIcon }> = [{ key: "review", icon: Clock }, { key: "approved", icon: CheckCircle2 }, { key: "rejected", icon: CircleX }, { key: "winners", icon: Gift }, { key: "all", icon: Layers }]
/** The picture of what is wrong with a receipt: the same in the list, in the question and on the button that refuses it. */
const REASON_ICON: Record<string, LucideIcon> = {
  duplicate: Copy, day_out: CalendarX, too_few: PackageX, unreadable: EyeOff, fake: ShieldAlert,
  not_read: ScanLine, handwritten: PenLine, no_day: CalendarX, no_number: ScanLine, product_unsure: CircleHelp, lines_slipped: ScanLine, many_numbers: Smartphone,
}
const ROW_TINT: Record<StaffEntry["status"], Tint> = { review: "amber", approved: "green", rejected: "rose" }
const TONE: Record<StaffEntry["status"], Tone> = { review: "wait", approved: "good", rejected: "bad" }

export function CampaignReceipts({ id, mayManage, waiting, counts, onChanged }: { id: string; mayManage: boolean; waiting: number; counts?: Record<EntryFilter, number>; onChanged: () => void }) {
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
        {FILTERS.map(({ key, icon: Icon }) => {
          const count = key === "review" ? waiting : counts?.[key]
          return (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => pick(key)} data-testid={`receipts-${key}`}
              className={`inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${filter === key ? "border-primary bg-orange-50 text-orange-950 dark:bg-orange-950/40 dark:text-orange-100" : "border-border bg-card hover:border-primary/50"}`}>
              <Icon className="h-4 w-4" aria-hidden /> {t(`filters.${key}`)}
              {count !== undefined && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${key === "review" && count > 0 ? "bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50" : "bg-muted text-muted-foreground"}`}>{count}</span>}
            </button>
          )
        })}
      </div>
      {failed && <Notice tone="bad">{t("loadFailed")} <Button size="sm" variant="outline" className="ml-2" onClick={() => void load(0)}>{t("retry")}</Button></Notice>}
      {!rows && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>}
      {rows?.length === 0 && <Notice tone="calm">{filter === "review" ? t("queueEmpty") : t("listEmpty")}</Notice>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-border overflow-clip rounded-2xl border border-border bg-card" data-testid="receipts-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 sm:px-5" data-testid="receipt-row">
                <IconTile icon={row.result === "won" ? Gift : (REASON_ICON[row.reason ?? ""] ?? ReceiptText)} tint={row.result === "won" ? "orange" : ROW_TINT[row.status]} />
                <span className="min-w-40 flex-1">
                  <b className="block text-[15px] font-semibold leading-snug">{row.result === "won" ? row.prize : row.reason ? t(`reasons.${row.reason}`) : t("accepted")}</b>
                  <span className="mt-0.5 block text-muted-foreground"><span className="tabular-nums">{row.phone}</span>{(row.store ?? row.read?.store) ? ` · ${row.store ?? row.read?.store}` : ""}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">{momentText(row.at)}</span>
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
  const Icon = value === "ok" ? CheckCircle2 : value === "fail" ? CircleX : HelpCircle
  const color = value === "ok" ? "text-emerald-700 dark:text-emerald-300" : value === "fail" ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-200"
  return <li className="flex items-start gap-2.5 text-[15px] leading-6"><Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-hidden /><span>{children}</span></li>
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

  const Why = REASON_ICON[entry.reason ?? ""] ?? CircleHelp
  return (
    <div className="grid items-start gap-6 border-t border-border bg-muted/30 p-4 sm:p-6 lg:grid-cols-2" data-testid="receipt-detail">
      <div>
        {entry.hasPhoto ? (
          <a href={photo} target="_blank" rel="noopener noreferrer" className="group block">
            {/* eslint-disable-next-line @next/next/no-img-element -- a sealed file, unsealed for this person only */}
            <img src={photo} alt={t("detail.photo")} className="max-h-[34rem] w-full rounded-xl border border-border bg-white object-contain" />
            <span className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-orange-700 group-hover:underline dark:text-orange-300"><Maximize2 className="h-4 w-4" aria-hidden /> {t("detail.big")}</span>
          </a>
        ) : <Notice tone="calm">{t("detail.noPhoto")}</Notice>}
      </div>
      <div className="space-y-6 text-sm">
        {entry.status === "review" && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-50" data-testid="receipt-why">
            <div className="flex items-start gap-3.5">
              <IconTile icon={rejecting ? Ban : Why} tint="amber" />
              <div className="min-w-0 flex-1 self-center">
                <h3 className="text-base font-semibold leading-snug">{rejecting ? t("detail.whyReject") : t(`reasons.${entry.reason ?? "not_read"}`)}</h3>
                {!rejecting && <p className="mt-0.5 text-[15px] leading-6">{t(`look.${entry.reason ?? "not_read"}`)}</p>}
              </div>
            </div>
            {mayManage && (
              rejecting ? (
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {REJECT_REASONS.map((reason) => {
                    const Icon = REASON_ICON[reason]
                    return <button key={reason} type="button" aria-disabled={busy} onClick={() => void decide({ approve: false, reason })} data-testid={`reject-${reason}`} className="flex min-h-11 items-center gap-2.5 rounded-xl border border-amber-300 bg-card px-3.5 py-2 text-left font-medium text-foreground transition-colors hover:border-red-400 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:border-amber-800 dark:hover:bg-red-950/40"><Icon className="h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden />{t(`reasons.${reason}`)}</button>
                  })}
                  <Button size="lg" variant="ghost" className="justify-start px-3.5" onClick={() => setRejecting(false)}>{t("cancel")}</Button>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button size="lg" className="px-6" aria-disabled={busy} onClick={() => void decide({ approve: true })} data-testid="receipt-approve"><Check /> {t("detail.approve")}</Button>
                  <Button size="lg" variant="outline" className="px-6" aria-disabled={busy} onClick={() => setRejecting(true)} data-testid="receipt-reject"><X /> {t("detail.reject")}</Button>
                </div>
              )
            )}
          </div>
        )}
        {note && <Notice tone={note.ok ? "good" : "bad"} testId="receipt-note">{note.text}</Notice>}
        {checks && (
          <div>
            <h3 className="mb-2.5 text-base font-semibold">{t("detail.checks")}</h3>
            <ul className="space-y-2">
              <CheckLine value={checks.readable}>{t("detail.readable")}</CheckLine>
              <CheckLine value={checks.day}>{t("detail.day")}{read?.day ? `: ${dayText(read.day)}` : ""}</CheckLine>
              <CheckLine value={checks.items}>{t("detail.items", { found: checks.found })}{checks.doubtful > 0 ? ` ${t("detail.doubtful", { count: checks.doubtful })}` : ""}</CheckLine>
              <CheckLine value={checks.unused}>{t("detail.unused")}</CheckLine>
            </ul>
          </div>
        )}
        {read && read.items.length > 0 ? (
          <div>
            <h3 className="mb-2.5 text-base font-semibold">{t("detail.read")}</h3>
            <ul className="space-y-1.5">
              {read.items.map((item, index) => (
                <li key={index} className={`flex justify-between gap-4 rounded-lg px-3 py-2 ${item.product ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-950/60 dark:text-emerald-50" : item.doubtful ? "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-50" : "bg-card"}`}><span className={`break-words font-mono ${item.product || item.doubtful ? "font-semibold" : ""}`}>{item.text} × {item.quantity}</span><span className="shrink-0 text-right">{item.price && <b className="mr-2 font-semibold tabular-nums">{item.price} ₼</b>}{item.product ? t("detail.counted") : item.doubtful ? t("detail.maybe") : item.price ? "" : "—"}</span></li>
              ))}
            </ul>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1">
              {([["store", read.store], ["address", read.address], ["time", read.time], ["number", read.number], ["fiscalId", read.fiscalId], ["total", read.total ? `${read.total} ₼` : null]] as const).map(([key, value]) => value ? <div key={key} className="contents"><dt className="text-muted-foreground">{t(`detail.${key}`)}</dt><dd className="break-all font-medium">{value}</dd></div> : null)}
            </dl>
          </div>
        ) : entry.status !== "review" && <Notice tone="calm">{t("detail.notRead")}</Notice>}
        {entry.reviewedBy && <p className="text-muted-foreground">{t("detail.reviewed", { name: entry.reviewedBy, at: entry.reviewedAt ? momentText(entry.reviewedAt) : "" })}</p>}
        {entry.result && <p className="flex items-center gap-2 font-medium"><Gift className="h-4 w-4 shrink-0" aria-hidden />{entry.result === "won" ? (entry.code ? t("detail.won", { prize: entry.prize ?? "", code: entry.code }) : t("detail.wonPrize", { prize: entry.prize ?? "" })) : t("detail.lost")}</p>}
      </div>
    </div>
  )
}

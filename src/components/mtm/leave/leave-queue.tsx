"use client"

import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Check, Clock, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { LeaveQueueItem } from "@/lib/mtm/leave-contract"
import { leaveDay, leaveFigureClass, leaveInitials, leaveKindName, leaveNumber, leaveProblem, leaveRange, leaveRequest } from "./leave-format"

/** The requests waiting for a decision, each with what deciding it needs: the balance before and after, and who else is away. */
export function LeaveQueue({ items, hasMore, onDecided }: { items: LeaveQueueItem[]; hasMore: boolean; onDecided: (message: string) => void }) {
  const t = useTranslations("personnelLeave")
  if (!items.length) return <p className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground" data-testid="leave-queue-empty"><Check className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />{t("queueEmpty")}</p>
  return <section aria-label={t("queueTitle")} className="space-y-3" data-testid="leave-queue">
    <div className="grid gap-4 lg:grid-cols-2">{items.map((item, index) => <LeaveRequestCard key={item.id} item={item} onDecided={onDecided} wide={items.length % 2 === 1 && index === items.length - 1} />)}</div>
    {hasMore ? <Link href="/mtm/attendance/requests" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">{t("queueMore")}</Link> : null}
  </section>
}

function LeaveRequestCard({ item, onDecided, wide }: { item: LeaveQueueItem; onDecided: (message: string) => void; wide: boolean }) {
  const t = useTranslations("personnelLeave"), locale = useLocale()
  const [rejecting, setRejecting] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const days = (value: number) => leaveNumber(value, locale)
  async function decide(decision: "APPROVED" | "REJECTED") {
    if (decision === "REJECTED" && note.trim().length < 3) { setProblem("problemReason"); return }
    setBusy(true); setProblem(null)
    const result = await leaveRequest<{ passedToHr?: boolean }>(`/api/v1/mtm/attendance/requests/${encodeURIComponent(item.id)}/decision`, { method: "POST", json: { decision, version: item.version, note: note.trim() || null } })
    setBusy(false)
    if (!result.ok) { setProblem(leaveProblem(result.code)); return }
    onDecided(t(decision === "REJECTED" ? "decidedRejected" : result.data.passedToHr ? "decidedPassed" : "decidedApproved", { name: item.employeeName }))
  }
  return <article className={`flex flex-col gap-3 rounded-2xl border bg-card p-5 ${wide ? "lg:col-span-2" : ""}`} data-testid={`leave-request-${item.id}`}>
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold" aria-hidden="true">{leaveInitials(item.employeeName)}</span>
      <div className="min-w-0 flex-1 basis-40"><h3 className="font-semibold leading-snug"><Link href={`/mtm/attendance/people/${encodeURIComponent(item.agentId)}`} prefetch={false} className="hover:underline">{item.employeeName}</Link></h3>
        <p className="text-sm text-muted-foreground">{[item.position, item.departmentName].filter(Boolean).join(" · ")}</p></div>
      <p className="ml-[52px] font-semibold sm:ml-auto sm:text-right">{leaveRange(item.startDate, item.endDate, locale)}<span className="block text-sm font-normal text-muted-foreground">{leaveKindName(item.details.dayKind.names, locale)} · {t("days", { count: item.days, text: days(item.days) })}</span></p>
    </div>
    {item.balance ? <p className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground" data-testid="leave-request-balance">{t("balance")}
      <b className="text-3xl font-extrabold leading-none tabular-nums text-foreground">{days(item.balance.before)}</b>{t("afterApproval")}
      <b className={`text-3xl font-extrabold leading-none tabular-nums ${leaveFigureClass(item.balance.after) || "text-foreground"}`}>{days(item.balance.after)}</b>{t("daysWord", { count: item.balance.after })}</p>
      : item.annual ? <p className="text-sm text-amber-700 dark:text-amber-300">{t(item.balanceState === "OPENING_MISSING" ? "requestOpeningMissing" : "requestHireMissing")} <Link href="/mtm/attendance/leave?tab=balances" prefetch={false} className="font-semibold underline">{t("fillBalances")}</Link></p>
      : <p className="text-sm text-muted-foreground">{t("noBalanceEffect")}</p>}
    <div className="space-y-1.5 text-sm">
      {item.balance && item.balance.after < 0 ? <Line icon={<AlertTriangle />} className="text-rose-700 dark:text-rose-300">{t("notEnough", { count: -item.balance.after, text: days(-item.balance.after) })}</Line> : null}
      {item.tooEarlyUntil ? <Line icon={<Clock />} className="text-amber-700 dark:text-amber-300">{t("tooEarly", { date: leaveDay(item.tooEarlyUntil, locale, true) })}</Line> : null}
      {item.absent.length ? <Line icon={<Users />} className="text-amber-700 dark:text-amber-300">{t("absent", { people: item.absent.slice(0, 5).map(person => `${person.name}, ${leaveRange(person.from, person.to, locale)}${person.pending ? ` (${t("pendingShort")})` : ""}`).join("; "), size: item.departmentSize })}{item.absent.length > 5 ? ` ${t("absentMore", { count: item.absent.length - 5 })}` : ""}</Line>
        : item.departmentName ? <Line icon={<Check />} className="text-emerald-700 dark:text-emerald-300">{t("nobodyAbsent")}</Line> : null}
      {item.holidays.length && item.annual ? <p className="text-muted-foreground">{t("holidaysSkipped", { dates: item.holidays.map(date => leaveDay(date, locale)).join(", ") })}</p> : null}
      {item.reason ? <p className="break-words text-muted-foreground">{t("reason")}: {item.reason}</p> : null}
      {item.details.attachmentIds.length ? <p className="flex flex-wrap gap-x-3">{item.details.attachmentIds.map((id, index) => <a key={id} href={`/api/v1/mtm/attendance/attachments/${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center text-primary underline">{t("document", { number: index + 1 })}</a>)}</p> : null}
      {item.approval.manager ? <p className="text-muted-foreground">{t("managerApproved", { name: item.approval.manager.name ?? "—" })}</p> : null}
    </div>
    {problem ? <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : null}
    {!item.canDecide ? <p className="mt-auto text-sm text-muted-foreground">{t("hrDecides")}</p>
      : rejecting ? <div className="mt-auto flex flex-wrap items-center gap-2"><Input autoFocus aria-label={t("rejectReason")} placeholder={t("rejectReason")} className="min-h-10 min-w-0 flex-1 basis-56" maxLength={1000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
        <Button type="button" variant="outline" className="min-h-10 rounded-full" disabled={busy} onClick={() => void decide("REJECTED")}>{t("reject")}</Button>
        <Button type="button" variant="ghost" className="min-h-10 rounded-full" disabled={busy} onClick={() => { setRejecting(false); setProblem(null) }}>{t("cancel")}</Button></div>
      : <div className="mt-auto flex flex-wrap gap-2"><Button type="button" className="min-h-10 rounded-full px-5" disabled={busy} onClick={() => void decide("APPROVED")}>{t(busy ? "saving" : item.approval.passesToHr ? "passToHr" : "approve")}</Button>
        <Button type="button" variant="outline" className="min-h-10 rounded-full px-5" disabled={busy} onClick={() => setRejecting(true)}>{t("reject")}</Button></div>}
  </article>
}
function Line({ icon, className, children }: { icon: React.ReactNode; className: string; children: React.ReactNode }) {
  return <p className={`flex items-start gap-2 ${className}`}><span className="mt-0.5 shrink-0 [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">{icon}</span><span className="min-w-0 break-words">{children}</span></p>
}

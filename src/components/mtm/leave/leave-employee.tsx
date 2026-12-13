"use client"

import { useCallback, useEffect, useState, type FormEvent } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { LeaveEmployee as Employee, LeavePerson } from "@/lib/mtm/leave-contract"
import { LEAVE_API, LEAVE_TONE_COLOR, leaveDay, leaveDotted, leaveFigureClass, leaveKindName, leaveNumber, leaveProblem, leaveRange, leaveRequest } from "./leave-format"
import { LeaveOpeningForm } from "./leave-balances"

/** Personnel → Employees → one employee → «Leave»: the balance, what it is made of, and every leave with its order. */
export function LeaveEmployeeSection({ agentId, revision = 0 }: { agentId: string; revision?: number }) {
  const t = useTranslations("personnelLeave"), locale = useLocale()
  const [data, setData] = useState<Employee | null>(null), [problem, setProblem] = useState<string | null>(null), [editing, setEditing] = useState(false), [message, setMessage] = useState<string | null>(null)
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await leaveRequest<Employee>(`${LEAVE_API}/employees/${encodeURIComponent(agentId)}`, { signal })
      if (result.ok) { setData(result.data); setProblem(null) } else setProblem(leaveProblem(result.code))
    } catch { /* the page was left */ }
  }, [agentId])
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort() }, [load, revision])
  const saved = (text: string) => { setMessage(text); setEditing(false); void load() }
  const card = "rounded-2xl border bg-card p-5"
  if (!data) return <section className={card} data-testid="leave-employee">{problem ? <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : <p className="text-sm text-muted-foreground">{t("loading")}</p>}</section>
  const { person, history } = data, { balance } = person, number = (value: number | null) => value === null ? "—" : leaveNumber(value, locale), days = (value: number | null) => value === null ? "—" : t("days", { count: value, text: number(value) })
  const waiting = history.filter(item => item.annual && item.status === "PENDING" && !item.closed).reduce((sum, item) => sum + item.days, 0), entitled = balance.entitledDays ?? 0
  const part = (value: number | null) => `${entitled > 0 ? Math.min(100, Math.max(0, (value ?? 0) / entitled * 100)) : 0}%`
  return <div className="space-y-5" data-testid="leave-employee">
    <div className="grid items-stretch gap-5 lg:grid-cols-2">
      <section className={`${card} flex flex-col gap-4`} aria-label={t("employeeTitle")}><h2 className="text-base font-semibold">{t("employeeTitle")}</h2>
        {balance.state !== "READY" ? person.editable ? <><p className="text-sm text-amber-700 dark:text-amber-300">{t(balance.state === "OPENING_MISSING" ? "openingMissing" : "hireMissing")}</p><LeaveOpeningForm person={person} onSaved={saved} /></> : <p className="text-sm text-amber-700 dark:text-amber-300">{t(balance.state === "OPENING_MISSING" ? "openingMissing" : "hireMissing")}</p>
          : <><div className="flex flex-wrap items-center gap-x-5 gap-y-2"><b className={`text-6xl font-extrabold leading-none tracking-tight tabular-nums ${leaveFigureClass(balance.remainingDays)}`} data-testid="leave-employee-left">{number(balance.remainingDays)}</b>
            <p className="min-w-0 flex-1 basis-48 text-sm"><b className="text-base">{t("leftWords", { count: balance.remainingDays ?? 0 })}</b><span className="block text-muted-foreground">{t("workYearOf", { from: leaveDotted(balance.workYear!.from), to: leaveDotted(balance.workYear!.to) })}{waiting ? ` ${t("ifApproved", { count: (balance.remainingDays ?? 0) - waiting, text: number((balance.remainingDays ?? 0) - waiting) })}` : ""}</span></p></div>
            <span aria-hidden="true" className="flex h-3.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><i className="bg-zinc-400 dark:bg-zinc-500" style={{ width: part(balance.usedDays) }} /><i className="bg-sky-600" style={{ width: part(balance.plannedDays) }} /></span>
            <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{([["entitledWord", balance.entitledDays], ["usedWord", balance.usedDays], ["plannedWord", balance.plannedDays]] as const).map(([key, value]) => <div key={key} className="flex items-baseline gap-1.5"><dt className="order-2 text-muted-foreground">{t(key)}</dt><dd className="text-base font-bold tabular-nums">{number(value)}</dd></div>)}</dl>
            {balance.eligibleFrom ? <p className="text-sm text-amber-700 dark:text-amber-300">{t("eligibleFrom", { date: leaveDay(balance.eligibleFrom, locale, true) })}</p> : null}</>}
      </section>
      <section className={`${card} flex flex-col gap-4`} aria-label={t("madeOf")}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{t("madeOf")}</h2>{person.editable && balance.state === "READY" ? <Button type="button" variant="outline" size="sm" className="min-h-10 rounded-full" aria-expanded={editing} onClick={() => setEditing(value => !value)}>{t(editing ? "close" : "change")}</Button> : null}</div>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-2 text-sm">{([["base", balance.baseDays ?? person.ownBaseDays ?? data.norm], ["extra", balance.extraDays ?? person.ownExtraDays], ["carry", balance.carryDays]] as const).map(([key, value]) => <div key={key} className="contents"><dt className="pr-4 text-muted-foreground">{t(key)}</dt><dd className="text-right font-semibold tabular-nums">{key !== "base" && !value ? "—" : `${key !== "base" && value! > 0 ? "+" : ""}${days(value)}`}</dd></div>)}
          <dt className="border-t pt-2 text-muted-foreground">{t("total")}</dt><dd className="border-t pt-2 text-right text-base font-bold tabular-nums">{days(balance.entitledDays)}</dd></dl>
        {editing ? <LeaveEntitlementForm person={person} norm={data.norm} onSaved={saved} /> : null}
        {message ? <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{message}</p> : null}
      </section>
    </div>
    <section className={card} aria-label={t("historyTitle")}><h2 className="text-base font-semibold">{t("historyTitle")}</h2>
      {history.length ? <ul className="mt-2 divide-y divide-border/60">{history.map(item => {
        const past = item.status === "APPROVED" && item.to < data.today, state = item.closed === "REJECTED" ? "stateRejected" : item.closed === "CANCELLED" ? "stateCancelled" : item.status === "PENDING" ? "pending" : past ? "statePast" : "stateApproved"
        const tone = item.closed ? "text-rose-700 dark:text-rose-300" : item.status === "PENDING" ? "text-amber-700 dark:text-amber-300" : past ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-300"
        return <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm"><i aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: LEAVE_TONE_COLOR[item.tone] }} />
          <span className="min-w-0 max-sm:flex-1"><b>{leaveKindName(item.names, locale)}</b>, {leaveRange(item.from, item.to, locale, true)} · {days(item.days)}</span><span className={`${tone} max-sm:basis-full max-sm:pl-[22px]`}>{t(state)}</span>
          {item.annual && item.status === "APPROVED" && !item.closed && person.editable ? <Button asChild variant="outline" size="sm" className="min-h-10 rounded-full max-sm:ml-[22px] sm:ml-auto"><Link href={`/mtm/attendance/leave?tab=orders&focus=${encodeURIComponent(item.orderId ?? item.id)}`} prefetch={false}>{item.orderNumber ? t("orderNamed", { number: item.orderNumber }) : t("prepareOrder")}</Link></Button> : null}</li>
      })}</ul> : <p className="mt-2 text-sm text-muted-foreground">{t("historyEmpty")}</p>}
    </section>
  </div>
}

function LeaveEntitlementForm({ person, norm, onSaved }: { person: LeavePerson; norm: number; onSaved: (message: string) => void }) {
  const t = useTranslations("personnelLeave")
  const [base, setBase] = useState(String(person.ownBaseDays ?? norm)), [extra, setExtra] = useState(String(person.ownExtraDays)), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const baseDays = Number(base), extraDays = Number(extra)
    if (base === "" || extra === "" || ![baseDays * 2, extraDays * 2].every(Number.isInteger)) { setProblem("problemInvalid"); return }
    if (reason.trim().length < 3) { setProblem("problemReason"); return }
    setBusy(true); setProblem(null)
    // The company's own norm stays the company's: typing the same figure does not fix it on the person.
    const result = await leaveRequest(`${LEAVE_API}/entitlements`, { method: "POST", json: { requestId: crypto.randomUUID(), agentId: person.id, expectedVersion: person.entitlementVersion, baseDays: person.ownBaseDays === null && baseDays === norm ? null : baseDays, extraDays, reason: reason.trim() } })
    setBusy(false)
    if (!result.ok) { setProblem(leaveProblem(result.code)); return }
    onSaved(t("entitlementSaved"))
  }
  const label = "grid gap-1 text-[13px] text-muted-foreground"
  return <form onSubmit={save} className="grid gap-3 border-t pt-4 sm:grid-cols-2" data-testid="leave-entitlement-form">
    <label className={label}>{t("baseDays")}<Input type="number" inputMode="decimal" min={0} max={366} step={0.5} required className="min-h-10" value={base} disabled={busy} onChange={event => setBase(event.target.value)} /></label>
    <label className={label}>{t("extraDays")}<Input type="number" inputMode="decimal" min={0} max={366} step={0.5} required className="min-h-10" value={extra} disabled={busy} onChange={event => setExtra(event.target.value)} /></label>
    <label className={`${label} sm:col-span-2`}>{t("changeReason")}<Input maxLength={1000} className="min-h-10" placeholder={t("changeReasonExample")} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
    {problem ? <p role="alert" className="text-sm text-rose-700 sm:col-span-2 dark:text-rose-300">{t(problem)}</p> : null}
    <Button type="submit" variant="outline" className="min-h-10 justify-self-start rounded-full px-5" disabled={busy}>{t(busy ? "saving" : "save")}</Button>
  </form>
}

"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { LeaveOverview, LeavePerson } from "@/lib/mtm/leave-contract"
import { LEAVE_API, leaveDay, leaveDotted, leaveFigureClass, leaveNumber, leaveProblem, leaveRequest } from "./leave-format"

const PAGE = 50
/** «21 + 2 əlavə + 3 keçən il»: where the days come from, only when there is more than the basic leave. */
export function useLeaveSum() {
  const t = useTranslations("personnelLeave"), locale = useLocale()
  return ({ balance }: Pick<LeavePerson, "balance">) => balance.baseDays === null || (!balance.extraDays && !balance.carryDays) ? null
    : [leaveNumber(balance.baseDays, locale), balance.extraDays ? t("sumExtra", { days: leaveNumber(balance.extraDays, locale) }) : null, balance.carryDays ? t("sumCarry", { days: leaveNumber(balance.carryDays, locale) }) : null].filter(Boolean).join(" + ")
}

/** Everyone's balance for their own work year. Whoever misses a fact gets the field for it right in the row. */
export function LeaveBalances({ data, onSaved }: { data: LeaveOverview; onSaved: (message: string) => void }) {
  const t = useTranslations("personnelLeave"), locale = useLocale(), sum = useLeaveSum()
  const [search, setSearch] = useState(""), [page, setPage] = useState(0)
  const query = search.trim().toLocaleLowerCase("az")
  const missing = data.people.filter(person => person.balance.state !== "READY")
  // Those HR still has to fill in stand first: they are the only rows that ask for something.
  const people = [...missing, ...data.people.filter(person => person.balance.state === "READY")].filter(person => !query || `${person.name} ${person.departmentName ?? ""} ${person.position ?? ""}`.toLocaleLowerCase("az").includes(query))
  const pages = Math.max(1, Math.ceil(people.length / PAGE)), current = Math.min(page, pages - 1)
  const number = (value: number | null) => value === null ? "—" : leaveNumber(value, locale)
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {data.people.length > 10 ? <Input type="search" aria-label={t("search")} placeholder={t("search")} className="min-h-10 max-w-xs flex-1 basis-56" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} /> : null}
      <p className="min-w-0 flex-1 basis-64 text-sm text-amber-700 dark:text-amber-300" data-testid="leave-missing">{missing.length && data.canManage ? t("missingPeople", { count: missing.length }) : null}</p>
      <LeaveNormForm data={data} onSaved={onSaved} />
    </div>
    <section aria-label={t("balancesTitle")} className="overflow-hidden rounded-2xl border bg-card" data-testid="leave-balances">
      <div className="overflow-x-auto"><table className="w-full text-sm max-md:block">
        <thead className="max-md:hidden"><tr className="text-left text-[13px] text-muted-foreground">{["employee", "workYear", "entitled", "usageBar", "used", "planned", "left"].map((key, index) => <th key={key} scope="col" className={`border-b px-3 py-3 font-medium first:pl-5 last:pr-5 last:text-right ${index === 3 ? "max-xl:hidden" : ""}`}>{index === 3 ? <span className="sr-only">{t(key)}</span> : t(key)}</th>)}</tr></thead>
        <tbody className="max-md:block">{people.slice(current * PAGE, (current + 1) * PAGE).map(person => {
          const { balance } = person, ready = balance.state === "READY", entitled = balance.entitledDays ?? 0
          const part = (value: number | null) => `${entitled > 0 ? Math.min(100, Math.max(0, (value ?? 0) / entitled * 100)) : 0}%`
          return <tr key={person.id} data-testid={`leave-row-${person.id}`} className="border-b border-border/60 last:border-b-0 max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3">
            <td className="px-3 py-3 pl-5 max-md:col-span-2 max-md:p-0"><Link href={`/mtm/attendance/people/${encodeURIComponent(person.id)}`} prefetch={false} className="font-semibold hover:underline">{person.name}</Link>
              <span className="block text-[13px] text-muted-foreground">{[person.position, person.departmentName].filter(Boolean).join(" · ")}</span></td>
            {ready ? <>
              <td className="px-3 py-3 tabular-nums max-md:col-span-2 max-md:p-0">{leaveDotted(balance.workYear!.from)} – {leaveDotted(balance.workYear!.to)}{balance.eligibleFrom ? <span className="block text-[13px] text-amber-700 dark:text-amber-300">{t("eligibleFrom", { date: leaveDay(balance.eligibleFrom, locale, true) })}</span> : null}</td>
              <td className="px-3 py-3 tabular-nums max-md:col-span-2 max-md:p-0"><span className="text-muted-foreground md:hidden">{t("entitled")}: </span><b>{number(balance.entitledDays)}</b>{sum(person) ? <span className="text-muted-foreground"> = {sum(person)}</span> : null}</td>
              <td className="w-36 px-3 py-3 max-xl:hidden"><span aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><i className="bg-zinc-400 dark:bg-zinc-500" style={{ width: part(balance.usedDays) }} /><i className="bg-sky-600" style={{ width: part(balance.plannedDays) }} /></span></td>
              <td className="px-3 py-3 tabular-nums max-md:p-0"><span className="text-muted-foreground md:hidden">{t("used")}: </span>{number(balance.usedDays)}</td>
              <td className="px-3 py-3 tabular-nums max-md:p-0"><span className="text-muted-foreground md:hidden">{t("planned")}: </span>{balance.plannedDays ? number(balance.plannedDays) : "—"}</td>
              <td className="whitespace-nowrap px-3 py-3 pr-5 text-right max-md:col-span-2 max-md:p-0 max-md:text-left"><span className="text-muted-foreground md:hidden">{t("left")}: </span><b className={`text-lg font-extrabold tabular-nums ${leaveFigureClass(balance.remainingDays)}`}>{number(balance.remainingDays)}</b> <span className="text-muted-foreground">{t("daysWord", { count: balance.remainingDays ?? 0 })}</span></td>
            </> : <td colSpan={6} className="px-3 py-3 pr-5 max-md:col-span-2 max-md:p-0">{person.editable ? <LeaveOpeningForm person={person} onSaved={onSaved} /> : <span className="text-amber-700 dark:text-amber-300">{t(balance.state === "OPENING_MISSING" ? "openingMissing" : "hireMissing")}</span>}</td>}
          </tr>
        })}</tbody>
      </table></div>
      {!people.length ? <p className="p-5 text-sm text-muted-foreground">{t(data.people.length ? "nothingFound" : "noPeople")}</p> : null}
    </section>
    {pages > 1 ? <div className="flex flex-wrap items-center gap-3 text-sm"><Button type="button" variant="outline" className="min-h-10 rounded-full" disabled={!current} onClick={() => setPage(current - 1)}>{t("previousPage")}</Button><span className="tabular-nums text-muted-foreground">{current + 1} / {pages}</span><Button type="button" variant="outline" className="min-h-10 rounded-full" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>{t("nextPage")}</Button></div> : null}
    <p className="max-w-4xl text-sm text-muted-foreground">{t("balancesHint")}</p>
  </div>
}

/** The two facts a balance starts from: when the person was hired, and what they used before LeadDrive. */
export function LeaveOpeningForm({ person, onSaved }: { person: LeavePerson; onSaved: (message: string) => void }) {
  const t = useTranslations("personnelLeave"), { balance } = person
  const [hireDate, setHireDate] = useState(""), [used, setUsed] = useState(""), [carry, setCarry] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const needsHire = balance.state === "HIRE_DATE_MISSING"
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // With the hire date alone the server says whether what was used before still has to be named.
    const usedDays = used === "" ? 0 : Number(used), carryDays = carry === "" ? 0 : Number(carry)
    if ((needsHire && !hireDate) || (!needsHire && used === "") || ![usedDays * 2, carryDays * 2].every(Number.isInteger)) { setProblem(needsHire && !hireDate ? "problemHireRequired" : "problemInvalid"); return }
    setBusy(true); setProblem(null)
    const result = await leaveRequest(`${LEAVE_API}/entitlements`, { method: "POST", json: { requestId: crypto.randomUUID(), agentId: person.id, expectedVersion: person.entitlementVersion, ...(needsHire ? { hireDate } : {}),
      baseDays: person.ownBaseDays, extraDays: balance.extraDays ?? 0, ...(needsHire && used === "" && carry === "" ? {} : { opening: { usedDays, carryDays } }), reason: t("openingReason") } })
    setBusy(false)
    if (!result.ok) { setProblem(leaveProblem(result.code)); return }
    onSaved(t("openingSaved", { name: person.name }))
  }
  const label = "grid gap-1 text-[13px] text-muted-foreground"
  return <form onSubmit={save} className="flex flex-wrap items-end gap-3" data-testid={`leave-opening-${person.id}`}>
    {needsHire ? <label className={label}>{t("hireDate")}<Input type="date" required className="min-h-10 w-40" value={hireDate} disabled={busy} onChange={event => setHireDate(event.target.value)} /></label> : <p className="self-center text-sm tabular-nums text-muted-foreground max-md:basis-full">{t("hiredOn", { date: leaveDotted(balance.hireDate!) })}</p>}
    <label className={label}>{t("usedBefore")}<Input type="number" inputMode="decimal" min={0} max={366} step={0.5} className="min-h-10 w-40" value={used} disabled={busy} onChange={event => setUsed(event.target.value)} /></label>
    <label className={label}>{t("carriedBefore")}<Input type="number" inputMode="decimal" min={-366} max={3660} step={0.5} placeholder="0" className="min-h-10 w-40" value={carry} disabled={busy} onChange={event => setCarry(event.target.value)} /></label>
    <Button type="submit" variant="outline" className="min-h-10 rounded-full" disabled={busy}>{t(busy ? "saving" : "save")}</Button>
    {problem ? <p role="alert" className="basis-full text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : null}
  </form>
}

function LeaveNormForm({ data, onSaved }: { data: LeaveOverview; onSaved: (message: string) => void }) {
  const t = useTranslations("personnelLeave"), locale = useLocale()
  const [editing, setEditing] = useState(false), [days, setDays] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (days === "" || !Number.isInteger(Number(days) * 2)) { setProblem("problemInvalid"); return }
    setBusy(true); setProblem(null)
    const result = await leaveRequest(`${LEAVE_API}/norm`, { method: "PUT", json: { days: Number(days), version: data.norm.version } })
    setBusy(false)
    if (!result.ok) { setProblem(leaveProblem(result.code)); return }
    setEditing(false); onSaved(t("normSaved"))
  }
  if (!editing) return <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="leave-norm"><span className="text-muted-foreground">{t("norm")}:</span> <b>{t("days", { count: data.norm.days, text: leaveNumber(data.norm.days, locale) })}</b>
    {data.canManage ? <Button type="button" variant="outline" size="sm" className="min-h-10 rounded-full" onClick={() => { setDays(String(data.norm.days)); setEditing(true) }}>{t("change")}</Button> : null}</p>
  return <form onSubmit={save} className="flex flex-wrap items-center gap-2" data-testid="leave-norm-form"><label className="flex items-center gap-2 text-sm">{t("norm")}<Input autoFocus type="number" min={0} max={366} step={0.5} className="min-h-10 w-24" value={days} disabled={busy} onChange={event => setDays(event.target.value)} /></label>
    <Button type="submit" variant="outline" size="sm" className="min-h-10 rounded-full" disabled={busy}>{t(busy ? "saving" : "save")}</Button><Button type="button" variant="ghost" size="sm" className="min-h-10" disabled={busy} onClick={() => { setEditing(false); setProblem(null) }}>{t("cancel")}</Button>
    <p className="basis-full text-[13px] text-muted-foreground">{t("normHint")}</p>{problem ? <p role="alert" className="basis-full text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p> : null}</form>
}

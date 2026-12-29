"use client"

/**
 * Personnel → «Yaxınlaşan müddətlər» (owner 2026-12-24, step 4 of docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»):
 * a trial, a contract, a document that ends within a month. On the page «Əməkdaşlar» — everybody's, on a card — one
 * person's. «Baxıldı» puts a day away; the way to act on it stands beside.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API as BASE, Picture, useDay } from "@/components/mtm/attendance-document-parts"
import { cn } from "@/lib/utils"
import type { PersonnelDeadlineRow } from "@/lib/mtm/personnel-deadlines-store"

const API = `${BASE}/deadlines`, SHOWN = 4
/** Where the day is acted on: the person's terms, or the document in their file. */
const HOME = { probation: "exit", contract: "contract", document: "person" } as const

export function PersonnelDeadlines({ agentId, revision, onOpen, className }: { agentId?: string; revision?: unknown; /** On the card: opens the section there. */ onOpen?: (tab: "exit" | "contract" | "person") => void; className?: string }) {
  const t = useTranslations("personnelDeadlines"), a = useTranslations("personnelFiles"), when = useDay()
  const [rows, setRows] = useState<PersonnelDeadlineRow[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(false), [all, setAll] = useState(false), [undo, setUndo] = useState<PersonnelDeadlineRow | null>(null)
  const load = useCallback(async () => {
    const answer = await askJson(`${API}${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ""}`)
    // Nobody but HR and administrators is answered: for the others the block is not there.
    setRows(answer.ok ? (answer.data as { deadlines?: PersonnelDeadlineRow[] }).deadlines ?? [] : [])
  }, [agentId])
  useEffect(() => { void load() }, [load, revision])
  const mark = async (row: PersonnelDeadlineRow, closed: boolean) => {
    if (busy) return
    setBusy(true); setError(false)
    const answer = await askJson(API, "POST", { agentId: row.employee.id, kind: row.kind, dueOn: row.dueOn, closed })
    setBusy(false)
    if (!answer.ok) { setError(true); return }
    setUndo(closed ? row : null); await load()
  }
  if (!rows.length && !undo) return null
  const left = (row: PersonnelDeadlineRow) => (row.left < 0 ? t("passed", { count: -row.left }) : row.left === 0 ? t("today") : t("left", { count: row.left }))
  const action = (row: PersonnelDeadlineRow) => { const label = t(`act.${row.kind}`), cls = "min-h-11 rounded-full"; return onOpen ? <Button type="button" variant="outline" className={cls} onClick={() => onOpen(HOME[row.kind])}>{label}</Button> : <Button asChild variant="outline" className={cls}><Link href={`/mtm/attendance/people/${encodeURIComponent(row.employee.id)}?tab=${HOME[row.kind]}`} prefetch={false}>{t("openCard")}</Link></Button> }
  return <section className={cn("@container rounded-3xl border bg-card p-4 sm:p-6", className)} aria-label={t("title")} data-testid="personnel-deadlines">
    <div className="mb-2 flex items-center gap-3.5"><Picture name="deadline" className="h-11 w-11" /><h2 className="text-lg font-bold">{t("title")}{rows.length > 1 ? <span className="font-normal text-muted-foreground"> · {rows.length}</span> : null}</h2></div>
    {error ? <p role="alert" className="text-sm font-semibold text-destructive">{t("failed")}</p> : null}
    {undo ? <p role="status" className="flex flex-wrap items-center gap-2 py-2 text-sm">{t("closed", { name: undo.employee.name })}<button type="button" className="min-h-10 font-semibold underline" disabled={busy} data-testid="deadline-undo" onClick={() => void mark(undo, false)}>{t("undo")}</button></p> : null}
    <ul className="m-0 list-none divide-y p-0">{(all ? rows : rows.slice(0, SHOWN)).map((row) => <li key={`${row.employee.id}:${row.kind}:${row.dueOn}`} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5" data-testid="deadline-row" data-kind={row.kind}>
      <div className="min-w-0 flex-[1_1_16rem]"><p className="break-words font-semibold leading-snug">{agentId ? t(`kinds.${row.kind}`) : row.employee.name}</p><p className="break-words text-sm text-muted-foreground">{agentId ? when.full(row.dueOn) : `${t(`kinds.${row.kind}`)}, ${when.full(row.dueOn)}`} · <span className={cn("font-semibold", row.left <= 7 ? "text-rose-700 dark:text-rose-400" : "text-orange-700 dark:text-orange-300")}>{left(row)}</span></p></div>
      <div className="flex flex-wrap gap-2">{row.kind === "document" && !row.own ? <Button asChild variant="outline" className="min-h-11 rounded-full"><Link href={`/mtm/attendance/people?tab=files&ask=${encodeURIComponent(row.employee.id)}&topic=document`} prefetch={false} data-testid="deadline-ask-person">{a("cardAsk")}</Link></Button> : null}{action(row)}{row.own ? null : <Button type="button" variant="ghost" className="min-h-11 rounded-full" disabled={busy} data-testid="deadline-close" onClick={() => void mark(row, true)}>{t(`close.${row.kind}`)}</Button>}</div></li>)}</ul>
    {!all && rows.length > SHOWN ? <Button type="button" variant="ghost" className="mt-1 min-h-11 rounded-full" onClick={() => setAll(true)}>{t("showAll", { count: rows.length })}</Button> : null}
  </section>
}

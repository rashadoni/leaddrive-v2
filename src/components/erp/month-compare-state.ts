"use client"

/** What the screens of the comparison know (ERP card 048): the figures of the previous program as a person types them, kept when a field is left; the file, the return, the tolerance, the signature. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { accountingUpload, erpRequest, useErpProblem } from "@/components/erp/request"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { MONTH_CLOSE_PAGE } from "@/lib/erp/documents"
import { FIGURES, FIGURE_LINES, readTyped, shownAs, type CompareAction, type CompareRow, type Figure, type FigureLine, type SheetFigures } from "@/lib/erp/month-compare"
import type { MonthCompare } from "@/lib/erp/month-compare-store"

export const COMPARE_PAGE = `${MONTH_CLOSE_PAGE}/compare`
export const compareAddress = (legalEntityId: string, month: string) => `${COMPARE_PAGE}?${new URLSearchParams({ month, [ORGANIZATION_PARAM]: legalEntityId })}`
export interface CompareAnswer { now: string; legalEntities: { id: string; name: string }[]; mayWrite: boolean; compare: MonthCompare | null }
const keyOf = (account: string, line: FigureLine, figure: Figure) => `${account}|${line}|${figure}`
const startOf = (rows: readonly CompareRow[]): Record<string, string> => Object.fromEntries(rows.flatMap((row) => FIGURE_LINES.flatMap((line) => FIGURES.flatMap((one) => { const kept = row[line]?.[one] ?? null; return kept === null ? [] : [[keyOf(row.account, line, one), formatFigure(shownAs(row, one, kept), SCALE.money)]] }))))
type Told<A> = A extends unknown ? Omit<A, "legalEntityId" | "month"> : never

export type CompareWork = ReturnType<typeof useMonthCompare>
export function useMonthCompare() {
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState(() => new URLSearchParams([ORGANIZATION_PARAM, "month"].flatMap((one) => { const value = query?.get(one); return value ? [[one, value]] : [] })).toString())
  const [answer, setAnswer] = useState<CompareAnswer | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [wrong, setWrong] = useState<string[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState<"idle" | "saving" | "saved">("idle")
  /** The file as it was picked: an account of the client's own named afterwards reads it again. */
  const [file, setFile] = useState<{ file: File; read: number; unknown: SheetFigures["unknown"] } | null>(null)
  const turn = useRef(0)
  useEffect(() => {
    const own = ++turn.current
    erpRequest<CompareAnswer>(`/month/compare${asked ? `?${asked}` : ""}`).then((next) => { if (own !== turn.current) return; setAnswer(next); setTyped(startOf(next.compare?.rows ?? [])); setWrong([]); setFailed("") }, (error) => { if (own === turn.current) setFailed(problemText(error)) })
    return () => { turn.current += 1 }
  }, [asked, problemText])
  const compare = answer?.compare ?? null
  /** What was written is on the screen already: of the rest of the fields nothing is touched. */
  const take = useCallback((next: MonthCompare, whole = false) => { setAnswer((before) => before && { ...before, compare: next }); if (whole) { setTyped(startOf(next.rows)); setWrong([]) } }, [])
  const choose = (next: { month?: string; organization?: string }) => {
    if (!compare) return
    const words = new URLSearchParams({ month: next.month ?? compare.month, [ORGANIZATION_PARAM]: next.organization ?? compare.legalEntityId }).toString()
    window.history.replaceState(null, "", `${COMPARE_PAGE}?${words}`)
    setFile(null); setSaving("idle"); setAsked(words)
  }
  const place = compare && { legalEntityId: compare.legalEntityId, month: compare.month }
  const textOf = (account: string, line: FigureLine, figure: Figure) => typed[keyOf(account, line, figure)] ?? ""
  const type = (account: string, line: FigureLine, figure: Figure, text: string) => { setSaving("idle"); setTyped((before) => ({ ...before, [keyOf(account, line, figure)]: text })) }
  /** Kept when the field is left; a figure that is not a number waits in its place. */
  const leave = async (row: CompareRow, line: FigureLine) => {
    if (!place) return
    const read = FIGURES.map((one) => [one, readTyped(row, one, textOf(row.account, line, one))] as const)
    const bad = read.flatMap(([one, value]) => (value === null ? [keyOf(row.account, line, one)] : []))
    setWrong((before) => [...before.filter((one) => !one.startsWith(`${row.account}|${line}|`)), ...bad])
    const figures = Object.fromEntries(read.map(([one, value]) => [one, value || null])) as Record<Figure, string | null>
    if (bad.length || FIGURES.every((one) => (row[line]?.[one] ?? null) === figures[one])) return
    setSaving("saving")
    try {
      const { compare: next } = await erpRequest<{ compare: MonthCompare }>("/month/compare", { method: "PUT", body: { ...place, rows: [{ account: row.account, line, ...figures }] } })
      take(next); setSaving("saved"); setFailed("")
    } catch (error) { setFailed(problemText(error)); setSaving("idle") }
  }
  const send = async (work: () => Promise<void>): Promise<boolean> => {
    if (busy) return false
    setBusy(true); setFailed("")
    try { await work(); return true } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  const act = (action: Told<CompareAction>) => send(async () => { take((await erpRequest<{ compare: MonthCompare }>("/month/compare", { method: "POST", body: { ...place, ...action } })).compare) })
  const readFile = async (picked: File) => {
    const form = new FormData()
    form.set("legalEntityId", place!.legalEntityId); form.set("file", picked)
    const { figures, unknown } = await accountingUpload<SheetFigures>("/month/compare/file", form)
    const { compare: next } = await erpRequest<{ compare: MonthCompare }>("/month/compare", { method: "PUT", body: { ...place, whole: true, rows: figures.map((one) => ({ line: "said", ...one })) } })
    take(next, true); setFile({ file: picked, read: figures.length, unknown }); setSaving("idle")
  }
  return {
    answer, compare, failed, busy, saving, file, choose, type, leave, act, textOf, wrong: (account: string, line: FigureLine, figure: Figure) => wrong.includes(keyOf(account, line, figure)), anyWrong: wrong.length > 0,
    load: (picked: File) => send(() => readFile(picked)),
    /** «531.01.2 of ours is 531.01»: named, and the file is read again. */
    name: (theirs: string, ours: string) => send(async () => { await erpRequest("/month/compare", { method: "POST", body: { ...place, action: "account", theirs, ours } }); if (file) await readFile(file.file) }),
  }
}

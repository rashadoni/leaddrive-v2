"use client"

/**
 * What the form of «Корректировка долга» knows (ERP card 036): one mind for both looks. The lines are the document; the simple look presses the
 * advances and the debts, and their sums follow so that the two sides always agree.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { pressKey } from "@/components/erp/document-state"
import { readSum, type PaymentStart } from "@/components/erp/payment-state"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import {
  ADJUSTMENT_FORMS, adjustmentCommands, adjustmentProblems, fillLines, partOf, sumOf, upTo, type Adjustment, type AdjustmentLine, type AdjustmentPart, type AdjustmentProblem, type Standing,
} from "@/lib/erp/adjustments"
import type { AdjustmentCard, AdjustmentOpen } from "@/lib/erp/adjustments-store"
import { formatFigure, SCALE, toUnits } from "@/lib/erp/document-math"
import type { OpenRow } from "@/lib/erp/payments-store"

export const ADJUSTMENTS_PAGE = "/accounting/adjustments"
export type AdjustmentStart = Pick<PaymentStart, "now" | "legalEntities" | "chart" | "costItems">
export interface AdjustmentForm { legalEntityId: string; date: string; operation: Adjustment; counterpartyId: string | null; counterpartyName: string; costAccount: string | null; costItemId: string | null; comment: string; lines: AdjustmentLine[] }
export const keyOf = (line: { contractId: string; settlementDocumentId: string }) => `${line.contractId}|${line.settlementDocumentId}`
const typed = (sum: string) => formatFigure(sum, SCALE.money)
const plain = (sum: string) => readSum(sum) ?? "0.00"
export const standingOf = (row: OpenRow): Standing => ({ contractId: row.contractId, settlementDocumentId: row.documentId, left: row.left })

/** The lines of what is pressed: both sides to the smaller of the two; of one side alone — what stands on it. */
export function linesOfPicks(operation: Adjustment, taken: readonly Standing[], closed: readonly Standing[]): AdjustmentLine[] {
  const whole = (part: AdjustmentPart, rows: readonly Standing[]) => rows.map((one) => ({ part, contractId: one.contractId, settlementDocumentId: one.settlementDocumentId, amount: one.left }))
  if (!ADJUSTMENT_FORMS[operation].taken) return whole("closed", closed)
  if (!taken.length || !closed.length) return [...whole("taken", taken), ...whole("closed", closed)]
  const [a, b] = [taken, closed].map((rows) => sumOf(rows.map((one) => ({ amount: one.left }))))
  const limit = toUnits(a, SCALE.money) < toUnits(b, SCALE.money) ? a : b
  return [...upTo(taken, limit).map((line) => ({ part: "taken" as const, ...line })), ...upTo(closed, limit).map((line) => ({ part: "closed" as const, ...line }))]
}

export function useAdjustmentStart(id: string | null) {
  const problemText = useErpProblem()
  const [data, setData] = useState<{ of: string; start: AdjustmentStart; saved: AdjustmentCard | null; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const of = id ?? ""
  useEffect(() => {
    let live = true
    const read = async () => {
      const own = id ? await erpRequest<{ adjustment: AdjustmentCard; mayWrite: boolean }>(`/adjustments/${encodeURIComponent(id)}`) : null
      const start = await erpRequest<AdjustmentStart>(`/payments/new${own ? `?${new URLSearchParams({ organization: own.adjustment.legalEntityId, day: own.adjustment.date.slice(0, 10) })}` : ""}`)
      return { start, saved: own?.adjustment ?? null, mayWrite: own?.mayWrite ?? true }
    }
    read().then((next) => { if (live) { setData({ of, ...next }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, of, problemText])
  const take = useCallback((saved: AdjustmentCard) => setData((before) => before && { ...before, saved }), [])
  return { data: data?.of === of ? data : null, failed, take }
}

const formOf = (start: AdjustmentStart, saved: AdjustmentCard | null, asked: { operation: Adjustment; counterpartyId: string; counterpartyName: string }): AdjustmentForm => (saved ? {
  legalEntityId: saved.legalEntityId, date: saved.date, operation: saved.operation, counterpartyId: saved.counterpartyId, counterpartyName: saved.counterpartyName, costAccount: saved.costAccount || null, costItemId: saved.costItemId || null, comment: saved.comment,
  lines: saved.lines.map(({ part, contractId, settlementDocumentId, amount }) => ({ part, contractId, settlementDocumentId, amount: typed(amount) })),
} : {
  legalEntityId: start.legalEntities.length === 1 ? start.legalEntities[0].id : "", date: start.now, operation: asked.operation, counterpartyId: asked.counterpartyId || null, counterpartyName: asked.counterpartyName, costAccount: null, costItemId: null, comment: "", lines: [],
})

export type AdjustmentWork = ReturnType<typeof useAdjustment>
export function useAdjustment({ start, saved, asked, mayWrite, onSaved }: {
  start: AdjustmentStart; saved: AdjustmentCard | null; asked: { operation: Adjustment; counterpartyId: string; counterpartyName: string }; mayWrite: boolean; onSaved: (card: AdjustmentCard) => void
}) {
  const problemText = useErpProblem()
  const [form, setForm] = useState<AdjustmentForm>(() => formOf(start, saved, asked))
  const [read, setRead] = useState<{ of: string; open: AdjustmentOpen } | null>(null)
  const [problems, setProblems] = useState<AdjustmentProblem[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const key = useRef<string | null>(null)
  const place = form.legalEntityId && form.counterpartyId ? new URLSearchParams({ operation: form.operation, organization: form.legalEntityId, counterparty: form.counterpartyId, at: form.date, ...(saved ? { without: saved.id } : {}) }).toString() : ""
  useEffect(() => {
    if (!place) return
    let live = true
    erpRequest<AdjustmentOpen>(`/adjustments/open?${place}`).then((open) => {
      if (!live) return
      setRead({ of: place, open })
      // What can be closed stands in at once, as «Заполнить» puts it; a debt that will not come is named by a person alone.
      setForm((before) => (before.lines.length || before.operation === "writeoff" ? before : { ...before, lines: fillLines(before.operation, { taken: open.taken.map(standingOf), closed: open.closed.map(standingOf) }).map((line) => ({ ...line, amount: typed(line.amount) })) }))
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [place, problemText])
  const open = read?.of === place ? read.open : null
  const posted = saved?.state === "posted", marked = saved?.state === "marked"
  const editable = mayWrite && !marked

  const touched = () => { key.current = null; setDirty(true); setFailed(""); setProblems([]) }
  const change = (next: Partial<AdjustmentForm>) => { touched(); setForm((before) => ({ ...before, ...next })) }
  /** Another kind, organization or counterparty has other debts: the lines begin again. */
  const restart = (next: Partial<AdjustmentForm>) => change({ ...next, lines: [] })
  const setLines = (lines: AdjustmentLine[]) => change({ lines: lines.map((line) => ({ ...line, amount: typed(line.amount) })) })
  const rowsOf = (part: AdjustmentPart): OpenRow[] => (open ? open[part] : [])
  const press = (part: AdjustmentPart, row: OpenRow) => {
    const on = (one: AdjustmentPart) => rowsOf(one).filter((other) => {
      const stands = form.lines.some((line) => line.part === one && keyOf(line) === keyOf(standingOf(other)))
      return one === part && other === row ? !stands : stands
    }).map(standingOf)
    setLines(linesOfPicks(form.operation, on("taken"), on("closed")))
  }
  const fill = () => { if (open) setLines(fillLines(form.operation, { taken: open.taken.map(standingOf), closed: open.closed.map(standingOf) })) }

  const lines = useMemo(() => form.lines.map((line) => ({ ...line, amount: plain(line.amount) })), [form.lines])
  const sums = { taken: sumOf(partOf(lines, "taken")), closed: sumOf(partOf(lines, "closed")) }
  const amount = sums.closed
  const check = () => [...(form.legalEntityId ? [] : [{ field: "legalEntityId", problem: "required" } as const]), ...adjustmentProblems(form.operation, { counterpartyId: form.counterpartyId, costAccount: form.costAccount, lines })]
  const has = (field: string) => problems.some((one) => one.field === field)
  const problem = (field: string) => problems.find((one) => one.field === field) ?? null

  const run = async <T,>(send: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setFailed("")
    try { return await send() } catch (error) {
      if (error instanceof ErpError && error.code === "ADJUSTMENT_DIFFERENT") setProblems([{ field: "lines", problem: "different", ...(error.more as { taken: string; closed: string; difference: string }) }])
      else setFailed(problemText(error))
      return null
    } finally { setBusy(false) }
  }
  const write = async (how: "write" | "post"): Promise<AdjustmentCard | null> => {
    if (busy) return null
    const found = check() as AdjustmentProblem[]
    // A draft is kept with what there is; sums that differ are written by nobody.
    const stops = how === "post" || posted ? found : found.filter((one) => one.problem === "different" || (one.field as string) === "legalEntityId")
    setProblems(stops)
    if (stops.length) return null
    key.current ??= pressKey()
    const body = { legalEntityId: form.legalEntityId, date: form.date, operation: form.operation, counterpartyId: form.counterpartyId, costAccount: form.costAccount, costItemId: form.costItemId, comment: form.comment, lines: lines.filter((line) => /[1-9]/.test(line.amount)), key: key.current, ...(how === "post" ? { post: true } : {}) }
    const card = (await run(() => (saved ? erpRequest<{ adjustment: AdjustmentCard }>(`/adjustments/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } }) : erpRequest<{ adjustment: AdjustmentCard }>("/adjustments", { method: "POST", body }))))?.adjustment
    if (!card) return null
    key.current = null
    setDirty(false)
    onSaved(card)
    return card
  }
  const pressState = async (action: "post" | "unpost" | "mark" | "unmark") => {
    if (!saved || busy) return
    const card = (await run(() => erpRequest<{ adjustment: AdjustmentCard }>(`/adjustments/${encodeURIComponent(saved.id)}/state`, { method: "POST", body: { action, key: pressKey() } })))?.adjustment
    if (card) { setDirty(false); onSaved(card) }
  }
  return {
    start, saved, form, open, lines, sums, amount, problems, failed, busy, dirty, posted, marked, editable, mayWrite, commands: mayWrite ? adjustmentCommands(saved?.state ?? null) : [], has, problem, change, restart, setLines, press, fill, write, pressState,
  }
}

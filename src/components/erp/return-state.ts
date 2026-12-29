"use client"

/**
 * What the form of a return or a correction knows (ERP card 040): one mind for both looks. The invoice says everything but how much came back or what
 * the new price is; the sums and what will change are counted by the functions the server counts with (lib/erp/returns.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { pressKey } from "@/components/erp/document-state"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { incomingNumberOf, type ReturnKind } from "@/lib/erp/documents"
import {
  divideByDebt, repricedLine, RETURN_FORMS, RETURN_VAT_ACCOUNT, returnCommands, returnedLine, returnTotals, type ReturnFigures, type ReturnLineProblem,
} from "@/lib/erp/returns"
import type { ReturnCard, ReturnGoods, ReturnSource } from "@/lib/erp/returns-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"

const units = (sum: string) => toUnits(sum, SCALE.money)
export type SeenReturn = ReturnCard & { sums: boolean }
export interface ReturnStart { source: ReturnSource; saved: SeenReturn | null; mayWrite: boolean; seesSums: boolean }

/** A new document reads its invoice, a written one itself. */
export function useReturnStart(kind: ReturnKind, id: string | null, sourceId: string) {
  const problemText = useErpProblem()
  const [data, setData] = useState<(ReturnStart & { of: string }) | null>(null)
  const [failed, setFailed] = useState("")
  const of = `${kind}|${id ?? ""}|${sourceId}`
  useEffect(() => {
    let live = true
    const read = async (): Promise<ReturnStart> => {
      if (!id) return { saved: null, ...(await warehouseRequest<{ source: ReturnSource; mayWrite: boolean; seesSums: boolean }>(`/returns/${kind}/source?id=${encodeURIComponent(sourceId)}`)) }
      const { document, ...rest } = await warehouseRequest<{ document: SeenReturn; mayWrite: boolean; seesSums: boolean }>(`/returns/${kind}/${encodeURIComponent(id)}`)
      return { source: document.source, saved: document, ...rest }
    }
    read().then((next) => { if (live) { setData({ of, ...next }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, kind, of, problemText, sourceId])
  const take = useCallback((saved: SeenReturn) => setData((before) => before && { ...before, saved, source: saved.source }), [])
  return { data: data?.of === of ? data : null, failed, take }
}

export interface ReturnForm {
  /** By the line of the invoice, as it is typed: how much goes back, or the new price. */
  typed: Record<number, string>
  date: string; warehouseId: string | null; vatAccount: string | null; restoreVat: boolean; comment: string; incomingNumber: string; incomingDate: string; confirmedOn: string
}
export interface ReturnLine { line: ReturnGoods; typed: string; figures: ReturnFigures | null; problem: ReturnLineProblem | null; /** Of a correction: by how much the line changed. */ change: string }
const typedPrice = (price: string) => fromUnits(toUnits(price, SCALE.price), SCALE.price).replace(".", ",")
const formOf = (kind: ReturnKind, { source, saved }: ReturnStart): ReturnForm => ({
  typed: Object.fromEntries(source.lines.map((line) => {
    const own = saved?.lines.find((one) => one.lineNo === line.lineNo)
    return [line.lineNo, RETURN_FORMS[kind].goods ? plainQuantity(own?.quantity ?? "0") : typedPrice(own?.price ?? line.price)]
  })),
  date: saved?.date ?? source.now, warehouseId: saved ? saved.warehouseId : source.warehouseId, vatAccount: saved ? saved.vatAccount : kind === "customer_return" ? RETURN_VAT_ACCOUNT : null, restoreVat: saved?.restoreVat ?? true, comment: saved?.comment ?? "",
  incomingNumber: saved?.incomingNumber ?? "", incomingDate: saved?.incomingDate ?? "", confirmedOn: saved?.confirmedOn ?? "",
})

/** What keeps the document from being posted, named by the field it is about; `line` — of the invoice. */
export interface ReturnProblem { field: "lines" | "line" | "vatAccount" | "warehouseId" | "incomingNumber" | "date"; line?: number; problem?: ReturnLineProblem; left?: string }

export type ReturnWork = ReturnType<typeof useReturn>
export function useReturn({ kind, start, onSaved }: { kind: ReturnKind; start: ReturnStart; onSaved: (card: SeenReturn) => void }) {
  const problemText = useErpProblem()
  const { source, saved, mayWrite, seesSums } = start
  const { goods, side } = RETURN_FORMS[kind]
  const [form, setForm] = useState<ReturnForm>(() => formOf(kind, start))
  const [problems, setProblems] = useState<ReturnProblem[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const key = useRef<string | null>(null)
  const posted = saved?.state === "posted", marked = saved?.state === "marked"

  const lines = useMemo(() => source.lines.map((line): ReturnLine => {
    const typed = form.typed[line.lineNo] ?? ""
    const made = goods ? returnedLine(line, typed.trim() || "0", source.priceMode) : repricedLine(line, typed, source.priceMode)
    if ("problem" in made) return { line, typed, figures: null, problem: made.problem, change: "0.00" }
    return { line, typed, figures: made, problem: null, change: goods ? made.total : fromUnits(units(made.total) - units(line.total), SCALE.money) }
  }), [form.typed, goods, source])
  const taking = lines.filter((one) => (goods ? one.figures && /[1-9]/.test(one.figures.quantity) : toUnits(one.line.quantity, SCALE.quantity) > 0n))
  const totals = returnTotals(taking.flatMap((one) => (one.figures ? [{ after: one.figures, before: goods ? null : one.line }] : [])))
  /** Taken off the invoice: what of it was still to be paid, and what becomes a debt the other way. */
  const less = !totals.total.startsWith("-") === Boolean(goods)
  const parts = divideByDebt({ vat: totals.vat.replace("-", ""), total: less ? totals.total.replace("-", "") : "0.00" }, source.debt)
  const debtAfter = fromUnits(units(source.debt) - (less ? units(parts.open) : -units(totals.total)), SCALE.money)

  const touched = () => { key.current = null; setDirty(true); setFailed(""); setProblems([]) }
  const change = (next: Partial<ReturnForm>) => { touched(); setForm((before) => ({ ...before, ...next })) }
  const type = (lineNo: number, value: string) => { touched(); setForm((before) => ({ ...before, typed: { ...before.typed, [lineNo]: value } })) }
  /** «Вернули всё»: every line whole; of a return to a supplier — no more than the warehouse holds. */
  const mostOf = (line: ReturnGoods) => (line.stock !== null && toUnits(line.stock, SCALE.quantity) < toUnits(line.quantity, SCALE.quantity) ? (line.stock.startsWith("-") ? "0" : line.stock) : line.quantity)
  const takeAll = () => change({ typed: Object.fromEntries(source.lines.map((line) => [line.lineNo, plainQuantity(mostOf(line))])) })
  const nothing = goods ? !taking.length : false

  const check = (how: "write" | "post"): ReturnProblem[] => {
    const found: ReturnProblem[] = lines.flatMap((one) => (one.problem ? [{ field: "line" as const, line: one.line.lineNo, problem: one.problem, left: one.line.quantity }] : []))
    if (form.incomingNumber.trim() && incomingNumberOf(form.incomingNumber) === null) found.push({ field: "incomingNumber" })
    if (how === "write" && !posted) return found
    if (nothing && !found.length) found.push({ field: "lines" })
    if (goods && !form.warehouseId) found.push({ field: "warehouseId" })
    if (goods && !form.vatAccount && !source.vatInCost) found.push({ field: "vatAccount" })
    if (form.date < source.document.date) found.push({ field: "date" })
    return found
  }
  const has = (field: ReturnProblem["field"]) => problems.some((one) => one.field === field)
  const problemOf = (lineNo: number) => problems.find((one) => one.field === "line" && one.line === lineNo) ?? null

  const run = async <T,>(send: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setFailed("")
    try { return await send() } catch (error) {
      const more = error instanceof ErpError ? (error.more as { field?: string; line?: number; left?: string }) : {}
      if (error instanceof ErpError && error.code === "RETURN_TOO_MUCH") setProblems([{ field: "line", line: more.line, problem: "tooMuch", left: more.left }])
      else {
        if (error instanceof ErpError && error.code === "REQUIRED" && (more.field === "vatAccount" || more.field === "warehouseId" || more.field === "lines")) setProblems([{ field: more.field }])
        setFailed(problemText(error))
      }
      return null
    } finally { setBusy(false) }
  }
  const write = async (how: "write" | "post"): Promise<SeenReturn | null> => {
    if (busy) return null
    const found = check(how)
    setProblems(found)
    if (found.length) return null
    key.current ??= pressKey()
    const body = {
      sourceId: source.document.id, date: form.date, comment: form.comment, ...(goods ? { warehouseId: form.warehouseId, vatAccount: form.vatAccount } : { restoreVat: form.restoreVat }),
      incomingNumber: form.incomingNumber.trim(), incomingDate: form.incomingDate || null, confirmedOn: form.confirmedOn || null,
      lines: goods ? taking.map((one) => ({ lineNo: one.line.lineNo, quantity: one.figures!.quantity })) : taking.map((one) => ({ lineNo: one.line.lineNo, price: one.typed.trim() })),
      ...(how === "post" ? { post: true } : {}), key: key.current,
    }
    const card = (await run(() => (saved
      ? warehouseRequest<{ document: SeenReturn }>(`/returns/${kind}/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } })
      : warehouseRequest<{ document: SeenReturn }>(`/returns/${kind}`, { method: "POST", body }))))?.document
    if (!card) return null
    key.current = null
    setDirty(false)
    onSaved(card)
    return card
  }
  const pressState = async (action: "post" | "unpost" | "mark" | "unmark") => {
    if (!saved || busy) return
    const card = (await run(() => warehouseRequest<{ document: SeenReturn }>(`/returns/${kind}/${encodeURIComponent(saved.id)}/state`, { method: "POST", body: { action, key: pressKey() } })))?.document
    if (card) { setDirty(false); onSaved(card) }
  }
  return {
    kind, side, goods, source, saved, form, lines, taking, totals, parts, less, debtAfter, nothing, problems, failed, busy, dirty, posted, marked, mayWrite, seesSums, editable: mayWrite && !marked,
    commands: mayWrite ? returnCommands(saved?.state ?? null) : [], has, problemOf, change, type, takeAll, mostOf, write, pressState,
  }
}

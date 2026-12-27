"use client"

/** «НДС за месяц» as both looks have it (ERP card 039): the month that is asked for, and the table of its document while it is being written. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { pressKey } from "@/components/erp/document-state"
import { figure } from "@/components/erp/payment-parts"
import { erpRequest, ErpError, useErpProblem } from "@/components/erp/request"
import { readNumber, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { offsetCommands, offsetTotal, withLate, type OffsetLine } from "@/lib/erp/vat-offset"
import type { VatMonth } from "@/lib/erp/vat-month-store"
import type { OffsetCard, OffsetRow } from "@/lib/erp/vat-offset-store"

export const VAT_PAGE = "/accounting/vat"
export interface VatAnswer { now: string; legalEntities: { id: string; name: string }[]; mayWrite: boolean; month: VatMonth | null; /** Opened by its own address: a document marked for deletion. */ marked?: OffsetCard | null }

export function useVatMonth(document?: string) {
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState<Record<string, string>>(() => {
    if (document) return { document }
    const said: Record<string, string> = {}
    for (const one of ["month", ORGANIZATION_PARAM]) { const value = query?.get(one); if (value) said[one] = value }
    return said
  })
  const [data, setData] = useState<{ answer: VatAnswer; turn: number } | null>(null)
  const [failed, setFailed] = useState("")
  const turn = useRef(0)
  const words = new URLSearchParams(asked).toString()
  const read = useCallback(async () => {
    const own = ++turn.current
    try {
      const answer = await erpRequest<VatAnswer>(`/vat${words ? `?${words}` : ""}`)
      if (own === turn.current) { setData({ answer, turn: own }); setFailed("") }
    } catch (error) {
      if (own === turn.current) setFailed(problemText(error))
    }
  }, [words, problemText])
  useEffect(() => { void read() }, [read])
  const choose = (next: { month?: string; organization?: string }) => {
    const month = data?.answer.month
    const to = { month: next.month ?? month?.month ?? "", [ORGANIZATION_PARAM]: next.organization ?? month?.legalEntityId ?? "" }
    window.history.replaceState(null, "", `${VAT_PAGE}?${new URLSearchParams(to)}`)
    setAsked(to)
  }
  return { answer: data?.answer ?? null, turn: data?.turn ?? 0, failed, read, choose }
}

export const FIGURES = ["charged", "chargedVat", "paid", "paidVat", "amount"] as const
export type Figure = (typeof FIGURES)[number]
/** A line as it is typed: the sums are texts until they are sent; a new one has no invoice yet (rule P-07). */
export interface DraftRow { key: string; row: OffsetRow | null; typed: Record<Figure, string> }
const sumOf = (text: string): string | null => { const read = text.trim() ? readNumber(text) : "0"; return read === null ? null : fromUnits(toUnits(read, SCALE.money), SCALE.money) }
export const draftOf = (row: OffsetRow): DraftRow => ({ key: row.settlementDocumentId, row, typed: Object.fromEntries(FIGURES.map((one) => [one, figure(row[one])])) as DraftRow["typed"] })
const EMPTY = { charged: "", chargedVat: "", paid: "", paidVat: "", amount: "" }

export type RowProblem = "document" | Figure
export type VatWork = ReturnType<typeof useVatWork>
export function useVatWork({ answer, month, onSaved }: { answer: VatAnswer; month: VatMonth; onSaved: (card: OffsetCard) => void | Promise<void> }) {
  const problemText = useErpProblem()
  const saved = answer.marked ?? month.document
  const [rows, setRows] = useState<DraftRow[]>(() => (saved ? saved.lines : month.fill).map(draftOf))
  /** «Не брать в этом месяце»: they stay at hand until the document is written. */
  const [skipped, setSkipped] = useState<DraftRow[]>([])
  const [balancesOn, setBalancesOn] = useState(saved?.balancesOn || month.on)
  const [comment, setComment] = useState(saved?.comment ?? "")
  const [problems, setProblems] = useState<{ key: string; field: RowProblem }[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const key = useRef<string | null>(null)
  const posted = saved?.state === "posted", marked = saved?.state === "marked"
  const editable = answer.mayWrite && !marked
  const touched = () => { key.current = null; setDirty(true); setFailed(""); setProblems([]) }

  const type = (of: string, field: Figure, text: string) => { touched(); setRows((before) => before.map((one) => (one.key === of ? { ...one, typed: { ...one.typed, [field]: text } } : one))) }
  const drop = (of: string) => { touched(); const gone = rows.find((one) => one.key === of); setRows((before) => before.filter((one) => one.key !== of)); if (gone?.row) setSkipped((before) => [...before, gone]) }
  const bring = (of: string) => { touched(); const back = skipped.find((one) => one.key === of); setSkipped((before) => before.filter((one) => one.key !== of)); if (back) setRows((before) => [...before, back]) }
  /** «Добавить»: an empty line. */
  const add = () => { touched(); const fresh = pressKey(); setRows((before) => [...before, { key: fresh, row: null, typed: EMPTY }]); return fresh }
  /** The invoice of a line; the sums stay as they were written — the program puts none (rule P-07). */
  const name = (of: string, row: OffsetRow) => { touched(); setRows((before) => before.map((one) => (one.key === of ? { ...one, row } : one))) }

  const plain = useMemo(() => rows.map((one) => ({ one, sums: Object.fromEntries(FIGURES.map((field) => [field, sumOf(one.typed[field])])) as Record<Figure, string | null> })), [rows])
  const total = offsetTotal(plain.map(({ sums }) => ({ amount: sums.amount ?? "0.00" })))
  const totals = Object.fromEntries(FIGURES.map((field) => [field, offsetTotal(plain.map(({ sums }) => ({ amount: sums[field] ?? "0.00" })))])) as Record<Figure, string>
  const has = (of: string, field: RowProblem) => problems.some((one) => one.key === of && one.field === field)

  const run = async <T,>(send: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setFailed("")
    try { return await send() } catch (error) {
      const line = error instanceof ErpError && typeof error.more.line === "number" ? rows[error.more.line - 1] : undefined
      if (line) setProblems([{ key: line.key, field: "document" }])
      setFailed(problemText(error))
      return null
    } finally { setBusy(false) }
  }
  const send = async (lines: OffsetLine[], how: "write" | "post"): Promise<OffsetCard | null> => {
    key.current ??= pressKey()
    const body = { legalEntityId: month.legalEntityId, month: saved?.month ?? month.month, balancesOn, comment, lines, key: key.current, ...(how === "post" ? { post: true } : {}) }
    const card = (await run(() => (saved ? erpRequest<{ document: OffsetCard }>(`/vat/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } }) : erpRequest<{ document: OffsetCard }>("/vat", { method: "POST", body }))))?.document ?? null
    if (!card) return null
    key.current = null
    setDirty(false)
    await onSaved(card)
    return card
  }
  const write = async (how: "write" | "post"): Promise<OffsetCard | null> => {
    if (busy) return null
    const found = plain.flatMap(({ one, sums }): { key: string; field: RowProblem }[] => [
      ...(one.row ? [] : [{ key: one.key, field: "document" as const }]), ...FIGURES.filter((field) => sums[field] === null || (field === "amount" && !one.row?.returned && sums[field]!.startsWith("-"))).map((field) => ({ key: one.key, field })),
    ])
    setProblems(found)
    if (found.length) return null
    return send(plain.map(({ one, sums }) => ({ settlementDocumentId: one.row!.settlementDocumentId, ...(sums as Record<Figure, string>) })), how)
  }
  const lineOf = ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount }: OffsetLine): OffsetLine => ({ settlementDocumentId, charged, chargedVat, paid, paidVat, amount })
  /** What was paid for this month after the document was posted (rule I-06). */
  const late = posted ? month.fill.filter((one) => one.late) : []
  const joined = saved && late.length ? withLate(saved.lines.map(lineOf), late.map(lineOf)) : []
  /** «Добавить в ноябрь»: the document is posted anew with the new payment in it. */
  const takeLate = () => (busy ? Promise.resolve(null) : send(joined, "post"))
  /** «Заполнить» (rules P-04, P-07): the table is built anew, in a posted document too. */
  const fill = async () => {
    if (busy) return
    const found = await run(() => erpRequest<{ rows: OffsetRow[] }>(`/vat/fill?${new URLSearchParams({ [ORGANIZATION_PARAM]: month.legalEntityId, on: balancesOn })}`))
    if (!found) return
    touched()
    setSkipped([])
    setRows(found.rows.map(draftOf))
  }
  const press = async (action: "unpost" | "mark" | "unmark") => {
    if (!saved || busy) return
    const card = (await run(() => erpRequest<{ document: OffsetCard }>(`/vat/${encodeURIComponent(saved.id)}/state`, { method: "POST", body: { action, key: pressKey() } })))?.document
    if (card) { setDirty(false); await onSaved(card) }
  }
  return {
    answer, month, saved, rows, skipped, balancesOn, comment, total, totals, failed, busy, dirty, posted, marked, editable, late, joined, commands: answer.mayWrite ? offsetCommands(saved?.state ?? null) : [],
    has, type, drop, bring, add, name, fill, write, press, takeLate, setBalancesOn: (day: string) => { touched(); setBalancesOn(day) }, setComment: (text: string) => { touched(); setComment(text) },
  }
}

/** The invoices a line can be of, while a person types. */
export function useInvoiceSearch(month: VatMonth, on: string, text: string) {
  const [found, setFound] = useState<{ of: string; rows: OffsetRow[] } | null>(null)
  const query = new URLSearchParams({ [ORGANIZATION_PARAM]: month.legalEntityId, on, q: text.trim() }).toString()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => { erpRequest<{ rows: OffsetRow[] }>(`/vat/invoices?${query}`).then(({ rows }) => { if (live) setFound({ of: query, rows }) }).catch(() => { if (live) setFound({ of: query, rows: [] }) }) }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [query])
  return found?.of === query ? found.rows : null
}

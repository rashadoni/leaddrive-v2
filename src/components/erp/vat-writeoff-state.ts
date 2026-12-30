"use client"

/**
 * What the form of «Списание НДС» knows (ERP card 040a; rules P-13, P-14, P-14a): one mind for both looks. The rows and the account stand by
 * themselves; what will change is counted from the register the server read.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { pressKey } from "@/components/erp/document-state"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { formatFigure, fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { offsetCommands } from "@/lib/erp/vat-offset"
import { writeoffProblems, writeoffTotal, type WriteoffLine } from "@/lib/erp/vat-writeoff"
import type { WriteoffCard, WriteoffChoice } from "@/lib/erp/vat-writeoff-store"

const units = (sum: string) => toUnits(sum, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
export const WRITEOFF_PAGE = "/accounting/vat/writeoff"
export const writeoffOf = (receiptId: string) => `${WRITEOFF_PAGE}/new?source=${encodeURIComponent(receiptId)}`

export interface WriteoffStart { document: WriteoffCard; choice: WriteoffChoice; /** What the month of the document may take now. */ toTake: string; mayWrite: boolean }
/** A new one is what the receipt makes; a written one is read by itself. */
export function useWriteoffStart(id: string | null, source: string) {
  const problemText = useErpProblem()
  const [read, setRead] = useState<{ of: string; start: WriteoffStart } | null>(null)
  const [failed, setFailed] = useState("")
  const [again, setAgain] = useState(0)
  const of = `${id ?? ""}|${source}`
  useEffect(() => {
    if (!id && !source) return
    let live = true
    erpRequest<WriteoffStart>(id ? `/vat/writeoff/${encodeURIComponent(id)}` : `/vat/writeoff?source=${encodeURIComponent(source)}`)
      .then((start) => { if (live) { setRead({ of, start }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [again, id, of, problemText, source])
  return { start: read?.of === of ? read.start : null, failed, reread: useCallback(() => setAgain((times) => times + 1), []) }
}

export interface DraftRow extends Omit<WriteoffLine, "amount" | "vat"> { key: string; /** As they are typed. */ amount: string; vat: string }
export interface WriteoffForm { date: string; /** Into what was bought: no account is named then. */ vatInCost: boolean; costAccount: string | null; articleId: string | null; comment: string; lines: DraftRow[] }
export type WriteoffField = "costAccount" | "lines" | "vat" | "amount" | "vatAccount" | "date"
export interface WriteoffWrong { field: WriteoffField; line?: number; number?: true }
const typed = (sum: string) => formatFigure(sum, SCALE.money)
const formOf = ({ document }: WriteoffStart): WriteoffForm => ({
  date: document.date, vatInCost: document.vatInCost, costAccount: document.costAccount || null, articleId: document.articleId || null, comment: document.comment,
  lines: document.lines.map((line) => ({ ...line, key: pressKey(), amount: typed(line.amount), vat: typed(line.vat) })),
})
const readSum = (text: string): string | null => { const read = text.trim() ? readNumber(text) : "0"; return read === null || read.startsWith("-") ? null : money(units(read)) }

export type WriteoffWork = ReturnType<typeof useWriteoff>
export function useWriteoff({ start, onSaved }: { start: WriteoffStart; onSaved: (card: WriteoffCard) => void }) {
  const problemText = useErpProblem()
  const { document, choice, mayWrite } = start
  const saved = document.id ? document : null
  const posted = document.state === "posted", marked = document.state === "marked"
  const [form, setForm] = useState<WriteoffForm>(() => formOf(start))
  const [wrong, setWrong] = useState<WriteoffWrong[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** One key for one press: a second press of the same makes no second document. */
  const key = useRef<string | null>(null)

  const touched = () => { key.current = null; setDirty(true); setFailed("") }
  const change = (next: Partial<WriteoffForm>) => { touched(); setWrong((before) => before.filter((one) => !(one.field in next))); setForm((before) => ({ ...before, ...next })) }
  const account = choice.costs.find((one) => one.code === form.costAccount) ?? null
  /** Another account keeps another list of articles, or none. */
  const chooseAccount = (code: string | null) => {
    const next = choice.costs.find((one) => one.code === code)
    change({ vatInCost: false, costAccount: code, articleId: code === choice.usual.account ? choice.usual.articleId || null : next && next.articles === account?.articles ? form.articleId : null })
  }
  const putInCost = () => { setWrong((before) => before.filter((one) => one.field !== "costAccount")); change({ vatInCost: true, costAccount: null, articleId: null }) }
  const changeLine = (line: string, next: Partial<DraftRow>) => {
    touched()
    setWrong((before) => before.filter((one) => one.field === "costAccount"))
    setForm((before) => ({ ...before, lines: before.lines.map((one) => (one.key === line ? { ...one, ...next } : one)) }))
  }
  const removeLine = (line: string) => { touched(); setWrong([]); setForm((before) => ({ ...before, lines: before.lines.filter((one) => one.key !== line) })) }

  const read = useMemo(() => form.lines.map((line) => ({ amount: readSum(line.amount), vat: readSum(line.vat) })), [form.lines])
  const total = writeoffTotal(read.map((one) => ({ vat: one.vat ?? "0" })))
  const { source } = document
  /** What of the invoice's VAT may still be taken, before the document and after it: never below nothing. */
  const left = source.left.startsWith("-") ? "0.00" : source.left
  const after = units(total) >= units(left) ? "0.00" : money(units(left) - units(total))
  const over = units(total) > units(left)
  /** Nothing of the VAT is left: it was taken, or written off before. */
  const nothing = !saved && !document.lines.length

  const has = (field: WriteoffField, line?: number) => wrong.some((one) => one.field === field && (line === undefined || one.line === line))
  const write = async (how: "write" | "post"): Promise<WriteoffCard | null> => {
    if (busy) return null
    const numbers = read.flatMap((one, index): WriteoffWrong[] => [...(one.amount === null ? [{ field: "amount" as const, line: index + 1, number: true as const }] : []), ...(one.vat === null ? [{ field: "vat" as const, line: index + 1, number: true as const }] : [])])
    const missing = how === "post" || posted ? writeoffProblems({ vatInCost: form.vatInCost, costAccount: form.costAccount, lines: read.map((one) => ({ vat: one.vat ?? "1" })) }) : []
    const stops: WriteoffWrong[] = [...numbers, ...missing]
    setWrong(stops)
    if (stops.length) return null
    setBusy(true)
    setFailed("")
    key.current ??= pressKey()
    const body = {
      sourceId: source.id, date: form.date, vatInCost: form.vatInCost, costAccount: form.costAccount, articleId: account?.articles ? form.articleId : null, comment: form.comment, key: key.current, ...(how === "post" ? { post: true } : {}),
      lines: form.lines.map((line, index) => ({ itemKind: line.itemKind, vatAccount: line.vatAccount, vatRate: line.vatRate, paidOn: line.paidOn, amount: read[index].amount, vat: read[index].vat })),
    }
    try {
      const { document: card } = saved
        ? await erpRequest<{ document: WriteoffCard }>(`/vat/writeoff/${encodeURIComponent(saved.id!)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } })
        : await erpRequest<{ document: WriteoffCard }>("/vat/writeoff", { method: "POST", body })
      key.current = null
      setDirty(false)
      onSaved(card)
      return card
    } catch (error) {
      if (error instanceof ErpError && error.code === "REQUIRED") setWrong([{ field: error.more.field as WriteoffField, ...(typeof error.more.line === "number" ? { line: error.more.line } : {}) }])
      else setFailed(problemText(error))
      return null
    } finally { setBusy(false) }
  }
  const press = async (action: "post" | "unpost" | "mark" | "unmark"): Promise<boolean> => {
    if (busy || !saved) return false
    setBusy(true)
    setFailed("")
    try {
      const { document: card } = await erpRequest<{ document: WriteoffCard }>(`/vat/writeoff/${encodeURIComponent(saved.id!)}/state`, { method: "POST", body: { action, key: pressKey() } })
      setDirty(false)
      onSaved(card)
      return true
    } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  return {
    start, document, source, choice, saved, posted, marked, form, account, wrong, failed, busy, dirty, total, left, after, over, nothing, has, editable: mayWrite && !marked,
    commands: mayWrite ? offsetCommands(document.state) : [], change, chooseAccount, putInCost, changeLine, removeLine, write, press,
  }
}

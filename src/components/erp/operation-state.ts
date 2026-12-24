"use client"

/**
 * What «Записать вручную» knows (ERP card 027, rule D-4.2): the fields, the lines, what is wrong with one and what the
 * lines make of the accounts. One mind for both looks — the steps by words and the accountant's sheet; the line is
 * checked by the server's own `checkLine` before it is sent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { pressKey } from "@/components/erp/document-state"
import type { AccountChange } from "@/components/erp/operation-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { checkLine, type LineField, type OperationAccount, type OperationLineInput } from "@/lib/erp/operations"
import type { AboutShown, OperationCard } from "@/lib/erp/operations-store"

export interface OperationStart { date: string; legalEntities: { id: string; name: string }[]; accounts: OperationAccount[]; mayWrite: boolean }
export const OPERATIONS_PAGE = BOOK_PAGES.operation

/** What every form of an operation opens with; `saved` — the card of a written one. */
export function useOperationStart(id: string | null) {
  const problemText = useErpProblem()
  const [data, setData] = useState<{ of: string | null; start: OperationStart; saved: OperationCard | null } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    Promise.all([erpRequest<OperationStart>("/operations/new"), id ? erpRequest<{ operation: OperationCard }>(`/operations/${encodeURIComponent(id)}`) : null])
      .then(([start, one]) => { if (live) { setData({ of: id, start, saved: one?.operation ?? null }); setFailed("") } })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText])
  const take = useCallback((saved: OperationCard) => setData((before) => before && { ...before, saved }), [])
  return { data: data?.of === id ? data : null, failed, take }
}

export interface DraftSide { code: string | null; about: AboutShown[]; quantity: string }
export interface DraftLine { key: string; debit: DraftSide; credit: DraftSide; amount: string; content: string }
export type SideName = "debit" | "credit"
export interface ManualForm { legalEntityId: string; date: string; content: string; comment: string; lines: DraftLine[] }
/** Where the first thing wrong stands. */
export interface WrongLine { key: string; field: LineField; problem: string; about?: string }

const side = (): DraftSide => ({ code: null, about: [], quantity: "" })
const freshLine = (): DraftLine => ({ key: pressKey(), debit: side(), credit: side(), amount: "", content: "" })
const isEmpty = (line: DraftLine) => !line.debit.code && !line.credit.code && !line.amount.trim() && !line.content.trim()
const quantityText = (value: string) => (/[1-9]/.test(value) ? value.replace(/\.?0+$/, "").replace(".", ",") : "")
const formOf = (start: OperationStart, saved: OperationCard | null, organization: string): ManualForm => saved
  ? {
    legalEntityId: saved.legalEntityId, date: saved.date, content: saved.content, comment: saved.comment,
    lines: saved.lines.map((line) => ({
      key: pressKey(), amount: line.amount.replace(".", ","), content: line.content, debit: { code: line.debit, about: line.debitAbout, quantity: quantityText(line.debitQuantity) }, credit: { code: line.credit, about: line.creditAbout, quantity: quantityText(line.creditQuantity) },
    })),
  }
  : { legalEntityId: start.legalEntities.some((one) => one.id === organization) ? organization : start.legalEntities.length === 1 ? start.legalEntities[0].id : "", date: start.date, content: "", comment: "", lines: [freshLine()] }
const sent = (line: DraftLine): OperationLineInput => {
  const about = (values: readonly AboutShown[]) => values.map(({ kind, id, text }) => ({ kind, ...(id ? { id } : {}), text: id ? "" : text }))
  return { debit: line.debit.code, credit: line.credit.code, debitAbout: about(line.debit.about), creditAbout: about(line.credit.about), debitQuantity: line.debit.quantity, creditQuantity: line.credit.quantity, amount: line.amount, content: line.content }
}
/** The sum of a line as far as it reads as a number. */
const unitsOf = (line: DraftLine): bigint => { const read = readNumber(line.amount); return read === null ? 0n : toUnits(read, SCALE.money) }

export type ManualWork = ReturnType<typeof useManualOperation>
export function useManualOperation({ start, saved, organization, onSaved }: { start: OperationStart; saved: OperationCard | null; organization: string; onSaved: (card: OperationCard) => void }) {
  const t = useTranslations("erpWork.operations")
  const router = useRouter()
  const problemText = useErpProblem()
  const [form, setForm] = useState<ManualForm>(() => formOf(start, saved, organization))
  const [active, setActive] = useState<string | null>(() => (saved ? null : form.lines[0]?.key ?? null))
  const [wrong, setWrong] = useState<WrongLine | null>(null)
  const [noOrganization, setNoOrganization] = useState(false)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** One key for one press as the form stands: a second press of the same makes no second document. */
  const key = useRef<string | null>(null)
  const accounts = useMemo(() => new Map(start.accounts.map((one) => [one.code, one])), [start])

  const touched = () => { key.current = null; setDirty(true); setFailed("") }
  const change = (next: Partial<ManualForm>) => { touched(); if (next.legalEntityId) setNoOrganization(false); setForm((before) => ({ ...before, ...next })) }
  const changeLine = (line: string, next: (before: DraftLine) => DraftLine) => {
    touched()
    setWrong((before) => (before?.key === line ? null : before))
    setForm((before) => ({ ...before, lines: before.lines.map((one) => (one.key === line ? next(one) : one)) }))
  }
  const changeSide = (line: string, name: SideName, next: Partial<DraftSide>) => changeLine(line, (before) => ({ ...before, [name]: { ...before[name], ...next } }))
  /** Another account keeps other analytics: what both keep stays. */
  const pickAccount = (line: string, name: SideName, account: OperationAccount | null) => changeLine(line, (before) => ({
    ...before, [name]: { code: account?.code ?? null, about: before[name].about.filter((one) => account?.about.includes(one.kind)), quantity: account?.quantity ? before[name].quantity : "" },
  }))
  const pickAbout = (line: string, name: SideName, kind: string, value: AboutShown | null) => changeLine(line, (before) => ({
    // Another counterparty has other contracts and invoices.
    ...before, [name]: { ...before[name], about: [...before[name].about.filter((one) => one.kind !== kind && !(kind === "counterparties" && one.id && OF_COUNTERPARTY.includes(one.kind))), ...(value ? [value] : [])] },
  }))
  const problemOf = (line: DraftLine): WrongLine | null => {
    const checked = checkLine(sent(line), accounts)
    if (!("problem" in checked)) return null
    return { key: line.key, field: checked.field, problem: checked.problem }
  }
  const say = (one: WrongLine) => { setWrong(one); setActive(one.key) }
  const addLine = () => {
    const last = form.lines.find((line) => line.key === active)
    const bad = last && problemOf(last)
    if (bad) { say(bad); return }
    const line = freshLine()
    touched()
    setForm((before) => ({ ...before, lines: [...before.lines, line] }))
    setActive(line.key)
  }
  const removeLine = (line: string) => {
    touched()
    setWrong(null)
    const left = form.lines.filter((one) => one.key !== line)
    const lines = left.length ? left : [freshLine()]
    setForm((before) => ({ ...before, lines }))
    setActive(left.length ? null : lines[0].key)
  }
  const openLine = (line: string) => {
    const now = form.lines.find((one) => one.key === active)
    const bad = now && now.key !== line && !isEmpty(now) ? problemOf(now) : null
    if (bad) { say(bad); return }
    // An empty line left behind goes.
    if (now && now.key !== line && isEmpty(now)) setForm((before) => ({ ...before, lines: before.lines.filter((one) => one.key !== now.key) }))
    setActive(line)
  }

  /** «Записать»: null — something is wrong, and it is said where it stands. */
  const write = async (): Promise<OperationCard | null> => {
    if (busy) return null
    const lines = form.lines.filter((line, index) => !isEmpty(line) || (index === 0 && form.lines.every(isEmpty)))
    const bad = lines.map(problemOf).find(Boolean)
    setNoOrganization(!form.legalEntityId)
    if (bad) say(bad)
    if (bad || !form.legalEntityId) return null
    setBusy(true)
    setFailed("")
    key.current ??= pressKey()
    try {
      const body = { legalEntityId: form.legalEntityId, date: form.date, content: form.content, comment: form.comment, lines: lines.map(sent), key: key.current }
      const { operation } = saved
        ? await erpRequest<{ operation: OperationCard }>(`/operations/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } })
        : await erpRequest<{ operation: OperationCard }>("/operations", { method: "POST", body })
      key.current = null
      setDirty(false)
      setActive(null)
      setForm(formOf(start, operation, organization))
      onSaved(operation)
      return operation
    } catch (error) {
      const more = error instanceof ErpError && error.code === "LINE_PROBLEM" ? (error.more as { line?: number; field?: LineField; problem?: string; about?: string }) : null
      const line = more?.line ? lines[more.line - 1] : null
      if (more?.field && line) say({ key: line.key, field: more.field, problem: more.problem ?? "unknown", ...(more.about ? { about: more.about } : {}) })
      else setFailed(problemText(error))
      return null
    } finally {
      setBusy(false)
    }
  }
  const mark = async (marked: boolean) => {
    if (!saved || busy) return
    setBusy(true)
    try {
      const { operation } = await erpRequest<{ operation: OperationCard }>(`/operations/${encodeURIComponent(saved.id)}/mark`, { method: "POST", body: { marked } })
      setFailed("")
      onSaved(operation)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }

  const total = fromUnits(form.lines.reduce((sum, line) => sum + unitsOf(line), 0n), SCALE.money)
  const changes = useAccountChanges({ accounts, form, without: saved?.id ?? "" })
  const wrongText = (line: DraftLine, field: LineField, about?: string) => (wrong?.key === line.key && wrong.field === field && wrong.about === about ? t(`wrong.${about ? "about" : field}.${wrong.problem}` as never) : "")
  return {
    start, saved, form, active, busy, dirty, failed, noOrganization, accounts, total, changes, wrong, wrongText, change, changeLine, changeSide, pickAccount, pickAbout, addLine, removeLine, openLine, setActive, write, mark, router,
    organizationName: start.legalEntities.find((one) => one.id === form.legalEntityId)?.name ?? "",
  }
}
const OF_COUNTERPARTY = ["contracts", "settlementDocuments", "issuedInvoices", "receivedInvoices", "salesDocuments"]

/** «Как изменятся счета»: what stands on them at the end of the day without this operation, and with it. null — being asked. */
function useAccountChanges({ accounts, form, without }: { accounts: ReadonlyMap<string, OperationAccount>; form: ManualForm; without: string }): AccountChange[] | null {
  const codes = useMemo(() => [...new Set(form.lines.flatMap((line) => [line.credit.code, line.debit.code]).filter((code): code is string => code !== null))], [form.lines])
  const query = form.legalEntityId && codes.length ? new URLSearchParams({ [ORGANIZATION_PARAM]: form.legalEntityId, day: form.date.slice(0, 10), codes: [...codes].sort().join(","), ...(without ? { without } : {}) }).toString() : ""
  const [stands, setStands] = useState<{ of: string; balances: Record<string, string> } | null>(null)
  useEffect(() => {
    if (!query) return
    let live = true
    erpRequest<{ balances: Record<string, string> }>(`/operations/balances?${query}`).then(({ balances }) => { if (live) setStands({ of: query, balances }) }).catch(() => { /* the figures beside the form: without them it still writes */ })
    return () => { live = false }
  }, [query])
  return useMemo(() => {
    if (!codes.length) return []
    if (!stands) return null
    return codes.flatMap((code) => {
      const account = accounts.get(code)
      const before = stands.balances[code]
      if (!account || before === undefined) return []
      const moved = form.lines.reduce((sum, line) => sum + (line.debit.code === code ? unitsOf(line) : 0n) - (line.credit.code === code ? unitsOf(line) : 0n), 0n)
      return [{ account, before, after: fromUnits(toUnits(before, SCALE.money) + moved, SCALE.money) }]
    })
  }, [accounts, codes, form.lines, stands])
}

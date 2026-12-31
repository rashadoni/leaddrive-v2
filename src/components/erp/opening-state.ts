"use client"

/**
 * What the screens of «Ввод остатков» know (ERP card 042; rules A-77–A-86, CH-08): the first look of an organization, and one section with its rows —
 * one mind for the simple look and for the table. The simple look says of a debt whether its VAT is still to be taken; the table writes the VAT
 * in its own section and says nothing of it here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { pressKey } from "@/components/erp/document-state"
import { isSum, readSum } from "@/components/erp/payment-state"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { accountInCurrency, inManats } from "@/lib/erp/currency"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { OPENING_PAGE } from "@/lib/erp/documents"
import {
  ADVANCES_VAT_ACCOUNT, isDebtSection, NEW_LINE, openingProblems, sectionTotal, totalOf, vatOfAdvance, vatOfBalance, vatOn, type DebtKind, type LineField, type LineProblem, type OpeningLine, type OpeningSection,
} from "@/lib/erp/opening-balances"
import type { OpeningCard, OpeningChoice, OpeningHome, ShownLine } from "@/lib/erp/opening-balances-store"

export const sectionPage = (section: OpeningSection, organization: string) => `${OPENING_PAGE}/${section}?organization=${encodeURIComponent(organization)}`
export const homePage = (organization: string) => `${OPENING_PAGE}?organization=${encodeURIComponent(organization)}`
/** The second and the third step (card 042a). */
export const checkPage = (organization: string) => `${OPENING_PAGE}/check?organization=${encodeURIComponent(organization)}`
export const vatQuestionsPage = (organization: string) => `${OPENING_PAGE}/check/vat?organization=${encodeURIComponent(organization)}`
export const startPage = (organization: string) => `${OPENING_PAGE}/start?organization=${encodeURIComponent(organization)}`
export const typed = (sum: string) => (isSum(sum) ? formatFigure(sum, SCALE.money) : "")

export interface HomeRead { entities: { id: string; name: string }[]; home: OpeningHome | null; trial: { state: "setup" | "live"; signed: boolean } | null; mayWrite: boolean }
export function useOpeningHome(organization: string) {
  const problemText = useErpProblem()
  const [read, setRead] = useState<{ of: string; data: HomeRead } | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    erpRequest<HomeRead>(`/opening${organization ? `?organization=${encodeURIComponent(organization)}` : ""}`)
      .then((data) => { if (live) { setRead({ of: organization, data }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText])
  const data = read?.of === organization ? read.data : null
  /** «Дата ввода остатков»: set, or changed with every document that stands on it. */
  const setDay = async (openingOn: string): Promise<boolean> => {
    if (!data?.home || busy) return false
    setBusy(true)
    setFailed("")
    try {
      const { home, trial } = await erpRequest<Pick<HomeRead, "trial"> & { home: OpeningHome }>("/opening", { method: "PUT", body: { legalEntityId: data.home.legalEntityId, openingOn } })
      setRead({ of: organization, data: { ...data, home, trial } })
      return true
    } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  return { data, failed, busy, setDay }
}
export type OpeningHomeWork = ReturnType<typeof useOpeningHome>

export interface SectionStart { document: OpeningCard; choice: OpeningChoice; mayWrite: boolean }
export function useSectionStart(section: OpeningSection, organization: string) {
  const problemText = useErpProblem()
  const [read, setRead] = useState<{ of: string; start: SectionStart } | null>(null)
  const [failed, setFailed] = useState<{ text: string; code: string } | null>(null)
  const [again, setAgain] = useState(0)
  const of = `${section}|${organization}`
  useEffect(() => {
    if (!organization) return
    let live = true
    erpRequest<SectionStart>(`/opening/${section}?organization=${encodeURIComponent(organization)}`)
      .then((start) => { if (live) { setRead({ of, start }); setFailed(null) } }).catch((error) => { if (live) setFailed({ text: problemText(error), code: error instanceof ErpError ? error.code : "" }) })
    return () => { live = false }
  }, [again, of, organization, problemText, section])
  return { start: read?.of === of ? read.start : null, failed, reread: useCallback(() => setAgain((times) => times + 1), []) }
}

/** A row as it is typed. */
export interface DraftRow extends Omit<ShownLine, "amount" | "vat"> { key: string; amount: string; vat: string; /** Of a row in currency: its manats are a person's, not of the rate; left out — it is told by the sums. */ own?: boolean; /** Several contracts stand, and the server asks which. */ asksContract?: boolean; /** A person answered about the VAT of this debt: it is said in the other look too. */ vatSaid?: boolean }
const draftOf = (line: ShownLine): DraftRow => ({ ...line, key: pressKey(), amount: typed(line.amount), vat: typed(line.vat), currency: line.currency ?? "", currencyAmount: typed(line.currencyAmount ?? "") })
const NOBODY = { counterpartyName: "", contractName: "", cardNumber: "", used: false }
export const newRow = (section: OpeningSection, more: Partial<DraftRow> = {}): DraftRow => ({
  ...NEW_LINE, ...NOBODY, key: pressKey(), amount: "", vat: "", currencyAmount: "",
  ...(isDebtSection(section) ? { debtKind: "debt" as const, vatKind: "vat18" as const } : {}), ...(section === "vat" || section === "sales_vat" ? { itemKind: "goods" as const, vatRate: "18" } : {}),
  ...(section === "advances_vat" ? { vatAccount: ADVANCES_VAT_ACCOUNT, vatRate: "18" } : {}), ...(section === "money" ? { place: "bank" as const } : {}), ...(section === "budget" ? { place: "owed" as const, budgetKind: "tax" as const } : {}), ...more,
})
/** What the VAT of a row of the simple look is: 18 % inside, none, or — of a row written in the table — the whole of it. */
export type VatMode = "inside" | "none" | "whole"
export const vatModeOf = (row: Pick<DraftRow, "includesVat" | "wholeVat">): VatMode => (row.wholeVat ? "whole" : row.includesVat ? "inside" : "none")
/** The rows whose VAT the simple look asks about: a supplier's invoice, a buyer's advance. */
export const asksVat = (section: OpeningSection, kind: DebtKind | null) => section === "suppliers" ? kind === "debt" : section === "customers" && kind === "advance"

export interface Wrong { key: string; field: LineField; problem: LineProblem["problem"] | "number" }
export type OpeningWork = ReturnType<typeof useOpeningSection>
export function useOpeningSection({ start, simple, onSaved }: { start: SectionStart; /** The look that asks about the VAT of the debts. */ simple: boolean; onSaved: (card: OpeningCard) => void }) {
  const problemText = useErpProblem()
  const { document, choice, mayWrite } = start
  const { section, legalEntityId, openingOn } = document
  const posted = document.state === "posted"
  const [rows, setRows] = useState<DraftRow[]>(() => document.lines.map(draftOf))
  const [comment, setComment] = useState(document.comment)
  const [wrong, setWrong] = useState<Wrong[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** One key for one press: a second press of the same writes nothing twice. */
  const key = useRef<string | null>(null)
  const touched = () => { key.current = null; setDirty(true); setFailed("") }

  const change = (row: string, next: Partial<DraftRow>) => {
    touched()
    setWrong((before) => before.filter((one) => one.key !== row || !(one.field in next)))
    setRows((before) => before.map((one) => (one.key === row ? { ...one, ...next } : one)))
  }
  const add = (...more: DraftRow[]) => { touched(); setRows((before) => [...before, ...more]) }
  const remove = (row: string) => { touched(); setWrong((before) => before.filter((one) => one.key !== row)); setRows((before) => before.filter((one) => one.key !== row)) }
  /** «В том числе НДС» of the simple look; the VAT that is inside is still to be taken until a person says it was. */
  const setVat = (row: DraftRow, mode: VatMode) => change(row.key, { includesVat: mode === "inside", wholeVat: mode === "whole", vatKind: mode === "none" ? "exempt" : "vat18", ...(asksVat(section, row.debtKind) ? { vatWaits: mode !== "none", vatSaid: true } : {}) })

  // Currency (card 047q): the rate of the day of the balances is asked once for each that stands here.
  const [rates, setRates] = useState<Record<string, { rate: string; source: "bank" | "hand" } | null>>({})
  const inUse = [...new Set([...rows.map((row) => row.currency), ...(section === "money" ? choice.bankAccounts.map((one) => one.currency ?? "") : [])])].filter(Boolean).sort().join(",")
  useEffect(() => {
    let live = true
    for (const currency of inUse ? inUse.split(",") : []) {
      const say = (rate: { rate: string; source: "bank" | "hand" } | null) => { if (live) setRates((before) => ({ ...before, [currency]: rate })) }
      erpRequest<{ rate: { rate: string; source: "bank" | "hand" } | null }>(`/currency/rates?currency=${currency}&day=${openingOn}`).then((answer) => say(answer.rate)).catch(() => say(null))
    }
    return () => { live = false }
  }, [inUse, openingOn])
  const worth = useCallback((row: DraftRow): string | null => { const rate = rates[row.currency]?.rate, sum = readSum(row.currencyAmount); return rate && sum && isSum(sum) ? inManats(sum, rate) : null }, [rates])
  /** Manats a person wrote, or the previous program had: other than the rate says. */
  const isOwn = useCallback((row: DraftRow): boolean => row.own ?? (row.amount.trim() !== "" && readSum(row.amount) !== worth(row)), [worth])
  const manatsOf = useCallback((row: DraftRow): string => { if (!row.currency || isOwn(row)) return row.amount; const sum = worth(row); return sum ? typed(sum) : "" }, [isOwn, worth])
  const typeCurrency = (row: DraftRow, text: string) => change(row.key, { currencyAmount: text, own: isOwn(row), ...(isOwn(row) ? {} : { amount: "" }) })
  const typeManats = (row: DraftRow, text: string) => change(row.key, { amount: text, own: true })
  const byRate = (row: DraftRow) => change(row.key, { amount: "", own: false })
  /** Another currency of a debt: the number stays, its manats follow the rate, the contract is of that currency, and from abroad there is no VAT. */
  const setCurrency = (row: DraftRow, currency: string) => change(row.key, {
    currency, contractId: null, contractName: "", asksContract: false, own: undefined, ...(currency ? { currencyAmount: row.currency ? row.currencyAmount : row.amount, amount: "", vatKind: "exempt", includesVat: false, wholeVat: false, vatWaits: false }
      : { amount: row.currencyAmount, currencyAmount: "", vatKind: "vat18", includesVat: true, wholeVat: false, ...(asksVat(section, row.debtKind) ? { vatWaits: true } : {}) }),
  })

  /** The rows as the books take them; a sum that is not a number is null and stops the press. */
  const read = useMemo(() => rows.map((row) => {
    const amount = readSum(manatsOf(row)), vat = readSum(row.vat), inCurrency = row.currency ? readSum(row.currencyAmount) : "0.00"
    const sum = amount ?? "0.00"
    const own = isDebtSection(section) ? vatOfBalance({ ...row, amount: sum }).vat : section === "advances_vat" ? vatOfAdvance(sum) : vat ?? "0.00"
    return { row, amount, vat, inCurrency, line: { ...row, amount: sum, vat: own, currencyAmount: inCurrency ?? "0.00" } }
  }), [manatsOf, rows, section])
  const vatOfRow = (row: DraftRow) => read.find((one) => one.row.key === row.key)?.line.vat ?? "0.00"
  const linesOf = (kind: DebtKind) => read.filter((one) => one.row.debtKind === kind)
  const totals = {
    all: sectionTotal(section, read.map((one) => one.line)), debts: totalOf(linesOf("debt").map((one) => one.line.amount)), advances: totalOf(linesOf("advance").map((one) => one.line.amount)),
    /** The VAT of the rows that say it is still to be taken, or is in the budget. */ vat: totalOf(read.filter((one) => one.row.vatWaits && asksVat(section, one.row.debtKind)).map((one) => one.line.vat)),
  }

  const write = async (how: "write" | "post"): Promise<OpeningCard | null> => {
    if (busy) return null
    // Nothing is written of nothing; rows taken away from what stands are.
    if (!rows.length && !document.id) { setFailed(problemText(new ErpError("OPENING_EMPTY", 400))); return null }
    const numbers = read.flatMap(({ row, amount, vat, inCurrency }): Wrong[] => [...(inCurrency === null ? [{ key: row.key, field: "currencyAmount" as const, problem: "number" as const }] : []), ...(amount === null ? [{ key: row.key, field: "amount" as const, problem: "number" as const }] : []), ...(vat === null ? [{ key: row.key, field: "vat" as const, problem: "number" as const }] : [])])
    // A contract nobody chose is put by the server; of two it asks.
    const missing = how === "post" || posted ? openingProblems(section, read.map((one) => one.line), openingOn).filter((one) => one.field !== "contractId") : []
    const stops = [...numbers, ...missing.map((one): Wrong => ({ key: rows[one.line - 1].key, field: one.field, problem: one.problem }))]
    setWrong(stops)
    if (stops.length) return null
    setBusy(true)
    setFailed("")
    key.current ??= pressKey()
    const lines = read.map(({ row, line }): OpeningLine => {
      const { settlementDocumentId, debtKind, counterpartyId, contractId, paperNumber, paperDate, vatKind, includesVat, wholeVat, itemKind, vatAccount, vatRate, place, bankAccountId, budgetKind, takesPaymentId, currency } = row
      return {
        settlementDocumentId, debtKind, counterpartyId, contractId, paperNumber, paperDate, vatKind, includesVat, wholeVat, itemKind, vatAccount, vatRate, amount: line.amount, vat: line.vat, place, bankAccountId, budgetKind, takesPaymentId, currency, currencyAmount: line.currencyAmount,
        ...((simple || row.vatSaid) && asksVat(section, debtKind) ? { vatWaits: row.vatWaits === true } : {}),
      }
    })
    try {
      const { document: card } = await erpRequest<{ document: OpeningCard }>(`/opening/${section}`, { method: "PUT", body: { legalEntityId, comment, lines, updatedAt: document.updatedAt, key: key.current, ...(how === "post" ? { post: true } : {}) } })
      key.current = null
      setDirty(false)
      onSaved(card)
      return card
    } catch (error) {
      const line = error instanceof ErpError && typeof error.more.line === "number" ? rows[error.more.line - 1] : null
      if (error instanceof ErpError && error.code === "OPENING_ROW" && line) {
        const field = error.more.field as LineField
        setWrong([{ key: line.key, field, problem: error.more.problem as LineProblem["problem"] }])
        if (field === "contractId") setRows((before) => before.map((one) => (one.key === line.key ? { ...one, asksContract: true } : one)))
      } else setFailed(problemText(error))
      return null
    } finally { setBusy(false) }
  }
  const press = async (action: "unpost" | "mark"): Promise<boolean> => {
    if (busy || !document.id) return false
    setBusy(true)
    setFailed("")
    try {
      const { document: card } = await erpRequest<{ document: OpeningCard }>(`/opening/${section}`, { method: "POST", body: { legalEntityId, action, key: pressKey() } })
      setDirty(false)
      onSaved(card)
      return true
    } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  return {
    start, document, choice, section, openingOn, legalEntityId, posted, rows, comment, wrong, failed, busy, dirty, totals, editable: mayWrite, commands: mayWrite ? document.commands : [],
    setComment: (text: string) => { touched(); setComment(text) }, change, add, remove, setVat, setCurrency, typeCurrency, typeManats, byRate, manatsOf,
    /** The rate of a currency on the day of the balances: undefined — still asked, null — not known. */ rateOf: (currency: string): string | null | undefined => (rates[currency] === undefined ? undefined : rates[currency]?.rate ?? null), rateByHand: (currency: string) => rates[currency]?.source === "hand",
    lineOf: (row: DraftRow) => read.find((one) => one.row.key === row.key)?.line ?? { ...row, amount: "0.00", vat: "0.00", currencyAmount: "0.00" }, lines: read.map((one) => one.line),
    accountOfRow: (row: DraftRow): string => accountInCurrency(row.debtKind === "advance" ? choice.accounts.advanceOut : choice.accounts.supplier, row.currency),
    vatOfRow, linesOf, write, press,
    wrongOf: (row: string, field: LineField) => wrong.find((one) => one.key === row && one.field === field) ?? null,
    /** The VAT of a sum typed without it: 5 000,00 → 900,00 (rule A-83). */ vatOn: (net: string, rate: string | null) => typed(vatOn(readSum(net) ?? "0", rate ?? "none")),
  }
}

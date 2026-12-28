"use client"

/**
 * What the screens of the comparison know (ERP card 042a; rules A-03, A-76, O-03, I-09): the figures of the previous program as a person types them, kept as soon as a
 * field is left; the word about the VAT, the signature, the trial erased and the work begun.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { isSum } from "@/components/erp/payment-state"
import { accountingUpload, ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { countRows, differs, readFigure, shownFigure, type CheckRow, type OldBalance, type VatDecision } from "@/lib/erp/opening-check"
import type { OpeningCheck } from "@/lib/erp/opening-check-store"
import { totalOf } from "@/lib/erp/opening-balances"

export interface CheckRead { check: OpeningCheck; mayWrite: boolean; maySign: boolean }
/** What stands in a field: the text, and the side of the account it is typed on. */
export interface Typed { text: string; side: "has" | "owes" }
const startOf = (rows: readonly CheckRow[]): Record<string, Typed> => Object.fromEntries(rows.filter((row) => row.old !== null).map((row) => [row.account, { side: row.side, text: formatFigure(shownFigure(row, row.old!), SCALE.money) }]))

export function useOpeningCheck(organization: string) {
  const problemText = useErpProblem()
  const [read, setRead] = useState<{ of: string; data: CheckRead } | null>(null)
  const [failed, setFailed] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [typed, setTyped] = useState<Record<string, Typed>>({})
  const [others, setOthers] = useState<OldBalance[]>([])
  const [added, setAdded] = useState<string[]>([])
  const [saving, setSaving] = useState<"idle" | "saving" | "saved">("idle")
  const wants = useRef<{ typed: Record<string, Typed>; others: OldBalance[] } | null>(null)
  const running = useRef<Promise<OpeningCheck | null> | null>(null)

  const take = useCallback((check: OpeningCheck, whole: boolean) => {
    setRead((before) => (before && before.data.check.legalEntityId === check.legalEntityId ? { ...before, data: { ...before.data, check } } : before))
    if (whole) { setTyped(startOf(check.rows)); setOthers(check.others); setAdded([]) }
  }, [])
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!organization) return
    let live = true
    erpRequest<CheckRead>(`/opening/check?organization=${encodeURIComponent(organization)}`)
      .then((data) => { if (!live) return; setRead({ of: organization, data }); setTyped(startOf(data.check.rows)); setOthers(data.check.others); setAdded([]); setFailed(""); setCode("") })
      .catch((error) => { if (live) { setFailed(problemText(error)); setCode(error instanceof ErpError ? error.code : "") } })
    return () => { live = false }
  }, [organization, problemText, again])
  const data = read?.of === organization ? read.data : null
  const check = data?.check ?? null

  /** The rows with what is in the fields now: the difference is there while a person types. */
  const rows = useMemo((): (CheckRow & { wrong: boolean })[] => {
    if (!check) return []
    const all = [...check.rows, ...check.more.filter((one) => added.includes(one.account))]
    return all.map((row) => {
      const said = typed[row.account]
      const blank = !said || !said.text.trim()
      const old = blank ? null : readFigure({ side: said.side }, said.text)
      return { ...row, old, difference: totalOf([row.entered, negative(old ?? "0.00")]), wrong: !blank && old === null }
    }).filter((row) => isSum(row.entered) || typed[row.account] !== undefined || added.includes(row.account))
  }, [added, check, typed])

  const save = (now: { typed: Record<string, Typed>; others: OldBalance[] }) => {
    if (!check || !data?.mayWrite) return
    wants.current = now
    running.current ??= keep(check.legalEntityId)
  }
  /** The last read of the figures, or null when they were not kept. */
  const keep = async (legalEntityId: string): Promise<OpeningCheck | null> => {
    let kept: OpeningCheck | null = null
    setSaving("saving")
    try {
      while (wants.current) {
        const asked: { typed: Record<string, Typed>; others: OldBalance[] } = wants.current
        wants.current = null
        const balances = Object.entries(asked.typed).flatMap(([account, one]): OldBalance[] => { const balance = one.text.trim() ? readFigure(one, one.text) : null; return balance === null ? [] : [{ account, name: "", balance }] })
        const { check: next } = await erpRequest<{ check: OpeningCheck }>("/opening/check", { method: "PUT", body: { legalEntityId, balances: [...balances, ...asked.others.filter((one) => !(one.account in asked.typed))] } })
        take(next, false)
        kept = next
      }
      setSaving("saved")
      setFailed("")
      return kept
    } catch (error) { setFailed(problemText(error)); setSaving("idle"); return null } finally { running.current = null }
  }
  const type = (row: Pick<CheckRow, "account" | "side">, text: string, side: "has" | "owes" = row.side) => { setSaving("idle"); setTyped((before) => ({ ...before, [row.account]: { text, side } })) }
  /** Kept when the field is left; a figure that is not a number waits in its place. */
  const leave = (account: string) => {
    const one = typed[account]
    if (!one || (one.text.trim() && readFigure(one, one.text) === null)) return
    const row = rows.find((it) => it.account === account), kept = check?.rows.find((it) => it.account === account)?.old ?? null
    if ((row?.old ?? null) !== kept) save({ typed, others })
  }
  const add = (account: string) => setAdded((before) => [...before, account])

  const run = async <T,>(work: () => Promise<T>): Promise<T | null> => {
    if (busy) return null
    setBusy(true)
    setFailed("")
    try { return await work() } catch (error) {
      setFailed(problemText(error))
      // What stands there is not what was seen: it is read again.
      if (error instanceof ErpError && ["BALANCES_CHANGED", "VAT_QUESTION_CHANGED", "TRIAL_CHANGED", "WORKS_ALREADY"].includes(error.code)) {
        const next = await erpRequest<CheckRead>(`/opening/check?organization=${encodeURIComponent(organization)}`).catch(() => null)
        if (next) take(next.check, true)
      }
      return null
    } finally { setBusy(false) }
  }
  const post = (path: string, body: Record<string, unknown>) => erpRequest<{ check: OpeningCheck }>(path, { method: "POST", body: { legalEntityId: check?.legalEntityId, ...body } })
  const load = (file: File) => run(async () => {
    const form = new FormData()
    form.set("file", file)
    const { balances } = await accountingUpload<{ balances: OldBalance[] }>("/opening/check/file", form)
    const { check: next } = await erpRequest<{ check: OpeningCheck }>("/opening/check", { method: "PUT", body: { legalEntityId: check?.legalEntityId, balances } })
    take(next, true)
    return balances.length
  })
  const decide = (key: string, amount: string, decision: VatDecision | null) => run(async () => { const { check: next } = await post("/opening/vat-decision", { key, amount, decision }); take(next, false); return true })
  /** The press right after the last figure: leaving its field keeps it, and the signature waits for that and signs what was kept. */
  const sign = (reason: string) => run(async () => {
    const waiting = running.current
    const seen = waiting ? await waiting : check
    if (!seen) return null
    const { check: next } = await post("/opening/sign", { fingerprint: seen.fingerprint, reason })
    take(next, true)
    return true
  })
  const start = (erase: boolean) => run(async () => { const { check: next } = await post("/opening/trial", { action: "start", erase, seen: check?.trial.total }); take(next, true); return true })
  const erase = (keepOpening: boolean) => run(async () => { const { erased } = await erpRequest<{ erased: number }>("/opening/trial", { method: "POST", body: { action: "erase", legalEntityId: check?.legalEntityId, keepOpening, seen: check?.trial.total } }); setAgain((n) => n + 1); return erased })
  return {
    data, check, code, failed, busy, saving, rows, typed, others, counts: countRows(rows), more: check?.more.filter((one) => !added.includes(one.account)) ?? [], differing: rows.filter((row) => !row.wrong && differs(row)),
    type, leave, add, load, decide, sign, start, erase,
  }
}
export type OpeningCheckWork = ReturnType<typeof useOpeningCheck>
const negative = (sum: string) => (sum.startsWith("-") ? sum.slice(1) : isSum(sum) ? `-${sum}` : sum)

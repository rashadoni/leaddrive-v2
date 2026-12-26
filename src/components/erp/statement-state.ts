"use client"

/**
 * What the page of the bank's statement knows (ERP card 034a; rules D-37a–D-37g): one mind for both looks. The server offers what a line is;
 * here a person's answers are laid over the offer, and what will be written is counted by the server's own `linesFor`.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { linesFor, OPERATION_FORMS, type PayForLine, type VatKind } from "@/lib/erp/payments"
import type { LineOffer, LineResult, StatementLineCard, StatementView } from "@/lib/erp/statement-store"

export interface StatementData extends StatementView { mayWrite: boolean; /** A card of a counterparty may be opened from a line. */ mayAdd: boolean }
/** What a person has said of a line; nothing of it is kept anywhere until «Записать». */
export interface Answer {
  /** The line offered again for the payer who was named. */ offer?: LineOffer
  /** The invoices pressed; [] — «с самого старого долга». */ documentIds?: string[]
  contractId?: string; vatKind?: VatKind | null
  /** Not to be written now. */ off?: boolean
  /** Put aside until the others are answered. */ later?: boolean
  /** The payment typed by hand is another one. */ other?: boolean
}
export interface WorkLine extends StatementLineCard {
  said: string; answer: Answer; offered: LineOffer | null; lines: PayForLine[]; ask: LineOffer["ask"]
  /** «Вид оплаты» is needed of it (rule D-27). */ needsVat: boolean; vatKind: VatKind | null
  /** Why the books did not take it. */ refused: string
}
/** One kind of VAT for all the lines, or each its own; null — nobody has said yet. */
export type VatForAll = VatKind | "each" | null

export function linesOfOffer(line: Pick<StatementLineCard, "amount">, offer: LineOffer, answer: Answer): PayForLine[] {
  const form = OPERATION_FORMS[offer.operation]
  if (!form.settles) return []
  const lines = answer.documentIds
    ? linesFor(answer.documentIds.length ? "picked" : "oldest", { total: line.amount, picked: answer.documentIds, contractId: answer.contractId ?? null }, offer.invoices.map((one) => ({ documentId: one.documentId, contractId: one.contractId, date: one.document.date, left: one.left })))
    : offer.lines
  return lines.map((one) => ({ ...one, contractId: one.contractId ?? answer.contractId ?? null }))
}

export function useStatement(organization: string) {
  const problemText = useErpProblem()
  const [asked, setAsked] = useState("")
  const [data, setData] = useState<StatementData | null>(null)
  const [failed, setFailed] = useState("")
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [refused, setRefused] = useState<Record<string, string>>({})
  const [vatForAll, setVatForAll] = useState<VatForAll>(null)
  const [vatDue, setVatDue] = useState(false)
  const [busy, setBusy] = useState(false)
  /** «Записать» was pressed and something is not said. */
  const [missing, setMissing] = useState(false)
  const [written, setWritten] = useState(0)

  const read = useCallback(async (statement: string) => {
    const query = new URLSearchParams({ ...(organization ? { organization } : {}), ...(statement ? { statement } : {}) })
    return erpRequest<StatementData>(`/statements${query.size ? `?${query}` : ""}`)
  }, [organization])
  useEffect(() => {
    let live = true
    read(asked).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [asked, problemText, read])

  const answer = useCallback((id: string, change: Answer) => {
    setAnswers((before) => ({ ...before, [id]: { ...before[id], ...change } }))
    setRefused((before) => Object.fromEntries(Object.entries(before).filter(([key]) => key !== id)))
    setMissing(false)
  }, [])

  const lines = useMemo(() => (data?.lines ?? []).map((line): WorkLine => {
    const said = answers[line.id] ?? {}
    const offered = said.offer ?? line.offer
    const own = offered ? linesOfOffer(line, offered, said) : []
    const settles = offered ? Boolean(OPERATION_FORMS[offered.operation].settles) : false
    const ask: LineOffer["ask"] = !offered ? null : offered.ask === "who" ? "who" : offered.ask === "which" && !said.documentIds ? "which" : own.some((one) => !one.contractId) && offered.contracts.length ? "contract" : null
    return { ...line, answer: said, offered, lines: own, ask, needsVat: settles, vatKind: settles ? (vatForAll === "each" || !vatForAll ? said.vatKind ?? null : vatForAll) : null, refused: refused[line.id] ?? "" }
  }), [answers, data, refused, vatForAll])

  const waits = lines.filter((line) => line.state === "offer" || (line.state === "same" && line.answer.other))
  const ready = waits.filter((line) => !line.ask)
  const questions = waits.filter((line) => line.ask && !line.answer.later)
  const later = waits.filter((line) => line.ask && line.answer.later)
  const chosen = ready.filter((line) => !line.answer.off)
  const same = lines.filter((line) => line.state === "same" && !line.answer.other)
  const done = lines.filter((line) => line.state === "done")
  const noVat = chosen.filter((line) => line.needsVat && !line.vatKind)

  const again = useCallback(async () => { const next = await read(asked); setData(next); setFailed("") }, [asked, read])
  const guarded = useCallback(async (run: () => Promise<void>) => {
    setBusy(true)
    try { await run(); setFailed("") } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }, [problemText])

  /** «Кто заплатил?» is answered: the same line is offered for this counterparty. */
  const take = (id: string, offer: LineOffer) => setAnswers((before) => ({ ...before, [id]: { vatKind: before[id]?.vatKind, other: before[id]?.other, offer } }))
  const name = (id: string, party: string) => guarded(async () => take(id, (await erpRequest<{ offer: LineOffer }>(`/statements/lines/${encodeURIComponent(id)}?counterparty=${encodeURIComponent(party)}`)).offer))
  /** Nobody in the list is the one: a card is opened for the name, and the line is offered for it. */
  const add = (id: string, party: string) => guarded(async () => take(id, (await erpRequest<{ offer: LineOffer }>(`/statements/lines/${encodeURIComponent(id)}`, { method: "POST", body: { name: party } })).offer))
  const tie = (id: string, payment: string) => guarded(async () => { await erpRequest(`/statements/lines/${encodeURIComponent(id)}`, { method: "PATCH", body: { payment } }); await again() })
  const write = async () => {
    if (!chosen.length) return
    if (noVat.length) { setMissing(true); return }
    await guarded(async () => {
      const { results } = await erpRequest<{ results: LineResult[] }>("/statements/write", {
        method: "POST",
        body: { lines: chosen.map((line) => ({ lineId: line.id, operation: line.offered!.operation, counterpartyId: line.offered!.counterpartyId, otherBankAccountId: line.offered!.otherBankAccountId, vatKind: line.vatKind, vatDue, lines: line.lines })) },
      })
      setWritten(results.filter((one) => one.payment).length)
      setRefused(Object.fromEntries(results.flatMap((one) => (one.payment ? [] : [[one.lineId, problemText(new ErpError(one.code ?? "FAILED", 409))]]))))
      await again()
    })
  }
  const total = (some: readonly WorkLine[]) => some.reduce((all, line) => all + toUnits(line.amount, SCALE.money), 0n)
  return { data, failed, lines, ready, questions, later, chosen, same, done, noVat, busy, missing, written, vatForAll, setVatForAll: (kind: VatForAll) => { setVatForAll(kind); setMissing(false) }, vatDue, setVatDue, answer, name, add, tie, write, total, open: (id: string) => { setWritten(0); setAnswers({}); setRefused({}); if (id === asked) void again(); else setAsked(id) } }
}
export type StatementWork = ReturnType<typeof useStatement>

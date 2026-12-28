"use client"

/** «Закрытие месяца» as both looks have it (ERP card 044): the month that is asked for, and the closing, which goes in parts and is asked for until it is done. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { MONTH_CLOSE_PAGE, OUTPUT_COST_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { MonthOperation, OperationState } from "@/lib/erp/month-close"
import type { MonthClose, MonthProgress } from "@/lib/erp/month-close-store"

export interface MonthAnswer { now: string; legalEntities: { id: string; name: string }[]; mayClose: boolean; month: MonthClose | null }
/** The word under a month: the one under way only goes on, and before the first document there were no books. */
export type ShownState = OperationState | "goes" | "before"
export const shownState = (state: OperationState, month: string, now: string, begins: string | null): ShownState => (state !== "none" ? state : month >= now.slice(0, 7) ? "goes" : begins === null || month < begins ? "before" : state)

export type MonthWork = ReturnType<typeof useMonthClose>
export function useMonthClose(document?: string) {
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState<Record<string, string>>(() => {
    if (document) return { document }
    const said: Record<string, string> = {}
    for (const one of ["month", ORGANIZATION_PARAM]) { const value = query?.get(one); if (value) said[one] = value }
    return said
  })
  const [answer, setAnswer] = useState<MonthAnswer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number; month: string | null } | null>(null)
  const turn = useRef(0)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const words = new URLSearchParams(asked).toString()
  /** The latest question is the one that is answered; the promise is over when the page has it. */
  const read = useCallback(() => {
    const own = ++turn.current
    const mine = () => own === turn.current && live.current
    return erpRequest<MonthAnswer>(`/month${words ? `?${words}` : ""}`).then((next) => { if (mine()) setAnswer(next) }, (error) => { if (mine()) setFailed(problemText(error)) })
  }, [words, problemText])
  useEffect(() => { void read() }, [read])
  const choose = (next: { month?: string; organization?: string }) => {
    const month = answer?.month
    const to = { month: next.month ?? month?.month ?? "", [ORGANIZATION_PARAM]: next.organization ?? month?.legalEntityId ?? "" }
    window.history.replaceState(null, "", `${MONTH_CLOSE_PAGE}?${new URLSearchParams(to)}`)
    setFailed("")
    setAsked(to)
  }
  const send = async (body: { action: "close" | "cancel_month" } | { action: "run" | "cancel"; operation: MonthOperation }) => {
    const month = answer?.month
    if (!month || busy) return
    setBusy(true)
    setFailed("")
    try {
      // Part after part; whoever leaves the page stops after the part under way, and the button goes on from there.
      for (let over = false; !over && live.current;) {
        const part = await erpRequest<MonthProgress>("/month", { method: "POST", body: { ...body, legalEntityId: month.legalEntityId, month: month.month } })
        over = part.closed !== null
        if (live.current && !over) setProgress({ done: part.done, total: part.total, month: part.month ?? null })
      }
    } catch (error) {
      if (live.current) setFailed(problemText(error))
    }
    if (!live.current) return
    await read()
    if (live.current) { setBusy(false); setProgress(null) }
  }
  return {
    answer, failed, busy, progress, choose, read,
    close: () => void send({ action: "close" }), cancelMonth: () => void send({ action: "cancel_month" }), run: (operation: MonthOperation) => void send({ action: "run", operation }), cancel: (operation: MonthOperation) => void send({ action: "cancel", operation }),
  }
}
/** «Во что обошлось каждое изделие?» of the same month (card 047b). */
export const outputAddress = (month: Pick<MonthClose, "legalEntityId" | "month">) => `${OUTPUT_COST_PAGE}?${new URLSearchParams({ month: month.month, [ORGANIZATION_PARAM]: month.legalEntityId })}`
export const reportAddress = (month: Pick<MonthClose, "legalEntityId" | "month">) => `/api/v1/accounting/month/report?${new URLSearchParams({ [ORGANIZATION_PARAM]: month.legalEntityId, month: month.month })}`

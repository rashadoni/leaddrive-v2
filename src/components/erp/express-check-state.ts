"use client"

/** What the screen of «Экспресс-проверка» knows (ERP card 048): the last run of a month, asking again, what is not to be asked and whether the night asks. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { REPORTS_PAGE } from "@/components/erp/ledger-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import type { ExpressPage, ExpressSettings } from "@/lib/erp/express-check-store"
import type { ExpressKey } from "@/lib/erp/express-check"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"

export const EXPRESS_PAGE = `${REPORTS_PAGE}/express`
export interface ExpressAnswer { now: string; legalEntities: { id: string; name: string }[]; mayRun: boolean; mayNight: boolean; express: ExpressPage | null }

export type ExpressWork = ReturnType<typeof useExpressCheck>
export function useExpressCheck() {
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState(() => new URLSearchParams([ORGANIZATION_PARAM, "month"].flatMap((one) => { const value = query?.get(one); return value ? [[one, value]] : [] })).toString())
  const [answer, setAnswer] = useState<ExpressAnswer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState<"" | "run" | "settings">("")
  const turn = useRef(0)
  useEffect(() => {
    const own = ++turn.current
    erpRequest<ExpressAnswer>(`/reports/express${asked ? `?${asked}` : ""}`).then((next) => { if (own === turn.current) { setAnswer(next); setFailed("") } }, (error) => { if (own === turn.current) setFailed(problemText(error)) })
    return () => { turn.current += 1 }
  }, [asked, problemText])
  const express = answer?.express ?? null
  const choose = (next: { month?: string; organization?: string }) => {
    if (!express) return
    const words = new URLSearchParams({ month: next.month ?? express.month, [ORGANIZATION_PARAM]: next.organization ?? express.legalEntityId }).toString()
    window.history.replaceState(null, "", `${EXPRESS_PAGE}?${words}`)
    setAsked(words)
  }
  const run = useCallback(async () => {
    if (!express || busy) return
    const own = ++turn.current
    setBusy("run"); setFailed("")
    try {
      const { express: next } = await erpRequest<{ express: ExpressPage }>("/reports/express", { method: "POST", body: { legalEntityId: express.legalEntityId, month: express.month } })
      // Another month was chosen meanwhile: this answer is of the one that was asked.
      if (own === turn.current) setAnswer((before) => before && { ...before, express: next })
    } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }, [busy, express, problemText])
  const keep = async (settings: { skipped?: readonly ExpressKey[]; nightly?: boolean }) => {
    if (busy) return
    setBusy("settings"); setFailed("")
    try {
      const { settings: next } = await erpRequest<{ settings: ExpressSettings }>("/reports/express", { method: "PUT", body: settings })
      setAnswer((before) => before && { ...before, express: before.express && { ...before.express, settings: next, missed: next.nightly && before.express.missed } })
    } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }
  return { answer, express, failed, busy, choose, run, keep }
}

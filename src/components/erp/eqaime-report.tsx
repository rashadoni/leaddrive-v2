"use client"

/**
 * «Наличие e-qaimə» (ERP card 019; rules E-03, E-04): the accountant's list of posted documents without the number of the
 * e-qaimə, with its term and the count of the late ones. It opens formed, for the whole time: it is what is left to do.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, FileWarning } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import type { MissingEqaimeList } from "@/lib/erp/eqaime-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { eqaimeSheet, type Words } from "@/lib/erp/report-sheet"

export function EqaimeReportPage({ filter }: { filter?: ReactNode }) {
  const t = useTranslations("erpReports")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [formed, setFormed] = useState<{ query: string; from: string; to: string; list: MissingEqaimeList } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    if (organization) params.set(ORGANIZATION_PARAM, organization)
    return params.toString()
  }, [from, organization, to])
  const presses = useRef(0)
  const form = useCallback(async () => {
    const press = ++presses.current
    setBusy(true)
    try {
      const { list } = await erpRequest<{ list: MissingEqaimeList }>(`/eqaime${query ? `?${query}` : ""}`)
      if (press !== presses.current) return
      setFormed({ query, from, to, list })
      setFailed("")
    } catch (error) {
      if (press === presses.current) setFailed(problemText(error))
    } finally {
      if (press === presses.current) setBusy(false)
    }
  }, [from, problemText, query, to])
  /** Opened by a link it is formed at once; after that the button forms it, as in every report. */
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    void form()
  }, [form])

  return (
    <ReportFrame
      title={t("names.eqaime")} back={{ href: "/accounting", label: t("accountingPanel") }}
      period={(
        <>
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("period")}>
            <ReportDay id="report-from" label={t("period")} value={from} onChange={setFrom} />
            <ReportDay id="report-to" label="–" value={to} onChange={setTo} />
          </span>
          {filter}
        </>
      )}
      sheet={formed ? eqaimeSheet(formed.list, { from: formed.from, to: formed.to }, "", t as unknown as Words) : null}
      stale={formed !== null && formed.query !== query} busy={busy} failed={failed} onForm={() => void form()}
      fileHref={formed ? `/api/v1/accounting/eqaime/export${formed.query ? `?${formed.query}` : ""}` : null}
      above={formed && (formed.list.late > 0 || formed.list.more) ? (
        <div className="space-y-1 rounded-lg border border-amber-600/30 bg-amber-600/5 px-3 py-2 text-sm">
          {formed.list.late > 0 && <p className="font-medium text-amber-900 dark:text-amber-200" data-testid="eqaime-late">{t("eqaime.lateCount", { count: formed.list.late })}</p>}
          {formed.list.more && <p data-testid="eqaime-more">{t("eqaime.more", { shown: formed.list.documents.length, all: formed.list.count })}</p>}
        </div>
      ) : undefined}
    />
  )
}

/** The accountant's counter on the panel of «Бухгалтерия»: how many e-qaimə are late; none — nothing is said. */
export function LateEqaime() {
  const t = useTranslations("erpReports")
  const [late, setLate] = useState(0)
  useEffect(() => {
    let live = true
    erpRequest<{ late: number }>("/eqaime?count=1").then((answer) => { if (live) setLate(answer.late) }).catch(() => {})
    return () => { live = false }
  }, [])
  if (!late) return null
  return (
    <Link href="/accounting/eqaime" className="flex items-center gap-3 rounded-xl border border-amber-600/30 bg-amber-600/5 px-4 py-3 text-sm font-medium hover:bg-amber-600/10" data-testid="panel-late-eqaime">
      <FileWarning className="size-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden /> <span className="flex-1">{t("eqaime.lateCount", { count: late })}</span> <ArrowRight className="size-4" aria-hidden />
    </Link>
  )
}

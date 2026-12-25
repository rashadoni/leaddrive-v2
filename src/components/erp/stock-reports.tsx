"use client"

/**
 * The reports of «Склад → Отчеты» (ERP cards 019, 028): «Остатки товаров» on a date (rule B-802), «Ведомость по товарам на
 * складах» for a period with the documents behind it (B-803), «Движение товаров» in sums (B-804), «Контроль отрицательных
 * остатков» (B-805, B-806), «Сверка остатков оперативного учета и себестоимости» (B-807).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { X } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { stockSheet, type StockReportData, type Words } from "@/lib/erp/report-sheet"
import { onDate, type ReportPeriod, type StockReport } from "@/lib/erp/stock-reports"

interface Named { id: string; name: string }

/** «Номенклатура» of the choice: found by a part of its name. */
function ItemChoice({ chosen, onChoose }: { chosen: Named | null; onChoose: (item: Named | null) => void }) {
  const t = useTranslations("erpReports")
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<Named[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        setFound((await warehouseRequest<{ items: Named[] }>(`/nomenclature?search=${encodeURIComponent(text.trim())}`)).items.slice(0, 20))
      } catch {
        setFound([])
      }
    }, 250)
  }
  if (chosen) {
    return (
      <span className="inline-flex h-9 items-center gap-2 text-sm">
        <span className="font-medium">{t("settings.item")}</span>
        <span data-testid="report-item-chosen">{chosen.name}</span>
        <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => onChoose(null)} title={t("settings.clearItem")} data-testid="report-item-clear">
          <X className="size-4" aria-hidden /><span className="sr-only">{t("settings.clearItem")}</span>
        </Button>
      </span>
    )
  }
  return (
    <div className="relative">
      <label className="inline-flex items-center gap-2 text-sm font-medium">
        {t("settings.item")}
        <Input value={query} onChange={(event) => search(event.target.value)} placeholder={t("settings.allItems")} className="h-9 w-56" data-testid="report-item" autoComplete="off" />
      </label>
      {found && (
        <ul className="absolute right-0 z-20 mt-1 max-h-64 w-72 overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="report-items">
          {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("settings.nothingFound")}</li>}
          {found.map((item) => (
            <li key={item.id}>
              <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => { onChoose({ id: item.id, name: item.name }); setQuery(""); setFound(null) }}>{item.name}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function StockReportPage({ report, filter, looks }: {
  report: StockReport
  /** «Простой / Таблица» of a report that has both. */
  looks?: ReactNode
  /** «Организация:» (rule A-04): the page puts `LegalEntityFilter` here; the report reads what it chose. */
  filter?: ReactNode
}) {
  const t = useTranslations("erpReports")
  const locale = useLocale()
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [period, setPeriod] = useState<ReportPeriod | null>(null)
  const [warehouses, setWarehouses] = useState<Named[]>([])
  const [warehouse, setWarehouse] = useState("")
  const [item, setItem] = useState<Named | null>(null)
  const [account, setAccount] = useState("")
  const [detail, setDetail] = useState(true)
  const [differing, setDiffering] = useState(true)
  const [formed, setFormed] = useState<{ query: string; data: StockReportData } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")

  useEffect(() => {
    let live = true
    warehouseRequest<{ period: ReportPeriod }>(`/reports/${report}`)
      .then((answer) => { if (live) setPeriod((before) => before ?? answer.period) })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    warehouseRequest<{ warehouses: Named[] }>("/warehouses")
      .then((answer) => { if (live) setWarehouses(answer.warehouses) })
      .catch(() => {})
    return () => { live = false }
  }, [problemText, report])

  const query = useMemo(() => {
    const params = new URLSearchParams()
    if (onDate(report)) params.set("date", period?.to ?? "")
    else {
      params.set("from", period?.from ?? "")
      params.set("to", period?.to ?? "")
    }
    if (organization) params.set(ORGANIZATION_PARAM, organization)
    if (warehouse) params.set("warehouse", warehouse)
    if (item) params.set("item", item.id)
    if (account) params.set("account", account)
    if (report === "turnover" && detail) params.set("detail", "1")
    if (report === "check" && differing) params.set("differing", "1")
    return params.toString()
  }, [account, detail, differing, item, organization, period, report, warehouse])
  /** The answer of an earlier press does not take the place of a later one. */
  const presses = useRef(0)
  const form = useCallback(async () => {
    const press = ++presses.current
    setBusy(true)
    try {
      const answer = await warehouseRequest<{ report: StockReportData }>(`/reports/${report}?${query}`)
      if (press !== presses.current) return
      setFormed({ query, data: answer.report })
      setFailed("")
    } catch (error) {
      if (press === presses.current) setFailed(problemText(error))
    } finally {
      if (press === presses.current) setBusy(false)
    }
  }, [problemText, query, report])

  const sheet = formed ? stockSheet(formed.data, t as unknown as Words, locale) : null
  const day = (patch: Partial<ReportPeriod>) => setPeriod((before) => ({ from: null, to: "", ...before, ...patch }))
  return (
    <ReportFrame
      title={t(`names.${report}`)} back={{ href: "/warehouse", label: t("panel") }} looks={looks}
      period={(
        <>
          {onDate(report) ? <ReportDay id="report-date" label={t("onDate")} value={period?.to ?? ""} onChange={(to) => day({ to })} /> : (
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("period")}>
              <ReportDay id="report-from" label={t("period")} value={period?.from ?? ""} onChange={(from) => day({ from })} />
              <ReportDay id="report-to" label="–" value={period?.to ?? ""} onChange={(to) => day({ to })} />
            </span>
          )}
          {filter}
        </>
      )}
      settings={(
        <>
          {(report === "movement" || report === "negative") && (
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              {t("settings.account")}
              <Input value={account} onChange={(event) => setAccount(event.target.value.trim())} placeholder={t("settings.allAccounts")} maxLength={12} className="h-9 w-44 tabular-nums" data-testid="report-account" autoComplete="off" />
            </label>
          )}
          {report !== "check" && <label className="inline-flex items-center gap-2 text-sm font-medium">
            {t("settings.warehouse")}
            <select value={warehouse} onChange={(event) => setWarehouse(event.target.value)} data-testid="report-warehouse"
              className="h-9 min-w-44 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20">
              <option value="">{t("settings.allWarehouses")}</option>
              {warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
            </select>
          </label>}
          <ItemChoice chosen={item} onChoose={setItem} />
          {report === "turnover" && (
            <label className="inline-flex h-9 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={detail} onChange={(event) => setDetail(event.target.checked)} className="size-4" data-testid="report-detail" /> {t("settings.detail")}
            </label>
          )}
          {report === "check" && (
            <label className="inline-flex h-9 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={differing} onChange={(event) => setDiffering(event.target.checked)} className="size-4" data-testid="report-differing" /> {t("settings.differing")}
            </label>
          )}
        </>
      )}
      sheet={sheet} stale={formed !== null && formed.query !== query} busy={busy} failed={failed} onForm={() => void form()}
      fileHref={formed ? `/api/v1/warehouse/reports/${report}/export?${formed.query}` : null}
    />
  )
}

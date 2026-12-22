"use client"

/** «Налоги и отчёты» (ERP card 010): two pages, each with a history of its own. */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useMonthName } from "@/components/erp/month-field"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsHistory } from "@/components/erp/settings-history"
import { Button } from "@/components/ui/button"
import { latest, TAX_SYSTEMS, type Month, type TaxSystemRecord, type VatRecord } from "@/lib/erp/accounting-settings"
import { cn } from "@/lib/utils"

type Page = "tax_system" | "vat"
interface TaxData { taxSystem: { records: TaxSystemRecord[]; seen: string }; vat: { records: VatRecord[]; seen: string }; mayWrite: boolean }

export function TaxSettings({ organization }: { organization: { id: string; name: string } }) {
  const t = useTranslations("erpSettings")
  const problem = useErpProblem()
  const monthName = useMonthName()
  const [data, setData] = useState<TaxData | null>(null)
  const [page, setPage] = useState<Page>("tax_system")
  const [history, setHistory] = useState(false)
  const [failed, setFailed] = useState("")
  const url = `/legal-entities/${encodeURIComponent(organization.id)}/taxes`
  const load = useCallback(async () => {
    try {
      setData(await erpRequest<TaxData>(url))
      setFailed("")
    } catch (error) {
      setFailed(problem(error))
    }
  }, [url, problem])
  useEffect(() => { void load() }, [load])

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
        {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
      </div>
    )
  }
  if (!data) return <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />

  const taxSystem = latest(data.taxSystem.records)
  const vat = latest(data.vat.records)
  /** A record from a new month carries the values the page shows: in the first version there is one of each. */
  const create = async (validFrom: Month) => {
    const values = page === "vat" ? { vatExempt: vat.vatExempt, advanceInvoices: vat.advanceInvoices } : { taxSystem: taxSystem.taxSystem }
    const written = await erpRequest<Omit<TaxData, "mayWrite">>(url, { method: "POST", body: { page, ...values, validFrom, seen: (page === "vat" ? data.vat : data.taxSystem).seen, isNew: true } })
    setData({ ...written, mayWrite: data.mayWrite })
    toast.success(t("written", { month: monthName(validFrom) }))
  }
  const fields = page === "vat" ? <VatPage value={vat} /> : <TaxSystemPage value={taxSystem} />
  const common = { organization: organization.name, mayWrite: data.mayWrite, onCreate: create, onClose: () => setHistory(false), children: fields }
  return (
    <div className="grid max-w-5xl gap-4 md:grid-cols-[14rem_1fr]">
      <nav aria-label={t("taxes.title")} className="flex gap-1 md:flex-col">
        {(["tax_system", "vat"] as const).map((id) => (
          <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)} data-testid={`erp-tax-page-${id}`}
            className={cn("rounded-lg px-3 py-2 text-left text-sm font-medium", page === id ? "bg-muted" : "text-muted-foreground hover:text-foreground")}>
            {t(`taxes.${id}.name` as never)}
          </button>
        ))}
      </nav>
      <section className="space-y-4 rounded-xl border bg-card p-4 md:p-5" aria-labelledby="erp-tax-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="erp-tax-heading" className="font-semibold">{t(`taxes.${page}.heading` as never)}</h2>
          <button type="button" className="text-sm font-medium underline underline-offset-4" onClick={() => setHistory(true)}>{t("history")}</button>
        </div>
        {fields}
      </section>
      {history && (page === "vat" ? (
        <SettingsHistory {...common} title={t("taxes.vat.heading")} records={data.vat.records} columns={[
          { name: t("taxes.vat.exempt"), value: (record: VatRecord) => (record.vatExempt ? "✓" : "—") },
          { name: t("taxes.vat.advance"), value: () => t("taxes.vat.always") },
        ]} />
      ) : (
        <SettingsHistory {...common} title={t("taxes.tax_system.historyTitle")} records={data.taxSystem.records} columns={[
          { name: t("taxes.tax_system.heading"), value: (record: TaxSystemRecord) => t(`taxes.tax_system.${record.taxSystem}` as never) },
        ]} />
      ))}
    </div>
  )
}

const NotYet = ({ children }: { children: ReactNode }) => <span className="ml-2 text-muted-foreground">— {children}</span>

function TaxSystemPage({ value }: { value: TaxSystemRecord }) {
  const t = useTranslations("erpSettings")
  return (
    <fieldset className="space-y-2" data-testid="erp-tax-system">
      <legend className="sr-only">{t("taxes.tax_system.heading")}</legend>
      {TAX_SYSTEMS.map((system) => (
        <label key={system} className="flex items-start gap-2.5 text-sm">
          {/* One of them works in the first version: there is nothing to change to. */}
          <input type="radio" value={system} checked={value.taxSystem === system} readOnly disabled={system !== "general"} className="mt-0.5 size-4 shrink-0" />
          <span>{t(`taxes.tax_system.${system}` as never)}{system !== "general" && <NotYet>{t("notYet")}</NotYet>}</span>
        </label>
      ))}
    </fieldset>
  )
}

function VatPage({ value }: { value: VatRecord }) {
  const t = useTranslations("erpSettings")
  return (
    <div className="space-y-4 text-sm" data-testid="erp-vat">
      <label className="flex items-start gap-2.5">
        <input type="checkbox" checked={value.vatExempt} readOnly disabled className="mt-0.5 size-4 shrink-0" />
        <span>{t("taxes.vat.exempt")}<NotYet>{t("notYet")}</NotYet></span>
      </label>
      <label className="block space-y-1.5">
        <span className="block font-medium">{t("taxes.vat.advance")}</span>
        <select value={value.advanceInvoices} onChange={() => {}} className="h-10 w-full max-w-xl rounded-lg border border-input bg-card px-3 text-sm">
          <option value="always">{t("taxes.vat.always")}</option>
        </select>
      </label>
    </div>
  )
}

"use client"

/** «Налоги и отчёты» (ERP card 010): two pages, each with a history of its own. «Sadə» is one page of questions: whether VAT is paid, and what is said of the profit tax. */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { MonthField, useMonthInside, useMonthName } from "@/components/erp/month-field"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsHistory } from "@/components/erp/settings-history"
import { BLOCK, Picture, Tag, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { SettingsState } from "@/lib/erp/settings-menu"
import { latest, TAX_SYSTEMS, type Month, type TaxSystemRecord, type VatRecord } from "@/lib/erp/accounting-settings"
import { cn } from "@/lib/utils"

type Page = "tax_system" | "vat"
/** What the program offers a change from: the beginning of the year (rule A-13). */
const THIS_JANUARY = `${new Date().getUTCFullYear()}-01`
interface TaxData { taxSystem: { records: TaxSystemRecord[]; seen: string }; vat: { records: VatRecord[]; seen: string }; mayWrite: boolean }

export function TaxSettings({ organization }: { organization: { id: string; name: string } }) {
  const t = useTranslations("erpSettings")
  const problem = useErpProblem()
  const monthName = useMonthName()
  const [data, setData] = useState<TaxData | null>(null)
  const [page, setPage] = useState<Page>("tax_system")
  const [history, setHistory] = useState(false)
  const [failed, setFailed] = useState("")
  /** Whether the company pays VAT, as it is chosen and not applied yet; of the history — in the record being added there. */
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [inHistory, setInHistory] = useState<boolean | null>(null)
  const [month, setMonth] = useState<Month>(THIS_JANUARY)
  const [busy, setBusy] = useState(false)
  const [look] = useLook()
  /** Per cent of the profit tax, as «Mənfəət və vergi» counts it; null — it is not counted here, undefined — not known yet. */
  const [rate, setRate] = useState<string | null | undefined>(undefined)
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
  useEffect(() => {
    if (look !== "simple") return
    let live = true
    erpRequest<{ state: SettingsState }>(`/settings?organization=${encodeURIComponent(organization.id)}`).then(({ state }) => { if (live) setRate(state.taxes.profitRate) }).catch(() => {})
    return () => { live = false }
  }, [look, organization.id])

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
        {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
      </div>
    )
  }
  if (!data || !look) return <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />

  // One page of questions: what is asked and written there is the VAT.
  const simple = look === "simple", shown: Page = simple ? "vat" : page
  const taxSystem = latest(data.taxSystem.records)
  const vat = latest(data.vat.records)
  /** A record from a new month carries the values the page shows. */
  const write = async (validFrom: Month, isNew: boolean, vatExempt = inHistory ?? vat.vatExempt) => {
    const page = shown
    const values = page === "vat" ? { vatExempt, advanceInvoices: vat.advanceInvoices } : { taxSystem: taxSystem.taxSystem }
    const written = await erpRequest<Omit<TaxData, "mayWrite">>(url, { method: "POST", body: { page, ...values, validFrom, seen: (page === "vat" ? data.vat : data.taxSystem).seen, isNew } })
    setData({ ...written, mayWrite: data.mayWrite })
    setChosen(null)
    setInHistory(null)
    toast.success(t("written", { month: monthName(validFrom) }))
  }
  const apply = async () => {
    setBusy(true)
    try {
      await write(month, false, chosen ?? vat.vatExempt)
    } catch (error) {
      toast.error(problem(error))
      if (error instanceof ErpError && error.code === "SETTINGS_STALE") await load()
    } finally {
      setBusy(false)
    }
  }
  const asks = chosen !== null && chosen !== vat.vatExempt
  const from = asks && (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-orange-50 p-4 text-sm dark:bg-orange-950/40" data-testid="erp-vat-apply">
      <span className="font-semibold">{t("taxes.vat.from")}</span>
      <MonthField value={month} onChange={setMonth} label={t("applyFrom")} testId="erp-vat-month" disabled={busy} />
      <Button size="sm" className="min-h-10" onClick={() => void apply()} disabled={busy} data-testid="erp-vat-ok">{busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t("save")}</Button>
      <Button size="sm" variant="ghost" className="min-h-10" disabled={busy} onClick={() => setChosen(null)}>{t("cancel")}</Button>
      <span className="basis-full leading-snug text-muted-foreground">{t("taxes.vat.fromText")}</span>
      {month < vat.validFrom && <span className="basis-full leading-snug text-muted-foreground">{t("laterRecord", { month: monthName(vat.validFrom) })}</span>}
    </div>
  )
  const fields = shown === "vat" ? <VatPage value={vat} exempt={chosen ?? vat.vatExempt} disabled={!data.mayWrite || busy} onChoose={setChosen} from={from} /> : <TaxSystemPage value={taxSystem} />
  const common = {
    organization: organization.name, mayWrite: data.mayWrite, onCreate: (validFrom: Month) => write(validFrom, true), onClose: () => { setHistory(false); setInHistory(null) },
    children: shown === "vat" ? <VatPage value={vat} exempt={inHistory ?? vat.vatExempt} disabled={false} onChoose={setInHistory} /> : fields,
  }
  const past = history && (shown === "vat" ? (
        <SettingsHistory {...common} title={t("taxes.vat.heading")} records={data.vat.records} columns={[
          { name: t("taxes.vat.exempt"), value: (record: VatRecord) => (record.vatExempt ? "✓" : "—") },
          { name: t("taxes.vat.advance"), value: () => t("taxes.vat.always") },
        ]} />
      ) : (
        <SettingsHistory {...common} title={t("taxes.tax_system.historyTitle")} records={data.taxSystem.records} columns={[
          { name: t("taxes.tax_system.heading"), value: (record: TaxSystemRecord) => t(`taxes.tax_system.${record.taxSystem}` as never) },
        ]} />
      ))
  if (simple) return (
    <div className="space-y-4">
      <TaxQuestions vat={vat} records={data.vat.records} exempt={chosen ?? vat.vatExempt} disabled={!data.mayWrite || busy} onChoose={setChosen} from={from} rate={rate} organization={organization.id} onHistory={() => setHistory(true)} />
      {!data.mayWrite && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}
      {past}
    </div>
  )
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
        {!data.mayWrite && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}
      </section>
      {past}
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

/** «Sadə»: whether VAT is paid, and since when; what the program does of itself; the profit tax, which is counted on a page of its own. */
function TaxQuestions({ vat, records, exempt, disabled, onChoose, from, rate, organization, onHistory }: {
  vat: VatRecord; records: readonly VatRecord[]; exempt: boolean; disabled: boolean; onChoose: (exempt: boolean) => void; from: ReactNode; rate: string | null | undefined; organization: string; onHistory: () => void
}) {
  const t = useTranslations("erpWork.settings.taxes")
  const form = useTranslations("erpSettings")
  const month = useMonthInside()
  return (
    <div className="@container"><div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <section className={cn(BLOCK, "space-y-4")} data-testid="erp-vat">
        <h2 className="text-xl font-extrabold leading-tight">{form("taxes.vat.question")}</h2>
        <div role="radiogroup" aria-label={form("taxes.vat.question")} className="grid gap-3 @[34rem]:grid-cols-2">
          {([false, true] as const).map((free) => (
            <button key={String(free)} type="button" role="radio" aria-checked={exempt === free} disabled={disabled} onClick={() => onChoose(free)} data-testid={`erp-vat-${free ? "exempt" : "payer"}`}
              className={cn("flex flex-col items-start gap-3 rounded-2xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", exempt === free ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 enabled:hover:border-border enabled:hover:bg-card")}>
              <span className="flex w-full items-start justify-between gap-2"><Picture name={free ? "price" : "vat"} />{vat.vatExempt === free && <Tag tone="good">{t("now")}</Tag>}</span>
              <span><b className="block text-lg font-bold leading-snug">{form(free ? "taxes.vat.free" : "taxes.vat.payer")}</b><span className="mt-1 block leading-snug text-muted-foreground">{form(free ? "taxes.vat.freeText" : "taxes.vat.payerText")}</span></span>
            </button>
          ))}
        </div>
        {from}
        {!exempt && <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3.5"><Picture name="in" from="accounting" size="sm" /><p className="min-w-0 text-sm leading-snug">{t("advance")}</p></div>}
      </section>
      <div className="space-y-4">
        <section className={cn(BLOCK, "space-y-3")} data-testid="tax-profit">
          <div className="flex items-center gap-3"><Picture name="profit" from="accounting" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("profit")}</h2>{rate !== undefined && <p className="text-muted-foreground" data-testid="tax-profit-now">{rate ? t("profitOn", { rate }) : t("profitOff")}</p>}</div></div>
          <Button asChild variant="outline" className="min-h-11 w-full"><Link href={`/accounting/profit?organization=${encodeURIComponent(organization)}`}>{t("toProfit")}</Link></Button>
        </section>
        <section className={BLOCK} data-testid="tax-before">
          <h2 className="mb-2 text-lg font-bold leading-tight">{t("before")}</h2>
          <ul className="divide-y">{records.slice(0, 4).map((record) => <li key={record.validFrom} className="py-2.5 leading-snug"><b className="block first-letter:uppercase">{t("since", { month: month(record.validFrom) })}</b><span className="block text-sm text-muted-foreground">{form(record.vatExempt ? "taxes.vat.free" : "taxes.vat.payer")}</span></li>)}</ul>
          <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={onHistory} data-testid="tax-history">{form("history")}</Button>
        </section>
      </div>
    </div></div>
  )
}

/** «Təşkilat ƏDV ödəməkdən azaddır» in two answers, each with what follows from it (rules A-12, A-13). */
function VatPage({ value, exempt, disabled, onChoose, from }: { value: VatRecord; exempt: boolean; disabled: boolean; onChoose: (exempt: boolean) => void; /** The month it applies from, asked once the answer is another one. */ from?: ReactNode }) {
  const t = useTranslations("erpSettings")
  return (
    <div className="space-y-5 text-sm" data-testid="erp-vat">
      <div role="radiogroup" aria-label={t("taxes.vat.question")} className="grid gap-3 sm:grid-cols-2">
        {([false, true] as const).map((free) => (
          <button key={String(free)} type="button" role="radio" aria-checked={exempt === free} disabled={disabled} onClick={() => onChoose(free)} data-testid={`erp-vat-${free ? "exempt" : "payer"}`}
            className={cn("flex flex-col items-start rounded-2xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", exempt === free ? "border-orange-600 bg-orange-50 dark:bg-orange-950/40" : "border-transparent bg-muted/60 enabled:hover:bg-muted")}>
            <span className="block text-base font-bold leading-snug">{t(free ? "taxes.vat.free" : "taxes.vat.payer")}</span>
            <span className="mt-1 block leading-snug text-muted-foreground">{t(free ? "taxes.vat.freeText" : "taxes.vat.payerText")}</span>
          </button>
        ))}
      </div>
      {from}
      <label className="block space-y-1.5">
        <span className="block font-medium">{t("taxes.vat.advance")}</span>
        <select value={value.advanceInvoices} onChange={() => {}} className="h-10 w-full max-w-xl rounded-lg border border-input bg-card px-3 text-sm">
          <option value="always">{t("taxes.vat.always")}</option>
        </select>
      </label>
    </div>
  )
}

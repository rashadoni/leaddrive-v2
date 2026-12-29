"use client"

/**
 * «Учётная политика» (ERP card 010): one page per organization; a change is written only together with the month it applies from. «Sadə» asks the questions behind the fields and draws
 * what an answer does to a sale of 118; «Cədvəl» is the form with every field of the program the accountant knows.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { Cost } from "@/components/erp/accounting-panel"
import { MonthField, useMonthInside, useMonthName } from "@/components/erp/month-field"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { SettingsHistory } from "@/components/erp/settings-history"
import { BLOCK, Picture, Tag, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SearchableSelect } from "@/components/ui/searchable-select"
import {
  latest, needsMonth, STOCK_VALUATIONS, WORKING_VALUATION, type Month, type PolicyFields, type PolicyRecord,
  type VatRecord,
} from "@/lib/erp/accounting-settings"
import { cn } from "@/lib/utils"

interface Account { code: string; name: string }
interface PolicyData { policy: { records: PolicyRecord[]; seen: string }; mayWrite: boolean }
interface Written { policy: PolicyData["policy"]; repost: { from: Month; to: Month } | null }

const fieldsOf = ({ stockValuation, costAccount, vatWholesale, vatRetail, vatAccount }: PolicyFields): PolicyFields => ({ stockValuation, costAccount, vatWholesale, vatRetail, vatAccount })
const ROW = "grid gap-2 p-4 md:grid-cols-[20rem_1fr] md:gap-6 md:p-5"

export function AccountingPolicy({ organization, onEditing }: { organization: { id: string; name: string }; onEditing: (editing: boolean) => void }) {
  const t = useTranslations("erpSettings")
  const problem = useErpProblem()
  const monthName = useMonthName()
  const [data, setData] = useState<PolicyData | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [form, setForm] = useState<PolicyFields | null>(null)
  const [month, setMonth] = useState<Month>("")
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [repost, setRepost] = useState<Written["repost"]>(null)
  /** The values of a record being added in the history; null — the history is closed. */
  const [draft, setDraft] = useState<PolicyFields | null>(null)
  const [look] = useLook()
  /** Whether it pays VAT at all: a company that does not has nothing to take out of its income. */
  const [exempt, setExempt] = useState(false)

  const show = useCallback((policy: PolicyData["policy"]) => {
    setData((now) => ({ mayWrite: now?.mayWrite ?? false, policy }))
    setForm(fieldsOf(latest(policy.records)))
    setMonth(latest(policy.records).validFrom)
  }, [])
  const load = useCallback(async () => {
    try {
      const read = await erpRequest<PolicyData>(`/legal-entities/${encodeURIComponent(organization.id)}/policy`)
      const chart = await erpRequest<{ accounts: Account[] }>("/accounts")
      setAccounts(chart.accounts)
      setData(read)
      show(read.policy)
      setFailed("")
    } catch (error) {
      setFailed(problem(error))
    }
  }, [organization.id, problem, show])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (look !== "simple") return
    let live = true
    erpRequest<{ vat: { records: VatRecord[] } }>(`/legal-entities/${encodeURIComponent(organization.id)}/taxes`).then(({ vat }) => { if (live) setExempt(latest(vat.records).vatExempt) }).catch(() => {})
    return () => { live = false }
  }, [look, organization.id])

  const saved = data ? latest(data.policy.records) : null
  const changed = Boolean(saved && form && JSON.stringify(fieldsOf(saved)) !== JSON.stringify(form))
  const bar = Boolean(saved && form && needsMonth(saved, form))
  useEffect(() => { onEditing(changed) }, [changed, onEditing])
  const guard = useLeaveGuard(changed)

  const write = async (fields: PolicyFields, validFrom: Month, isNew: boolean) => {
    const written = await erpRequest<Written>(`/legal-entities/${encodeURIComponent(organization.id)}/policy`, { method: "POST", body: { ...fields, validFrom, seen: data!.policy.seen, isNew } })
    show(written.policy)
    if (written.repost) setRepost(written.repost)
    else toast.success(t("written", { month: monthName(validFrom) }))
  }
  const apply = async () => {
    if (!form) return
    setBusy(true)
    try {
      await write(form, month, false)
    } catch (error) {
      toast.error(problem(error))
      if (error instanceof ErpError && error.code === "SETTINGS_STALE") await load()
    } finally {
      setBusy(false)
    }
  }

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
        {failed}<Button variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button>
      </div>
    )
  }
  if (!data || !form || !saved || !look) return <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />
  const simple = look === "simple"
  return (
    <div className={cn("space-y-4", !simple && "max-w-4xl")}>
      {bar ? (
        <div className={cn("flex flex-wrap items-center gap-3 p-3 text-sm", simple ? "sticky top-2 z-10 rounded-2xl border border-primary/40 bg-orange-50 p-4 shadow-sm dark:bg-orange-950" : "rounded-xl border border-rose-300 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/40")} data-testid="erp-apply-from">
          <span className="font-semibold">{t(simple ? "taxes.vat.from" : "applyFrom")}</span>
          <MonthField value={month} onChange={setMonth} label={t("applyFrom")} testId="erp-apply-month" disabled={busy} />
          <Button size="sm" onClick={() => void apply()} disabled={busy}>{busy && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}{t(simple ? "save" : "ok")}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setForm(fieldsOf(saved)); setMonth(saved.validFrom) }}>{t("cancel")}</Button>
          {month < saved.validFrom && <span className="basis-full text-muted-foreground">{t("laterRecord", { month: monthName(saved.validFrom) })}</span>}
        </div>
      ) : !changed && !simple && (
        <button type="button" className="text-sm font-medium underline underline-offset-4" onClick={() => setDraft(fieldsOf(saved))}>{t("history")}</button>
      )}

      {simple
        ? <PolicyQuestions value={form} accounts={accounts} exempt={exempt} disabled={!data.mayWrite || busy} onChange={setForm} records={data.policy.records} onHistory={() => setDraft(fieldsOf(saved))} taxes={`/accounting/settings/taxes?organization=${encodeURIComponent(organization.id)}`} />
        : <><PolicyForm idPrefix="erp-policy" value={form} accounts={accounts} disabled={!data.mayWrite || busy} onChange={setForm} retailAlone={changed && !bar} />
          <p className="text-sm leading-6 text-muted-foreground">
            {t("policy.note")} <Link href={`/accounting/settings/taxes?organization=${encodeURIComponent(organization.id)}`} className="font-medium text-foreground underline underline-offset-4">{t("taxes.title")}</Link>
          </p></>}
      {!data.mayWrite && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}

      {draft && (
        <SettingsHistory title={t("policy.title")} organization={organization.name} records={data.policy.records} mayWrite={data.mayWrite}
          columns={[
            { name: t("policy.valuation"), value: (record: PolicyRecord) => t(`policy.valuations.${record.stockValuation}` as never) },
            { name: t("policy.costAccount"), value: (record: PolicyRecord) => record.costAccount },
          ]}
          onStart={() => setDraft(fieldsOf(saved))} onCreate={(from) => write(draft, from, true)} onClose={() => setDraft(null)}>
          <PolicyForm idPrefix="erp-new-policy" value={draft} accounts={accounts} disabled={false} onChange={setDraft} />
        </SettingsHistory>
      )}
      <Dialog open={repost !== null} onOpenChange={(open) => { if (!open) setRepost(null) }}>
        <DialogHeader><DialogTitle>{t("repost.title")}</DialogTitle></DialogHeader>
        <DialogContent>
          <p className="text-sm leading-6" data-testid="erp-repost">
            {repost && t("repost.text", { organization: organization.name, from: monthName(repost.from), to: monthName(repost.to) })}
          </p>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{t("repost.note")}</p>
        </DialogContent>
        <DialogFooter><Button onClick={() => setRepost(null)}>{t("ok")}</Button></DialogFooter>
      </Dialog>
      <LeaveGuardDialog guard={guard} />
    </div>
  )
}

/** The account 1C keeps the VAT of unpaid sales on. */
const WAITING_VAT = "217.АВ"
/** «Sadə»: what the policy decides, asked in words. */
function PolicyQuestions({ value, accounts, exempt, disabled, onChange, records, onHistory, taxes }: {
  value: PolicyFields; accounts: readonly Account[]; exempt: boolean; disabled: boolean; onChange: (value: PolicyFields) => void; records: readonly PolicyRecord[]; onHistory: () => void; taxes: string
}) {
  const t = useTranslations("erpWork.settings.policy")
  const form = useTranslations("erpSettings")
  const month = useMonthInside()
  const options = useAccountOptions(accounts)
  // The wholesale tick alone decides how a sale takes its VAT; «Pərakəndə» goes with it.
  const split = (on: boolean) => onChange({ ...value, vatWholesale: on, vatRetail: on, vatAccount: on ? value.vatAccount || (accounts.some((one) => one.code === WAITING_VAT) ? WAITING_VAT : "") : value.vatAccount })
  const answer = (on: boolean) => (
    <button type="button" role="radio" aria-checked={value.vatWholesale === on} disabled={disabled} onClick={() => { if (value.vatWholesale !== on) split(on) }} data-testid={on ? "vat-apart" : "vat-inside"}
      className={cn("flex flex-col gap-3 rounded-2xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value.vatWholesale === on ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 enabled:hover:border-border enabled:hover:bg-card")}>
      <span className="flex flex-wrap items-center gap-2 font-bold leading-snug">{t(on ? "apart.name" : "inside.name")}{on && <Tag tone="good">{t("usual")}</Tag>}</span>
      <span className="flex h-11 w-full gap-1 text-sm font-bold tabular-nums" aria-hidden>
        <span className="grid place-items-center rounded-lg bg-emerald-600 px-2 text-white" style={{ flexGrow: on ? 100 : 118 }}>{t("income", { sum: on ? "100" : "118" })}</span>
        <span className={cn("grid place-items-center rounded-lg px-2", on ? "bg-primary text-primary-foreground" : "bg-[repeating-linear-gradient(135deg,#ea580c55_0_6px,transparent_6px_12px)] text-foreground")} style={{ flexGrow: 30 }}>{t("tax", { sum: "18" })}</span>
      </span>
      <span className="text-sm leading-snug text-muted-foreground">{t(on ? "apart.text" : "inside.text")}</span>
    </button>
  )
  return (
    <div className="@container"><div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <section className={BLOCK} data-testid="policy-vat">
          <h2 className="text-xl font-extrabold leading-tight">{t("vatAsk")}</h2>
          <p className="mb-4 mt-1 text-muted-foreground">{exempt ? t("exempt") : t("vatExample")}</p>
          {exempt ? <Button asChild variant="outline" className="min-h-11"><Link href={taxes}>{t("toTaxes")}</Link></Button> : <div role="radiogroup" aria-label={t("vatAsk")} className="grid gap-3 @[34rem]:grid-cols-2">{answer(true)}{answer(false)}</div>}
        </section>
        <section className={BLOCK} data-testid="policy-cost-rule">
          <h2 className="text-xl font-extrabold leading-tight">{t("costAsk")}</h2>
          <p className="mt-1 text-muted-foreground">{t("costText")}</p>
          <Cost chosen={value.stockValuation} />
        </section>
      </div>
      <div className="space-y-4">
        <section className={cn(BLOCK, "space-y-3")} data-testid="policy-expenses">
          <h2 className="text-xl font-extrabold leading-tight">{t("expensesAsk")}</h2>
          <ul className="flex flex-wrap gap-2">{(["office", "transport", "repair"] as const).map((one) => <li key={one} className="flex items-center gap-2 rounded-full bg-muted/60 py-1 pl-1 pr-3 text-sm font-semibold"><Picture name={`spent-${one}`} from="accounting" size="sm" />{t(`expenses.${one}`)}</li>)}</ul>
          <SearchableSelect id="policy-questions-cost" value={value.costAccount} options={options} disabled={disabled} onValueChange={(costAccount) => onChange({ ...value, costAccount })} searchPlaceholder={form("policy.findAccount")} noResultsLabel={form("policy.noAccount")} />
          <p className="text-sm leading-snug text-muted-foreground">{t("expensesText")}</p>
        </section>
        <section className={BLOCK} data-testid="policy-before">
          <h2 className="mb-2 text-lg font-bold leading-tight">{t("before")}</h2>
          <ul className="divide-y">
            {records.slice(0, 4).map((record) => <li key={record.validFrom} className="py-2.5 leading-snug"><b className="block first-letter:uppercase">{t("since", { month: month(record.validFrom) })}</b><span className="block text-sm text-muted-foreground">{t(record.vatWholesale ? "saysApart" : "saysInside", { account: record.costAccount })}</span></li>)}
          </ul>
          <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={onHistory} data-testid="policy-history">{form("history")}</Button>
        </section>
      </div>
    </div></div>
  )
}

/** The accounts of a choice by code; those 1C keeps in a group of their own stand last and without a name. */
function useAccountOptions(accounts: readonly Account[]) {
  return useMemo(() => {
    const own = (account: Account) => account.code.startsWith("217.АВ")
    const usable = accounts.filter((account) => /^\d{3}/.test(account.code))
    return [
      ...usable.filter((account) => !own(account)).map((account) => ({ value: account.code, label: `${account.code} ${account.name}` })),
      ...usable.filter(own).map((account) => ({ value: account.code, label: account.code })),
    ]
  }, [accounts])
}

function PolicyForm({ idPrefix, value, accounts, disabled, onChange, retailAlone = false }: {
  idPrefix: string
  value: PolicyFields
  accounts: readonly Account[]
  disabled: boolean
  onChange: (value: PolicyFields) => void
  /** Only «Розничная продажа» was changed: there is nothing to write it with. */
  retailAlone?: boolean
}) {
  const t = useTranslations("erpSettings")
  const options = useAccountOptions(accounts)
  const set = (part: Partial<PolicyFields>) => onChange({ ...value, ...part })
  const choice = { searchPlaceholder: t("policy.findAccount"), noResultsLabel: t("policy.noAccount") }
  return (
    <div className="divide-y rounded-xl border bg-card">
      <fieldset className={ROW}>
        <legend className="sr-only">{t("policy.valuation")}</legend>
        <span className="text-sm font-medium" aria-hidden>{t("policy.valuation")}</span>
        <div className="space-y-2">
          {STOCK_VALUATIONS.map((valuation) => (
            <label key={valuation} className="flex items-start gap-2.5 text-sm">
              <input type="radio" name={`${idPrefix}-valuation`} value={valuation} checked={value.stockValuation === valuation} disabled={disabled || valuation !== WORKING_VALUATION}
                onChange={() => set({ stockValuation: valuation })} className="mt-0.5 size-4 shrink-0" />
              <span>{t(`policy.valuations.${valuation}` as never)}{valuation !== WORKING_VALUATION && <span className="ml-2 text-muted-foreground">— {t("notYet")}</span>}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className={ROW}>
        <label htmlFor={`${idPrefix}-cost`} className="text-sm font-medium">{t("policy.costAccount")}</label>
        <div className="min-w-0 max-w-md">
          <SearchableSelect id={`${idPrefix}-cost`} value={value.costAccount} options={options} disabled={disabled} onValueChange={(costAccount) => set({ costAccount })} {...choice} />
        </div>
      </div>
      <fieldset className={ROW}>
        <legend className="sr-only">{t("policy.vatFromIncome")}</legend>
        <span className="text-sm font-medium" aria-hidden>{t("policy.vatFromIncome")}</span>
        <div className="space-y-2">
          <label className="flex items-center gap-2.5 text-sm">
            <input id={`${idPrefix}-wholesale`} type="checkbox" checked={value.vatWholesale} disabled={disabled} onChange={(event) => set({ vatWholesale: event.target.checked })} className="size-4" />
            {t("policy.wholesale")}
          </label>
          <label className="flex items-center gap-2.5 text-sm">
            <input id={`${idPrefix}-retail`} type="checkbox" checked={value.vatRetail} disabled={disabled} onChange={(event) => set({ vatRetail: event.target.checked })} className="size-4" />
            {t("policy.retail")}
          </label>
          {retailAlone && <p className="text-sm text-muted-foreground" data-testid="erp-retail-alone">{t("policy.retailAlone")}</p>}
        </div>
      </fieldset>
      <div className={ROW}>
        <label htmlFor={`${idPrefix}-vat`} className="text-sm font-medium">{t("policy.vatAccount")}</label>
        <div className="min-w-0 max-w-md">
          <SearchableSelect id={`${idPrefix}-vat`} value={value.vatAccount} options={options} placeholder={t("policy.empty")} disabled={disabled || !value.vatWholesale} onValueChange={(vatAccount) => set({ vatAccount })} {...choice} />
        </div>
      </div>
      {/* «Переводы в пути» (rule N-10): the first version moves money between our own accounts straight. */}
      <div className={ROW}>
        <span className="text-sm font-medium">{t("policy.transit")}</span>
        <label className="flex items-start gap-2.5 text-sm">
          <input id={`${idPrefix}-transit`} type="checkbox" checked={false} disabled readOnly className="mt-0.5 size-4 shrink-0" data-testid="policy-transit" />
          <span>{t("policy.transitText")} <span className="text-muted-foreground">— {t("notYet")}</span></span>
        </label>
      </div>
    </div>
  )
}

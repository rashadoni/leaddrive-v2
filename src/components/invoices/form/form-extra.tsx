"use client"

/** «Əlavə məlumat»: everything an invoice may say beside the three questions. Folded, and said to be filled when it is. */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Plus, X } from "lucide-react"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { formatDate } from "@/lib/format-date"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"
import { Choice, fieldClass, Labelled, PANEL, useInvoiceWords } from "../board/kit"
import type { FormProblem, FormState } from "./model"

interface Named { id: string; fullName?: string; firstName?: string; lastName?: string; name?: string; contractNumber?: string; title?: string; startDate?: string | null; endDate?: string | null }
const EMPTY = { contacts: [] as Named[], deals: [] as Named[], contracts: [] as Named[] }

export function FormExtra({ form, problems, onChange }: { form: FormState; problems: FormProblem[]; onChange: (change: Partial<FormState>) => void }) {
  const { t, locale } = useInvoiceWords()
  const common = useTranslations("common")
  const modules = useOrgModules()
  const [open, setOpen] = useState(false)
  const [lists, setLists] = useState(EMPTY)
  const companyId = form.company?.id ?? null
  const [hasDeals, hasContracts] = [modules.has("sales"), modules.has("contracts")]
  // What is tied to this customer is asked for when the block is opened, not with every form.
  useEffect(() => {
    if (!open || !companyId) { setLists(EMPTY); return }
    let live = true
    const list = (url: string, key: string): Promise<Named[]> => fetch(url).then((response) => (response.ok ? response.json() : null)).then((body) => (Array.isArray(body?.data?.[key]) ? body.data[key] : [])).catch(() => [])
    void Promise.all([
      list(`/api/v1/contacts?companyId=${companyId}`, "contacts"), hasDeals ? list(`/api/v1/deals?companyId=${companyId}&limit=100`, "deals") : [], hasContracts ? list(`/api/v1/contracts?companyId=${companyId}&limit=100`, "contracts") : [],
    ]).then(([contacts, deals, contracts]) => { if (live) setLists({ contacts, deals, contracts }) })
    return () => { live = false }
  }, [open, companyId, hasDeals, hasContracts])
  const wholeDiscount = problems.some((one) => one.field === "discount")
  useEffect(() => { if (wholeDiscount) setOpen(true) }, [wholeDiscount])

  const filled = [form.contactId, form.dealId, form.contractId || form.contractNumber, form.title, form.voen, form.recipientEmail, form.signerName, form.notes, form.termsAndConditions, form.footerNote, form.discountValue].filter(Boolean).length
  const text = (key: "title" | "voen" | "recipientEmail" | "signerName" | "signerTitle" | "contractNumber", extra?: { placeholder?: string; hint?: ReactNode }) => (
    <Labelled label={t(`form.${key}`)} htmlFor={`form-${key}`}><input id={`form-${key}`} value={form[key]} placeholder={extra?.placeholder} maxLength={300} autoComplete={NO_AUTOFILL} onChange={(event) => onChange({ [key]: event.target.value })} className={fieldClass()} />{extra?.hint}</Labelled>
  )
  const area = (key: "notes" | "termsAndConditions" | "footerNote") => <Labelled label={t(`form.${key}`)} htmlFor={`form-${key}`}><textarea id={`form-${key}`} value={form[key]} rows={2} maxLength={5000} onChange={(event) => onChange({ [key]: event.target.value })} className={cn(fieldClass(), "resize-y text-[15px] [field-sizing:content]")} /></Labelled>
  const select = (key: "contactId" | "dealId" | "contractId", options: { id: string; label: string }[], pick: (id: string) => void) => (
    <Labelled label={t(`form.${key}`)} htmlFor={`form-${key}`}>
      <select id={`form-${key}`} value={form[key]} disabled={!companyId} onChange={(event) => pick(event.target.value)} className={cn(fieldClass(), "disabled:opacity-60")}>
        <option value="">{t(companyId ? "form.notChosen" : "form.customerFirst")}</option>
        {form[key] && !options.some((one) => one.id === form[key]) && <option value={form[key]}>{t("form.chosenBefore")}</option>}
        {options.map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}
      </select>
    </Labelled>
  )
  return (
    <section className={PANEL} data-testid="form-extra">
      <button type="button" aria-expanded={open} data-testid="form-extra-open" onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 rounded-[22px] p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[600px]:p-5">
        <span className="min-w-0 flex-1"><b className="block text-[18px] font-bold leading-tight tracking-tight">{t("form.extra")}</b><span className="text-[14px] text-muted-foreground">{filled > 0 ? t("form.extraFilled", { count: filled }) : t("form.extraText")}</span></span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="grid gap-4 px-4 pb-5 @[600px]:grid-cols-2 @[600px]:px-5">
          {select("contactId", lists.contacts.map((one) => ({ id: one.id, label: one.fullName || [one.firstName, one.lastName].filter(Boolean).join(" ") })), (contactId) => onChange({ contactId }))}
          {text("recipientEmail", { placeholder: "ad@sirket.az" })}
          {hasDeals && select("dealId", lists.deals.map((one) => ({ id: one.id, label: one.name ?? "" })), (dealId) => onChange({ dealId }))}
          {hasContracts && select("contractId", lists.contracts.map((one) => ({ id: one.id, label: `${one.contractNumber} · ${one.title}` })), (contractId) => { const one = lists.contracts.find((row) => row.id === contractId); onChange({ contractId, ...(one ? { contractNumber: one.contractNumber ?? "", contractDate: one.startDate?.slice(0, 10) ?? "" } : { contractNumber: "", contractDate: "" }) }) })}
          {text("contractNumber")}
          <Labelled label={t("form.contractDate")} htmlFor="form-contractDate"><input id="form-contractDate" type="date" value={form.contractDate} onChange={(event) => onChange({ contractDate: event.target.value })} className={fieldClass()} /></Labelled>
          <div className="@[600px]:col-span-2">{text("title", { placeholder: t("form.titlePlaceholder", { day: formatDate(new Date(`${form.issueDate}T12:00:00`), locale, { day: "2-digit", month: "2-digit", year: "numeric" }) }) })}</div>
          <Labelled label={t("form.discountWhole")} htmlFor="form-discount" problem={wholeDiscount ? t("form.problem.wholeDiscount") : null}>
            <span className="flex gap-2"><input id="form-discount" value={form.discountValue} inputMode="decimal" autoComplete="off" placeholder="0" aria-invalid={wholeDiscount} onChange={(event) => onChange({ discountValue: event.target.value })} className={cn(fieldClass(false, wholeDiscount), "min-w-0 flex-1 text-right tabular-nums")} /><Choice label={t("form.discountKind")} value={form.discountType} onChange={(discountType) => onChange({ discountType })} options={[{ id: "percentage", label: "%" }, { id: "fixed", label: CURRENCY_SYMBOLS[form.currency] ?? form.currency }]} /></span>
          </Labelled>
          <Labelled label={t("form.currency")} htmlFor="form-currency"><select id="form-currency" value={form.currency} onChange={(event) => onChange({ currency: event.target.value })} className={fieldClass()}>{[...new Set([form.currency, ...Object.keys(CURRENCY_SYMBOLS)])].map((code) => <option key={code} value={code}>{code} {CURRENCY_SYMBOLS[code] ?? ""}</option>)}</select></Labelled>
          <Labelled label={t("form.issueDate")} htmlFor="form-issueDate"><input id="form-issueDate" type="date" value={form.issueDate} onChange={(event) => { if (event.target.value) onChange({ issueDate: event.target.value }) }} className={fieldClass()} /></Labelled>
          {text("voen")}
          <div className="@[600px]:col-span-2"><Labelled label={t("form.language")}><Choice label={t("form.language")} value={form.language} onChange={(language) => onChange({ language })} options={[{ id: "az", label: common("langAzerbaijani") }, { id: "ru", label: common("langRussian") }, { id: "en", label: common("langEnglish") }]} /></Labelled></div>
          {text("signerName", { placeholder: t("form.signerPlaceholder") })}
          {text("signerTitle")}
          <div className="grid gap-4 @[600px]:col-span-2">
            <Labelled label={t("form.columns")}>
              <div className="flex flex-wrap items-center gap-2">
                {form.columns.map((column) => <span key={column.key} className="flex items-center gap-1 rounded-xl border pl-1"><input value={column.label} maxLength={80} aria-label={t("form.columnName")} placeholder={t("form.columnName")} onChange={(event) => onChange({ columns: form.columns.map((one) => (one.key === column.key ? { ...one, label: event.target.value } : one)) })} className="min-h-10 w-36 rounded-lg bg-transparent px-2.5 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring" /><button type="button" aria-label={t("form.removeColumn")} onClick={() => onChange({ columns: form.columns.filter((one) => one.key !== column.key), lines: form.lines.map((line) => { const { [column.key]: _gone, ...rest } = line.customFields ?? {}; return { ...line, customFields: rest } }) })} className="grid h-10 w-9 place-items-center text-muted-foreground hover:text-foreground"><X className="h-4 w-4" aria-hidden /></button></span>)}
                {form.columns.length < 6 && <button type="button" onClick={() => onChange({ columns: [...form.columns, { key: `col_${Date.now()}`, label: "" }] })} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-dashed border-foreground/30 px-3.5 text-[14.5px] font-medium hover:border-foreground/60"><Plus className="h-4 w-4" aria-hidden />{t("form.addColumn")}</button>}
              </div>
            </Labelled>
            {area("notes")}{area("termsAndConditions")}{area("footerNote")}
          </div>
        </div>
      )}
    </section>
  )
}

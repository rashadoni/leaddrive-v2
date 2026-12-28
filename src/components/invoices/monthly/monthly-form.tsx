"use client"

/**
 * A new invoice that writes itself, and the correction of one (owner 2026-12-28, docs/mockups/invoice-monthly): for whom,
 * what for, when and how it goes out — beside them the days it will go on and the invoice itself. Everything else is
 * folded. Until then it was a window of fourteen fields with «Interval sayı» and «Title Template» among them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { ArrowLeft, Check, ChevronDown, Loader2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { CompanyPicker } from "@/components/companies/company-picker"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { InvoiceReadOnly } from "@/components/invoices/invoice-read-only"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { typedNumber } from "@/lib/clm/contract-documents"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { defaultCurrencyCode } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import type { MonthlyCard } from "@/lib/invoices/monthly"
import { addDays } from "@/lib/invoices/reminder-plan"
import { ofMonths } from "@/lib/invoices/schedule"
import type { FormOffer, InvoiceSeller } from "@/lib/invoices/screen-data"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { useOrgDefaultCurrency } from "@/lib/use-org-default-currency"
import { cn } from "@/lib/utils"
import { askInvoices, Choice, Face, fieldClass, Labelled, localDay, PANEL } from "../board/kit"
import { FormLines, type FormProduct } from "../form/form-lines"
import { InvoiceSheet } from "../invoice-sheet"
import { Ways } from "./card-widgets"
import { aYear, daysAhead, emptyMonthly, firstDays, formOfRule, FREQUENCIES, linesChanged, monthlyBodyOf, monthlyProblems, monthlyTotals, startOf, termDays, usedOf, type MonthlyForm, type StoredRule } from "./form-model"
import { makeDue, useMonthlyWords } from "./words"

const DAYS = ["1", "5", "15", "25", "31"]
const TERMS = ["due_on_receipt", "net15", "net30", "net45", "net60"]
const PART = cn(PANEL, "grid scroll-mt-6 gap-3.5 p-4 @[600px]:p-5")
const QUESTION = "text-[20px] font-bold leading-tight tracking-tight"
const WRONG = "text-sm font-medium text-red-700 dark:text-red-400"

export function MonthlyFormPage({ ruleId }: { ruleId?: string }) {
  const words = useMonthlyWords()
  const { t, invoice, locale, money, round, day, full, from, up, per, refusal } = words
  const router = useRouter()
  const { data: session } = useSession()
  const orgId = (session?.user as { organizationId?: string } | undefined)?.organizationId
  const { canWrite, canDelete } = useInvoiceAccess()
  const own = useOrgDefaultCurrency()
  const today = localDay()

  const [form, setForm] = useState<MonthlyForm>(() => emptyMonthly(today, defaultCurrencyCode()))
  const [rule, setRule] = useState<StoredRule | null>(null)
  const [card, setCard] = useState<MonthlyCard | null>(null)
  const [ready, setReady] = useState(!ruleId)
  const [failed, setFailed] = useState(false)
  const [seller, setSeller] = useState<InvoiceSeller | null>(null)
  const [offer, setOffer] = useState<FormOffer>({ recentCompanies: [], usedProducts: [] })
  const [products, setProducts] = useState<FormProduct[]>([])
  const [companyText, setCompanyText] = useState("")
  const [otherDay, setOtherDay] = useState<string | null>(null)
  const [otherFirst, setOtherFirst] = useState(false)
  const [extra, setExtra] = useState(false)
  const [asked, setAsked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // What a person has chosen is not overwritten by what the server says a moment later.
  const touched = useRef<Set<keyof MonthlyForm>>(new Set())
  const dirty = useRef(false)
  const guard = useLeaveGuard(() => dirty.current)
  const change = useCallback((next: Partial<MonthlyForm>) => {
    dirty.current = true
    for (const key of Object.keys(next)) touched.current.add(key as keyof MonthlyForm)
    setForm((before) => ({ ...before, ...next }))
  }, [])

  useEffect(() => { if (own && !ruleId) setForm((before) => (touched.current.has("currency") ? before : { ...before, currency: own })) }, [own, ruleId])
  useEffect(() => {
    let live = true
    fetch("/api/v1/products?active=1").then((response) => (response.ok ? response.json() : null)).then((body) => { if (live) setProducts(((Array.isArray(body?.data) ? body.data : body?.data?.products) ?? []).map((one: FormProduct) => ({ ...one, price: Number(one.price) || 0 }))) }).catch(() => {})
    askInvoices<{ paymentTerms: string; taxRate: number; includeVat?: boolean; seller?: InvoiceSeller } & Partial<FormOffer>>("/api/v1/invoices/next-number").then((answer) => {
      if (!live) return
      setOffer({ recentCompanies: answer.recentCompanies ?? [], usedProducts: answer.usedProducts ?? [] })
      setSeller(answer.seller ?? null)
      if (!ruleId) setForm((before) => ({
        ...before, terms: touched.current.has("terms") || !answer.paymentTerms ? before.terms : answer.paymentTerms, taxRate: answer.taxRate > 0 ? answer.taxRate : before.taxRate,
        includeVat: touched.current.has("includeVat") ? before.includeVat : answer.includeVat === true || before.includeVat,
      }))
    }).catch(() => {})
    return () => { live = false }
  }, [ruleId])
  useEffect(() => {
    if (!ruleId) return
    void Promise.all([askInvoices<StoredRule>(`/api/v1/recurring-invoices/${encodeURIComponent(ruleId)}`), askInvoices<MonthlyCard>(`/api/v1/invoices/monthly/${encodeURIComponent(ruleId)}`)]).then(([stored, drawn]) => {
      const filled = formOfRule(stored, drawn.customer)
      setRule(stored); setCard(drawn); setForm(filled); setReady(true)
      if (ofMonths(filled.frequency) && !DAYS.includes(String(filled.day))) setOtherDay(String(filled.day))
    }, () => setFailed(true))
  }, [ruleId])

  const companyId = form.company?.id ?? null
  useEffect(() => {
    if (!companyId || ruleId) return
    let live = true
    // The buyer's VÖEN and its e-mail come from its card until a person writes others.
    fetch(`/api/v1/companies/${companyId}`).then((response) => (response.ok ? response.json() : null)).then((body) => {
      if (live && body?.data) setForm((before) => ({ ...before, voen: touched.current.has("voen") ? before.voen : String(body.data.voen ?? ""), email: touched.current.has("email") ? before.email : String(body.data.email ?? "") }))
    }).catch(() => {})
    return () => { live = false }
  }, [companyId, ruleId])

  const totals = useMemo(() => monthlyTotals(form), [form])
  const problems = useMemo(() => monthlyProblems(form, today, rule), [form, today, rule])
  const shown = asked ? problems : []
  const wrong = (field: string) => shown.find((one) => one.field === field)
  const lines = usedOf(form)
  const months = ofMonths(form.frequency)
  const ahead = useMemo(() => daysAhead(form, today, rule), [form, today, rule])
  const firsts = firstDays(form, today)
  const begun = !!rule && rule.totalGenerated > 0
  const first = ahead[0] ?? startOf(form, today)
  const dueDays = termDays(form.terms)
  const missing = [wrongNow(problems, "company") && invoice("form.need.company"), (lines.length === 0 || totals.totalAmount <= 0) && invoice("form.need.lines"), wrongNow(problems, "email") && t("form.leftEmail"), wrongNow(problems, "day") && t("form.leftDay")].filter((one): one is string => !!one)

  const save = async () => {
    setAsked(true)
    if (problems.length > 0) {
      const { field } = problems[0]
      if (field === "until") setExtra(true)
      document.getElementById(`monthly-part-${field === "line" ? "lines" : field}`)?.scrollIntoView?.({ block: "center", behavior: "smooth" })
      return
    }
    setSaving(true)
    try {
      const body = monthlyBodyOf(form, today, rule)
      const saved = await askInvoices<{ id: string; nextRunDate: string | null }>(ruleId ? `/api/v1/recurring-invoices/${ruleId}` : "/api/v1/recurring-invoices", ruleId ? "PUT" : "POST", body)
      dirty.current = false
      const made = await makeDue(rule && !rule.isActive && body.isActive !== true ? null : saved.nextRunDate?.slice(0, 10) ?? null)
      toast.success(ruleId ? t("form.kept") : made ? t("form.madeToday") : t("form.made", { day: day(first) }))
      router.push(ruleId ? `/invoices/recurring/${ruleId}` : "/invoices?view=monthly")
    } catch (error) {
      const said = refusal(error)
      toast.error(said || t("form.failed"))
      setSaving(false)
    }
  }

  const back = ruleId ? `/invoices/recurring/${ruleId}` : "/invoices?view=monthly"
  if (session && !canWrite) return <InvoiceReadOnly back={back} />
  if (failed) return <div className="grid justify-items-center gap-4 py-20 text-center"><p className="text-muted-foreground">{t("card.none")}</p><Button asChild variant="outline"><Link href="/invoices?view=monthly">{t("back")}</Link></Button></div>
  if (!ready) return <div role="status" aria-label={t("loading")} className="grid gap-4 lg:grid-cols-2"><div className="h-96 animate-pulse rounded-[22px] bg-muted" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>

  // A schedule somebody made «every two months» keeps that answer among the usual ones.
  const usual = (FREQUENCIES as readonly string[]).includes(form.frequency) && form.interval === 1
  const strange = rule && !((FREQUENCIES as readonly string[]).includes(rule.frequency) && rule.intervalCount <= 1)
  const weekday = (number: number) => formatDate(new Date(Date.UTC(2027, 1, number)), locale, { weekday: "short", timeZone: "UTC" })
  const terms = [...new Set([...TERMS, form.terms])]
  const pending = rule && card?.change && linesChanged(form, rule) ? card.change : null
  const text = (key: "voen" | "title", label: string, placeholder?: string) => <Labelled label={label} htmlFor={`monthly-${key}`}><input id={`monthly-${key}`} value={form[key]} placeholder={placeholder} maxLength={300} autoComplete={NO_AUTOFILL} onChange={(event) => change({ [key]: event.target.value })} className={fieldClass()} /></Labelled>
  const area = (key: "notes" | "termsAndConditions", label: string) => <Labelled label={label} htmlFor={`monthly-${key}`}><textarea id={`monthly-${key}`} value={form[key]} rows={2} maxLength={5000} onChange={(event) => change({ [key]: event.target.value })} className={cn(fieldClass(), "resize-y [field-sizing:content]")} /></Labelled>

  return (
    <div className="@container" data-testid="monthly-form">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="h-11 !rounded-xl px-2 text-[15px]"><Link href={back}><ArrowLeft aria-hidden />{ruleId ? form.company?.name || t("back") : t("back")}</Link></Button>
        <h1 className="mr-auto text-2xl font-bold tracking-tight">{t(ruleId ? "form.editTitle" : "form.title")}</h1>
        <HelpButton slug="invoices-recurring" variant="label" />
        {ruleId && canDelete && <Button variant="ghost" className="h-11 !rounded-xl text-[15px] text-red-700 hover:text-red-800 dark:text-red-400" data-testid="monthly-delete" onClick={() => setDeleting(true)}><Trash2 aria-hidden />{t("form.delete")}</Button>}
      </div>
      <div className="grid items-start gap-4 max-[760px]:pb-32 @[1010px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4 @container">
          <section className={PART} id="monthly-part-company">
            <h2 className={QUESTION}>{invoice("form.who")}</h2>
            {form.company ? (
              <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-3 py-2.5 dark:border-orange-500/40 dark:bg-orange-500/10" data-testid="monthly-company-picked">
                <Face name={form.company.name} size="h-10 w-10 text-sm" /><b className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{form.company.name || t("noCustomer")}</b>
                <Button variant="outline" className="h-10 !rounded-xl" onClick={() => { change({ company: null }); if (!ruleId) { touched.current.delete("voen"); touched.current.delete("email") } setCompanyText("") }}>{invoice("form.another")}</Button>
              </div>
            ) : <>
              <CompanyPicker id="monthly-company" orgId={orgId} selected={null} text={companyText} onTextChange={setCompanyText} placeholder={invoice("form.findCompany")} allowCreate onSelect={(company) => { if (company) change({ company: { id: company.id, name: company.name } }) }} />
              {wrong("company") && <p role="alert" data-testid="field-problem" className={WRONG}>{invoice("form.problem.company")}</p>}
              {offer.recentCompanies.length > 0 && !companyText.trim() && <div className="flex flex-wrap gap-2" data-testid="monthly-recent">{offer.recentCompanies.map((company) => <button key={company.id} type="button" onClick={() => change({ company })} className="inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-xl border bg-card py-1 pl-1.5 pr-3.5 text-left text-[14.5px] font-medium hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Face name={company.name} size="h-8 w-8 text-xs !rounded-lg" /><span className="[overflow-wrap:anywhere]">{company.name}</span></button>)}</div>}
            </>}
          </section>

          <section className={PART} id="monthly-part-lines">
            <h2 className={QUESTION}>{invoice("form.what")}</h2>
            <FormLines form={{ lines: form.lines, columns: [], currency: form.currency }} products={products} used={offer.usedProducts} problems={shown.filter((one): one is (typeof shown)[number] & { field: "line" } => one.field === "line")} onChange={(next) => change({ lines: next })} />
            {wrong("lines") && <p role="alert" data-testid="field-problem" className={WRONG}>{invoice("form.problem.lines")}</p>}
            {pending && <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-[14.5px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-testid="monthly-pending">{up(t("form.pending", { month: from(pending.from), sum: money(pending.amount, form.currency) }))}</p>}
            <div className="flex items-center gap-3 border-t pt-3"><label htmlFor="monthly-vat" className="flex-1"><b className="block font-semibold">{invoice("form.vat", { rate: vatPercent(form.taxRate) })}</b><span className="text-[14px] text-muted-foreground">{invoice("form.vatText")}</span></label><Switch id="monthly-vat" checked={form.includeVat} onCheckedChange={(includeVat) => change({ includeVat })} className="data-[state=checked]:bg-emerald-700" /></div>
          </section>

          <section className={PART} id="monthly-part-day">
            <h2 className={QUESTION}>{t("form.when")}</h2>
            <Choice label={t("form.when")} value={usual ? form.frequency : "own"} onChange={(id) => { if (id === "own") change({ frequency: rule!.frequency, interval: rule!.intervalCount, first: null }); else change({ frequency: id, interval: 1, first: null }) }}
              options={[...FREQUENCIES.map((id) => ({ id: id as string, label: t(`form.${id}`) })), ...(strange ? [{ id: "own", label: up(per(rule)) }] : [])]} />
            {months ? (
              <Labelled label={t("form.day")} problem={wrong("day") ? t("form.dayWrong") : null}>
                <Choice label={t("form.day")} value={otherDay !== null ? "other" : String(form.day)} onChange={(id) => { if (id === "other") setOtherDay(""); else { setOtherDay(null); change({ day: Number(id), first: null }) } }}
                  options={[...DAYS.map((id) => ({ id, label: id === "31" ? t("form.lastDay") : t("form.dayOf", { day: Number(id) }) })), { id: "other", label: t("form.otherDay") }]} />
                {otherDay !== null && <input inputMode="numeric" autoFocus={!otherDay} autoComplete="off" value={otherDay} aria-label={t("form.otherDayLabel")} placeholder={t("form.otherDayLabel")} data-testid="monthly-other-day" onChange={(event) => { setOtherDay(event.target.value); const number = Number(event.target.value.trim()); change({ day: /^\d{1,2}$/.test(event.target.value.trim()) ? number : 0, first: null }) }} className={cn(fieldClass(false, !!wrong("day")), "max-w-[220px]")} />}
              </Labelled>
            ) : form.frequency === "weekly" && <Labelled label={t("form.weekday")}><Choice label={t("form.weekday")} value={String(form.weekday)} onChange={(id) => change({ weekday: Number(id), first: null })} options={[1, 2, 3, 4, 5, 6, 7].map((number) => ({ id: String(number), label: weekday(number) }))} /></Labelled>}
            {!begun && (form.day >= 1 || !months) && (
              <Labelled label={t("form.first")}>
                <Choice label={t("form.first")} value={otherFirst || (form.first && !firsts.includes(form.first)) ? "other" : startOf(form, today)} onChange={(id) => { if (id === "other") setOtherFirst(true); else { setOtherFirst(false); change({ first: id }) } }} options={[...firsts.map((one) => ({ id: one, label: day(one) })), { id: "other", label: t("form.otherDate") }]} />
                {(otherFirst || (form.first && !firsts.includes(form.first))) && <input type="date" value={form.first ?? ""} aria-label={t("form.first")} data-testid="monthly-first" onChange={(event) => { const at = event.target.value; if (!at) return change({ first: null }); const number = Number(at.slice(8)); change({ first: at, ...(months ? { day: number } : {}) }); if (months) setOtherDay(DAYS.includes(String(number)) ? null : String(number)) }} className={cn(fieldClass(), "max-w-[220px]")} />}
              </Labelled>
            )}
            <Labelled label={t("form.due")}><Choice label={t("form.due")} value={form.terms} onChange={(id) => change({ terms: id })} options={terms.map((id) => ({ id, label: termDays(id) === 0 ? invoice("form.atOnce") : invoice("form.days", { days: termDays(id) }) }))} /></Labelled>
          </section>

          <section className={cn(PART, "@container")} id="monthly-part-email">
            <h2 className={QUESTION}>{t("send.title")}</h2>
            <Ways words={words} wide value={form.sends} onChange={(sends) => change({ sends })} />
            {form.sends && <Labelled label={t("send.email")} htmlFor="monthly-mail" problem={wrong("email") ? t(form.email.trim() ? "send.emailWrong" : "refused.AUTO_SEND_NEEDS_EMAIL") : null}><input id="monthly-mail" type="email" value={form.email} autoComplete={NO_AUTOFILL} placeholder="ad@sirket.az" onChange={(event) => change({ email: event.target.value })} className={cn(fieldClass(false, !!wrong("email")), "max-w-[420px]")} /></Labelled>}
          </section>

          <section className={PANEL} id="monthly-part-until">
            <button type="button" aria-expanded={extra} data-testid="monthly-extra" onClick={() => setExtra(!extra)} className="flex w-full items-center gap-3 rounded-[22px] p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[600px]:p-5">
              <span className="min-w-0 flex-1"><b className="block text-[18px] font-bold leading-tight tracking-tight">{invoice("form.extra")}</b><span className="text-[14px] text-muted-foreground">{t("form.extraText")}</span></span>
              <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", extra && "rotate-180")} aria-hidden />
            </button>
            {extra && (
              <div className="grid gap-4 px-4 pb-5 @[600px]:grid-cols-2 @[600px]:px-5">
                <div className="grid gap-3 @[600px]:col-span-2">
                  <Labelled label={t("until.title")}><Choice label={t("until.title")} value={form.until} onChange={(until) => change({ until })} options={(["always", "day", "count"] as const).map((id) => ({ id, label: t(`until.${id}`) }))} /></Labelled>
                  {form.until === "day" && <Labelled label={t("until.dayLabel")} htmlFor="monthly-end" problem={wrong("until") ? t("until.wrongDay") : null}><input id="monthly-end" type="date" min={first} value={form.endDate} onChange={(event) => change({ endDate: event.target.value })} className={cn(fieldClass(false, !!wrong("until")), "max-w-[220px]")} /></Labelled>}
                  {form.until === "count" && <Labelled label={t("until.countLabel")} htmlFor="monthly-count" problem={wrong("until") ? t("until.wrongCount") : null}><input id="monthly-count" inputMode="numeric" autoComplete="off" value={form.count} onChange={(event) => change({ count: event.target.value })} className={cn(fieldClass(false, !!wrong("until")), "max-w-[140px]")} />{begun && <span className="text-[14px] text-muted-foreground">{t("until.countNow", { count: rule.totalGenerated })}</span>}</Labelled>}
                </div>
                <div className="@[600px]:col-span-2">{text("title", t("form.name"), t("form.namePlaceholder"))}</div>
                {text("voen", invoice("form.voen"))}
                <Labelled label={invoice("form.currency")} htmlFor="monthly-currency"><select id="monthly-currency" value={form.currency} onChange={(event) => change({ currency: event.target.value })} className={fieldClass()}>{[...new Set([form.currency, ...Object.keys(CURRENCY_SYMBOLS)])].map((code) => <option key={code} value={code}>{code}</option>)}</select></Labelled>
                {!form.sends && <div className="@[600px]:col-span-2"><Labelled label={invoice("form.recipientEmail")} htmlFor="monthly-mail-extra" problem={wrong("email") ? t("send.emailWrong") : null}><input id="monthly-mail-extra" type="email" value={form.email} autoComplete={NO_AUTOFILL} placeholder="ad@sirket.az" onChange={(event) => change({ email: event.target.value })} className={fieldClass(false, !!wrong("email"))} /></Labelled></div>}
                <div className="grid gap-4 @[600px]:col-span-2">{area("notes", invoice("form.notes"))}{area("termsAndConditions", invoice("form.termsAndConditions"))}</div>
              </div>
            )}
          </section>
        </div>

        <div className="grid min-w-0 gap-4 @[1010px]:sticky @[1010px]:top-4">
          <section className={cn(PANEL, "grid gap-2 p-4 @[600px]:p-5")} data-testid="monthly-ahead">
            <h2 className="text-[18px] font-bold leading-tight tracking-tight">{t("form.like")}</h2>
            <ol>{ahead.map((one) => <li key={one} className="flex items-center justify-between gap-4 border-b py-2.5 last:border-b-0"><span><b className="block font-semibold">{full(one)}</b><span className="text-[14px] text-muted-foreground">{t(form.sends ? "form.goes" : "form.waits")}</span></span><b className="whitespace-nowrap font-semibold tabular-nums">{totals.totalAmount > 0 ? money(totals.totalAmount, form.currency) : "—"}</b></li>)}</ol>
            {totals.totalAmount > 0 && form.until === "always" && <p className="text-[14.5px] text-muted-foreground">{t("form.year", { sum: round(Math.round(totals.totalAmount * aYear(form) * 100) / 100, form.currency) })}</p>}
            <div className="grid gap-2 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:z-30 max-[760px]:rounded-t-[22px] max-[760px]:bg-card max-[760px]:px-4 max-[760px]:pb-[calc(12px+env(safe-area-inset-bottom))] max-[760px]:pt-3 max-[760px]:shadow-[0_-1px_0_hsl(var(--border)),0_-14px_30px_-20px_rgb(30_18_8/0.6)]">
              <Button data-crm-accent="" className="h-12 w-full !rounded-xl text-base" disabled={saving} data-testid="monthly-save" onClick={() => void save()}>{saving ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t(ruleId ? "form.keep" : "form.make")}</Button>
              {missing.length > 0 && <p className="text-sm font-medium text-amber-800 dark:text-amber-300" data-testid="monthly-missing">{t("form.left", { what: missing.join(", ") })}</p>}
            </div>
          </section>
          <section className="grid justify-items-center rounded-[22px] bg-[#dedad6] p-3 @container @[600px]:p-[18px] dark:bg-black/40" data-testid="monthly-form-sheet">
            <InvoiceSheet seller={seller ?? card?.seller ?? null} invoice={{
              number: "", language: card?.sheet?.language ?? "az", customer: form.company?.name || null, customerVoen: form.voen.trim() || null, issueDate: first, dueDate: addDays(first, dueDays), currency: form.currency,
              lines: lines.map((line, index) => ({ name: line.name, description: line.description, quantity: figure(line.quantity), unitPrice: figure(line.price), discount: figure(line.discount), total: totals.lines[index] })),
              subtotal: totals.subtotal, discount: 0, vat: form.includeVat ? vatPercent(form.taxRate) : null, tax: totals.taxAmount, total: totals.totalAmount, notes: form.notes.trim() || null, terms: form.termsAndConditions.trim() || null, footer: null,
            }} />
          </section>
        </div>
      </div>
      <LeaveGuardDialog guard={guard} />
      <DeleteConfirmDialog open={deleting} onOpenChange={setDeleting} title={t("form.deleteAsk")} description={t("form.deleteText")}
        onConfirm={async () => { try { await askInvoices(`/api/v1/recurring-invoices/${ruleId}`, "DELETE") } catch (error) { throw new Error(refusal(error)) } dirty.current = false; toast.success(t("form.deleted")); router.push("/invoices?view=monthly") }} />
    </div>
  )
}

const figure = (value: string) => typedNumber(value) || 0
const wrongNow = (problems: { field: string }[], field: string) => problems.some((one) => one.field === field)

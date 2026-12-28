"use client"

/**
 * A new invoice and the correction of one (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»): three questions —
 * «Kimə? Nəyə görə? Nə vaxta qədər?» — and beside them the document as it will read. Everything else an invoice may say
 * is folded under «Əlavə məlumat». «Yoxla və göndər» keeps a draft and opens its letter: «sent» is the mail's word.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { ArrowLeft, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { CompanyPicker } from "@/components/companies/company-picker"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { HelpButton } from "@/components/help/help-button"
import { InvoiceReadOnly } from "@/components/invoices/invoice-read-only"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { defaultCurrencyCode } from "@/lib/currency"
import { useOrgDefaultCurrency } from "@/lib/use-org-default-currency"
import type { FormOffer, InvoiceSeller } from "@/lib/invoices/screen-data"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { cn } from "@/lib/utils"
import { askInvoices, Choice, dayText, Face, fieldClass, InvoiceRefused, Labelled, localDay, PANEL, useInvoiceWords } from "../board/kit"
import { InvoiceSheet } from "../invoice-sheet"
import { FormExtra } from "./form-extra"
import { FormLines, type FormProduct } from "./form-lines"
import { dueOf, emptyForm, formOf, formProblems, invoiceBody, lineKey, monthlyBody, totalsOf, typed, usedLines, type FormState } from "./model"

const TERMS = ["due_on_receipt", "net15", "net30", "net45", "net60"] as const

export function InvoiceFormPage({ invoiceId }: { invoiceId?: string }) {
  const words = useInvoiceWords()
  const { t, locale, money, refusal } = words
  const router = useRouter()
  const params = useSearchParams()
  const { data: session } = useSession()
  const orgId = (session?.user as { organizationId?: string } | undefined)?.organizationId
  const { canWrite } = useInvoiceAccess()
  const own = useOrgDefaultCurrency()

  const [form, setForm] = useState<FormState>(() => emptyForm(localDay(), defaultCurrencyCode()))
  const [ready, setReady] = useState(!invoiceId)
  const [failed, setFailed] = useState(false)
  const [number, setNumber] = useState("")
  const [status, setStatus] = useState("draft")
  const [seller, setSeller] = useState<InvoiceSeller | null>(null)
  const [offer, setOffer] = useState<FormOffer>({ recentCompanies: [], usedProducts: [] })
  const [products, setProducts] = useState<FormProduct[]>([])
  const [companyText, setCompanyText] = useState("")
  const [asked, setAsked] = useState(false)
  const [saving, setSaving] = useState<"keep" | "send" | null>(null)
  // What a person has chosen is not overwritten by what the server says a moment later.
  const touched = useRef<Set<keyof FormState>>(new Set())
  const dirty = useRef(false)
  const guard = useLeaveGuard(() => dirty.current)

  const change = useCallback((next: Partial<FormState>) => {
    dirty.current = true
    for (const key of Object.keys(next)) touched.current.add(key as keyof FormState)
    setForm((before) => {
      const after = { ...before, ...next }
      // The day to pay follows the day of the invoice until the person names one of their own.
      if ((next.terms || next.issueDate) && after.terms !== "custom") after.dueDate = dueOf(after.issueDate, after.terms)
      return after
    })
  }, [])

  useEffect(() => {
    if (own && !invoiceId) setForm((before) => (touched.current.has("currency") ? before : { ...before, currency: own }))
  }, [own, invoiceId])
  useEffect(() => {
    let live = true
    fetch("/api/v1/products?active=1").then((response) => (response.ok ? response.json() : null)).then((body) => { if (live) setProducts(((Array.isArray(body?.data) ? body.data : body?.data?.products) ?? []).map((one: FormProduct) => ({ ...one, price: Number(one.price) || 0 }))) }).catch(() => {})
    askInvoices<{ number: string; paymentTerms: string; taxRate: number; includeVat?: boolean; seller?: InvoiceSeller } & Partial<FormOffer>>("/api/v1/invoices/next-number").then((answer) => {
      if (!live) return
      setOffer({ recentCompanies: answer.recentCompanies ?? [], usedProducts: answer.usedProducts ?? [] })
      setSeller(answer.seller ?? null)
      if (invoiceId) return
      setNumber(answer.number ?? "")
      setForm((before) => {
        const terms = touched.current.has("terms") || !answer.paymentTerms ? before.terms : answer.paymentTerms
        return { ...before, terms, taxRate: answer.taxRate > 0 ? answer.taxRate : before.taxRate, includeVat: touched.current.has("includeVat") ? before.includeVat : answer.includeVat === true || before.includeVat, dueDate: touched.current.has("dueDate") || terms === "custom" ? before.dueDate : dueOf(before.issueDate, terms) }
      })
    }).catch(() => {})
    return () => { live = false }
  }, [invoiceId])

  // The invoice being corrected.
  useEffect(() => {
    if (!invoiceId) return
    askInvoices<Record<string, unknown>>(`/api/v1/invoices/${invoiceId}`).then((invoice) => {
      setForm(formOf(invoice, defaultCurrencyCode()))
      setNumber(String(invoice.invoiceNumber ?? ""))
      setStatus(String(invoice.status ?? "draft"))
      setReady(true)
    }, () => setFailed(true))
  }, [invoiceId])

  // From a deal: its customer, its currency and its goods.
  const dealId = invoiceId ? null : params?.get("dealId") ?? null
  useEffect(() => {
    if (!dealId) return
    let live = true
    void Promise.all([
      askInvoices<{ id: string; name: string; currency?: string; contactId?: string | null; valueAmount?: number; company?: { id: string; name: string } | null }>(`/api/v1/deals/${dealId}`),
      askInvoices<{ lines?: { productId: string | null; name: string; quantity: number; unitPrice: number | null; discountPct: number }[] }>(`/api/v1/deals/${dealId}/line-items`).catch(() => null),
    ]).then(([deal, goods]) => {
      if (!live) return
      const lines = goods?.lines ?? []
      const cell = (value: number) => (value ? String(value).replace(".", ",") : "")
      setForm((before) => ({
        ...before, dealId: deal.id, contactId: deal.contactId ?? "", company: deal.company ?? before.company, currency: deal.currency?.toUpperCase() || before.currency,
        lines: before.lines.length > 0 ? before.lines : lines.length > 0
          ? lines.map((line) => ({ key: lineKey(), productId: line.productId, name: line.name, description: "", quantity: cell(Number(line.quantity)) || "1", price: cell(Number(line.unitPrice)), discount: cell(Number(line.discountPct)) }))
          : deal.valueAmount ? [{ key: lineKey(), productId: null, name: deal.name, description: "", quantity: "1", price: cell(Number(deal.valueAmount)), discount: "" }] : [],
      }))
      touched.current.add("currency")
    }).catch(() => {})
    return () => { live = false }
  }, [dealId])

  const companyId = form.company?.id ?? null
  const readCard = useCallback(async (id: string) => {
    // The buyer's VÖEN comes from its card; a person can still write another under «Əlavə məlumat».
    const card = await fetch(`/api/v1/companies/${id}`).then((response) => (response.ok ? response.json() : null)).catch(() => null)
    const voen = card?.data?.voen
    if (typeof voen === "string") setForm((before) => (before.company?.id === id && !touched.current.has("voen") ? { ...before, voen } : before))
  }, [])
  useEffect(() => { if (companyId && !invoiceId) void readCard(companyId) }, [companyId, invoiceId, readCard])

  const totals = useMemo(() => totalsOf(form), [form])
  const problems = useMemo(() => formProblems(form), [form])
  const shown = asked ? problems : []
  const lines = usedLines(form)
  const missing = [problems.some((one) => one.field === "company") && t("form.need.company"), (lines.length === 0 || totals.totalAmount <= 0) && t("form.need.lines")].filter((one): one is string => !!one)
  const sheet = (
    <InvoiceSheet seller={seller} invoice={{
      number, language: form.language, customer: form.company?.name ?? null, customerVoen: form.voen.trim() || null, issueDate: form.issueDate, dueDate: form.dueDate || null, currency: form.currency,
      lines: lines.map((line, index) => ({ name: line.name, description: line.description, quantity: typed(line.quantity) || 0, unitPrice: typed(line.price) || 0, discount: typed(line.discount) || 0, total: totals.lines[index] })),
      subtotal: totals.subtotal, discount: totals.discountAmount, vat: form.includeVat ? vatPercent(form.taxRate) : null, tax: totals.taxAmount, total: totals.totalAmount, notes: form.notes.trim() || null, terms: form.termsAndConditions.trim() || null, footer: form.footerNote.trim() || null,
    }} />
  )

  const save = async (then: "keep" | "send") => {
    setAsked(true)
    if (problems.length > 0) {
      const first = problems[0].field
      document.getElementById(`form-part-${first === "line" || first === "discount" ? (first === "line" ? "lines" : "extra") : first}`)?.scrollIntoView?.({ block: "center", behavior: "smooth" })
      return
    }
    setSaving(then)
    try {
      const saved = await askInvoices<{ id: string }>(invoiceId ? `/api/v1/invoices/${invoiceId}` : "/api/v1/invoices", invoiceId ? "PUT" : "POST", invoiceBody(form, !!invoiceId))
      dirty.current = false
      if (form.monthly && !invoiceId) await askInvoices("/api/v1/recurring-invoices", "POST", monthlyBody(form)).then(() => toast.success(t("form.monthlyMade")), () => toast.error(t("form.monthlyFailed")))
      router.push(`/invoices/${invoiceId ?? saved.id}${then === "send" ? "?send=1" : ""}`)
    } catch (error) {
      toast.error(error instanceof InvoiceRefused && !error.code ? t("form.failed") : refusal(error))
      setSaving(null)
    }
  }

  const back = invoiceId ? `/invoices/${invoiceId}` : "/invoices"
  if (session && !canWrite) return <InvoiceReadOnly back={back} />
  if (failed) return <div className="grid justify-items-center gap-4 py-20 text-center"><p className="text-muted-foreground">{t("card.none")}</p><Button asChild variant="outline"><Link href="/invoices">{t("title")}</Link></Button></div>
  if (!ready) return <div role="status" aria-label={t("loading")} className="grid gap-4 lg:grid-cols-2"><div className="h-96 animate-pulse rounded-[22px] bg-muted" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>

  const recent = offer.recentCompanies
  const draft = status === "draft"
  const part = cn(PANEL, "grid scroll-mt-6 gap-3 p-4 @[600px]:p-5")
  const question = "text-[20px] font-bold leading-tight tracking-tight"
  const row = "flex items-center gap-3 border-t pt-3"
  return (
    <div className="@container" data-testid="invoice-form">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className={cn("h-11 !rounded-xl px-2 text-[15px]", invoiceId && "max-[640px]:mr-auto")}><Link href={back}><ArrowLeft aria-hidden />{t("back")}</Link></Button>
        <h1 className={cn("mr-auto text-2xl font-bold tracking-tight", invoiceId && "max-[640px]:order-last max-[640px]:basis-full")}>{invoiceId ? t("form.editTitle", { number }) : t("form.newTitle")}</h1>
        <HelpButton slug={invoiceId ? "invoice-edit" : "invoice-create"} variant="label" />
      </div>
      <div className="grid items-start gap-4 max-[760px]:pb-36 @[1010px]:grid-cols-[minmax(0,1.28fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4 @container">
          <section className={part} id="form-part-company">
            <h2 className={question}>{t("form.who")}</h2>
            {form.company ? (
              <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-3 py-2.5 dark:border-orange-500/40 dark:bg-orange-500/10" data-testid="form-company">
                <Face name={form.company.name} size="h-10 w-10 text-sm" /><b className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{form.company.name}</b>
                <Button variant="outline" className="h-10 !rounded-xl" onClick={() => { touched.current.delete("voen"); change({ company: null, contactId: "", dealId: "", contractId: "", voen: "" }); touched.current.delete("voen"); setCompanyText("") }}>{t("form.another")}</Button>
              </div>
            ) : <>
              <CompanyPicker id="invoice-company" orgId={orgId} selected={null} text={companyText} onTextChange={setCompanyText} placeholder={t("form.findCompany")} allowCreate onSelect={(company) => { if (company) change({ company: { id: company.id, name: company.name } }) }} />
              {shown.some((one) => one.field === "company") && <p role="alert" data-testid="field-problem" className="text-sm font-medium text-red-700 dark:text-red-400">{t("form.problem.company")}</p>}
              {recent.length > 0 && !companyText.trim() && (
                <div className="grid gap-2 @[600px]:grid-cols-2" data-testid="form-recent">
                  {recent.map((company) => <button key={company.id} type="button" onClick={() => change({ company })} className="flex min-h-[58px] items-center gap-3 rounded-2xl border bg-card px-3 py-2 text-left hover:border-foreground/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Face name={company.name} size="h-10 w-10 text-sm" /><b className="min-w-0 font-semibold leading-snug [overflow-wrap:anywhere]">{company.name}</b></button>)}
                </div>
              )}
            </>}
          </section>

          <section className={part} id="form-part-lines">
            <h2 className={question}>{t("form.what")}</h2>
            <FormLines form={form} products={products} used={offer.usedProducts} problems={shown} onChange={(next) => change({ lines: next })} />
            {shown.some((one) => one.field === "lines") && <p role="alert" data-testid="field-problem" className="text-sm font-medium text-red-700 dark:text-red-400">{t("form.problem.lines")}</p>}
            <div className={row}><label htmlFor="form-vat" className="flex-1"><b className="block font-semibold">{t("form.vat", { rate: vatPercent(form.taxRate) })}</b><span className="text-[14px] text-muted-foreground">{t("form.vatText")}</span></label><Switch id="form-vat" checked={form.includeVat} onCheckedChange={(includeVat) => change({ includeVat })} className="data-[state=checked]:bg-emerald-700" /></div>
          </section>

          <section className={part} id="form-part-due">
            <h2 className={question}>{t("form.when")}</h2>
            <Choice label={t("form.when")} value={form.terms} onChange={(terms) => change({ terms })} options={[...TERMS.map((term) => ({ id: term as string, label: term === "due_on_receipt" ? t("form.atOnce") : t("form.days", { days: Number(term.slice(3)) }) })), { id: "custom", label: t("form.otherDay") }]} />
            {form.terms === "custom"
              ? <Labelled label={t("form.lastDay")} htmlFor="form-due" problem={shown.some((one) => one.field === "due") ? t("form.problem.due") : null}><input id="form-due" type="date" min={form.issueDate} value={form.dueDate} onChange={(event) => change({ dueDate: event.target.value })} className={cn(fieldClass(), "max-w-[220px]")} /></Labelled>
              : <p className="text-[14.5px] text-muted-foreground">{t("form.lastDayIs", { day: dayText(form.dueDate, locale) })}</p>}
            {!invoiceId && <div className={row}><label htmlFor="form-monthly" className="flex-1"><b className="block font-semibold">{t("form.monthly")}</b><span className="text-[14px] text-muted-foreground">{t("form.monthlyText")}</span></label><Switch id="form-monthly" checked={form.monthly} onCheckedChange={(monthly) => change({ monthly })} className="data-[state=checked]:bg-emerald-700" /></div>}
          </section>
          <div id="form-part-extra" className="@container"><FormExtra form={form} problems={shown} onChange={change} /></div>
        </div>

        <div className="grid min-w-0 gap-4 @[1010px]:sticky @[1010px]:top-4">
          <section className={cn(PANEL, "flex flex-wrap items-center gap-2.5 p-4 @[600px]:p-5 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:z-30 max-[760px]:rounded-b-none max-[760px]:px-4 max-[760px]:pb-[calc(12px+env(safe-area-inset-bottom))] max-[760px]:pt-3 max-[760px]:shadow-[0_-1px_0_hsl(var(--border)),0_-14px_30px_-20px_rgb(30_18_8/0.6)]")} data-testid="form-pay">
            <p className="flex basis-full items-baseline justify-between gap-3"><span className="text-muted-foreground">{t("form.toPay")}</span><strong className="whitespace-nowrap text-[24px] font-bold leading-tight tracking-tight tabular-nums min-[761px]:text-[30px]" data-testid="form-total">{money(totals.totalAmount, form.currency)}</strong></p>
            {invoiceId
              ? <><Button className="h-12 flex-1 !rounded-xl text-[15px]" data-testid="form-save" disabled={!!saving} onClick={() => void save("keep")}>{saving === "keep" && <Loader2 className="animate-spin" aria-hidden />}{t("form.save")}</Button>{draft && <Button variant="outline" className="h-12 flex-1 !rounded-xl text-[15px]" data-testid="form-send" disabled={!!saving} onClick={() => void save("send")}><Send aria-hidden />{t("form.checkAndSend")}</Button>}</>
              : <><Button variant="outline" className="h-12 flex-1 !rounded-xl px-3 text-[15px]" data-testid="form-save" disabled={!!saving} onClick={() => void save("keep")}>{saving === "keep" && <Loader2 className="animate-spin" aria-hidden />}{t("form.keepDraft")}</Button><Button data-crm-accent="" className="h-12 flex-1 !rounded-xl px-3 text-[15px]" data-testid="form-send" disabled={!!saving} onClick={() => void save("send")}>{saving === "send" ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{t("form.checkAndSend")}</Button></>}
            {missing.length > 0 && <p className="basis-full text-sm font-medium text-amber-800 dark:text-amber-300" data-testid="form-missing">{t("form.left", { what: missing.join(", ") })}</p>}
          </section>
          <section aria-label={t("card.sheet")} className="grid justify-items-center rounded-[22px] bg-[#dedad6] p-3 @container @[600px]:p-[18px] dark:bg-black/40" data-testid="form-sheet">{sheet}</section>
        </div>
      </div>
      <LeaveGuardDialog guard={guard} />
    </div>
  )
}

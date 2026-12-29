"use client"

/**
 * «Yeni ödəniş» (owner 2026-12-27, docs/mockups/we-pay): three questions — to whom, what for and how much, by which day —
 * and the supplier's own document beside them. A file is read by Da Vinci and an e-qaimə is laid out by itself; what came
 * from the document is marked, and the person checks it against the document.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { ArrowLeft, Check, FileUp, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { CompanyPicker } from "@/components/companies/company-picker"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { Choice, Face, fieldClass, Labelled, localDay, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { typedNumber } from "@/lib/clm/contract-documents"
import { defaultCurrencyCode, getCurrencySymbol } from "@/lib/currency"
import { BILL_READ_ACCEPT, billReadRefusal } from "@/lib/finance/bill-read-file"
import { needsConsent, type PayApproval } from "@/lib/finance/pay/board"
import type { OrderBills } from "@/lib/finance/order-bills"
import type { PayCard } from "@/lib/finance/pay/card"
import { FinanceApiError, useFinanceAccess, useReadBillFile } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { askPay, LINK, PAY_API, PayRefused, usePayWords } from "./kit"
import { EQaimeSheet, PayDocument } from "./pay-document"
import { SimilarBills, type SimilarBill } from "./similar-bills"

const TERMS = [0, 3, 7, 14, 30] as const
interface Form {
  company: { id: string; name: string } | null; companyText: string; title: string; sum: string; currency: string; number: string
  /** Days from today, or the day itself. */
  term: number | "day"; due: string; monthly: boolean; category: string; notes: string; issueDate: string
}
interface Offer { currency: string; rule: PayApproval; approver: string | null; mine: boolean; recent: { id: string; name: string; title: string }[] }
type Problem = "who" | "title" | "sum" | "due" | "number"

const blank = (): Form => ({ company: null, companyText: "", title: "", sum: "", currency: defaultCurrencyCode(), number: "", term: 7, due: localDay(7), monthly: false, category: "", notes: "", issueDate: "" })
const sumOf = (text: string): number => { const read = typedNumber(text); return read !== null && read > 0 ? Math.round(read * 100) / 100 : 0 }
const cell = (value: number): string => (value ? value.toFixed(2).replace(/\.00$/, "").replace(".", ",") : "")

export function PaymentForm() {
  const words = usePayWords()
  const { t, money, day, refusal } = words
  const router = useRouter()
  const params = useSearchParams()
  const { data: session } = useSession()
  const orgId = (session?.user as { organizationId?: string } | undefined)?.organizationId
  const { canWrite } = useFinanceAccess()
  const of = params?.get("of") ?? null
  const copy = params?.get("copy") ?? null
  const from = of ?? copy
  /** The supplier order the bill is for: what it says stands in the form already. */
  const orderId = params?.get("order") ?? null
  const [purchase, setPurchase] = useState<OrderBills["order"] | null>(null)
  const [form, setForm] = useState<Form>(() => ({ ...blank(), monthly: params?.get("monthly") === "1" }))
  const [offer, setOffer] = useState<Offer | null>(null)
  const [card, setCard] = useState<PayCard | null | "none">(null)
  const [file, setFile] = useState<File | null>(null)
  const [marked, setMarked] = useState<ReadonlySet<keyof Form>>(new Set())
  const [filled, setFilled] = useState<number | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const [numberProblem, setNumberProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState<"add" | "draft" | null>(null)
  const [similar, setSimilar] = useState<SimilarBill[] | null>(null)
  const [extra, setExtra] = useState(false)
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const dirty = useRef(false)
  const guard = useLeaveGuard(() => dirty.current)
  const reader = useReadBillFile()

  const change = useCallback((next: Partial<Form>) => {
    dirty.current = true
    if (next.number !== undefined) setNumberProblem(null)
    setMarked((before) => (Object.keys(next).some((key) => before.has(key as keyof Form)) ? new Set([...before].filter((key) => !(key in next))) : before))
    setForm((before) => ({ ...before, ...next }))
  }, [])

  useEffect(() => {
    let live = true
    askPay<Offer>(`${PAY_API}/offer`).then((answer) => { if (!live) return; setOffer(answer); if (!from) setForm((before) => (dirty.current ? before : { ...before, currency: answer.currency })) }, () => {})
    return () => { live = false }
  }, [from])
  useEffect(() => {
    if (!orderId) return
    let live = true
    askPay<OrderBills>(`/api/finance/payables/orders/${orderId}`).then(({ order }) => {
      if (!live) return
      setPurchase(order)
      if (from || dirty.current) return
      const left = Math.max(0, (order.received > order.billed ? order.received : order.ordered) - order.billed)
      setForm((before) => ({ ...before, company: { id: order.supplier.id, name: order.supplier.name }, companyText: "", title: order.title, sum: cell(Math.round(left * 100) / 100), currency: order.currency }))
    }, () => {})
    return () => { live = false }
  }, [orderId, from])
  useEffect(() => {
    if (!from) return
    let live = true
    askPay<PayCard>(`${PAY_API}/${from}`).then((answer) => {
      if (!live) return
      const { row } = answer
      setCard(answer)
      setForm((before) => ({
        ...before, company: row.party.companyId ? { id: row.party.companyId, name: row.party.name } : null, companyText: row.party.companyId ? "" : row.party.name, title: row.title, sum: cell(row.total), currency: row.currency, category: answer.category ?? "", notes: copy ? "" : answer.notes ?? "",
        ...(copy ? {} : { number: row.number, issueDate: row.kind === "order" ? "" : answer.issueDate, ...(row.dueDate ? { term: "day" as const, due: row.dueDate } : row.kind === "eqaime" ? {} : { term: "day" as const, due: "" }) }),
      }))
      if (row.kind === "eqaime" && !copy) { setMarked(new Set(["company", "companyText", "title", "sum", "number"])); setFilled(4) }
    }, () => { if (live) setCard("none") })
    return () => { live = false }
  }, [from, copy])

  const kind = of && card && card !== "none" ? card.row.kind : "bill"
  const inWork = !!of && !!card && card !== "none" && card.row.group !== "new"
  const eqaime = card && card !== "none" && of ? card.eqaime : null
  const sum = sumOf(form.sum)
  const vendorName = (form.company?.name ?? form.companyText).trim()
  const problems = useMemo(() => {
    const found: Problem[] = []
    if (!vendorName) found.push("who")
    if (!form.title.trim()) found.push("title")
    if (sum <= 0) found.push("sum")
    if (kind !== "order" && form.monthly && !form.due) found.push("due")
    return found
  }, [vendorName, form.title, form.due, form.monthly, sum, kind])
  const wrong = (problem: Problem) => asked && problems.includes(problem)
  const asks = !!offer && !offer.mine && !inWork && sum > 0 && (kind === "order" || needsConsent({ total: sum, currency: form.currency }, offer.rule, offer.currency))

  const take = async (chosen: File) => {
    setReadFailed(null)
    const refused = billReadRefusal(chosen)
    if (refused) return setReadFailed(t(`refused.${refused}`))
    setFile(chosen)
    dirty.current = true
    try {
      const { values, vendor } = await reader.mutateAsync(chosen)
      const next: Partial<Form> = {}
      if (vendor) next.company = vendor
      else if (values.vendorName) { next.company = null; next.companyText = values.vendorName }
      if (values.title) next.title = values.title
      if (values.totalAmount) next.sum = cell(Number(values.totalAmount))
      if (values.currency) next.currency = values.currency
      if (values.billNumber) next.number = values.billNumber
      if (values.issueDate) next.issueDate = values.issueDate
      if (values.dueDate) { next.due = values.dueDate; next.term = "day" }
      setForm((before) => ({ ...before, ...next }))
      setMarked(new Set(Object.keys(next) as (keyof Form)[]))
      setFilled(Object.keys(values).length)
    } catch (error) {
      setFilled(null)
      const code = error instanceof FinanceApiError ? error.code : undefined
      setReadFailed(code && t.has(`refused.${code}`) ? t(`refused.${code}`) : t("form.readFailed"))
    }
  }

  const save = async (how: "add" | "draft", evenIfSimilar = false) => {
    setAsked(true)
    // A draft is kept with what there is; three answers are needed all the same to know what it is.
    if (problems.length > 0) { document.getElementById(`part-${problems[0] === "title" || problems[0] === "sum" ? "what" : problems[0]}`)?.scrollIntoView?.({ block: "center", behavior: "smooth" }); return }
    setSaving(how)
    try {
      const body = {
        vendorId: form.company?.id ?? null, vendorName, title: form.title.trim(), amount: sum, currency: form.currency, number: form.number.trim() || null, issueDate: form.issueDate || null, dueDate: form.due || null,
        category: form.category.trim() || null, notes: form.notes.trim() || null, draft: how === "draft", monthly: form.monthly, ...(purchase ? { purchaseOrderId: purchase.id } : {}), ...(kind === "eqaime" ? { eqaimeId: of!.slice(7), evenIfSimilar } : of && card && card !== "none" ? { version: card.version } : {}),
      }
      const { key } = of && kind !== "eqaime" ? await askPay<{ key: string }>(`${PAY_API}/${of}`, "PUT", body) : await askPay<{ key: string }>(PAY_API, "POST", body)
      dirty.current = false
      if (file && key.startsWith("bill-")) {
        const upload = new FormData()
        upload.append("file", file)
        const response = await fetch(`/api/finance/payables/${key.slice(5)}/files`, { method: "POST", body: upload }).catch(() => null)
        if (!response?.ok) toast.warning(t("form.fileLeft"))
      }
      toast.success(how === "draft" ? t("form.draftKept") : inWork ? t("form.saved") : asks ? t("form.asked", { name: offer?.approver ?? t("card.management") }) : t("form.added"))
      router.push(how === "draft" ? "/finance/pay" : `/finance/pay/${key}`)
    } catch (error) {
      if (error instanceof PayRefused && error.code === "SIMILAR_BILL") setSimilar((error.details.bills ?? []) as SimilarBill[])
      else if (error instanceof PayRefused && error.code === "NUMBER_TAKEN") { setNumberProblem(refusal(error)); document.getElementById("part-what")?.scrollIntoView?.({ block: "center", behavior: "smooth" }) }
      else toast.error(refusal(error))
      setSaving(null)
    }
  }

  const back = inWork ? `/finance/pay/${of}` : "/finance/pay"
  if (session && !canWrite) return <div className="grid justify-items-center gap-4 py-20 text-center"><p className="text-muted-foreground">{t("form.readOnly")}</p><Button asChild variant="outline"><Link href="/finance/pay">{t("title")}</Link></Button></div>
  if (card === "none") return <div className="grid justify-items-center gap-4 py-20 text-center"><p className="text-muted-foreground">{t("card.none")}</p><Button asChild variant="outline"><Link href="/finance/pay">{t("title")}</Link></Button></div>
  if (from && !card) return <div role="status" aria-label={t("loading")} className="grid gap-4 lg:grid-cols-2"><div className="h-96 animate-pulse rounded-[22px] bg-muted" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>

  const part = cn(PANEL, "grid grid-cols-[minmax(0,1fr)] scroll-mt-6 gap-3.5 p-4 @[600px]:p-5")
  const question = "flex flex-wrap items-center gap-x-2.5 text-[20px] font-bold leading-tight tracking-tight"
  const mark = (...fields: (keyof Form)[]) => (fields.some((field) => marked.has(field)) ? <span data-testid="from-document" className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[13px] font-bold tracking-normal text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t(eqaime ? "form.fromEqaime" : "form.fromFile")}</span> : null)
  const reading = reader.isPending
  const currencies = [...new Set([offer?.currency ?? form.currency, "AZN", "USD", "EUR", form.currency])]
  const stored = card && of ? card.files[0] : null
  const recent = offer?.recent ?? []
  const missing = [problems.includes("who") && t("form.need.who"), problems.includes("title") && t("form.need.title"), problems.includes("sum") && t("form.need.sum")].filter((one): one is string => !!one)

  return (
    <div className="@container" data-testid="payment-form">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="h-11 !rounded-xl px-2 text-[15px]"><Link href={back}><ArrowLeft aria-hidden />{t("back")}</Link></Button>
        <h1 className="mr-auto text-2xl font-bold tracking-tight">{t(inWork ? "form.editTitle" : of ? "form.checkTitle" : "form.newTitle")}</h1>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 max-[760px]:pb-40 @[960px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @container">
          {kind !== "order" && !inWork && (
            <section
              data-testid="read-file" data-step={reading ? "reading" : filled !== null ? "done" : "idle"} onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); const chosen = event.dataTransfer.files[0]; if (chosen && !eqaime) void take(chosen) }}
              className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[19px] border-2 border-orange-200 bg-orange-50 px-[18px] py-4 dark:border-orange-500/40 dark:bg-orange-500/10", filled === null && !reading && "border-dashed", (over || (params?.get("read") === "1" && filled === null)) && "border-orange-600")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/modules/davinci.svg" alt="" className="h-11 w-11 shrink-0" />
              <p className="min-w-0 flex-[1_1_220px]"><b className="block text-base font-semibold">{t(reading ? "form.reading" : filled === null ? "form.fileAsk" : eqaime ? "form.eqaimeRead" : "form.fileRead")}</b><span className={cn("block text-[14px] leading-relaxed", readFailed ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground")} role={readFailed ? "alert" : undefined}>{readFailed ?? (reading ? file?.name : t(filled === null ? "form.fileText" : "form.checkMarked"))}</span></p>
              {!eqaime && !reading && <Button variant="outline" className="h-11 !rounded-xl border-orange-300 text-[15px]" data-testid="choose-file" onClick={() => picker.current?.click()}><FileUp aria-hidden />{t(filled === null ? "form.choose" : "form.chooseAnother")}</Button>}
              {reading && <Loader2 className="h-6 w-6 animate-spin text-orange-700 motion-reduce:animate-none" aria-hidden />}
              <input ref={picker} type="file" hidden accept={BILL_READ_ACCEPT} data-testid="file-input" onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) void take(chosen); event.target.value = "" }} />
            </section>
          )}

          {purchase && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-emerald-50 px-4 py-3 text-[15px] dark:bg-emerald-500/10" data-testid="form-order"><b>{t("order.for", { number: purchase.number })}</b><span className="text-muted-foreground">{t("order.forText", { ordered: money(purchase.ordered, purchase.currency), received: money(purchase.received, purchase.currency) })}</span></p>}

          <section className={part} id="part-who">
            <h2 className={question}>{t("form.who")}{mark("company", "companyText")}</h2>
            {form.company ? (
              <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-3 py-2.5 dark:border-orange-500/40 dark:bg-orange-500/10" data-testid="form-supplier">
                <Face name={form.company.name} size="h-10 w-10 text-sm" /><b className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{form.company.name}</b>
                <Button variant="outline" className="h-10 !rounded-xl" onClick={() => change({ company: null, companyText: "" })}>{t("form.another")}</Button>
              </div>
            ) : <>
              <CompanyPicker id="pay-supplier" orgId={orgId} selected={null} text={form.companyText} onTextChange={(companyText) => change({ companyText })} placeholder={t("form.find")} source="/api/finance/payables/suppliers" allowCreate unlinkedHint={t("form.noCard")} onSelect={(company) => { if (company) change({ company: { id: company.id, name: company.name }, companyText: "" }) }} />
              {wrong("who") && <p role="alert" data-testid="field-problem" className="text-sm font-medium text-red-700 dark:text-red-400">{t("form.problem.who")}</p>}
              {recent.length > 0 && !form.companyText.trim() && (
                <div className="grid gap-2 @[560px]:grid-cols-2" data-testid="form-recent">
                  {recent.map((one) => <button key={one.id} type="button" onClick={() => change({ company: { id: one.id, name: one.name } })} className="flex min-h-[58px] items-center gap-3 rounded-2xl border bg-card px-3 py-2 text-left hover:border-foreground/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Face name={one.name} size="h-10 w-10 text-sm" /><span className="min-w-0"><b className="block font-semibold leading-snug [overflow-wrap:anywhere]">{one.name}</b><span className="block truncate text-[13.5px] text-muted-foreground">{one.title}</span></span></button>)}
                </div>
              )}
            </>}
          </section>

          <section className={part} id="part-what">
            <h2 className={question}>{t("form.whatAndHow")}{mark("title", "sum")}</h2>
            <Labelled label={t("form.what")} htmlFor="pay-title" problem={wrong("title") ? t("form.problem.title") : null}><input id="pay-title" data-testid="pay-title" value={form.title} maxLength={300} placeholder={t("form.whatPlaceholder")} onChange={(event) => change({ title: event.target.value })} className={fieldClass(false, wrong("title"))} /></Labelled>
            <Labelled label={t("form.sum")} htmlFor="pay-amount" problem={wrong("sum") ? t("pay.sumNeeded") : null}>
              <div className="flex flex-wrap items-center gap-2.5"><input id="pay-amount" data-testid="pay-amount" inputMode="decimal" autoComplete="off" value={form.sum} placeholder="0" onChange={(event) => change({ sum: event.target.value })} className={cn(fieldClass(false, wrong("sum")), "min-h-[54px] w-auto min-w-0 flex-[1_1_180px] text-2xl font-bold tracking-tight tabular-nums")} /><Choice label={t("file.currency")} value={form.currency} onChange={(currency) => change({ currency })} options={currencies.map((code) => ({ id: code, label: getCurrencySymbol(code) }))} /></div>
            </Labelled>
            {kind !== "order" && <Labelled label={t("form.number")} htmlFor="pay-number" problem={numberProblem}><input id="pay-number" data-testid="pay-number" value={form.number} maxLength={50} onChange={(event) => change({ number: event.target.value })} className={fieldClass(false, !!numberProblem)} /></Labelled>}
          </section>

          {kind !== "order" && (
            <section className={part} id="part-due">
              <h2 className={question}>{t("form.when")}{mark("due")}</h2>
              <Choice label={t("form.when")} value={form.term === "day" ? "day" : String(form.term)} onChange={(id) => change(id === "day" ? { term: "day" } : { term: Number(id), due: localDay(Number(id)) })} options={[...TERMS.map((days) => ({ id: String(days), label: days === 0 ? t("today") : t("form.days", { days }) })), { id: "day", label: t("otherDay") }]} />
              {form.term === "day"
                ? <Labelled label={t("form.lastDay")} htmlFor="pay-due" problem={wrong("due") ? t("form.problem.due") : null}><input id="pay-due" type="date" data-testid="pay-due" value={form.due} onChange={(event) => change({ due: event.target.value })} className={cn(fieldClass(false, wrong("due")), "max-w-[220px]")} /></Labelled>
                : <p className="text-[14.5px] text-muted-foreground">{t("form.lastDayIs", { day: day(form.due) })}</p>}
              {!(card && of && card.monthlyId) && <div className="flex items-center gap-3 border-t pt-3.5"><label htmlFor="pay-monthly" className="flex-1"><b className="block font-semibold">{t("form.monthly")}</b><span className="text-[14px] text-muted-foreground">{t("form.monthlyText")}</span></label><Switch id="pay-monthly" checked={form.monthly} onCheckedChange={(monthly) => change({ monthly })} className="data-[state=checked]:bg-emerald-700" /></div>}
            </section>
          )}
          {kind !== "order" && (extra || form.category || form.notes
            ? <section className={part}>
              <h2 className={question}>{t("form.more")}</h2>
              <div className="grid gap-3.5 @[560px]:grid-cols-2">
                <Labelled label={t("facts.category")} htmlFor="pay-category"><input id="pay-category" value={form.category} maxLength={100} placeholder={t("form.categoryPlaceholder")} onChange={(event) => change({ category: event.target.value })} className={fieldClass()} /></Labelled>
                <Labelled label={t("form.issued")} htmlFor="pay-issued"><input id="pay-issued" type="date" value={form.issueDate} onChange={(event) => change({ issueDate: event.target.value })} className={fieldClass()} /></Labelled>
              </div>
              <Labelled label={t("facts.notes")} htmlFor="pay-notes"><textarea id="pay-notes" rows={2} maxLength={2000} value={form.notes} onChange={(event) => change({ notes: event.target.value })} className={cn(fieldClass(), "resize-y [field-sizing:content]")} /></Labelled>
            </section>
            : <button type="button" className={cn(LINK, "justify-self-start px-1 py-1.5 text-[15px]")} data-testid="form-more" onClick={() => setExtra(true)}>{t("form.moreAsk")}</button>)}
        </div>

        <div className="grid min-w-0 gap-4 @[960px]:sticky @[960px]:top-4">
          <section className={cn(PANEL, "flex flex-wrap items-center gap-2.5 p-4 @[600px]:p-5 max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:z-30 max-[760px]:rounded-b-none max-[760px]:px-4 max-[760px]:pb-[calc(12px+env(safe-area-inset-bottom))] max-[760px]:pt-3 max-[760px]:shadow-[0_-1px_0_hsl(var(--border)),0_-14px_30px_-20px_rgb(30_18_8/0.6)]")} data-testid="form-bar">
            <p className="flex basis-full items-baseline justify-between gap-3"><span className="text-muted-foreground">{t("form.toPay")}</span><strong className="whitespace-nowrap text-[24px] font-bold leading-tight tracking-tight tabular-nums min-[761px]:text-[30px]" data-testid="form-total">{money(sum, form.currency)}</strong></p>
            {inWork
              ? <Button data-crm-accent="" className="h-12 flex-1 !rounded-xl text-[15px]" data-testid="form-save" disabled={!!saving} onClick={() => void save("add")}>{saving && <Loader2 className="animate-spin" aria-hidden />}{t("save")}</Button>
              : <><Button variant="outline" className="h-12 flex-1 !rounded-xl px-3 text-[15px]" data-testid="form-draft" disabled={!!saving || reading} onClick={() => void save("draft")}>{saving === "draft" && <Loader2 className="animate-spin" aria-hidden />}{t("form.keepDraft")}</Button><Button data-crm-accent="" className="h-12 flex-[1.3] !rounded-xl px-3 text-[15px]" data-testid="form-save" disabled={!!saving || reading} onClick={() => void save("add")}>{saving === "add" ? <Loader2 className="animate-spin" aria-hidden /> : asks ? <Send aria-hidden /> : <Check aria-hidden />}{t(asks ? "form.send" : "form.add")}</Button></>}
            {missing.length > 0 ? <p className="basis-full text-sm font-medium text-amber-800 dark:text-amber-300" data-testid="form-missing">{t("form.left", { what: missing.join(", ") })}</p>
              : asks && <p className="basis-full text-sm text-muted-foreground" data-testid="form-asks">{t("form.willAgree", { name: offer?.approver ?? t("card.management") })}</p>}
          </section>
          <section aria-label={t("document.name")} className="grid justify-items-center rounded-[22px] bg-[#dedad6] p-3 @container @[600px]:p-[18px] dark:bg-black/40">
            {file ? <PayDocument source={{ file, name: file.name, mime: file.type || (/\.pdf$/i.test(file.name) ? "application/pdf" : "image/jpeg") }} />
              : stored ? <PayDocument source={{ name: stored.name, mime: stored.mime, url: `/api/finance/payables/${of!.slice(5)}/files/${stored.id}` }} />
              : eqaime ? eqaime.pdf ? <PayDocument source={{ name: `${eqaime.number}.pdf`, mime: "application/pdf", url: `/api/finance/e-qaime/${eqaime.id}/pdf` }} /> : <EQaimeSheet invoice={eqaime} />
              : <div className="grid min-h-[260px] w-full max-w-[680px] content-center justify-items-center gap-3 rounded-2xl bg-card p-6 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/documents/archive.svg" alt="" className="h-12 w-12" /><b className="text-[17px] font-semibold">{t("document.here")}</b><p className="max-w-[44ch] text-sm text-muted-foreground">{t("document.hereText")}</p>
              </div>}
          </section>
        </div>
      </div>
      <LeaveGuardDialog guard={guard} />
      {similar && <SimilarBills bills={similar} onClose={() => setSimilar(null)} onAnother={() => { setSimilar(null); void save("add", true) }} onSame={async (bill) => { try { await askPay(`/api/finance/e-qaime/${of!.slice(7)}/bill`, "POST", { billId: bill.id }); dirty.current = false; toast.success(t("similar.tied")); router.push(`/finance/pay/bill-${bill.id}`) } catch (error) { toast.error(refusal(error)) } }} />}
    </div>
  )
}

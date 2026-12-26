"use client"

/**
 * A CRM invoice and the books (ERP card 036; rules CH-04, CH-04a, CH-05, CH-07a, CH-08): how much of it is paid and how much is shipped, one press for the
 * rest of each, and the documents behind them. Drawn where the organization has «Бухгалтерия» and this person sees it; a payment
 * the CRM took before is brought into the books from here.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, CircleDashed, Trash2 } from "lucide-react"
import { paymentPage } from "@/components/erp/payment-state"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { GO } from "@/components/erp/payment-parts"
import { Block, Picture, Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText, DOCUMENT_PAGES } from "@/lib/erp/documents"
import type { InvoiceWork } from "@/lib/erp/crm-invoice-store"
import { comesIn } from "@/lib/erp/money-documents"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

const figure = (sum: string) => formatFigure(sum, SCALE.money)
const isSome = (sum: string) => /[1-9]/.test(sum)
/** The states a person may set by hand while no sale names the invoice (rule CH-05). */
export const HAND_STATES = ["draft", "sent", "partially_paid", "paid", "cancelled"] as const

function Bar({ name, part, whole, tone, testId }: { name: string; part: string; whole: string; tone: string; testId: string }) {
  const [a, b] = [toUnits(part, SCALE.money), toUnits(whole, SCALE.money)]
  const share = b > 0n ? Math.min(100, Number((a * 100n) / b)) : 0
  return (
    <div data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4"><b>{name}</b><span className="tabular-nums text-muted-foreground">{figure(part)} / {figure(whole)} ₼</span></div>
      <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", tone)} style={{ width: `${share}%` }} /></div>
    </div>
  )
}
const BIG = "flex min-h-28 flex-col items-start gap-2 rounded-2xl p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** What the books know of the invoice; null — there are none here, or they are closed to this person. */
export function useInvoiceWork(invoiceId: string) {
  const has = useOrgModules().has("accounting")
  const [data, setData] = useState<{ work: InvoiceWork; mayPay: boolean; maySell: boolean } | null>(null)
  const [closed, setClosed] = useState(false)
  const [again, setAgain] = useState(0)
  const read = useCallback(() => setAgain((before) => before + 1), [])
  useEffect(() => {
    if (!has || !invoiceId) return
    let live = true
    erpRequest<{ work: InvoiceWork; mayPay: boolean; maySell: boolean }>(`/crm-invoices/${encodeURIComponent(invoiceId)}`).then((next) => { if (live) { setData(next); setClosed(false) } }).catch(() => { if (live) setClosed(true) })
    return () => { live = false }
  }, [again, has, invoiceId])
  return { data: has ? data : null, /** Nothing of the books is drawn: the page looks as it did. */ without: !has || closed, read }
}

export function InvoiceBooks({ invoiceId, books, state, onChanged }: { invoiceId: string; books: NonNullable<ReturnType<typeof useInvoiceWork>["data"]>; state: string; onChanged: () => void }) {
  const t = useTranslations("invoices.books")
  const states = useTranslations("invoices.status")
  const problemText = useErpProblem()
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const { work, mayPay, maySell } = books
  const pay = (kind: "bank_in" | "cash_in", payment = "") => `${paymentPage(kind)}?operation=customer_payment&crmInvoice=${encodeURIComponent(invoiceId)}${payment ? `&crmPayment=${encodeURIComponent(payment)}` : ""}`
  const waiting = work.payments.filter((one) => !one.document)
  const set = async (status: string) => {
    if (busy || status === state) return
    setBusy(true)
    setFailed("")
    try {
      const response = await fetch(`/api/v1/invoices/${encodeURIComponent(invoiceId)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) })
      const body = (await response.json().catch(() => ({}))) as { code?: string }
      if (!response.ok) throw new ErpError(body.code ?? "FAILED", response.status, {})
      onChanged()
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const row = (key: string, picture: string, from: "warehouse" | "accounting", name: string, under: string, sum: string, href: string, on: "draft" | "posted" | "marked", money = false) => {
    const Icon = on === "posted" ? Check : on === "marked" ? Trash2 : CircleDashed
    return (
      <li key={key}><Link href={href} className={cn("flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl p-2 hover:bg-muted/60", on === "marked" && "text-muted-foreground line-through")} data-testid={`books-${key}`}>
        <Picture name={picture} from={from} size="sm" />
        <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{name}</b><span className="flex items-center gap-1.5 text-sm text-muted-foreground"><Icon className={cn("size-3.5", on === "posted" && "text-emerald-600")} aria-hidden />{under}</span></span>
        <b className={cn("ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums", money && on === "posted" && "text-emerald-700 dark:text-emerald-300")}>{money ? "+" : ""}{figure(sum)}</b>
      </Link></li>
    )
  }
  const documents = [
    ...work.payments.flatMap((one) => (one.document ? [row(one.document.id, comesIn(one.document.kind) && one.document.kind === "cash_in" ? "cash" : "in", "accounting", t("payment", { number: one.document.number }), documentDateText(one.document.date).slice(0, 10), one.amount, `${paymentPage(one.document.kind, one.document.id)}`, one.document.state, true)] : [])),
    ...work.sales.map((sale) => row(sale.id, "sale", "warehouse", t("sale", { number: sale.number }), documentDateText(sale.date).slice(0, 10), sale.total, `${DOCUMENT_PAGES.sale}/${sale.id}`, sale.state)),
  ]
  return (
    <div className="grid gap-4" data-testid="invoice-books">
      <Block side={!work.inBooks && (
        <label className="flex items-center gap-2 text-sm text-muted-foreground"><span>{t("state")}</span>
          <select value={(HAND_STATES as readonly string[]).includes(state) ? state : ""} disabled={busy} onChange={(event) => event.target.value && void set(event.target.value)} className="h-9 rounded-lg border border-input bg-background px-2 text-foreground" data-testid="invoice-state">
            {!(HAND_STATES as readonly string[]).includes(state) && <option value="">{states(state as never)}</option>}
            {HAND_STATES.map((one) => <option key={one} value={one}>{states(one)}</option>)}
          </select></label>
      )} title={t("title")}>
        <div className="grid gap-4 md:grid-cols-2"><Bar name={t("came")} part={work.paid} whole={work.total} tone="bg-emerald-600" testId="invoice-came" /><Bar name={t("left")} part={work.shipped} whole={work.total} tone="bg-primary" testId="invoice-left" /></div>
        {failed && <p className="mt-3 rounded-xl bg-destructive/8 px-4 py-3 text-destructive" role="alert" data-testid="books-failed">{failed}</p>}
        {work.closed && <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="books-closed">{t(`closed.${work.closed}`)}</p>}
        {(mayPay || maySell) && (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {mayPay && !work.closed && (isSome(work.left)
              ? <Button asChild className={cn(BIG, "h-auto justify-start whitespace-normal font-normal")}><Link href={pay("bank_in")} data-testid="invoice-pay"><Picture name="in" from="accounting" /><b className="text-lg leading-tight">{t("take")}</b><span className="text-sm leading-snug">{isSome(work.leftVat) ? t("restVat", { sum: figure(work.left), vat: figure(work.leftVat) }) : t("rest", { sum: figure(work.left) })}</span></Link></Button>
              : <div className={cn(BIG, "bg-emerald-600/12")} data-testid="invoice-paid"><Picture name="in" from="accounting" /><b className="text-lg leading-tight">{t("paidWhole")}</b></div>)}
            {maySell && (work.waits.lines > 0
              ? <Link href={`${DOCUMENT_PAGES.sale}/new?invoice=${encodeURIComponent(invoiceId)}`} className={cn(BIG, "bg-muted/60 hover:bg-muted")} data-testid="invoice-ship"><Picture name="sale" /><b className="text-lg leading-tight">{t("ship")}</b><span className="text-sm leading-snug text-muted-foreground">{t(work.waits.unit ? "waits" : "waitsLines", { lines: work.waits.lines, quantity: formatFigure(work.waits.quantity, SCALE.quantity).replace(/[.,]?0+$/, ""), unit: work.waits.unit })}</span></Link>
              : <div className={cn(BIG, "bg-muted/60")} data-testid="invoice-shipped-whole"><Picture name="sale" /><b className="text-lg leading-tight">{t(work.sales.length ? "shippedWhole" : "nothingToShip")}</b></div>)}
          </div>
        )}
        {mayPay && !work.closed && isSome(work.left) && <p className="mt-2.5 text-sm"><Link href={pay("cash_in")} className={cn("font-semibold hover:underline", GO)} data-testid="invoice-pay-cash">{t("takeCash")}</Link></p>}
      </Block>
      {waiting.length > 0 && !work.closed && (
        <Block title={t("waiting")} side={<Tag tone="hot">{t("waitingCount", { count: waiting.length })}</Tag>} testId="invoice-waiting">
          <p className="mb-3 text-muted-foreground">{t("waitingText")}</p>
          <ul className="grid gap-2.5">{waiting.map((one) => (
            <li key={one.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl bg-muted/60 p-3">
              <Picture name={one.method === "cash" ? "cash" : "in"} from="accounting" size="sm" /><span className="min-w-0 flex-1 basis-40"><b className="block tabular-nums">{figure(one.amount)} ₼</b><span className="text-sm text-muted-foreground">{one.date.split("-").reverse().join(".")}</span></span>
              {mayPay && <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={pay(one.method === "cash" ? "cash_in" : "bank_in", one.id)} data-testid={`take-${one.id}`}>{t("bring")}</Link></Button>}
            </li>
          ))}</ul>
        </Block>
      )}
      {documents.length > 0 && <Block title={t("documents")} testId="invoice-documents"><ul className="grid gap-1">{documents}</ul></Block>}
    </div>
  )
}

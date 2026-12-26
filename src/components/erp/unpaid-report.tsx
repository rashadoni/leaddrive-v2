"use client"

/**
 * «Счета, которые не оплатили» (ERP card 037, rule T-04) with the papers of the cash desk beside them (rules D-39–D-42, B-901; the owner's
 * pictures docs/mockups/erp-debts-cash): whom to remind about an invoice, the cash book, the sheets a document prints. The invoices are of the
 * CRM: whoever does not see them there does not see them here.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { CashBookCard } from "@/components/erp/cash-book"
import { Bar, GREEN, LedgerPage, LINK, none, Refused, shareOf, useSome, Waiting } from "@/components/erp/ledger-parts"
import { REPORTS_PAGE } from "@/components/erp/ledger-state"
import { figure } from "@/components/erp/payment-parts"
import { paymentPage } from "@/components/erp/payment-state"
import { PrintLanguageSwitch, printAddress, usePrintLanguage } from "@/components/erp/print-parts"
import { ReportFrame } from "@/components/erp/report-frame"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK, LookSwitch, Picture, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { UnpaidInvoice } from "@/lib/erp/debt-reports"
import type { UnpaidReport } from "@/lib/erp/debt-reports-store"
import { unpaidSheet, type DebtSheetRow } from "@/lib/erp/debt-sheets"
import type { PrintForm } from "@/lib/erp/print-forms"
import type { PrintedLast } from "@/lib/erp/print-forms-store"
import type { Words } from "@/lib/erp/report-sheet"
import { cn } from "@/lib/utils"

export const UNPAID_PAGE = `${REPORTS_PAGE}/unpaid`
interface Answer { unpaid: UnpaidReport; mayPay: boolean }
const CURRENCY: Record<string, string> = { AZN: "₼", USD: "$", EUR: "€" }
const inMoney = (sum: string, currency: string) => `${figure(sum)} ${CURRENCY[currency] ?? currency}`

export function UnpaidReportPage() {
  const [look, setLook] = useLook()
  const counterparty = useSearchParams().get("counterparty") ?? ""
  const problemText = useErpProblem()
  const [answer, setAnswer] = useState<{ of: string; read: Answer } | null>(null)
  const [failed, setFailed] = useState<{ code: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    try {
      const read = await erpRequest<Answer>(`/reports/unpaid${counterparty ? `?${new URLSearchParams({ counterparty })}` : ""}`)
      setAnswer({ of: counterparty, read }); setFailed(null)
    } catch (error) { setFailed({ code: error instanceof ErpError ? error.code : "", text: problemText(error) }) } finally { setBusy(false) }
  }, [counterparty, problemText])
  useEffect(() => { void load() }, [load])
  const read = answer?.of === counterparty ? answer.read : null
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return look === "sheet"
    ? <UnpaidTable read={read} busy={busy} failed={failed?.text ?? ""} onForm={() => void load()} looks={looks} counterparty={counterparty} />
    : <UnpaidSimple read={read} failed={failed} looks={looks} counterparty={counterparty} />
}

function UnpaidSimple({ read, failed, looks, counterparty }: { read: Answer | null; failed: { code: string; text: string } | null; looks: ReactNode; counterparty: string }) {
  const t = useTranslations("erpWork.unpaid")
  const invoices = read?.unpaid.invoices ?? []
  const { some, more } = useSome(invoices, 6)
  const totals = read?.unpaid.totals ?? []
  return (
    <LedgerPage picture="sale" title={t("title")} text={read && (invoices.length ? t("waiting", { count: invoices.length, sum: totals.map((one) => inMoney(one.left, one.currency)).join(" · ") }) : t("none"))} guide="unpaid" looks={looks} testId="unpaid">
      <div className="grid items-stretch gap-4 @[66rem]:grid-cols-2">
        <section className={cn(BLOCK, "flex flex-col", invoices.length > 0 && invoices.length < 3 && "@[66rem]:self-start")} data-testid="unpaid-invoices">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-extrabold leading-tight">{counterparty && read ? read.unpaid.counterpartyName || t("nobody") : t("invoices")}</h2>{counterparty && <Button asChild variant="outline" className="min-h-10"><Link href={UNPAID_PAGE} data-testid="unpaid-all">{t("tellAll")}</Link></Button>}</div>
          {failed ? failed.code === "INVOICES_CLOSED" ? <p className="rounded-2xl bg-muted/60 p-4 leading-snug text-muted-foreground" data-testid="unpaid-closed">{t("closed")}</p> : <Refused text={failed.text} /> : !read ? <Waiting /> : invoices.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl bg-emerald-600/12 px-4 py-10 text-center" data-testid="unpaid-none"><Picture name="documents/signed" /><b className="text-lg leading-tight">{t("none")}</b></div>
          ) : (
            <><ul className={cn("grid gap-3", some.length > 2 && !more && "@[66rem]:flex-1 @[66rem]:auto-rows-fr")}>{some.map((one) => <Invoice key={one.id} invoice={one} today={read.unpaid.today} mayPay={read.mayPay} />)}</ul>{more}</>
          )}
        </section>
        <CashBookCard />
      </div>
      <PrintTiles />
    </LedgerPage>
  )
}

function Invoice({ invoice, today, mayPay }: { invoice: UnpaidInvoice; today: string; mayPay: boolean }) {
  const t = useTranslations("erpWork.unpaid")
  const { day } = useDays(today, true)
  const { lateDays, phone, email } = invoice
  const PILL = "min-h-10 max-w-full rounded-full px-4"
  return (
    <li className="flex flex-col justify-between rounded-2xl bg-muted/60 p-3.5" data-testid={`unpaid-${invoice.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-40"><b className="block break-words text-[1.05rem] leading-snug">{invoice.counterpartyName || t("nobody")}</b><Link href={`/invoices/${invoice.id}`} className={cn(LINK, "text-sm")}>{t("invoice", { number: invoice.number })}</Link><span className="text-sm text-muted-foreground"> · {invoice.due ? t("until", { day: day(invoice.due) }) : t("noDue")}</span></span>
        {lateDays !== null && <Tag tone={lateDays > 0 ? "bad" : lateDays === 0 ? "hot" : "good"}>{lateDays > 0 ? t("late", { days: lateDays }) : lateDays === 0 ? t("dueToday") : t("left", { days: -lateDays })}</Tag>}
      </div>
      <div className="my-2.5"><Bar share={shareOf(invoice.paid, invoice.total)} colour={GREEN} ground="bg-[#e2ded7] dark:bg-[#4a453f]" /></div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><span className={cn("text-sm tabular-nums", none(invoice.paid) ? "text-muted-foreground" : "font-semibold")}>{t("paid", { paid: figure(invoice.paid), total: figure(invoice.total) })}</span><b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{t("wait", { sum: inMoney(invoice.left, invoice.currency) })}</b></div>
      {(phone || email || mayPay) && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {phone && <Button asChild variant="outline" className={PILL}><a href={`tel:${phone.replace(/[^\d+]/g, "")}`} data-testid={`unpaid-phone-${invoice.id}`}>{phone}</a></Button>}
          {email && !phone && <Button asChild variant="outline" className={PILL}><a href={`mailto:${email}`} className="truncate" data-testid={`unpaid-email-${invoice.id}`}>{email}</a></Button>}
          {mayPay && invoice.currency === "AZN" && <Button asChild variant="outline" className={PILL}><Link href={`${paymentPage("bank_in")}?${new URLSearchParams({ operation: "customer_payment", crmInvoice: invoice.id })}`} data-testid={`unpaid-pay-${invoice.id}`}>{t("take")}</Link></Button>}
        </div>
      )}
    </li>
  )
}

const TILE_OF: Record<PrintForm, { picture: string; kind: "cash_in" | "cash_out" | "receipt" | "sale"; list: string }> = {
  cashIn: { picture: "accounting/in", kind: "cash_in", list: "/accounting/cash" }, cashOut: { picture: "accounting/pay", kind: "cash_out", list: "/accounting/cash" },
  receipt: { picture: "receive", kind: "receipt", list: "/warehouse/receipts" }, sale: { picture: "sale", kind: "sale", list: "/warehouse/sales" },
}
/** «Печать из документа»: the newest document of each sheet at hand, the rest — from the document itself. */
export function PrintTiles() {
  const t = useTranslations("erpWork.print")
  const [language] = usePrintLanguage()
  const [data, setData] = useState<{ forms: PrintForm[]; last: Partial<Record<PrintForm, PrintedLast>> } | null>(null)
  const { day } = useDays(undefined, true)
  useEffect(() => {
    let live = true
    erpRequest<{ forms: PrintForm[]; last: Partial<Record<PrintForm, PrintedLast>> }>("/print-forms").then((read) => { if (live) setData(read) }).catch(() => { if (live) setData({ forms: [], last: {} }) })
    return () => { live = false }
  }, [])
  if (!data?.forms.length) return null
  return (
    <section className={BLOCK} data-testid="print-tiles">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5"><div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold leading-tight">{t("fromDocument")}</h2><p className="text-sm text-muted-foreground">{t("fromDocumentText")}</p></div><PrintLanguageSwitch /></div>
      <div className={cn("grid gap-2.5 @[30rem]:grid-cols-2", data.forms.length > 2 && "@[60rem]:grid-cols-4")}>
        {data.forms.map((form) => {
          const { picture, kind, list } = TILE_OF[form]
          const last = data.last[form]
          const href = last && printAddress(kind, last.id, null, language)
          return (
            <div key={form} className="flex gap-3 rounded-2xl bg-muted/60 p-4 @max-[30rem]:items-center @max-[30rem]:p-3 @[30rem]:flex-col" data-testid={`print-tile-${form}`}>
              <Picture name={picture} />
              <span className="min-w-0 @max-[30rem]:flex-1"><b className="block leading-snug">{t(`forms.${form}`)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{last ? [t("last", { number: last.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(last.date) }), last.party].filter(Boolean).join(", ") : t("noneYet")}</span></span>
              <span className="grid gap-2 @[30rem]:mt-auto">
                {href && <Button asChild variant="outline" className="min-h-11 font-bold"><a href={href} target="_blank" rel="noopener" data-testid={`print-last-${form}`}>PDF</a></Button>}
                <Link href={list} className={cn(LINK, "inline-flex min-h-8 items-center justify-center text-center text-sm", last && "@max-[30rem]:hidden")}>{t(last ? "another" : "toDocuments")}</Link>
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function UnpaidTable({ read, busy, failed, onForm, looks, counterparty }: { read: Answer | null; busy: boolean; failed: string; onForm: () => void; looks: ReactNode; counterparty: string }) {
  const t = useTranslations("erpReports")
  const sheet = useMemo(() => (read ? unpaidSheet(read.unpaid, t as unknown as Words) : null), [read, t])
  const figureOf = (row: DebtSheetRow, text: string) => (row.open && "counterparty" in row.open && !counterparty && text
    ? <Link href={`${UNPAID_PAGE}?${new URLSearchParams({ counterparty: row.open.counterparty })}`} className="-mx-1 rounded px-1 hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="report-figure">{text}</Link> : text)
  return (
    <ReportFrame title={t("debts.names.unpaid")} back={{ href: REPORTS_PAGE, label: t("allReports") }} looks={looks} period={counterparty ? <Button asChild variant="outline" size="sm" className="min-h-9"><Link href={UNPAID_PAGE} data-testid="report-all-parties">{t("debts.allParties")}</Link></Button> : null}
      sheet={sheet} stale={false} busy={busy} failed={failed} onForm={onForm} fileHref={read ? `/api/v1/accounting/reports/unpaid/export${counterparty ? `?${new URLSearchParams({ counterparty })}` : ""}` : null} figure={figureOf} />
  )
}

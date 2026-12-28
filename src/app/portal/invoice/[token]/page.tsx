"use client"

/**
 * The invoice a customer opens from its link — a letter, WhatsApp, a reminder (docs/mockups/invoice-page). In the company's
 * own look: what is left to pay, how to pay it, and a place to say «we have paid», «we will pay on this day» or to ask.
 *
 * After the bank, the customer lands back here with `?payment=paid|failed|pending`
 * (set by /api/v1/public/invoices/[token]/kapital-return after it has asked
 * the bank itself).
 */
import { Suspense, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react"
import { Clock, Download, Loader2, RefreshCw, XCircle } from "lucide-react"
import { useTranslations } from "next-intl"
import { useParams, useSearchParams } from "next/navigation"
import { InvoiceSheet } from "@/components/invoices/invoice-sheet"
import { Card, MUTED, PAGE, PLAIN, RING, usePageWords } from "@/components/invoices/public/kit"
import { Questions, Said, Tell } from "@/components/invoices/public/tell"
import { Ways } from "@/components/invoices/public/ways"
import type { AnswerKind } from "@/lib/invoices/answers"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import type { PublicInvoice } from "@/lib/invoices/public-view"
import { cn } from "@/lib/utils"

/** As JSON brings it: a moment is a string. */
type Wire<T> = T extends Date ? string : T extends (infer One)[] ? Wire<One>[] : T extends object ? { [Key in keyof T]: Wire<T[Key]> } : T
type Shown = Wire<PublicInvoice>

export default function PublicInvoicePage() {
  return <Suspense fallback={null}><CustomerPage /></Suspense>
}

function CustomerPage() {
  const { token } = useParams<{ token: string }>()
  const returned = useSearchParams().get("payment")
  const { t, locale } = usePageWords()
  const bank = useTranslations("onlinePayment")
  const [invoice, setInvoice] = useState<Shown | null>(null)
  const [state, setState] = useState<"loading" | "shown" | "missing">("loading")
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState("")
  const address = `/api/v1/public/invoices/${encodeURIComponent(token)}`

  const load = useCallback(async () => {
    try {
      const response = await fetch(address, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.success) return setState("missing")
      setInvoice(body.data)
      setState("shown")
    } catch {
      setState((now) => (now === "shown" ? now : "missing"))
    }
  }, [address])
  useEffect(() => { void load() }, [load])

  async function pay() {
    if (paying) return
    setPaying(true)
    setPayError("")
    try {
      const response = await fetch(`${address}/checkout`, { method: "POST" })
      const body = await response.json().catch(() => ({}))
      if (response.ok && body.success && typeof body.data?.url === "string") {
        window.location.assign(body.data.url)
        return
      }
      setPayError(response.status === 502 ? bank("bankError") : bank("noOnlinePayment"))
      void load()
    } catch {
      setPayError(bank("bankError"))
    }
    setPaying(false)
  }

  return (
    <main lang={locale} style={{ "--sheet": invoice?.seller.color ?? sheetHex(null) } as CSSProperties} className={cn("@container min-h-screen bg-[var(--pg)] text-base text-[var(--ik)]", PAGE)}>
      <div className="mx-auto grid w-full max-w-[1180px] gap-3.5 px-3.5 pb-10 pt-4 @[840px]:gap-5 @[840px]:px-[30px] @[840px]:pb-16 @[840px]:pt-[26px]">
        {invoice
          ? <Body invoice={invoice} token={token} returned={returned} paying={paying} payError={payError} onPay={() => void pay()} reload={load} />
          : state === "missing"
            ? <div role="alert" className="mx-auto mt-10 w-full max-w-lg"><Card title={t("notFoundTitle")}><p className={MUTED}>{t("notFoundText")}</p></Card></div>
            : <p aria-busy="true" className={cn("flex min-h-[50vh] items-center justify-center gap-2.5", MUTED)}><Loader2 aria-hidden className="h-5 w-5 animate-spin motion-reduce:animate-none" />{t("loading")}</p>}
      </div>
    </main>
  )
}

function Body({ invoice, token, returned, paying, payError, onPay, reload }: { invoice: Shown; token: string; returned: string | null; paying: boolean; payError: string; onPay: () => void; reload: () => Promise<void> }) {
  const { t, locale } = usePageWords()
  const bank = useTranslations("onlinePayment")
  const off = invoice.status === "cancelled" || invoice.status === "refunded"
  const paid = !off && (invoice.status === "paid" || invoice.balanceDue <= 0)
  const { seller, today, word } = invoice
  /** The form is opened from a card of what was said: which answer it starts with. */
  const [again, setAgain] = useState<AnswerKind | null>(null)
  const sent = async () => { await reload(); setAgain(null) }
  const page = `/portal/invoice/${encodeURIComponent(token)}`

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5" data-testid="public-invoice">
        {seller.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={seller.logo} alt="" className="max-h-[52px] max-w-[150px] rounded-lg bg-white object-contain" data-testid="public-invoice-logo" />
          : <span aria-hidden className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-[15px] bg-[var(--sheet)] text-[23px] font-extrabold text-white">{sheetLetter(seller.name)}</span>}
        <div className="min-w-0 flex-[1_1_200px]">
          <b className="block text-[17px] font-extrabold leading-snug tracking-tight [overflow-wrap:anywhere] @[840px]:text-[19px]">{seller.name}</b>
          {invoice.customer && <span className={cn("block text-sm [overflow-wrap:anywhere]", MUTED)}>{t("for", { name: invoice.customer })}</span>}
        </div>
        <nav aria-label={t("language")} className="flex gap-0.5 rounded-xl bg-[var(--rw)] p-1">
          {(["az", "ru", "en"] as const).map((one) => <a key={one} href={`${page}?lang=${one}`} hrefLang={one} aria-current={locale === one ? "true" : undefined} className={cn("grid min-h-10 min-w-11 place-items-center rounded-lg px-2.5 text-sm font-semibold uppercase aria-[current=true]:bg-[var(--ik)] aria-[current=true]:text-[var(--pg)]", RING)}>{one}</a>)}
        </nav>
      </header>

      <div className="grid items-start gap-3.5 @[840px]:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)] @[840px]:gap-[22px]">
        <div className="grid min-w-0 gap-3.5">
          {/* A paid invoice says so by itself; these are for the rest. */}
          {!paid && !off && returned === "failed" && <Notice icon={<XCircle aria-hidden className="text-red-600 dark:text-red-300" />}>{bank("paymentFailed")}</Notice>}
          {!paid && !off && (returned === "pending" || returned === "paid") && (
            <Notice icon={<Clock aria-hidden className="text-amber-600 dark:text-amber-300" />}>{bank("paymentPending")}<button type="button" className={cn(PLAIN, "mt-2.5")} onClick={() => void reload()}><RefreshCw aria-hidden />{bank("refresh")}</button></Notice>
          )}
          <Due invoice={invoice} paid={paid} off={off} />
          {paid || off ? null : again ? (
            <>
              <Tell key={again} token={token} today={today} start={again} onSent={sent} />
              <Ways invoice={invoice as unknown as PublicInvoice} paying={paying} payError={payError} onPay={onPay} />
            </>
          ) : word ? (
            <>
              <Said token={token} today={today} seller={seller.name} word={word} onChange={async () => { await reload(); setAgain(word.kind) }} onAgain={() => setAgain("paid")} />
              {/* «We have paid»: nothing more to pay by — until the company writes that the money is not there. */}
              {(word.kind === "later" || word.state === "answered") && <Ways invoice={invoice as unknown as PublicInvoice} paying={paying} payError={payError} onPay={onPay} />}
            </>
          ) : (
            <>
              <Ways invoice={invoice as unknown as PublicInvoice} paying={paying} payError={payError} onPay={onPay} />
              <Tell token={token} today={today} onSent={sent} />
            </>
          )}
          {again === "question" && paid && <Tell token={token} today={today} start="question" kinds={["question"]} title={t("say.question")} onSent={sent} />}
          <Questions seller={seller.name} questions={invoice.questions} onAsk={(paid || word) && !off && !again ? () => setAgain("question") : null} />
        </div>
        <div className="@container grid min-w-0 gap-3.5">
          <div className="grid justify-items-center overflow-hidden rounded-[20px] shadow-[0_1px_2px_rgb(40_25_10/0.08),0_24px_40px_-32px_rgb(40_25_10/0.5)] [&>article]:max-w-none [&>article]:shadow-none">
            <InvoiceSheet
              seller={seller}
              invoice={{
                number: invoice.invoiceNumber, language: locale, customer: invoice.customer, customerVoen: invoice.customerVoen, issueDate: invoice.issueDate, dueDate: invoice.dueDate, currency: invoice.currency,
                lines: invoice.items, subtotal: invoice.subtotal, discount: invoice.discountAmount, vat: invoice.vat, tax: invoice.taxAmount, total: invoice.totalAmount, notes: invoice.notes, terms: invoice.terms, footer: invoice.footer,
              }}
            />
          </div>
          <a href={`/api/v1/public/invoices/${encodeURIComponent(token)}/pdf?lang=${locale}`} download className={PLAIN} data-testid="invoice-pdf"><Download aria-hidden />{t("pdf")}</a>
        </div>
      </div>
    </>
  )
}

/** The big card in the company's colour: what is left and till when. */
function Due({ invoice, paid, off }: { invoice: Shown; paid: boolean; off: boolean }) {
  const { t, money, day } = usePageWords()
  const due = invoice.dueDate?.slice(0, 10) ?? null
  const left = due ? Math.round((Date.parse(`${due}T00:00:00.000Z`) - Date.parse(`${invoice.today}T00:00:00.000Z`)) / 86_400_000) : null
  const part = !paid && !off && invoice.paidAmount > 0 && invoice.totalAmount > 0
  const big = "text-[38px] font-extrabold leading-[1.1] tracking-[-0.03em] [overflow-wrap:anywhere] @[840px]:text-[44px]"
  return (
    <section data-testid="invoice-due" className={cn("grid gap-1.5 rounded-3xl p-5 text-white shadow-[0_24px_40px_-30px_#000] @[840px]:px-[26px] @[840px]:py-6", off ? "bg-[#5b524b]" : "bg-[var(--sheet)]")}>
      <p>{paid || off ? t("number", { number: invoice.invoiceNumber }) : t("due")}</p>
      <h1 className={big}>{off ? t("cancelled") : paid ? t("paid") : money(invoice.balanceDue, invoice.currency)}</h1>
      {part && (
        <>
          <span aria-hidden className="mb-0.5 mt-2 block h-[9px] overflow-hidden rounded-full bg-white/25"><i className="block h-full rounded-full bg-white" style={{ width: `${Math.min(100, (invoice.paidAmount / invoice.totalAmount) * 100)}%` }} /></span>
          <p className="flex flex-wrap justify-between gap-x-3.5 text-[14.5px]"><span>{t("paidPart", { sum: money(invoice.paidAmount, invoice.currency) })}</span><span>{t("wholePart", { sum: money(invoice.totalAmount, invoice.currency) })}</span></p>
        </>
      )}
      {off ? <p>{t("cancelledText")}</p>
        : paid ? <p>{invoice.paidAt ? t("paidOn", { sum: money(invoice.totalAmount, invoice.currency), day: day(invoice.paidAt, invoice.today) }) : money(invoice.totalAmount, invoice.currency)}</p>
          : left === null || !due ? <p>{t("noDay")}</p>
            : left < 0 ? <p className="mt-1 justify-self-start rounded-full bg-white px-3.5 py-1 text-[14.5px] font-bold text-[#a3211a]">{t("dueLate", { days: -left })}</p>
              : <p>{left === 0 ? t("dueToday") : t("dueLeft", { day: day(due, invoice.today), days: left })}</p>}
    </section>
  )
}

function Notice({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <Card><div role="status" className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 [&>svg]:h-6 [&>svg]:w-6">{icon}<div className="leading-snug">{children}</div></div></Card>
}

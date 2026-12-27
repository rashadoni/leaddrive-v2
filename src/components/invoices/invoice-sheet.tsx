"use client"

/**
 * The document as the customer will read it, drawn from what is known now: on the invoice's page and beside the form of a
 * new one (docs/mockups/invoices). Its words are in the language of the document, not of the reader. The file itself —
 * with the stamp, the columns the company added and every page — is the PDF.
 */
import { invoiceWord } from "@/lib/invoices/default-title"
import type { InvoiceSeller } from "@/lib/invoices/screen-data"
import { cn } from "@/lib/utils"
import { sumText } from "./board/kit"
import { formatDate } from "@/lib/format-date"

export interface SheetLine { name: string; description?: string | null; quantity: number; unitPrice: number; discount?: number; total: number }
export interface SheetInvoice {
  number: string
  language: string | null
  customer: string | null
  customerVoen: string | null
  issueDate: string | null
  dueDate: string | null
  currency: string
  lines: SheetLine[]
  subtotal: number
  discount: number
  /** In per cent; null — the invoice has no VAT. */
  vat: number | null
  tax: number
  total: number
  notes?: string | null
}

const WORDS = {
  az: { to: "Kimə", pick: "Müştərini seçin", due: "Son ödəniş günü", date: "Tarix", service: "Xidmət və ya mal", count: "Say", price: "Qiymət", sum: "Cəmi", none: "Hələ sətir yoxdur", noName: "Adsız sətir", net: "ƏDV-siz", subtotal: "Cəmi", discount: "Endirim", vat: "ƏDV", pay: "Ödəniləcək", bank: "Ödəniş üçün", from: "Şirkətinizin adı" },
  ru: { to: "Кому", pick: "Выберите клиента", due: "Оплатить до", date: "Дата", service: "Услуга или товар", count: "Кол-во", price: "Цена", sum: "Сумма", none: "Строк пока нет", noName: "Без названия", net: "Без НДС", subtotal: "Итого", discount: "Скидка", vat: "НДС", pay: "К оплате", bank: "Для оплаты", from: "Название вашей компании" },
  en: { to: "Bill to", pick: "Choose the customer", due: "Pay by", date: "Date", service: "Service or goods", count: "Qty", price: "Price", sum: "Amount", none: "No lines yet", noName: "No name", net: "Without VAT", subtotal: "Subtotal", discount: "Discount", vat: "VAT", pay: "To pay", bank: "Payment details", from: "Your company's name" },
} as const
type Language = keyof typeof WORDS

const MUTED = "text-[#6a625b]"
const GHOST = "text-[#8a8079]"

export function InvoiceSheet({ invoice, seller, small }: { invoice: SheetInvoice; seller: InvoiceSeller | null; small?: boolean }) {
  const language: Language = invoice.language && invoice.language in WORDS ? (invoice.language as Language) : "az"
  const w = WORDS[language]
  const bare = (amount: number) => sumText(amount, invoice.currency, language).replace(/\u00a0[^\u00a0]*$/, "")
  const day = (value: string | null) => (value ? formatDate(new Date(`${value.slice(0, 10)}T00:00:00.000Z`), language === "en" ? "en-GB" : language, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—")
  const name = seller?.name || w.from
  return (
    <article lang={language} className={cn("grid h-full w-full max-w-[680px] gap-5 rounded bg-white leading-normal text-[#1c1815] shadow-[0_1px_2px_rgb(40_25_10/0.12),0_22px_40px_-26px_rgb(40_25_10/0.6)] [color-scheme:light] [grid-template-rows:auto_auto_1fr_auto_auto]", small ? "p-5 text-[13px]" : "px-4 py-5 text-sm @[480px]:px-9 @[480px]:pb-7 @[480px]:pt-8")} data-testid="invoice-sheet">
      <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          {seller?.logo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={seller.logo} alt="" className="max-h-11 max-w-[120px] object-contain" />
            : <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#c8450c] text-lg font-bold text-white">{[...name.replace(/[«»"“”„]/g, "").trim()][0]?.toLocaleUpperCase("az") ?? "·"}</span>}
          <div className="min-w-0"><b className={cn("block font-semibold [overflow-wrap:anywhere]", !seller?.name && GHOST)}>{name}</b>{seller?.voen && <span className={MUTED}>VÖEN {seller.voen}</span>}</div>
        </div>
        <div className="@[480px]:text-right"><h2 className="text-[21px] font-bold leading-tight tracking-tight">{invoiceWord(language)}</h2><span className={MUTED}>{invoice.number}</span></div>
      </header>
      <div className="grid grid-cols-2 gap-4">
        <div className="min-w-0"><span className={MUTED}>{w.to}</span><b className={cn("block text-[15px] font-semibold [overflow-wrap:anywhere]", !invoice.customer && GHOST)}>{invoice.customer ?? w.pick}</b>{invoice.customerVoen && <span className={MUTED}>VÖEN {invoice.customerVoen}</span>}</div>
        <div><span className={MUTED}>{w.due}</span><b className="block text-[15px] font-semibold">{day(invoice.dueDate)}</b><span className={MUTED}>{w.date}: {day(invoice.issueDate)}</span></div>
      </div>
      <table className="w-full border-collapse self-start tabular-nums">
        <thead><tr className="border-b-2 border-[#1c1815] text-[13px] text-[#6a625b]"><th className="pb-1.5 text-left font-medium">{w.service}</th><th className="pb-1.5 pl-3 text-right font-medium">{w.count}</th><th className="hidden pb-1.5 pl-3 text-right font-medium @[480px]:table-cell">{w.price}</th><th className="pb-1.5 pl-3 text-right font-medium">{w.sum}</th></tr></thead>
        <tbody>
          {invoice.lines.length === 0 && <tr><td colSpan={4} className={cn("border-b border-[#e6e2de] py-2.5", GHOST)}>{w.none}</td></tr>}
          {invoice.lines.map((line, index) => (
            <tr key={index} className="border-b border-[#e6e2de] align-top">
              <td className="py-2.5 [overflow-wrap:anywhere]">{line.name || <span className={GHOST}>{w.noName}</span>}{line.description && <span className={cn("block whitespace-pre-line text-[13px]", MUTED)}>{line.description}</span>}</td>
              <td className="whitespace-nowrap py-2.5 pl-3 text-right">{String(line.quantity).replace(".", language === "en" ? "." : ",")}</td>
              <td className="hidden whitespace-nowrap py-2.5 pl-3 text-right @[480px]:table-cell">{bare(line.unitPrice)}{!!line.discount && <span className={cn("block text-[13px]", MUTED)}>−{line.discount}%</span>}</td>
              <td className="whitespace-nowrap py-2.5 pl-3 text-right">{bare(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="grid w-full max-w-[320px] gap-1 justify-self-end tabular-nums">
        {(invoice.discount > 0 || invoice.vat !== null) && <Total label={invoice.discount > 0 ? w.subtotal : w.net} value={bare(invoice.subtotal)} />}
        {invoice.discount > 0 && <Total label={w.discount} value={`−${bare(invoice.discount)}`} />}
        {invoice.vat !== null && <Total label={`${w.vat} ${String(invoice.vat).replace(".", language === "en" ? "." : ",")}%`} value={bare(invoice.tax)} />}
        <div className="mt-1 flex justify-between gap-4 border-t-2 border-[#1c1815] pt-2 text-lg font-bold tracking-tight"><dt>{w.pay}</dt><dd className="whitespace-nowrap" data-testid="sheet-total">{sumText(invoice.total, invoice.currency, language)}</dd></div>
      </dl>
      {!small && (invoice.notes || seller?.account || seller?.signer) && (
        <footer className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 text-[13px]">
          {invoice.notes && <p className="w-full whitespace-pre-line [overflow-wrap:anywhere]">{invoice.notes}</p>}
          {seller?.account && <div className="min-w-0"><b className="font-semibold">{w.bank}</b><p className={cn("[overflow-wrap:anywhere]", MUTED)}>{seller.account}{seller.bank && <><br />{seller.bank}</>}</p></div>}
          {seller?.signer && <p className={cn("@[480px]:text-right", MUTED)}>{seller.signerTitle}<br /><span className="font-medium text-[#1c1815]">{seller.signer}</span></p>}
        </footer>
      )}
    </article>
  )
}

function Total({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-4"><dt className={MUTED}>{label}</dt><dd className="whitespace-nowrap">{value}</dd></div>
}

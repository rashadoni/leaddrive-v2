"use client"

/**
 * The document as the customer will read it, drawn from what is known now: on the invoice's page, beside the form of a new
 * one (docs/mockups/invoices) and in «Maliyyə parametrləri», where a person presses a place of it to change it
 * (docs/mockups/finance-settings). Its words are in the language of the document, not of the reader. The file the customer
 * gets is the same sheet (src/lib/invoice-pdf.ts): a place added here is added there.
 */
import type { CSSProperties, ReactNode } from "react"
import { CreditCard } from "lucide-react"
import { formatDate } from "@/lib/format-date"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import type { InvoiceSeller } from "@/lib/invoices/screen-data"
import { sheetLanguage, SHEET_WORDS } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"
import { sumText } from "./board/kit"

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
  /** Of this invoice alone: they stand instead of the company's own. */
  terms?: string | null
  footer?: string | null
}

/** The places of the sheet a person may change for every invoice. */
export const SHEET_PLACES = ["company", "bank", "vat", "due", "number", "sign", "note", "card"] as const
export type SheetPlace = (typeof SHEET_PLACES)[number]
/** Draws a place its own way — a button around it; `filled` is false where there is nothing to print yet. */
export type DrawPlace = (place: SheetPlace, body: ReactNode, filled: boolean) => ReactNode

export const EMPTY_SELLER: InvoiceSeller = {
  name: "", voen: "", address: "", phone: "", email: "", bank: "", account: "", bankCode: "", bankSwift: "", bankVoen: "", bankCorr: "",
  signer: "", signerTitle: "", logo: "", color: sheetHex(null), terms: "", footer: "",
}

const MUTED = "text-[#6b625b]"
const GHOST = "text-[#8a8079]"

export function InvoiceSheet({ invoice, seller, small, place, pictures, payable }: {
  invoice: SheetInvoice; seller: InvoiceSeller | null; small?: boolean
  place?: DrawPlace
  /** The signature and the stamp, where the reader may see them. */
  pictures?: { signature?: string; stamp?: string; missing?: ReactNode }
  /** The customer sees «Pay by card» on its page. */
  payable?: boolean
}) {
  const language = sheetLanguage(invoice.language)
  const w = SHEET_WORDS[language]
  const at: DrawPlace = place ?? ((_, body, filled) => (filled ? body : null))
  const bare = (amount: number) => sumText(amount, invoice.currency, language).replace(/\u00a0[^\u00a0]*$/, "")
  const day = (value: string | null) => (value ? formatDate(new Date(`${value.slice(0, 10)}T00:00:00.000Z`), language === "en" ? "en-GB" : language, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—")
  const figure = (value: number) => String(value).replace(".", language === "en" ? "." : ",")
  const name = seller?.name || w.from
  const notes = [invoice.notes, invoice.terms || seller?.terms, invoice.footer || seller?.footer].filter((one): one is string => !!one?.trim())
  const own = [seller?.terms, seller?.footer].filter(Boolean)
  return (
    <article
      lang={language} data-testid="invoice-sheet" style={{ "--sheet": seller?.color ?? sheetHex(null) } as CSSProperties}
      className={cn("grid h-full w-full max-w-[680px] gap-5 rounded bg-white leading-normal text-[#1f1a16] shadow-[0_1px_2px_rgb(40_25_10/0.12),0_22px_40px_-26px_rgb(40_25_10/0.6)] [color-scheme:light]", small ? "p-5 text-[13px]" : "content-start px-4 py-5 text-sm @[480px]:px-8 @[480px]:pb-7 @[480px]:pt-8")}
    >
      <header className="grid gap-x-5 gap-y-3 @[420px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {at("company", (
          <span className="flex min-w-0 items-start gap-3">
            {seller?.logo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={seller.logo} alt="" className="max-h-12 max-w-[120px] shrink-0 object-contain" />
              : <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] bg-[var(--sheet)] text-xl font-bold text-white">{sheetLetter(name)}</span>}
            <span className="min-w-0">
              <b className={cn("block text-[15px] font-semibold [overflow-wrap:anywhere]", !seller?.name && GHOST)}>{name}</b>
              {seller?.voen && <span className={cn("block text-[13px]", MUTED)}>VÖEN {seller.voen}</span>}
              {!small && [seller?.address, seller?.phone, seller?.email].filter(Boolean).map((line) => <span key={line} className={cn("block text-[13px] [overflow-wrap:anywhere]", MUTED)}>{line}</span>)}
            </span>
          </span>
        ), !place || !!(seller?.name && seller.voen))}
        <div className="min-w-0 @[420px]:text-right">
          <h2 className={cn("text-[21px] font-bold leading-tight tracking-tight text-[var(--sheet)]", place && "mb-1.5 px-2.5")}>{w.invoice}</h2>
          {at("number", <><b className="block font-semibold [overflow-wrap:anywhere]">{invoice.number}</b><span className={cn("block text-[13px]", MUTED)}>{day(invoice.issueDate)}</span></>, true)}
        </div>
      </header>
      <div className="grid grid-cols-2 gap-4">
        <div className={cn("min-w-0", place && "px-2.5 py-2")}><span className={cn("block text-[13px]", MUTED)}>{w.to}</span><b className={cn("block text-[15px] font-semibold [overflow-wrap:anywhere]", !invoice.customer && GHOST)}>{invoice.customer ?? w.pick}</b>{invoice.customerVoen && <span className={cn("text-[13px]", MUTED)}>VÖEN {invoice.customerVoen}</span>}</div>
        <div className="min-w-0 text-right">{at("due", <><span className={cn("block text-[13px]", MUTED)}>{w.due}</span><b className="block text-[15px] font-semibold">{day(invoice.dueDate)}</b></>, true)}</div>
      </div>
      <table className="w-full border-collapse self-start tabular-nums">
        <thead><tr className="border-b-2 border-[var(--sheet)] text-[13px] text-[#6b625b]"><th className={cn("pb-1.5 text-left font-medium", place && "pl-2.5")}>{w.service}</th><th className="pb-1.5 pl-3 text-right font-medium">{w.count}</th><th className="hidden pb-1.5 pl-3 text-right font-medium @[480px]:table-cell">{w.price}</th><th className={cn("pb-1.5 pl-3 text-right font-medium", place && "pr-2.5")}>{w.sum}</th></tr></thead>
        <tbody>
          {invoice.lines.length === 0 && <tr><td colSpan={4} className={cn("border-b border-[#e7e2dd] py-2.5", GHOST)}>{w.none}</td></tr>}
          {invoice.lines.map((line, index) => (
            <tr key={index} className="border-b border-[#e7e2dd] align-top">
              <td className={cn("py-2.5 [overflow-wrap:anywhere]", place && "pl-2.5")}>{line.name || <span className={GHOST}>{w.noName}</span>}{line.description && <span className={cn("block whitespace-pre-line text-[13px]", MUTED)}>{line.description}</span>}</td>
              <td className="whitespace-nowrap py-2.5 pl-3 text-right">{figure(line.quantity)}</td>
              <td className="hidden whitespace-nowrap py-2.5 pl-3 text-right @[480px]:table-cell">{bare(line.unitPrice)}{!!line.discount && <span className={cn("block text-[13px]", MUTED)}>−{line.discount}%</span>}</td>
              <td className={cn("whitespace-nowrap py-2.5 pl-3 text-right", place && "pr-2.5")}>{bare(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid w-full max-w-[320px] gap-1 justify-self-end tabular-nums">
        {(invoice.discount > 0 || invoice.vat !== null) && <Total inset={!!place} label={invoice.discount > 0 ? w.subtotal : w.net} value={bare(invoice.subtotal)} />}
        {invoice.discount > 0 && <Total inset={!!place} label={w.discount} value={`−${bare(invoice.discount)}`} />}
        {at("vat", invoice.vat === null ? <Total label={w.noVat} value={bare(0)} /> : <Total label={`${w.vat} ${figure(invoice.vat)}%`} value={bare(invoice.tax)} />, !!place || invoice.vat !== null)}
        <div className={cn("mt-1 flex justify-between gap-4 border-t-2 border-[var(--sheet)] pt-2 text-lg font-bold tracking-tight text-[var(--sheet)]", place && "px-2.5")}><span>{w.pay}</span><span className="whitespace-nowrap" data-testid="sheet-total">{sumText(invoice.total, invoice.currency, language)}</span></div>
      </div>
      {!small && (
        <footer className="grid gap-x-6 gap-y-3 empty:hidden">
          {(place || seller?.account || seller?.signer) && (
            <div className="grid items-start gap-x-5 gap-y-3 border-t border-[#e7e2dd] pt-4 @[420px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <div className="min-w-0">{at("bank", (
                <>
                  <span className={cn("block text-[13px]", MUTED)}>{w.bank}</span>
                  {seller?.bank && <b className="block font-semibold [overflow-wrap:anywhere]">{seller.bank}</b>}
                  {[
                    `IBAN ${seller?.account}`,
                    [seller?.bankCode && `${w.bankCode} ${seller.bankCode}`, seller?.bankSwift && `SWIFT ${seller.bankSwift}`].filter(Boolean).join(", "),
                    seller?.bankVoen && `VÖEN ${seller.bankVoen}`,
                    seller?.bankCorr && `${w.corr} ${seller.bankCorr}`,
                  ].filter(Boolean).map((line) => <span key={line} className={cn("block text-[13px] [overflow-wrap:anywhere]", MUTED)}>{line}</span>)}
                </>
              ), !!seller?.account)}</div>
              <div className="min-w-0">{at("sign", (
                <>
                  {seller?.signerTitle && <span className={cn("block text-[13px]", MUTED)}>{seller.signerTitle}</span>}
                  <b className="block font-semibold [overflow-wrap:anywhere]">{seller?.signer}</b>
                  {(pictures?.signature || pictures?.stamp || pictures?.missing) && (
                    <span className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {pictures.signature && <img src={pictures.signature} alt="" className="max-h-12 max-w-[110px] object-contain" />}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {pictures.stamp && <img src={pictures.stamp} alt="" className={cn("h-24 w-24 object-contain", pictures.signature && "-ml-4")} />}
                      {pictures.missing}
                    </span>
                  )}
                </>
              ), !!seller?.signer)}</div>
            </div>
          )}
          {place
            ? <>{invoice.notes && <Note text={invoice.notes} />}{at("note", own.map((one) => <Note key={one} text={one!} />), own.length > 0)}</>
            : notes.map((one) => <Note key={one} text={one} />)}
          {payable && at("card", <span className="inline-flex items-center gap-2 rounded-xl bg-[var(--sheet)] px-4 py-2.5 font-semibold text-white"><CreditCard aria-hidden className="h-[18px] w-[18px]" />{w.payByCard}</span>, true)}
        </footer>
      )}
    </article>
  )
}

const Note = ({ text }: { text: string }) => <span className="block whitespace-pre-line text-[13px] text-[#6b625b] [overflow-wrap:anywhere]">{text}</span>

function Total({ label, value, inset }: { label: string; value: string; inset?: boolean }) {
  return <span className={cn("flex w-full justify-between gap-4", inset && "px-2.5")}><span className={MUTED}>{label}</span><span className="whitespace-nowrap">{value}</span></span>
}

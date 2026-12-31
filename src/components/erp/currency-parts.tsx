"use client"

/** The pieces the screens of «Валюта» share (ERP card 047j; the owner's drawing docs/mockups/erp-currency): the sign of a currency, a sum in it, the addresses. */
import { useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Pill } from "@/components/erp/work-parts"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { CURRENCIES, shortRate, signOf, USUAL_CURRENCIES } from "@/lib/erp/currency"
import { CURRENCY_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

const at = (address: string, organization = "", more: Record<string, string | undefined> = {}) => {
  const said = Object.entries({ ...more, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).flatMap(([key, value]) => (value ? [[key, value]] : []))
  return said.length ? `${address}?${new URLSearchParams(said)}` : address
}
export const currencyAddress = (organization?: string) => at(CURRENCY_PAGE, organization)
export const currencyPaymentAddress = (id: string) => `${CURRENCY_PAGE}/${encodeURIComponent(id)}`
/** `invoice` — the receipt that is paid; `account` — the one the money leaves or comes to. */
export const newCurrencyAddress = (operation: string, organization?: string, more: { invoice?: string; supplier?: string; account?: string } = {}) => at(`${CURRENCY_PAGE}/new`, organization, { operation, ...more })

/** «1 452,27 €»; manats — «₼». */
export const sumIn = (sum: string, currency: string) => `${formatFigure(sum, SCALE.money).replace("-", "−").replace(/ /g, "\u00a0")}\u00a0${signOf(currency)}`
/** «NT00-000015» is «15» to a person; the number of a supplier's own invoice stays as he wrote it. */
export const shortNumber = (number: string) => number.replace(/^\S{2,8}-(?=\d{6}$)0*(\d+)$/, "$1")
/** «1,9876»: a rate as a person writes it, at least four places. */
export const rateText = (rate: string) => { const [whole, places = ""] = shortRate(rate).split("."); return `${whole},${places.padEnd(4, "0")}` }

const COLOURS: Record<string, string> = { USD: "bg-[#cfe9d8] text-[#123c25]", EUR: "bg-[#f4e3a9] text-[#3d3005]", TRY: "bg-[#f7cfd3] text-[#4a1118]", RUB: "bg-[#f7d9bd] text-[#4a2508]", AZN: "bg-[#fbe0d0] text-[#6b2a07]" }
const SIZE = { sm: "size-11 rounded-xl text-lg", md: "size-14 rounded-2xl text-2xl" } as const
/** A currency on a square of its own colour: that is how it is known in every list. */
export function CurrencySign({ currency, size = "md" }: { currency: string; size?: keyof typeof SIZE }) {
  const sign = signOf(currency)
  return <span className={cn("grid shrink-0 place-items-center font-extrabold", SIZE[size], sign.length > 1 && "text-sm", COLOURS[currency] ?? "bg-[#e6e1da] text-[#332e28]")} aria-hidden>{sign}</span>
}

/** One line of a list: the sign, what it is, how much in its currency and how much that is in manats. */
export function MoneyRow({ currency, name, text, sum, manats, side, testId }: { currency: string; name: string; text: ReactNode; sum: string; manats: string; side?: ReactNode; testId?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3" data-testid={testId}>
      <CurrencySign currency={currency} />
      <span className="min-w-0 flex-1 basis-36"><b className="block break-words font-bold leading-snug">{name}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{text}</span></span>
      <span className="ml-auto text-right"><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{sum}</b><span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manats}</span></span>
      {side}
    </li>
  )
}

/** Which currency an account or a contract is in: manats first, the usual ones beside, the rest behind «Başqası». */
export function CurrencyChoice({ value, onPick, testId }: { value: string; onPick: (currency: string) => void; testId: string }) {
  const t = useTranslations("erpWork.currency")
  const usual: readonly string[] = [BOOKS_CURRENCY, ...USUAL_CURRENCIES]
  const [all, setAll] = useState(!usual.includes(value))
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={t("which.currency")} data-testid={testId}>
      {[...usual, ...(all ? CURRENCIES.filter((one) => !usual.includes(one)) : [])].map((one) => <Pill key={one} on={value === one} onPress={() => onPick(one)} testId={`${testId}-${one}`}>{signOf(one) === one ? one : `${signOf(one)} ${one}`}</Pill>)}
      {!all && <Pill on={false} onPress={() => setAll(true)} testId={`${testId}-more`}>{t("otherCurrency")}</Pill>}
    </div>
  )
}

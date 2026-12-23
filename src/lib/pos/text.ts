/**
 * «Kassa» — how the cash desk writes money, a moment and a receipt as plain text. Pure: the till,
 * the shift screen and the WhatsApp text of a receipt read the same functions.
 */
import { getCurrencySymbol } from "@/lib/currency"
import type { PosReceiptLine } from "./sale"

/** «1 842,60 ₼» in az and ru, «1,842.60 ₼» in en. Written by hand: Chromium has no number data for az. */
export function posMoney(amount: number, currency: string, locale: string): string {
  const cents = Math.round(Math.abs(amount) * 100)
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, locale === "en" ? "," : " ")
  const fraction = String(cents % 100).padStart(2, "0")
  return `${amount < 0 ? "−" : ""}${whole}${locale === "en" ? "." : ","}${fraction} ${getCurrencySymbol(currency)}`
}

/** «2», «0,25»: a quantity without trailing zeros. */
export function posQuantity(quantity: number, locale: string): string {
  const text = String(Math.round(quantity * 1000) / 1000)
  return locale === "en" ? text : text.replace(".", ",")
}

const two = (value: number) => String(value).padStart(2, "0")

/** «22.12.2026» and «14:36» on the reader's own clock. */
export function posDay(iso: string): string {
  const at = new Date(iso)
  return `${two(at.getDate())}.${two(at.getMonth() + 1)}.${at.getFullYear()}`
}
export function posTime(iso: string): string {
  const at = new Date(iso)
  return `${two(at.getHours())}:${two(at.getMinutes())}`
}

export interface ReceiptWords {
  sale: string
  refund: string
  shift: string
  total: string
  vat: string
  cash: string
  card: string
  change: string
  cashier: string
  notFiscal: string
}

export interface ReceiptForText {
  number: number
  kind: "sale" | "refund"
  shiftNumber: number
  lines: PosReceiptLine[]
  currency: string
  total: number
  vatPct: number
  vatAmount: number
  cashAmount: number
  cardAmount: number
  cashGiven: number | null
  change: number
  cashierName: string
  createdAt: string
}

/** The receipt as a message: what the cashier sends to the customer's WhatsApp. */
export function receiptText(receipt: ReceiptForText, company: { name: string; voen: string; address: string }, words: ReceiptWords, locale: string): string {
  const money = (amount: number) => posMoney(amount, receipt.currency, locale)
  const rows = [
    company.name,
    company.voen ? `VÖEN ${company.voen}` : "",
    company.address,
    "",
    `${receipt.kind === "refund" ? words.refund : words.sale} № ${receipt.number} · ${words.shift} ${receipt.shiftNumber}`,
    `${posDay(receipt.createdAt)} ${posTime(receipt.createdAt)}`,
    "",
    ...receipt.lines.map((line) => `${line.name} × ${posQuantity(line.quantity, locale)} — ${money(line.total)}`),
    "",
    `${words.total}: ${money(receipt.total)}`,
    receipt.vatAmount > 0 ? `${words.vat} ${posQuantity(receipt.vatPct, locale)}%: ${money(receipt.vatAmount)}` : "",
    receipt.cashAmount > 0 ? `${words.cash}: ${money(receipt.cashGiven ?? receipt.cashAmount)}` : "",
    receipt.cardAmount > 0 ? `${words.card}: ${money(receipt.cardAmount)}` : "",
    receipt.change > 0 ? `${words.change}: ${money(receipt.change)}` : "",
    `${words.cashier}: ${receipt.cashierName}`,
    "",
    words.notFiscal,
  ]
  // Empty lines stay as paragraph breaks; a fact the receipt does not have leaves no blank row behind.
  return rows.filter((row, index) => row !== "" || (index > 0 && rows[index - 1] !== "")).join("\n").trim()
}

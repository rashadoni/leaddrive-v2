"use client"

/**
 * The receipt as a strip of paper: what the till shows after a sale and what «Çap et» prints. Until
 * an e-kassa device is connected the strip says in capitals that it is not a fiscal receipt.
 *
 * The paper is light on purpose, whatever the CRM's theme: it is a picture of the printed thing.
 */
import { useLocale, useTranslations } from "next-intl"
import type { ReceiptView } from "@/lib/pos/store"
import { posDay, posMoney, posQuantity, posTime, type ReceiptWords } from "@/lib/pos/text"

export interface ReceiptCompany {
  name: string
  voen: string
  address: string
}

/** Only the strip goes to the printer, at the width of a receipt printer's roll. */
const PRINT_RULES = `
@media print {
  body * { visibility: hidden !important; }
  .pos-paper, .pos-paper * { visibility: visible !important; }
  .pos-paper { position: absolute !important; left: 0; top: 0; width: 72mm; margin: 0; box-shadow: none !important; transform: none !important; }
}`

export function useReceiptWords(): ReceiptWords {
  const t = useTranslations("pos.paper")
  return {
    sale: t("sale"), refund: t("refund"), shift: t("shift"), total: t("total"), vat: t("vat"), cash: t("cash"), card: t("card"),
    change: t("change"), cashier: t("cashier"), notFiscal: t("notFiscal"),
  }
}

export function ReceiptPaper({ receipt, company }: { receipt: ReceiptView; company: ReceiptCompany }) {
  const t = useTranslations("pos.paper")
  const locale = useLocale()
  const money = (amount: number) => posMoney(amount, receipt.currency, locale)
  const row = (label: string, value: string, strong = false) => (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? "text-[15px] font-bold" : ""}`}>
      <span>{label}</span>
      <span className="whitespace-nowrap tabular-nums">{value}</span>
    </div>
  )
  const rule = <div className="my-2 border-t border-dashed border-[#a8a29e]" />

  return (
    <div className="pos-paper w-full max-w-[300px] shrink-0 rounded-md bg-[#f7f3ea] px-5 py-5 font-mono text-[12.5px] leading-relaxed text-[#1c1917] shadow-lg" data-testid="pos-paper">
      <style>{PRINT_RULES}</style>
      <div className="text-center">
        <div className="font-bold uppercase">{company.name}</div>
        {company.voen ? <div>VÖEN {company.voen}</div> : null}
        {company.address ? <div>{company.address}</div> : null}
      </div>
      {rule}
      <div className="text-center">
        {receipt.kind === "refund" ? t("refund") : t("sale")} № {receipt.number} · {t("shift")} {receipt.shiftNumber}
        {receipt.kind === "refund" && receipt.refundOfNumber ? <div>{t("refundOf", { number: receipt.refundOfNumber })}</div> : null}
      </div>
      {rule}
      <div className="grid gap-0.5" data-testid="pos-paper-lines">
        {receipt.lines.map((line) => (
          <div key={line.productId} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 break-words">{line.name} × {posQuantity(line.quantity, locale)}</span>
            <span className="whitespace-nowrap tabular-nums">{money(line.total)}</span>
          </div>
        ))}
      </div>
      {rule}
      {row(t("total"), money(receipt.total), true)}
      {receipt.vatAmount > 0 ? row(`${t("vat")} ${posQuantity(receipt.vatPct, locale)}%`, money(receipt.vatAmount)) : null}
      {receipt.cashAmount > 0 ? row(t("cash"), money(receipt.cashGiven ?? receipt.cashAmount)) : null}
      {receipt.cardAmount > 0 ? row(t("card"), money(receipt.cardAmount)) : null}
      {receipt.change > 0 ? row(t("change"), money(receipt.change)) : null}
      {receipt.reason ? <div className="mt-1 break-words">{t("reason")}: {receipt.reason}</div> : null}
      {rule}
      {row(t("cashier"), receipt.cashierName)}
      {row(posDay(receipt.createdAt), posTime(receipt.createdAt))}
      <div className="mt-3 rounded border-2 border-dashed border-[#c2410c] py-1.5 text-center font-bold tracking-wide text-[#c2410c]" data-testid="pos-paper-not-fiscal">
        {t("notFiscal")}
      </div>
    </div>
  )
}

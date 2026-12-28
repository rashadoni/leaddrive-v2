"use client"

/** The act as the customer reads it on paper: the same places and words as the file (src/lib/invoices/reconcile/act-pdf.ts), in the customer's language. */
import { sheetHex } from "@/lib/invoices/look"
import type { Statement } from "@/lib/invoices/reconcile/rules"
import { ACT_WORDS, actPeriod, actResult, moveName } from "@/lib/invoices/reconcile/words"
import type { InvoiceSeller } from "@/lib/invoices/screen-data"
import { sheetDay, sheetMoney, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { cn } from "@/lib/utils"

const MUTED = "text-[#6b625b]"
const CELL = "border-b border-[#ebe5de] py-2 align-top"
/** An act of a year may be long: the sheet on the card shows its two ends, the file has it all. */
const EDGE = 7

export function ActSheet({ statement, seller, customer, currency, language, agreed }: { statement: Statement; seller: InvoiceSeller; customer: string; currency: string; language: SheetLanguage; agreed: { by: string; at: string } | null }) {
  const w = ACT_WORDS[language], money = (value: number) => sheetMoney(value, language)
  const { lines } = statement, long = lines.length > EDGE * 2 + 1
  const result = actResult(statement, { company: seller.name, customer }, currency, language)
  const strong = (label: string, charged: string, paid: string) => <tr className="bg-[#f6f2ee] font-semibold"><td colSpan={2} className="px-2 py-2">{label}</td><td className="whitespace-nowrap py-2 pl-2 text-right tabular-nums">{charged}</td><td className="whitespace-nowrap py-2 pl-3 pr-2 text-right tabular-nums">{paid}</td></tr>
  const short = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(2, 4)}`
  return (
    <article lang={language} data-testid="act-sheet" className="grid gap-4 rounded-[22px] bg-white p-5 text-[14px] leading-snug text-[#1f1a16] shadow-[0_1px_2px_rgb(40_25_10/0.08),0_24px_40px_-32px_rgb(40_25_10/0.5)] @[520px]:p-7">
      <header><h3 className="text-[19px] font-bold tracking-tight" style={{ color: seller.color || sheetHex(null) }}>{w.title}</h3><p className={MUTED}>{actPeriod(statement, language)}</p></header>
      <p className="[overflow-wrap:anywhere]"><span className={cn("block text-[13px]", MUTED)}>{w.parties}</span>{seller.name} / {customer}</p>
      <table className="w-full border-collapse text-[13px] @[420px]:text-[13.5px]">
        <thead><tr className={cn("border-b-2 text-left text-[13px]", MUTED)} style={{ borderColor: seller.color || sheetHex(null) }}><th className="py-1.5 pl-2 font-normal">{w.date}</th><th className="py-1.5 font-normal">{w.document}</th><th className="py-1.5 text-right font-normal">{w.charged}</th><th className="py-1.5 pl-3 pr-2 text-right font-normal">{w.paid}</th></tr></thead>
        <tbody>
          {strong(w.opening, statement.opening >= 0 ? money(statement.opening) : "", statement.opening < 0 ? money(-statement.opening) : "")}
          {lines.length === 0 && <tr><td colSpan={4} className={cn("px-2 py-3", MUTED)}>{w.none}</td></tr>}
          {lines.map((move, index) => long && index >= EDGE && index < lines.length - EDGE ? (index === EDGE ? <tr key="between"><td colSpan={4} className={cn("py-1.5 text-center", CELL, MUTED)}>⋯ {lines.length - EDGE * 2} ⋯</td></tr> : null) : (
            <tr key={move.id}>
              <td className={cn("whitespace-nowrap pl-2 pr-2.5 tabular-nums", CELL, MUTED)}>{short(move.day)}</td><td className={cn("pr-2 [overflow-wrap:anywhere]", CELL)}>{moveName(move, language)}</td>
              <td className={cn("whitespace-nowrap pl-2 text-right tabular-nums", CELL)}>{move.kind === "invoice" ? money(move.amount) : ""}</td><td className={cn("whitespace-nowrap pl-3 pr-2 text-right tabular-nums", CELL)}>{move.kind === "invoice" ? "" : money(move.amount)}</td>
            </tr>
          ))}
          {strong(w.turnover, money(statement.charged), money(statement.paid))}
        </tbody>
      </table>
      <p className="text-[15.5px] font-bold [overflow-wrap:anywhere]">{result.text}{result.debtor && <span className="block text-[14px] font-normal">{result.debtor}</span>}</p>
      {agreed && <p className="rounded-xl bg-[#e4f5ea] px-3.5 py-2.5 font-medium text-[#0b5a36] [overflow-wrap:anywhere]">{w.agreed}: {agreed.by}, {sheetDay(agreed.at, language)}</p>}
      <footer className="grid grid-cols-2 gap-6 pt-1">
        {[[seller.name, [seller.signerTitle || w.boss, seller.signer].filter(Boolean).join(", ")], [customer, ""]].map(([side, who], index) => <div key={index} className="grid content-between gap-7 text-[13px]"><span className="[overflow-wrap:anywhere]"><b className="block font-semibold">{side}</b>{who && <span className={MUTED}>{who}</span>}</span><span className={cn("border-t border-[#8a8079] pt-1", MUTED)}>{w.sign}</span></div>)}
      </footer>
    </article>
  )
}

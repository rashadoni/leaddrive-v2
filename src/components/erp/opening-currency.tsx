"use client"

/**
 * A balance in foreign currency (ERP card 047q; rules D-13.10–D-13.13; the owner's drawing docs/mockups/erp-opening-currency): how much of it, how many manats that is
 * in the books — by the rate of the day, or as the previous program had it — and what a new rate will make of it at the end of the month.
 */
import { useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { rateText, sumIn } from "@/components/erp/currency-parts"
import type { DraftRow, OpeningWork } from "@/components/erp/opening-state"
import { GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { Block, Picture } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { added, CURRENCIES, isZero, less, rateDifference, signOf, type Currency } from "@/lib/erp/currency"
import { currencyTotals, type OpeningLine } from "@/lib/erp/opening-balances"
import { cn } from "@/lib/utils"

const SHOWN: readonly string[] = ["", "USD", "EUR"]
/** «₼ $ €» under the name of a supplier; the rest behind «…». */
export function RowCurrency({ row, disabled, onPick }: { row: Pick<DraftRow, "currency">; disabled: boolean; onPick: (currency: string) => void }) {
  const t = useTranslations("erpWork.opening.currency")
  const [all, setAll] = useState(false)
  const shown = [...SHOWN, ...CURRENCIES.filter((one) => !SHOWN.includes(one) && (all || one === row.currency))]
  const button = "h-9 min-w-10 rounded-xl border px-2.5 text-sm font-extrabold disabled:opacity-60"
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t("which")} data-testid="debt-currency">
      {shown.map((one) => <button key={one || "AZN"} type="button" disabled={disabled} aria-pressed={row.currency === one} aria-label={one || "AZN"} title={one || "AZN"} onClick={() => { if (one !== row.currency) onPick(one) }} className={cn(button, row.currency === one ? cn("border-primary bg-primary/8", GO) : "bg-card hover:bg-muted")} data-testid={`debt-currency-${one || "AZN"}`}>{signOf(one || "AZN")}</button>)}
      {!all && <button type="button" disabled={disabled} aria-label={t("others")} title={t("others")} onClick={() => setAll(true)} className={cn(button, "bg-card hover:bg-muted")} data-testid="debt-currency-more">…</button>}
    </div>
  )
}

/** Two sums side by side: in currency, and what stands in the books. */
export function CurrencySums({ work, row, id, label, disabled, onCurrency, className }: { work: OpeningWork; row: DraftRow; id: string; label: string; disabled: boolean; /** The row of an account appears with its first number. */ onCurrency?: (text: string) => void; className?: string }) {
  const t = useTranslations("erpWork.opening.currency")
  const [own, manats] = [work.wrongOf(row.key, "currencyAmount"), work.wrongOf(row.key, "amount")]
  const field = (name: "currency" | "manats", text: string, value: string, sign: string, wrong: typeof own, onType: (text: string) => void) => (
    <div className="min-w-0">
      <Label htmlFor={`${id}-${name}`} className="text-[0.82rem] font-normal text-muted-foreground">{text}</Label>
      <span className="relative mt-1 block"><Input id={`${id}-${name}`} value={value} inputMode="decimal" maxLength={20} placeholder="0,00" autoComplete="off" disabled={disabled} onChange={(event) => onType(event.target.value)} className={cn("h-11 rounded-xl pr-8 text-right font-bold tabular-nums", sign.length > 1 && "pr-13", wrong && PROBLEM_FIELD)} data-testid={`${name}-amount`} /><b className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-muted-foreground" aria-hidden>{sign}</b></span>
      {wrong && <FieldProblem text={t(wrong.problem === "number" ? "problems.number" : name === "manats" ? "problems.manats" : "problems.amount")} testId={`problem-${name}`} />}
    </div>
  )
  return (
    <div className={cn("grid grid-cols-2 gap-x-3", className)} data-testid="currency-sums">
      {field("currency", label, row.currencyAmount, signOf(row.currency), own, onCurrency ?? ((text) => work.typeCurrency(row, text)))}
      {field("manats", t("inBooks"), work.manatsOf(row), "₼", manats, (text) => work.typeManats(row, text))}
    </div>
  )
}

/** The rate under the two sums; manats of their own are not evened, only named (rule D-13.12). */
export function RateNote({ work, row, className }: { work: OpeningWork; row: DraftRow; className?: string }) {
  const t = useTranslations("erpWork.opening.currency")
  const rate = work.rateOf(row.currency)
  if (rate === undefined) return null
  if (rate === null) return <p className={cn("text-sm text-muted-foreground", className)} data-testid="rate-note">{t("noRate")}</p>
  const line = work.lineOf(row), difference = isSum(line.currencyAmount) && isSum(line.amount) ? rateDifference(line, rate) : "0.00"
  if (isZero(difference)) return <p className={cn("text-sm tabular-nums text-muted-foreground", className)} data-testid="rate-note">{t(work.rateByHand(row.currency) ? "rateByHand" : "rate", { currency: signOf(row.currency), rate: rateText(rate) })}</p>
  return (
    <p className={cn("rounded-xl bg-primary/8 px-3.5 py-2.5 text-sm leading-snug", className)} data-testid="rate-difference">
      {t("difference", { sum: manat(added([line.amount, difference])), difference: manat(difference.replace("-", "")) })}{" "}
      {work.editable && <button type="button" onClick={() => work.byRate(row)} className={cn("font-bold hover:underline", GO)} data-testid="rate-apply">{t("apply")}</button>}
    </p>
  )
}

/** «Из них 9 500,00 $»: what of a total is in currency. */
export function CurrencyTags({ lines }: { lines: readonly Pick<OpeningLine, "currency" | "currencyAmount">[] }) {
  const t = useTranslations("erpWork.opening.currency")
  const totals = currencyTotals(lines).filter((one) => isSum(one.sum))
  if (!totals.length) return null
  return <span className="flex w-full flex-wrap items-center justify-end gap-1.5 text-sm text-muted-foreground" data-testid="currency-totals">{t("ofThem")} {totals.map((one) => <b key={one.currency} className="whitespace-nowrap rounded-lg bg-muted px-2 py-0.5 tabular-nums text-foreground">{sumIn(one.sum, one.currency)}</b>)}</span>
}

/** «А если к концу месяца курс изменится?»: pulled by hand, nothing is written — the closing of the month does it (rule D-13.8). */
export function RateChange({ work, nameOf }: { work: OpeningWork; nameOf: (row: DraftRow) => ReactNode }) {
  const t = useTranslations("erpWork.opening.currency")
  const [moved, setMoved] = useState<{ currency: string; percent: number }>({ currency: "", percent: 0 })
  const rows = work.rows.filter((row) => row.currency && isSum(work.lineOf(row).currencyAmount) && work.rateOf(row.currency))
  if (!rows.length) return null
  const used = CURRENCIES.filter((one: Currency) => rows.some((row) => row.currency === one))
  const currency = used.find((one) => one === moved.currency) ?? used[0], percent = moved.currency === currency ? moved.percent : 0
  const rateNow = (of: string) => { const rate = work.rateOf(of)!; return of === currency ? (Number(rate) * (1 + percent / 100)).toFixed(6) : rate }
  /** Dearer money and a dearer advance are ours to gain, a dearer debt to lose. */
  const gains = rows.map((row) => { const difference = rateDifference(work.lineOf(row), rateNow(row.currency)); return { row, gain: row.debtKind === "debt" ? less("0.00", difference) : difference } })
  const all = added(gains.map((one) => one.gain))
  const tone = (sum: string) => (isZero(sum) ? "" : sum.startsWith("-") ? "text-red-700 dark:text-red-300" : "text-green-800 dark:text-green-300")
  return (
    <Block title={t("change.title")} testId="rate-change">
      <div className="flex items-center gap-3"><Picture name="currency" from="accounting" size="sm" /><p className="min-w-0 flex-1 text-sm leading-snug text-muted-foreground">{t("change.text")}</p></div>
      {used.length > 1 && <div className="mt-2 flex gap-1.5">{used.map((one) => <button key={one} type="button" aria-pressed={one === currency} onClick={() => setMoved({ currency: one, percent: 0 })} className={cn("h-9 min-w-11 rounded-xl border px-2.5 text-sm font-extrabold", one === currency ? cn("border-primary bg-primary/8", GO) : "bg-card")} data-testid={`change-${one}`}>{signOf(one)}</button>)}</div>}
      <p className="mt-3 font-bold tabular-nums" data-testid="change-rate">1 {signOf(currency)} = {rateText(rateNow(currency)).slice(0, 6)} ₼</p>
      <input type="range" min={-10} max={10} step={1} value={percent} aria-label={t("change.title")} onChange={(event) => setMoved({ currency, percent: Number(event.target.value) })} className="h-8 w-full accent-[#ea580c]" data-testid="change-range" />
      <ul className="space-y-1.5 text-sm">{gains.map(({ row, gain }) => <li key={row.key} className="flex justify-between gap-3"><span className="min-w-0 break-words">{nameOf(row)}</span><b className={cn("whitespace-nowrap tabular-nums", tone(gain))}>{isZero(gain) || gain.startsWith("-") ? "" : "+"}{manat(gain)}</b></li>)}</ul>
      <p className="mt-2 flex justify-between gap-3 border-t pt-2 font-bold" data-testid="change-total"><span>{t(all.startsWith("-") ? "change.loss" : "change.gain")}</span><span className="whitespace-nowrap tabular-nums">{manat(all.replace("-", ""))}</span></p>
      <p className="mt-1.5 text-sm leading-snug text-muted-foreground">{t("change.itself")}</p>
    </Block>
  )
}

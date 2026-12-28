"use client"

/** «Nəyə görə?»: the lines of the invoice — from the catalogue by a press, or written by hand. */
import { useState } from "react"
import { Minus, Plus, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { fieldClass, sumText, useInvoiceWords } from "../board/kit"
import { emptyLine, lineKey, typed, type FormLine, type FormProblem, type FormState } from "./model"

export interface FormProduct { id: string; name: string; price: number; currency?: string | null; description?: string | null; unit?: string | null; priceMode?: string | null; isActive?: boolean }
const CHIPS = 6
const fold = (value: string) => value.toLocaleLowerCase("az").replace(/[əıöüğşç]/g, (letter) => ({ ə: "e", ı: "i", ö: "o", ü: "u", ğ: "g", ş: "s", ç: "c" })[letter] ?? letter)

export function FormLines({ form, products, used, problems, onChange }: { form: Pick<FormState, "lines" | "columns" | "currency">; products: FormProduct[]; used: readonly string[]; problems: FormProblem[]; onChange: (lines: FormLine[]) => void }) {
  const { t, locale } = useInvoiceWords()
  const [search, setSearch] = useState("")
  /** Lines whose words and discount are open: a line that has them opens with them. */
  const [detailed, setDetailed] = useState<ReadonlySet<string>>(new Set())
  const set = (key: string, change: Partial<FormLine>) => onChange(form.lines.map((line) => (line.key === key ? { ...line, ...change } : line)))
  const step = (line: FormLine, by: number) => set(line.key, { quantity: String(Math.max(1, Math.round(((typed(line.quantity) || 0) + by) * 100) / 100)).replace(".", ",") })
  // A product priced in another currency is not offered: there are no exchange rates to put it into this invoice.
  const fitting = products.filter((one) => one.isActive !== false && (!one.currency || one.currency.toUpperCase() === form.currency))
  const rank = new Map(used.map((id, index) => [id, index]))
  const chips = fitting.filter((one) => fold(one.name).includes(fold(search.trim()))).sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99)).slice(0, CHIPS)
  const add = (product: FormProduct) => {
    const line: FormLine = { key: lineKey(), productId: product.id, name: product.name, description: product.description ?? "", quantity: "1", price: product.priceMode === "on_request" || !product.price ? "" : String(product.price).replace(".", ","), discount: "" }
    // The row nobody has written in is taken instead of standing empty over the product.
    const empty = form.lines.findIndex((one) => !one.name.trim() && !one.price.trim())
    onChange(empty < 0 ? [...form.lines, line] : form.lines.map((one, index) => (index === empty ? line : one)))
    setSearch("")
  }
  const wrong = (key: string) => problems.find((one) => one.line === key)?.code
  return (
    <div className="grid gap-3">
      {form.lines.length > 0 && (
        <ul className="grid gap-3.5" data-testid="form-lines">
          {form.lines.map((line) => {
            const problem = wrong(line.key)
            const details = detailed.has(line.key) || !!line.discount || !!line.description
            return (
              <li key={line.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_40px] items-start gap-2 @[600px]:grid-cols-[minmax(0,1fr)_132px_124px_40px]" data-testid="form-line">
                <input value={line.name} maxLength={300} autoComplete="off" aria-label={t("form.lineName")} aria-invalid={problem === "name"} placeholder={t("form.linePlaceholder")} onChange={(event) => set(line.key, { name: event.target.value })} className={cn(fieldClass(false, problem === "name"), "col-span-2 @[600px]:col-span-1")} />
                <button type="button" aria-label={t("form.removeLine")} title={t("form.removeLine")} onClick={() => onChange(form.lines.filter((one) => one.key !== line.key))} className="grid h-11 w-10 place-items-center rounded-[10px] text-muted-foreground hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[600px]:order-last dark:hover:bg-red-950/40"><X className="h-[18px] w-[18px]" aria-hidden /></button>
                <span className="grid grid-cols-[38px_minmax(0,1fr)_38px] items-center gap-1">
                  <Step label={t("form.less")} onClick={() => step(line, -1)}><Minus aria-hidden /></Step>
                  <input value={line.quantity} inputMode="decimal" autoComplete="off" aria-label={t("form.quantity")} aria-invalid={problem === "quantity"} onChange={(event) => set(line.key, { quantity: event.target.value })} className={cn(fieldClass(false, problem === "quantity"), "px-1 text-center font-semibold")} />
                  <Step label={t("form.more")} onClick={() => step(line, 1)}><Plus aria-hidden /></Step>
                </span>
                <input value={line.price} inputMode="decimal" autoComplete="off" aria-label={t("form.price")} aria-invalid={problem === "price"} placeholder={t("form.price")} onChange={(event) => set(line.key, { price: event.target.value })} className={cn(fieldClass(false, problem === "price"), "text-right tabular-nums")} />
                {form.columns.map((column) => <input key={column.key} value={line.customFields?.[column.key] ?? ""} maxLength={200} autoComplete="off" aria-label={column.label} placeholder={column.label} onChange={(event) => set(line.key, { customFields: { ...line.customFields, [column.key]: event.target.value } })} className={cn(fieldClass(), "col-span-full text-[15px] @[600px]:order-last")} />)}
                {details ? (
                  <span className="col-span-full grid grid-cols-[minmax(0,1fr)_112px] gap-2 @[600px]:order-last @[600px]:pr-12">
                    <textarea value={line.description} rows={1} maxLength={2000} aria-label={t("form.lineText")} placeholder={t("form.lineText")} onChange={(event) => set(line.key, { description: event.target.value })} className={cn(fieldClass(), "resize-y text-[15px] [field-sizing:content]")} />
                    <input value={line.discount} inputMode="decimal" autoComplete="off" aria-label={t("form.lineDiscount")} aria-invalid={problem === "discount"} placeholder={t("form.lineDiscount")} onChange={(event) => set(line.key, { discount: event.target.value })} className={cn(fieldClass(false, problem === "discount"), "text-right text-[15px] tabular-nums")} />
                  </span>
                ) : <button type="button" data-testid="form-line-details" onClick={() => setDetailed((before) => new Set(before).add(line.key))} className="col-span-full justify-self-start rounded text-[14px] font-medium text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[600px]:order-last dark:text-orange-300">{t("form.lineMore")}</button>}
                {problem && <p role="alert" data-testid="field-problem" className="col-span-full text-sm font-medium text-red-700 @[600px]:order-last dark:text-red-400">{t(`form.problem.${problem}`)}</p>}
              </li>
            )
          })}
        </ul>
      )}
      <div className="grid gap-2">
        {fitting.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium text-muted-foreground">{t("form.fromCatalogue")}</span>
          {fitting.length > CHIPS && <label className="flex min-h-10 min-w-0 flex-[0_1_230px] items-center gap-2 rounded-xl border bg-card px-3 focus-within:ring-2 focus-within:ring-ring"><Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("form.findProduct")} aria-label={t("form.findProduct")} data-testid="form-product-search" className="min-h-9 w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" /></label>}</div>}
        <div className="flex flex-wrap gap-2" data-testid="form-catalogue">
          {chips.map((product) => (
            <button key={product.id} type="button" onClick={() => add(product)} data-testid="form-product" className="inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-xl border bg-card px-3.5 py-1.5 text-left text-[14.5px] font-medium hover:border-foreground/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="[overflow-wrap:anywhere]">{product.name}</span><b className="whitespace-nowrap font-semibold tabular-nums">{product.priceMode === "on_request" || !product.price ? t("form.byAgreement") : sumText(product.price, form.currency, locale).replace(/[.,]00(?=\u00a0)/, "")}</b>
            </button>
          ))}
          {search.trim() && chips.length === 0 && <p className="py-2.5 text-[14.5px] text-muted-foreground">{t("nothingFound")}</p>}
          <button type="button" onClick={() => onChange([...form.lines, emptyLine()])} data-testid="form-blank" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-foreground/30 px-3.5 text-[14.5px] font-medium hover:border-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Plus className="h-4 w-4" aria-hidden />{t("form.blankLine")}</button>
        </div>
      </div>
    </div>
  )
}

function Step({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} onClick={onClick} className="grid h-11 place-items-center rounded-[10px] border bg-card hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-4 [&_svg]:w-4">{children}</button>
}

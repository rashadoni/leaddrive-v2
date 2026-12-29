"use client"

/** Prices agreed with the supplier until a day: write one, take it from what was bought, order by them with one press. */
import { useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Pill } from "@/components/erp/work-parts"
import { readSum } from "@/components/procurement/budget/new-budget"
import { Block, localDay, priceText, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { SupplierAct, SupplierCard } from "@/lib/procurement/supplier-card/store"
import { supplierRequest, useSupplierRefusal } from "./parts"

const MONTHS = [3, 6, 12] as const
const inMonths = (count: number) => { const date = new Date(); date.setMonth(date.getMonth() + count); return date.toLocaleDateString("en-CA") }
const EMPTY = { name: "", unit: "", price: "", currency: "AZN", validUntil: "" }

export function SupplierPrices({ card, busy, mayWrite, run }: { card: SupplierCard; busy: boolean; mayWrite: boolean; run: (act: SupplierAct, done?: string) => Promise<unknown> }) {
  const t = useTranslations("procurement.supplierCard"), locale = useLocale(), router = useRouter(), refusal = useSupplierRefusal(), { day } = useCardDays()
  const [form, setForm] = useState<typeof EMPTY | null>(null), [problem, setProblem] = useState(""), [counts, setCounts] = useState<Record<string, number>>({}), [ordering, setOrdering] = useState(false)
  const known = (name: string) => card.prices.some((one) => one.name.toLocaleLowerCase("az") === name.toLocaleLowerCase("az"))
  const bought = card.bought.filter((one) => !known(one.name)).slice(0, 6)
  const start = (of: Partial<typeof EMPTY> = {}) => { setForm({ ...EMPTY, currency: card.prices[0]?.currency ?? "AZN", validUntil: inMonths(6), ...of }); setProblem("") }
  const save = async () => {
    const price = form && readSum(form.price)
    if (!form?.name.trim()) { setProblem(t("needName")); return }
    if (!price) { setProblem(t("needPrice")); return }
    if (!form.validUntil || form.validUntil < localDay()) { setProblem(t("refused.PRICE_DAY")); return }
    if (await run({ act: "agree_price", name: form.name.trim(), unit: form.unit.trim() || null, price, currency: form.currency, validUntil: form.validUntil }, t("done.price"))) setForm(null)
  }
  const live = card.prices.filter((one) => !one.expired), chosen = live.filter((one) => counts[one.id] > 0), currency = chosen[0]?.currency
  const total = chosen.reduce((sum, one) => sum + one.price * counts[one.id], 0)
  const set = (id: string, value: number) => setCounts({ ...counts, [id]: Math.max(0, Math.round(value * 10_000) / 10_000) })
  const order = async () => {
    setOrdering(true)
    try { const made = await supplierRequest<{ id: string }>(`/${card.id}/order`, "POST", { lines: chosen.map((one) => ({ priceId: one.id, quantity: counts[one.id] })) }); router.push(`/procurement/orders/${made.id}`) } catch (error) { toast.error(refusal(error)); setOrdering(false) }
  }
  return (
    <Block title={t("prices")} testId="supplier-prices" side={mayWrite && !form && <Button variant="outline" className="h-11 rounded-xl px-3" onClick={() => start()} data-testid="price-new"><Plus className="mr-1.5 size-4" />{t("newPrice")}</Button>}>
      <p className="-mt-1 mb-3 text-sm text-muted-foreground">{t("pricesText")}</p>
      {form && (
        <form className="mb-4 grid gap-4 rounded-2xl bg-muted/50 p-4" data-testid="price-form" onSubmit={(event) => { event.preventDefault(); if (!busy) void save() }}>
          <div className="grid gap-3 @[640px]:grid-cols-[minmax(0,1fr)_8rem_9rem]">
            <label className="grid gap-1.5 text-sm font-semibold">{t("priceName")}<Input autoFocus className="h-12 rounded-xl text-base" maxLength={300} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} data-testid="price-name" /></label>
            <label className="grid gap-1.5 text-sm font-semibold">{t("priceUnit")}<Input className="h-12 rounded-xl text-base" maxLength={40} placeholder={t("unitHint")} value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} data-testid="price-unit" /></label>
            <label className="grid gap-1.5 text-sm font-semibold">{t("priceSum")}<Input inputMode="decimal" className="h-12 rounded-xl text-base font-bold tabular-nums" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} data-testid="price-sum" /></label>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3"><div className="grid gap-1.5 text-sm font-semibold">{t("priceUntil")}<span className="flex flex-wrap items-center gap-2">{MONTHS.map((count) => <Pill key={count} on={form.validUntil === inMonths(count)} onPress={() => setForm({ ...form, validUntil: inMonths(count) })}>{t("months", { count })}</Pill>)}<Input type="date" className="h-11 w-44 rounded-xl" aria-label={t("priceUntil")} value={form.validUntil} onChange={(event) => setForm({ ...form, validUntil: event.target.value })} data-testid="price-until" /></span></div>
            <div className="grid gap-1.5 text-sm font-semibold">{t("currency")}<span className="flex flex-wrap gap-2">{["AZN", "USD", "EUR"].map((one) => <Pill key={one} on={form.currency === one} onPress={() => setForm({ ...form, currency: one })}>{one}</Pill>)}</span></div></div>
          {problem && <p role="alert" className="font-semibold text-red-700 dark:text-red-400" data-testid="price-problem">{problem}</p>}
          <div className="flex flex-wrap gap-2"><Button type="submit" className="h-12 rounded-xl px-5 text-base" disabled={busy} data-testid="price-save">{busy && <Loader2 className="mr-2 size-5 animate-spin" />}{t("savePrice")}</Button><Button type="button" variant="ghost" className="h-12 rounded-xl" onClick={() => setForm(null)}>{t("no")}</Button></div>
        </form>
      )}
      {mayWrite && !form && bought.length > 0 && <div className="mb-4 grid gap-2" data-testid="price-bought"><span className="text-sm font-semibold">{t("fromBought")}</span><span className="flex flex-wrap gap-2">{bought.map((one) => <button key={`${one.name}|${one.unit}`} type="button" onClick={() => start({ name: one.name, unit: one.unit ?? "", price: String(one.price).replace(".", locale === "en" ? "." : ","), currency: one.currency })} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border bg-card px-3.5 text-left text-sm font-semibold transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Plus className="size-4 shrink-0 text-primary" aria-hidden /><span className="truncate">{one.name}</span><span className="shrink-0 font-normal text-muted-foreground tabular-nums">{priceText(one.price, one.currency, locale)}</span></button>)}</span></div>}
      {card.prices.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5 @[760px]:grid-cols-2">{card.prices.map((one) => { const count = counts[one.id] ?? 0, other = Boolean(currency && currency !== one.currency); return (
          <li key={one.id} className={cn("grid content-start gap-2.5 rounded-2xl border p-3.5", count > 0 && "border-2 border-primary", one.expired && "opacity-70")} data-testid={`price-${one.name}`}>
            <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{one.name}</b><span className={cn("text-sm", one.expired ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")}>{t(one.expired ? "endedOn" : "validTo", { day: day(one.validUntil) })}</span></div><span className="shrink-0 text-right text-lg font-extrabold leading-tight tabular-nums">{priceText(one.price, one.currency, locale)}{one.unit && <span className="block text-sm font-normal text-muted-foreground">{one.unit}</span>}</span></div>
            {mayWrite && <div className="flex items-center justify-between gap-2">{one.expired || card.block ? <Button variant="outline" className="h-11 rounded-xl" onClick={() => start({ name: one.name, unit: one.unit ?? "", price: String(one.price).replace(".", locale === "en" ? "." : ","), currency: one.currency })}>{t("renew")}</Button> : <span className="flex items-center gap-1.5"><Button variant="outline" size="icon" className="size-11 rounded-xl" aria-label={t("less")} disabled={count === 0} onClick={() => set(one.id, count - 1)}><Minus className="size-4" /></Button><Input inputMode="decimal" className="h-11 w-20 rounded-xl text-center font-bold tabular-nums" aria-label={t("howMany", { name: one.name })} disabled={other} value={count || ""} placeholder="0" onChange={(event) => { const value = Number(event.target.value.replace(",", ".")); if (Number.isFinite(value)) set(one.id, value) }} data-testid={`price-count-${one.name}`} /><Button variant="outline" size="icon" className="size-11 rounded-xl" aria-label={t("more")} disabled={other} onClick={() => set(one.id, count + 1)} data-testid={`price-more-${one.name}`}><Plus className="size-4" /></Button></span>}
              <Button variant="ghost" size="icon" className="size-11 rounded-xl text-muted-foreground" aria-label={t("dropPrice", { name: one.name })} title={t("dropPrice", { name: one.name })} disabled={busy} onClick={() => void run({ act: "drop_price", priceId: one.id }, t("done.priceDropped"))}><Trash2 className="size-4" /></Button></div>}
          </li>
        ) })}</ul>
      )}
      {!card.prices.length && !form && !bought.length && <p className="text-muted-foreground">{t("noPrices")}</p>}
      {chosen.length > 0 && <div className="sticky bottom-3 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3.5 shadow-lg" data-testid="price-order"><span><span className="text-sm text-muted-foreground">{t("chosen", { count: chosen.length })}</span><b className="block text-xl tabular-nums">{sumText(total, currency!, locale)}</b></span><Button className="h-12 rounded-xl px-5 text-base" disabled={ordering} onClick={() => void order()} data-testid="price-order-yes">{ordering ? <Loader2 className="mr-2 size-5 animate-spin" /> : <ShoppingCart className="mr-2 size-5" />}{t("makeOrder")}</Button></div>}
    </Block>
  )
}

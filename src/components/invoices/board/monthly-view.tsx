"use client"

/**
 * «Hər ay»: the invoices that are made by themselves — for whom, on which day next, whether they go to the customer or
 * wait as a draft — with a switch on each. The rule itself is written on `/invoices/recurring`.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { calculateInvoiceTotals } from "@/lib/invoice-calculations"
import { normalizeTaxRate } from "@/lib/validation/numeric"
import { cn } from "@/lib/utils"
import { rowClass, TONE } from "./invoice-row"
import { askInvoices, Face, useInvoiceWords } from "./kit"

interface Rule {
  id: string; title: string; frequency: string; intervalCount: number; isActive: boolean; nextRunDate: string | null; currency: string
  includeVat: boolean; taxRate: number; autoSend?: boolean; company?: { id: string; name: string } | null
  items: { quantity: number; unitPrice: number; discount: number }[]
}
const FREQUENCIES = ["daily", "weekly", "monthly", "quarterly", "yearly"]

export function MonthlyView({ canWrite }: { canWrite: boolean }) {
  const words = useInvoiceWords()
  const { t, money, day } = words
  const [rules, setRules] = useState<Rule[] | null>(null)
  const read = useCallback(() => askInvoices<Rule[]>("/api/v1/recurring-invoices").then((answer) => setRules(answer ?? []), () => setRules([])), [])
  useEffect(() => { void read() }, [read])
  const press = async (rule: Rule) => {
    setRules((before) => before?.map((one) => (one.id === rule.id ? { ...one, isActive: !rule.isActive } : one)) ?? null)
    try { await askInvoices(`/api/v1/recurring-invoices/${rule.id}`, "PUT", { isActive: !rule.isActive }) } catch (error) { toast.error(words.refusal(error)) }
    void read()
  }
  if (!rules) return <p className="flex items-center justify-center gap-2 px-4 py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p>
  const add = canWrite && <Button asChild variant="outline" className="h-10 !rounded-xl"><Link href="/invoices/recurring?new=1"><Plus aria-hidden />{t("monthly.add")}</Link></Button>
  if (rules.length === 0) return <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="monthly-none"><p className="max-w-[52ch] text-muted-foreground">{t("monthly.none")}</p>{add}</div>
  return (
    <div data-testid="monthly">
      {rules.map((rule, index) => {
        const total = calculateInvoiceTotals(rule.items.map((item) => ({ quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), discount: Number(item.discount) || 0 })), "percentage", 0, normalizeTaxRate(Number(rule.taxRate) || 0), rule.includeVat).totalAmount
        const next = rule.nextRunDate ? day(rule.nextRunDate.slice(0, 10)) : null
        return (
          <div key={rule.id} className={rowClass(index === 0, "@[760px]:grid-cols-[44px_minmax(0,1.5fr)_minmax(0,1.05fr)_142px_150px]")} data-testid="monthly-row">
            <Face name={rule.company?.name ?? rule.title} />
            <div className="min-w-[33%] flex-1 basis-0"><b className="block truncate text-[15.5px] font-semibold">{rule.company?.name ?? t("noCustomer")}</b><span className="block truncate text-[13.5px] text-muted-foreground">{rule.title}</span></div>
            <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none">
              <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", TONE[rule.isActive ? "paid" : "off"])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{rule.isActive ? next ? t("monthly.next", { day: next }) : t("monthly.over") : t("monthly.stopped")}</b>
              <span className="block text-[13.5px] leading-snug text-muted-foreground">{t(rule.isActive ? rule.autoSend ? "monthly.sends" : "monthly.drafts" : "monthly.resume")}</span>
            </div>
            <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(total, rule.currency)}</b><span className="block text-[13px] text-muted-foreground">{rule.intervalCount > 1 || !FREQUENCIES.includes(rule.frequency) ? t("monthly.every", { count: rule.intervalCount, unit: rule.frequency }) : t(`monthly.per.${rule.frequency}`)}</span></div>
            <div className="order-3 flex items-center justify-end gap-2 @[760px]:order-none">
              {canWrite && <Button asChild variant="ghost" className="h-10 !rounded-xl px-2 text-[14.5px]"><Link href={`/invoices/recurring?edit=${rule.id}`}>{t("monthly.change")}</Link></Button>}
              <Switch checked={rule.isActive} disabled={!canWrite} onCheckedChange={() => void press(rule)} aria-label={t("monthly.switch", { name: rule.company?.name ?? rule.title })} className="data-[state=checked]:bg-emerald-700" />
            </div>
          </div>
        )
      })}
      <div className="px-3 pb-2 pt-3">{add}</div>
    </div>
  )
}

"use client"

/** «Hər ay»: the payments that come by themselves, a week before their day — with a switch, the sum and the day on each. */
import Link from "next/link"
import { useCallback, useEffect, useId, useState } from "react"
import { Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Face, fieldClass, Labelled } from "@/components/invoices/board/kit"
import { rowClass } from "@/components/invoices/board/invoice-row"
import { typedNumber } from "@/lib/clm/contract-documents"
import type { MonthlyRow } from "@/lib/finance/pay/monthly"
import { cn } from "@/lib/utils"
import { askPay, PAY_API, PAY_TONE, usePayWords } from "./kit"

export function MonthlyPayments({ canWrite, canDelete, onChanged }: { canWrite: boolean; canDelete: boolean; onChanged: () => void }) {
  const words = usePayWords()
  const { t, money, day } = words
  const [rules, setRules] = useState<MonthlyRow[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const read = useCallback(() => askPay<MonthlyRow[]>(`${PAY_API}/monthly`).then(setRules, () => setRules([])), [])
  useEffect(() => { void read() }, [read])
  const change = async (id: string, body: Record<string, unknown>, said?: string) => {
    try { await askPay(`${PAY_API}/monthly/${id}`, "PUT", body); if (said) toast.success(said); onChanged(); return true } catch (error) { toast.error(words.refusal(error)); return false } finally { void read() }
  }
  const remove = async (id: string) => { try { await askPay(`${PAY_API}/monthly/${id}`, "DELETE"); toast.success(t("monthly.removed")); setOpen(null) } catch (error) { toast.error(words.refusal(error)) } void read() }
  if (!rules) return <p className="flex items-center justify-center gap-2 px-4 py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p>
  const add = canWrite && <Button asChild variant="outline" className="h-10 !rounded-xl"><Link href="/finance/pay/new?monthly=1" data-testid="monthly-add"><Plus aria-hidden />{t("monthly.add")}</Link></Button>
  if (rules.length === 0) return <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="monthly-none"><p className="max-w-[52ch] text-muted-foreground">{t("monthly.none")}</p>{add}</div>
  return (
    <div data-testid="monthly">
      {rules.map((rule, index) => (
        <div key={rule.id}>
          <div className={rowClass(index === 0, "@[760px]:grid-cols-[44px_minmax(0,1.5fr)_minmax(0,1.05fr)_142px_150px]")} data-testid="monthly-row">
            <Face name={rule.name} />
            <div className="min-w-[33%] flex-1 basis-0"><b className="block truncate text-[15.5px] font-semibold">{rule.name}</b><span className="block truncate text-[13.5px] text-muted-foreground">{rule.title}</span></div>
            <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none">
              <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", PAY_TONE[rule.isActive ? "good" : "off"])}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{rule.isActive ? t("monthly.day", { day: rule.dayOfMonth }) : t("monthly.stopped")}</b>
              <span className="block text-[13.5px] leading-snug text-muted-foreground">{rule.isActive ? t("monthly.appears", { day: day(rule.appearsOn) }) : t("monthly.resume")}</span>
            </div>
            <div className="order-1 text-right tabular-nums @[760px]:order-none"><b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(rule.amount, rule.currency)}</b><span className="block text-[13px] text-muted-foreground">{t("monthly.per")}</span></div>
            <div className="order-3 flex items-center justify-end gap-2 @[760px]:order-none">
              {canWrite && <Button variant="ghost" className="h-10 !rounded-xl px-2 text-[14.5px]" aria-expanded={open === rule.id} data-testid="monthly-change" onClick={() => setOpen(open === rule.id ? null : rule.id)}>{t(open === rule.id ? "close" : "change")}</Button>}
              <Switch checked={rule.isActive} disabled={!canWrite} onCheckedChange={(isActive) => void change(rule.id, { isActive })} aria-label={t("monthly.switch", { name: rule.name })} className="data-[state=checked]:bg-emerald-700" />
            </div>
          </div>
          {open === rule.id && <div className="mx-1 mb-2.5 rounded-2xl bg-muted/60 p-4 @container @[760px]:mx-2 @[760px]:p-5"><MonthlyForm rule={rule} canDelete={canDelete} onRemove={() => void remove(rule.id)} onSave={async (body) => { if (await change(rule.id, body, t("monthly.saved"))) setOpen(null) }} /></div>}
        </div>
      ))}
      <div className="px-3 pb-2 pt-3">{add}</div>
    </div>
  )
}

function MonthlyForm({ rule, canDelete, onSave, onRemove }: { rule: MonthlyRow; canDelete: boolean; onSave: (body: Record<string, unknown>) => Promise<void>; onRemove: () => void }) {
  const { t } = usePayWords()
  const id = useId()
  const [title, setTitle] = useState(rule.title)
  const [sum, setSum] = useState(String(rule.amount).replace(".", ","))
  const [on, setOn] = useState(String(rule.dayOfMonth))
  const [asked, setAsked] = useState(false)
  const amount = typedNumber(sum)
  const sumWrong = asked && !(amount !== null && amount > 0)
  const dayWrong = asked && !(Number(on) >= 1 && Number(on) <= 31)
  const save = () => { setAsked(true); if (amount !== null && amount > 0 && Number(on) >= 1 && Number(on) <= 31 && title.trim()) void onSave({ title: title.trim(), amount, dayOfMonth: Math.trunc(Number(on)) }) }
  return (
    <div className="grid gap-3.5" data-testid="monthly-form">
      <div className="grid gap-3.5 @[620px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Labelled label={t("form.what")} htmlFor={`${id}-title`}><input id={`${id}-title`} value={title} maxLength={300} onChange={(event) => setTitle(event.target.value)} className={fieldClass()} /></Labelled>
        <Labelled label={t("file.sum")} htmlFor={`${id}-sum`} problem={sumWrong ? t("pay.sumNeeded") : null}><input id={`${id}-sum`} data-testid="monthly-sum" inputMode="decimal" value={sum} onChange={(event) => setSum(event.target.value)} className={fieldClass(false, sumWrong)} /></Labelled>
        <Labelled label={t("monthly.whichDay")} htmlFor={`${id}-day`} problem={dayWrong ? t("monthly.dayWrong") : null}><input id={`${id}-day`} data-testid="monthly-day" inputMode="numeric" value={on} onChange={(event) => setOn(event.target.value.replace(/\D/g, "").slice(0, 2))} className={fieldClass(false, dayWrong)} /></Labelled>
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button className="h-11 !rounded-xl px-5" data-testid="monthly-save" onClick={save}>{t("save")}</Button>{canDelete && <Button variant="ghost" className="h-11 !rounded-xl text-red-700 dark:text-red-400" onClick={onRemove}>{t("monthly.remove")}</Button>}</div>
    </div>
  )
}

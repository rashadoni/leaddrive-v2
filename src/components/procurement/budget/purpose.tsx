"use client"

/** Who a purchase is for and what kind it is, with how the budget stands at once. Without departments it draws nothing: budgets are for whoever keeps them. */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Pencil } from "lucide-react"
import { Pill } from "@/components/erp/work-parts"
import { sumText } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { BudgetState } from "@/lib/procurement/budget/rules"
import type { Department } from "@/lib/procurement/budget/store"
import { budgetRequest } from "./parts"

export interface Purpose { departmentId: string | null; category: string }
export interface Hint { state: BudgetState; usedPct: number; category: string; free?: number; amount?: number; currency?: string }
interface Answer { departments: Department[]; categories: string[]; hint: Hint | null }

export function BudgetHintLine({ hint, chosen }: { hint: Hint | null; chosen: boolean }) {
  const t = useTranslations("procurement.budgets.hint"), locale = useLocale()
  if (!chosen) return null
  const bad = hint?.state === "over", hot = hint?.state === "low"
  return <p className={cn("rounded-xl px-3 py-2 text-sm font-medium", bad ? "bg-destructive/10 text-red-700 dark:text-red-300" : hot ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "bg-muted text-muted-foreground")} role="status" data-testid="budget-hint">
    {!hint ? t("none") : hint.free !== undefined ? t(bad ? "overSum" : "freeSum", { sum: sumText(Math.abs(hint.free), hint.currency!, locale), all: sumText(hint.amount!, hint.currency!, locale) }) : t(bad ? "over" : hot ? "low" : "ok", { pct: hint.usedPct })}
  </p>
}

export function PurposeFields({ value, onChange }: { value: Purpose; onChange: (next: Purpose) => void }) {
  const t = useTranslations("procurement.budgets.purpose")
  const [answer, setAnswer] = useState<Answer | null>(null)
  const reads = useRef(0)
  useEffect(() => {
    const read = ++reads.current
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ ...(value.departmentId ? { department: value.departmentId } : {}), ...(value.category.trim() ? { category: value.category.trim() } : {}) })
      budgetRequest<Answer>(`/budgets/hint?${query}`).then((next) => { if (read === reads.current) setAnswer(next) }, () => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [value.departmentId, value.category])
  if (!answer?.departments.length) return null
  return (
    <div className="grid gap-2.5 rounded-2xl border p-3.5" data-testid="purpose">
      <p className="font-semibold">{t("who")}</p>
      <div className="flex flex-wrap gap-2">{answer.departments.map((one) => <Pill key={one.id} on={value.departmentId === one.id} onPress={() => onChange({ ...value, departmentId: value.departmentId === one.id ? null : one.id })}>{one.name}</Pill>)}</div>
      {value.departmentId && <>
        <Input list="purpose-kinds" value={value.category} maxLength={80} placeholder={t("what")} aria-label={t("what")} onChange={(event) => onChange({ ...value, category: event.target.value })} data-testid="purpose-category" />
        <datalist id="purpose-kinds">{answer.categories.map((one) => <option key={one} value={one} />)}</datalist>
      </>}
      <BudgetHintLine hint={answer.hint} chosen={Boolean(value.departmentId)} />
    </div>
  )
}

/** On a card: what is written, and the same fields to change it. */
export function PurposeFact({ department, category, mayEdit, busy, onSave }: { department: Department | null; category: string | null; mayEdit: boolean; busy: boolean; onSave: (next: { departmentId: string | null; category: string | null }) => void }) {
  const t = useTranslations("procurement.budgets.purpose"), tc = useTranslations("procurement.common")
  const [editing, setEditing] = useState(false), [value, setValue] = useState<Purpose>({ departmentId: null, category: "" })
  const [kept, setKept] = useState<boolean | null>(null)
  useEffect(() => { if (mayEdit && !department) budgetRequest<Answer>("/budgets/hint").then((next) => setKept(Boolean(next?.departments?.length)), () => {}) }, [department, mayEdit])
  if (!department && !(mayEdit && kept)) return null
  if (editing) return (
    <div className="grid gap-2.5" data-testid="purpose-edit"><PurposeFields value={value} onChange={setValue} />
      <div className="flex gap-2"><Button size="sm" className="h-10 rounded-xl" disabled={busy} data-testid="purpose-save" onClick={() => { onSave({ departmentId: value.departmentId, category: value.departmentId ? value.category.trim() || null : null }); setEditing(false) }}>{tc("save")}</Button><Button size="sm" variant="outline" className="h-10 rounded-xl" onClick={() => setEditing(false)}>{tc("cancel")}</Button></div></div>
  )
  return (
    <div className="min-w-0" data-testid="purpose-fact"><p className="text-sm text-muted-foreground">{t("who")}</p>
      <p className="flex flex-wrap items-center gap-x-2 font-semibold [overflow-wrap:anywhere]">{department ? [department.name, category].filter(Boolean).join(" · ") : <span className="font-normal text-muted-foreground">{t("nobody")}</span>}{mayEdit && <Button variant="ghost" size="sm" className="h-9 rounded-lg px-2" data-testid="purpose-change" onClick={() => { setValue({ departmentId: department?.id ?? null, category: category ?? "" }); setEditing(true) }}><Pencil className="mr-1 size-3.5" />{t(department ? "change" : "choose")}</Button>}</p></div>
  )
}

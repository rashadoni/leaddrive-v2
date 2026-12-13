"use client"

/**
 * «Give it to the workshop»: what, how many, by what day, who answers for it. The same fields on the
 * board (in a dialog) and under a deal's line (in place).
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { typedNumber } from "@/lib/clm/contract-documents"
import { useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"
import type { WorkshopPerson } from "@/components/manufacturing/types"
import { cn } from "@/lib/utils"

export interface OrderDraft {
  specId: string
  quantity: string
  dueDate: string
  masterId: string
  customerName: string
  note: string
}

type Problem = Partial<Record<"specId" | "quantity" | "dueDate", string>>

export function OrderForm({ specs, today, initial, sale, onCreated, onCancel, dialog }: {
  specs: { id: string; name: string }[]
  today: string
  initial?: Partial<OrderDraft>
  sale?: { dealId: string; dealLineItemId: string }
  onCreated: (order: { id: string; number: string }) => void
  onCancel: () => void
  /** Draws the three sections of a Dialog around the fields; without it the form stands in place. */
  dialog?: boolean
}) {
  const t = useTranslations("manufacturing.form")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [draft, setDraft] = useState<OrderDraft>({ specId: "", quantity: "1", dueDate: "", masterId: "", customerName: "", note: "", ...initial })
  const [people, setPeople] = useState<WorkshopPerson[]>([])
  const [problem, setProblem] = useState<Problem>({})
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<OrderDraft>) => {
    setDraft((now) => ({ ...now, ...patch }))
    setProblem((now) => Object.fromEntries(Object.entries(now).filter(([key]) => !(key in patch))))
  }

  useEffect(() => {
    let alive = true
    workshopRequest<{ people: WorkshopPerson[] }>("/people").then((data) => {
      if (!alive) return
      setPeople(data.people)
      // One foreman in the workshop needs no choosing.
      const foremen = data.people.filter((person) => person.mayManage)
      if (foremen.length === 1) setDraft((now) => (now.masterId ? now : { ...now, masterId: foremen[0].id }))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    const quantity = typedNumber(draft.quantity)
    const found: Problem = {}
    if (!draft.specId) found.specId = t("needSpec")
    if (quantity === null || !(quantity >= 0.01)) found.quantity = t("needQuantity")
    if (!draft.dueDate) found.dueDate = t("needDue")
    setProblem(found)
    const first = (["specId", "quantity", "dueDate"] as const).find((key) => found[key])
    if (first) {
      document.getElementById(`mfg-${first}`)?.focus()
      return
    }
    setSaving(true)
    try {
      const order = await workshopRequest<{ id: string; number: string }>("/orders", {
        method: "POST",
        body: {
          specId: draft.specId, quantity, dueDate: draft.dueDate, masterId: draft.masterId || null, note: draft.note.trim() || null,
          ...(sale ?? { customerName: draft.customerName.trim() || null }),
        },
      })
      toast.success(t("created", { number: order.number }))
      onCreated(order)
    } catch (error) {
      toast.error(say.problem(error))
      setSaving(false)
    }
  }

  const field = (key: keyof Problem) => ({ id: `mfg-${key}`, "aria-invalid": !!problem[key], "aria-describedby": problem[key] ? `mfg-${key}-problem` : undefined })
  const wrong = (key: keyof Problem) => problem[key] && <p id={`mfg-${key}-problem`} className="text-[13px] font-medium text-red-700 dark:text-red-300">{problem[key]}</p>
  const buttons = (
    <>
      <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>{tc("cancel")}</Button>
      <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{t("create")}</Button>
    </>
  )
  const body = (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="mfg-specId">{t("spec")}</Label>
        <Select {...field("specId")} value={draft.specId} onChange={(event) => set({ specId: event.target.value })} className={cn(problem.specId && "border-red-600")}>
          <option value="">{t("chooseSpec")}</option>
          {specs.map((spec) => <option key={spec.id} value={spec.id}>{spec.name}</option>)}
        </Select>
        {wrong("specId")}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mfg-quantity">{t("quantity")}</Label>
        <Input {...field("quantity")} inputMode="decimal" value={draft.quantity} onChange={(event) => set({ quantity: event.target.value })} className={cn(problem.quantity && "border-red-600")} />
        {wrong("quantity")}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mfg-dueDate">{t("due")}</Label>
        <Input {...field("dueDate")} type="date" min={today} value={draft.dueDate} onChange={(event) => set({ dueDate: event.target.value })} className={cn(problem.dueDate && "border-red-600")} />
        {wrong("dueDate")}
      </div>
      <div className={cn("space-y-1.5", sale && "sm:col-span-2")}>
        <Label htmlFor="mfg-master">{t("master")}</Label>
        <Select id="mfg-master" value={draft.masterId} onChange={(event) => set({ masterId: event.target.value })}>
          <option value="">{tc("nobody")}</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </Select>
      </div>
      {!sale && (
        <div className="space-y-1.5">
          <Label htmlFor="mfg-customer">{t("customer")}</Label>
          <Input id="mfg-customer" value={draft.customerName} maxLength={200} onChange={(event) => set({ customerName: event.target.value })} />
        </div>
      )}
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="mfg-note">{t("note")}</Label>
        <Textarea id="mfg-note" rows={2} maxLength={2000} value={draft.note} onChange={(event) => set({ note: event.target.value })} aria-describedby="mfg-note-hint" />
        <p id="mfg-note-hint" className="text-[13px] text-muted-foreground">{t("noteHint")}</p>
      </div>
    </div>
  )
  if (dialog) {
    return (
      <form onSubmit={submit} noValidate>
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle></DialogHeader>
        <DialogContent>{body}</DialogContent>
        <DialogFooter>{buttons}</DialogFooter>
      </form>
    )
  }
  return (
    <form onSubmit={submit} noValidate>
      {body}
      <div className="mt-4 flex flex-wrap justify-end gap-2">{buttons}</div>
    </form>
  )
}

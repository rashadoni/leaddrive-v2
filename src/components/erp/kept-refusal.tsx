"use client"

/**
 * «12 продать нельзя: 6 отложено другому» (ERP card 047f, rule B-624; the owner's drawing docs/mockups/erp-reserve): what a posting was refused for, on one shelf — whose
 * is what, how much is free — and the two ways on: take what is free, or let a promise go. And its other side — «Пока отложить»: a sale that is not one yet.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import type { DocumentWork } from "@/components/erp/document-state"
import { withUnit } from "@/components/erp/production-parts"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { DayChoice, KeptBar } from "@/components/erp/reserve-parts"
import { Badge, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { dayAfter, RESERVE_DAYS, untilProblem } from "@/lib/erp/reserve"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export interface KeptRefusal { itemId: string; item: string; unit: string; warehouse: string; asked: string; stock: string; free: string; line?: number; kept: { id: string; quantity: string; until: string; counterparty: string; author: string }[] }
export const readKeptRefusal = (error: unknown): KeptRefusal | null => (error instanceof ErpError && error.code === "KEPT_FOR_OTHERS" && Array.isArray(error.more.kept) ? (error.more as unknown as KeptRefusal) : null)
const sum = (rows: readonly { quantity: string }[]) => fromUnits(rows.reduce((all, one) => all + toUnits(one.quantity, SCALE.quantity), 0n), SCALE.quantity)

export function KeptForOthers({ work, className }: { work: DocumentWork; className?: string }) {
  const t = useTranslations("erpWork.reserve")
  const problemText = useErpProblem()
  const { day } = useDays()
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState("")
  const { kept: refusal, form, setKept, changeLine } = work
  if (!refusal || !form) return null
  const held = sum(refusal.kept), selling = work.kind === "sale", lines = form.lines.filter((line) => line.itemId === refusal.itemId)
  const letGo = async (id: string) => {
    setBusy(id)
    try {
      await warehouseRequest(`/reserved/${id}`, { method: "DELETE" })
      const rest = refusal.kept.filter((one) => one.id !== id), free = fromUnits(toUnits(refusal.stock, SCALE.quantity) - toUnits(sum(rest), SCALE.quantity), SCALE.quantity)
      // Enough by now: nothing stands in the way of the press the person came with.
      setKept(toUnits(free, SCALE.quantity) >= toUnits(refusal.asked, SCALE.quantity) ? null : { ...refusal, kept: rest, free })
      setFailed("")
      toast.success(t("done.free"))
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy("")
    }
  }
  return (
    <section className={cn("space-y-3.5 rounded-2xl border-2 border-primary bg-primary/5 p-4", className)} role="alert" data-testid="kept-for-others">
      <div className="flex items-center gap-3.5"><Picture name="reserve" />
        <div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t(selling ? "refused.title" : "refused.titleOther", { asked: withUnit(refusal.asked, refusal.unit), held: withUnit(held, refusal.unit) })}</h2>
          <p className="text-sm text-muted-foreground">{t("refused.text", { item: refusal.item, stock: withUnit(refusal.stock, refusal.unit), free: withUnit(refusal.free, refusal.unit) })}</p></div>
      </div>
      <KeptBar others={held} free={refusal.free} unit={refusal.unit} big />
      <ul className="space-y-2.5">
        {refusal.kept.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card p-2.5" data-kept={one.id}>
            <Badge name={one.counterparty} round size="sm" />
            <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{t("refused.row", { customer: one.counterparty, day: day(one.until) })}</b>{one.author && <span className="text-sm text-muted-foreground">{t("refused.told", { author: one.author })}</span>}</span>
            <b className="tabular-nums">{withUnit(one.quantity, refusal.unit)}</b>
            {selling && <Button variant="outline" className="min-h-10" disabled={busy !== ""} onClick={() => void letGo(one.id)} data-testid={`let-go-${one.id}`} aria-label={t("refused.letGo", { customer: one.counterparty })}>{busy === one.id && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("letGo")}</Button>}
          </li>
        ))}
      </ul>
      {failed && <p className="text-sm text-destructive">{failed}</p>}
      {/* One line of the item: its number is put right by a press. Two lines of it — a person says which. */}
      {lines.length === 1 && toUnits(refusal.free, SCALE.quantity) > 0n && <Button className="min-h-11" disabled={busy !== ""} onClick={() => { changeLine(lines[0].key, { quantity: plainQuantity(refusal.free) }); setKept(null) }} data-testid="take-free">{t("refused.take", { free: withUnit(refusal.free, refusal.unit) })}</Button>}
    </section>
  )
}

/** «Клиент думает?»: the goods of a sale on the screen are kept for its customer, and no sale is written. */
export function KeepInstead({ work, onKept }: { work: DocumentWork; onKept: () => void }) {
  const t = useTranslations("erpWork.reserve")
  const problemText = useErpProblem()
  const { day } = useDays()
  const { form } = work
  const [rule, setRule] = useState<{ today: string; days: number } | null>(null)
  const [until, setUntil] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  if (!form || work.kind !== "sale" || work.card || form.invoiceId || !form.counterpartyId || !form.warehouseId || !form.lines.some((line) => line.itemId)) return null
  const open = async () => {
    setBusy(true)
    try {
      const { today, settings } = await warehouseRequest<{ today: string; settings: { days: number } }>("/reserved?group=soon")
      setRule({ today, days: settings.days ?? RESERVE_DAYS })
      setUntil(dayAfter(today, Math.min(7, settings.days ?? RESERVE_DAYS)))
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const keep = async () => {
    setBusy(true)
    try {
      const sums = new Map<string, bigint>()
      for (const line of form.lines) if (line.itemId) sums.set(line.itemId, (sums.get(line.itemId) ?? 0n) + toUnits(readNumber(line.quantity) ?? "0", SCALE.quantity))
      await warehouseRequest("/reserved", { method: "POST", body: { counterpartyId: form.counterpartyId, legalEntityId: form.legalEntityId, warehouseId: form.warehouseId, until, items: [...sums].map(([itemId, quantity]) => ({ itemId, quantity: fromUnits(quantity, SCALE.quantity) })) } })
      toast.success(t("done.kept", { day: day(until) }))
      onKept()
    } catch (error) {
      setFailed(problemText(error))
      setBusy(false)
    }
  }
  return (
    <div className="mt-5 rounded-2xl bg-muted/60 p-4" data-testid="keep-instead">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3"><Picture name="reserve" size="sm" />
        <div className="min-w-0 flex-1 basis-56"><b className="block leading-tight">{t("draft.title")}</b><span className="text-sm text-muted-foreground">{t("draft.text")}</span></div>
        {!rule && <Button variant="outline" className="min-h-11 bg-card" onClick={() => void open()} disabled={busy} data-testid="keep-instead-open">{t("draft.button")}</Button>}
      </div>
      {rule && (
        <div className="@container mt-3.5 space-y-3">
          <DayChoice today={rule.today} most={rule.days} value={until} onChange={setUntil} />
          <div className="flex flex-wrap gap-2"><Button className="min-h-11" onClick={() => void keep()} disabled={busy || untilProblem(rule.today, until, rule.days) !== null} data-testid="keep-instead-confirm">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("draft.button")}</Button><Button variant="ghost" className="min-h-11" onClick={() => setRule(null)}>{t("notNow")}</Button></div>
        </div>
      )}
      {failed && <p className="mt-2 text-sm text-destructive" role="alert">{failed}</p>}
    </div>
  )
}

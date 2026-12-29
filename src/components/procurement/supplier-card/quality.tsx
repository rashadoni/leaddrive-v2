"use client"

/** «How were the goods?» — one question with three answers, once something has arrived. The stars of the supplier come from it. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Frown, Meh, Smile } from "lucide-react"
import { toast } from "sonner"
import { Block } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const FACES = [{ mark: 3, Icon: Smile, look: "text-emerald-600 dark:text-emerald-400" }, { mark: 2, Icon: Meh, look: "text-amber-600 dark:text-amber-400" }, { mark: 1, Icon: Frown, look: "text-red-600 dark:text-red-400" }] as const
export function OrderQuality({ order, mayMark, onChanged }: { order: { id: string; status: string; qualityMark?: number | null; qualityNote?: string | null }; mayMark: boolean; onChanged: () => void }) {
  const t = useTranslations("procurement.supplierCard"), [picked, setPicked] = useState<number | null>(null), [note, setNote] = useState(""), [busy, setBusy] = useState(false)
  if (!["received", "partially_received"].includes(order.status) || (!mayMark && !order.qualityMark)) return null
  const send = async (mark: number, words: string) => {
    setBusy(true)
    try { const res = await fetch(`/api/v1/procurement/orders/${order.id}/quality`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mark, ...(words.trim() ? { note: words.trim() } : {}) }) }); if (!res.ok) throw new Error(String(res.status)); toast.success(t("done.mark")); setPicked(null); onChanged() } catch { toast.error(t("refused.OTHER")) } finally { setBusy(false) }
  }
  const now = picked ?? order.qualityMark ?? null
  return (
    <Block title={t("quality")} testId="order-quality">
      <div className="grid grid-cols-3 gap-2">{FACES.map(({ mark, Icon, look }) => <button key={mark} type="button" aria-pressed={now === mark} disabled={busy || !mayMark} data-testid={`quality-${mark}`} onClick={() => { if (mark === 3) void send(3, ""); else { setPicked(mark); setNote("") } }} className={cn("grid min-h-20 justify-items-center gap-1 rounded-2xl border-2 p-2.5 text-center text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default", now === mark ? "border-primary bg-primary/5" : "border-transparent bg-muted/60 enabled:hover:border-primary/40")}><Icon className={cn("size-7", look)} aria-hidden />{t(`mark.${mark}`)}</button>)}</div>
      {picked !== null ? <form className="mt-3 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void send(picked, note) }}><Input autoFocus className="h-11 min-w-0 flex-1 basis-40 rounded-xl" maxLength={500} placeholder={t("whatWrong")} aria-label={t("whatWrong")} value={note} onChange={(event) => setNote(event.target.value)} data-testid="quality-note" /><Button type="submit" className="h-11 rounded-xl" disabled={busy} data-testid="quality-send">{t("save")}</Button></form>
        : <p className="mt-2.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{order.qualityNote ? `«${order.qualityNote}»` : t(order.qualityMark ? "qualityKept" : "qualityText")}</p>}
    </Block>
  )
}

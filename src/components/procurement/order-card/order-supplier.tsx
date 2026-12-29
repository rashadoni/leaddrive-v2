"use client"

/** What the supplier has said about the order at their own link, and the link itself for a messenger. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarCheck, Copy, Loader2, MessageCircle, Paperclip } from "lucide-react"
import { toast } from "sonner"
import { Picture } from "@/components/erp/work-parts"
import { waDigits } from "@/components/procurement/request-card/request-inquiry"
import { Block, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { isClosed, isEditable, type OrderDetail } from "./model"

const TONE = { confirmed: "bg-emerald-50 dark:bg-emerald-500/10", other_day: "bg-amber-50 dark:bg-amber-500/10", refused: "bg-red-50 dark:bg-red-500/10", waiting: "bg-muted/60", shipped: "bg-sky-50 dark:bg-sky-500/10" } as const

export function OrderSupplier({ order, mayAct, seesPrices, busy, agreeAbove, onAgreeDay }: { order: OrderDetail; mayAct: boolean; seesPrices: boolean; busy: boolean; /** The band offers it already. */ agreeAbove: boolean; onAgreeDay: () => void }) {
  const t = useTranslations("procurement.orderLink")
  const locale = useLocale()
  const { day, moment } = useCardDays()
  const [asking, setAsking] = useState(false)
  if (isEditable(order) || order.status === "pending_approval" || order.status === "cancelled") return null
  const what = order.supplierAnswer ?? null, state = order.shippedAt ? "shipped" : what ?? "waiting"
  const open = !isClosed(order)
  if (!open && !what && !order.shippedAt && !order.files?.length) return null

  // A window opened after an answer is taken for an advertisement: the link is asked for first, the messenger opens by its own press.
  const link = async (): Promise<string | null> => {
    setAsking(true)
    try {
      const res = await fetch(`/api/v1/procurement/orders/${order.id}/link`, { method: "POST" })
      const out = (await res.json().catch(() => ({}))) as { data?: { link?: string | null } }
      if (!res.ok || !out.data?.link) throw new Error(String(res.status))
      return out.data.link
    } catch { toast.error(t("failed")); return null } finally { setAsking(false) }
  }
  const lang = ["ru", "en"].includes(locale) ? locale : "az"
  const copy = async () => {
    const url = await link()
    if (!url) return
    try { await navigator.clipboard.writeText(`${url}?lang=${lang}`); toast.success(t("copied")) } catch { window.prompt(t("copyByHand"), url) }
  }
  const whatsapp = async () => {
    const tab = window.open("about:blank", "_blank"), url = await link()
    if (!url) { tab?.close(); return }
    const digits = waDigits(order.supplier.phone), to = `https://wa.me/${digits ?? ""}?text=${encodeURIComponent(t("whatsapp", { number: order.number, link: `${url}?lang=${lang}` }))}`
    if (tab) { tab.opener = null; tab.location.href = to } else window.location.href = to
  }
  const when = order.shippedAt ?? order.supplierAnsweredAt
  return (
    <Block title={t("title")} testId="order-supplier">
      <div className={cn("flex items-start gap-3.5 rounded-2xl p-3.5", TONE[state])} data-testid="order-supplier-state" data-state={state}>
        <Picture name={state === "shipped" ? "warehouse/transfer" : state === "confirmed" ? "documents/signed" : state === "other_day" ? "documents/deadline" : state === "refused" ? "warehouse/negative" : "documents/mail"} />
        <div className="min-w-0 flex-1">
          <b className="block leading-snug">{state === "other_day" ? t("state.other_day", { day: day(order.supplierDay) }) : t(`state.${state}`)}</b>
          <span className="block text-sm text-muted-foreground">{state === "waiting" ? t(order.supplierOpenedAt ? "opened" : order.linked ? "sent" : "waitingText", { when: moment(order.supplierOpenedAt ?? order.createdAt) }) : [order.supplierContact, when && moment(when)].filter(Boolean).join(", ")}</span>
          {order.supplierNote && <p className="mt-1.5 [overflow-wrap:anywhere]">«{order.supplierNote}»</p>}
        </div>
      </div>
      {state === "other_day" && mayAct && open && !agreeAbove && <Button className="mt-3 min-h-11 w-full rounded-xl" disabled={busy} data-testid="order-agree-day" onClick={onAgreeDay}><CalendarCheck className="mr-2 h-4 w-4" />{t("agree", { day: day(order.supplierDay) })}</Button>}
      {seesPrices && (order.files ?? []).map((file) => <a key={file.id} href={`/api/v1/procurement/files/${file.id}`} className="mt-2 flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold underline-offset-4 hover:underline" data-testid={`order-file-${file.id}`}><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>)}
      {mayAct && seesPrices && open && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={asking} data-testid="order-whatsapp" onClick={() => void whatsapp()}>{asking ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-1.5 h-4 w-4" />}WhatsApp</Button>
          <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={asking} data-testid="order-copy-link" onClick={() => void copy()}><Copy className="mr-1.5 h-4 w-4" />{t("copy")}</Button>
        </div>
      )}
    </Block>
  )
}

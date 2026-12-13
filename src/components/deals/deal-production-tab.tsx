"use client"

/**
 * «Production» of a deal (docs/module-plans/manufacturing.md): its lines, «to production» at each, and
 * where every order stands. The seller sees the stage and the day — never the cost, which the route does
 * not send.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Factory, Loader2, Plus, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { OrderForm } from "@/components/manufacturing/order-form"
import { Chip, StatusChip, useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"
import { startVisibleInterval } from "@/lib/client/visible-interval"

interface DealOrder { id: string; number: string; name: string; quantity: number; unit: string | null; status: string; dueDate: string; daysLate: number; dealLineItemId: string | null; stopped: boolean; stage: string | null; done: number; stages: number }
interface DealProduction {
  today: string; mayCreate: boolean; specs: { id: string; name: string }[]
  lines: { id: string; name: string; quantity: number; unit: string | null; specId: string | null }[]
  orders: DealOrder[]
}

export function DealProductionTab({ dealId }: { dealId: string }) {
  const t = useTranslations("manufacturing.deal")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [data, setData] = useState<DealProduction | null>(null)
  const [failed, setFailed] = useState(false)
  const [making, setMaking] = useState<string | null>(null)
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const next = await workshopRequest<DealProduction>(`/deals/${dealId}`)
      if (read !== reads.current) return
      setData(next)
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [dealId])
  useEffect(() => {
    void load()
    return startVisibleInterval(() => void load(), 120_000)
  }, [load])

  if (!data) return failed ? <p className="py-6 text-sm text-muted-foreground">{tc("loadFailed")}</p> : <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
  const lineIds = new Set(data.lines.map((line) => line.id))
  // A line rewritten in the deal leaves its order behind; it is still this deal's order.
  const loose = data.orders.filter((order) => !order.dealLineItemId || !lineIds.has(order.dealLineItemId))

  return (
    <div className="space-y-4" data-testid="deal-production">
      {data.lines.length === 0 && <p className="text-sm text-muted-foreground">{t("noLines")}</p>}
      {data.lines.length > 0 && data.specs.length === 0 && <p className="rounded-lg bg-muted px-4 py-3 text-sm">{t("noSpecs")}</p>}
      {data.lines.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {data.lines.map((line) => {
            const orders = data.orders.filter((order) => order.dealLineItemId === line.id)
            const inWork = orders.filter((order) => order.status !== "cancelled").reduce((sum, order) => sum + order.quantity, 0)
            const left = Math.max(0, Math.round((line.quantity - inWork) * 10_000) / 10_000)
            return (
              <li key={line.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <b>{line.name}, {say.pieces(line.quantity, line.unit)}</b>
                    {line.specId && orders.length === 0 && <span className="block text-[13px] text-muted-foreground">{t("hasSpec")}</span>}
                  </div>
                  {data.mayCreate && data.specs.length > 0 && making !== line.id && (orders.length === 0
                    ? <Button size="sm" variant={line.specId ? "default" : "outline"} onClick={() => setMaking(line.id)}><Factory />{t("toProduction")}</Button>
                    : left > 0 && <Button size="sm" variant="outline" onClick={() => setMaking(line.id)}><Plus />{t("toProductionMore")}</Button>)}
                </div>
                {orders.map((order) => <OrderLine key={order.id} order={order} />)}
                {making === line.id && (
                  <div className="mt-4 rounded-xl border bg-muted/30 p-4">
                    <OrderForm
                      specs={data.specs} today={data.today}
                      sale={{ dealId, dealLineItemId: line.id }}
                      initial={{ specId: line.specId ?? "", quantity: String(left || line.quantity).replace(".", ",") }}
                      onCancel={() => setMaking(null)}
                      onCreated={() => { setMaking(null); void load() }}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {loose.length > 0 && (
        <section>
          <h4 className="text-sm font-semibold">{t("other")}</h4>
          <div className="rounded-xl border bg-card px-4 pb-4">{loose.map((order) => <OrderLine key={order.id} order={order} named />)}</div>
        </section>
      )}
    </div>
  )
}

function OrderLine({ order, named }: { order: DealOrder; named?: boolean }) {
  const t = useTranslations("manufacturing.deal")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" data-testid="deal-production-order">
      <Link href={`/manufacturing/orders/${order.id}`} className="font-semibold text-primary underline-offset-4 hover:underline">{order.number}</Link>
      <span>{named ? `${order.name}, ` : ""}{say.pieces(order.quantity, order.unit)}</span>
      <StatusChip status={order.status} />
      {order.stopped && <Chip tint="bad"><TriangleAlert aria-hidden />{t("stopped")}</Chip>}
      {order.daysLate > 0 && <Chip tint="bad">{tc("late", { count: order.daysLate })}</Chip>}
      {(order.status === "planned" || order.status === "in_work") && <span className="text-muted-foreground">{order.stage && t("now", { stage: order.stage, done: order.done, total: order.stages })} · {t("dueBy", { date: say.day(order.dueDate) })}</span>}
    </div>
  )
}

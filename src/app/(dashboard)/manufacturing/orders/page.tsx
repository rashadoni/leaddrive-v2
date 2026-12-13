"use client"

/**
 * «İstehsal sifarişləri» — the workshop's board (docs/module-plans/manufacturing.md). A card moves
 * between the columns by itself: the status is read from the stages, nobody drags it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Factory, Loader2, Plus, ShoppingCart, Truck, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { HelpButton } from "@/components/help/help-button"
import { StatusTabs } from "@/components/procurement/status-tabs"
import { OrderForm } from "@/components/manufacturing/order-form"
import type { SpecListItem, WorkshopOrder } from "@/components/manufacturing/types"
import { Chip, DrawingPicture, StageBars, StatusChip, useWorkshopText, workshopRequest } from "@/components/manufacturing/workshop"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { mayManageProduction } from "@/lib/manufacturing/access"

const VIEWS = ["board", "delivered", "cancelled"] as const
type View = (typeof VIEWS)[number]
const COLUMNS = ["planned", "in_work", "ready"] as const

export default function ProductionOrdersPage() {
  const t = useTranslations("manufacturing.board")
  const ts = useTranslations("manufacturing.status")
  const tc = useTranslations("manufacturing.common")
  const router = useRouter()
  const { data: session } = useSession()
  const manage = mayManageProduction((session?.user as { role?: string } | undefined)?.role ?? "")
  const [view, setView] = useState<View>("board")
  const [onlyLate, setOnlyLate] = useState(false)
  const [data, setData] = useState<{ view: View; today: string; orders: WorkshopOrder[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [specs, setSpecs] = useState<SpecListItem[] | null>(null)
  const [creating, setCreating] = useState(false)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const next = await workshopRequest<{ today: string; orders: WorkshopOrder[] }>(`/orders${view === "board" ? "" : `?state=${view}`}`)
      if (read !== reads.current) return
      setData({ view, ...next })
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [view])

  useEffect(() => {
    void load()
    return startVisibleInterval(() => void load(), 60_000)
  }, [load])
  useEffect(() => {
    workshopRequest<{ specs: SpecListItem[] }>("/specs").then((next) => setSpecs(next.specs)).catch(() => setSpecs([]))
  }, [])

  const shown = data?.view === view ? data : null
  const late = shown?.orders.filter((order) => order.daysLate > 0).length ?? 0
  const orders = shown?.orders.filter((order) => view !== "board" || !onlyLate || order.daysLate > 0) ?? []
  const nothing = view === "board" && shown?.orders.length === 0

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Factory className="mt-1 h-7 w-7 shrink-0 text-orange-600" aria-hidden />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{t("title")} <HelpButton slug="manufacturing-orders" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        {manage && specs !== null && specs.length > 0 && <Button onClick={() => setCreating(true)} disabled={!shown}><Plus />{t("new")}</Button>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusTabs tabs={VIEWS.map((id) => ({ id, label: id === "board" ? t("board") : ts(id) }))} value={view} onChange={setView} label={t("title")} />
        {view === "board" && (late > 0 || onlyLate) && (
          <Button size="sm" variant={onlyLate ? "selected" : "outline"} aria-pressed={onlyLate} onClick={() => setOnlyLate(!onlyLate)}>
            {onlyLate ? t("showAll") : t("onlyLate", { count: late })}
          </Button>
        )}
      </div>

      {!shown ? (
        failed ? <p className="rounded-xl border border-dashed p-10 text-center text-sm">{tc("loadFailed")}</p>
          : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : nothing ? (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-semibold">{t("empty")}</p>
          <p className="mx-auto mt-1 max-w-[56ch] text-sm text-muted-foreground">{specs?.length === 0 ? t("noSpec") : t("emptyHint")}</p>
          {manage && specs?.length === 0 && <Button className="mt-4" onClick={() => router.push("/manufacturing/specs?new=1")}><Plus />{t("addSpec")}</Button>}
        </div>
      ) : view === "board" ? (
        <div className="grid items-start gap-4 min-[56.25rem]:grid-cols-3">
          {COLUMNS.map((status) => {
            const column = orders.filter((order) => order.status === status)
            return (
              <section key={status} aria-label={ts(status)} className="min-w-0" data-testid={`column-${status}`}>
                <h2 className="flex items-center gap-2 px-1 pb-2.5 text-[15px] font-bold">{ts(status)} <span className="font-semibold text-muted-foreground">{column.length}</span></h2>
                <div className="grid gap-3">
                  {column.map((order) => <OrderCard key={order.id} order={order} />)}
                  {column.length === 0 && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{t("columnEmpty")}</p>}
                </div>
              </section>
            )
          })}
        </div>
      ) : orders.length === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t("closedEmpty")}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {orders.map((order) => <ClosedRow key={order.id} order={order} />)}
        </ul>
      )}

      {shown && (
        <Dialog open={creating} onOpenChange={setCreating} widthClassName="max-w-xl">
          <OrderForm dialog specs={specs ?? []} today={shown.today} onCancel={() => setCreating(false)} onCreated={(order) => router.push(`/manufacturing/orders/${order.id}`)} />
        </Dialog>
      )}
    </div>
  )
}

function OrderCard({ order }: { order: WorkshopOrder }) {
  const t = useTranslations("manufacturing.board")
  const tc = useTranslations("manufacturing.common")
  const tp = useTranslations("manufacturing.problems")
  const say = useWorkshopText()
  const stage = order.stages.find((row) => row.id === order.currentStageId)
  const toBuy = order.materials.filter((material) => material.state === "buy").length
  const asked = order.materials.filter((material) => material.state === "asked").length
  const customer = order.customerName ?? order.deal?.name
  return (
    <Link
      href={`/manufacturing/orders/${order.id}`}
      className="block overflow-hidden rounded-xl border bg-card shadow-sm transition-[border-color,box-shadow] hover:border-foreground/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {order.drawing?.image && <DrawingPicture drawing={order.drawing} name={order.name} className="h-28 border-b p-2" />}
      <span className="block p-3.5">
        <b className="block text-[15px] leading-snug">{order.name}, {say.pieces(order.quantity, order.unit)}</b>
        <span className="mt-0.5 block text-[13px] text-muted-foreground">{customer ? `${customer} · ` : ""}{order.number}</span>
        <StageBars stages={order.stages} className="mt-3" />
        <span className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="min-w-0">{stage ? `${stage.name} · ${stage.assigneeName ?? tc("nobody")}` : t("waitsHandover")}</span>
          <Chip tint={order.daysLate > 0 ? "bad" : "neutral"}>{order.daysLate > 0 ? tc("late", { count: order.daysLate }) : say.shortDay(order.dueDate)}</Chip>
        </span>
        {order.problem ? (
          <Chip tint="bad" className="mt-2.5"><TriangleAlert aria-hidden />{tp(order.problem.kind as never)}</Chip>
        ) : stage && toBuy > 0 ? (
          <Chip tint="wait" className="mt-2.5"><ShoppingCart aria-hidden />{t("toBuy", { count: toBuy })}</Chip>
        ) : stage && asked > 0 ? (
          <Chip tint="wait" className="mt-2.5"><Truck aria-hidden />{t("onTheWay", { count: asked })}</Chip>
        ) : null}
      </span>
    </Link>
  )
}

function ClosedRow({ order }: { order: WorkshopOrder }) {
  const say = useWorkshopText()
  return (
    <li>
      <Link href={`/manufacturing/orders/${order.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/40">
        <span className="min-w-0">
          <b className="text-sm">{order.name}, {say.pieces(order.quantity, order.unit)}</b>
          <span className="block text-[13px] text-muted-foreground">{[order.customerName ?? order.deal?.name, order.number, order.cancelReason].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="flex items-center gap-3 text-[13px] text-muted-foreground">{say.day(order.deliveredAt ?? order.dueDate)}<StatusChip status={order.status} /></span>
      </Link>
    </li>
  )
}

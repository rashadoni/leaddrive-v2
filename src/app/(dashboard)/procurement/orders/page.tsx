"use client"

/** Purchase orders (docs/sales-procurement/README.md, tasks 3.3–3.6). */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { OrderStatusBadge, LateBadge } from "@/components/procurement/status-badge"
import { sumText } from "@/components/record-card/look"
import { formatDay } from "@/components/procurement/format"
import { checkPermission, type Role } from "@/lib/permissions"
import { LIST, ListEmpty, ListHead, ListPills, ListTile, ListWaits, useTab } from "@/components/procurement/lists/parts"
import { HelpButton } from "@/components/help/help-button"

interface OrderRow {
  id: string
  number: string
  status: string
  currency: string
  totalAmount: string | null
  expectedDeliveryAt: string | null
  late: boolean
  dealChangedAt: string | null
  supplier: { id: string; name: string }
  deal: { id: string; name: string } | null
  request: { id: string; number: string } | null
}

const TABS = ["open", "pending_approval", "late", "received", "cancelled", "all"] as const
type Tab = (typeof TABS)[number]

export default function PurchaseOrdersPage() {
  const t = useTranslations("procurement.orders")
  const tc = useTranslations("procurement.common")
  const ts = useTranslations("procurement.common.orderStatus")
  const locale = useLocale()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const seesPrices = checkPermission(role, "procurement-costs", "read")

  const [rows, setRows] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useTab<Tab>(TABS, "open")
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (tab === "late") params.set("late", "1")
      else if (tab !== "all") params.set("status", tab)
      const res = await fetch(`/api/v1/procurement/orders?${params}`)
      if (!res.ok) throw new Error(String(res.status))
      const body = await res.json()
      if (read === reads.current) setRows(body.data?.orders ?? [])
    } catch {
      if (read === reads.current) { toast.error(tc("loadFailed")); setRows([]) }
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [tab, tc])

  useEffect(() => { void load() }, [load])

  const tabLabel = (value: Tab) => (value === "open" ? t("openOnly") : value === "late" ? t("lateOnly") : value === "all" ? tc("all") : ts(value))

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="orders-page">
      <ListHead picture="accounting/carriage" title={t("title")} text={t("subtitle")} side={<HelpButton slug="procurement-orders" variant="label" />} />
      <ListPills label={tc("status")} tabs={TABS.map((value) => ({ id: value, label: tabLabel(value) }))} value={tab} onChange={setTab} />
      {loading ? <ListWaits /> : rows.length === 0 ? <ListEmpty picture="accounting/carriage" title={t("empty")} text={t("emptyHint")} /> : (
        <ul className={LIST}>{rows.map((row) => (
          <li key={row.id}><ListTile
            testId={`order-${row.id}`} href={`/procurement/orders/${row.id}`} hot={row.late} over={[row.number, row.request?.number].filter(Boolean).join(" · ")} name={row.supplier.name}
            side={<><OrderStatusBadge status={row.status} />{row.late && <LateBadge />}</>}
            lines={<>{row.deal && <span className="[overflow-wrap:anywhere]">{row.deal.name}</span>}{row.dealChangedAt && <span className="font-semibold text-red-700 dark:text-red-400">{tc("dealChanged")}</span>}{row.expectedDeliveryAt && <span>{tc("expected")}: {formatDay(row.expectedDeliveryAt, locale)}</span>}</>}
            foot={seesPrices ? <b className="text-lg tabular-nums">{sumText(Number(row.totalAmount ?? 0), row.currency, locale)}</b> : <span />}
          /></li>
        ))}</ul>
      )}
    </div>
  )
}

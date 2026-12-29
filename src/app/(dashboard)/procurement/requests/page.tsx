"use client"

/**
 * Purchase requests (docs/sales-procurement/README.md, task 3.1): what sales
 * asked purchasing to buy. A request from a deal is raised on the deal's
 * «Purchasing» tab; one without a deal is added here.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { RequestStatusBadge } from "@/components/procurement/status-badge"
import { RequestCreateDialog } from "@/components/procurement/request-create-dialog"
import { formatDay } from "@/components/procurement/format"
import { checkPermission, type Role } from "@/lib/permissions"
import { LIST, ListEmpty, ListHead, ListPills, ListTile, ListWaits, useTab } from "@/components/procurement/lists/parts"
import { HelpButton } from "@/components/help/help-button"

interface RequestRow {
  id: string
  number: string
  title: string
  status: string
  neededBy: string | null
  createdAt: string
  dealChangedAt: string | null
  deal: { id: string; name: string } | null
  _count: { items: number; quotes: number; orders: number }
}

const TABS = ["open", "draft", "ordered", "closed", "all"] as const
type Tab = (typeof TABS)[number]

export default function PurchaseRequestsPage() {
  const t = useTranslations("procurement.requests")
  const tc = useTranslations("procurement.common")
  const ts = useTranslations("procurement.common.requestStatus")
  const locale = useLocale()
  const router = useRouter()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const canCreate = checkPermission(role, "purchase-requests", "write")

  const [rows, setRows] = useState<RequestRow[]>([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useTab<Tab>(TABS, "open")
  const [createOpen, setCreateOpen] = useState(false)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (tab !== "all") params.set("status", tab)
      const res = await fetch(`/api/v1/procurement/requests?${params}`)
      if (!res.ok) throw new Error(String(res.status))
      const body = await res.json()
      if (read === reads.current) setRows(body.data?.requests ?? [])
    } catch {
      if (read === reads.current) { toast.error(tc("loadFailed")); setRows([]) }
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [tab, tc])

  useEffect(() => { void load() }, [load])
  // «Yeni sorğu» of the panel opens the window at once; the word leaves the address.
  useEffect(() => {
    if (!canCreate || new URLSearchParams(window.location.search).get("new") !== "1") return
    setCreateOpen(true)
    window.history.replaceState(null, "", window.location.pathname)
  }, [canCreate])

  const tabLabel = (value: Tab) => (value === "open" ? tc("open") : value === "all" ? tc("all") : ts(value))

  const add = canCreate && <Button className="h-11 rounded-xl" onClick={() => setCreateOpen(true)} data-testid="request-new"><Plus className="mr-2 h-4 w-4" />{t("new")}</Button>
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="requests-page">
      <ListHead picture="kabinet/ask" title={t("title")} text={t("subtitle")} side={<><HelpButton slug="procurement-requests" variant="label" />{(rows.length > 0 || tab !== "open") && add}</>} />
      <ListPills label={tc("status")} tabs={TABS.map((value) => ({ id: value, label: tabLabel(value) }))} value={tab} onChange={setTab} />
      {loading ? <ListWaits /> : rows.length === 0 ? <ListEmpty picture="kabinet/ask" title={t("empty")} text={t("emptyHint")} act={tab === "open" && add} /> : (
        <ul className={LIST}>{rows.map((row) => (
          <li key={row.id}><ListTile
            testId={`request-${row.id}`} href={`/procurement/requests/${row.id}`} over={row.number} name={row.title} side={<RequestStatusBadge status={row.status} />}
            lines={<>{row.deal && <span className="[overflow-wrap:anywhere]">{row.deal.name}</span>}{row.dealChangedAt && <span className="font-semibold text-red-700 dark:text-red-400">{tc("dealChanged")}</span>}{row.neededBy && <span>{tc("neededBy")}: {formatDay(row.neededBy, locale)}</span>}</>}
            foot={<span className="text-sm">{[t("lines", { count: row._count.items }), `${t("quotes")}: ${row._count.quotes}`, `${t("orders")}: ${row._count.orders}`].join(" · ")}</span>}
          /></li>
        ))}</ul>
      )}
      <RequestCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => router.push(`/procurement/requests/${id}`)}
      />
    </div>
  )
}

"use client"

/**
 * Suppliers — the companies an organization buys from (docs/sales-procurement/README.md,
 * task 2.1), as tiles: how we stand to each, their stars and what waits. A tile
 * opens the card of the supplier (components/procurement/supplier-card).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Plus, Search, Truck, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { checkPermission, type Role } from "@/lib/permissions"
import { Badge, Tag } from "@/components/erp/work-parts"
import { GroupTag, Stars, starText } from "@/components/procurement/supplier-card/parts"
import type { SupplierGroup } from "@/lib/procurement/supplier-card/rules"
import { StatusTabs } from "@/components/procurement/status-tabs"
import { SupplierCreateDialog } from "@/components/procurement/supplier-create-dialog"
import { ExcelImportDialog } from "@/components/excel-import-dialog"
import { HelpButton } from "@/components/help/help-button"

interface SupplierRow {
  id: string
  name: string
  voen: string | null
  director: string | null
  phone: string | null
  email: string | null
  city: string | null
  status: string
  group: SupplierGroup
  stars: number | null
  orders: number
  expiring: boolean
}

type StatusTab = "active" | "inactive" | "all"

export default function SuppliersPage() {
  const t = useTranslations("procurement.suppliers"), tc = useTranslations("procurement.supplierCard"), locale = useLocale()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const canAdd = checkPermission(role, "procurement", "write")

  const [suppliers, setSuppliers] = useState<SupplierRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [tab, setTab] = useState<StatusTab>("active")
  const [open, setOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const ti = useTranslations("excelImport")
  const reads = useRef(0)

  const load = useCallback(async () => {
    // Only the latest read may write the list: a slow answer to an older
    // search must not replace a newer one.
    const read = ++reads.current
    setLoading(true)
    try {
      const params = new URLSearchParams({ status: tab, limit: "200" })
      if (search.trim()) params.set("search", search.trim())
      const res = await fetch(`/api/v1/procurement/suppliers?${params}`)
      if (!res.ok) throw new Error(String(res.status))
      const body = await res.json()
      if (read !== reads.current) return
      setSuppliers(body.data?.suppliers ?? [])
      setTotal(body.data?.total ?? 0)
    } catch {
      if (read !== reads.current) return
      toast.error(t("loadFailed"))
      setSuppliers([])
      setTotal(0)
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [search, tab, t])

  useEffect(() => {
    const timer = setTimeout(() => { void load() }, 250)
    return () => clearTimeout(timer)
  }, [load])

  const TABS: { id: StatusTab; label: string }[] = [
    { id: "active", label: t("activeTab") },
    { id: "inactive", label: t("inactiveTab") },
    { id: "all", label: t("allTab") },
  ]

  return (
    <div className="flex-1 space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Truck className="h-7 w-7 text-orange-600" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">{t("title")} <HelpButton slug="procurement-suppliers" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        {canAdd && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="mr-2 h-4 w-4" />
              {ti("button")}
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              {t("add")}
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder={t("search")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <StatusTabs tabs={TABS} value={tab} onChange={setTab} />
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : suppliers.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">{t("empty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("emptyHint")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("count", { count: total })}</p>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="suppliers-list">
            {suppliers.map((supplier) => (
              <li key={supplier.id}>
                <Link href={`/procurement/suppliers/${supplier.id}`} data-testid={`supplier-${supplier.id}`} className="grid h-full content-between gap-3 rounded-2xl border bg-card p-4 shadow-xs transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="flex items-start gap-3"><Badge name={supplier.name} round /><span className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{supplier.name}</b><span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{[supplier.city, supplier.phone || supplier.email].filter(Boolean).join(" · ") || (supplier.voen && `VÖEN ${supplier.voen}`) || tc("noContact")}</span></span></span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-2"><GroupTag group={supplier.group} />{supplier.expiring && <Tag tone="hot">{tc("paperEnds")}</Tag>}<span className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums">{supplier.stars !== null && <><Stars value={supplier.stars} size="size-4" />{starText(supplier.stars, locale)}</>}{supplier.stars === null && <span className="font-normal text-muted-foreground">{tc("ordersCount", { count: supplier.orders })}</span>}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <SupplierCreateDialog open={open} onOpenChange={setOpen} onCreated={() => { void load() }} />
      <ExcelImportDialog open={importOpen} onOpenChange={setImportOpen} entity="suppliers" onImported={() => { void load() }} />
    </div>
  )
}

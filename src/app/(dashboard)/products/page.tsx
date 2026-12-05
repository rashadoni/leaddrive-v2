"use client"

import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { ExcelImportDialog } from "@/components/excel-import-dialog"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Badge } from "@/components/ui/badge"
import { ColorStatCard } from "@/components/color-stat-card"
import { DataTable } from "@/components/data-table"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { PageDescription } from "@/components/page-description"
import { DidYouKnow } from "@/components/did-you-know"
import { Package, Plus, Pencil, Trash2, CheckCircle, Repeat, CircleHelp, Upload } from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useLocale, useTranslations } from "next-intl"
import { catalogOfferOf, tierPriceSpan } from "@/lib/products/offer"
import { checkPermission, type Role } from "@/lib/permissions"

interface Product {
  id: string
  name: string
  description: string | null
  category: string
  price: number
  currency: string
  isActive: boolean
  features: string[]
  tags: string[]
  createdAt: string
  sku?: string | null
  unit?: string | null
  productType?: string
  billingPeriod?: string | null
  priceMode?: string | null
  priceTiers?: unknown
  optionalInQuote?: boolean | null
}

// «How it is paid» is what the catalog is sorted by; `unset` — a product saved before the question.
const BILLING_FILTERS = ["month", "year", "once", "unset"] as const
type BillingFilter = (typeof BILLING_FILTERS)[number]
const billingKey = (product: Product): BillingFilter => catalogOfferOf(product).billingPeriod ?? "unset"

export default function ProductsPage() {
  const ti = useTranslations("excelImport")
  const [importOpen, setImportOpen] = useState(false)
  const { data: session } = useSession()
  const router = useRouter()
  const t = useTranslations("products")
  const to = useTranslations("productOffer")
  const tc = useTranslations("common")
  const locale = useLocale()
  const orgId = session?.user?.organizationId
  // The server takes a change to the catalog only from who may change prices (`pricing` write —
  // the administrator, unless «Роли» says wider). A button it would refuse is not drawn.
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const canChange = checkPermission(role, "pricing", "write")
  const canDelete = checkPermission(role, "pricing", "delete")
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<Product | null>(null)
  const [filter, setFilter] = useState<"all" | BillingFilter>("all")

  const headers = (): Record<string, string> => orgId ? { "x-organization-id": String(orgId), "Content-Type": "application/json" } : { "Content-Type": "application/json" }

  async function fetchProducts() {
    try {
      const res = await fetch("/api/v1/products", { headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string> })
      const json = await res.json()
      if (json.success) setProducts(json.data || [])
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { fetchProducts() }, [session?.user?.id, session?.user?.organizationId])

  async function confirmDelete() {
    if (!deleteItem) return
    try {
      const res = await fetch(`/api/v1/products/${deleteItem.id}`, { method: "DELETE", headers: headers() })
      if (res.status === 409) { toast.error(t("deleteBlockedInventory")); return }
      if (!res.ok) { toast.error(tc("errorDeleteFailed")); return }
      await fetchProducts()
    } catch (err) {
      console.error(err)
      toast.error(tc("errorDeleteFailed"))
    }
  }

  const money = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  /** The price as the catalog says it: one price, a span of steps, or «by agreement» — with what it is for. */
  function priceText(product: Product): string {
    const offer = catalogOfferOf(product)
    if (offer.priceMode === "on_request") return to("onRequest")
    const per = `${offer.unit ? ` / ${offer.unit}` : ""}${offer.billingPeriod === "month" ? ` ${to("perMonth")}` : offer.billingPeriod === "year" ? ` ${to("perYear")}` : ""}`
    if (offer.priceMode === "tiered" && offer.priceTiers) {
      const span = tierPriceSpan(offer.priceTiers)
      return `${span.min === span.max ? money(span.min) : `${money(span.min)}–${money(span.max)}`} ${product.currency}${per}`
    }
    return product.price > 0 ? `${money(product.price)} ${product.currency}${per}` : tc("free")
  }

  const activeCount = products.filter(p => p.isActive).length
  const recurringCount = products.filter(p => { const key = billingKey(p); return key === "month" || key === "year" }).length
  const unsetCount = products.filter(p => billingKey(p) === "unset").length
  const filtered = filter === "all" ? products : products.filter(p => billingKey(p) === filter)

  const columns = [
    {
      key: "name", label: t("colProduct"), sortable: true, hint: t("hintColName"),
      render: (item: Product) => (
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-amber-100 flex items-center justify-center flex-shrink-0">
            <Package className="h-4 w-4 text-amber-600" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{item.name}</p>
            {item.description && <p className="text-xs text-muted-foreground line-clamp-1">{item.description}</p>}
          </div>
        </div>
      ),
    },
    {
      key: "billingPeriod", label: to("colBilling"), sortable: true, hint: to("hintColBilling"), className: "whitespace-nowrap",
      render: (item: Product) => {
        const key = billingKey(item)
        return key === "unset"
          ? <span className="text-sm text-muted-foreground">{to("billingUnset")}</span>
          : <span className="text-sm">{to(`billing.${key}` as never)}</span>
      },
    },
    {
      key: "price", label: t("colPrice"), sortable: true, hint: t("hintColPrice"), className: "whitespace-nowrap",
      render: (item: Product) => <span className="text-sm font-semibold">{priceText(item)}</span>,
    },
    {
      key: "optionalInQuote", label: to("colInQuote"), hint: to("hintColInQuote"), className: "whitespace-nowrap",
      render: (item: Product) => {
        const offer = catalogOfferOf(item)
        return <span className="text-sm text-muted-foreground">{offer.optionalInQuote || offer.priceMode === "on_request" ? to("inQuoteOptional") : to("inQuoteTotal")}</span>
      },
    },
    {
      key: "isActive", label: t("colStatus"), sortable: true, hint: t("hintColActive"),
      render: (item: Product) => (
        <Badge className={item.isActive ? "bg-green-100 text-green-700" : "bg-muted text-muted-foreground"}>
          {item.isActive ? tc("active") : tc("inactive")}
        </Badge>
      ),
    },
    ...(canChange || canDelete ? [{
      key: "actions", label: "", className: "w-20",
      render: (item: Product) => (
        <div className="flex items-center gap-1" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
          {canChange && <button aria-label={t("editProduct")} onClick={() => router.push(`/products/${item.id}?edit=1`)} className="p-1.5 rounded hover:bg-muted"><Pencil className="h-3.5 w-3.5 text-muted-foreground" /></button>}
          {canDelete && <button aria-label={t("deleteProduct")} onClick={() => { setDeleteItem(item); setDeleteOpen(true) }} className="p-1.5 rounded hover:bg-red-50"><Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-red-500" /></button>}
        </div>
      ),
    }] : []),
  ]

  /** A phone has no room for six columns: the product is one card — what, how it is paid, how much. */
  function phoneCard(item: Product) {
    const key = billingKey(item)
    const offer = catalogOfferOf(item)
    return (
      <Link
        href={`/products/${item.id}`}
        className="block rounded-xl border bg-card px-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="product-phone-card"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.name}</span>
          {!item.isActive && <span className="shrink-0 whitespace-nowrap rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{tc("inactive")}</span>}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {[key === "unset" ? to("billingUnset") : to(`billing.${key}` as never), offer.optionalInQuote || offer.priceMode === "on_request" ? to("inQuoteOptional") : null].filter(Boolean).join(" · ")}
        </div>
        <div className="mt-1.5 text-sm font-bold tabular-nums">{priceText(item)}</div>
      </Link>
    )
  }

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-amber-100 flex items-center justify-center">
            <Package className="h-5 w-5 text-amber-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">{t("title")} <HelpButton slug="products" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        {canChange && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4 mr-1" /> {ti("button")}</Button>
            <Button onClick={() => router.push("/products/new")}><Plus className="h-4 w-4 mr-1" /> {t("newProduct")}</Button>
          </div>
        )}
      </div>

      <PageDescription text={t("pageDescription")} />
      <DidYouKnow page="products" className="mb-4" />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <ColorStatCard label={t("statTotal")} value={products.length} icon={<Package className="h-4 w-4" />} hint={t("hintTotalProducts")} />
        <ColorStatCard label={t("statActive")} value={activeCount} icon={<CheckCircle className="h-4 w-4" />} hint={t("hintActiveProducts")} />
        <ColorStatCard label={to("statRecurring")} value={recurringCount} icon={<Repeat className="h-4 w-4" />} hint={to("hintStatRecurring")} />
        <ColorStatCard label={to("statUnset")} value={unsetCount} icon={<CircleHelp className="h-4 w-4" />} hint={to("hintStatUnset")} />
      </div>

      {/* Filter tabs — by how the customer pays */}
      <div className="flex items-center gap-2 flex-wrap">
        {[
          { key: "all" as const, label: tc("all"), count: products.length },
          ...BILLING_FILTERS.map(key => ({ key, label: key === "unset" ? to("billingUnset") : to(`billing.${key}` as never), count: products.filter(p => billingKey(p) === key).length })),
        ].filter(tab => tab.key === "all" || tab.count > 0).map(tab => (
          <button data-crm-filter="" data-state={filter === tab.key ? "active" : "inactive"}
            key={tab.key}
            onClick={() => setFilter(tab.key)}
            className={cn(
              "px-3 py-1.5 text-sm rounded-full border transition-colors",
              filter === tab.key ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"
            )}
          >
            {tab.label} ({tab.count})
          </button>
        ))}
      </div>

      {unsetCount > 0 && canChange && <p className="text-sm text-muted-foreground">{to("unsetNote")}</p>}
      {!canChange && <p className="text-sm text-muted-foreground">{to("adminOnly")}</p>}

      <DataTable columns={columns as any} data={filtered as any} searchPlaceholder={t("searchPlaceholder")} searchKey="name" mobileCardRender={(item: any) => phoneCard(item as Product)} onRowClick={(item: any) => router.push(`/products/${item.id}`)} />

      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={confirmDelete} title={t("deleteProduct")} itemName={deleteItem?.name} />
      <ExcelImportDialog open={importOpen} onOpenChange={setImportOpen} entity="products" onImported={() => { void fetchProducts() }} />
    </div>
  )
}

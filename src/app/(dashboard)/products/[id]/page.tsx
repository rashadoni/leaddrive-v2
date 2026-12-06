"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import {
  ArrowLeft, Package, Pencil, Trash2, Check, DollarSign,
  Tag, CheckCircle, XCircle, Loader2, Repeat, ListChecks, Ruler,
} from "lucide-react"
import { ColorStatCard } from "@/components/color-stat-card"
import { catalogOfferOf, tierPriceSpan, tierRanges } from "@/lib/products/offer"
import { ProductForm } from "@/components/products/product-form"
import { HelpButton } from "@/components/help/help-button"
import { ProductCostCard } from "@/components/procurement/product-cost-card"
import { checkPermission, type Role } from "@/lib/permissions"
import { hasModule } from "@/lib/modules"

export default function ProductDetailPage() {
  const t = useTranslations("products")
  const to = useTranslations("productOffer")
  const tc = useTranslations("common")
  const locale = useLocale()
  const params = useParams()
  const searchParams = useSearchParams()
  const router = useRouter()
  const { data: session } = useSession()
  const id = params.id as string
  // Purchase price and supplier (docs/sales-procurement/README.md, task 2.2):
  // only with the procurement module, only for someone who may see costs.
  const sessionUser = session?.user as { role?: string; plan?: string; addons?: string[]; modules?: Record<string, boolean> } | undefined
  const purchaseRole = (sessionUser?.role || "viewer") as Role
  // The catalog is changed by who may change prices; a button the server would refuse is not drawn.
  const canChange = checkPermission(purchaseRole, "pricing", "write")
  const canDelete = checkPermission(purchaseRole, "pricing", "delete")
  const showPurchase = !!sessionUser
    && checkPermission(purchaseRole, "procurement-costs", "read")
    && hasModule({ plan: sessionUser.plan || "", addons: sessionUser.addons, modules: sessionUser.modules }, "procurement")
  const canEditPurchase = showPurchase && checkPermission(purchaseRole, "procurement", "write")
  const orgId = session?.user?.organizationId

  const [product, setProduct] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  // The catalog's pencil opens the page already in the form (`?edit=1`).
  const [editing, setEditing] = useState(() => searchParams?.get("edit") === "1")
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [puttingOnSale, setPuttingOnSale] = useState(false)

  async function putOnSale() {
    setPuttingOnSale(true)
    try {
      const res = await fetch(`/api/v1/products/${id}`, { method: "PUT", headers: headers(), body: JSON.stringify({ isActive: true }) })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success || !json.data) throw new Error(String(res.status))
      setProduct(json.data)
    } catch {
      toast.error(to("putOnSaleFailed"))
    } finally {
      setPuttingOnSale(false)
    }
  }

  const headers = (): any => ({
    "Content-Type": "application/json",
    ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
  })

  async function fetchProduct() {
    try {
      const res = await fetch(`/api/v1/products/${id}`, {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      const json = await res.json()
      if (json.success) setProduct(json.data)
    } catch (err) { console.error(err) } finally { setLoading(false) }
  }

  useEffect(() => { fetchProduct() }, [id, session?.user?.id, session?.user?.organizationId])

  async function confirmDelete() {
    try {
      const res = await fetch(`/api/v1/products/${id}`, { method: "DELETE", headers: headers() })
      if (res.status === 409) { toast.error(t("deleteBlockedInventory")); return }
      if (!res.ok) { toast.error(tc("errorDeleteFailed")); return }
      router.push("/products")
    } catch (err) {
      console.error(err)
      toast.error(tc("errorDeleteFailed"))
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!product) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => router.push("/products")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> {tc("back")}
        </Button>
        <Card><CardContent className="py-10 text-center text-muted-foreground">{tc("noData")}</CardContent></Card>
      </div>
    )
  }

  const offer = catalogOfferOf(product)
  const money = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  const per = `${offer.unit ? ` / ${offer.unit}` : ""}${offer.billingPeriod === "month" ? ` ${to("perMonth")}` : offer.billingPeriod === "year" ? ` ${to("perYear")}` : ""}`
  const span = offer.priceTiers ? tierPriceSpan(offer.priceTiers) : null
  const barePrice = offer.priceMode === "on_request"
    ? to("onRequest")
    : span
      ? `${span.min === span.max ? money(span.min) : `${money(span.min)}–${money(span.max)}`} ${product.currency}`
      : product.price > 0 ? `${money(product.price)} ${product.currency}` : tc("free")
  // The stat card has the unit and the period beside it; the price card says them in one line.
  const priceText = offer.priceMode === "on_request" || (!span && !(product.price > 0)) ? barePrice : `${barePrice}${per}`
  const billingText = offer.billingPeriod ? to(`billing.${offer.billingPeriod}` as never) : to("billingUnset")
  const inQuoteText = offer.optionalInQuote || offer.priceMode === "on_request" ? to("inQuoteOptional") : to("inQuoteTotal")

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={tc("back")} onClick={() => router.push("/products")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="h-12 w-12 rounded-xl bg-amber-100 flex items-center justify-center">
          <Package className="h-6 w-6 text-amber-600" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold flex items-center gap-2"><span className="min-w-0 [overflow-wrap:anywhere] sm:truncate">{product.name}</span> <HelpButton slug="product-detail" variant="label" className="shrink-0" /></h1>
          <div className="flex items-center gap-2 mt-0.5">
            <Badge variant="outline">{billingText}</Badge>
            <Badge className={product.isActive ? "bg-green-100 text-green-700" : "bg-muted text-muted-foreground"}>
              {product.isActive ? tc("active") : tc("inactive")}
            </Badge>
          </div>
        </div>
        {!editing && (canChange || canDelete) && (
          <div className="flex items-center gap-2">
            {canChange && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="h-4 w-4 mr-1" /> {tc("edit")}
              </Button>
            )}
            {canDelete && (
              <Button variant="destructive-outline" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-4 w-4 mr-1" /> {tc("delete")}
              </Button>
            )}
          </div>
        )}
      </div>

      {editing && canChange ? (
        <ProductForm
          product={product}
          onSaved={(saved) => { setProduct(saved); setEditing(false); router.replace(`/products/${id}`) }}
          onCancel={() => { setEditing(false); router.replace(`/products/${id}`) }}
        />
      ) : (
        <>
          {/* What the product says about selling */}
          {/* A phone has no width for four figures side by side: the same four facts as a list. */}
          <dl className="divide-y divide-border rounded-xl border border-border bg-card px-4 sm:hidden" data-testid="product-facts-phone">
            {[
              [tc("price"), barePrice],
              [to("colBilling"), billingText],
              [to("colInQuote"), inQuoteText],
              [to("unitTitle"), offer.unit ?? "—"],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 py-2.5">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-right text-sm font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="hidden grid-cols-2 gap-3 sm:grid md:grid-cols-4">
            <ColorStatCard label={tc("price")} value={barePrice} icon={<DollarSign className="h-4 w-4" />} hint={t("hintColPrice")} className="[&>span]:min-w-0 [&>span]:truncate" />
            <ColorStatCard label={to("colBilling")} value={billingText} icon={<Repeat className="h-4 w-4" />} hint={to("hintColBilling")} />
            <ColorStatCard label={to("colInQuote")} value={inQuoteText} icon={<ListChecks className="h-4 w-4" />} hint={to("hintColInQuote")} />
            <ColorStatCard label={to("unitTitle")} value={offer.unit ?? "—"} icon={<Ruler className="h-4 w-4" />} hint={to("unitHint")} />
          </div>

          {/* Off sale, the product is in no quote's or deal's list (owner 2026-12-06): say it, and put it back in one press. */}
          {!product.isActive && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-950/40" data-testid="product-off-sale">
              <p className="text-sm">{to("notForSaleBanner")}</p>
              {canChange
                ? <Button size="sm" disabled={puttingOnSale} onClick={() => void putOnSale()}>{to("putOnSale")}</Button>
                : <p className="text-sm text-muted-foreground">{to("notForSaleAskAdmin")}</p>}
            </div>
          )}

          {!offer.billingPeriod && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
              <p className="text-sm text-muted-foreground">{to("billingUnsetNote")}</p>
              {canChange && <Button variant="outline" size="sm" onClick={() => setEditing(true)}>{to("billingChoose")}</Button>}
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">{to("priceCardTitle")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {offer.priceTiers && offer.priceTiers.length > 1 ? (
                  <ul className="space-y-1.5 text-sm">
                    {tierRanges(offer.priceTiers).map((range) => (
                      <li key={range.from} className="flex justify-between gap-3">
                        <span>{range.to === null ? to("rangeFrom", { from: range.from }) : range.from === range.to ? String(range.from) : `${range.from}–${range.to}`}{offer.unit ? ` × ${offer.unit}` : ""}</span>
                        <span className="font-medium">{money(range.price)} {product.currency}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm font-medium">{priceText}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {offer.priceMode === "tiered" ? to("tiersExplain") : offer.priceMode === "on_request" ? to("onRequestExplain") : to("previewHint")}
                </p>
                {[
                  { icon: product.isActive ? <CheckCircle className="h-4 w-4 text-green-500" /> : <XCircle className="h-4 w-4 text-red-500" />, label: tc("status"), value: product.isActive ? tc("active") : tc("inactive") },
                  ...(product.sku ? [{ icon: <Tag className="h-4 w-4" />, label: to("skuLabel"), value: product.sku }] : []),
                ].map((row, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="text-muted-foreground">{row.icon}</div>
                    <div>
                      <p className="text-xs text-muted-foreground">{row.label}</p>
                      <p className="text-sm font-medium">{row.value}</p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-none shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">{to("descriptionTitle")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {product.description || tc("noData")}
                </p>
                {(product.features || []).length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {product.features.map((f: string, i: number) => (
                      <li key={i} className="flex items-center gap-2 text-sm">
                        <Check className="h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {(product.tags || []).length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs text-muted-foreground mb-2">{tc("tags")}</p>
                    <div className="flex gap-1 flex-wrap">
                      {product.tags.map((tag: string, i: number) => (
                        <Badge key={i} variant="secondary" className="text-xs">{tag}</Badge>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {showPurchase && <ProductCostCard productId={id} canEdit={canEditPurchase} />}
        </>
      )}

      <DeleteConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={confirmDelete} title={t("deleteProduct")} itemName={product.name} />
    </div>
  )
}

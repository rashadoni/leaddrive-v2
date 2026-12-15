"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { CatalogProduct } from "@/components/cpq/product-combobox"
import { BILLING_PERIODS, MAX_UNIT_LENGTH, type BillingPeriod } from "@/lib/products/offer"

/**
 * A new catalog product without leaving the deal or the quote (owner 2026-12-14). Only what a line needs:
 * the name, the price in the document's currency, what one piece is called and how it is paid. Prices by
 * quantity, the description and the rest are on the product's own page (src/components/products/product-form.tsx);
 * the rights and the checks are the same route's (`POST /api/v1/products`).
 *
 * Not a <form>: it stands inside pages and dialogs that may already be one.
 */
export function ProductQuickCreate({ name: startName, currency, onCreated, onCancel }: {
  name: string
  currency: string
  onCreated: (product: CatalogProduct) => void
  onCancel: () => void
}) {
  const t = useTranslations("productOffer")
  const [name, setName] = useState(startName)
  const [price, setPrice] = useState("")
  const [unit, setUnit] = useState("")
  const [period, setPeriod] = useState<BillingPeriod>("once")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function save() {
    if (saving) return
    const amount = Number(price.replace(/\s/g, "").replace(",", "."))
    if (!name.trim()) return setError(t("problem.NAME_REQUIRED"))
    if (!price.trim() || !Number.isFinite(amount) || amount < 0) return setError(t("quickCreate.priceNeeded"))
    setSaving(true)
    setError("")
    try {
      const res = await fetch("/api/v1/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), currency, priceMode: "fixed", price: amount, billingPeriod: period, unit: unit.trim() || null }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.data?.id) return setError(t(res.status === 403 ? "quickCreate.askAdmin" : "quickCreate.failed"))
      onCreated(json.data as CatalogProduct)
    } catch {
      setError(t("quickCreate.failed"))
    } finally {
      setSaving(false)
    }
  }
  const onEnter = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    void save()
  }

  return (
    <div className="mt-2 space-y-3 rounded-xl border border-border bg-muted/30 p-3" data-testid="product-quick-create">
      <div>
        <Label htmlFor="quick-product-name">{t("quickCreate.name")}</Label>
        <Input id="quick-product-name" value={name} autoFocus={!startName} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} maxLength={200} autoComplete="off" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="quick-product-price">{t("priceTitle", { currency })}</Label>
          <Input id="quick-product-price" inputMode="decimal" value={price} autoFocus={Boolean(startName)} onChange={(e) => setPrice(e.target.value)} onKeyDown={onEnter} placeholder="0" autoComplete="off" />
        </div>
        <div>
          <Label htmlFor="quick-product-unit">{t("unitTitle")}</Label>
          <Input id="quick-product-unit" value={unit} onChange={(e) => setUnit(e.target.value)} onKeyDown={onEnter} placeholder={t("quickCreate.unitPlaceholder")} maxLength={MAX_UNIT_LENGTH} autoComplete="off" />
        </div>
      </div>
      <div role="group" aria-label={t("billingTitle")} className="flex flex-wrap gap-2">
        {BILLING_PERIODS.map((value) => (
          <Button key={value} type="button" size="sm" variant={period === value ? "selected" : "outline"} aria-pressed={period === value} onClick={() => setPeriod(value)}>
            {t(`billing.${value}` as never)}
          </Button>
        ))}
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => void save()} disabled={saving} data-testid="product-quick-save">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {t("quickCreate.save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>{t("quickCreate.cancel")}</Button>
      </div>
    </div>
  )
}

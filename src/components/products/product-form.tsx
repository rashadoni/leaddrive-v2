"use client"

/**
 * The product form (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»): three
 * questions — how the customer pays, what one price is for, and how much — and beside them the
 * line as it will stand in a quote. One component for a new product and for an existing one.
 *
 * The older «Category» and «Type» selects are gone: a product's type follows how it is paid
 * (src/lib/products/offer-input.ts), its category stays what it was.
 */
import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Minus, Plus, Sparkles, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { CURRENCY_SYMBOLS } from "@/lib/constants"
import { normalizeProductCurrency } from "@/lib/products/pricing"
import { useCurrencyField } from "@/lib/use-org-default-currency"
import { BILLING_PERIODS, MAX_PRICE_TIERS, MAX_UNIT_LENGTH, PRICE_MODES, tierRanges, type BillingPeriod, type PriceMode } from "@/lib/products/offer"
import { emptyOfferForm, nextTierRow, offerFormBody, offerFormOf, offerPreview, type OfferFormValue } from "@/lib/products/offer-form"

export interface ProductFormProduct {
  id: string
  name: string
  description: string | null
  category: string
  price: number
  currency: string
  isActive: boolean
  features: string[]
  tags: string[]
  sku?: string | null
  unit?: string | null
  billingPeriod?: string | null
  priceMode?: string | null
  priceTiers?: unknown
  optionalInQuote?: boolean | null
}

interface ProductFormProps {
  /** The product being edited; absent — a new one. */
  product?: ProductFormProduct
  onSaved: (product: ProductFormProduct) => void
  onCancel: () => void
}

const money = (value: number, locale: string) => value.toLocaleString(locale, { maximumFractionDigits: 2 })

export function ProductForm({ product, onSaved, onCancel }: ProductFormProps) {
  const t = useTranslations("productOffer")
  const tp = useTranslations("products")
  const tc = useTranslations("common")
  const ta = useTranslations("productAiFill")
  const locale = useLocale()

  const [name, setName] = useState(product?.name ?? "")
  const [description, setDescription] = useState(product?.description ?? "")
  const [offer, setOffer] = useState<OfferFormValue>(() => (product ? offerFormOf(product) : emptyOfferForm()))
  // A new product starts in the organisation's currency, not the browser's "USD".
  const { currency, setCurrency } = useCurrencyField(product ? normalizeProductCurrency(product.currency) : null)
  const [category, setCategory] = useState(product?.category ?? "service")
  const [sku, setSku] = useState(product?.sku ?? "")
  const [featuresStr, setFeaturesStr] = useState((product?.features ?? []).join(", "))
  const [tagsStr, setTagsStr] = useState((product?.tags ?? []).join(", "))
  const [isActive, setIsActive] = useState(product?.isActive ?? true)
  const [saving, setSaving] = useState(false)
  const [previewQty, setPreviewQty] = useState(1)
  // «AI ilə doldur»: it fills only what is still empty, and never what the person chose.
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState("")
  const [aiFields, setAiFields] = useState<Set<string>>(new Set())
  const [touched, setTouched] = useState<Set<string>>(new Set())

  const edited = (field: string) => {
    setAiFields((current) => { const next = new Set(current); next.delete(field); return next })
    setTouched((current) => new Set(current).add(field))
  }
  const patch = (change: Partial<OfferFormValue>) => setOffer((current) => ({ ...current, ...change }))

  const result = useMemo(() => offerFormBody(offer, { requireBilling: !product }), [offer, product])
  const preview = useMemo(() => offerPreview(offer, previewQty), [offer, previewQty])
  const unit = offer.unit.trim()
  const unitSuggestions = t("unitSuggestions").split(",").map((word) => word.trim()).filter(Boolean)
  const periodSuffix = offer.billingPeriod === "month" ? t("perMonth") : offer.billingPeriod === "year" ? t("perYear") : ""
  const priceWords = (price: number) => `${money(price, locale)} ${currency}${unit ? ` / ${unit}` : ""}${periodSuffix ? ` ${periodSuffix}` : ""}`

  async function fillWithAi() {
    setAiBusy(true)
    setAiNote("")
    const res = await fetch("/api/v1/products/ai-fill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim() }) }).catch(() => null)
    const json = await res?.json().catch(() => null)
    setAiBusy(false)
    if (!res?.ok || !json?.success) {
      setAiNote(ta(json?.code === "AI_BUDGET" ? "errBudget" : json?.code === "NO_AI_MODULE" ? "errNoModule" : "errUnavailable"))
      return
    }
    const card = json.data as { description: string | null; category: string | null; billingPeriod?: string | null; unit?: string | null; features: string[]; tags: string[]; unclear: string | null }
    const filled = new Set<string>()
    if (card.description && !description.trim()) { setDescription(card.description); filled.add("description") }
    if (card.category && !product) setCategory(card.category)
    if (card.billingPeriod && !offer.billingPeriod && !touched.has("billing") && (BILLING_PERIODS as readonly string[]).includes(card.billingPeriod)) {
      patch({ billingPeriod: card.billingPeriod as BillingPeriod }); filled.add("billing")
    }
    if (card.unit && !unit && !touched.has("unit")) { patch({ unit: card.unit.slice(0, MAX_UNIT_LENGTH) }); filled.add("unit") }
    if (card.features.length > 0 && !featuresStr.trim()) { setFeaturesStr(card.features.join(", ")); filled.add("features") }
    if (card.tags.length > 0 && !tagsStr.trim()) { setTagsStr(card.tags.join(", ")); filled.add("tags") }
    setAiFields(filled)
    setAiNote(card.unclear ?? (filled.size === 0 ? ta("nothingToFill") : ""))
  }

  const AiMark = ({ field }: { field: string }) => aiFields.has(field)
    ? <span className="ml-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">AI</span>
    : null

  async function save() {
    if (!result.ok || !name.trim()) return
    setSaving(true)
    const body = {
      name: name.trim(),
      description: description.trim() || null,
      category,
      currency,
      isActive,
      sku: sku.trim() || null,
      features: featuresStr.split(",").map((item) => item.trim()).filter(Boolean),
      tags: tagsStr.split(",").map((item) => item.trim()).filter(Boolean),
      ...result.body,
    }
    try {
      const res = await fetch(product ? `/api/v1/products/${product.id}` : "/api/v1/products", {
        method: product ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        // The server names the reason («Unsupported currency», a step code) — the screen says it.
        const code = typeof json?.error === "string" ? json.error : ""
        const base = product ? tc("errorUpdateFailed") : tc("errorCreateFailed")
        toast.error(t.has(`problem.${code}`) ? t(`problem.${code}` as never) : code ? `${base}: ${code}` : base)
        return
      }
      onSaved(json.data as ProductFormProduct)
    } catch {
      toast.error(product ? tc("errorUpdateFailed") : tc("errorCreateFailed"))
    } finally {
      setSaving(false)
    }
  }

  const blockTitle = preview.block === "optional" ? t("blockOptional") : t(`block.${preview.block}` as never)
  const saveHint = !name.trim() ? t("problem.NAME_REQUIRED") : !result.ok ? t(`problem.${result.problem}` as never) : ""

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardContent className="space-y-6 pt-6">
          <div>
            <Label htmlFor="product-name">{tp("nameLabel")} *</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input id="product-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={tp("namePlaceholder")} />
              <Hint text={name.trim().length >= 2 ? ta("buttonHint") : ta("nameFirst")} wrap>
                <Button type="button" variant="outline" className="shrink-0" onClick={() => void fillWithAi()} disabled={aiBusy || name.trim().length < 2}>
                  {aiBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                  {ta("button")}
                </Button>
              </Hint>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{aiNote || ta("hint")}</p>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("billingTitle")} *<AiMark field="billing" /></legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {BILLING_PERIODS.map((period) => (
                <Button
                  key={period}
                  type="button"
                  variant={offer.billingPeriod === period ? "selected" : "outline"}
                  aria-pressed={offer.billingPeriod === period}
                  className="h-auto flex-col items-start gap-1 whitespace-normal rounded-xl px-4 py-3 text-left"
                  onClick={() => { patch({ billingPeriod: period }); edited("billing") }}
                >
                  <span className="text-sm font-semibold">{t(`billing.${period}` as never)}</span>
                  <span className="text-xs font-normal text-muted-foreground">{t(`billingSub.${period}` as never)}</span>
                </Button>
              ))}
            </div>
            {!!product && !offer.billingPeriod && <p className="mt-2 text-xs text-muted-foreground">{t("billingUnsetNote")}</p>}
          </fieldset>

          <div>
            <Label htmlFor="product-unit">{t("unitTitle")}<AiMark field="unit" /></Label>
            <div className="flex flex-wrap items-center gap-2">
              {unitSuggestions.map((word) => (
                <Button key={word} type="button" size="sm" variant={unit === word ? "selected" : "outline"} aria-pressed={unit === word} onClick={() => { patch({ unit: unit === word ? "" : word }); edited("unit") }}>
                  {word}
                </Button>
              ))}
              <Input
                id="product-unit"
                value={offer.unit}
                onChange={(e) => { patch({ unit: e.target.value }); edited("unit") }}
                placeholder={t("unitOwn")}
                maxLength={MAX_UNIT_LENGTH}
                className="h-8 w-40"
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t("unitHint")}</p>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t("priceTitle", { currency })}</legend>
            <div className="mb-3 flex flex-wrap gap-2">
              {PRICE_MODES.map((mode) => (
                <Button key={mode} type="button" size="sm" variant={offer.priceMode === mode ? "selected" : "outline"} aria-pressed={offer.priceMode === mode} onClick={() => patch({ priceMode: mode as PriceMode })}>
                  {t(`mode.${mode}` as never)}
                </Button>
              ))}
            </div>

            {offer.priceMode === "fixed" && (
              <div className="flex max-w-sm gap-2">
                <Input type="number" min={0} step="any" value={offer.price} onChange={(e) => patch({ price: e.target.value })} placeholder="0" aria-label={t("priceTitle", { currency })} className="flex-1" />
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-28" aria-label={tc("currency")}>
                  {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => <option key={code} value={code}>{code} {sym}</option>)}
                </Select>
              </div>
            )}

            {offer.priceMode === "tiered" && (
              <div className="space-y-2">
                {offer.tiers.map((row, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 sm:border-0 sm:p-0">
                    <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">{t("tierFrom")}</span>
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={row.from}
                      disabled={index === 0}
                      aria-label={t("tierFromLabel", { n: index + 1 })}
                      onChange={(e) => patch({ tiers: offer.tiers.map((r, i) => (i === index ? { ...r, from: e.target.value.replace(/[^0-9]/g, "") } : r)) })}
                      className="h-9 w-20"
                    />
                    <span className="text-sm text-muted-foreground">{unit || t("unitFallback")} —</span>
                    </div>
                    <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={row.price}
                      aria-label={t("tierPriceLabel", { n: index + 1 })}
                      onChange={(e) => patch({ tiers: offer.tiers.map((r, i) => (i === index ? { ...r, price: e.target.value } : r)) })}
                      placeholder="0"
                      className="h-9 w-24"
                    />
                    <span className="text-sm text-muted-foreground">{currency}</span>
                    {index > 0 && (
                      <Button type="button" size="sm" variant="ghost" className="px-2" onClick={() => patch({ tiers: offer.tiers.filter((_, i) => i !== index) })}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" /> {t("tierRemove")}
                      </Button>
                    )}
                    </div>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button type="button" size="sm" variant="outline" disabled={offer.tiers.length >= MAX_PRICE_TIERS} onClick={() => patch({ tiers: [...offer.tiers, nextTierRow(offer.tiers)] })}>
                    <Plus className="h-4 w-4" aria-hidden="true" /> {t("tierAdd")}
                  </Button>
                  <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="h-8 w-28" aria-label={tc("currency")}>
                    {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => <option key={code} value={code}>{code} {sym}</option>)}
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">{t("tiersExplain")}</p>
              </div>
            )}

            {offer.priceMode === "on_request" && <p className="text-sm text-muted-foreground">{t("onRequestExplain")}</p>}
          </fieldset>

          {offer.priceMode !== "on_request" && (
            <div className="flex items-start gap-2">
              <input type="checkbox" id="product-optional" checked={offer.optionalInQuote} onChange={(e) => patch({ optionalInQuote: e.target.checked })} className="mt-1 rounded" />
              <Label htmlFor="product-optional" className="font-normal">{t("optionalLabel")}</Label>
            </div>
          )}

          <div>
            <Label htmlFor="product-description">{t("descriptionTitle")}<AiMark field="description" /></Label>
            <Textarea id="product-description" value={description} onChange={(e) => { setDescription(e.target.value); edited("description") }} placeholder={tp("descriptionPlaceholder")} rows={3} />
          </div>

          <details className="rounded-xl border border-border px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">{t("moreTitle")}</summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="product-sku">{t("skuLabel")}</Label>
                <Input id="product-sku" value={sku} onChange={(e) => setSku(e.target.value)} maxLength={64} />
              </div>
              <div>
                <Label htmlFor="product-tags">{tp("tagsLabel")}<AiMark field="tags" /></Label>
                <Input id="product-tags" value={tagsStr} onChange={(e) => { setTagsStr(e.target.value); edited("tags") }} placeholder={tp("tagsPlaceholder")} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="product-features">{tp("featuresLabel")}<AiMark field="features" /></Label>
                <Input id="product-features" value={featuresStr} onChange={(e) => { setFeaturesStr(e.target.value); edited("features") }} placeholder={tp("featuresPlaceholder")} />
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" id="product-active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
                <Label htmlFor="product-active" className="font-normal">{t("activeLabel")}</Label>
              </div>
            </div>
          </details>

          <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            {saveHint && <p className="text-sm text-muted-foreground sm:mr-auto" role="status">{saveHint}</p>}
            <Button type="button" variant="outline" onClick={onCancel}>{tc("cancel")}</Button>
            <Button type="button" onClick={() => void save()} disabled={saving || !result.ok || !name.trim()}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {product ? tp("saveChanges") : tp("createProduct")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* The preview stays in sight while the form scrolls (owner 2026-12-05). */}
      <Card aria-label={t("previewTitle")} className="lg:sticky lg:top-4">
        <CardContent className="space-y-4 pt-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("previewTitle")}</p>
          <div className={`rounded-xl border px-4 py-3 ${preview.block === "optional" ? "border-dashed border-muted-foreground/50" : "border-border"}`}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-semibold">{blockTitle}</p>
              {preview.block === "optional" && <p className="text-xs text-muted-foreground">{t("notInTotal")}</p>}
            </div>
            <p className="mt-3 text-sm font-medium">{name.trim() || tp("namePlaceholder")}</p>
            {description.trim() && <p className="mt-1 text-xs text-muted-foreground">{description.trim()}</p>}
            {preview.onRequest ? (
              <p className="mt-3 text-sm">{t("onRequest")}</p>
            ) : preview.unitPrice === null ? (
              <p className="mt-3 text-sm text-muted-foreground">{t("previewNoPrice")}</p>
            ) : (
              <>
                <p className="mt-1 text-xs text-muted-foreground">{priceWords(preview.unitPrice)}</p>
                <div className="mt-3 flex items-center gap-2">
                  <Button type="button" size="icon" variant="outline" aria-label={t("qtyLess")} disabled={previewQty <= 1} onClick={() => setPreviewQty((n) => Math.max(1, n - 1))}>
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <span className="min-w-16 text-center text-sm font-semibold" aria-live="polite">{previewQty}{unit ? ` × ${unit}` : ""}</span>
                  <Button type="button" size="icon" variant="outline" aria-label={t("qtyMore")} onClick={() => setPreviewQty((n) => n + 1)}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <span className="ml-auto text-sm font-semibold">{money(preview.total ?? 0, locale)} {currency}</span>
                </div>
              </>
            )}
          </div>
          {preview.tiers && preview.tiers.length > 1 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">{t("scaleTitle")}</p>
              <ul className="space-y-1 text-sm">
                {tierRanges(preview.tiers).map((range) => (
                  <li key={range.from} className="flex justify-between gap-3">
                    <span>{range.to === null ? t("rangeFrom", { from: range.from }) : range.from === range.to ? String(range.from) : `${range.from}–${range.to}`}</span>
                    <span className="font-medium">{money(range.price, locale)} {currency}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{offer.priceMode === "tiered" ? t("previewHintTiered") : t("previewHint")}</p>
        </CardContent>
      </Card>
    </div>
  )
}

"use client"

/**
 * A quote in blocks (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»): what is paid
 * every month, every year and once stand in blocks of their own with their own totals; what is only
 * offered stands apart and is counted nowhere. The manager sets the quantity — the price of a
 * stepped product follows by itself.
 *
 * Everything shown here is counted from what is typed (src/lib/cpq/editor.ts), by the same rule the
 * routes save with, so the totals do not wait for «Save».
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, ChevronUp, Minus, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ProductCombobox, type CatalogProduct } from "@/components/cpq/product-combobox"
import { BLOCK_KEYS, blockOf, optionalLineFigures, type BlockFigures } from "@/lib/cpq/blocks"
import { isDecimalLineType } from "@/lib/cpq/line-types"
import { BILLING_PERIODS, MAX_UNIT_LENGTH, type BillingPeriod } from "@/lib/products/offer"
import {
  DEFAULT_TRIAL_DAYS,
  DEFAULT_VAT_PCT,
  TERM_CHOICES,
  customEditorLine,
  editorBlocks,
  editorLineFromProduct,
  lineSumOf,
  nextTierHint,
  quantityOf,
  steppedQuantity,
  unitPriceOf,
  type EditorLine,
  type EditorTerms,
} from "@/lib/cpq/editor"

interface QuoteBlocksEditorProps {
  lines: EditorLine[]
  onLinesChange: (lines: EditorLine[]) => void
  terms: EditorTerms
  onTermsChange: (terms: EditorTerms) => void
  currency: string
  disabled?: boolean
  /** Rendered under the totals — the page's own facts about the quote (dates of its life). */
  children?: React.ReactNode
  /**
   * The quote was accepted: the card «when the customer agrees» says what happened instead of what will, and
   * links the contract it made (null — the contract is gone).
   */
  accepted?: { contract: { id: string; contractNumber: string } | null } | null
}

const PERCENT_CHOICES = ["5", "10", "15"]

export function QuoteBlocksEditor({ lines, onLinesChange, terms, onTermsChange, currency, disabled, children, accepted }: QuoteBlocksEditorProps) {
  const t = useTranslations("quoteBlocks")
  const to = useTranslations("productOffer")
  const locale = useLocale()
  const [openDetails, setOpenDetails] = useState<Set<string>>(new Set())
  const [draftName, setDraftName] = useState("")

  const money = (value: number) => `${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
  const plain = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  const blocks = editorBlocks(lines, terms)
  const patchLine = (key: string, change: Partial<EditorLine>) => onLinesChange(lines.map((line) => (line.key === key ? { ...line, ...change } : line)))
  const patchTerms = (change: Partial<EditorTerms>) => onTermsChange({ ...terms, ...change })
  const toggleDetails = (key: string) => setOpenDetails((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const periodSuffix = (period: BillingPeriod) => (period === "month" ? ` ${to("perMonth")}` : period === "year" ? ` ${to("perYear")}` : "")

  function addFromCatalog(product: CatalogProduct) {
    onLinesChange([...lines, editorLineFromProduct(product)])
    setDraftName("")
  }
  function addCustom() {
    const name = draftName.trim()
    if (!name) return
    const line = customEditorLine(name)
    onLinesChange([...lines, line])
    // A hand-written line has no price yet — its details open so the price is asked at once.
    setOpenDetails((current) => new Set(current).add(line.key))
    setDraftName("")
  }

  function renderLine(line: EditorLine) {
    const hint = nextTierHint(line)
    const open = openDetails.has(line.key)
    const decimal = isDecimalLineType(line.productType)
    const unit = line.unit.trim()
    // An option under the optional block's discount shows both prices: as written, and as offered.
    const offered = blockOf(line) === "optional" && !line.priceOnRequest ? optionalLineFigures(lineSumOf(line), blocks.optionalDiscountPct) : null
    return (
      <li key={line.key} className="border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:grid-cols-[minmax(0,1fr)_15rem_8rem] md:items-start">
          <div className="col-span-2 min-w-0 md:col-span-1">
            <Input
              value={line.productName}
              disabled={disabled}
              aria-label={t("lineName")}
              onChange={(e) => patchLine(line.key, { productName: e.target.value })}
              className="font-medium"
            />
            {/* «By agreement» is said once — in the sum column on the right. */}
            {line.priceOnRequest ? null : line.priceTiers ? (
              <p className="mt-1.5 text-sm text-muted-foreground">
                {plain(unitPriceOf(line))} {currency}{unit ? ` / ${unit}` : ""}{periodSuffix(line.billingPeriod)} · {t("tierReached")}
              </p>
            ) : (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Label htmlFor={`price-${line.key}`} className="font-normal text-muted-foreground">{t("unitPrice")}</Label>
                <Input
                  id={`price-${line.key}`}
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.unitPrice}
                  disabled={disabled}
                  onChange={(e) => patchLine(line.key, { unitPrice: e.target.value })}
                  placeholder="0"
                  className="h-8 w-28 text-right"
                />
                <span>{currency}{unit ? ` / ${unit}` : ""}{periodSuffix(line.billingPeriod)}</span>
              </div>
            )}
            {hint && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{t("nextTier", { more: hint.more, price: `${plain(hint.price)} ${currency}` })}</p>}
            {line.description.trim() && !open && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{line.description}</p>}
          </div>

          {line.priceOnRequest ? null : (
            <div className="flex min-w-0 items-center gap-2">
              <Button type="button" variant="outline" size="icon" className="h-10 w-10 rounded-lg" disabled={disabled || quantityOf(line) <= (decimal ? 0.01 : 1)} aria-label={t("qtyLess")} onClick={() => patchLine(line.key, { quantity: steppedQuantity(line, -1) })}>
                <Minus className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Input
                type="text"
                inputMode={decimal ? "decimal" : "numeric"}
                value={line.quantity}
                disabled={disabled}
                aria-label={t("qty")}
                onChange={(e) => patchLine(line.key, { quantity: decimal ? e.target.value.replace(",", ".").replace(/[^0-9.]/g, "") : e.target.value.replace(/[^0-9]/g, "") })}
                className="h-10 w-16 text-center font-semibold"
              />
              <Button type="button" variant="outline" size="icon" className="h-10 w-10 rounded-lg" disabled={disabled} aria-label={t("qtyMore")} onClick={() => patchLine(line.key, { quantity: steppedQuantity(line, 1) })}>
                <Plus className="h-4 w-4" aria-hidden="true" />
              </Button>
              {unit && <span className="hidden min-w-0 truncate text-sm text-muted-foreground md:block" title={unit}>{unit}</span>}
            </div>
          )}

          <p className={`whitespace-nowrap text-right text-sm font-semibold tabular-nums md:pt-2.5 ${line.priceOnRequest ? "col-span-2" : ""}`}>
            {line.priceOnRequest ? to("onRequest") : offered && offered.discount > 0 ? (
              <>
                <s className="mr-2 font-normal text-muted-foreground" data-testid="option-full-price">{money(offered.gross)}</s>
                <span data-testid="option-offered-price">{money(offered.net)}</span>
              </>
            ) : money(lineSumOf(line))}
          </p>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => toggleDetails(line.key)}>
            {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            {t("details")}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onLinesChange(lines.filter((other) => other.key !== line.key))}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> {t("removeLine")}
          </Button>
        </div>

        {open && (
          <div className="mt-3 grid gap-4 rounded-xl bg-muted/40 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor={`desc-${line.key}`}>{t("lineDescription")}</Label>
              <Textarea id={`desc-${line.key}`} rows={2} value={line.description} disabled={disabled} onChange={(e) => patchLine(line.key, { description: e.target.value })} />
            </div>
            <div>
              <Label htmlFor={`period-${line.key}`}>{to("billingTitle")}</Label>
              <Select id={`period-${line.key}`} value={line.billingPeriod} disabled={disabled} onChange={(e) => patchLine(line.key, { billingPeriod: e.target.value as BillingPeriod })}>
                {BILLING_PERIODS.map((period) => <option key={period} value={period}>{to(`billing.${period}` as never)}</option>)}
              </Select>
            </div>
            <div>
              <Label htmlFor={`unit-${line.key}`}>{to("unitTitle")}</Label>
              <Input id={`unit-${line.key}`} value={line.unit} maxLength={MAX_UNIT_LENGTH} disabled={disabled} onChange={(e) => patchLine(line.key, { unit: e.target.value })} />
            </div>
            {!line.priceOnRequest && (
              <div>
                <Label htmlFor={`disc-${line.key}`}>{t("lineDiscount", { currency })}</Label>
                <Input id={`disc-${line.key}`} type="number" min={0} step="0.01" value={line.lineDiscountAmount} disabled={disabled} onChange={(e) => patchLine(line.key, { lineDiscountAmount: e.target.value })} placeholder="0" />
              </div>
            )}
            <div>
              <Label htmlFor={`sku-${line.key}`}>{to("skuLabel")}</Label>
              <Input id={`sku-${line.key}`} value={line.sku} maxLength={64} disabled={disabled} onChange={(e) => patchLine(line.key, { sku: e.target.value })} />
            </div>
            <div className="flex items-start gap-2 sm:col-span-2">
              <input type="checkbox" id={`opt-${line.key}`} className="mt-1 rounded" checked={line.optional || line.priceOnRequest} disabled={disabled || line.priceOnRequest} onChange={(e) => patchLine(line.key, { optional: e.target.checked })} />
              <Label htmlFor={`opt-${line.key}`} className="font-normal">{to("optionalLabel")}</Label>
            </div>
            <div className="flex items-start gap-2 sm:col-span-2">
              <input
                type="checkbox"
                id={`req-${line.key}`}
                className="mt-1 rounded"
                checked={line.priceOnRequest}
                disabled={disabled}
                onChange={(e) => patchLine(line.key, e.target.checked ? { priceOnRequest: true, optional: true } : { priceOnRequest: false })}
              />
              <Label htmlFor={`req-${line.key}`} className="font-normal">{t("priceOnRequestLabel")}</Label>
            </div>
          </div>
        )}
      </li>
    )
  }

  function figuresNote(figures: BlockFigures) {
    const parts: string[] = []
    if (figures.discount > 0) parts.push(t("noteDiscount", { amount: money(figures.discount) }))
    if (figures.vat > 0) parts.push(t("noteVat", { pct: plain(blocks.vatPct), amount: money(figures.vat) }))
    return parts.join(" · ")
  }

  /** «No / 5% / 10% / 15% / your own» — the discount of a block that takes a percent only. */
  function percentDiscount(pctValue: string, setPct: (value: string) => void) {
    return (
      <>
        <Button type="button" size="sm" variant={!pctValue ? "selected" : "outline"} disabled={disabled} onClick={() => setPct("")}>{t("discountNone")}</Button>
        {PERCENT_CHOICES.map((pct) => (
          <Button key={pct} type="button" size="sm" variant={pctValue === pct ? "selected" : "outline"} disabled={disabled} onClick={() => setPct(pct)}>{pct}%</Button>
        ))}
        <Input type="number" min={0} max={100} step="0.01" className="h-8 w-24" aria-label={t("discountOwn")} placeholder={t("discountOwn")} value={PERCENT_CHOICES.includes(pctValue) ? "" : pctValue} disabled={disabled} onChange={(e) => setPct(e.target.value)} />
      </>
    )
  }

  function renderBlock(key: BillingPeriod) {
    const own = lines.filter((line) => blockOf(line) === key)
    if (own.length === 0) return null
    const figures = blocks[key]
    const pctValue = key === "month" ? terms.monthlyDiscountPct : terms.yearlyDiscountPct
    const setPct = (value: string) => patchTerms(key === "month" ? { monthlyDiscountPct: value } : { yearlyDiscountPct: value })
    return (
      <section key={key} aria-label={to(`block.${key}` as never)} className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold">{to(`block.${key}` as never)}</h2>
          <p className="whitespace-nowrap text-base font-semibold tabular-nums">{money(figures.total)}{key === "month" ? ` ${t("perMonthShort")}` : key === "year" ? ` ${t("perYearShort")}` : ""}</p>
        </div>
        <ul>{own.map(renderLine)}</ul>
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <span className="text-sm text-muted-foreground">{t("blockDiscount")}</span>
          {key === "once" ? (
            <>
              <Button type="button" size="sm" variant={terms.onceDiscountMode === "none" ? "selected" : "outline"} disabled={disabled} onClick={() => patchTerms({ onceDiscountMode: "none", onceDiscountValue: "" })}>{t("discountNone")}</Button>
              <Button type="button" size="sm" variant={terms.onceDiscountMode === "amount" ? "selected" : "outline"} disabled={disabled} onClick={() => patchTerms({ onceDiscountMode: "amount" })}>{t("discountAmount")}</Button>
              <Button type="button" size="sm" variant={terms.onceDiscountMode === "pct" ? "selected" : "outline"} disabled={disabled} onClick={() => patchTerms({ onceDiscountMode: "pct" })}>%</Button>
              {terms.onceDiscountMode !== "none" && (
                <Input type="number" min={0} step="0.01" className="h-8 w-28" aria-label={t("blockDiscount")} value={terms.onceDiscountValue} disabled={disabled} onChange={(e) => patchTerms({ onceDiscountValue: e.target.value })} placeholder={terms.onceDiscountMode === "pct" ? "5" : "100"} />
              )}
            </>
          ) : percentDiscount(pctValue, setPct)}
          {figuresNote(figures) && <span className="ml-auto text-sm text-muted-foreground">{figuresNote(figures)}</span>}
        </div>
      </section>
    )
  }

  const optionalLines = lines.filter((line) => blockOf(line) === "optional")
  // «By agreement» has no price to discount: the row appears once some option has one (or to clear a saved percent).
  const optionalDiscountShown = optionalLines.some((line) => !line.priceOnRequest) || Number(terms.optionalDiscountPct) > 0
  const vatOn = Number(terms.vatPct) > 0
  const trialOn = Number(terms.trialDays) > 0

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        {lines.length === 0 && <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>}
        {BLOCK_KEYS.map(renderBlock)}
        {optionalLines.length > 0 && (
          <section aria-label={t("optionalTitle")} className="rounded-xl border border-dashed border-muted-foreground/50 bg-card p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="text-base font-semibold">{t("optionalTitle")}</h2>
              <p className="whitespace-nowrap text-sm text-muted-foreground">{to("notInTotal")}</p>
            </div>
            <ul>{optionalLines.map(renderLine)}</ul>
            {optionalDiscountShown && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4" data-testid="optional-block-discount">
                <span className="text-sm text-muted-foreground">{t("blockDiscount")}</span>
                {percentDiscount(terms.optionalDiscountPct, (value) => patchTerms({ optionalDiscountPct: value }))}
                {blocks.optionalDiscountPct > 0 && <span className="ml-auto text-sm text-muted-foreground">{t("optionalDiscountNote")}</span>}
              </div>
            )}
          </section>
        )}

        {!disabled && (
          <div className="rounded-xl border border-dashed border-border p-4">
            <Label>{t("addTitle")}</Label>
            <div className="flex flex-wrap gap-2">
              <ProductCombobox
                className="min-w-0 flex-1 basis-64"
                value={draftName}
                placeholder={t("addPlaceholder")}
                onNameChange={setDraftName}
                onSelect={addFromCatalog}
              />
              <Button type="button" variant="outline" disabled={!draftName.trim()} onClick={addCustom}>
                <Plus className="h-4 w-4" aria-hidden="true" /> {t("addCustom")}
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">{t("addHint")}</p>
          </div>
        )}
      </div>

      {/* The totals stay in sight while the lines scroll (owner 2026-12-05). */}
      <aside className="space-y-4 lg:sticky lg:top-4" aria-label={t("totalsTitle")}>
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("totalsTitle")}</p>
          <dl className="mt-3 space-y-2 text-sm">
            {BLOCK_KEYS.filter((key) => blocks[key].lineCount > 0).map((key) => (
              <div key={key} className="flex items-baseline justify-between gap-3">
                <dt>{to(`block.${key}` as never)}</dt>
                <dd className="whitespace-nowrap font-semibold tabular-nums">{money(blocks[key].total)}</dd>
              </div>
            ))}
            {BLOCK_KEYS.every((key) => blocks[key].lineCount === 0) && <p className="text-muted-foreground">{t("totalsEmpty")}</p>}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{vatOn ? t("withVat", { pct: plain(Number(terms.vatPct)) }) : t("withoutVat")}</p>

          {blocks.hasRecurring && (
            <div className="mt-4 border-t border-border pt-4">
              <p className="mb-2 text-sm font-medium">{t("termTitle")}</p>
              <div className="flex flex-wrap gap-2">
                {TERM_CHOICES.map((months) => (
                  <Button key={months} type="button" size="sm" variant={terms.termMonths === months ? "selected" : "outline"} disabled={disabled} onClick={() => patchTerms({ termMonths: months })}>
                    {t("termMonths", { months })}
                  </Button>
                ))}
                <Button type="button" size="sm" variant={terms.termMonths === null ? "selected" : "outline"} disabled={disabled} onClick={() => patchTerms({ termMonths: null })}>{t("termNone")}</Button>
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-3">
                <p className="text-sm text-muted-foreground">{terms.termMonths ? t("forMonths", { months: terms.termMonths }) : t("forFirstYear")}</p>
                <p className="whitespace-nowrap text-xl font-bold tabular-nums">{money(blocks.contractValue)}</p>
              </div>
            </div>
          )}

          <div className="mt-4 space-y-3 border-t border-border pt-4">
            <div className="flex items-start gap-2">
              <input type="checkbox" id="quote-vat" className="mt-1 rounded" checked={vatOn} disabled={disabled} onChange={(e) => patchTerms({ vatPct: e.target.checked ? String(DEFAULT_VAT_PCT) : "" })} />
              <Label htmlFor="quote-vat" className="font-normal">{t("vatToggle", { pct: vatOn ? plain(Number(terms.vatPct)) : DEFAULT_VAT_PCT })}</Label>
            </div>
            {blocks.hasRecurring && (
              <div className="flex flex-wrap items-center gap-2">
                <input type="checkbox" id="quote-trial" className="rounded" checked={trialOn} disabled={disabled} onChange={(e) => patchTerms({ trialDays: e.target.checked ? String(DEFAULT_TRIAL_DAYS) : "" })} />
                <Label htmlFor="quote-trial" className="font-normal">{t("trialToggle")}</Label>
                {trialOn && (
                  <>
                    <Input type="text" inputMode="numeric" aria-label={t("trialDays")} className="h-8 w-16 text-center" value={terms.trialDays} disabled={disabled} onChange={(e) => patchTerms({ trialDays: e.target.value.replace(/[^0-9]/g, "").slice(0, 3) })} />
                    <span className="text-sm text-muted-foreground">{t("trialDaysUnit")}</span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          {accepted ? (
            <div data-testid="quote-accepted-contract">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("crmTitleDone")}</p>
              {accepted.contract ? (
                <>
                  <div className="mt-3 flex items-baseline justify-between gap-3">
                    <p className="text-sm">{t("crmContractDone", { number: accepted.contract.contractNumber })}</p>
                    <p className="whitespace-nowrap text-sm font-semibold tabular-nums">{money(blocks.contractValue)}</p>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">{blocks.month.lineCount === 0 ? t("crmProtocolDone") : t("crmProtocolMonthlyDone")}</p>
                  <Button asChild size="sm" className="mt-3 w-full">
                    <Link href={`/contracts/${accepted.contract.id}`}>{t("crmOpenContract")}</Link>
                  </Button>
                </>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">{t("crmContractGone")}</p>
              )}
            </div>
          ) : (
            <>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("crmTitle")}</p>
              <div className="mt-3 flex items-baseline justify-between gap-3">
                <p className="text-sm">{t("crmContract")}</p>
                <p className="whitespace-nowrap text-sm font-semibold tabular-nums">{money(blocks.contractValue)}</p>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {!blocks.hasRecurring ? t("crmNoteOnce") : terms.termMonths ? t("crmNoteTerm", { months: terms.termMonths }) : t("crmNoteNoTerm")}
              </p>
              <p className="mt-2 text-xs text-muted-foreground" data-testid="quote-crm-protocol-note">
                {blocks.month.lineCount === 0
                  ? t("crmProtocol")
                  : trialOn
                    ? t("crmProtocolMonthlyTrial", { days: terms.trialDays })
                    : t("crmProtocolMonthly")}
              </p>
            </>
          )}
          {children}
        </div>
      </aside>
    </div>
  )
}

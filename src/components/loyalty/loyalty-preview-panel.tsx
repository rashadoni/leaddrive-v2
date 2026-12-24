"use client"

/**
 * D8 Loyalty Builder — live PREVIEW panel (Slice 2 step 3a).
 *
 * The interactive centerpiece: shows the admin EXACTLY what members earn /
 * which promo applies, computed through the same pure helpers production uses
 * (via src/lib/loyalty/preview.ts). Three tools:
 *   1. Points calculator — order amount + event → points at every tier.
 *   2. Tier ladder — the configured tiers + their multipliers.
 *   3. Promo tester — what-if a promo code against an order.
 *
 * Pure presentational + client compute; takes the already-loaded rules / tiers
 * / promos as props (the builder page owns the fetch).
 */
import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Calculator, TicketPercent } from "lucide-react"
import { IconTile } from "@/components/loyalty/guided/guided"
import { MotionCard } from "@/components/ui/motion"
import {
  earnPreview,
  promoPreview,
  type PreviewEarnRule,
  type PreviewTier,
  type PreviewPromoCode,
} from "@/lib/loyalty/preview"
import { EARN_RULE_TRIGGERS, type EarnRuleTrigger } from "@/lib/loyalty/limits"
import { tierColor } from "@/lib/loyalty/tier-colors"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { defaultCurrencyCode, getCurrencySymbol } from "@/lib/currency"

const AMOUNT_PRESETS = [10, 50, 250]

interface Props {
  rules: PreviewEarnRule[]
  tiers: PreviewTier[]
  promos: PreviewPromoCode[]
  /** Display + promo currency (org primary). */
  currency?: string
}

export function LoyaltyPreviewPanel({ rules, tiers, promos, currency = defaultCurrencyCode() }: Props) {
  const t = useTranslations("slice2.loyaltyBuilder")
  const locale = useLocale()
  const tt = useTranslations("slice2.loyaltyEarnRules.triggers")

  const [amount, setAmount] = useState(50)
  const [trigger, setTrigger] = useState<EarnRuleTrigger>("purchase")
  const [promoId, setPromoId] = useState<string>(promos[0]?.id ?? "")
  const [subtotal, setSubtotal] = useState(100)

  const earnRows = useMemo(
    () => earnPreview(rules, tiers, { trigger, orderAmount: amount, currency }),
    [rules, tiers, trigger, amount, currency],
  )

  const selectedPromo = promos.find((p) => p.id === promoId) ?? null
  const promoResult = useMemo(
    () =>
      selectedPromo
        ? promoPreview(selectedPromo, { subtotal, currency: selectedPromo.currency ?? currency })
        : null,
    [selectedPromo, subtotal, currency],
  )

  return (
    <div className="space-y-4">
      {/* ── Points calculator ───────────────────────────── */}
      <MotionCard className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="mb-4 flex items-start gap-3.5">
          <IconTile icon={Calculator} tint="amber" />
          <div className="min-w-0"><h3 className="text-base font-semibold leading-snug">{t("calcTitle")}</h3><p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t("calcHint")}</p></div>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t("orderAmount")}</span>
            <input
              type="number" min={0} value={amount}
              onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
              className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t("event")}</span>
            <select
              value={trigger}
              onChange={(e) => setTrigger(e.target.value as EarnRuleTrigger)}
              className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm"
            >
              {EARN_RULE_TRIGGERS.map((tr) => (
                <option key={tr} value={tr}>{tt(tr)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="mb-3 flex gap-1">
          {AMOUNT_PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => setAmount(p)}
              className={`rounded-md border px-2 py-0.5 text-xs transition ${
                amount === p ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {p} {getCurrencySymbol(currency)}
            </button>
          ))}
        </div>

        <div className="overflow-hidden rounded-md border">
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("colTier")}</span>
            <span className="text-right">{t("colMultiplier")}</span>
            <span className="text-right">{t("colPoints")}</span>
          </div>
          {earnRows.map((r) => (
            <div key={r.tierCode ?? "__base"} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 border-t px-3 py-1.5 text-sm">
              <span className="flex items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${tierColor(r.tierCode)}`}>
                  {r.tierName || r.tierCode || t("noTierLabel")}
                </span>
              </span>
              <span className="text-right tabular-nums text-muted-foreground">×{loyaltyNumber(r.multiplier, locale)}</span>
              <span className="text-right font-semibold tabular-nums">
                {r.award > 0 ? `+${loyaltyNumber(r.award, locale)}` : "—"}
              </span>
            </div>
          ))}
          {earnRows.every((r) => r.award === 0) && (
            <div className="border-t px-3 py-2 text-xs text-muted-foreground">{t("noRule")}</div>
          )}
        </div>
      </MotionCard>

      {/* ── Promo tester ────────────────────────────────── */}
      <MotionCard className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="mb-4 flex items-center gap-3.5"><IconTile icon={TicketPercent} tint="rose" /><h3 className="text-base font-semibold leading-snug">{t("promoTesterTitle")}</h3></div>
        {promos.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("noPromos")}</p>
        ) : (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-sm font-medium">{t("promoCode")}</span>
                <select
                  value={promoId}
                  onChange={(e) => setPromoId(e.target.value)}
                  className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {promos.map((p) => (
                    <option key={p.id} value={p.id}>{p.code}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium">{t("subtotal")}</span>
                <input
                  type="number" min={0} value={subtotal}
                  onChange={(e) => setSubtotal(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm"
                />
              </label>
            </div>
            {promoResult && (
              promoResult.ok ? (
                <div className="rounded-md border border-green-600/30 bg-green-600/10 px-3 py-2 text-sm">
                  <span className="font-semibold text-green-700 dark:text-green-400">
                    −{loyaltyNumber(promoResult.amount ?? 0, locale)} {getCurrencySymbol(selectedPromo?.currency ?? currency)}
                  </span>{" "}
                  <span className="text-muted-foreground">{t("applies")}</span>
                  {promoResult.capped && <span className="text-muted-foreground"> {t("cappedNote")}</span>}
                </div>
              ) : (
                <div className="rounded-md border border-amber-600/30 bg-amber-600/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
                  {t(`reason.${promoResult.reason}` as never)}
                </div>
              )
            )}
          </>
        )}
      </MotionCard>
    </div>
  )
}

"use client"

/**
 * D8 Loyalty Builder — quick-start template wizard (Slice 2 step 3a-ii).
 *
 * One-click apply of ready-made earn-rule templates so a tenant goes empty →
 * working program. Consumes the step-2 templates API. Closes the two step-2
 * declared tails:
 *   1. ICON-MAP — maps each template's `icon` string to a lucide component.
 *   2. seedTiers WIRING — when a template's seedTiers hint is set AND the org
 *      has no tiers yet, it also seeds the default ladder via the existing
 *      POST /api/v1/loyalty-tiers?seedDefaults=true before creating the rule.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Coins, Gift, Cake, Users, Sparkles, Check, Loader2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { IconTile } from "@/components/loyalty/guided/guided"

// icon-map (closes step-2 tail #1) — template.icon string → lucide component.
const ICON_MAP: Record<string, LucideIcon> = { Coins, Gift, Cake, Users }
const iconFor = (name: string): LucideIcon => ICON_MAP[name] ?? Sparkles

interface TemplateRow {
  id: string
  nameKey: string
  descriptionKey: string
  icon: string
  seedTiers?: boolean
  isApplied: boolean
}

interface Props {
  /** Current tier count — drives whether seedTiers also seeds the ladder. */
  tiersCount: number
  /** Called after a successful apply so the builder re-fetches + the preview lights up. */
  onApplied: () => void
}

export function QuickStartWizard({ tiersCount, onApplied }: Props) {
  const t = useTranslations("slice2.loyaltyBuilder.quickStart")
  const ti = useTranslations("loyaltyTemplates")

  const [templates, setTemplates] = useState<TemplateRow[] | null>(null)
  const [applying, setApplying] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function loadTemplates() {
    try {
      const j = await fetch("/api/v1/loyalty-templates").then((r) => r.json())
      setTemplates(j.data ?? [])
    } catch {
      setTemplates([])
    }
  }

  useEffect(() => {
    loadTemplates()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function apply(tpl: TemplateRow) {
    if (applying) return
    setApplying(tpl.id)
    setError(null)
    try {
      // seedTiers WIRING (closes step-2 tail #2): seed the ladder FIRST (so the
      // multiplier exists for the new rule) when the template asks for it and
      // the tenant has no tiers yet. Idempotent server-side (no-op if tiers exist).
      if (tpl.seedTiers && tiersCount === 0) {
        await fetch("/api/v1/loyalty-tiers?seedDefaults=true", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      }
      const r = await fetch("/api/v1/loyalty-templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ templateId: tpl.id }),
      })
      // 409 already_applied is a benign no-op (treat as success).
      if (!r.ok && r.status !== 409) throw new Error("apply failed")
      await loadTemplates()
      onApplied()
    } catch {
      setError(t("applyFailed"))
    } finally {
      setApplying(null)
    }
  }

  if (!templates || templates.length === 0) return null

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-6" data-testid="quick-start">
      <h2 className="text-xl font-bold tracking-tight">{t("title")}</h2>
      <p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">{t("subtitle")}</p>
      {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {templates.map((tpl) => {
          const busy = applying === tpl.id
          return (
            <li key={tpl.id} className="flex flex-col items-start gap-3 rounded-xl bg-muted/50 p-4">
              <div className="flex items-start gap-3.5">
                <IconTile icon={iconFor(tpl.icon)} tint={tpl.isApplied ? "green" : "orange"} />
                <div className="min-w-0 self-center"><p className="font-semibold leading-snug">{ti(tpl.nameKey)}</p><p className="mt-0.5 text-sm leading-5 text-muted-foreground">{ti(tpl.descriptionKey)}</p></div>
              </div>
              {tpl.seedTiers && tiersCount === 0 && <p className="text-sm leading-5 text-muted-foreground">{t("seedTiersNote")}</p>}
              {tpl.isApplied
                ? <span className="mt-auto inline-flex h-8 items-center gap-1.5 text-sm font-medium text-emerald-800 dark:text-emerald-300"><Check className="h-4 w-4" aria-hidden /> {t("applied")}</span>
                : <Button type="button" size="sm" variant="outline" className="mt-auto" onClick={() => void apply(tpl)} aria-disabled={busy}>{busy && <Loader2 className="animate-spin" />}{busy ? t("applying") : t("apply")}</Button>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

"use client"

/**
 * D8 Loyalty Builder — unified, preview-driven setup screen (Slice 2 step 3a).
 *
 * Consolidates the loyalty program into one place: a live PREVIEW panel (what
 * members earn / which promo applies, computed via the real helpers) beside
 * the management entry points. Step 3a ships the preview + manage links + a
 * first-run hint; step 3b embeds the Tiers/Earning/Promos CRUD as sections and
 * step 3a-ii adds the quick-start template wizard. The 4 existing pages stay
 * fully routable (UI-protection) — this screen does not remove them.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { seedLanguage, shownTier } from "@/lib/loyalty/seed-texts"
import { AlertCircle, ArrowRight, Check, Coins, Crown, Gift, LayoutDashboard, Loader2, Settings2, ShoppingCart, Smartphone, Sparkles, TicketPercent, UserPlus, Users, Zap, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"
import { SettingCard } from "@/components/loyalty/guided/setting-card"
import { MotionPage } from "@/components/ui/motion"
import { HelpButton } from "@/components/help/help-button"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { LoyaltyPreviewPanel } from "@/components/loyalty/loyalty-preview-panel"
import { QuickStartWizard } from "@/components/loyalty/quick-start-wizard"
import { LoyaltyWhatsAppCard } from "@/components/loyalty/loyalty-whatsapp-card"
import { LoyaltyGuardCard } from "@/components/loyalty/loyalty-guard-card"
import { LoyaltyJoinCard } from "@/components/loyalty/loyalty-join-card"
import { TillRateCard } from "@/components/loyalty/till-rate-card"
import { TiersSection } from "@/app/(dashboard)/loyalty/builder/_sections/tiers-section"
import { EarnRulesSection } from "@/app/(dashboard)/loyalty/builder/_sections/earn-rules-section"
import { PromosSection } from "@/app/(dashboard)/loyalty/builder/_sections/promos-section"
import { MembersSection } from "@/app/(dashboard)/loyalty/builder/_sections/members-section"
import { RewardsSection } from "@/app/(dashboard)/loyalty/builder/_sections/rewards-section"
import type { PreviewEarnRule, PreviewTier, PreviewPromoCode } from "@/lib/loyalty/preview"
import { computeLaunchReadiness, type LaunchStepKey, type LoyaltyOverviewLike } from "@/lib/loyalty/ux"

interface LoadState {
  rules: PreviewEarnRule[]
  tiers: PreviewTier[]
  promos: PreviewPromoCode[]
  rewards: unknown[]
  overview: LoyaltyOverviewLike | null
}

const TABS = ["overview", "tiers", "earning", "promos", "rewards", "members"] as const
type BuilderTab = (typeof TABS)[number]

/** Every part of the program under one picture and one colour, here as on its own page. */
const TAB_LOOK: Record<BuilderTab, { icon: LucideIcon; tint: Tint; label: string }> = {
  overview: { icon: LayoutDashboard, tint: "stone", label: "tabOverview" },
  tiers: { icon: Crown, tint: "orange", label: "manageTiers" },
  earning: { icon: Coins, tint: "amber", label: "manageEarning" },
  promos: { icon: TicketPercent, tint: "rose", label: "managePromos" },
  rewards: { icon: Gift, tint: "orange", label: "tabRewards" },
  members: { icon: Users, tint: "teal", label: "tabMembers" },
}
const STEP_LOOK: Record<LaunchStepKey, { icon: LucideIcon; tint: Tint }> = {
  tiers: { icon: Crown, tint: "orange" },
  earning: { icon: Coins, tint: "amber" },
  rewards: { icon: Gift, tint: "orange" },
  portal: { icon: Smartphone, tint: "teal" },
  autoEarn: { icon: Zap, tint: "amber" },
  pos: { icon: ShoppingCart, tint: "green" },
  members: { icon: UserPlus, tint: "teal" },
}

export default function LoyaltyBuilderPage() {
  const t = useTranslations("slice2.loyaltyBuilder")
  const tc = useTranslations("slice2.common")
  const locale = useLocale()
  useAutoTour("loyaltyBuilder")

  const [state, setState] = useState<LoadState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<BuilderTab>("overview")
  // member-portal flag (loyalty_portal); null = still loading. The toggle below
  // flips it via /api/v1/loyalty-settings.
  const [memberPortal, setMemberPortal] = useState<boolean | null>(null)
  // auto-earn master switch (settings.loyaltyAutoEarn); null = loading. When on,
  // a full invoice payment auto-awards points via the matching purchase rule.
  const [autoEarn, setAutoEarn] = useState<boolean | null>(null)
  // Readiness-only tenant decision: launch without invoice auto-earn for now.
  const [autoEarnSkipped, setAutoEarnSkipped] = useState(false)

  // load() is reusable: the quick-start wizard calls it after applying a
  // template so the preview lights up immediately.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const [tiersR, rulesR, promosR, rewardsR, overviewR] = await Promise.all([
        fetch("/api/v1/loyalty-tiers").then((r) => r.json()),
        fetch("/api/v1/loyalty-earn-rules").then((r) => r.json()),
        fetch("/api/v1/promo-codes").then((r) => r.json()),
        fetch("/api/v1/loyalty-rewards").then((r) => r.json()).catch(() => ({ rewards: [] })),
        fetch("/api/v1/loyalty-overview").then((r) => r.json()).catch(() => null),
      ])
      // An answer to an older question does not overwrite a newer one.
      if (read !== reads.current) return
      setError(null)
      setState({
        tiers: tiersR.tiers ?? [],
        rules: rulesR.rules ?? [],
        promos: promosR.codes ?? [],
        rewards: rewardsR.rewards ?? [],
        overview: overviewR,
      })
    } catch {
      if (read === reads.current) setError(tc("errorFetchFailed"))
    } finally {
      // Only the newest read ends the wait: an older one has put nothing on the page to draw.
      if (read === reads.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Read again on every return to the overview: the other tabs save on their own, and a reward added there left the
  // launch list saying «Edilməlidir» until the page was reloaded (owner, 2026-12-14).
  useEffect(() => {
    if (tab === "overview") void load()
  }, [load, tab])

  useEffect(() => {
    fetch("/api/v1/loyalty-settings")
      .then((r) => r.json())
      .then((j) => {
        setMemberPortal(!!j?.memberPortalEnabled)
        setAutoEarn(!!j?.autoEarnEnabled)
        setAutoEarnSkipped(!j?.autoEarnEnabled && !!j?.autoEarnSkipped)
      })
      .catch(() => {
        setMemberPortal(false)
        setAutoEarn(false)
        setAutoEarnSkipped(false)
      })
  }, [])

  async function toggleMemberPortal(next: boolean) {
    setMemberPortal(next) // optimistic
    try {
      const r = await fetch("/api/v1/loyalty-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberPortalEnabled: next }),
      })
      if (!r.ok) setMemberPortal(!next) // revert on failure
    } catch {
      setMemberPortal(!next)
    }
  }

  async function toggleAutoEarn(next: boolean) {
    const prevAutoEarn = autoEarn
    const prevSkipped = autoEarnSkipped
    setAutoEarn(next) // optimistic
    if (next) setAutoEarnSkipped(false)
    try {
      const r = await fetch("/api/v1/loyalty-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autoEarnEnabled: next, ...(next ? { autoEarnSkipped: false } : {}) }),
      })
      if (!r.ok) {
        setAutoEarn(prevAutoEarn)
        setAutoEarnSkipped(prevSkipped)
      }
    } catch {
      setAutoEarn(prevAutoEarn)
      setAutoEarnSkipped(prevSkipped)
    }
  }

  async function setAutoEarnSkip(next: boolean) {
    const prevSkipped = autoEarnSkipped
    setAutoEarnSkipped(next)
    try {
      const r = await fetch("/api/v1/loyalty-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autoEarnSkipped: next }),
      })
      if (!r.ok) setAutoEarnSkipped(prevSkipped)
    } catch {
      setAutoEarnSkipped(prevSkipped)
    }
  }

  const isEmpty = !!state && state.tiers.length === 0 && state.rules.length === 0
  const readiness = state
    ? computeLaunchReadiness({
        tiersCount: state.tiers.length,
        earnRulesCount: state.rules.length,
        rewardsCount: state.rewards.length,
        settings: {
          memberPortalEnabled: memberPortal === true,
          autoEarnEnabled: autoEarn === true,
          autoEarnSkipped,
        },
        overview: state.overview,
      })
    : null

  function goToStep(step: LaunchStepKey | null) {
    if (!step) return
    if (step === "tiers") setTab("tiers")
    if (step === "earning") setTab("earning")
    if (step === "rewards") setTab("rewards")
    if (step === "members") setTab("members")
    if (step === "portal") document.querySelector('[data-tour-id="lb-portal-toggle"]')?.scrollIntoView({ behavior: "smooth", block: "center" })
    if (step === "autoEarn") document.querySelector('[data-tour-id="lb-auto-earn-toggle"]')?.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  const counts: Partial<Record<BuilderTab, number>> = state ? { tiers: state.tiers.length, earning: state.rules.length, promos: state.promos.length, rewards: state.rewards.length, members: state.overview?.totalAccounts } : {}

  return (
    <MotionPage>
      <div className="mx-auto max-w-7xl">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-4">
            <IconTile icon={Sparkles} tint="orange" size="lg" />
            <div className="min-w-0">
              <h1 className="text-3xl font-bold leading-tight tracking-tight">{t("title")}</h1>
              <p className="mt-1 max-w-prose text-[15px] leading-6 text-muted-foreground">{t("subtitle")}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2"><TourReplayButton tourId="loyaltyBuilder" /><HelpButton slug="loyalty-builder" variant="label" /></div>
        </header>

        {/* The parts of the program, each with what it holds now. */}
        <div role="tablist" aria-label={t("title")} className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" data-tour-id="lb-tabs">
          {TABS.map((x) => {
            const look = TAB_LOOK[x]
            return (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} data-testid={`builder-tab-${x}`}
                className={`flex min-w-0 items-center gap-3 rounded-2xl border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${tab === x ? "border-primary bg-orange-50 dark:bg-orange-950/30" : "border-border bg-card hover:border-primary/50"}`}>
                <IconTile icon={look.icon} tint={look.tint} className="max-sm:h-9 max-sm:w-9" />
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold leading-snug">{t(look.label)}</span>{counts[x] !== undefined && <span className="block text-sm tabular-nums text-muted-foreground">{loyaltyNumber(counts[x]!, locale)}</span>}</span>
              </button>
            )
          })}
        </div>

        {tab === "tiers" ? (
          <TiersSection embedded />
        ) : tab === "earning" ? (
          <EarnRulesSection embedded />
        ) : tab === "promos" ? (
          <PromosSection embedded />
        ) : tab === "rewards" ? (
          <RewardsSection embedded />
        ) : tab === "members" ? (
          <MembersSection />
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> {tc("loading")}
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
            <AlertCircle className="h-4 w-4" /> {error}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)]">
              <div className="min-w-0 space-y-5">
                {readiness && (
                  <section className="rounded-2xl border border-border bg-card p-4 sm:p-6" data-tour-id="lb-launch-checklist" data-testid="builder-launch">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0"><h2 className="text-xl font-bold tracking-tight">{isEmpty ? t("emptyTitle") : t("launchChecklistTitle")}</h2><p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">{isEmpty ? t("emptyHint") : t("launchChecklistHint")}</p></div>
                      <span className="rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium">{t(`launchStatus.${readiness.status}`)}</span>
                    </div>
                    <div className="mt-4 flex items-center gap-3">
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${t("launchProgress")}: ${readiness.score}%`}><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${readiness.score}%` }} /></div>
                      <b className="text-sm font-semibold tabular-nums">{readiness.score}%</b>
                    </div>
                    <ol className="mt-4 divide-y divide-border">
                      {readiness.steps.map((step) => {
                        const look = STEP_LOOK[step.key]
                        const next = readiness.nextStep === step.key
                        const go = next ? <>{t("continueSetup")} <ArrowRight /></> : t("launchOpen")
                        return (
                          <li key={step.key} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3" data-testid={`launch-${step.key}`}>
                            <span className="flex min-w-52 flex-1 items-center gap-3.5">
                              <span className="relative"><IconTile icon={look.icon} tint={step.complete || next ? look.tint : "stone"} />{step.complete && <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-emerald-600 text-white ring-2 ring-card"><Check className="h-3 w-3" strokeWidth={3.5} aria-hidden /></span>}</span>
                              <span className="min-w-0"><span className={`block leading-snug ${next ? "font-semibold" : "font-medium"}`}>{t(`launchStep_${step.key}`)}</span><span className="block text-sm text-muted-foreground">{step.skipped ? t("launchSkipped") : step.complete ? t("launchDone") : t("launchTodo")}</span></span>
                            </span>
                            {step.key === "pos"
                              ? <Button asChild variant={next ? "default" : "outline"} size={next ? "default" : "sm"}><Link href="/loyalty/pos">{go}</Link></Button>
                              : <Button type="button" variant={next ? "default" : "outline"} size={next ? "default" : "sm"} onClick={() => goToStep(step.key)}>{go}</Button>}
                          </li>
                        )
                      })}
                    </ol>
                  </section>
                )}
                <div data-tour-id="lb-quickstart">
                  <QuickStartWizard tiersCount={state!.tiers.length} onApplied={load} />
                </div>
              </div>
              <div className="min-w-0" data-tour-id="lb-preview">
                <LoyaltyPreviewPanel
                  rules={state!.rules}
                  tiers={state!.tiers.map((tier) => ({ ...tier, ...shownTier({ ...tier, name: tier.name ?? tier.code }, seedLanguage(locale)) }))}
                  promos={state!.promos}
                />
              </div>
            </div>

            <section className="mt-9" data-testid="builder-settings">
              <div className="mb-4 flex items-start gap-3.5"><IconTile icon={Settings2} tint="stone" /><div className="min-w-0"><h2 className="text-xl font-bold tracking-tight">{t("settingsTitle")}</h2><p className="mt-0.5 max-w-prose text-sm leading-6 text-muted-foreground">{t("liveSafetyTitle")}.</p></div></div>
              {/* Two columns that each keep their own order: a card that grows does not push its neighbour. */}
              <div className="grid items-start gap-5 lg:grid-cols-2">
                <div className="grid min-w-0 gap-5">
                  {/* the customer makes their own card at the company's join link (2026-12-06) — settings.loyaltyJoin */}
                  <LoyaltyJoinCard />
                  {/* the member's messages about points in WhatsApp (2026-12-04) — settings.loyaltyWhatsApp */}
                  <LoyaltyWhatsAppCard />
                </div>
                <div className="grid min-w-0 gap-5">
                  {/* «1 балл = 0,01 ₼» — paying part of a purchase with points at the till (2026-12-07) — settings.loyaltyTill */}
                  <TillRateCard />
                  {/* what keeps a card from being abused (2026-12-06) — settings.loyaltyGuard */}
                  <LoyaltyGuardCard />
                  {/* flips loyalty_portal so the loyalty tab and page appear in the customer portal */}
                  <SettingCard icon={Smartphone} tint="teal" title={t("memberPortalTitle")} text={t("memberPortalHint")} tourId="lb-portal-toggle" testId="builder-portal" toggle={{ on: Boolean(memberPortal), label: t("memberPortalTitle"), locked: memberPortal === null, onToggle: () => void toggleMemberPortal(!memberPortal) }} />
                  {/* settings.loyaltyAutoEarn: a fully paid invoice gives points by the active purchase rule */}
                  <SettingCard icon={Zap} tint="amber" title={t("autoEarnTitle")} text={t("autoEarnHint")} tourId="lb-auto-earn-toggle" testId="builder-auto-earn"
                    badge={autoEarnSkipped && !autoEarn ? <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{t("autoEarnSkippedBadge")}</span> : undefined}
                    toggle={{ on: Boolean(autoEarn), label: t("autoEarnTitle"), locked: autoEarn === null, onToggle: () => void toggleAutoEarn(!autoEarn) }}>
                    {autoEarnSkipped && !autoEarn && <p className="mt-2 text-sm leading-6 text-amber-800 dark:text-amber-200">{t("autoEarnSkippedHint")}</p>}
                    {!autoEarn && <Button type="button" size="sm" variant="outline" className="mt-3" aria-disabled={autoEarn === null} onClick={() => { if (autoEarn !== null) void setAutoEarnSkip(!autoEarnSkipped) }}>{autoEarnSkipped ? t("autoEarnClearSkip") : t("autoEarnSkipAction")}</Button>}
                  </SettingCard>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </MotionPage>
  )
}

"use client"

/**
 * The loyalty dashboard (owner 2026-12-06, mockup «Панель лояльности» —
 * «Давай»: «я смотрю на панель, ничего не понимаю»).
 *
 * First tab — «Как идёт программа» (components/loyalty/program-panel.tsx):
 * who came, who came back, sales on cards, rewards, what to do now and what
 * deserves a look. Second tab — «Баллы подробно» (points-detail.tsx): the
 * former dashboard, tiers and points. Third — «Операции кассы» (2026-12-07,
 * mockup «Касса делает всё»): purchases, cancelled ones and rewards handed over
 * at the till, who and when (till-operations.tsx).
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Award } from "lucide-react"
import { MotionPage } from "@/components/ui/motion"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { DidYouKnow } from "@/components/did-you-know"
import { ProgramPanel } from "@/components/loyalty/program-panel"
import { LoyaltyPointsDetail } from "@/components/loyalty/points-detail"
import { TillOperations } from "@/components/loyalty/till-operations"

type Tab = "overview" | "detail" | "operations"

export default function LoyaltyDashboardPage() {
  const t = useTranslations("slice2.loyaltyOverview")
  const tp = useTranslations("slice2.loyaltyPanel")
  const [tab, setTab] = useState<Tab>("overview")
  useAutoTour("loyalty")

  return (
    <MotionPage className="p-4 sm:p-6">
      <div className="mx-auto max-w-7xl">
        <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-3xl font-bold">
              <Award className="h-8 w-8 text-primary" />
              {t("title")}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <TourReplayButton tourId="loyalty" />
            <HelpButton slug="loyalty-dashboard" variant="label" />
          </div>
        </header>

        <DidYouKnow page="loyalty" className="mb-4" />

        <div role="tablist" aria-label={t("title")} className="mb-4 flex gap-1 border-b border-border">
          {(["overview", "detail", "operations"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              data-testid={`loyalty-tab-${key}`}
              onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {key === "overview" ? tp("tabOverview") : key === "detail" ? tp("tabDetail") : tp("tabOperations")}
            </button>
          ))}
        </div>

        {tab === "overview" ? <ProgramPanel /> : tab === "detail" ? <LoyaltyPointsDetail /> : <TillOperations />}
      </div>
    </MotionPage>
  )
}

"use client"

/**
 * «Söhbət analitikası» (owner 2026-12-20, docs/module-plans/conversation-analytics.md, step 1).
 *
 * The page opens on the queue of calls that need a supervisor — which call, what was noticed and the words
 * that were said (src/components/call-quality/quality-board.tsx). «Bütün zənglər» keeps what the page showed
 * before: every analysed call with its summary, topics and what was promised.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Brain } from "lucide-react"
import { MotionPage } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { QualityBoard } from "@/components/call-quality/quality-board"
import { AllCalls } from "@/components/call-quality/all-calls"

type View = "attention" | "calls"

export default function ConversationInsightsPage() {
  const t = useTranslations("slice2.conversationInsights")
  const tq = useTranslations("slice2.callQuality")
  const tc = useTranslations("slice2.common")
  const [days, setDays] = useState(7)
  const [view, setView] = useState<View>("attention")
  const periods = [
    { key: 1, label: tc("today") },
    { key: 7, label: tc("last7d") },
    { key: 30, label: tc("last30d") },
    { key: 90, label: tc("last90d") },
  ]

  return (
    <MotionPage className="p-6">
      <div className="max-w-7xl mx-auto">
        <header className="mb-5 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-bold flex items-center gap-2">
              <Brain className="w-8 h-8 text-primary" />
              {t("title")}
              <HelpButton slug="voip-insights" variant="label" />
            </h1>
            <p className="text-muted-foreground mt-2 max-w-2xl">{t("subtitle")}</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {periods.map((period) => (
              <Button key={period.key} size="sm" variant={days === period.key ? "selected" : "outline"} data-crm-filter="" aria-pressed={days === period.key} onClick={() => setDays(period.key)}>
                {period.label}
              </Button>
            ))}
          </div>
        </header>

        <div className="flex gap-1 border-b border-border mb-5" role="tablist">
          {(["attention", "calls"] as const).map((tab) => (
            <button
              key={tab}
              role="tab"
              aria-selected={view === tab}
              data-crm-tab=""
              onClick={() => setView(tab)}
              className={`px-4 py-2 text-sm -mb-px border-b-2 ${view === tab ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {tab === "attention" ? tq("tabAttention") : tq("tabCalls")}
            </button>
          ))}
        </div>

        {view === "attention" ? <QualityBoard days={days} /> : <AllCalls days={days} />}
      </div>
    </MotionPage>
  )
}

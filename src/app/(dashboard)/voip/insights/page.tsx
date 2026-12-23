"use client"

/**
 * «Söhbət analitikası» (owner 2026-12-20, docs/module-plans/conversation-analytics.md, steps 1 and 2).
 *
 * The page opens on the queue of calls that need a supervisor — which call, what was noticed and the words
 * that were said (src/components/call-quality/quality-board.tsx). «Operatorlar» puts every operator next to
 * the team (people-board.tsx); «Bütün zənglər» keeps what the page showed before: every analysed call with its
 * summary, topics and what was promised; «Keyfiyyət siyahısı» is the company's own questions
 * (checklist-settings.tsx); «Həftəlik hesabat» is the Monday letter to the people who lead (weekly-report.tsx) — it holds
 * everybody's marks, so only a manager or an administrator has the tab.
 *
 * The period, the tab and the part of the queue live in the address (owner the same day, «Доделать четыре
 * правки»): a supervisor who opens a call and comes back finds the queue as they left it, not «Baxılmalı»
 * and seven days again.
 */
import { useCallback, useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Brain, Presentation } from "lucide-react"
import { MotionPage } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { QualityBoard } from "@/components/call-quality/quality-board"
import { AllCalls } from "@/components/call-quality/all-calls"
import { PeopleBoard } from "@/components/call-quality/people-board"
import { ChecklistSettings } from "@/components/call-quality/checklist-settings"
import { WeeklyReport } from "@/components/call-quality/weekly-report"
import { NewMark } from "@/components/record-actions/record-actions"
import { useNewMark } from "@/components/record-actions/use-new-mark"
import { isManagerOrAbove } from "@/lib/constants"
import { INSIGHTS_VIEWS, choiceFromParams, rememberChoice, type InsightsChoice, type InsightsView } from "@/components/call-quality/queue-walk"

const TAB_KEYS: Record<InsightsView, string> = { attention: "tabAttention", people: "tabPeople", calls: "tabCalls", checklist: "tabChecklist", report: "report.tab" }

export default function ConversationInsightsPage() {
  const t = useTranslations("slice2.conversationInsights")
  const tq = useTranslations("slice2.callQuality")
  const tc = useTranslations("slice2.common")
  const params = useSearchParams()
  const [choice, setChoice] = useState<InsightsChoice>(() => choiceFromParams(params))
  const { days, filter } = choice
  const { data: session, status } = useSession()
  const leads = isManagerOrAbove(session?.user?.role ?? "")
  // An address that names the report opens the queue for whoever has no such tab — once it is known who is reading.
  const view = choice.view === "report" && status !== "loading" && !leads ? "attention" : choice.view
  const reportMark = useNewMark("calls.weekly-report")
  // The company's list stays on the page once it was opened: a look at another tab must not throw away
  // questions that were typed and not saved yet. The tab says that something waits there.
  const [listOpened, setListOpened] = useState(() => choice.view === "checklist")
  const [listUnsaved, setListUnsaved] = useState(false)
  const choose = useCallback((part: Partial<InsightsChoice>) => {
    if (part.view === "checklist") setListOpened(true)
    setChoice((current) => ({ ...current, ...part }))
  }, [])
  // The address follows the choice without a navigation; the call card reads the same choice for its way back.
  useEffect(() => {
    rememberChoice(choice)
  }, [choice])
  const ownPeriod = view === "checklist" || view === "report"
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
            {/* What the AI on the phone can do, to show to a manager or a customer: the site's own presentation. */}
            <Button asChild variant="outline" size="sm" className="mt-3">
              <a href="/callcenterai" target="_blank" rel="noopener" data-testid="insights-presentation"><Presentation aria-hidden="true" /> {t("presentation")}</a>
            </Button>
          </div>
          {/* The checklist is the company's list, not a period's numbers; the report has a week of its own. */}
          <div className={`flex gap-2 flex-wrap ${ownPeriod ? "invisible" : ""}`} aria-hidden={ownPeriod}>
            {periods.map((period) => (
              <Button key={period.key} size="sm" variant={days === period.key ? "selected" : "outline"} data-crm-filter="" data-testid={`insights-period-${period.key}`} aria-pressed={days === period.key} onClick={() => choose({ days: period.key })}>
                {period.label}
              </Button>
            ))}
          </div>
        </header>

        <div className="flex gap-1 border-b border-border mb-5 overflow-x-auto" role="tablist">
          {INSIGHTS_VIEWS.filter((tab) => tab !== "report" || leads).map((tab) => (
            <button
              key={tab}
              role="tab"
              aria-selected={view === tab}
              data-crm-tab=""
              onClick={() => { if (tab === "report") reportMark.seen(); choose({ view: tab }) }}
              data-testid={`insights-tab-${tab}`}
              className={`px-4 py-2 text-sm -mb-px border-b-2 whitespace-nowrap ${view === tab ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {tq(TAB_KEYS[tab])}
              {tab === "report" && reportMark.isNew && <NewMark className="ml-1.5" />}
              {tab === "checklist" && listUnsaved && (
                <span className="ml-1.5 inline-block w-2 h-2 rounded-full bg-amber-500 align-middle" title={tq("checklist.unsaved")} data-testid="insights-tab-unsaved">
                  <span className="sr-only">{tq("checklist.unsaved")}</span>
                </span>
              )}
            </button>
          ))}
        </div>

        {view === "attention" && <QualityBoard days={days} filter={filter} onFilter={(next) => choose({ filter: next })} />}
        {view === "people" && <PeopleBoard days={days} />}
        {view === "calls" && <AllCalls days={days} />}
        {view === "report" && leads && <WeeklyReport />}
        {listOpened && (
          <div hidden={view !== "checklist"}>
            <ChecklistSettings onUnsaved={setListUnsaved} />
          </div>
        )}
      </div>
    </MotionPage>
  )
}

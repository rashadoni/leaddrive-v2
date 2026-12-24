"use client"

/** One survey: its answers (src/components/surveys/survey-results.tsx) and, under them, its settings. */
import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { CardExtra, type ExtraPart } from "@/components/person-card/card-extra"
import { SurveyAnalyticsDashboard } from "@/components/surveys/analytics-dashboard"
import { QuestionBuilder, type Question } from "@/components/surveys/question-builder"
import { SurveyResults } from "@/components/surveys/survey-results"
import { SurveyTriggersPanel } from "@/components/surveys/triggers-panel"
import { SurveyUnsubscribesPanel } from "@/components/surveys/unsubscribes-panel"
import { useAutoTour, useTour } from "@/components/tour/tour-provider"
import { Button } from "@/components/ui/button"
import type { Locale } from "@/i18n/routing"
import { checkPermission, type Role } from "@/lib/permissions"
import { shownQuestion } from "@/lib/surveys/survey-texts"

export default function SurveyDetailPage() {
  const t = useTranslations("surveyResults")
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const role = session?.user?.role as Role | undefined
  useAutoTour("surveyDetail")
  const { startTour, resetTour } = useTour()
  return (
    <SurveyResults
      surveyId={id} userId={session?.user?.id} mayConnectMail={Boolean(role && checkPermission(role, "settings", "write"))}
      onTour={() => { resetTour("surveyDetail"); setTimeout(() => startTour("surveyDetail"), 50) }}
      back={<Button variant="ghost" size="sm" className="w-fit gap-1.5 px-2 text-sm" onClick={() => router.push("/surveys")}><ArrowLeft className="h-4 w-4" />{t("back")}</Button>}
      settings={(results, reload) => {
        const setup = results.setup
        const parts: ExtraPart[] = [
          ...(setup ? [
            { id: "triggers", label: t("extra.triggers"), body: () => <SurveyTriggersPanel surveyId={id} orgId={orgId} initialTriggers={(setup.triggers ?? {}) as Record<string, unknown>} /> },
            { id: "questions", label: t("extra.questions"), body: () => <Questions surveyId={id} saved={setup.questions} onSaved={reload} /> },
          ] : []),
          { id: "stats", label: t("extra.stats"), body: () => <SurveyAnalyticsDashboard surveyId={id} orgId={orgId} surveyType={results.survey.type} /> },
          ...(setup ? [{ id: "refused", label: t("extra.refused"), body: () => <SurveyUnsubscribesPanel surveyId={id} orgId={orgId} /> }] : []),
        ]
        return <CardExtra parts={parts} title={t("extra.title")} />
      }}
    />
  )
}

function Questions({ surveyId, saved, onSaved }: { surveyId: string; saved: unknown; onSaved: () => Promise<void> }) {
  const t = useTranslations("surveyResults")
  const ts = useTranslations("surveys")
  const locale = useLocale() as Locale
  const [questions, setQuestions] = useState<Question[]>(() => (Array.isArray(saved) ? (saved as Question[]).map((question) => ({ ...question, label: shownQuestion(question.label ?? "", locale) })) : []))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const response = await fetch(`/api/v1/surveys/${surveyId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ questions }) })
      if (!response.ok) { toast.error(ts("saveFailed")); return }
      toast.success(t("questionsSaved"))
      await onSaved()
    } catch { toast.error(ts("saveFailed")) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-4">
      <QuestionBuilder value={questions} onChange={setQuestions} />
      <div><Button variant="outline" disabled={busy} data-testid="survey-questions-save" onClick={() => void save()} className="h-10 gap-2">{busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{ts("saveQuestions")}</Button></div>
    </div>
  )
}

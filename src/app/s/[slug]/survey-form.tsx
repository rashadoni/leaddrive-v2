"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import type { SurveyQuestion } from "@/lib/surveys/survey-texts"

interface Props {
  slug: string
  questions: SurveyQuestion[]
  thankYouText: string
  primaryColor?: string
  initialScore?: number | null
  initialComment?: string | null
  /** The client's own link: who they are is known, so nothing about them is asked. */
  invitation?: string | null
  initialEmail?: string | null
  initialPhone?: string | null
  initialTicketId?: string | null
}

type Answer = string | number

/** Each refusal of the server in the client's words; anything else is «try again». */
const REFUSALS: Record<string, string> = { NOT_AVAILABLE: "closed", LINK_INVALID: "closed", TOO_MANY_REQUESTS: "tooMany" }

export function SurveyForm({ slug, questions, thankYouText, primaryColor = "#EA580C", initialScore, initialComment, invitation, initialEmail, initialPhone, initialTicketId }: Props) {
  const t = useTranslations("surveyPage")
  const isRevisiting = initialScore !== null && initialScore !== undefined

  // Seed the score field from the prior response (so reopening from a second
  // channel shows what they picked last time).
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => {
    const init: Record<string, Answer> = {}
    if (initialScore != null) {
      const q = questions.find(q => q.type === "nps" || q.type === "rating")
      if (q) init[q.id] = initialScore
    }
    return init
  })
  const [comment, setComment] = useState(initialComment || "")
  const [email, setEmail] = useState(initialEmail || "")
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState("")

  // The primary score used for type-level category computation is the first nps/rating answer
  const primaryScoreQuestion = questions.find(q => q.type === "nps" || q.type === "rating")
  const primaryScore = primaryScoreQuestion ? answers[primaryScoreQuestion.id] : undefined

  const submit = async () => {
    setError("")
    // Check required
    for (const q of questions) {
      if (q.required && (answers[q.id] == null || answers[q.id] === "")) {
        setError(t("required", { question: q.label }))
        return
      }
    }
    if (Object.keys(answers).length === 0 && !comment.trim()) return setError(t("nothing"))
    setSubmitting(true)
    try {
      const res = await fetch(`/api/v1/public/surveys/${slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          score: typeof primaryScore === "number" ? primaryScore : undefined,
          comment: comment || undefined,
          ...(invitation
            ? { invitation }
            : { email: email.trim() || undefined, phone: initialPhone || undefined, ticketId: initialTicketId || undefined }),
          answers,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success) return setError(t(REFUSALS[data?.code] ?? "failed"))
      setDone(true)
    } catch {
      setError(t("failed"))
    } finally {
      setSubmitting(false)
    }
  }

  if (done) {
    return (
      <div className="py-8 text-center">
        <div className="mx-auto mb-4 h-16 w-16 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
          <Check className="h-8 w-8 text-green-600 dark:text-green-400" />
        </div>
        <p className="text-lg font-medium">{thankYouText}</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {isRevisiting && (
        <div className="rounded-lg border border-orange-200 bg-orange-50 dark:bg-orange-900/20 dark:border-orange-800 p-3 text-sm">
          <p className="font-medium text-orange-900 dark:text-orange-200">
            {t("already", { score: initialScore })}
          </p>
          <p className="text-xs text-orange-800/80 dark:text-orange-300/80 mt-0.5">
            {t("alreadyHint")}
          </p>
        </div>
      )}
      {questions.map(q => (
        <QuestionInput
          key={q.id}
          question={q}
          value={answers[q.id]}
          onChange={v => setAnswers(a => ({ ...a, [q.id]: v }))}
        />
      ))}

      <div>
        <label htmlFor="survey-comment" className="text-sm font-medium block mb-1">{t("comment")}</label>
        <textarea
          id="survey-comment"
          value={comment}
          onChange={e => setComment(e.target.value)}
          rows={3}
          className="w-full rounded-lg border px-3 py-2 text-sm bg-background resize-none"
          placeholder={t("commentPlaceholder")}
        />
      </div>

      {!invitation && (
        <div>
          <label htmlFor="survey-email" className="text-sm font-medium block mb-1">{t("email")}</label>
          <input
            id="survey-email"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm bg-background"
            placeholder="ad@example.az"
          />
        </div>
      )}

      {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}

      <button
        onClick={submit}
        disabled={submitting}
        className="w-full rounded-lg text-white py-2.5 text-sm font-medium disabled:opacity-50"
        style={{ backgroundColor: primaryColor }}
      >
        {submitting ? t("sending") : isRevisiting ? t("update") : t("submit")}
      </button>
    </div>
  )
}

function QuestionInput({ question: q, value, onChange }: {
  question: SurveyQuestion
  value: Answer | undefined
  onChange: (v: Answer) => void
}) {
  const t = useTranslations("surveyPage")
  if (q.type === "nps") {
    return (
      <div>
        <p className="text-sm font-medium mb-3">
          {q.label}{q.required && " *"}
        </p>
        <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-11">
          {Array.from({ length: 11 }).map((_, i) => {
            const selected = value === i
            return (
              <button
                key={i}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(i)}
                className={`aspect-square rounded-lg border text-sm font-medium transition-all ${
                  selected ? "bg-primary text-primary-foreground border-primary scale-105" : "bg-background hover:border-primary/50"
                }`}
              >{i}</button>
            )
          })}
        </div>
        <div className="flex justify-between mt-2 text-xs text-muted-foreground">
          <span>{t("npsLow")}</span>
          <span>{t("npsHigh")}</span>
        </div>
      </div>
    )
  }

  if (q.type === "rating") {
    const max = q.max ?? 5
    return (
      <div>
        <p className="text-sm font-medium mb-3">{q.label}{q.required && " *"}</p>
        <div className="flex gap-1.5">
          {Array.from({ length: max }).map((_, i) => {
            const v = i + 1
            const selected = value === v
            return (
              <button
                key={v}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(v)}
                className={`w-10 h-10 rounded-lg border text-sm font-medium transition-all ${
                  selected ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:border-primary/50"
                }`}
              >{v}</button>
            )
          })}
        </div>
      </div>
    )
  }

  if (q.type === "choice") {
    return (
      <div>
        <p className="text-sm font-medium mb-3">{q.label}{q.required && " *"}</p>
        <div className="space-y-1.5">
          {(q.options || []).map((opt, i) => {
            const selected = value === opt
            return (
              <button
                key={i}
                type="button"
                onClick={() => onChange(opt)}
                className={`w-full text-left rounded-lg border px-3 py-2 text-sm transition-all ${
                  selected ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:border-primary/50"
                }`}
              >{opt}</button>
            )
          })}
        </div>
      </div>
    )
  }

  if (q.type === "yesno") {
    return (
      <div>
        <p className="text-sm font-medium mb-3">{q.label}{q.required && " *"}</p>
        <div className="flex gap-2">
          {(["yes", "no"] as const).map(v => (
            <button
              key={v}
              type="button"
              onClick={() => onChange(v)}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm ${
                value === v ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:border-primary/50"
              }`}
            >{t(v)}</button>
          ))}
        </div>
      </div>
    )
  }

  // text
  return (
    <div>
      <p className="text-sm font-medium mb-2">{q.label}{q.required && " *"}</p>
      <textarea
        value={value ?? ""}
        onChange={e => onChange(e.target.value)}
        rows={3}
        className="w-full rounded-lg border px-3 py-2 text-sm bg-background resize-none"
      />
    </div>
  )
}

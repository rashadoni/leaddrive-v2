"use client"

/**
 * «Keyfiyyət siyahısı» (owner 2026-12-20, «Шаг 2 плана»; mockup screen 4): the questions a company asks of
 * every call — its own words, in its own order. The ready questions are general and shown in the reader's
 * language; a question the company writes is kept as written. The AI answers each «yes / no / no occasion»
 * and shows the operator's words under a «yes».
 *
 * A manager or an administrator writes the list; everyone else reads it — an operator should know what their
 * calls are checked by. Nothing is saved until «Yadda saxla»: the list decides how people's work is judged,
 * and is not changed by a slip of the hand. A save changes the calls analysed from now on, never an old one.
 *
 * Reads and writes /api/v1/conversation-insights/checklist (src/lib/call-quality/checklist-store.ts).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { AlertCircle, ArrowDown, ArrowUp, BadgeCheck, Check, ClipboardCheck, Loader2, Pencil, Plus, Quote, RotateCcw, Ruler, Scale, Target, Trash2, UserRound } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import {
  AGREEMENT_MIN_ANSWERS, QUESTION_MAX_CHARS, QUESTION_MIN_CHARS, READY_CHECKLIST, READY_QUESTIONS, type ChecklistQuestion,
} from "@/lib/call-quality/checklist"
import type { ChecklistPage } from "@/lib/call-quality/checklist-store"
import { questionText } from "./checklist-block"

/** A question on screen: one the server knows by its id, or a new one with a key of its own until it is saved. */
interface Draft {
  key: string
  id: string | null
  text: string
  readyKey: ChecklistQuestion["readyKey"]
}

const draftOf = (question: ChecklistQuestion): Draft => ({ key: question.id, id: question.id, text: question.text, readyKey: question.readyKey })
const sent = (draft: Draft) => (draft.readyKey ? { readyKey: draft.readyKey } : { ...(draft.id ? { id: draft.id } : {}), text: draft.text })
const same = (a: Draft[], b: Draft[]) => JSON.stringify(a.map(sent)) === JSON.stringify(b.map(sent))

export function ChecklistSettings({ onUnsaved }: {
  /** Told whenever the list on screen differs from the saved one: the page marks the tab while it is out of sight. */
  onUnsaved?: (unsaved: boolean) => void
} = {}) {
  const t = useTranslations("slice2.callQuality")
  const [page, setPage] = useState<ChecklistPage | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<{ code: string; index: number | null } | null>(null)
  const [savedNow, setSavedNow] = useState(false)

  const load = useCallback(async () => {
    setState("loading")
    try {
      const res = await fetch("/api/v1/conversation-insights/checklist", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      const data = json.data as ChecklistPage
      setPage(data)
      setDrafts(data.questions.map(draftOf))
      setState("ready")
    } catch {
      setState("failed")
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const stored = useMemo(() => (page ? page.questions.map(draftOf) : []), [page])
  const changed = page ? !same(drafts, stored) : false
  useEffect(() => {
    onUnsaved?.(changed)
  }, [changed, onUnsaved])
  // The browser asks before a tab with an unsaved list is closed.
  useEffect(() => {
    if (!changed) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", ask)
    return () => window.removeEventListener("beforeunload", ask)
  }, [changed])

  if (state === "loading") {
    return (
      <MotionCard surface="card" className="p-12 text-center text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin inline mr-2" />
        {t("loading")}
      </MotionCard>
    )
  }
  if (state === "failed" || !page) {
    return (
      <MotionCard surface="card" className="p-6 flex items-start gap-2 text-sm" data-testid="checklist-problem">
        <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div>
          <p>{t("loadFailed")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void load()}>{t("retry")}</Button>
        </div>
      </MotionCard>
    )
  }

  const touch = (next: Draft[]) => {
    setDrafts(next)
    setProblem(null)
    setSavedNow(false)
  }
  const move = (index: number, by: number) => {
    const next = [...drafts]
    const [item] = next.splice(index, 1)
    next.splice(index + by, 0, item)
    touch(next)
  }
  const edit = (key: string, text: string) => touch(drafts.map((draft) => (draft.key === key ? { ...draft, text } : draft)))
  /** A ready question the company rewords becomes a question of its own, starting from the words it had. */
  const startEdit = (draft: Draft) => {
    if (draft.readyKey) touch(drafts.map((item) => (item.key === draft.key ? { ...item, id: null, readyKey: null, text: questionText(t, draft) } : item)))
    setEditing(draft.key)
  }
  const add = () => {
    const key = `new-${Date.now()}-${drafts.length}`
    touch([...drafts, { key, id: null, text: "", readyKey: null }])
    setEditing(key)
  }
  const missingReady = READY_CHECKLIST.filter((ready) => !drafts.some((draft) => draft.readyKey === ready.readyKey))
  const full = drafts.length >= page.max

  async function save(questions: unknown[] | null) {
    setSaving(true)
    setProblem(null)
    try {
      const res = await fetch("/api/v1/conversation-insights/checklist", {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ questions }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setProblem({ code: typeof json?.code === "string" ? json.code : "UNKNOWN", index: typeof json?.index === "number" ? json.index : null })
        return
      }
      const next = { ...page!, questions: json.data.questions as ChecklistQuestion[], own: Boolean(json.data.own) }
      setPage(next)
      setDrafts(next.questions.map(draftOf))
      setEditing(null)
      setSavedNow(true)
    } catch {
      setProblem({ code: "UNKNOWN", index: null })
    } finally {
      setSaving(false)
    }
  }

  const problemText = (code: string) => {
    const known = ["CHECKLIST_TEXT_SHORT", "CHECKLIST_TEXT_LONG", "CHECKLIST_DUPLICATE", "CHECKLIST_TOO_MANY", "CHECKLIST_MANAGER_ONLY"]
    return known.includes(code)
      ? t(`checklist.problems.${code}`, { min: QUESTION_MIN_CHARS, max: QUESTION_MAX_CHARS, count: page.max })
      : t("checklist.problems.UNKNOWN")
  }
  const agreement = page.agreement

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start" data-testid="checklist-settings">
      <MotionCard surface="card" className="p-5">
        <div className="flex items-start gap-2.5">
          <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-semibold">{t("checklist.settingsTitle")}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">{t("checklist.settingsSub")}</p>
          </div>
        </div>

        {!page.own && <p className="text-xs mt-3 rounded-lg bg-muted/60 p-2.5" data-testid="checklist-ready-note">{t("checklist.readyNote")}</p>}

        {drafts.length === 0 ? (
          <p className="text-sm text-muted-foreground mt-4 rounded-lg border border-dashed border-border p-4" data-testid="checklist-empty">{t("checklist.emptyList")}</p>
        ) : (
          <ol className="mt-4 divide-y divide-border">
            {drafts.map((draft, index) => {
              const open = editing === draft.key && page.mayEdit
              const wrong = problem?.index === index
              return (
                <li key={draft.key} className="py-2.5 flex items-start gap-2" data-testid={`checklist-question-${index}`}>
                  <span className="w-6 text-sm text-muted-foreground tabular-nums pt-1.5">{index + 1}.</span>
                  <div className="min-w-0 flex-1">
                    {open ? (
                      <input
                        autoFocus
                        value={draft.text}
                        maxLength={QUESTION_MAX_CHARS}
                        placeholder={t("checklist.questionPlaceholder")}
                        aria-label={t("checklist.questionLabel", { n: index + 1 })}
                        aria-invalid={wrong}
                        onChange={(event) => edit(draft.key, event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") setEditing(null)
                        }}
                        className={`w-full rounded-lg border bg-background px-3 py-1.5 text-sm ${wrong ? "border-red-500" : "border-border"}`}
                      />
                    ) : (
                      <p className={`text-sm pt-1 ${draft.readyKey || draft.text.trim() ? "" : "text-muted-foreground"}`}>
                        {draft.readyKey || draft.text.trim() ? questionText(t, draft) : t("checklist.questionPlaceholder")}
                      </p>
                    )}
                    <p className="mt-1 flex items-center gap-1.5 flex-wrap text-[11px] text-muted-foreground">
                      {draft.readyKey ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-muted">{t("checklist.readyTag")}</span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">{t("checklist.ownTag")}</span>
                      )}
                      {draft.readyKey && READY_QUESTIONS[draft.readyKey].measured && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300" title={t("checklist.measuredHint")}>
                          <Ruler className="w-3 h-3" aria-hidden="true" />{t("checklist.measuredTag")}
                        </span>
                      )}
                    </p>
                    {wrong && problem && <p className="text-xs text-red-700 dark:text-red-300 mt-1" data-testid="checklist-row-problem">{problemText(problem.code)}</p>}
                  </div>
                  {page.mayEdit && (
                    <div className="flex items-center shrink-0">
                      <Button size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t("checklist.moveUp")}><ArrowUp /></Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" disabled={index === drafts.length - 1} onClick={() => move(index, 1)} aria-label={t("checklist.moveDown")}><ArrowDown /></Button>
                      {open ? (
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditing(null)} aria-label={t("checklist.doneEditing")}><Check /></Button>
                      ) : (
                        // The measured question is answered by a rule of the CRM, not by its words: rewording it would only turn it into another question.
                        !(draft.readyKey && READY_QUESTIONS[draft.readyKey].measured) && (
                          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => startEdit(draft)} aria-label={t("checklist.edit")} data-testid={`checklist-edit-${index}`}><Pencil /></Button>
                        )
                      )}
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => touch(drafts.filter((item) => item.key !== draft.key))} aria-label={t("checklist.remove")} data-testid={`checklist-remove-${index}`}><Trash2 /></Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        )}

        {page.mayEdit ? (
          <>
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <Button size="sm" variant="outline" disabled={full} onClick={add} data-testid="checklist-add"><Plus /> {t("checklist.add")}</Button>
              {missingReady.map((ready) => (
                <Button key={ready.id} size="sm" variant="ghost" disabled={full} onClick={() => touch([...drafts, draftOf(ready)])} data-testid={`checklist-add-${ready.readyKey}`}>
                  <Plus /> {questionText(t, ready)}
                </Button>
              ))}
            </div>
            {full && <p className="text-xs text-muted-foreground mt-2">{t("checklist.full", { count: page.max })}</p>}
            {problem && problem.index === null && <p className="text-sm text-red-700 dark:text-red-300 mt-3" data-testid="checklist-save-problem">{problemText(problem.code)}</p>}
            <div className="mt-4 pt-4 border-t border-border flex items-center gap-3 flex-wrap">
              <Button disabled={!changed || saving} onClick={() => void save(drafts.map(sent))} data-testid="checklist-save">
                {saving && <Loader2 className="animate-spin" />} {t("checklist.save")}
              </Button>
              {changed && <Button variant="ghost" disabled={saving} onClick={() => { setDrafts(stored); setEditing(null); setProblem(null) }}>{t("checklist.revert")}</Button>}
              {page.own && !changed && (
                <Button variant="ghost" disabled={saving} onClick={() => void save(null)} data-testid="checklist-restore"><RotateCcw /> {t("checklist.restoreReady")}</Button>
              )}
              <span className="text-xs text-muted-foreground" data-testid="checklist-state">
                {changed ? t("checklist.unsaved") : savedNow ? t("checklist.saved") : ""}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">{t("checklist.saveHint")}</p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground mt-4 pt-3 border-t border-border" data-testid="checklist-readonly">{t("checklist.readonly")}</p>
        )}
      </MotionCard>

      <aside className="space-y-4">
        {agreement && (
          <MotionCard surface="card" className="p-4" data-testid="checklist-agreement">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"><Target className="w-4 h-4" aria-hidden="true" /></span>
              {t("checklist.agreementTitle")}
            </h3>
            {agreement.share === null ? (
              <p className="text-xs text-muted-foreground mt-2">{t("checklist.agreementFew", { count: agreement.answers, need: AGREEMENT_MIN_ANSWERS })}</p>
            ) : (
              <>
                <p className="text-3xl font-bold tabular-nums mt-2">{agreement.share}%</p>
                <div className="h-1.5 rounded-full bg-muted mt-1 overflow-hidden">
                  <div className={agreement.share >= 80 ? "h-full rounded-full bg-emerald-500" : "h-full rounded-full bg-amber-500"} style={{ width: `${agreement.share}%` }} />
                </div>
                <p className="text-xs text-muted-foreground mt-2">{t("checklist.agreementOf", { calls: agreement.calls, answers: agreement.answers })}</p>
              </>
            )}
            <p className="text-xs text-muted-foreground mt-2">{t("checklist.agreementHow")}</p>
          </MotionCard>
        )}

        <MotionCard surface="card" className="p-4" data-testid="checklist-rules">
          <h3 className="text-sm font-semibold mb-3">{t("checklist.rulesTitle")}</h3>
          <ul className="space-y-2.5 text-xs text-muted-foreground">
            {([["checklist.rule1", Quote], ["checklist.rule2", Scale], ["checklist.rule3", BadgeCheck], ["checklist.rule4", UserRound]] as const).map(([key, Icon]) => (
              <li key={key} className="flex items-start gap-2.5">
                <Icon className="w-4 h-4 shrink-0 text-primary/80" aria-hidden="true" />
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>
        </MotionCard>
      </aside>
    </div>
  )
}

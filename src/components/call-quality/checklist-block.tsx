"use client"

/**
 * The company's quality checklist as answered for one call (owner 2026-12-20, «Шаг 2 плана»; mockup screen 2):
 * every question with «yes / no / no occasion», the operator's own words under a «yes», and who changed what.
 *
 * The AI proposes, people decide:
 *  - a supervisor changes an answer («Dəyiş») and says «I went through the list» — what they left as it was,
 *    they agreed with;
 *  - the person who took the call sees the same answers and may disagree with one, once, in their own words;
 *    the supervisor accepts — naming the answer — or declines. While a disagreement waits, there is no
 *    «Dəyiş» beside it: the answer is changed by deciding it.
 * A button is drawn only for the person the server will accept (`mayChange`, `mayDispute`); an answer somebody
 * else changed meanwhile (409) is read again and said so.
 *
 * Writes POST /api/v1/conversation-insights/answers/[id] and …/calls/[id]; after each, the card is read again.
 */
import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, CircleHelp, ClipboardCheck, Loader2, MessageSquareWarning, Minus, Pencil, Ruler, Undo2, X, type LucideIcon } from "lucide-react"
import { BlockHeader } from "./explain"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import { DECIDED_ANSWERS, DISPUTE_NOTE_MAX_CHARS, DISPUTE_NOTE_MIN_CHARS, type AnswerValue } from "@/lib/call-quality/checklist"
import type { CardAnswer, CardChecklist } from "@/lib/call-quality/store"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

const ANSWER_LOOK: Record<AnswerValue, { icon: LucideIcon; tone: string }> = {
  yes: { icon: Check, tone: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" },
  no: { icon: X, tone: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300" },
  na: { icon: Minus, tone: "bg-muted text-muted-foreground" },
  unknown: { icon: CircleHelp, tone: "bg-muted text-muted-foreground" },
}

type Words = (key: string, values?: Record<string, string | number>) => string

/** A question in the reader's language: a ready one by its key, the company's own as it was written. */
export function questionText(t: Words, question: { readyKey: string | null; text: string }): string {
  return question.readyKey ? t(`checklist.ready.${question.readyKey}`) : question.text
}

/** «moved» — the answer is no longer what this person was looking at (409): the card is read again. */
async function send(url: string, body: unknown): Promise<"saved" | "moved" | "failed"> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return res.ok ? "saved" : res.status === 409 ? "moved" : "failed"
  } catch {
    return "failed"
  }
}

function AnswerRow({ answer, checklist, onSaved, turnLink }: {
  answer: CardAnswer
  checklist: CardChecklist
  onSaved: () => void
  turnLink: (turn: number) => ReactNode
}) {
  const t = useTranslations("slice2.callQuality")
  const [panel, setPanel] = useState<"none" | "change" | "dispute" | "decide">("none")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<"none" | "failed" | "moved">("none")
  const look = ANSWER_LOOK[answer.answer]
  const Icon = look.icon
  const url = `/api/v1/conversation-insights/answers/${answer.id}`
  const waits = answer.dispute?.status === "open"

  async function post(body: unknown) {
    setBusy(true)
    setProblem("none")
    const outcome = await send(url, body)
    setBusy(false)
    if (outcome === "failed") return setProblem("failed")
    setPanel("none")
    setNote("")
    if (outcome === "moved") setProblem("moved")
    onSaved()
  }

  const choices = (values: readonly AnswerValue[], pick: (value: AnswerValue) => void) => values.map((value) => (
    <Button key={value} size="sm" variant={answer.answer === value ? "selected" : "outline"} disabled={busy} onClick={() => pick(value)} data-testid={`answer-${answer.id}-set-${value}`}>
      {t(`checklist.answers.${value}`)}
    </Button>
  ))
  // A person knows which of the three it is; «no answer» is offered only to give the AI's own back.
  const changeTo: readonly AnswerValue[] = answer.aiAnswer === "unknown" && answer.answer !== "unknown" ? [...DECIDED_ANSWERS, "unknown"] : DECIDED_ANSWERS
  const noteFits = note.trim().length >= DISPUTE_NOTE_MIN_CHARS

  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid={`answer-${answer.questionId}`} data-answer={answer.answer}>
      {/* On a phone the operator's «Razı deyiləm» goes under the question: beside it, it left the words a column one word wide. */}
      <div className={`flex items-start gap-3 ${checklist.mayDispute ? "max-sm:flex-wrap" : ""}`}>
        <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${look.tone}`} title={t(`checklist.answers.${answer.answer}`)}>
          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
        <div className={`min-w-0 flex-1 ${checklist.mayDispute ? "max-sm:basis-[calc(100%-2.25rem)]" : ""}`}>
          <p className="text-sm font-medium flex items-center gap-2 flex-wrap">
            <span>{questionText(t, answer)}</span>
            <span className="text-xs font-normal text-muted-foreground">{t(`checklist.answers.${answer.answer}`)}</span>
            {answer.from === "measured" && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-normal bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                <Ruler className="w-3 h-3" aria-hidden="true" />{t("checklist.measuredTag")}
              </span>
            )}
            {answer.changed && (
              <span className="px-1.5 py-0.5 rounded-full text-[11px] font-normal bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300" data-testid={`answer-${answer.questionId}-changed`}>
                {answer.changed.by ? t("checklist.changedBy", { name: answer.changed.by }) : t("checklist.changed")}
              </span>
            )}
          </p>
          {answer.from === "measured" ? (
            <p className="text-sm text-muted-foreground mt-0.5">{answer.measure === null ? t("checklist.notMeasured") : t("checklist.measuredTimes", { n: answer.measure })}</p>
          ) : answer.quote ? (
            <p className="text-sm mt-0.5">
              {answer.turnIndex !== null && <span className="text-xs text-muted-foreground">{turnLink(answer.turnIndex)}</span>}
              <span className="block">«{answer.quote}»</span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground mt-0.5">{t(`checklist.because.${answer.answer}`)}</p>
          )}
          {answer.changed && answer.aiAnswer !== answer.answer && (
            <p className="text-xs text-muted-foreground mt-0.5">{t("checklist.aiSaid", { answer: t(`checklist.answers.${answer.aiAnswer}`) })}</p>
          )}

          {answer.dispute && (
            <div className="mt-2 rounded-xl border border-border bg-muted/40 p-2.5 text-sm" data-testid={`answer-${answer.questionId}-dispute`}>
              <p className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
                <MessageSquareWarning className="w-3.5 h-3.5" aria-hidden="true" />
                {checklist.mayDispute ? t("checklist.disputeMine") : t("checklist.disputeTheirs")}
                <span className="px-1.5 py-0.5 rounded-full bg-card border border-border">{t(`checklist.disputeStatus.${answer.dispute.status}`)}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap">«{answer.dispute.note}»</p>
              {answer.dispute.reply && <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{t("checklist.disputeReply")}: {answer.dispute.reply}</p>}
              {checklist.mayChange && answer.dispute.status === "open" && panel !== "decide" && (
                <Button size="sm" variant="outline" className="mt-2" onClick={() => setPanel("decide")} data-testid={`answer-${answer.questionId}-decide`}>{t("checklist.decide")}</Button>
              )}
            </div>
          )}

          {panel === "change" && (
            <div className="mt-2 flex items-center gap-2 flex-wrap" data-testid={`answer-${answer.questionId}-change-panel`}>
              <span className="text-xs text-muted-foreground">{t("checklist.changeAsk")}</span>
              {choices(changeTo, (value) => void post({ action: "change", answer: value }))}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPanel("none")}>{t("checklist.cancel")}</Button>
            </div>
          )}

          {panel === "dispute" && (
            <div className="mt-2 space-y-2" data-testid={`answer-${answer.questionId}-dispute-panel`}>
              <label className="block text-xs text-muted-foreground" htmlFor={`dispute-${answer.id}`}>{t("checklist.disputeAsk")}</label>
              <textarea
                id={`dispute-${answer.id}`}
                value={note}
                maxLength={DISPUTE_NOTE_MAX_CHARS}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <Button size="sm" disabled={busy || !noteFits} onClick={() => void post({ action: "dispute", note: note.trim() })} data-testid={`answer-${answer.questionId}-dispute-send`}>
                  {busy && <Loader2 className="animate-spin" />} {t("checklist.disputeSend")}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPanel("none")}>{t("checklist.cancel")}</Button>
                <span className="text-xs text-muted-foreground">{t("checklist.disputeOnce")}</span>
              </div>
            </div>
          )}

          {panel === "decide" && (
            <div className="mt-2 space-y-2" data-testid={`answer-${answer.questionId}-decide-panel`}>
              <label className="block text-xs text-muted-foreground" htmlFor={`reply-${answer.id}`}>{t("checklist.replyAsk")}</label>
              <input
                id={`reply-${answer.id}`}
                value={note}
                maxLength={DISPUTE_NOTE_MAX_CHARS}
                onChange={(event) => setNote(event.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-muted-foreground">{t("checklist.acceptAs")}</span>
                {choices(DECIDED_ANSWERS.filter((value) => value !== answer.answer), (value) => void post({ action: "decide", accept: true, answer: value, reply: note.trim() || null }))}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void post({ action: "decide", accept: false, reply: note.trim() || null })} data-testid={`answer-${answer.questionId}-decline`}>
                  {t("checklist.decline")}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPanel("none")}>{t("checklist.cancel")}</Button>
              </div>
            </div>
          )}
          {problem === "failed" && <p className="text-xs text-red-700 dark:text-red-300 mt-1">{t("reviewFailed")}</p>}
          {problem === "moved" && <p className="text-xs text-amber-700 dark:text-amber-300 mt-1" data-testid={`answer-${answer.questionId}-moved`}>{t("checklist.movedMeanwhile")}</p>}
        </div>

        {/* A disagreement that waits is decided in its own panel: no «Dəyiş» to walk around it. */}
        {panel === "none" && ((checklist.mayChange && !waits) || (checklist.mayDispute && !answer.dispute)) && (
          <div className={`shrink-0 ${checklist.mayDispute ? "max-sm:pl-9 max-sm:-mt-1" : ""}`}>
            {checklist.mayChange && !waits && (
              <Button size="sm" variant="ghost" onClick={() => setPanel("change")} data-testid={`answer-${answer.questionId}-change`}>
                <Pencil /> <span className="max-sm:sr-only">{t("checklist.change")}</span>
              </Button>
            )}
            {checklist.mayDispute && !answer.dispute && (
              <Button size="sm" variant="ghost" onClick={() => setPanel("dispute")} data-testid={`answer-${answer.questionId}-disagree`}>
                {t("checklist.disagree")}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

/** How the answers split, as one bar: «yes» green, «no» red, the rest grey — and the words under it. */
const SPLIT: Array<{ value: AnswerValue; bar: string }> = [
  { value: "yes", bar: "bg-emerald-500" },
  { value: "no", bar: "bg-red-500" },
  { value: "na", bar: "bg-slate-300 dark:bg-slate-600" },
  { value: "unknown", bar: "bg-slate-200 dark:bg-slate-700" },
]

export function ChecklistBlock({ callId, checklist, operatorIsPerson, onSaved, turnLink, explainOpen, onExplain, highlight = "" }: {
  callId: string
  checklist: CardChecklist
  /** A person took the call: only a person sees their answers and may disagree — the AI operator does not. */
  operatorIsPerson: boolean
  /** The card reads the call again, quietly: the list on screen stays until the new one arrives. */
  onSaved: () => void
  /** A link to a turn of the conversation, with its time when the call has times. */
  turnLink: (turn: number) => ReactNode
  /** «Bu nədir?» of the block — the card holds which explanations are open. */
  explainOpen: boolean
  onExplain: () => void
  /** The ring the card puts on the block it has just taken the reader to. */
  highlight?: string
}) {
  const t = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const answered = checklist.yes + checklist.no
  const split = SPLIT.map((part) => ({ ...part, count: checklist.answers.filter((answer) => answer.answer === part.value).length })).filter((part) => part.count > 0)

  async function review(reviewed: boolean) {
    setBusy(true)
    setFailed(false)
    const outcome = await send(`/api/v1/conversation-insights/calls/${callId}`, { reviewed })
    setBusy(false)
    if (outcome === "saved") onSaved()
    else setFailed(true)
  }

  return (
    <MotionCard surface="card" className={`p-4 mb-4 scroll-mt-20 transition-shadow ${highlight}`} id="section-checklist" data-testid="card-checklist">
      <BlockHeader
        block="checklist"
        icon={ClipboardCheck}
        title={t("checklist.title")}
        aside={
          <span className="tabular-nums px-2 py-0.5 rounded-full bg-muted text-xs" data-testid="card-checklist-score">
            {answered === 0 ? "—" : t("checklist.score", { yes: checklist.yes, all: answered })}
          </span>
        }
        sub={t("checklist.sub")}
        open={explainOpen}
        onToggle={onExplain}
      />

      {split.length > 0 && (
        <div className="mb-3" data-testid="card-checklist-split">
          <div className="flex h-2.5 rounded-full overflow-hidden bg-muted" aria-hidden="true">
            {split.map((part) => (
              <div key={part.value} className={part.bar} style={{ width: `${(part.count / checklist.answers.length) * 100}%` }} />
            ))}
          </div>
          <p className="mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-xs text-muted-foreground">
            {answered > 0 && <span className="font-medium text-foreground">{t("checklist.scoreSays", { yes: checklist.yes, all: answered })}</span>}
            {split.map((part) => (
              <span key={part.value} className="inline-flex items-center gap-1">
                <span className={`w-2 h-2 rounded-full ${part.bar}`} aria-hidden="true" />
                {t(`checklist.answers.${part.value}`)} {part.count}
              </span>
            ))}
          </p>
        </div>
      )}

      <ul className="divide-y divide-border">
        {checklist.answers.map((answer) => (
          <AnswerRow key={answer.id} answer={answer} checklist={checklist} onSaved={onSaved} turnLink={turnLink} />
        ))}
      </ul>

      <div className="mt-3 pt-3 border-t border-border flex items-center justify-between gap-3 flex-wrap text-xs text-muted-foreground">
        <p>{checklist.mayDispute ? t("checklist.operatorMay") : operatorIsPerson ? t("checklist.operatorSees") : ""}</p>
        <div className="flex items-center gap-2 flex-wrap" data-testid="card-checklist-review">
          {checklist.reviewed ? (
            <>
              <span>
                {checklist.reviewed.by ? t("checklist.reviewedBy", { name: checklist.reviewed.by }) : t("checklist.reviewed")}
                {" · "}
                {formatDateTime(checklist.reviewed.at, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long" })}
              </span>
              {checklist.mayChange && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void review(false)}><Undo2 /> {t("undo")}</Button>
              )}
            </>
          ) : checklist.mayChange ? (
            <>
              <span>{t("checklist.reviewHint")}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void review(true)} data-testid="card-checklist-reviewed">
                {busy ? <Loader2 className="animate-spin" /> : <Check />} {t("checklist.markReviewed")}
              </Button>
            </>
          ) : null}
          {failed && <span className="text-red-700 dark:text-red-300">{t("reviewFailed")}</span>}
        </div>
      </div>
    </MotionCard>
  )
}

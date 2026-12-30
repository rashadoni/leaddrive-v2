"use client"

/** The buyer's questions as tiles: «yes» or «no» by a press, a sentence where one is asked for. */
import { Check, X } from "lucide-react"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import { MAX_ANSWER, type Answers, type AskedQuestion } from "@/lib/procurement/questions"
import { cn } from "@/lib/utils"
import { ASKED_WORDS } from "./asked-words"
import { Card, Choice, INPUT, Problem } from "./kit"

export function AskedForm({ questions, answers, onChange, lang, wrong, title, text }: { questions: readonly AskedQuestion[]; answers: Answers; onChange: (next: Answers) => void; lang: InquiryLang; /** The question an answer is lacking for. */ wrong: string | null; title?: string; text?: string }) {
  const w = ASKED_WORDS[lang]
  const set = (id: string, value: string) => { const next = { ...answers }; if (value) next[id] = value; else delete next[id]; onChange(next) }
  return (
    <Card picture="documents/question" title={title ?? w.title} text={text ?? w.text} testId="asked-form">
      <ol className="grid gap-3">{questions.map((one, index) => (
        <li key={one.id} id={`asked-${one.id}`} data-testid={`asked-${one.id}`} className={cn("grid gap-3 rounded-2xl border-2 p-3.5 sm:p-4", wrong === one.id ? "border-[var(--no)]" : answers[one.id]?.trim() ? "border-[var(--ok)]" : "border-[var(--ln)]")}>
          <p id={`asked-text-${one.id}`} className="text-[17px] font-bold leading-snug [overflow-wrap:anywhere]">{index + 1}. {one.text}{one.must && <span className="ml-2 inline-block text-sm font-semibold text-[var(--ac)]">{w.must}</span>}</p>
          {one.kind === "yes_no" ? <div className="flex gap-2" role="group" aria-labelledby={`asked-text-${one.id}`}><Choice on={answers[one.id] === "yes"} onPress={() => set(one.id, answers[one.id] === "yes" ? "" : "yes")} testId={`asked-yes-${one.id}`}><Check className="h-4 w-4" aria-hidden />{w.yes}</Choice><Choice on={answers[one.id] === "no"} onPress={() => set(one.id, answers[one.id] === "no" ? "" : "no")} testId={`asked-no-${one.id}`}><X className="h-4 w-4" aria-hidden />{w.no}</Choice></div>
            : <textarea className={cn(INPUT, "min-h-20")} maxLength={MAX_ANSWER} placeholder={w.answer} aria-labelledby={`asked-text-${one.id}`} aria-invalid={wrong === one.id || undefined} value={answers[one.id] ?? ""} onChange={(event) => set(one.id, event.target.value)} data-testid={`asked-input-${one.id}`} />}
          {wrong === one.id && <Problem testId="asked-problem">{w.need}</Problem>}
        </li>
      ))}</ol>
    </Card>
  )
}
export function AskedSummary({ questions, answers, lang }: { questions: readonly AskedQuestion[]; answers: Answers; lang: InquiryLang }) {
  const w = ASKED_WORDS[lang]
  return <Card picture="warehouse/documents" title={w.yours} testId="asked-summary"><ul className="divide-y divide-[var(--ln)]">{questions.map((one) => <li key={one.id} className="grid gap-1 py-3 first:pt-0 last:pb-0"><span className="text-[15px] text-[var(--mt)] [overflow-wrap:anywhere]">{one.text}</span><b className="whitespace-pre-wrap [overflow-wrap:anywhere]">{one.kind === "yes_no" && answers[one.id] ? w[answers[one.id] as "yes" | "no"] : answers[one.id] ?? "—"}</b></li>)}</ul></Card>
}
/** The first «must» without an answer. */
export const firstLacking = (questions: readonly AskedQuestion[], answers: Answers): string | null => questions.find((one) => one.must && !answers[one.id]?.trim())?.id ?? null
export function pointAt(id: string) { const element = document.getElementById(`asked-${id}`); element?.scrollIntoView?.({ behavior: "smooth", block: "center" }); (element?.querySelector("textarea, button") as HTMLElement | null)?.focus({ preventScroll: true }) }

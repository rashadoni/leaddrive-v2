"use client"

/** Questions to suppliers: ready ones by a press, one's own by a line; and the answers side by side. A tender and an information request share both. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Plus, Trash2, X } from "lucide-react"
import { Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MAX_ASKED, type Answers, type AskedQuestion, type QuestionKind } from "@/lib/procurement/questions"
import { cn } from "@/lib/utils"

export type NewQuestion = Omit<AskedQuestion, "id">
const READY: [key: string, kind: QuestionKind][] = [["warranty", "yes_no"], ["delivery", "yes_no"], ["dealer", "yes_no"], ["vat", "yes_no"], ["service", "yes_no"], ["maker", "text"], ["start", "text"], ["minimum", "text"], ["similar", "text"]]

export function QuestionsEditor({ questions, onChange }: { questions: readonly NewQuestion[]; onChange: (next: NewQuestion[]) => void }) {
  const t = useTranslations("procurement.questions"), [own, setOwn] = useState(""), [kind, setKind] = useState<QuestionKind>("text")
  const has = (text: string) => questions.some((one) => one.text.trim().toLocaleLowerCase("az") === text.trim().toLocaleLowerCase("az"))
  const add = (one: NewQuestion) => { if (one.text.trim().length >= 3 && !has(one.text) && questions.length < MAX_ASKED) onChange([...questions, { ...one, text: one.text.trim() }]) }
  const free = READY.filter(([key]) => !has(t(`ready.${key}` as never)))
  return (
    <div className="grid gap-4" data-testid="questions-editor">
      {questions.length > 0 && <ol className="grid gap-2.5">{questions.map((one, index) => (
        <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-muted/60 p-3" data-testid={`question-${index}`}>
          <b className="min-w-0 flex-1 basis-[calc(100%-3.75rem)] [overflow-wrap:anywhere] @[640px]:basis-56">{index + 1}. {one.text}</b>
          <span className="order-last flex flex-wrap items-center gap-2 @[640px]:order-none"><span className="text-sm text-muted-foreground">{t(`kind.${one.kind}`)}</span><Pill on={one.must} onPress={() => onChange(questions.map((row, at) => (at === index ? { ...row, must: !row.must } : row)))} testId={`question-must-${index}`}>{t("must")}</Pill></span>
          <Button type="button" variant="ghost" size="icon" className="size-11 rounded-xl" aria-label={t("remove", { text: one.text })} onClick={() => onChange(questions.filter((_, at) => at !== index))}><Trash2 className="size-4" /></Button>
        </li>
      ))}</ol>}
      {free.length > 0 && <div><p className="mb-2 text-sm font-semibold text-muted-foreground">{t("pick")}</p><div className="flex flex-wrap gap-2">{free.map(([key, of]) => <button key={key} type="button" onClick={() => add({ text: t(`ready.${key}` as never), kind: of, must: true })} data-testid={`question-ready-${key}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border bg-card px-3.5 text-left text-sm font-semibold hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Plus className="size-4 shrink-0" aria-hidden />{t(`ready.${key}` as never)}</button>)}</div></div>}
      <div className="grid gap-2.5 rounded-2xl border-2 border-dashed p-3.5">
        <label className="grid gap-1.5 font-semibold">{t("own")}<Input className="h-12 rounded-xl text-base font-normal" maxLength={500} placeholder={t("ownHint")} value={own} onChange={(event) => setOwn(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add({ text: own, kind, must: true }); setOwn("") } }} data-testid="question-own" /></label>
        <div className="flex flex-wrap items-center gap-2"><Pill on={kind === "text"} onPress={() => setKind("text")}>{t("kind.text")}</Pill><Pill on={kind === "yes_no"} onPress={() => setKind("yes_no")} testId="question-own-yes-no">{t("kind.yes_no")}</Pill><Button type="button" variant="outline" className="ml-auto h-11 rounded-xl" disabled={own.trim().length < 3} onClick={() => { add({ text: own, kind, must: true }); setOwn("") }} data-testid="question-add"><Plus className="mr-1.5 size-4" />{t("add")}</Button></div>
      </div>
    </div>
  )
}

/** Every question with the word of each supplier under it: on a phone it reads as it does on a wide screen. */
export function AnswersSideBySide({ questions, suppliers }: { questions: readonly AskedQuestion[]; suppliers: readonly { id: string; name: string; answers: Answers | null }[] }) {
  const t = useTranslations("procurement.questions"), said = suppliers.filter((one) => one.answers)
  if (!said.length) return <p className="text-muted-foreground">{t("nobody")}</p>
  return (
    <ol className="grid gap-4" data-testid="answers">{questions.map((one, index) => {
      const yes = said.filter((supplier) => supplier.answers![one.id] === "yes").length
      return (
        <li key={one.id} className="grid gap-2 border-t pt-4 first:border-t-0 first:pt-0" data-testid={`answers-${one.id}`}>
          <p className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="[overflow-wrap:anywhere]">{index + 1}. {one.text}</b>{one.kind === "yes_no" && <span className="text-sm text-muted-foreground">{t("yesOf", { yes, all: said.length })}</span>}</p>
          <ul className="grid gap-2 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{said.map((supplier) => { const answer = supplier.answers![one.id]; return (
            <li key={supplier.id} className={cn("grid content-start gap-0.5 rounded-xl p-3", one.kind === "yes_no" && answer === "yes" ? "bg-emerald-50 dark:bg-emerald-500/10" : one.kind === "yes_no" && answer === "no" ? "bg-red-50 dark:bg-red-500/10" : "bg-muted/60")}>
              <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{supplier.name}</span>
              {one.kind === "yes_no" && answer ? <b className="flex items-center gap-1.5">{answer === "yes" ? <Check className="size-4 text-emerald-700 dark:text-emerald-300" aria-hidden /> : <X className="size-4 text-red-700 dark:text-red-300" aria-hidden />}{t(answer as "yes" | "no")}</b> : <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{answer ?? t("silent")}</span>}
            </li>) })}</ul>
        </li>
      ) })}</ol>
  )
}

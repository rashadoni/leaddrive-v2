"use client"

/** An information request in three questions: about what and what to ask, whom and until when, a last look. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { BLOCK, Picture, Pill, StepsBar } from "@/components/erp/work-parts"
import { localDay } from "@/components/record-card/look"
import { EMAIL, SupplierPick, type Chosen } from "@/components/procurement/request-card/supplier-pick"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format-date"
import { INFO_ADDRESS, infoRequest, useInfoRefusal } from "./parts"
import { QuestionsEditor, type NewQuestion } from "./questions"

type Step = "what" | "whom" | "check"
const STEPS: Step[] = ["what", "whom", "check"]
export function NewInfo() {
  const t = useTranslations("procurement.info"), tf = useTranslations("procurement.info.form"), ta = useTranslations("procurement.ask"), locale = useLocale(), router = useRouter(), refusal = useInfoRefusal()
  const requestId = useSearchParams()?.get("request") ?? null
  const [step, setStep] = useState<Step>("what"), [reached, setReached] = useState(0), [title, setTitle] = useState(""), [about, setAbout] = useState(""), [questions, setQuestions] = useState<NewQuestion[]>([])
  const [chosen, setChosen] = useState<Chosen>({}), [dueDay, setDueDay] = useState(() => localDay(7)), [lang, setLang] = useState<"az" | "ru" | "en">("az"), [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  // Opened from a request to buy: it says what the questions are about.
  useEffect(() => { if (requestId) infoRequest<{ title: string }>(`requests/${requestId}`).then((one) => setTitle((now) => now || one.title), () => {}) }, [requestId])
  const ids = Object.keys(chosen), byMail = ids.filter((id) => chosen[id].trim())
  const wrong = (at: Step): string => at === "what" ? (!title.trim() ? tf("needTitle") : !questions.length ? tf("needQuestion") : "") : at === "whom" ? (!ids.length ? tf("needSupplier") : byMail.some((id) => !EMAIL.test(chosen[id].trim())) ? ta("problem.EMAIL") : !dueDay || dueDay < localDay() ? t("refused.DUE_PASSED") : "") : ""
  const go = (to: Step) => { setProblem(""); setStep(to); window.scrollTo?.({ top: 0, behavior: "smooth" }) }
  const next = () => { const said = wrong(step); if (said) { setProblem(said); return } const index = STEPS.indexOf(step) + 1; setReached(Math.max(reached, index)); go(STEPS[index]) }
  const send = async () => {
    for (const one of STEPS) { const said = wrong(one); if (said) { setStep(one); setProblem(said); return } }
    setBusy(true); setProblem("")
    try {
      const made = await infoRequest<{ id: string; invited: number; emailed: number }>("info", "POST", { title: title.trim(), about: about.trim() || null, questions, requestId, suppliers: ids.map((id) => ({ supplierId: id, email: chosen[id].trim() || null })), dueDay, lang })
      toast.success(made.emailed === made.invited ? ta("done", { count: made.invited }) : ta("donePart", { mailed: made.emailed, hand: made.invited - made.emailed }))
      router.push(`${INFO_ADDRESS}/${made.id}`)
    } catch (error) { setProblem(refusal(error)); setBusy(false) }
  }
  const day = formatDate(new Date(`${dueDay || localDay()}T12:00:00`), locale, { day: "numeric", month: "long" })
  return (
    <div className="@container mx-auto w-full max-w-[1000px] space-y-4 py-4" data-testid="info-new-page" data-step={step}>
      <Link href={requestId ? `/procurement/requests/${requestId}` : INFO_ADDRESS} className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("title")}</Link>
      <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{tf("title")}</h1>
      <section className={BLOCK}>
        <StepsBar steps={STEPS.map((key) => ({ key, name: tf(`step.${key}`) }))} at={step} reached={reached} onGo={go} />
        {step === "what" && <div className="grid gap-5">
          <label className="grid gap-1.5 font-semibold">{tf("name")}<Input className="h-12 rounded-xl text-base" maxLength={200} placeholder={tf("nameHint")} value={title} onChange={(event) => { setTitle(event.target.value); setProblem("") }} data-testid="info-title-input" /></label>
          <label className="grid gap-1.5 font-semibold">{tf("about")}<Textarea className="min-h-20 rounded-xl text-base font-normal" maxLength={3000} placeholder={tf("aboutHint")} value={about} onChange={(event) => setAbout(event.target.value)} /></label>
          <div><p className="mb-2 font-semibold">{tf("questions")}</p><QuestionsEditor questions={questions} onChange={(value) => { setQuestions(value); setProblem("") }} /></div>
        </div>}
        {step === "whom" && <div className="grid gap-6">
          <SupplierPick chosen={chosen} onChange={(value) => { setChosen(value); setProblem("") }} onAdding={setAdding} />
          <div><p className="mb-2 font-semibold">{tf("until")}</p><div className="flex flex-wrap gap-2">{[3, 7, 14, 21].map((days) => <Pill key={days} on={dueDay === localDay(days)} onPress={() => { setDueDay(localDay(days)); setProblem("") }}>{ta("inDays", { count: days })}</Pill>)}<Input type="date" className="h-10 w-auto rounded-xl" min={localDay()} aria-label={ta("otherDay")} value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></div></div>
        </div>}
        {step === "check" && <div className="grid gap-5" data-testid="info-check">
          <div className="grid gap-2.5 @[640px]:grid-cols-3">{([["documents/mail", tf("say.mail", { count: byMail.length, hand: ids.length - byMail.length })], ["documents/question", tf("say.questions", { count: questions.length, day })], ["documents/sealed", tf("say.noPrice")]] as const).map(([picture, text]) => <p key={picture} className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3.5 font-semibold"><Picture name={picture} size="sm" />{text}</p>)}</div>
          <ol className="grid gap-1.5">{questions.map((one, index) => <li key={index} className="[overflow-wrap:anywhere]">{index + 1}. {one.text}</li>)}</ol>
          <div><p className="mb-2 font-semibold">{ta("lang")}</p><div className="flex flex-wrap gap-2">{(["az", "ru", "en"] as const).map((one) => <Pill key={one} on={lang === one} onPress={() => setLang(one)}>{ta(`langs.${one}`)}</Pill>)}</div></div>
        </div>}
        {!adding && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {step === "what" ? <span /> : <Button type="button" variant="ghost" className="h-12 rounded-xl" onClick={() => go(STEPS[STEPS.indexOf(step) - 1])}><ArrowLeft className="mr-1.5 size-4" />{ta("back")}</Button>}
          <span className="flex flex-wrap items-center justify-end gap-3">{problem && <span role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400" data-testid="info-problem">{problem}</span>}
            {step === "check" ? <Button type="button" className="h-12 rounded-xl px-6 text-base" disabled={busy} onClick={() => void send()} data-testid="info-submit">{busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}{tf("send")}</Button> : <Button type="button" className="h-12 rounded-xl px-6 text-base" onClick={next} data-testid="info-next">{ta("next")}</Button>}</span>
        </div>}
      </section>
    </div>
  )
}

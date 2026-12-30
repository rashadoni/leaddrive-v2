"use client"

/** A tender in four questions: what, how the winner is chosen, whom and until when, and a last look before the letters go. */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Minus, Plus, Send, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { BLOCK, Picture, Pill, StepsBar } from "@/components/erp/work-parts"
import { localDay } from "@/components/record-card/look"
import { EMAIL, SupplierPick, type Chosen } from "@/components/procurement/request-card/supplier-pick"
import { QuestionsEditor, type NewQuestion } from "@/components/procurement/info/questions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { tenderProblem, type TenderCriterion, type TenderLot } from "@/lib/procurement/tender/rules"
import { TENDERS_ADDRESS, Weights, colourOf, tenderRequest, useTenderRefusal } from "./parts"

interface RequestItem { id: string; name: string; quantity: string; unit: string | null }
interface Request { id: string; number: string; title: string; status: string; items: RequestItem[] }
type Step = "what" | "how" | "ask" | "whom" | "check"
const STEPS: Step[] = ["what", "how", "ask", "whom", "check"]
const CHOICE = "rounded-2xl border-2 p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const lit = (on: boolean) => (on ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border")

export function NewTender() {
  const t = useTranslations("procurement.tenders"), tf = useTranslations("procurement.tenders.form"), ta = useTranslations("procurement.ask"), locale = useLocale(), router = useRouter(), refusal = useTenderRefusal()
  const params = useSearchParams(), asked = params?.get("request") ?? "", brought = params?.get("suppliers") ?? ""
  const [questions, setQuestions] = useState<NewQuestion[]>([])
  const [requestId, setRequestId] = useState(asked), [list, setList] = useState<Request[] | null>(null), [request, setRequest] = useState<Request | null>(null), [failed, setFailed] = useState(false)
  const [step, setStep] = useState<Step>("what"), [reached, setReached] = useState(0)
  const [title, setTitle] = useState(""), [split, setSplit] = useState<"one" | "each" | "own">("one"), [group, setGroup] = useState<Record<string, number>>({}), [names, setNames] = useState<Record<number, string>>({})
  const named = (kind: "price" | "lead" | "quality") => ({ id: kind, kind: kind === "quality" ? "people" as const : kind, name: tf(`criterion.${kind}`) })
  const presets: Record<"cheap" | "quick" | "good", TenderCriterion[]> = { cheap: [{ ...named("price"), weight: 100 }], quick: [{ ...named("price"), weight: 70 }, { ...named("lead"), weight: 30 }], good: [{ ...named("price"), weight: 60 }, { ...named("lead"), weight: 15 }, { ...named("quality"), weight: 25 }] }
  const [criteria, setCriteria] = useState<TenderCriterion[]>(presets.quick), [tune, setTune] = useState(false)
  const [chosen, setChosen] = useState<Chosen>({}), [dueDay, setDueDay] = useState(() => localDay(7)), [message, setMessage] = useState(""), [lang, setLang] = useState<"az" | "ru" | "en">("az"), [pauseDays, setPauseDays] = useState(3)
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("")

  useEffect(() => {
    if (requestId) { tenderRequest<Request>(`requests/${requestId}`).then((one) => { setRequest(one); setTitle((now) => now || one.title) }, () => setFailed(true)); return }
    tenderRequest<{ requests: Request[] }>("requests?status=open").then((out) => setList(out.requests), () => setFailed(true))
  }, [requestId])

  // From an information request: the suppliers who answered well are chosen already.
  useEffect(() => {
    const wanted = brought.split(",").filter(Boolean)
    if (wanted.length) tenderRequest<{ suppliers: { id: string; email: string | null }[] }>("suppliers?limit=200").then((out) => setChosen((now) => (Object.keys(now).length ? now : Object.fromEntries(out.suppliers.filter((one) => wanted.includes(one.id)).map((one) => [one.id, one.email ?? ""])))), () => {})
  }, [brought])

  const items = useMemo(() => request?.items ?? [], [request])
  const lots: TenderLot[] = useMemo(() => {
    if (split === "one") return [{ id: "lot-1", name: title.trim() || tf("lot", { n: 1 }), itemIds: items.map((item) => item.id) }]
    if (split === "each") return items.map((item, index) => ({ id: `lot-${index + 1}`, name: item.name.slice(0, 120), itemIds: [item.id] }))
    return [...new Set(items.map((item) => group[item.id] ?? 1))].sort((a, b) => a - b).map((n) => ({ id: `lot-${n}`, name: names[n]?.trim() || tf("lot", { n }), itemIds: items.filter((item) => (group[item.id] ?? 1) === n).map((item) => item.id) }))
  }, [split, items, title, group, names, tf])
  const total = criteria.reduce((sum, one) => sum + one.weight, 0)
  const set = (id: string, part: Partial<TenderCriterion>) => { setProblem(""); setCriteria((now) => now.map((one) => (one.id === id ? { ...one, ...part } : one))) }
  const ids = Object.keys(chosen), byMail = ids.filter((id) => chosen[id].trim())

  const wrong = (at: Step): string => {
    if (at === "what") return !title.trim() ? tf("needTitle") : ""
    if (at === "how") { const code = tenderProblem(lots, criteria, items.map((item) => item.id)); return code === "WEIGHTS" ? tf("needHundred", { sum: total }) : code ? t(`refused.${code}`) : "" }
    if (at === "whom") return ids.length < 2 ? t("refused.TWO_SUPPLIERS") : byMail.some((id) => !EMAIL.test(chosen[id].trim())) ? ta("problem.EMAIL") : !dueDay || dueDay < localDay() ? t("refused.DUE_PASSED") : ""
    return ""
  }
  const go = (to: Step) => { setProblem(""); setStep(to); window.scrollTo?.({ top: 0, behavior: "smooth" }) }
  const next = () => {
    const said = wrong(step)
    if (said) { setProblem(said); return }
    const index = STEPS.indexOf(step) + 1
    setReached(Math.max(reached, index)); go(STEPS[index])
  }
  const send = async () => {
    for (const one of STEPS) { const said = wrong(one); if (said) { setStep(one); setProblem(said); return } }
    setBusy(true); setProblem("")
    try {
      const made = await tenderRequest<{ id: string; invited: number; emailed: number }>("tenders", "POST", { requestId, title: title.trim(), lots, criteria, questions, pauseDays, suppliers: ids.map((id) => ({ supplierId: id, email: chosen[id].trim() || null })), dueDay, message: message.trim() || null, lang })
      toast.success(made.emailed === made.invited ? ta("done", { count: made.invited }) : ta("donePart", { mailed: made.emailed, hand: made.invited - made.emailed }))
      router.push(`${TENDERS_ADDRESS}/${made.id}`)
    } catch (error) { setProblem(refusal(error)); setBusy(false) }
  }
  const back = <Link href={asked ? `/procurement/requests/${asked}` : TENDERS_ADDRESS} className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{asked && request ? request.number : t("title")}</Link>
  const day = (value: string) => formatDate(new Date(`${value}T12:00:00`), locale, { day: "numeric", month: "long" })

  if (failed) return <div className="space-y-4 py-4">{back}<p className={BLOCK}>{t("failed")}</p></div>
  if (!requestId) return (
    <div className="mx-auto w-full max-w-[900px] space-y-4 py-4" data-testid="tender-pick-request">{back}<h1 className="text-2xl font-extrabold">{tf("pick")}</h1><p className="text-muted-foreground">{tf("pickText")}</p>
      {!list ? <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /> : !list.length ? <div className={cn(BLOCK, "grid justify-items-start gap-3")}><p>{tf("noRequests")}</p><Button asChild className="h-11 rounded-xl"><Link href="/procurement/requests">{tf("toRequests")}</Link></Button></div>
        : <ul className="grid gap-2.5 sm:grid-cols-2">{list.map((one) => <li key={one.id}><button type="button" className={cn(BLOCK, "w-full text-left hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} onClick={() => setRequestId(one.id)} data-testid={`tender-request-${one.id}`}><span className="text-sm text-muted-foreground">{one.number}</span><b className="block [overflow-wrap:anywhere]">{one.title}</b></button></li>)}</ul>}
    </div>
  )
  if (!request) return <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
  return (
    <div className="@container mx-auto w-full max-w-[1000px] space-y-4 py-4" data-testid="tender-new-page" data-step={step}>
      {back}
      <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{tf("title")}</h1>
      <section className={BLOCK}>
        <StepsBar steps={STEPS.map((key) => ({ key, name: tf(`step.${key}`) }))} at={step} reached={reached} onGo={go} />
        {step === "what" && <div className="grid gap-5">
          <label className="grid gap-1.5 font-semibold">{tf("name")}<Input className="h-12 rounded-xl text-base" maxLength={200} value={title} onChange={(event) => { setTitle(event.target.value); setProblem("") }} data-testid="tender-title" /></label>
          {items.length > 1 && <div><p className="mb-2 font-semibold">{tf("split")}</p><div className="grid gap-2.5 @[640px]:grid-cols-3">{(["one", "each", "own"] as const).map((one) => <button key={one} type="button" aria-pressed={split === one} className={cn(CHOICE, lit(split === one))} onClick={() => setSplit(one)} data-testid={`tender-split-${one}`}><b className="block">{tf(`splits.${one}.name`)}</b><span className="text-sm text-muted-foreground">{tf(`splits.${one}.text`)}</span></button>)}</div></div>}
          <ul className="grid gap-2.5" data-testid="tender-items">{items.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-muted/60 px-4 py-3"><span className="min-w-0 flex-1 basis-48"><b className="block [overflow-wrap:anywhere]">{item.name}</b><span className="text-sm text-muted-foreground">{Number(item.quantity)} {item.unit ?? ""}</span></span>
            {split === "own" && <span className="flex flex-wrap gap-1.5" role="group" aria-label={tf("lotOf", { name: item.name })}>{Array.from({ length: Math.min(items.length, 6) }, (_, index) => index + 1).map((n) => <button key={n} type="button" aria-pressed={(group[item.id] ?? 1) === n} onClick={() => setGroup({ ...group, [item.id]: n })} className="size-10 rounded-full border bg-card font-bold tabular-nums aria-pressed:border-transparent aria-pressed:text-white" style={(group[item.id] ?? 1) === n ? { background: colourOf(n - 1) } : undefined}>{n}</button>)}</span>}</li>)}</ul>
          {split === "own" && <div className="grid gap-2.5 @[640px]:grid-cols-2">{lots.map((lot) => { const n = Number(lot.id.slice(4)); return <label key={lot.id} className="flex items-center gap-2.5"><span className="grid size-9 shrink-0 place-items-center rounded-full font-bold text-white" style={{ background: colourOf(n - 1) }}>{n}</span><Input className="h-11 rounded-xl" maxLength={120} placeholder={tf("lot", { n })} aria-label={tf("lotName", { n })} value={names[n] ?? ""} onChange={(event) => setNames({ ...names, [n]: event.target.value })} /></label> })}</div>}
        </div>}
        {step === "how" && <div className="grid gap-5">
          <div className="grid gap-2.5 @[640px]:grid-cols-3">{(["cheap", "quick", "good"] as const).map((one) => { const on = JSON.stringify(criteria.map(({ kind, weight }) => [kind, weight])) === JSON.stringify(presets[one].map(({ kind, weight }) => [kind, weight])); return <button key={one} type="button" aria-pressed={on} className={cn(CHOICE, lit(on))} onClick={() => { setCriteria(presets[one]); setProblem("") }} data-testid={`tender-preset-${one}`}><b className="block">{tf(`preset.${one}.name`)}</b><span className="text-sm text-muted-foreground">{tf(`preset.${one}.text`)}</span></button> })}</div>
          <Weights criteria={criteria} />
          {!tune ? <Button type="button" variant="outline" className="h-11 justify-self-start rounded-xl" onClick={() => setTune(true)} data-testid="tender-tune">{tf("tune")}</Button> : <div className="grid gap-2.5" data-testid="tender-criteria">
            {criteria.map((one, index) => <div key={one.id} className="flex flex-wrap items-center gap-2.5 rounded-2xl bg-muted/60 p-3"><span className="size-3.5 rounded-full" style={{ background: colourOf(index) }} aria-hidden />
              <span className="min-w-0 flex-1 basis-48">{one.kind === "people" ? <Input className="h-11 rounded-xl bg-card" maxLength={120} value={one.name} aria-label={tf("criterionName")} onChange={(event) => set(one.id, { name: event.target.value })} /> : <b>{one.name}</b>}<span className="mt-0.5 block text-sm text-muted-foreground">{tf(`counted.${one.kind}`)}</span></span>
              <span className="flex items-center gap-1.5"><Button type="button" variant="outline" size="icon" className="size-11 rounded-xl" aria-label={tf("less", { name: one.name })} disabled={one.weight <= 5} onClick={() => set(one.id, { weight: one.weight - 5 })}><Minus className="size-4" /></Button><b className="w-14 text-center text-lg tabular-nums">{one.weight}%</b><Button type="button" variant="outline" size="icon" className="size-11 rounded-xl" aria-label={tf("more", { name: one.name })} disabled={one.weight >= 100} onClick={() => set(one.id, { weight: one.weight + 5 })}><Plus className="size-4" /></Button>
                {one.kind !== "price" && <Button type="button" variant="ghost" size="icon" className="size-11 rounded-xl" aria-label={tf("remove", { name: one.name })} onClick={() => setCriteria(criteria.filter((other) => other.id !== one.id))}><Trash2 className="size-4" /></Button>}</span></div>)}
            <div className="flex flex-wrap items-center gap-2.5">{!criteria.some((one) => one.kind === "lead") && <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setCriteria([...criteria, { ...named("lead"), weight: 10 }])}><Plus className="mr-1.5 size-4" />{tf("criterion.lead")}</Button>}{criteria.length < 8 && <Button type="button" variant="outline" className="h-11 rounded-xl" data-testid="tender-add-criterion" onClick={() => setCriteria([...criteria, { ...named("quality"), id: `own-${Math.max(0, ...criteria.map((one) => Number(/^own-(\d+)$/.exec(one.id)?.[1] ?? 0))) + 1}`, weight: 10 }])}><Plus className="mr-1.5 size-4" />{tf("addCriterion")}</Button>}<b className={cn("ml-auto text-lg tabular-nums", total !== 100 && "text-red-700 dark:text-red-300")} data-testid="tender-total">{tf("sum", { sum: total })}</b></div>
          </div>}
        </div>}
        {step === "ask" && <div className="grid gap-3" data-testid="tender-questions-step"><p className="max-w-[70ch] text-muted-foreground">{tf("askText")}</p><QuestionsEditor questions={questions} onChange={(value) => { setProblem(""); setQuestions(value) }} /></div>}
        {step === "whom" && <div className="grid gap-6">
          <SupplierPick chosen={chosen} onChange={(value) => { setChosen(value); setProblem("") }} onAdding={setAdding} />
          <div><p className="mb-2 font-semibold">{tf("until")}</p><div className="flex flex-wrap gap-2">{[3, 7, 14, 21].map((days) => <Pill key={days} on={dueDay === localDay(days)} onPress={() => { setDueDay(localDay(days)); setProblem("") }} testId={`tender-due-${days}`}>{ta("inDays", { count: days })}</Pill>)}<Input type="date" className="h-10 w-auto rounded-xl" min={localDay()} aria-label={ta("otherDay")} value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></div></div>
          <div><p className="mb-1 font-semibold">{tf("pause")}</p><p className="mb-2 text-sm text-muted-foreground">{tf("pauseText")}</p><div className="flex flex-wrap gap-2">{[0, 3, 5, 10].map((days) => <Pill key={days} on={pauseDays === days} onPress={() => setPauseDays(days)}>{days ? tf("days", { count: days }) : tf("noPause")}</Pill>)}</div></div>
        </div>}
        {step === "check" && <div className="grid gap-5" data-testid="tender-check">
          <div className="grid gap-2.5 @[640px]:grid-cols-2">
            {([["documents/mail", tf("say.mail", { count: byMail.length, hand: ids.length - byMail.length })], ["documents/sealed", tf("say.sealed", { day: day(dueDay) })], ["documents/signed", tf("say.lots", { count: lots.length })], ["documents/question", questions.length ? tf("say.questions", { count: questions.length }) : tf("say.noQuestions")], ["documents/deadline", pauseDays ? tf("say.pause", { count: pauseDays }) : tf("say.noPause")]] as const).map(([picture, text]) => <p key={picture} className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3.5 font-semibold"><Picture name={picture} size="sm" />{text}</p>)}
          </div>
          <Weights criteria={criteria} />
          <label className="grid gap-1.5 font-semibold">{ta("message")}<Textarea className="min-h-24 rounded-xl text-base font-normal" maxLength={2000} placeholder={tf("messageHint")} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
          <div><p className="mb-2 font-semibold">{ta("lang")}</p><div className="flex flex-wrap gap-2">{(["az", "ru", "en"] as const).map((one) => <Pill key={one} on={lang === one} onPress={() => setLang(one)}>{ta(`langs.${one}`)}</Pill>)}</div></div>
        </div>}
        {!adding && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {step === "what" ? <span /> : <Button type="button" variant="ghost" className="h-12 rounded-xl" onClick={() => go(STEPS[STEPS.indexOf(step) - 1])}><ArrowLeft className="mr-1.5 size-4" />{ta("back")}</Button>}
          <span className="flex flex-wrap items-center justify-end gap-3">{problem && <span role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400" data-testid="tender-problem">{problem}</span>}
            {step === "check" ? <Button type="button" className="h-12 rounded-xl px-6 text-base" disabled={busy} onClick={() => void send()} data-testid="tender-send">{busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}{tf("send")}</Button> : <Button type="button" className="h-12 rounded-xl px-6 text-base" onClick={next} data-testid="tender-next">{ta("next")}</Button>}</span>
        </div>}
      </section>
    </div>
  )
}

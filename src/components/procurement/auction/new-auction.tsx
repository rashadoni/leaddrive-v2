"use client"

/** A new auction on one page: when, by what step, whom. What will happen is said above the button. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { BLOCK, Pill } from "@/components/erp/work-parts"
import { EMAIL, SupplierPick, type Chosen } from "@/components/procurement/request-card/supplier-pick"
import { TENDERS_ADDRESS } from "@/components/procurement/tender/parts"
import { localDay, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { STEPS_PCT } from "@/lib/procurement/auction/rules"
import { auctionRequest, useAuctionRefusal } from "./parts"

interface Request { id: string; number: string; title: string; items: { id: string; name: string; quantity: string; unit: string | null }[] }
const aheadOfNow = (moment: Date | null) => moment !== null && moment.getTime() > Date.now()
const LENGTHS = [30, 60, 120, 1440] as const

export function NewAuction() {
  const t = useTranslations("procurement.auctions"), tf = useTranslations("procurement.auctions.form"), tt = useTranslations("procurement.tenders"), ta = useTranslations("procurement.ask"), router = useRouter(), refusal = useAuctionRefusal(), { moment } = useCardDays()
  const asked = useSearchParams()?.get("request") ?? ""
  const [requestId, setRequestId] = useState(asked), [list, setList] = useState<Request[] | null>(null), [request, setRequest] = useState<Request | null>(null), [failed, setFailed] = useState(false)
  const [tomorrow] = useState(() => localDay(1))
  const [title, setTitle] = useState(""), [when, setWhen] = useState<"now" | "tomorrow" | "own">("tomorrow"), [own, setOwn] = useState(() => ({ day: localDay(1), time: "11:00" })), [minutes, setMinutes] = useState<number>(60), [step, setStep] = useState<number>(1), [chosen, setChosen] = useState<Chosen>({}), [message, setMessage] = useState(""), [lang, setLang] = useState<"az" | "ru" | "en">("az")
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  useEffect(() => {
    if (requestId) { auctionRequest<Request>(`requests/${requestId}`).then((one) => { setRequest(one); setTitle((now) => now || one.title) }, () => setFailed(true)); return }
    auctionRequest<{ requests: Request[] }>("requests?status=open").then((out) => setList(out.requests), () => setFailed(true))
  }, [requestId])
  const ids = Object.keys(chosen), start = when === "now" ? null : when === "tomorrow" ? new Date(`${tomorrow}T11:00`) : own.day && own.time ? new Date(`${own.day}T${own.time}`) : null
  const send = async () => {
    const said = !title.trim() ? tt("form.needTitle") : when !== "now" && !aheadOfNow(start) ? t("refused.START_PASSED") : ids.length < 2 ? tt("refused.TWO_SUPPLIERS") : ids.some((id) => chosen[id].trim() && !EMAIL.test(chosen[id].trim())) ? ta("problem.EMAIL") : ""
    if (said) { setProblem(said); return }
    setBusy(true); setProblem("")
    try {
      const made = await auctionRequest<{ id: string; invited: number; emailed: number }>("auctions", "POST", { requestId, title: title.trim(), startAt: start?.toISOString() ?? null, minutes, stepPct: step, suppliers: ids.map((id) => ({ supplierId: id, email: chosen[id].trim() || null })), message: message.trim() || null, lang })
      toast.success(made.emailed === made.invited ? ta("done", { count: made.invited }) : ta("donePart", { mailed: made.emailed, hand: made.invited - made.emailed })); router.push(`/procurement/auctions/${made.id}`)
    } catch (error) { setProblem(refusal(error)); setBusy(false) }
  }
  const back = <Link href={asked ? `/procurement/requests/${asked}` : TENDERS_ADDRESS} className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{asked && request ? request.number : tt("title")}</Link>
  if (failed) return <div className="space-y-4 py-4">{back}<p className={BLOCK}>{t("failed")}</p></div>
  if (!requestId) return (
    <div className="mx-auto w-full max-w-[900px] space-y-4 py-4" data-testid="auction-pick-request">{back}<h1 className="text-2xl font-extrabold">{tt("form.pick")}</h1><p className="text-muted-foreground">{tt("form.pickText")}</p>
      {!list ? <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /> : !list.length ? <div className={cn(BLOCK, "grid justify-items-start gap-3")}><p>{tt("form.noRequests")}</p><Button asChild className="h-11 rounded-xl"><Link href="/procurement/requests">{tt("form.toRequests")}</Link></Button></div>
        : <ul className="grid gap-2.5 sm:grid-cols-2">{list.map((one) => <li key={one.id}><button type="button" className={cn(BLOCK, "w-full text-left hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")} onClick={() => setRequestId(one.id)}><span className="text-sm text-muted-foreground">{one.number}</span><b className="block [overflow-wrap:anywhere]">{one.title}</b></button></li>)}</ul>}
    </div>
  )
  if (!request) return <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
  const head = (text: string, more?: string) => <div className="mb-2.5"><b className="text-lg leading-tight">{text}</b>{more && <p className="text-sm text-muted-foreground">{more}</p>}</div>
  return (
    <div className="@container mx-auto w-full max-w-[1000px] space-y-4 py-4" data-testid="auction-new-page">
      {back}
      <div><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{tf("title")}</h1><p className="max-w-[70ch] text-muted-foreground">{tf("text")}</p></div>
      <section className={cn(BLOCK, "grid gap-6")}>
        <label className="grid gap-1.5 font-semibold">{tf("name")}<Input className="h-12 rounded-xl text-base" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} data-testid="auction-title" /></label>
        <p className="text-sm text-muted-foreground">{request.items.map((item) => `${item.name} — ${Number(item.quantity)} ${item.unit ?? ""}`.trim()).join(" · ")}</p>
        <div>{head(tf("when"))}<div className="flex flex-wrap items-center gap-2">{(["now", "tomorrow", "own"] as const).map((one) => <Pill key={one} on={when === one} onPress={() => { setWhen(one); setProblem("") }} testId={`auction-when-${one}`}>{tf(`starts.${one}`)}</Pill>)}{when === "own" && <><Input type="date" className="h-11 w-44 rounded-xl" min={localDay()} aria-label={tf("day")} value={own.day} onChange={(event) => setOwn({ ...own, day: event.target.value })} data-testid="auction-day" /><Input type="time" className="h-11 w-32 rounded-xl" aria-label={tf("hour")} value={own.time} onChange={(event) => setOwn({ ...own, time: event.target.value })} data-testid="auction-hour" /></>}</div></div>
        <div>{head(tf("length"), tf("lengthText"))}<div className="flex flex-wrap gap-2">{LENGTHS.map((one) => <Pill key={one} on={minutes === one} onPress={() => setMinutes(one)} testId={`auction-length-${one}`}>{tf(`lengths.${one}`)}</Pill>)}</div></div>
        <div>{head(tf("step"), tf("stepText"))}<div className="flex flex-wrap gap-2">{STEPS_PCT.map((one) => <Pill key={one} on={step === one} onPress={() => setStep(one)} testId={`auction-step-${one}`}>{one}%</Pill>)}</div></div>
        <div>{head(tf("whom"))}<SupplierPick chosen={chosen} onChange={(value) => { setChosen(value); setProblem("") }} onAdding={setAdding} /></div>
        <label className="grid gap-1.5 font-semibold">{ta("message")}<Textarea className="min-h-20 rounded-xl text-base font-normal" maxLength={2000} placeholder={tt("form.messageHint")} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
        <div><p className="mb-2 font-semibold">{ta("lang")}</p><div className="flex flex-wrap gap-2">{(["az", "ru", "en"] as const).map((one) => <Pill key={one} on={lang === one} onPress={() => setLang(one)}>{ta(`langs.${one}`)}</Pill>)}</div></div>
        {!adding && <div className="grid gap-3 border-t pt-4 @[640px]:flex @[640px]:items-center @[640px]:justify-between"><p className="text-muted-foreground" data-testid="auction-says">{tf("says", { count: ids.length, start: start && !Number.isNaN(start.getTime()) ? moment(start.toISOString()) : tf("atOnce"), length: tf(`lengths.${minutes as 30}`) })}</p><span className="grid gap-2 @[640px]:justify-items-end">{problem && <span role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400" data-testid="auction-problem">{problem}</span>}<Button type="button" className="h-12 rounded-xl px-6 text-base" disabled={busy} onClick={() => void send()} data-testid="auction-send">{busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}{tf("send")}</Button></span></div>}
      </section>
    </div>
  )
}

"use client"

/** One request: what is asked, who has decided and who is next, what was said. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { BellRing, Check, Clock, Loader2, MessageCircle, Paperclip, Send, Undo2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { RequestDecision } from "@/components/requests/request-decision"
import { REQUEST_STATUS_CLASS } from "@/components/requests/shared"
import { Avatar, Problem, StatusDot } from "@/components/signatures/shared"
import { useDayText } from "@/components/signatures/signature-list"
import { formatDateTime } from "@/lib/format-date"
import { amountLabel, dayLabel, periodLabel, requestHeading, workingDaysLabel } from "@/lib/requests/text"
import { announceRequestsChanged } from "@/lib/requests/requests-changed"
import type { RequestStepView, RequestView } from "@/lib/requests/view"
import { cn } from "@/lib/utils"

const STEP = {
  approved: { bar: "bg-green-600", text: "text-green-700 dark:text-green-400", icon: Check },
  rejected: { bar: "bg-red-600", text: "text-red-700 dark:text-red-400", icon: X },
  active: { bar: "bg-amber-500", text: "text-amber-700 dark:text-amber-400", icon: Clock },
  waiting: { bar: "bg-muted-foreground/25", text: "text-muted-foreground", icon: Clock },
  closed: { bar: "bg-muted-foreground/25", text: "text-muted-foreground", icon: Clock },
} as const
const EVENT_ICON = { submitted: Send, approved: Check, rejected: X, question: MessageCircle, answer: MessageCircle, withdrawn: Undo2, reminded: BellRing } as const

function Step({ step }: { step: RequestStepView }) {
  const t = useTranslations("requests")
  const day = useDayText()
  const look = STEP[step.status]
  const who = step.decidedBy ? (step.decidedBy.name ?? "—") : step.people.map((p) => p.name ?? "—").join(` ${t("or")} `)
  return (
    <li className="min-w-0 flex-1 basis-44" data-testid={`request-step-${step.status}`}>
      <span className={cn("block h-1 rounded-full", look.bar)} aria-hidden />
      <look.icon className={cn("mt-3 h-4 w-4", look.text)} aria-hidden />
      <p className="mt-1 break-words text-sm font-semibold">{who}</p>
      <p className={cn("text-xs", look.text)}>{t(`step_${step.status}`)}{step.decidedAt ? `, ${day(step.decidedAt, true)}` : ""}</p>
      {step.onBehalfOf && <p className="text-xs text-muted-foreground">{t("onBehalfOf", { name: step.onBehalfOf.name ?? "—" })}</p>}
    </li>
  )
}

export function RequestPage({ id }: { id: string }) {
  const t = useTranslations("requests")
  const locale = useLocale()
  const [request, setRequest] = useState<RequestView | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading")
  const [answer, setAnswer] = useState("")
  const [empty, setEmpty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/requests/${encodeURIComponent(id)}`)
      if (res.status === 404) return setState("missing")
      const body = await res.json()
      if (!res.ok || !body?.data) return setState("failed")
      setRequest(body.data)
      setState("ready")
    } catch {
      setState("failed")
    }
  }, [id])
  useEffect(() => { void load() }, [load])

  const act = async (path: "answer" | "withdraw") => {
    if (busy) return
    if (path === "answer" && !answer.trim()) return setEmpty(true)
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/requests/${id}/${path}`, { method: "POST", ...(path === "answer" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: answer }) } : {}) })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data) {
        setRequest(body.data)
        setAnswer("")
        setAsking(false)
        toast.success(t(path === "answer" ? "doneAnswered" : "doneWithdrawn"))
        announceRequestsChanged()
      } else {
        toast.error(t(body?.code === "ALREADY_DECIDED" ? "refusal_ALREADY_DECIDED" : "failed"))
        await load()
      }
    } catch {
      toast.error(t("failed"))
    }
    setBusy(false)
  }

  if (state !== "ready" || !request) {
    return (
      <div className="flex-1 p-6">
        {state === "loading" ? <Loader2 className="mx-auto mt-16 h-6 w-6 animate-spin text-muted-foreground" /> : (
          <div className="mx-auto mt-16 max-w-md space-y-3 text-center" data-testid={`request-${state}`}>
            <p className="font-semibold">{t(state === "missing" ? "missing" : "loadFailed")}</p>
            {state === "failed" ? <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button> : <Button asChild variant="outline"><Link href="/requests">{t("title")}</Link></Button>}
          </div>
        )}
      </div>
    )
  }

  const year = new Date().getFullYear()
  const facts: Array<[string, React.ReactNode]> = []
  if (request.periodStart && request.periodEnd) {
    facts.push([t("field_period"), `${periodLabel(locale, request.periodStart, request.periodEnd, year, { start: request.startTime, end: request.endTime })}${request.startTime ? "" : ` · ${workingDaysLabel(locale, request.periodStart, request.periodEnd)}`}`])
  }
  if (request.date) facts.push([t("field_date"), dayLabel(locale, request.date, year)])
  if (request.customer) facts.push([t("field_customer"), <Link key="c" className="text-primary hover:underline" href={`/${request.customer.kind === "company" ? "companies" : "contacts"}/${request.customer.id}`}>{request.customer.name}</Link>])

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        title={requestHeading(locale, request)}
        description={
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <Link href="/requests" className="text-primary hover:underline">{t("title")}</Link> / {t("numberOf", { number: request.number })} · <StatusDot className={REQUEST_STATUS_CLASS[request.status]}>{t(`status_${request.status}`)}</StatusDot>
          </p>
        }
        actions={
          <>
            {request.may.withdraw && !asking && (
              <Hint text={t("withdrawHint")}><Button type="button" variant="outline" onClick={() => setAsking(true)} data-testid="request-withdraw"><Undo2 /> {t("withdraw")}</Button></Hint>
            )}
          </>
        }
      />
      {asking && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
          <span className="flex-1">{t("withdrawAsk")}</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act("withdraw")} data-testid="request-withdraw-yes">{t("withdrawYes")}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>{t("withdrawNo")}</Button>
        </div>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="space-y-5 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm"><Avatar name={request.author.name ?? "—"} /> {request.author.name ?? "—"}</p>
            {request.amount !== null && request.currency && <p className="text-2xl font-bold tabular-nums">{amountLabel(locale, request.amount, request.currency)}</p>}
          </div>
          <ol className="flex flex-wrap gap-3">{request.steps.map((step) => <Step key={step.id} step={step} />)}</ol>
          <RequestDecision request={request} onDone={(next) => (next ? setRequest(next) : void load())} />
          {facts.length > 0 && (
            <dl className="divide-y border-t text-sm">
              {facts.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>)}
            </dl>
          )}
          {request.items.length > 0 && (
            <div className="text-sm">
              <h2 className="font-semibold">{t("field_items")}</h2>
              <ul className="mt-2 divide-y border-y">{request.items.map((item, i) => <li key={i} className="flex justify-between gap-4 py-2"><span className="break-words">{item.name}</span><span className="tabular-nums">{item.quantity}</span></li>)}</ul>
            </div>
          )}
          {request.note && <div className="text-sm"><h2 className="font-semibold">{t("field_note")}</h2><p className="mt-1 whitespace-pre-wrap break-words">{request.note}</p></div>}
          {request.files.length > 0 && (
            <div className="text-sm">
              <h2 className="font-semibold">{t("field_file")}</h2>
              <ul className="mt-2 space-y-1.5">{request.files.map((file) => <li key={file.id}><a className="inline-flex items-center gap-1.5 break-all text-primary hover:underline" href={`/api/v1/requests/${request.id}/files/${file.id}`} target="_blank" rel="noreferrer"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /> {file.fileName}</a></li>)}</ul>
            </div>
          )}
        </section>
        <section className="rounded-xl border bg-card p-5 text-sm">
          <h2 className="font-semibold">{t("history")}</h2>
          <ul className="mt-3 divide-y">
            {request.events.map((event) => {
              const Icon = EVENT_ICON[event.kind as keyof typeof EVENT_ICON] ?? Clock
              return (
                <li key={event.id} className="flex gap-3 py-3 first:pt-0">
                  <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", event.kind === "approved" ? "text-green-700 dark:text-green-400" : event.kind === "rejected" ? "text-red-700 dark:text-red-400" : "text-muted-foreground")} aria-hidden />
                  <div className="min-w-0">
                    <p className="break-words font-medium">{t(`event_${event.kind}`, { name: event.person?.name ?? "—" })}</p>
                    {event.text && <p className="whitespace-pre-wrap break-words">{event.text}</p>}
                    <p className="text-xs text-muted-foreground">{formatDateTime(event.at, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}{event.via === "telegram" ? ` · ${t("viaTelegram")}` : ""}</p>
                  </div>
                </li>
              )
            })}
          </ul>
          {request.may.answer && (
            <div className="mt-3 space-y-2 border-t pt-4">
              <Textarea rows={3} maxLength={2000} value={answer} aria-label={t("answerLabel")} placeholder={t("answerLabel")} aria-invalid={empty && !answer.trim()} onChange={(e) => setAnswer(e.target.value)} data-testid="request-answer" />
              {empty && !answer.trim() && <Problem text={t("answerRequired")} />}
              <Button type="button" disabled={busy} onClick={() => void act("answer")} data-testid="request-answer-send">{busy ? <Loader2 className="animate-spin" /> : <Send />} {t("answerSend")}</Button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

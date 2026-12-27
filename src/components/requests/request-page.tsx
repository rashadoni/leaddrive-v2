"use client"

/** One request: what is asked, who has decided and who is next, what was said. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Banknote, BellRing, Check, Clock, FileDown, Loader2, MessageCircle, PackageCheck, Paperclip, PenLine, Send, Undo2, X } from "lucide-react"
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
import { accessibleNavItems, orgFromSession } from "@/lib/nav-items"
import { checkPermission, type Role } from "@/lib/permissions"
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
const EVENT_ICON = { submitted: Send, approved: Check, rejected: X, question: MessageCircle, answer: MessageCircle, withdrawn: Undo2, reminded: BellRing, payment_order: Banknote, purchase_request: PackageCheck, sign_document: PenLine } as const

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

/** The draft an approval prepared lives in another section: its link is for those who can open that section. */
const OUTCOME_HOME = { payment_order: { page: "/finance", href: (id: string) => `/finance/pay/order-${id}` }, purchase_request: { page: "/procurement/requests", href: (id: string) => `/procurement/requests/${id}` } } as const

export function RequestPage({ id }: { id: string }) {
  const t = useTranslations("requests")
  const locale = useLocale()
  const [request, setRequest] = useState<RequestView | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading")
  const [answer, setAnswer] = useState("")
  const [empty, setEmpty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const router = useRouter()
  const { data: session } = useSession()
  const opens = (page: string) => accessibleNavItems(orgFromSession(session?.user)).some((item) => item.href === page)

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

  const sign = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/requests/${id}/sign`, { method: "POST" })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data?.id) return router.push(`/signatures/${body.data.id}`) // busy until the page opens
      toast.error(t("failed"))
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

  const role = (session?.user as { role?: string } | undefined)?.role
  const maySign = request.may.sign && opens("/signatures") && checkPermission((role || "viewer") as Role, "signatures", "write")
  const home = request.outcome ? OUTCOME_HOME[request.outcome.kind] : null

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
            <Hint text={t("pdfHint")}><Button asChild variant="outline"><a href={`/api/v1/requests/${request.id}/pdf?lang=${locale}`} target="_blank" rel="noreferrer" data-testid="request-pdf"><FileDown /> PDF</a></Button></Hint>
            {maySign && (
              <Hint text={t("signHint")}><Button type="button" variant="outline" disabled={busy} onClick={() => void sign()} data-testid="request-sign">{busy ? <Loader2 className="animate-spin" /> : <PenLine />} {t(request.signDocumentId ? "signOpen" : "signSend")}</Button></Hint>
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
          {request.after && (request.status === "pending" || request.outcome) && (
            <p className="rounded-lg border bg-muted/40 px-4 py-3 text-sm" data-testid="request-outcome">
              {request.outcome ? t(`outcome_${request.outcome.kind}`, { number: request.outcome.number }) : t(`after_${request.after}`)}
              {request.outcome && home && opens(home.page) && <> <Link href={home.href(request.outcome.id)} className="text-primary hover:underline">{t("open")}</Link></>}
            </p>
          )}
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
                    <p className="break-words font-medium">{t(`event_${event.kind}`, { name: event.person?.name ?? "—", number: event.text ?? "" })}</p>
                    {event.text && event.kind !== "payment_order" && event.kind !== "purchase_request" && <p className="whitespace-pre-wrap break-words">{event.text}</p>}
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

"use client"

/** «Bizə yazın»: we have paid, we will pay on this day, or a question — and what the page says once one of them is sent. */
import { useEffect, useRef, useState } from "react"
import { CheckCircle2, Loader2, Paperclip, Send, X } from "lucide-react"
import { ANSWER_FILE_MAX, dayAfter, PAID_BACK_DAYS, PROMISE_DAYS, PROMISE_OFFER, QUESTION_MAX, type AnswerKind, type InvoiceAnswer } from "@/lib/invoices/answers"
import { cn } from "@/lib/utils"
import { Card, Choice, INPUT, LINK, MAIN, MUTED, Picture, PLAIN, RING, SOFT, usePageWords } from "./kit"

const PICTURE: Record<AnswerKind, string> = { paid: "/icons/documents/signed.svg", later: "/icons/documents/deadline.svg", question: "/icons/kabinet/ask.svg" }
const KINDS: AnswerKind[] = ["paid", "later", "question"]
const REFUSED = new Set(["DAY", "TEXT", "FILE_SIZE", "FILE_TYPE", "NOT_OPEN", "TOO_MANY", "SLOW"])

/** Sends to the page's own address and says what came of it: null — it is kept. */
async function send(token: string, form: FormData | null): Promise<string | null> {
  try {
    const response = await fetch(`/api/v1/public/invoices/${encodeURIComponent(token)}/answers`, form ? { method: "POST", body: form } : { method: "DELETE" })
    if (response.ok) return null
    const body = await response.json().catch(() => ({})) as { code?: string }
    return body.code && REFUSED.has(body.code) ? body.code : "other"
  } catch {
    return "other"
  }
}

export function Tell({ token, today, start, kinds = KINDS, title, onSent }: { token: string; today: string; /** Open at once. */ start?: AnswerKind | null; kinds?: AnswerKind[]; title?: string; onSent: () => void | Promise<void> }) {
  const { t, day } = usePageWords()
  const [kind, setKind] = useState<AnswerKind | null>(start ?? null)
  const [paidOn, setPaidOn] = useState(today)
  const [paidOther, setPaidOther] = useState(false)
  const offers = PROMISE_OFFER.map((days) => dayAfter(today, days))
  const [payOn, setPayOn] = useState(offers[1])
  const [payOther, setPayOther] = useState(false)
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (kind) form.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }, [kind])

  async function submit() {
    if (busy || !kind) return
    if (kind === "question" && !text.trim()) return setProblem("TEXT")
    const body = new FormData()
    body.set("kind", kind)
    if (kind === "question") body.set("text", text)
    else body.set("day", kind === "paid" ? paidOn : payOn)
    if (kind === "paid" && file) body.set("file", file)
    setBusy(true)
    setProblem(null)
    const refused = await send(token, body)
    if (refused) setProblem(refused)
    else await onSent()
    setBusy(false)
  }
  function choose(picked: File | null) {
    setProblem(picked && picked.size > ANSWER_FILE_MAX ? "FILE_SIZE" : null)
    setFile(picked && picked.size <= ANSWER_FILE_MAX ? picked : null)
    if (picker.current) picker.current.value = ""
  }

  return (
    <Card title={title ?? t("tell")} testId="invoice-tell">
      {kinds.length > 1 && (
        <div className="grid grid-cols-3 gap-2.5">
          {kinds.map((one) => (
            <button
              key={one} type="button" aria-pressed={kind === one} data-testid={`say-${one}`} onClick={() => { setKind(kind === one ? null : one); setProblem(null) }}
              className={cn("grid justify-items-center gap-1.5 rounded-[17px] border border-[var(--ed)] bg-[var(--cd)] px-1.5 py-3 text-center text-[13.5px] font-bold leading-tight transition-colors hover:border-[var(--tx)] aria-pressed:border-[var(--tx)] aria-pressed:bg-[color-mix(in_srgb,var(--sheet)_9%,var(--cd))] aria-pressed:shadow-[inset_0_0_0_1px_var(--tx)] @[480px]:px-2.5 @[480px]:text-[14.5px]", RING)}
            ><Picture src={PICTURE[one]} />{t(`say.${one}`)}</button>
          ))}
        </div>
      )}
      {kind && (
        <form ref={form} className="grid scroll-mb-4 gap-3" data-testid="invoice-tell-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
          {kind === "paid" && (
            <>
              <fieldset className="grid gap-2">
                <legend className="mb-2 font-semibold">{t("whenPaid")}</legend>
                <div className="flex flex-wrap gap-2">
                  <Choice on={!paidOther && paidOn === today} onPress={() => { setPaidOther(false); setPaidOn(today) }}>{t("today")}</Choice>
                  <Choice on={!paidOther && paidOn === dayAfter(today, -1)} onPress={() => { setPaidOther(false); setPaidOn(dayAfter(today, -1)) }}>{t("yesterday")}</Choice>
                  <Choice on={paidOther} onPress={() => setPaidOther(true)}>{t("otherDay")}</Choice>
                </div>
              </fieldset>
              {paidOther && <input type="date" aria-label={t("day")} className={INPUT} value={paidOn} min={dayAfter(today, -PAID_BACK_DAYS)} max={today} onChange={(event) => setPaidOn(event.target.value)} />}
              <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-hidden accept=".pdf,application/pdf,image/jpeg,image/png,image/webp" data-testid="invoice-answer-file" onChange={(event) => choose(event.target.files?.[0] ?? null)} />
              {file
                ? <p className={cn("flex min-h-12 items-center gap-2.5 rounded-xl py-1 pl-3.5 pr-1", SOFT)}><Paperclip aria-hidden className="h-[18px] w-[18px] shrink-0" /><span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{file.name}</span><button type="button" onClick={() => choose(null)} className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-[var(--rw)]", RING)} aria-label={t("detach")}><X aria-hidden className="h-5 w-5" /></button></p>
                : <div className="grid gap-1"><button type="button" className={cn(PLAIN, "justify-self-start")} onClick={() => picker.current?.click()}><Paperclip aria-hidden />{t("attach")}</button><small className={cn("text-[13.5px]", MUTED)}>{t("attachText")}</small></div>}
            </>
          )}
          {kind === "later" && (
            <>
              <fieldset className="grid gap-2">
                <legend className="mb-2 font-semibold">{t("whenPay")}</legend>
                <div className="flex flex-wrap gap-2">
                  {offers.map((one) => <Choice key={one} on={!payOther && payOn === one} onPress={() => { setPayOther(false); setPayOn(one) }}>{day(one, today)}</Choice>)}
                  <Choice on={payOther} onPress={() => setPayOther(true)}>{t("otherDay")}</Choice>
                </div>
              </fieldset>
              {payOther && <input type="date" aria-label={t("day")} className={INPUT} value={payOn} min={today} max={dayAfter(today, PROMISE_DAYS)} onChange={(event) => setPayOn(event.target.value)} />}
              <p className={cn("text-sm", MUTED)}>{t("noReminders")}</p>
            </>
          )}
          {kind === "question" && <textarea rows={3} maxLength={QUESTION_MAX} className={INPUT} aria-label={t("question")} placeholder={t("questionHint")} value={text} aria-invalid={problem === "TEXT" || undefined} onChange={(event) => { setText(event.target.value); setProblem(null) }} />}
          {problem && <p role="alert" className="font-semibold text-red-700 dark:text-red-300">{t(`refused.${problem}`)}</p>}
          <button type="submit" className={MAIN} disabled={busy} data-testid="invoice-tell-send">{busy ? <><Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />{t("sending")}</> : <><Send aria-hidden />{t("send")}</>}</button>
        </form>
      )}
      {!kind && problem && <p role="alert" className="font-semibold text-red-700 dark:text-red-300">{t(`refused.${problem}`)}</p>}
    </Card>
  )
}

/** Their word on the money, as the page keeps it — and what the company wrote back to «we have paid». */
export function Said({ token, today, seller, word, onChange, onAgain }: { token: string; today: string; seller: string; word: InvoiceAnswer; onChange: () => void | Promise<void>; onAgain: () => void }) {
  const { t, day } = usePageWords()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const on = word.day ? day(word.day, today) : ""
  if (word.state === "answered") {
    return (
      <Card title={t("say.paid")} testId="invoice-said">
        <Talk mine={t("said.mine", { day: on })} seller={seller} reply={word.reply} />
        <div><button type="button" className={PLAIN} onClick={onAgain}>{t("said.again")}</button></div>
      </Card>
    )
  }
  const undo = async () => {
    setBusy(true)
    const refused = await send(token, null)
    if (refused) setProblem(refused)
    else await onChange()
    setBusy(false)
  }
  return (
    <Card testId="invoice-said">
      <div className="grid grid-cols-[42px_minmax(0,1fr)] items-start gap-x-3.5 gap-y-1" role="status">
        <Picture src={PICTURE[word.kind]} className="h-[42px] w-[42px]" />
        <h2 className="self-center text-lg font-extrabold leading-snug tracking-tight">{word.kind === "paid" ? t("said.paidTitle") : t("said.laterTitle", { day: on })}</h2>
        <p className={cn("col-start-2 leading-normal", MUTED)}>{word.kind === "paid" ? t("said.paidText", { day: on }) : t("said.laterText")}</p>
        {word.file && <p className="col-start-2 mt-1 flex items-center gap-2 font-semibold [overflow-wrap:anywhere]"><CheckCircle2 aria-hidden className="h-[18px] w-[18px] shrink-0 text-[var(--tx)]" />{t("said.file", { name: word.file })}</p>}
        {problem && <p role="alert" className="col-start-2 font-semibold text-red-700 dark:text-red-300">{t(`refused.${problem}`)}</p>}
        <button type="button" className={cn(LINK, "col-start-2 justify-self-start")} disabled={busy} onClick={() => void undo()} data-testid="invoice-said-change">{t("said.change")}</button>
      </div>
    </Card>
  )
}

function Talk({ mine, seller, reply }: { mine: string; seller: string; reply: string | null }) {
  return (
    <div className="grid gap-2">
      <p className={cn("max-w-[92%] justify-self-end whitespace-pre-line rounded-2xl rounded-br-[5px] px-4 py-2.5 [overflow-wrap:anywhere]", SOFT)}>{mine}</p>
      {reply && <p className="max-w-[92%] justify-self-start whitespace-pre-line rounded-2xl rounded-bl-[5px] bg-[var(--rw)] px-4 py-2.5 [overflow-wrap:anywhere]"><small className={cn("block text-[13px]", MUTED)}>{seller}</small>{reply}</p>}
    </div>
  )
}

export function Questions({ seller, questions, onAsk }: { seller: string; questions: InvoiceAnswer[]; /** Null — nothing more is asked here. */ onAsk: (() => void) | null }) {
  const { t } = usePageWords()
  if (questions.length === 0) return null
  return (
    <Card title={t("questions")} testId="invoice-questions">
      {[...questions].reverse().map((one) => <Talk key={one.id} mine={one.text ?? ""} seller={seller} reply={one.reply} />)}
      {questions.some((one) => one.state === "open") && <p className={cn("text-sm", MUTED)}>{t("waits")}</p>}
      {onAsk && <div><button type="button" className={PLAIN} onClick={onAsk}>{t("askMore")}</button></div>}
    </Card>
  )
}

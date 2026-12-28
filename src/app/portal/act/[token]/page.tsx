"use client"

/**
 * The act of reconciliation a customer opens from its link (docs/mockups/customer-reconciliation). In the company's own
 * look: what is owed by its books, the answer right under it — everything is right, or what does not match — and every
 * invoice and payment below.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { useParams } from "next/navigation"
import { Check, Download, Loader2, Paperclip, Send, X } from "lucide-react"
import { Card, INPUT, MAIN, MUTED, PAGE, PLAIN, RING, SOFT, usePageWords } from "@/components/invoices/public/kit"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { sheetDay } from "@/lib/invoices/sheet-words"
import { typedNumber } from "@/lib/clm/contract-documents"
import { ANSWER_FILE_MAX } from "@/lib/invoices/answers"
import { sheetHex, sheetLetter } from "@/lib/invoices/look"
import type { PublicAct } from "@/lib/invoices/reconcile/acts"
import { ANSWER_KINDS, NAME_MAX, type AnswerKind } from "@/lib/invoices/reconcile/rules"
import { cn } from "@/lib/utils"

const REFUSED = new Set(["NAME", "SUM", "INVOICE", "SAME", "FILE_SIZE", "FILE_TYPE", "NOT_OPEN", "SLOW"])
const TILE = cn("grid content-start gap-0.5 rounded-[17px] border border-[var(--ed)] bg-[var(--cd)] px-4 py-3.5 text-left transition-colors hover:border-[var(--tx)] aria-pressed:border-[var(--tx)] aria-pressed:bg-[color-mix(in_srgb,var(--sheet)_9%,var(--cd))] aria-pressed:shadow-[inset_0_0_0_1px_var(--tx)]", RING)

function useActWords() {
  const t = useTranslations("actPage")
  const { locale, money, day } = usePageWords()
  const today = new Date().toLocaleDateString("en-CA")
  return { t, locale, money, /** A moment is said by the reader's own clock. */ day: (value: string) => day(value.length === 10 ? value : new Date(value).toLocaleDateString("en-CA"), today), 
    /** «2 fev»: the lines of a period stand under one another; its year is in the title. */
    short: (value: string) => formatDate(`${value}T00:00:00.000Z`, locale === "en" ? "en-GB" : locale, { day: "numeric", month: "short", timeZone: "UTC" }).replace(/\.$/, ""),
    full: (value: string) => sheetDay(value, locale),
    /** «354 ₼» for what is looked at. */ round: (amount: number, currency: string) => money(amount, currency).replace(/[.,]00(?=\u00a0)/, "") }
}

export default function PublicActPage() {
  const { token } = useParams<{ token: string }>()
  const { t, locale } = useActWords()
  const [act, setAct] = useState<PublicAct | null>(null)
  const [state, setState] = useState<"loading" | "shown" | "missing">("loading")
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/v1/public/reconcile/${encodeURIComponent(token)}`, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body.success) return setState("missing")
      setAct(body.data)
      setState("shown")
    } catch {
      setState((now) => (now === "shown" ? now : "missing"))
    }
  }, [token])
  useEffect(() => { void load() }, [load])
  return (
    <main lang={locale} style={{ "--sheet": act?.seller.color ?? sheetHex(null) } as CSSProperties} className={cn("@container min-h-screen bg-[var(--pg)] text-base text-[var(--ik)]", PAGE)}>
      <div className="mx-auto grid w-full max-w-[760px] gap-3.5 px-3.5 pb-12 pt-4 @[840px]:pt-[26px]">
        {act ? <Body act={act} token={token} reload={load} />
          : state === "missing"
            ? <div role="alert" className="mx-auto mt-10 w-full max-w-lg"><Card title={t("notFoundTitle")}><p className={MUTED}>{t("notFoundText")}</p></Card></div>
            : <p aria-busy="true" className={cn("flex min-h-[50vh] items-center justify-center gap-2.5", MUTED)}><Loader2 aria-hidden className="h-5 w-5 animate-spin motion-reduce:animate-none" />{t("loading")}</p>}
      </div>
    </main>
  )
}

function Body({ act, token, reload }: { act: PublicAct; token: string; reload: () => Promise<void> }) {
  const { t, locale, money, short, full, round } = useActWords()
  const { seller, closing, currency } = act
  /** The invoice being pointed at stands out in the list. */
  const [pointed, setPointed] = useState<string | null>(null)
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5" data-testid="public-act">
        {seller.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={seller.logo} alt="" className="max-h-[52px] max-w-[150px] rounded-lg bg-white object-contain" />
          : <span aria-hidden className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-[15px] bg-[var(--sheet)] text-[23px] font-extrabold text-white">{sheetLetter(seller.name)}</span>}
        <div className="min-w-0 flex-[1_1_130px]"><b className="block text-[17px] font-extrabold leading-snug tracking-tight [overflow-wrap:anywhere]">{seller.name}</b><span className={cn("block text-sm [overflow-wrap:anywhere]", MUTED)}>{t("for", { name: act.customer })}</span></div>
        <nav aria-label={t("language")} className="flex gap-0.5 rounded-xl bg-[var(--rw)] p-1">
          {(["az", "ru", "en"] as const).map((one) => <a key={one} href={`/portal/act/${encodeURIComponent(token)}?lang=${one}`} hrefLang={one} aria-current={locale === one ? "true" : undefined} className={cn("grid min-h-10 min-w-11 place-items-center rounded-lg px-2.5 text-sm font-semibold uppercase aria-[current=true]:bg-[var(--ik)] aria-[current=true]:text-[var(--pg)]", RING)}>{one}</a>)}
        </nav>
      </header>
      <section data-testid="act-sum" className="grid gap-1.5 rounded-3xl bg-[var(--sheet)] p-5 text-white shadow-[0_24px_40px_-30px_#000] @[840px]:px-[26px] @[840px]:py-6">
        <p>{t("title", { day: full(act.to) })}</p>
        <h1 className="text-[38px] font-extrabold leading-[1.1] tracking-[-0.03em] [overflow-wrap:anywhere] @[840px]:text-[44px]">{closing === 0 ? t("none") : money(Math.abs(closing), currency)}</h1>
        <p>{t(closing > 0 ? "owes" : closing < 0 ? "owed" : "even")}</p>
      </section>
      {act.state === "open" ? <Ask act={act} token={token} onSent={reload} onPoint={setPointed} /> : <Said act={act} />}
      <Card title={t("lines")} testId="act-lines">
        <ol>
          <Line day={short(act.from)} name={t("opening")} sum={round(act.opening, currency)} strong />
          {act.lines.length === 0 && <li className={cn("border-b border-[var(--ln)] py-3", MUTED)}>{t("noLines")}</li>}
          {act.lines.map((move) => <Line key={move.id} day={short(move.day)} name={t(`move.${move.kind}`, { number: move.number ?? "" })} sum={`${move.kind === "invoice" ? "+" : "−"}${round(move.amount, currency)}`} green={move.kind !== "invoice"} hot={pointed === move.id} />)}
          <Line day={short(act.to)} name={t("closing")} sum={round(closing, currency)} strong />
        </ol>
        <a href={`/api/v1/public/reconcile/${encodeURIComponent(token)}/pdf?lang=${locale}`} download className={cn(PLAIN, "justify-self-start")} data-testid="act-pdf"><Download aria-hidden />{t("pdf")}</a>
      </Card>
    </>
  )
}

function Line({ day, name, sum, strong, green, hot }: { day: string; name: string; sum: string; strong?: boolean; green?: boolean; hot?: boolean }) {
  return (
    <li className={cn("grid grid-cols-[58px_minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-[var(--ln)] py-2.5 last:border-0", strong && "font-bold", hot && "rounded-lg bg-[color-mix(in_srgb,var(--sheet)_12%,var(--cd))]")} data-testid="act-line">
      <time className={cn("whitespace-nowrap text-[14px] font-normal", MUTED)}>{day}</time><span className="[overflow-wrap:anywhere]">{name}</span><span className={cn("whitespace-nowrap font-semibold tabular-nums", green && "text-[#0b6b41] dark:text-[#8be0b3]")}>{sum}</span>
    </li>
  )
}

function Ask({ act, token, onSent, onPoint }: { act: PublicAct; token: string; onSent: () => Promise<void>; onPoint: (id: string | null) => void }) {
  const { t, round } = useActWords()
  const [says, setSays] = useState<"yes" | "no" | null>(null)
  const [kind, setKind] = useState<AnswerKind | null>(null)
  const [name, setName] = useState("")
  const [sum, setSum] = useState("")
  const [invoice, setInvoice] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const bills = act.lines.filter((move) => move.kind === "invoice"), sign = getCurrencySymbol(act.currency)
  const point = (id: string | null) => { setInvoice(id); onPoint(id) }
  const wrong = (code: string) => (problem === code || undefined)

  async function submit() {
    if (busy || (says === "no" && !kind)) return
    const amount = says === "no" && kind !== "invoice" ? typedNumber(sum) : null
    if (says === "no" && kind === "invoice" && !invoice) return setProblem("INVOICE")
    if (says === "no" && kind !== "invoice" && (amount === null || !Number.isFinite(amount) || (kind === "payment" && amount === 0))) return setProblem("SUM")
    if (name.trim().length < 2) return setProblem("NAME")
    const form = new FormData()
    form.set("kind", says === "yes" ? "yes" : kind!)
    form.set("name", name)
    if (amount !== null) form.set("amount", String(amount))
    if (says === "no" && kind === "invoice") form.set("invoice", invoice!)
    if (says === "no" && kind === "payment" && file) form.set("file", file)
    setBusy(true)
    setProblem(null)
    try {
      const response = await fetch(`/api/v1/public/reconcile/${encodeURIComponent(token)}`, { method: "POST", body: form })
      const body = await response.json().catch(() => ({})) as { code?: string }
      if (response.ok) { onPoint(null); await onSent() } else setProblem(body.code && REFUSED.has(body.code) ? body.code : "other")
    } catch { setProblem("other") }
    setBusy(false)
  }
  const field = (label: string, id: string, input: ReactNode) => <div className="grid gap-1.5"><label htmlFor={id} className="font-semibold">{label}</label>{input}</div>
  const ready = says === "yes" || (says === "no" && kind !== null)
  return (
    <Card title={t("ask")} testId="act-ask">
      <div className="grid gap-2.5 @[480px]:grid-cols-2">
        {(["yes", "no"] as const).map((one) => <button key={one} type="button" aria-pressed={says === one} data-testid={`act-${one}`} onClick={() => { setSays(one); setProblem(null); if (one === "yes") { setKind(null); point(null) } }} className={TILE}><b className="text-[17px] font-extrabold tracking-tight">{t(one)}</b><span className={cn("text-[14.5px]", MUTED)}>{t(`${one}Text`)}</span></button>)}
      </div>
      {says && (
        <form className="grid gap-3.5" noValidate data-testid="act-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
          {says === "no" && (
            <div className="grid gap-2.5 @[600px]:grid-cols-3">
              {ANSWER_KINDS.filter((one) => one !== "invoice" || bills.length > 0).map((one) => <button key={one} type="button" aria-pressed={kind === one} data-testid={`act-kind-${one}`} onClick={() => { setKind(one); setSum(""); setProblem(null); point(null) }} className={TILE}><b className="font-bold leading-snug">{t(`kind.${one}`)}</b><span className={cn("text-[14px] leading-snug", MUTED)}>{t(`kind.${one}Text`)}</span></button>)}
            </div>
          )}
          {says === "no" && kind === "invoice" && (
            <div role="group" aria-label={t("kind.invoice")} className="grid gap-2 @[480px]:grid-cols-2">
              {bills.map((bill) => <button key={bill.id} type="button" aria-pressed={invoice === bill.id} data-testid="act-bill" onClick={() => { point(bill.id); setProblem(null) }} className={cn(TILE, "!flex min-h-12 items-center justify-between gap-3 !rounded-xl !py-2 text-[15px]")}><span className="[overflow-wrap:anywhere]">{bill.number}</span><b className="whitespace-nowrap font-bold tabular-nums">{round(bill.amount, act.currency)}</b></button>)}
            </div>
          )}
          {says === "no" && (kind === "payment" || kind === "balance") && field(t(kind === "payment" ? "paid" : "balance", { sign }), "act-sum-field", <input id="act-sum-field" inputMode="decimal" autoComplete="off" value={sum} placeholder="0,00" aria-invalid={wrong("SUM") ?? wrong("SAME")} onChange={(event) => { setSum(event.target.value); setProblem(null) }} className={cn(INPUT, "max-w-[260px] tabular-nums")} />)}
          {says === "no" && kind === "payment" && (
            <div className="grid gap-1.5">
              <span className="font-semibold">{t("file")}</span>
              <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-hidden accept=".pdf,application/pdf,image/jpeg,image/png,image/webp" data-testid="act-file" onChange={(event) => { const picked = event.target.files?.[0] ?? null; const fits = !picked || picked.size <= ANSWER_FILE_MAX; setProblem(fits ? null : "FILE_SIZE"); setFile(fits ? picked : null); event.target.value = "" }} />
              {file
                ? <p className={cn("flex min-h-12 items-center gap-2.5 rounded-xl py-1 pl-3.5 pr-1", SOFT)}><Paperclip aria-hidden className="h-[18px] w-[18px] shrink-0" /><span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{file.name}</span><button type="button" onClick={() => setFile(null)} aria-label={t("remove")} className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-[var(--rw)]", RING)}><X aria-hidden className="h-5 w-5" /></button></p>
                : <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button type="button" className={PLAIN} onClick={() => picker.current?.click()}><Paperclip aria-hidden />{t("attach")}</button><small className={cn("text-[13.5px]", MUTED)}>{t("attachText")}</small></div>}
            </div>
          )}
          {ready && field(t("name"), "act-name", <input id="act-name" autoComplete="name" maxLength={NAME_MAX} value={name} placeholder={t("nameHint")} aria-invalid={wrong("NAME")} onChange={(event) => { setName(event.target.value); setProblem(null) }} className={INPUT} />)}
          {problem && <p role="alert" className="font-semibold text-red-700 dark:text-red-300">{t(`refused.${problem}`)}</p>}
          {ready && <button type="submit" disabled={busy} className={MAIN} data-testid="act-send">{busy ? <><Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />{t("sending")}</> : says === "yes" ? <><Check aria-hidden />{t("confirm")}</> : <><Send aria-hidden />{t("send")}</>}</button>}
        </form>
      )}
    </Card>
  )
}

function Said({ act }: { act: PublicAct }) {
  const { t, day, round } = useActWords()
  const { answer, reply } = act
  return (
    <Card title={t(act.state === "agreed" ? "thanks" : "got")} testId="act-said">
      {answer && <p className="font-semibold [overflow-wrap:anywhere]">{t(`said.${answer.kind}`, { sum: round(Math.abs(answer.amount), act.currency), number: answer.invoice ?? "" })}</p>}
      {answer?.file && <p className={cn("flex items-center gap-2 [overflow-wrap:anywhere]", MUTED)}><Paperclip aria-hidden className="h-[18px] w-[18px] shrink-0" />{answer.file}</p>}
      {act.answeredBy && act.answeredAt && <p className={cn("[overflow-wrap:anywhere]", MUTED)}>{t("by", { name: act.answeredBy, day: day(act.answeredAt) })}</p>}
      {reply ? <div className={cn("grid gap-1 rounded-2xl px-4 py-3", SOFT)} data-testid="act-reply"><p className={cn("text-sm", MUTED)}>{t("reply", { company: act.seller.name })}</p><p className="whitespace-pre-line [overflow-wrap:anywhere]">{reply.text}</p></div>
        : act.state === "differs" && <p className={MUTED}>{t("gotText")}</p>}
    </Card>
  )
}

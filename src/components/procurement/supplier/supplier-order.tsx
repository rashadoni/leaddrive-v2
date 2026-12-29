"use client"

/**
 * A supplier answers an order at their own link (docs/module-plans/procurement-merge.md, stage 2): what is ordered and by which
 * day, three big answers — yes, another day, I cannot — then «shipped» and a place for the invoice. No account and nothing of the
 * CRM around it.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Loader2, Mail, Paperclip, Phone, RotateCw, Send } from "lucide-react"
import { formatDate, formatDateTime } from "@/lib/format-date"
import { FILE_MAX_BYTES, type InquiryLang } from "@/lib/procurement/inquiry/rules"
import type { SupplierOrderView } from "@/lib/procurement/order-link/rules"
import { cn } from "@/lib/utils"
import { ORDER_WORDS, type OrderWords } from "./order-words"
import { Card, Choice, HERO, INPUT, LINK, MAIN, PAGE, PLAIN, Picture, Problem, RING, countText, moneyText, sizeText } from "./kit"

type Load = { state: "loading" } | { state: "invalid" } | { state: "failed" } | { state: "ok"; view: SupplierOrderView }
type Wrong = keyof OrderWords["refused"]
const LANGS: InquiryLang[] = ["az", "ru", "en"]
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

export function SupplierOrder({ token, initialLang }: { token: string; initialLang: InquiryLang | null }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [picked, setPicked] = useState<InquiryLang | null>(initialLang)
  const [form, setForm] = useState<"other_day" | "refuse" | null>(null)
  const [again, setAgain] = useState(false)
  const [said, setSaid] = useState({ day: "", why: "", name: "" })
  const [wrong, setWrong] = useState<Wrong | null>(null)
  const [busy, setBusy] = useState("")
  const picker = useRef<HTMLInputElement>(null), top = useRef<HTMLDivElement>(null)
  const url = `/api/v1/public/supplier-orders/${token}`
  const view = load.state === "ok" ? load.view : null
  const lang = picked ?? view?.lang ?? "az", w = ORDER_WORDS[lang]

  const read = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" })
      if (res.status === 404) { setLoad({ state: "invalid" }); return }
      if (!res.ok) throw new Error(String(res.status))
      setLoad({ state: "ok", view: ((await res.json()) as { data: SupplierOrderView }).data })
    } catch { setLoad((now) => (now.state === "ok" ? now : { state: "failed" })) }
  }, [url])
  useEffect(() => { void read() }, [read])
  useEffect(() => { document.documentElement.lang = lang }, [lang])

  const send = async (key: string, init: RequestInit, path = "") => {
    setBusy(key); setWrong(null)
    try {
      const res = await fetch(`${url}${path}`, { method: "POST", ...init })
      const out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) { setWrong(out.code && out.code in w.refused ? (out.code as Wrong) : "FAILED"); if (res.status === 409) void read(); return }
      await read()
      if (key !== "file") { setForm(null); setAgain(false); top.current?.scrollIntoView?.({ behavior: "smooth" }) }
    } catch { setWrong("FAILED") } finally { setBusy("") }
  }
  const answer = (action: "confirm" | "other_day" | "refuse" | "ship") => {
    if (busy) return
    if (action === "other_day" && (!said.day || (view && said.day < view.today))) { setWrong("DAY"); return }
    if (action === "refuse" && !said.why.trim()) { setWrong("REASON"); return }
    void send(action, { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, day: action === "other_day" ? said.day : null, note: action === "refuse" || action === "other_day" ? said.why.trim() || null : null, contact: said.name.trim() || null }) })
  }
  const attach = (file: File | undefined) => {
    if (!file) return
    if (file.size > FILE_MAX_BYTES) { setWrong("FILE_SIZE"); return }
    const body = new FormData()
    body.append("file", file)
    void send("file", { body }, "/files")
  }

  if (!view) {
    const text = load.state === "invalid" ? w.invalid : load.state === "failed" ? w.failed : null
    return (
      <main className={PAGE} data-testid={`order-page-${load.state}`}>
        <div className="mx-auto grid min-h-dvh max-w-md content-center justify-items-center gap-3 p-6 text-center">
          {text ? <><Picture src="warehouse/draft" className="h-16 w-16" /><h1 className="text-2xl font-extrabold">{text[0]}</h1><p className="text-[var(--mt)]">{text[1]}</p>{load.state === "failed" && <button type="button" className={PLAIN} onClick={() => { setLoad({ state: "loading" }); void read() }}><RotateCw aria-hidden />{w.again}</button>}</>
            : <Loader2 className="h-8 w-8 animate-spin text-[var(--mt)] motion-reduce:animate-none" aria-label="…" />}
        </div>
      </main>
    )
  }

  const day = (value: string) => formatDate(new Date(`${value.slice(0, 10)}T12:00:00Z`), lang, { day: "numeric", month: "long", timeZone: "UTC" })
  const money = (value: number) => moneyText(value, view.currency, lang)
  const open = view.state === "open", what = view.answer?.what
  const asking = open && !view.shippedAt && (!what || again)
  const title = view.state !== "open" ? w.closed[view.state] : null
  const problem = (codes: Wrong[]) => wrong && codes.includes(wrong) && <Problem testId="order-page-problem">{w.refused[wrong]}</Problem>
  const big = (id: "confirm" | "other_day" | "refuse", picture: string, name: string, text: string): ReactNode => (
    <button type="button" data-testid={`order-page-${id}`} disabled={!!busy} aria-expanded={id === "confirm" ? undefined : form === id} onClick={() => { setWrong(null); if (id === "confirm") answer("confirm"); else setForm(form === id ? null : id) }}
      className={cn("flex min-h-[76px] items-center gap-4 rounded-2xl border-2 p-3.5 text-left transition-colors disabled:opacity-60", RING, id === "confirm" ? "border-[var(--ac)] bg-[color-mix(in_srgb,var(--ac)_9%,var(--cd))] hover:bg-[color-mix(in_srgb,var(--ac)_16%,var(--cd))]" : "border-[var(--ed)] hover:border-[var(--ac)] aria-expanded:border-[var(--ac)]")}>
      <Picture src={picture} /><span className="min-w-0 flex-1"><b className="block text-[18px] font-extrabold leading-tight">{name}</b><span className="text-[15px] text-[var(--mt)]">{text}</span></span>{busy === id && <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}
    </button>
  )
  const name = <label className="grid gap-1.5 text-[15px] font-bold">{w.name}<input className={INPUT} maxLength={120} value={said.name} onChange={(event) => setSaid({ ...said, name: event.target.value })} /></label>
  const go = (action: "other_day" | "refuse") => <div className="flex flex-wrap gap-2.5"><button type="button" className={cn(MAIN, "max-sm:w-full")} data-testid="order-page-send" disabled={!!busy} onClick={() => answer(action)}>{busy === action ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{w.send}</button><button type="button" className={LINK} onClick={() => setForm(null)}>{w.back}</button></div>

  return (
    <main className={PAGE} data-testid="order-page" data-state={view.shippedAt ? "shipped" : what ?? view.state}>
      <div ref={top} className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 pb-10 sm:p-5">
        <header className="flex items-center justify-between gap-3 px-1">
          <span className="min-w-0 truncate text-[15px] text-[var(--mt)]">{w.order} {view.number} · {view.supplier}</span>
          <div className="flex shrink-0 gap-1" role="group" aria-label="AZ RU EN">{LANGS.map((one) => <button key={one} type="button" aria-pressed={lang === one} data-testid={`order-page-lang-${one}`} onClick={() => setPicked(one)} className={cn("min-h-11 min-w-11 rounded-xl text-sm font-bold text-[var(--mt)] hover:text-[var(--ik)] aria-pressed:bg-[var(--cd)] aria-pressed:text-[var(--ik)]", RING)}>{one.toUpperCase()}</button>)}</div>
        </header>

        <section className={cn(HERO, "grid gap-3 p-5 sm:p-7")}>
          <h1 className="text-balance text-[27px] font-extrabold leading-[1.12] tracking-tight sm:text-[34px]" data-testid="order-page-title">{title ? title[0] : view.shippedAt ? w.shipped(formatDateTime(new Date(view.shippedAt), lang)) : what && !again ? (what === "other_day" ? w.said.other_day(day(view.answer!.day!)) : w.said[what]) : w.hello(view.buyer.name)}</h1>
          <p className="text-[17px] text-[#dcc9ba]">{title ? title[1] : view.shippedAt ? w.shippedText : what && !again ? w.saidText[what] : w.lead(view.items.length)}</p>
          <p className="flex flex-wrap gap-2"><span className="rounded-full bg-white/15 px-3.5 py-1.5 font-bold" data-testid="order-page-day">{view.day ? w.until(day(view.day)) : w.noDay}</span><span className="rounded-full bg-white/15 px-3.5 py-1.5 font-bold tabular-nums">{money(view.total)}</span></p>
          {open && what === "confirmed" && !again && !view.shippedAt && <div className="mt-1"><button type="button" className={cn(MAIN, "bg-[#ffdcc4] text-[#4b1b02] max-sm:w-full")} data-testid="order-page-ship" disabled={!!busy} onClick={() => answer("ship")}>{busy === "ship" ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{w.ship}</button><p className="mt-1.5 text-[15px] text-[#dcc9ba]">{w.shipText}</p></div>}
        </section>

        {asking && (
          <Card title={w.ask} text={w.askText} testId="order-page-ask">
            <div className="grid gap-2.5">
              {big("confirm", "documents/signed", w.confirm, w.confirmText)}
              {big("other_day", "documents/deadline", w.other, w.otherText)}
              {form === "other_day" && (
                <div className="grid gap-3.5 rounded-2xl bg-[var(--rw)] p-4" data-testid="order-page-form">
                  <b className="text-[17px]">{w.whatDay}</b>
                  <div className="flex flex-wrap gap-2">{[3, 7, 14].map((days, index) => { const one = shift(view.today, days); return <Choice key={days} on={said.day === one} testId={`order-page-days-${days}`} onPress={() => { setWrong(null); setSaid({ ...said, day: one }) }}>{w.days[index]}</Choice> })}</div>
                  <label className="grid gap-1.5 text-[15px] font-bold">{w.pick}<input type="date" className={cn(INPUT, "max-w-60")} min={view.today} value={said.day} data-testid="order-page-date" onChange={(event) => { setWrong(null); setSaid({ ...said, day: event.target.value }) }} /></label>
                  {name}{problem(["DAY"])}{go("other_day")}
                </div>
              )}
              {big("refuse", "warehouse/negative", w.refuse, w.refuseText)}
              {form === "refuse" && (
                <div className="grid gap-3.5 rounded-2xl bg-[var(--rw)] p-4" data-testid="order-page-form">
                  <b className="text-[17px]">{w.why}</b>
                  <div className="flex flex-wrap gap-2">{w.reasons.map((one) => <Choice key={one} on={said.why === one} onPress={() => { setWrong(null); setSaid({ ...said, why: one }) }}>{one}</Choice>)}</div>
                  <label className="grid gap-1.5 text-[15px] font-bold">{w.own}<textarea rows={2} maxLength={500} className={cn(INPUT, "resize-y")} value={said.why} data-testid="order-page-why" onChange={(event) => { setWrong(null); setSaid({ ...said, why: event.target.value }) }} /></label>
                  {name}{problem(["REASON"])}{go("refuse")}
                </div>
              )}
            </div>
          </Card>
        )}
        {problem(["CLOSED", "SLOW", "FAILED"])}

        <Card title={w.goods} text={w.goodsText} picture="warehouse/receive" testId="order-page-goods">
          <ul className="divide-y divide-[var(--ln)]">
            {view.items.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-4 py-3 first:pt-0"><span className="min-w-0"><b className="block text-[17px] leading-snug [overflow-wrap:anywhere]">{item.name}</b><span className="text-[15px] text-[var(--mt)]">{countText(item.quantity, lang)} {item.unit || w.unit} × {money(item.price)}</span></span><b className="shrink-0 text-[17px] tabular-nums">{money(item.total)}</b></li>
            ))}
            <li className="flex items-baseline justify-between gap-4 pt-3 text-[19px] font-extrabold"><span>{w.total}</span><span className="tabular-nums" data-testid="order-page-total">{money(view.total)}</span></li>
          </ul>
          {view.note && <p className="rounded-2xl bg-[var(--rw)] p-3.5 [overflow-wrap:anywhere]"><b className="block text-[15px]">{w.note}</b>{view.note}</p>}
          {view.buyer.address && <p className="text-[15px] text-[var(--mt)]"><b className="text-[var(--ik)]">{w.address}:</b> {view.buyer.address}</p>}
        </Card>

        {open && what && !again && !view.shippedAt && <button type="button" className={cn(LINK, "justify-self-center")} data-testid="order-page-again" onClick={() => { setAgain(true); setForm(null) }}>{w.change}</button>}

        {view.state !== "cancelled" && (
          <Card title={w.files} text={w.filesText} picture="warehouse/eqaime" testId="order-page-files">
            {view.files.length > 0 && <ul className="grid gap-2">{view.files.map((file) => <li key={file.id} className="min-w-0"><a className={cn(PLAIN, "w-full !justify-start")} href={`${url}/files/${file.id}`}><Paperclip aria-hidden /><span className="min-w-0 flex-1 truncate text-left">{file.name}</span><span className="text-sm font-medium text-[var(--mt)]">{sizeText(file.size)}</span></a></li>)}</ul>}
            <div className="flex flex-wrap items-center gap-3"><button type="button" className={PLAIN} data-testid="order-page-attach" disabled={!!busy} onClick={() => picker.current?.click()}>{busy === "file" ? <Loader2 className="animate-spin" aria-hidden /> : <Paperclip aria-hidden />}{w.attach}</button><span className="text-[15px] text-[var(--mt)]">{w.fileKinds}</span></div>
            <input ref={picker} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx" data-testid="order-page-file" onChange={(event) => { attach(event.target.files?.[0]); event.target.value = "" }} />
            {problem(["FILE_SIZE", "FILE_TYPE", "TOO_MANY"])}
          </Card>
        )}
        {(view.buyer.phone || view.buyer.email) && (
          <Card title={w.questions} text={[view.buyer.person, view.buyer.name].filter(Boolean).join(", ")} picture="warehouse/party">
            <div className="flex flex-wrap gap-2">
              {view.buyer.phone && <a className={PLAIN} href={`tel:${view.buyer.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden />{w.call}</a>}
              {view.buyer.email && <a className={cn(PLAIN, "min-w-0")} href={`mailto:${view.buyer.email}`}><Mail aria-hidden /><span className="truncate">{view.buyer.email}</span></a>}
            </div>
          </Card>
        )}
      </div>
    </main>
  )
}

"use client"

/** A supplier answers questions at their own link before anything is bought: no price, no account. What was typed is kept in this tab. */
import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Mail, Paperclip, Pencil, Phone, RotateCw, Send, Trash2 } from "lucide-react"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import type { SupplierInfoView } from "@/lib/procurement/info/rules"
import { FILE_MAX_BYTES, type InquiryLang } from "@/lib/procurement/inquiry/rules"
import type { Answers } from "@/lib/procurement/questions"
import { AskedForm, AskedSummary, firstLacking, pointAt } from "./asked-form"
import { ASKED_WORDS } from "./asked-words"
import { Card, HERO, INPUT, LINK, MAIN, PAGE, PLAIN, Picture, Problem } from "./kit"
import { WORDS } from "./offer-words"

type Load = { state: "loading" | "invalid" | "failed" } | { state: "ok"; view: SupplierInfoView }
type Wrong = "ENDED" | "SLOW" | "FILE_SIZE" | "FILE_TYPE" | "TOO_MANY" | "FAILED"
const LANGS: InquiryLang[] = ["az", "ru", "en"]

export function SupplierInfo({ token, initialLang }: { token: string; initialLang: InquiryLang | null }) {
  const [load, setLoad] = useState<Load>({ state: "loading" }), [picked, setPicked] = useState<InquiryLang | null>(initialLang)
  const [answers, setAnswers] = useState<Answers | null>(null), [name, setName] = useState(""), [mode, setMode] = useState<"form" | "sent" | "declined">("form")
  const [lacking, setLacking] = useState<string | null>(null), [wrong, setWrong] = useState<Wrong | null>(null), [busy, setBusy] = useState<"" | "send" | "file">("")
  const top = useRef<HTMLDivElement>(null), picker = useRef<HTMLInputElement>(null)
  const url = `/api/v1/public/supplier-info/${token}`, kept = `ld-info:${token.slice(-16)}`
  const view = load.state === "ok" ? load.view : null, lang = picked ?? view?.lang ?? "az", w = ASKED_WORDS[lang], o = WORDS[lang]

  const read = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" })
      if (res.status === 404) { setLoad({ state: "invalid" }); return }
      if (!res.ok) throw new Error(String(res.status))
      const next = ((await res.json()) as { data: SupplierInfoView }).data
      setLoad({ state: "ok", view: next })
      setMode(next.answer ? "sent" : next.declined ? "declined" : "form")
      setAnswers((now) => {
        if (now) return now
        try { const saved = JSON.parse(sessionStorage.getItem(kept) ?? "null") as Answers | null; if (saved) return saved } catch { /* A tab that keeps nothing starts from what was sent. */ }
        return next.answer?.answers ?? {}
      })
      setName((now) => now || next.answer?.contactName || "")
    } catch { setLoad((now) => (now.state === "ok" ? now : { state: "failed" })) }
  }, [url, kept])
  useEffect(() => { void read() }, [read])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const change = (next: Answers) => { setAnswers(next); setLacking(null); try { sessionStorage.setItem(kept, JSON.stringify(next)) } catch { /* Private windows may refuse. */ } }
  const code = (value: unknown): Wrong => (typeof value === "string" && ["ENDED", "SLOW", "FILE_SIZE", "FILE_TYPE", "TOO_MANY"].includes(value) ? (value as Wrong) : "FAILED")

  const post = async (body: object) => {
    setBusy("send"); setWrong(null)
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = (await res.json().catch(() => ({}))) as { code?: string; questionId?: string }
      if (!res.ok) {
        if (out.code === "ANSWER" && out.questionId) { setLacking(out.questionId); pointAt(out.questionId) } else setWrong(code(out.code))
        if (res.status === 409) void read()
        return
      }
      try { sessionStorage.removeItem(kept) } catch { /* nothing kept */ }
      await read()
      top.current?.scrollIntoView?.({ behavior: "smooth" })
    } catch { setWrong("FAILED") } finally { setBusy("") }
  }
  const send = () => {
    if (!view || !answers || busy) return
    const first = firstLacking(view.questions, answers) ?? (Object.keys(answers).length ? null : view.questions[0].id)
    if (first) { setLacking(first); pointAt(first); return }
    void post({ action: "answer", answers, contactName: name || null })
  }
  const files = async (act: () => Promise<Response>) => {
    setBusy("file"); setWrong(null)
    try { const res = await act(); if (res.ok) await read(); else setWrong(code(((await res.json().catch(() => ({}))) as { code?: string }).code)) } catch { setWrong("FAILED") } finally { setBusy("") }
  }
  const attach = (file: File | undefined) => {
    if (!file) return
    if (file.size > FILE_MAX_BYTES) { setWrong("FILE_SIZE"); return }
    const form = new FormData(); form.append("file", file)
    void files(() => fetch(`${url}/files`, { method: "POST", body: form }))
  }

  if (!view || !answers) {
    const said = load.state === "invalid" ? o.invalid : load.state === "failed" ? o.failed : null
    return <main className={PAGE} data-testid={`info-${load.state}`}><div className="mx-auto grid min-h-dvh max-w-md content-center justify-items-center gap-3 p-6 text-center">{said ? <><Picture src="warehouse/draft" className="h-16 w-16" /><h1 className="text-2xl font-extrabold">{said[0]}</h1><p className="text-[var(--mt)]">{said[1]}</p>{load.state === "failed" && <button type="button" className={PLAIN} onClick={() => { setLoad({ state: "loading" }); void read() }}><RotateCw aria-hidden />{o.again}</button>}</> : <p className="flex items-center gap-2 text-[var(--mt)]"><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden />{o.loading}</p>}</div></main>
  }
  const open = view.state === "open", last = new Date(view.dueAt).toLocaleDateString("en-CA"), left = Math.max(0, Math.round((Date.parse(last) - Date.parse(view.today)) / 86_400_000))
  const until = formatDate(new Date(`${last}T12:00:00Z`), lang, { day: "numeric", month: "long", timeZone: "UTC" }), count = view.questions.filter((one) => answers[one.id]?.trim()).length
  const banner = !open ? { picture: "documents/deadline", title: w.ended, text: w.endedText } : mode === "sent" ? { picture: "file/check", title: w.sent, text: w.sentText(view.buyer.name) } : mode === "declined" ? { picture: "documents/exit", title: o.noDone, text: w.noDoneText } : null
  return (
    <main className={PAGE} data-testid="info-page" data-mode={open ? mode : "ended"}>
      <div ref={top} className={cn("mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-5", open && mode === "form" && "pb-44 sm:pb-36")}>
        <div className="flex items-center justify-between gap-3 px-1"><span className="min-w-0 truncate text-sm font-semibold text-[var(--mt)]">{w.number}{view.supplier && ` · ${view.supplier}`}</span><div className="flex gap-1" role="group" aria-label="AZ RU EN">{LANGS.map((one) => <button key={one} type="button" aria-pressed={lang === one} data-testid={`info-lang-${one}`} onClick={() => setPicked(one)} className="min-h-11 min-w-11 rounded-xl text-sm font-bold text-[var(--mt)] outline-none hover:text-[var(--ik)] focus-visible:ring-2 focus-visible:ring-[var(--ac)] aria-pressed:bg-[var(--cd)] aria-pressed:text-[var(--ik)]">{one.toUpperCase()}</button>)}</div></div>
        <header className={cn(HERO, "grid gap-3 p-5 sm:p-7")}>
          <h1 className="text-balance text-[27px] font-extrabold leading-[1.12] tracking-tight [overflow-wrap:anywhere] sm:text-[34px]">{w.hello(view.buyer.name)}</h1>
          <p className="text-[21px] font-bold [overflow-wrap:anywhere]" data-testid="info-title">{view.title}</p>
          {open && mode === "form" && <p className="text-[17px] text-[#e2d1c3]">{w.sub(view.questions.length)}</p>}
          {open && <p className="flex flex-wrap gap-2 text-[15px] font-semibold"><span className="rounded-full bg-white/12 px-3.5 py-1.5">{o.until(until)}</span><span className={cn("rounded-full px-3.5 py-1.5", left <= 1 ? "bg-[#ffd9c2] text-[#6d2203]" : "bg-white/12")}>{left === 0 ? o.lastDay : o.left(left)}</span><span className="rounded-full bg-white/12 px-3.5 py-1.5">{w.noPrice}</span></p>}
          {view.about && <p className="whitespace-pre-wrap rounded-2xl bg-white/10 p-4 text-[16px] [overflow-wrap:anywhere]">{view.about}</p>}
        </header>
        {banner && <Card testId="info-banner" className="justify-items-start"><div className="flex items-start gap-4"><Picture src={banner.picture} className="h-14 w-14" /><div><h2 className="text-[22px] font-extrabold leading-tight">{banner.title}</h2><p className="mt-1 text-[16px] text-[var(--mt)]">{banner.text}</p></div></div>{open && <button type="button" className={mode === "declined" ? MAIN : PLAIN} data-testid="info-edit" onClick={() => { setMode("form"); top.current?.scrollIntoView?.({ behavior: "smooth" }) }}><Pencil aria-hidden />{mode === "declined" ? w.back : o.edit}</button>}</Card>}
        {(!open || mode === "sent") && view.answer && <AskedSummary questions={view.questions} answers={view.answer.answers} lang={lang} />}
        {open && mode === "form" && <>
          <AskedForm questions={view.questions} answers={answers} onChange={change} lang={lang} wrong={lacking} text={w.noPrice} />
          <Card picture="documents/pdf" title={w.files} text={w.filesText} testId="info-files">
            {view.ownFiles.map((file) => <p key={file.id} className="flex items-center gap-3 rounded-xl bg-[var(--rw)] py-1 pl-3.5"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" className="grid h-11 w-11 place-items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac)]" aria-label={`${o.remove}: ${file.name}`} disabled={busy !== ""} onClick={() => void files(() => fetch(`${url}/files/${file.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden /></button></p>)}
            <input ref={picker} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx" data-testid="info-file" onChange={(event) => { attach(event.target.files?.[0]); event.target.value = "" }} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><button type="button" className={PLAIN} disabled={busy !== ""} onClick={() => picker.current?.click()}>{busy === "file" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Paperclip aria-hidden />}{o.attach}</button><span className="text-sm text-[var(--mt)]">{o.attachHint}</span></div>
            {wrong && ["FILE_SIZE", "FILE_TYPE", "TOO_MANY"].includes(wrong) && <Problem>{o.refused[wrong]}</Problem>}
            <label className="grid gap-1.5 font-bold">{w.name}<input className={cn(INPUT, "font-normal")} maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} data-testid="info-name" /></label>
          </Card>
          <button type="button" className={cn(LINK, "justify-self-center !text-[var(--mt)]")} disabled={busy !== ""} data-testid="info-decline" onClick={() => void post({ action: "decline" })}>{o.no}</button>
        </>}
        {(view.buyer.phone || view.buyer.email) && <Card testId="info-contact"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3.5"><Picture src="warehouse/party" /><div className="min-w-0"><b className="block text-[17px]">{o.ask}</b><span className="block text-[15px] text-[var(--mt)] [overflow-wrap:anywhere]">{[view.buyer.person, view.buyer.name].filter(Boolean).join(", ")}</span></div></div><div className="flex flex-wrap gap-2">{view.buyer.phone && <a className={PLAIN} href={`tel:${view.buyer.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden />{o.call}</a>}{view.buyer.email && <a className={PLAIN} href={`mailto:${view.buyer.email}?subject=${encodeURIComponent(view.number)}`}><Mail aria-hidden />{view.buyer.email}</a>}</div></div></Card>}
      </div>
      {open && mode === "form" && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--ln)] bg-[var(--cd)] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-14px_30px_-22px_rgb(40_25_10/0.6)]">
          <div className="mx-auto grid max-w-3xl gap-2">
            {wrong && ["ENDED", "SLOW", "FAILED"].includes(wrong) && <Problem testId="info-send-problem">{o.refused[wrong]}</Problem>}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><b className="text-[17px] tabular-nums" data-testid="info-filled">{w.filled(count, view.questions.length)}</b><button type="button" className={cn(MAIN, "max-sm:w-full")} disabled={busy !== ""} data-testid="info-send" onClick={send}>{busy === "send" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}{busy === "send" ? o.sending : view.answer ? w.resend : w.send}</button></div>
          </div>
        </div>
      )}
    </main>
  )
}

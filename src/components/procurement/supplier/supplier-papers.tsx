"use client"

/** A supplier sends the papers a buyer asked for (docs/module-plans/procurement-merge.md, stage 5): one tile a paper, a photo or a file, its last day. */
import { useCallback, useEffect, useRef, useState } from "react"
import { Camera, Check, Loader2, Mail, Phone, RotateCw } from "lucide-react"
import { PAPER_PICTURE } from "@/components/procurement/supplier-card/pictures"
import { formatDate } from "@/lib/format-date"
import { FILE_MAX_BYTES, type InquiryLang } from "@/lib/procurement/inquiry/rules"
import { paperName } from "@/lib/procurement/supplier-card/letter"
import type { PapersView } from "@/lib/procurement/supplier-card/rules"
import { cn } from "@/lib/utils"
import { Card, Choice, HERO, INPUT, MAIN, PAGE, PLAIN, Picture, Problem, RING } from "./kit"
import { PAPERS_WORDS, type PapersWords } from "./papers-words"

type Load = { state: "loading" } | { state: "invalid" } | { state: "failed" } | { state: "ok"; view: PapersView }
type Wrong = keyof PapersWords["refused"]
const LANGS: InquiryLang[] = ["az", "ru", "en"]

export function SupplierPapers({ token, initialLang }: { token: string; initialLang: InquiryLang | null }) {
  const [load, setLoad] = useState<Load>({ state: "loading" }), [picked, setPicked] = useState<InquiryLang | null>(initialLang)
  const [open, setOpen] = useState<string | null>(null), [ends, setEnds] = useState<Record<string, string | null>>({}), [busy, setBusy] = useState(""), [wrong, setWrong] = useState<{ id: string; code: Wrong } | null>(null)
  const picker = useRef<HTMLInputElement>(null), wanted = useRef("")
  const url = `/api/v1/public/supplier-papers/${token}`, view = load.state === "ok" ? load.view : null, lang = picked ?? view?.lang ?? "az", w = PAPERS_WORDS[lang]
  const read = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" })
      if (res.status === 404) { setLoad({ state: "invalid" }); return }
      if (!res.ok) throw new Error(String(res.status))
      setLoad({ state: "ok", view: ((await res.json()) as { data: PapersView }).data })
    } catch { setLoad((now) => (now.state === "ok" ? now : { state: "failed" })) }
  }, [url])
  useEffect(() => { void read() }, [read])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const choose = (id: string) => { const day = ends[id]; if (day === "" || (day && view && day < view.today)) { setWrong({ id, code: "DAY" }); return } wanted.current = id; setWrong(null); picker.current?.click() }
  const send = async (file: File | undefined) => {
    const id = wanted.current
    if (!file) return
    if (file.size > FILE_MAX_BYTES) { setWrong({ id, code: "FILE_SIZE" }); return }
    const body = new FormData()
    body.append("file", file); body.append("paperId", id); body.append("validUntil", ends[id] ?? "")
    setBusy(id); setWrong(null)
    try {
      const res = await fetch(url, { method: "POST", body }), out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) { setWrong({ id, code: out.code && out.code in w.refused ? (out.code as Wrong) : "FAILED" }); if (res.status === 409) void read(); return }
      setOpen(null); await read()
    } catch { setWrong({ id, code: "FAILED" }) } finally { setBusy("") }
  }
  if (!view) {
    const text = load.state === "invalid" ? w.invalid : load.state === "failed" ? w.failed : null
    return <main className={PAGE} data-testid={`papers-page-${load.state}`}><div className="mx-auto grid min-h-dvh max-w-md content-center justify-items-center gap-3 p-6 text-center">{text ? <><Picture src="warehouse/draft" className="h-16 w-16" /><h1 className="text-2xl font-extrabold">{text[0]}</h1><p className="text-[var(--mt)]">{text[1]}</p>{load.state === "failed" && <button type="button" className={PLAIN} onClick={() => { setLoad({ state: "loading" }); void read() }}><RotateCw aria-hidden />{w.retry}</button>}</> : <Loader2 className="h-8 w-8 animate-spin text-[var(--mt)] motion-reduce:animate-none" aria-label="…" />}</div></main>
  }
  const day = (value: string) => formatDate(new Date(`${value}T12:00:00Z`), lang, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
  const need = view.papers.filter((one) => one.asked), sent = view.papers.filter((one) => !one.asked)
  const form = (id: string) => (
    <div className="grid gap-3.5" data-testid={`papers-page-form-${id}`}>
      <div className="grid gap-2"><b className="text-[15px]">{w.until}</b><div className="flex flex-wrap items-center gap-2"><Choice on={(ends[id] ?? null) === null} onPress={() => { setWrong(null); setEnds({ ...ends, [id]: null }) }}>{w.endless}</Choice><Choice on={(ends[id] ?? null) !== null} testId={`papers-page-end-${id}`} onPress={() => { setWrong(null); setEnds({ ...ends, [id]: ends[id] ?? "" }) }}>{w.hasEnd}</Choice>{(ends[id] ?? null) !== null && <input type="date" aria-label={w.pick} className={cn(INPUT, "max-w-52")} min={view.today} value={ends[id] ?? ""} onChange={(event) => { setWrong(null); setEnds({ ...ends, [id]: event.target.value }) }} data-testid={`papers-page-day-${id}`} />}</div></div>
      <div className="flex flex-wrap items-center gap-3"><button type="button" className={cn(MAIN, "max-sm:w-full")} disabled={!!busy} onClick={() => choose(id)} data-testid={`papers-page-send-${id}`}>{busy === id ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />}{w.photo}</button><span className="text-[15px] text-[var(--mt)]">{w.kinds}</span></div>
      {wrong?.id === id && <Problem testId="papers-page-problem">{w.refused[wrong.code]}</Problem>}
    </div>
  )
  return (
    <main className={PAGE} data-testid="papers-page">
      <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 pb-10 sm:p-5">
        <header className="flex items-center justify-between gap-3 px-1"><span className="min-w-0 truncate text-[15px] text-[var(--mt)]">{view.supplier}</span><div className="flex shrink-0 gap-1" role="group" aria-label="AZ RU EN">{LANGS.map((one) => <button key={one} type="button" aria-pressed={lang === one} data-testid={`papers-page-lang-${one}`} onClick={() => setPicked(one)} className={cn("min-h-11 min-w-11 rounded-xl text-[15px] font-bold text-[var(--mt)] aria-pressed:bg-[var(--cd)] aria-pressed:text-[var(--ik)]", RING)}>{one.toUpperCase()}</button>)}</div></header>
        <section className={cn(HERO, "grid gap-3 p-5 sm:p-7")}><h1 className="text-balance text-[27px] font-extrabold leading-[1.12] tracking-tight sm:text-[34px]" data-testid="papers-page-title">{need.length ? w.title(view.buyer.name) : w.done}</h1><p className="text-[17px] text-[#dcc9ba]">{need.length ? w.how : w.doneText}</p>{need.length > 0 && <p><span className="inline-flex rounded-full bg-white/15 px-3.5 py-1.5 font-bold">{w.left(need.length)}</span></p>}</section>
        {need.length > 0 && <h2 className="px-1 text-[19px] font-extrabold">{w.need}</h2>}
        {need.map((one) => <Card key={one.id} title={paperName(one, lang)} picture={PAPER_PICTURE[one.kind]} text={one.state === "refused" ? w.again : one.state === "expired" && one.validUntil ? w.expired(day(one.validUntil)) : undefined} testId={`papers-page-${one.kind}`}>{one.refusedReason && <p className="rounded-2xl bg-[var(--rw)] p-3.5 [overflow-wrap:anywhere]"><b className="block text-[15px]">{w.back}</b>{one.refusedReason}</p>}{form(one.id)}</Card>)}
        {sent.length > 0 && <Card title={w.sent} testId="papers-page-sent"><ul className="divide-y divide-[var(--ln)]">{sent.map((one) => { const taken = one.state === "ok" || one.state === "expiring"; return <li key={one.id} className="grid gap-3 py-3 first:pt-0 last:pb-0"><span className="flex flex-wrap items-center gap-3"><Picture src={PAPER_PICTURE[one.kind]} /><span className="min-w-0 flex-1 basis-40"><b className="block leading-snug [overflow-wrap:anywhere]">{paperName(one, lang)}</b><span className="flex flex-wrap items-center gap-x-2 text-[15px] text-[var(--mt)]">{taken && <Check className="h-4 w-4 text-[var(--ok)]" aria-hidden />}{[taken ? w.taken : w.waiting, one.validUntil && w.valid(day(one.validUntil))].filter(Boolean).join(" · ")}</span></span>{!taken && <button type="button" className={PLAIN} aria-expanded={open === one.id} onClick={() => setOpen(open === one.id ? null : one.id)}>{w.replace}</button>}</span>{open === one.id && form(one.id)}</li> })}</ul></Card>}
        {(view.buyer.phone || view.buyer.email) && <Card title={w.questions} text={[view.buyer.person, view.buyer.name].filter(Boolean).join(", ")} picture="warehouse/party"><div className="flex flex-wrap gap-2">{view.buyer.phone && <a className={PLAIN} href={`tel:${view.buyer.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden />{w.call}</a>}{view.buyer.email && <a className={cn(PLAIN, "min-w-0")} href={`mailto:${view.buyer.email}`}><Mail aria-hidden /><span className="truncate">{view.buyer.email}</span></a>}</div></Card>}
        <input ref={picker} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx" data-testid="papers-page-file" onChange={(event) => { void send(event.target.files?.[0]); event.target.value = "" }} />
      </div>
    </main>
  )
}

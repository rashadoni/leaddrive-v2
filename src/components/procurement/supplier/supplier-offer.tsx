"use client"

/**
 * A supplier answers an asking of prices at their own link (docs/module-plans/procurement-merge.md, stage 1): what is asked, a
 * tile per line with one big field, the terms by a press, one button. No account and nothing of the CRM around it. What was typed
 * is kept in this tab, so a page closed by mistake opens with it; the server says everything else.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, Check, Download, Loader2, Mail, Paperclip, Pencil, Phone, RotateCw, Send, Trash2, X } from "lucide-react"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { FILE_MAX_BYTES, OFFER_CURRENCIES, typedPrice, type InquiryLang, type SupplierOfferView } from "@/lib/procurement/inquiry/rules"
import type { Answers } from "@/lib/procurement/questions"
import { AskedForm, AskedSummary, firstLacking, pointAt } from "./asked-form"
import { AuctionRoom } from "./auction-room"
import { WORDS } from "./offer-words"
import { TenderQuestions, TenderRules } from "./tender-parts"
import { TENDER_WORDS } from "./tender-words"
import { Card, Choice, HERO, INPUT, LINK, MAIN, PAGE, PLAIN, Picture, Problem, countText, moneyText, sizeText } from "./kit"

type Load = { state: "loading" } | { state: "invalid" } | { state: "failed" } | { state: "ok"; view: SupplierOfferView }
interface Line { price: string; quantity: string; none: boolean; note: string; open: "" | "quantity" | "note" }
interface Draft { lines: Record<string, Line>; currency: string; lead: string; pay: string; valid: string; name: string; note: string; answers: Answers }
type Wrong = { code: keyof (typeof WORDS)["az"]["refused"] | "STAFF" | "ANSWER"; itemId?: string }

const LANGS: InquiryLang[] = ["az", "ru", "en"]
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const draftOf = (view: SupplierOfferView): Draft => ({
  lines: Object.fromEntries(view.items.map((item) => {
    const given = view.answer?.items.find((one) => one.requestItemId === item.id)
    return [item.id, { price: given ? String(given.unitPrice) : "", quantity: String(given?.quantity ?? item.quantity), none: Boolean(view.answer && !given), note: given?.note ?? "", open: "" as const }]
  })),
  currency: view.currency, lead: view.answer?.leadTimeDays?.toString() ?? "", pay: view.answer?.terms ?? "", valid: view.answer?.validUntil ?? "", name: view.answer?.contactName ?? "", note: view.answer?.note ?? "", answers: view.answer?.answers ?? {},
})

export function SupplierOffer({ token, initialLang }: { token: string; initialLang: InquiryLang | null }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [picked, setPicked] = useState<InquiryLang | null>(initialLang)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [mode, setMode] = useState<"form" | "sent" | "declining" | "declined">("form")
  const [wrong, setWrong] = useState<Wrong | null>(null)
  const [busy, setBusy] = useState<"" | "send" | "file" | "decline">("")
  const [reason, setReason] = useState("")
  const [other, setOther] = useState({ lead: false, pay: false, valid: false })
  const top = useRef<HTMLDivElement>(null), picker = useRef<HTMLInputElement>(null)
  const url = `/api/v1/public/supplier-offers/${token}`, kept = `ld-offer:${token.slice(-16)}`

  const view = load.state === "ok" ? load.view : null
  const lang = picked ?? view?.lang ?? "az", w = WORDS[lang], tw = TENDER_WORDS[lang]

  const read = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" })
      if (res.status === 404) { setLoad({ state: "invalid" }); return }
      if (!res.ok) throw new Error(String(res.status))
      const next = ((await res.json()) as { data: SupplierOfferView }).data
      setLoad({ state: "ok", view: next })
      setMode(next.answer || next.tender?.sealed ? "sent" : next.declined ? "declined" : "form")
      setDraft((now) => {
        if (now) return now
        const own = draftOf(next)
        try {
          const saved = JSON.parse(sessionStorage.getItem(kept) ?? "null") as Draft | null
          if (saved && next.items.every((item) => saved.lines?.[item.id])) return { ...own, ...saved }
        } catch { /* A tab that keeps nothing starts from the answer the server holds. */ }
        return own
      })
    } catch {
      setLoad((now) => (now.state === "ok" ? now : { state: "failed" }))
    }
  }, [url, kept])
  useEffect(() => { void read() }, [read])
  useEffect(() => { document.documentElement.lang = lang }, [lang])

  const change = (part: Partial<Draft>) => setDraft((now) => {
    if (!now) return now
    const next = { ...now, ...part }
    try { sessionStorage.setItem(kept, JSON.stringify(next)) } catch { /* Private windows may refuse. */ }
    return next
  })
  const line = (id: string, part: Partial<Line>) => {
    if (!draft) return
    if (wrong?.itemId === id) setWrong(null)
    change({ lines: { ...draft.lines, [id]: { ...draft.lines[id], ...part } } })
  }
  const why = (code: Wrong["code"]) => (code === "STAFF" ? tw.STAFF : code === "ANSWER" ? "" : w.refused[code])
  const day = useCallback((value: string) => formatDate(new Date(`${value.slice(0, 10)}T12:00:00Z`), lang, { day: "numeric", month: "long", timeZone: "UTC" }), [lang])

  const sums = useMemo(() => {
    let total = 0, filled = 0
    const byLine: Record<string, number | null> = {}
    for (const item of view?.items ?? []) {
      const one = draft?.lines[item.id]
      const price = one && !one.none ? typedPrice(one.price) : null, quantity = one ? typedPrice(one.quantity) : null
      byLine[item.id] = price !== null && quantity !== null ? price * quantity : null
      if (byLine[item.id] !== null && price! > 0) { total += byLine[item.id]!; filled += 1 }
    }
    return { total, filled, byLine }
  }, [view, draft])

  const point = (problem: Wrong) => {
    setWrong(problem)
    if (problem.code === "ANSWER") { pointAt(problem.itemId!); return }
    const id = problem.itemId ? `line-${problem.itemId}` : problem.code === "LEAD" ? "lead" : problem.code === "VALID" ? "valid" : problem.code === "NO_PRICE" && view ? `line-${view.items[0]?.id}` : "send"
    const element = document.getElementById(id)
    element?.scrollIntoView?.({ behavior: "smooth", block: "center" })
    element?.querySelector("input")?.focus({ preventScroll: true })
  }
  const send = async () => {
    if (!draft || !view || busy) return
    for (const item of view.items) {
      const one = draft.lines[item.id]
      if (one.none || !one.price.trim()) continue
      if (!(Number(typedPrice(one.price)) > 0)) { point({ code: "PRICE", itemId: item.id }); return }
      if (!(Number(typedPrice(one.quantity)) > 0)) { point({ code: "QUANTITY", itemId: item.id }); return }
    }
    if (sums.filled === 0) { point({ code: "NO_PRICE" }); return }
    if (draft.lead.trim() && !/^\d{1,4}$/.test(draft.lead.trim())) { point({ code: "LEAD" }); return }
    if (draft.valid && draft.valid < view.today) { point({ code: "VALID" }); return }
    const lacking = view.tender ? firstLacking(view.tender.asked, draft.answers) : null
    if (lacking) { point({ code: "ANSWER", itemId: lacking }); return }
    setBusy("send"); setWrong(null)
    try {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "answer", currency: draft.currency, leadTimeDays: draft.lead.trim() ? Number(draft.lead) : null, validUntil: draft.valid || null, terms: draft.pay || null, note: draft.note || null, contactName: draft.name || null, ...(view.tender?.asked.length ? { answers: draft.answers } : {}),
          items: view.items.filter((item) => !draft.lines[item.id].none && draft.lines[item.id].price.trim()).map((item) => ({ requestItemId: item.id, unitPrice: draft.lines[item.id].price, quantity: draft.lines[item.id].quantity, note: draft.lines[item.id].note || null })),
        }),
      })
      const out = (await res.json().catch(() => ({}))) as { code?: string; itemId?: string }
      if (!res.ok) { point({ code: out.code && (out.code in w.refused || out.code === "STAFF" || out.code === "ANSWER") ? (out.code as Wrong["code"]) : "FAILED", itemId: out.itemId }); if (res.status === 409) void read(); return }
      try { sessionStorage.removeItem(kept) } catch { /* nothing kept */ }
      await read()
      setMode("sent")
      top.current?.scrollIntoView?.({ behavior: "smooth" })
    } catch {
      point({ code: "FAILED" })
    } finally {
      setBusy("")
    }
  }
  const decline = async () => {
    setBusy("decline"); setWrong(null)
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decline", reason }) })
      const out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) { setWrong({ code: out.code && out.code in w.refused ? (out.code as Wrong["code"]) : "FAILED" }); return }
      await read()
      setMode("declined")
      top.current?.scrollIntoView?.({ behavior: "smooth" })
    } catch {
      setWrong({ code: "FAILED" })
    } finally {
      setBusy("")
    }
  }
  const files = async (action: () => Promise<Response>) => {
    setBusy("file"); setWrong(null)
    try {
      const res = await action()
      const out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) setWrong({ code: out.code && out.code in w.refused ? (out.code as Wrong["code"]) : "FAILED" })
      else await read()
    } catch {
      setWrong({ code: "FAILED" })
    } finally {
      setBusy("")
    }
  }
  const attach = (file: File | undefined) => {
    if (!file) return
    if (file.size > FILE_MAX_BYTES) { setWrong({ code: "FILE_SIZE" }); return }
    const form = new FormData()
    form.append("file", file)
    void files(() => fetch(`${url}/files`, { method: "POST", body: form }))
  }

  const languages = (
    <div className="flex gap-1" role="group" aria-label="AZ RU EN">
      {LANGS.map((one) => <button key={one} type="button" aria-pressed={lang === one} data-testid={`offer-lang-${one}`} onClick={() => setPicked(one)} className="min-h-11 min-w-11 rounded-xl text-sm font-bold text-[var(--mt)] outline-none hover:text-[var(--ik)] focus-visible:ring-2 focus-visible:ring-[var(--ac)] aria-pressed:bg-[var(--cd)] aria-pressed:text-[var(--ik)]">{one.toUpperCase()}</button>)}
    </div>
  )
  if (!view || !draft) {
    const said = load.state === "invalid" ? w.invalid : load.state === "failed" ? w.failed : null
    return (
      <main className={PAGE} data-testid={`offer-${load.state}`}>
        <div className="mx-auto grid min-h-dvh max-w-md content-center justify-items-center gap-3 p-6 text-center">
          {said ? <><Picture src="warehouse/draft" className="h-16 w-16" /><h1 className="text-2xl font-extrabold">{said[0]}</h1><p className="text-[var(--mt)]">{said[1]}</p>{load.state === "failed" && <button type="button" className={PLAIN} onClick={() => { setLoad({ state: "loading" }); void read() }}><RotateCw aria-hidden />{w.again}</button>}</> : <p className="flex items-center gap-2 text-[var(--mt)]"><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden />{w.loading}</p>}
        </div>
      </main>
    )
  }

  if (view.auction) return <AuctionRoom token={token} start={view} lang={lang} onLang={setPicked} />
  const open = view.state === "open" && !view.ordered
  const last = view.dueAt, left = Math.max(0, Math.round((Date.parse(new Date(last).toLocaleDateString("en-CA")) - Date.parse(view.today)) / 86_400_000))
  const total = (value: number, currency: string) => moneyText(value, currency, lang)
  const unit = (one: string | null) => one || w.unit
  const amount = (value: number, one: string | null) => `${countText(value, lang)} ${unit(one)}`

  const contact = (view.buyer.phone || view.buyer.email) && (
    <Card testId="offer-contact">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5"><Picture src="warehouse/party" /><div className="min-w-0"><b className="block text-[17px]">{w.ask}</b><span className="block text-[15px] text-[var(--mt)] [overflow-wrap:anywhere]">{[view.buyer.person, view.buyer.name].filter(Boolean).join(", ")}</span></div></div>
        <div className="flex flex-wrap gap-2">
          {view.buyer.phone && <a className={PLAIN} href={`tel:${view.buyer.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden />{w.call}</a>}
          {view.buyer.email && <a className={PLAIN} href={`mailto:${view.buyer.email}?subject=${encodeURIComponent(view.number)}`}><Mail aria-hidden />{view.buyer.email}</a>}
        </div>
      </div>
    </Card>
  )
  const summary = view.answer && (
    <Card picture="warehouse/documents" title={w.yours} text={`${w.when}: ${day(new Date(view.answer.at).toLocaleDateString("en-CA"))}`} testId="offer-summary">
      <ul className="divide-y divide-[var(--ln)]">
        {view.items.map((item) => {
          const given = view.answer!.items.find((one) => one.requestItemId === item.id)
          return <li key={item.id} className="flex items-baseline justify-between gap-4 py-3 first:pt-0"><span className="min-w-0 [overflow-wrap:anywhere]"><b className="block">{item.name}</b><span className="text-[15px] text-[var(--mt)]">{given ? `${amount(given.quantity, item.unit)} × ${total(given.unitPrice, view.answer!.currency)}` : w.none}</span></span>{given && <b className="shrink-0 tabular-nums">{total(given.quantity * given.unitPrice, view.answer!.currency)}</b>}</li>
        })}
      </ul>
      <p className="flex items-baseline justify-between gap-4 border-t-2 border-[var(--ln)] pt-3 text-[19px] font-extrabold"><span>{w.total}</span><span className="tabular-nums">{total(view.answer.items.reduce((sum, one) => sum + one.quantity * one.unitPrice, 0), view.answer.currency)}</span></p>
      {(view.answer.leadTimeDays !== null || view.answer.terms || view.answer.validUntil) && <p className="text-[15px] text-[var(--mt)]">{[view.answer.leadTimeDays !== null ? `${w.lead} ${view.answer.leadTimeDays} ${w.days}` : "", view.answer.terms ?? "", view.answer.validUntil ? `${w.valid} ${day(view.answer.validUntil)}` : ""].filter(Boolean).join(" · ")}</p>}
    </Card>
  )

  const tender = view.tender, until = day(new Date(last).toLocaleDateString("en-CA"))
  const result = tender && view.state !== "cancelled" && !open ? (
    tender.stage === "cancelled" ? { picture: "documents/exit", title: w.cancelled, text: w.endedText }
    : tender.result === "won" ? { picture: "documents/thanks", title: tw.won, text: tw.wonText(tender.wonLots.join(", ")) }
    : tender.result === "lost" ? { picture: "documents/signed", title: tw.lost, text: tw.lostText }
    : tender.stage === "opened" ? { picture: "documents/mail", title: tw.opened, text: tw.openedText }
    : { picture: "documents/deadline", title: tw.waiting, text: tender.sealed ? tw.waitingText : tw.none }) : null
  const banner = result ?? (tender && open && mode === "sent" ? { picture: "documents/sealed", title: tw.sent, text: tw.sentText(until) } : view.state === "cancelled" ? { picture: "documents/exit", title: w.cancelled, text: w.endedText }
    : view.ordered ? { picture: "warehouse/sale", title: w.ordered, text: w.orderedText }
    : view.state !== "open" ? { picture: "documents/deadline", title: w.ended, text: w.endedText }
    : mode === "sent" ? { picture: "file/check", title: w.sent, text: w.sentText(view.buyer.name) }
    : mode === "declined" ? { picture: "documents/exit", title: w.noDone, text: w.noDoneText }
    : null)

  return (
    <main className={PAGE} data-testid="offer-page" data-mode={open ? mode : view.state}>
      <div ref={top} className={cn("mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 sm:p-5", open && mode === "form" && "pb-44 sm:pb-36")}>
        <div className="flex items-center justify-between gap-3 px-1"><span className="min-w-0 truncate text-sm font-semibold text-[var(--mt)]">{tender ? `${tw.number} ${tender.number}` : `${w.request} ${view.number}`}{view.supplier && ` · ${view.supplier}`}</span>{languages}</div>

        <header className={cn(HERO, "grid gap-3 p-5 sm:p-7")}>
          <h1 className="text-balance text-[27px] font-extrabold leading-[1.12] tracking-tight [overflow-wrap:anywhere] sm:text-[34px]" data-testid="offer-title">{tender ? tw.hello(view.buyer.name) : w.hello(view.buyer.name)}</h1>
          {tender && <p className="text-[21px] font-bold [overflow-wrap:anywhere]" data-testid="offer-tender-title">{tender.title}</p>}
          {open && mode === "form" && <p className="text-[17px] text-[#e2d1c3]">{tender ? tw.sub : w.sub(view.items.length)}</p>}
          {open && <p className="flex flex-wrap gap-2 text-[15px] font-semibold"><span className="rounded-full bg-white/12 px-3.5 py-1.5">{w.until(day(new Date(last).toLocaleDateString("en-CA")))}</span><span className={cn("rounded-full px-3.5 py-1.5", left <= 1 ? "bg-[#ffd9c2] text-[#6d2203]" : "bg-white/12")} data-testid="offer-left">{left === 0 ? w.lastDay : w.left(left)}</span>{view.neededBy && <span className="rounded-full bg-white/12 px-3.5 py-1.5">{w.needed(day(view.neededBy))}</span>}</p>}
          {view.message && <p className="whitespace-pre-wrap rounded-2xl bg-white/10 p-4 text-[16px] [overflow-wrap:anywhere]" data-testid="offer-message">{view.message}</p>}
        </header>

        {banner && (
          <Card testId="offer-banner" className="justify-items-start">
            <div className="flex items-start gap-4"><Picture src={banner.picture} className="h-14 w-14" /><div><h2 className="text-[22px] font-extrabold leading-tight">{banner.title}</h2><p className="mt-1 text-[16px] text-[var(--mt)]">{banner.text}</p></div></div>
            {open && (mode === "sent" || mode === "declined") && <button type="button" className={mode === "declined" ? MAIN : PLAIN} data-testid="offer-edit" onClick={() => { setMode("form"); top.current?.scrollIntoView?.({ behavior: "smooth" }) }}><Pencil aria-hidden />{mode === "declined" ? w.noUndo : tender ? tw.again : w.edit}</button>}
            {tender?.sealed && mode === "sent" && <p className="grid gap-1 text-[15px]"><span>{tw.seal}: <b className="font-mono" data-testid="offer-seal">{tender.sealed.seal}</b></span>{open && <span className="text-[var(--mt)]">{tw.againText}</span>}</p>}
          </Card>
        )}
        {(!open || mode === "sent") && summary}
        {tender && tender.asked.length > 0 && view.answer?.answers && <AskedSummary questions={tender.asked} answers={view.answer.answers} lang={lang} />}
        {tender && open && mode === "form" && <TenderRules tender={tender} lang={lang} until={until} />}

        {view.files.length > 0 && (
          <Card picture="documents/pdf" title={w.files} text={w.filesText} testId="offer-files">
            <ul className="grid gap-2 sm:grid-cols-2">{view.files.map((file) => <li key={file.id} className="min-w-0"><a className={cn(PLAIN, "w-full justify-start")} href={`${url}/files/${file.id}`}><Download aria-hidden /><span className="min-w-0 flex-1 truncate text-left">{file.name}</span><span className="shrink-0 text-sm font-medium text-[var(--mt)]">{sizeText(file.size)}</span></a></li>)}</ul>
          </Card>
        )}

        {open && mode === "declining" && (
          <Card picture="documents/exit" title={w.noTitle} text={w.noText} testId="offer-declining">
            <div className="flex flex-wrap gap-2">{w.noReasons.map((one) => <Choice key={one} on={reason === one} onPress={() => setReason(reason === one ? "" : one)}>{one}</Choice>)}</div>
            {wrong && <Problem>{why(wrong.code)}</Problem>}
            <div className="flex flex-wrap gap-2.5"><button type="button" className={MAIN} disabled={busy !== ""} data-testid="offer-decline-yes" onClick={() => void decline()}>{busy === "decline" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />}{w.noSend}</button><button type="button" className={PLAIN} onClick={() => setMode(view.answer ? "sent" : "form")}><ArrowLeft aria-hidden />{w.back}</button></div>
          </Card>
        )}

        {open && mode === "form" && <>
          <Card picture="warehouse/price" title={w.prices} text={w.pricesText} testId="offer-prices">
            <ul className="grid gap-3">
              {view.items.map((item, index) => {
                const one = draft.lines[item.id], bad = wrong?.itemId === item.id || (wrong?.code === "NO_PRICE" && index === 0), sum = sums.byLine[item.id]
                return (
                  <li key={item.id} id={`line-${item.id}`} data-testid={`offer-line-${item.id}`} className={cn("grid gap-3 rounded-2xl border-2 p-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,230px)] sm:p-4", bad ? "border-[var(--no)]" : !one.none && sum ? "border-[var(--ok)]" : "border-[var(--ln)]", one.none && "bg-[var(--rw)]")}>
                    <div className="min-w-0">
                      {tender && tender.lots.length > 1 && <span className="mb-1 block text-sm font-semibold text-[var(--ac)]">{tw.lots}: {tender.lots.find((lot) => lot.itemIds.includes(item.id))?.name}</span>}
                      <b className="block text-[18px] leading-snug [overflow-wrap:anywhere]">{item.name}</b>
                      <span className="mt-1 inline-flex rounded-full bg-[var(--rw)] px-3 py-1 text-[15px] font-semibold">{amount(typedPrice(one.quantity) ?? item.quantity, item.unit)}</span>
                      {item.note && <p className="mt-2 text-[15px] text-[var(--mt)] [overflow-wrap:anywhere]">{item.note}</p>}
                    </div>
                    {one.none ? <button type="button" className={cn(PLAIN, "self-start")} data-testid={`offer-have-${item.id}`} onClick={() => line(item.id, { none: false })}><RotateCw aria-hidden />{w.have}</button> : (
                      <label className="grid content-start gap-1.5">
                        <span className="text-[15px] font-semibold text-[var(--mt)]">{w.perUnit(unit(item.unit))}</span>
                        <span className="relative"><input className={cn(INPUT, "pr-16 text-right text-[21px] font-bold tabular-nums")} inputMode="decimal" autoComplete="off" aria-invalid={bad || undefined} data-testid={`offer-price-${item.id}`} value={one.price} onChange={(event) => { if (wrong?.code === "NO_PRICE") setWrong(null); line(item.id, { price: event.target.value }) }} /><span className="pointer-events-none absolute inset-y-0 right-4 grid place-items-center font-bold text-[var(--mt)]">{draft.currency === "AZN" ? "₼" : draft.currency}</span></span>
                        {sum !== null && <span className="text-right text-[15px] text-[var(--mt)]" data-testid={`offer-sum-${item.id}`}>{w.sum}: <b className="tabular-nums text-[var(--ik)]">{total(sum, draft.currency)}</b></span>}
                      </label>
                    )}
                    {bad && <div className="sm:col-span-2"><Problem>{why(wrong!.code)}</Problem></div>}
                    {!one.none && (
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 sm:col-span-2">
                        {one.open === "quantity" ? <label className="flex items-center gap-2.5 text-[15px] font-semibold">{w.quantity}<input className={cn(INPUT, "!w-28 text-right")} inputMode="decimal" autoFocus data-testid={`offer-quantity-${item.id}`} value={one.quantity} onChange={(event) => line(item.id, { quantity: event.target.value })} /></label> : <button type="button" className={LINK} data-testid={`offer-change-${item.id}`} onClick={() => line(item.id, { open: "quantity" })}>{w.change}</button>}
                        {one.open === "note" || one.note ? <input className={cn(INPUT, "min-w-0 flex-1 basis-56")} maxLength={500} placeholder={w.lineNoteHint} aria-label={w.lineNote} value={one.note} onChange={(event) => line(item.id, { note: event.target.value, open: "note" })} /> : <button type="button" className={LINK} onClick={() => line(item.id, { open: "note" })}>{w.lineNote}</button>}
                        <button type="button" className={cn(LINK, "!text-[var(--mt)]")} data-testid={`offer-none-${item.id}`} onClick={() => line(item.id, { none: true, price: "" })}><X className="h-4 w-4" aria-hidden />{w.none}</button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Card>

          {tender && tender.asked.length > 0 && <AskedForm questions={tender.asked} answers={draft.answers} onChange={(answers) => { if (wrong?.code === "ANSWER") setWrong(null); change({ answers }) }} lang={lang} wrong={wrong?.code === "ANSWER" ? wrong.itemId ?? null : null} />}

          <Card picture="accounting/term" title={w.terms} text={w.termsText} testId="offer-terms">
            <fieldset id="lead" className="grid gap-2"><legend className="mb-2 font-bold">{w.lead}</legend>
              <div className="flex flex-wrap items-center gap-2">
                {w.leadChoice.map(([days, label]) => <Choice key={days} on={!other.lead && draft.lead === String(days)} onPress={() => { setOther({ ...other, lead: false }); change({ lead: draft.lead === String(days) ? "" : String(days) }) }}>{label}</Choice>)}
                {other.lead || (draft.lead && !w.leadChoice.some(([days]) => String(days) === draft.lead)) ? <label className="flex items-center gap-2"><input className={cn(INPUT, "!w-24 text-right")} inputMode="numeric" autoFocus={other.lead} aria-label={w.lead} aria-invalid={wrong?.code === "LEAD" || undefined} value={draft.lead} onChange={(event) => { setWrong(null); change({ lead: event.target.value }) }} />{w.days}</label> : <Choice on={false} onPress={() => { setOther({ ...other, lead: true }); change({ lead: "" }) }}>{w.leadOther}</Choice>}
              </div>{wrong?.code === "LEAD" && <Problem>{w.refused.LEAD}</Problem>}
            </fieldset>
            <fieldset className="grid gap-2"><legend className="mb-2 font-bold">{w.pay}</legend>
              <div className="flex flex-wrap items-center gap-2">
                {w.payChoice.map((label) => <Choice key={label} on={!other.pay && draft.pay === label} onPress={() => { setOther({ ...other, pay: false }); change({ pay: draft.pay === label ? "" : label }) }}>{label}</Choice>)}
                {other.pay || (draft.pay && !w.payChoice.includes(draft.pay)) ? <input className={cn(INPUT, "min-w-0 flex-1 basis-56")} maxLength={1000} autoFocus={other.pay} aria-label={w.pay} value={draft.pay} onChange={(event) => change({ pay: event.target.value })} /> : <Choice on={false} onPress={() => { setOther({ ...other, pay: true }); change({ pay: "" }) }}>{w.payOther}</Choice>}
              </div>
            </fieldset>
            <fieldset id="valid" className="grid gap-2"><legend className="mb-2 font-bold">{w.valid}</legend>
              <div className="flex flex-wrap items-center gap-2">
                {w.validChoice.map(([days, label]) => { const value = shift(view.today, days); return <Choice key={days} on={!other.valid && draft.valid === value} onPress={() => { setOther({ ...other, valid: false }); change({ valid: draft.valid === value ? "" : value }) }}>{label}</Choice> })}
                {other.valid || (draft.valid && !w.validChoice.some(([days]) => shift(view.today, days) === draft.valid)) ? <input type="date" className={cn(INPUT, "!w-auto")} min={view.today} aria-label={w.valid} aria-invalid={wrong?.code === "VALID" || undefined} value={draft.valid} onChange={(event) => { setWrong(null); change({ valid: event.target.value }) }} /> : <Choice on={false} onPress={() => { setOther({ ...other, valid: true }); change({ valid: "" }) }}>{w.validOther}</Choice>}
              </div>{wrong?.code === "VALID" && <Problem>{w.refused.VALID}</Problem>}
            </fieldset>
            <fieldset className="grid gap-2"><legend className="mb-2 font-bold">{w.currency}</legend><div className="flex flex-wrap gap-2">{OFFER_CURRENCIES.map((one) => <Choice key={one} on={draft.currency === one} onPress={() => change({ currency: one })} testId={`offer-currency-${one}`}>{one}</Choice>)}</div></fieldset>
          </Card>

          <Card picture="documents/add" title={w.extra} text={w.extraText} testId="offer-extra">
            <label className="grid gap-1.5 font-bold">{w.name}<input className={cn(INPUT, "font-normal")} maxLength={120} autoComplete="name" value={draft.name} onChange={(event) => change({ name: event.target.value })} /></label>
            <label className="grid gap-1.5 font-bold">{w.note}<textarea className={cn(INPUT, "min-h-24 font-normal")} maxLength={1000} placeholder={w.noteHint} value={draft.note} onChange={(event) => change({ note: event.target.value })} /></label>
            <div className="grid gap-2">
              {view.ownFiles.map((file) => <p key={file.id} className="flex items-center gap-3 rounded-xl bg-[var(--rw)] py-1 pl-3.5"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" className="grid h-11 w-11 place-items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac)]" aria-label={`${w.remove}: ${file.name}`} disabled={busy !== ""} onClick={() => void files(() => fetch(`${url}/files/${file.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden /></button></p>)}
              <input ref={picker} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx" data-testid="offer-file" onChange={(event) => { attach(event.target.files?.[0]); event.target.value = "" }} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><button type="button" className={PLAIN} disabled={busy !== ""} onClick={() => picker.current?.click()}>{busy === "file" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Paperclip aria-hidden />}{w.attach}</button><span className="text-sm text-[var(--mt)]">{w.attachHint}</span></div>
              {wrong && ["FILE_SIZE", "FILE_TYPE", "TOO_MANY"].includes(wrong.code) && <Problem>{why(wrong.code)}</Problem>}
            </div>
          </Card>
          <button type="button" className={cn(LINK, "justify-self-center !text-[var(--mt)]")} data-testid="offer-decline" onClick={() => { setWrong(null); setMode("declining") }}>{w.no}</button>
        </>}

        {tender && <TenderQuestions tender={tender} lang={lang} open={open} onAsk={async (text) => {
          const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ask", text }) }).catch(() => null)
          const code = res?.ok ? null : ((await res?.json().catch(() => ({}))) as { code?: string } | undefined)?.code
          if (res?.ok) { await read(); return null }
          return code === "STAFF" || code === "TEXT" || code === "TOO_MANY" ? code : "OTHER"
        }} />}
        {contact}
      </div>

      {open && mode === "form" && (
        <div id="send" className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--ln)] bg-[var(--cd)] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-14px_30px_-22px_rgb(40_25_10/0.6)]">
          <div className="mx-auto grid max-w-3xl gap-2">
            {wrong && ["ENDED", "ORDERED", "SLOW", "FAILED", "STAFF"].includes(wrong.code) && <Problem testId="offer-send-problem">{why(wrong.code)}</Problem>}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0"><span className="block text-sm text-[var(--mt)]">{w.total} · {w.filled(sums.filled, view.items.length)}</span><b className="block text-[24px] font-extrabold leading-tight tabular-nums" data-testid="offer-total">{total(sums.total, draft.currency)}</b></div>
              <button type="button" className={cn(MAIN, "max-sm:w-full")} disabled={busy !== ""} data-testid="offer-send" onClick={() => void send()}>{busy === "send" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}{busy === "send" ? w.sending : tender ? tw.send : view.answer ? w.resend : w.send}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

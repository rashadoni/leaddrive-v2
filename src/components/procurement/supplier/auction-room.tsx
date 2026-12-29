"use client"

/**
 * An auction as a supplier sees it (docs/module-plans/procurement-merge.md, stage 6): first their prices by line, then two numbers
 * — the lowest and their own — a clock and one button that goes below the lowest by a step. Whose the lowest is, nobody is told.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Mail, Phone, Send, TrendingDown, Trophy } from "lucide-react"
import { clockText, useLeft } from "@/components/procurement/auction/clock"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { formatDateTime } from "@/lib/format-date"
import { totalOf, typedMoney } from "@/lib/procurement/auction/rules"
import type { InquiryLang, SupplierOfferView } from "@/lib/procurement/inquiry/rules"
import { cn } from "@/lib/utils"
import { AUCTION_WORDS, type AuctionWords } from "./auction-words"
import { Card, HERO, INPUT, LINK, MAIN, PAGE, PLAIN, Problem, RING, countText, moneyText } from "./kit"

const LANGS: InquiryLang[] = ["az", "ru", "en"]
type Wrong = keyof AuctionWords["refused"]

export function AuctionRoom({ token, start, lang, onLang }: { token: string; start: SupplierOfferView; lang: InquiryLang; onLang: (lang: InquiryLang) => void }) {
  const [view, setView] = useState(start), auction = view.auction!, w = AUCTION_WORDS[lang], url = `/api/v1/public/supplier-offers/${token}`
  const [prices, setPrices] = useState<Record<string, string>>({}), [name, setName] = useState(""), [own, setOwn] = useState<string | null>(null), [sure, setSure] = useState<number | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<Wrong | null>(null)
  const reads = useRef(0), over = useRef(false), { stage } = auction, live = stage === "running" || stage === "before"
  const left = useLeft(stage === "before" ? auction.startAt : auction.endsAt, auction.now)
  const read = useCallback(async () => {
    const mine = ++reads.current, res = await fetch(url, { cache: "no-store" }).catch(() => null)
    if (res?.ok && mine === reads.current) setView(((await res.json()) as { data: SupplierOfferView }).data)
  }, [url])
  useEffect(() => (live ? startVisibleInterval(() => void read(), stage === "before" ? 15_000 : 3000) : undefined), [live, stage, read])
  useEffect(() => { if (left > 0) { over.current = false; return } if (!over.current && live) { over.current = true; void read() } }, [left, live, read])
  // The lowest price has moved while the person was deciding: the question is asked anew.
  useEffect(() => { if (sure !== null && auction.next !== null && sure > auction.next) { setSure(null); setWrong("TOO_HIGH") } }, [auction.next, sure])
  const money = (value: number) => moneyText(value, auction.currency, lang)
  const send = async (body: object) => {
    setBusy(true); setWrong(null)
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "bid", ...body }) }), out = (await res.json().catch(() => ({}))) as { code?: string }
      if (!res.ok) setWrong(out.code && out.code in w.refused ? (out.code as Wrong) : "FAILED"); else setOwn(null)
      setSure(null); await read()
    } catch { setWrong("FAILED") } finally { setBusy(false) }
  }
  const read1 = view.items.map((item) => ({ requestItemId: item.id, quantity: item.quantity, unitPrice: typedMoney(prices[item.id]) }))
  const total = totalOf(read1.map((one) => ({ ...one, unitPrice: one.unitPrice ?? 0 })))
  const enter = () => { if (read1.some((one) => one.unitPrice === undefined)) { setWrong("ALL_LINES"); return } if (read1.some((one) => one.unitPrice === null)) { setWrong("PRICE"); return } void send({ items: view.items.map((item) => ({ requestItemId: item.id, unitPrice: prices[item.id] })), contactName: name }) }
  const ask = (value: number | null | undefined) => { if (!value) { setWrong("PRICE"); return } if (auction.next !== null && value > auction.next) { setWrong("TOO_HIGH"); return } setWrong(null); setSure(value) }
  const problem = wrong && <Problem testId="room-problem">{w.refused[wrong]}</Problem>, leads = auction.own?.leads === true
  const end = stage === "cancelled" ? [w.cancelled, w.cancelledText] : auction.result === "won" ? [w.won, w.wonText] : auction.result === "lost" ? [w.lost, w.lostText] : stage === "running" || stage === "before" ? null : [w.ended, auction.own ? w.endedText : w.notIn]
  const lines = (
    <Card title={w.first} text={w.firstText} picture="warehouse/price" testId="room-first">
      <ul className="grid gap-3">{view.items.map((item) => <li key={item.id} className="grid gap-2 rounded-2xl bg-[var(--rw)] p-3.5 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center"><span className="min-w-0"><b className="block text-[17px] leading-snug [overflow-wrap:anywhere]">{item.name}</b>{item.note && <span className="text-[15px] text-[var(--mt)]">{item.note}</span>}</span><label className="grid gap-1 text-sm text-[var(--mt)]">{w.price(`${countText(item.quantity, lang)} ${item.unit ?? ""}`.trim())}<span className="relative"><input inputMode="decimal" className={cn(INPUT, "pr-9 font-bold tabular-nums")} value={prices[item.id] ?? ""} onChange={(event) => { setWrong(null); setPrices({ ...prices, [item.id]: event.target.value }) }} data-testid={`room-price-${item.id}`} /><span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--mt)]" aria-hidden>{auction.currency === "AZN" ? "₼" : ""}</span></span></label></li>)}</ul>
      <label className="grid gap-1.5 text-[15px] font-bold">{w.contact}<input className={INPUT} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ln)] pt-4"><span><span className="text-[15px] text-[var(--mt)]">{w.total}</span><b className="block text-[26px] leading-tight tabular-nums" data-testid="room-total">{money(total)}</b></span>{stage === "running" && <button type="button" className={cn(MAIN, "max-sm:w-full")} disabled={busy} onClick={enter} data-testid="room-enter">{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{w.enter}</button>}</div>
      {problem}
    </Card>
  )
  return (
    <main className={PAGE} data-testid="room" data-stage={stage}>
      <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 p-3 pb-10 sm:p-5">
        <header className="flex items-center justify-between gap-3 px-1"><span className="min-w-0 truncate text-[15px] text-[var(--mt)]">{w.name} {auction.number} · {view.supplier}</span><div className="flex shrink-0 gap-1" role="group" aria-label="AZ RU EN">{LANGS.map((one) => <button key={one} type="button" aria-pressed={lang === one} onClick={() => onLang(one)} data-testid={`room-lang-${one}`} className={cn("min-h-11 min-w-11 rounded-xl text-[15px] font-bold text-[var(--mt)] aria-pressed:bg-[var(--cd)] aria-pressed:text-[var(--ik)]", RING)}>{one.toUpperCase()}</button>)}</div></header>
        <section className={cn(HERO, "grid gap-3 p-5 sm:p-7")}>
          <h1 className="text-balance text-[24px] font-extrabold leading-[1.15] tracking-tight sm:text-[30px]" data-testid="room-title">{end ? end[0] : w.hello(view.buyer.name)}</h1>
          <p className="text-[17px] font-semibold text-[#e2d1c3] [overflow-wrap:anywhere]">{end ? end[1] : auction.title}</p>
          {live && <p className="flex flex-wrap items-baseline gap-x-3"><span className="text-[#dcc9ba]">{stage === "before" ? w.startsIn : w.left}</span><b className={cn("text-[44px] leading-none tabular-nums", stage === "running" && left < 300_000 && "text-[#ffb3a8]")} data-testid="room-clock">{clockText(left)}</b></p>}
          {stage === "before" && <p className="text-[#dcc9ba]">{w.startsAt(formatDateTime(new Date(auction.startAt), lang))}. {w.beforeText}</p>}
        </section>
        {auction.own && (
          <Card testId="room-prices" className={cn("border-2", stage === "running" ? (leads ? "border-[var(--ok)]" : "border-[var(--no)]") : "border-transparent")}>
            {stage === "running" && <p className={cn("flex items-center gap-2.5 text-[21px] font-extrabold", leads ? "text-[var(--ok)]" : "text-[var(--no)]")} data-testid="room-place" aria-live="polite">{leads ? <Trophy className="size-6 shrink-0" aria-hidden /> : <TrendingDown className="size-6 shrink-0" aria-hidden />}{leads ? w.leads : w.behind}</p>}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 min-[440px]:grid-cols-2"><div className="rounded-2xl bg-[var(--rw)] p-3.5"><span className="text-[15px] text-[var(--mt)]">{w.best}</span><b className="block text-[22px] leading-tight tabular-nums sm:text-[30px]" data-testid="room-best">{money(auction.best!)}</b></div><div className="rounded-2xl bg-[var(--rw)] p-3.5"><span className="text-[15px] text-[var(--mt)]">{w.yours}</span><b className="block text-[22px] leading-tight tabular-nums sm:text-[30px]" data-testid="room-own">{money(auction.own.total)}</b></div></div>
            {stage === "running" && (sure !== null ? (
              <div className="grid gap-3 rounded-2xl bg-[var(--rw)] p-4" data-testid="room-sure"><b className="text-[20px]">{w.sure(money(sure))}</b><span className="text-[var(--mt)]">{w.sureText}</span><div className="flex flex-wrap gap-2.5"><button type="button" autoFocus className={cn(MAIN, "max-sm:w-full")} disabled={busy} onClick={() => void send({ total: sure })} data-testid="room-yes">{busy && <Loader2 className="animate-spin" aria-hidden />}{w.yes}</button><button type="button" className={PLAIN} disabled={busy} onClick={() => setSure(null)}>{w.no}</button></div></div>
            ) : <div className="grid gap-3">
              <p className="text-[15px] text-[var(--mt)]">{leads ? w.leadsText : w.behindText}</p>
              {!leads && auction.next! > 0 && <button type="button" className={cn(MAIN, "justify-self-start max-sm:w-full")} onClick={() => ask(auction.next)} data-testid="room-step"><TrendingDown aria-hidden />{w.offer(money(auction.next!))}</button>}
              {own === null ? <button type="button" className={cn(LINK, "justify-self-start")} onClick={() => { setOwn(""); setWrong(null) }} data-testid="room-own-open">{w.own}</button> : <form className="flex flex-wrap items-end gap-2.5" onSubmit={(event) => { event.preventDefault(); ask(typedMoney(own)) }}><label className="grid gap-1 text-sm text-[var(--mt)]">{w.ownHint(money(auction.next!))}<input autoFocus inputMode="decimal" className={cn(INPUT, "max-w-56 font-bold tabular-nums")} value={own} onChange={(event) => { setWrong(null); setOwn(event.target.value) }} data-testid="room-own-sum" /></label><button type="submit" className={PLAIN} data-testid="room-own-send">{w.send}</button></form>}
            </div>)}
            {problem}
            {stage === "running" && <p className="text-[15px] text-[var(--mt)]">{w.extend(auction.extendMinutes)}</p>}
          </Card>
        )}
        {!auction.own && stage === "running" && <Card testId="room-best-only"><span className="text-[15px] text-[var(--mt)]">{w.best}</span><b className="text-[28px] leading-none tabular-nums" data-testid="room-best">{auction.best === null ? w.nobody : money(auction.best)}</b></Card>}
        {!auction.own && live && lines}
        {view.message && <p className="whitespace-pre-wrap rounded-2xl bg-[var(--cd)] p-4 [overflow-wrap:anywhere]">{view.message}</p>}
        {(view.buyer.phone || view.buyer.email) && <Card title={w.questions} text={[view.buyer.person, view.buyer.name].filter(Boolean).join(", ")} picture="warehouse/party"><div className="flex flex-wrap gap-2">{view.buyer.phone && <a className={PLAIN} href={`tel:${view.buyer.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden />{w.call}</a>}{view.buyer.email && <a className={cn(PLAIN, "min-w-0")} href={`mailto:${view.buyer.email}`}><Mail aria-hidden /><span className="truncate">{view.buyer.email}</span></a>}</div></Card>}
      </div>
    </main>
  )
}

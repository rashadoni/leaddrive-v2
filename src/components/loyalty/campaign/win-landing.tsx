"use client"

/** The first page a shopper sees (`/k/win/<token>`). The staff's form draws this same page beside itself, live. */
import type { ReactNode } from "react"
import { ArrowRight, Clock, Gift } from "lucide-react"
import type { ShopperEntry, ShopperOffer } from "@/lib/loyalty/campaign/store"
import type { WinWords } from "./win-words"

const day = (value: string) => value.split("-").reverse().join(".")

export type LandingOffer = Pick<ShopperOffer, "phase" | "minItems" | "dailyReceipts" | "startsOn" | "endsOn" | "collectUntil" | "products" | "prizes">

export function WinLanding({ w, sms, offer, signedIn, rules, onRules, onTake, onSignIn, waits, onWaits, mine }: { w: WinWords; sms: boolean; offer: LandingOffer; signedIn: boolean; rules: boolean; onRules: () => void; onTake: () => void; onSignIn: () => void; /** A box not opened yet, or a prize not collected: said first, whoever came back came for it. */ waits?: ShopperEntry | null; onWaits?: () => void; mine?: ReactNode }) {
  return (
    <>
      <section className="lw-hero">
        <h1>{w.headline(offer.minItems)}</h1>
        <Shelf />
      </section>
      <section className="lw-sheet">
        {waits && (
          <button type="button" className="lw-waits" onClick={onWaits} data-testid="win-waits">
            <Gift aria-hidden /><span><b>{waits.state === "box" ? w.boxWaits : w.prizeWaits(waits.prize ?? "")}</b>{waits.state === "box" ? w.open : w.showCode}</span><ArrowRight aria-hidden />
          </button>
        )}
        {offer.phase === "open" ? (
          <ol className="lw-how">{w.how(sms).map((line, index) => <li key={line}><b>{index + 1}</b>{line}</li>)}</ol>
        ) : (
          <p className="lw-notice" data-testid="win-phase">{offer.phase === "soon" ? w.soon(day(offer.startsOn)) : offer.phase === "paused" ? w.paused : w.over}</p>
        )}
        <h2>{w.prizes}</h2>
        <ul className="lw-prizes">{offer.prizes.map((prize, index) => <li key={`${index}${prize}`}><Gift aria-hidden />{prize}</li>)}</ul>
        <p className="lw-when"><Clock aria-hidden />{day(offer.startsOn)} – {day(offer.endsOn)}</p>
        {rules && (
          <ul className="lw-rules">
            <li>{w.ruleItems(offer.minItems)}</li>
            <li>{w.ruleOnce}</li>
            <li>{w.ruleDaily(offer.dailyReceipts)}</li>
            <li>{w.ruleCollect(day(offer.collectUntil))}</li>
            <li>{w.ruleProducts}: {offer.products.join(", ")}.</li>
          </ul>
        )}
        <span className="lw-grow" />
        {offer.phase === "open" && <button type="button" className="lw-btn" onClick={onTake} data-testid="win-take">{w.take} <ArrowRight aria-hidden /></button>}
        {offer.phase !== "open" && offer.phase !== "soon" && !signedIn && (
          <>
            <p className="lw-fine">{w.overMine}</p>
            <button type="button" className="lw-btn" onClick={onSignIn}>{w.signIn}</button>
          </>
        )}
        <button type="button" className="lw-link" onClick={onRules} aria-expanded={rules}>{rules ? w.hideRules : w.rules}</button>
        {mine}
      </section>
    </>
  )
}

function Shelf() {
  return (
    <svg className="lw-shelf" viewBox="0 0 346 118" aria-hidden="true">
      <rect x="20" y="42" width="46" height="58" rx="5" fill="#fff" stroke="#1b1404" strokeWidth="3" />
      <rect x="29" y="56" width="28" height="18" rx="3" fill="#1b1404" />
      <path d="M80 100V54c0-6 4-9 4-16h20c0 7 4 10 4 16v46z" fill="#fff" stroke="#1b1404" strokeWidth="3" />
      <rect x="86" y="64" width="16" height="22" rx="2" fill="#e59a00" />
      <rect x="134" y="52" width="82" height="48" rx="5" fill="#1b1404" />
      <rect x="127" y="38" width="96" height="20" rx="5" fill="#1b1404" />
      <rect x="168" y="38" width="14" height="62" fill="#fff" />
      <path d="M175 38c-10-17-31-15-27-4 3 7 19 5 27 4zm0 0c10-17 31-15 27-4-3 7-19 5-27 4z" fill="#fff" stroke="#1b1404" strokeWidth="3" strokeLinejoin="round" />
      <path d="M234 100l4-52h34l4 52z" fill="#fff" stroke="#1b1404" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="255" cy="75" r="9" fill="#e59a00" />
      <rect x="288" y="58" width="40" height="42" rx="5" fill="#fff" stroke="#1b1404" strokeWidth="3" />
      <path d="M296 72h24M296 82h16" stroke="#1b1404" strokeWidth="3" strokeLinecap="round" />
      <rect x="6" y="100" width="334" height="12" rx="4" fill="#1b1404" />
    </svg>
  )
}

"use client"

/**
 * A receipt campaign on the shopper's phone (`/k/win/<token>`): the campaign →
 * the number and its code → the photo of the receipt → the answer → the box →
 * the prize's code. No login and no app; the session is a cookie the page's
 * scripts cannot read, so a winner who comes back sees their code again.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, ArrowLeft, ArrowRight, Camera, Check, Clock, Gift, ImageIcon, Loader2, Store, X } from "lucide-react"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { ShopperEntry, ShopperOffer } from "@/lib/loyalty/campaign/store"
import { WIN_WORDS, type WinLocale, type WinWords } from "./win-words"
import "./win-view.css"

type Load = { state: "loading" | "gone" | "failed" } | { state: "ok"; offer: ShopperOffer }
type Step = "land" | "phone" | "code" | "receipt" | "checking" | "entry"
type Answer = { success?: boolean; code?: string; sentTo?: string; resendInSeconds?: number; retryAfterSeconds?: number; noWhatsApp?: boolean; entry?: ShopperEntry }

const LONGEST_SIDE = 2000
const day = (value: string) => value.split("-").reverse().join(".")

/** A phone's photo is 4–12 MB; the reader needs a tenth of it. Whatever the browser cannot draw is sent as it is. */
async function shrink(file: File): Promise<Blob> {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" })
    const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(picture.width * scale)
    canvas.height = Math.round(picture.height * scale)
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86))
    return blob ?? file
  } catch {
    return file
  }
}

function problem(w: WinWords, body: Answer | null): string {
  if (body?.code === "CODE_NOT_SENT" && body.noWhatsApp) return w.errors.NO_WHATSAPP
  return (body?.code && w.errors[body.code]) || w.failed
}

export function WinView({ token }: { token: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [lang, setLang] = useState<WinLocale | null>(null)
  const [step, setStep] = useState<Step>("land")
  const [entryId, setEntryId] = useState<string | null>(null)
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [sentTo, setSentTo] = useState("")
  const [resendAt, setResendAt] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [rules, setRules] = useState(false)
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const base = `/api/v1/public/loyalty-win/${encodeURIComponent(token)}`

  const read = useCallback(async (): Promise<ShopperOffer | null> => {
    try {
      const response = await fetch(base, { cache: "no-store" })
      if (response.status === 404) {
        setLoad({ state: "gone" })
        return null
      }
      const body = (await response.json().catch(() => null)) as { data?: ShopperOffer } | null
      if (!response.ok || !body?.data) throw new Error(String(response.status))
      const offer = body.data
      setLoad({ state: "ok", offer })
      return offer
    } catch {
      setLoad((now) => (now.state === "ok" ? now : { state: "failed" }))
      return null
    }
  }, [base])

  /** Where a signed-in shopper continues: a box not opened yet, else the newest receipt, else the camera. */
  const goOn = useCallback((offer: ShopperOffer) => {
    if (!offer.me) return
    const next = offer.me.entries.find((entry) => entry.state === "box") ?? offer.me.entries[0]
    setEntryId(next?.id ?? null)
    setStep(next ? "entry" : offer.phase === "open" ? "receipt" : "land")
  }, [])

  useEffect(() => {
    void read().then((offer) => offer && goOn(offer))
  }, [read, goOn])

  const offer = load.state === "ok" ? load.offer : null
  const entry = offer?.me?.entries.find((row) => row.id === entryId) ?? null

  // While a person is looking at the receipt, the page asks for the answer itself.
  const waiting = step === "entry" && entry?.state === "review"
  useEffect(() => {
    if (!waiting) return
    return startVisibleInterval(() => void read(), 20_000)
  }, [waiting, read])

  useEffect(() => {
    if (step !== "code" || resendAt <= Date.now()) return
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [step, resendAt])

  useEffect(() => () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl)
  }, [photoUrl])

  const locale: WinLocale = lang ?? offer?.locale ?? "az"
  const w = WIN_WORDS[locale]
  const go = (next: Step) => {
    setError(null)
    setStep(next)
  }

  async function post(path: string, payload: BodyInit, json = true): Promise<{ status: number; body: Answer | null }> {
    try {
      const response = await fetch(`${base}/${path}`, { method: "POST", ...(json ? { headers: { "Content-Type": "application/json" } } : {}), body: payload })
      return { status: response.status, body: (await response.json().catch(() => null)) as Answer | null }
    } catch {
      return { status: 0, body: null }
    }
  }

  async function sendCode() {
    if (busy) return
    setError(null)
    if (phone.replace(/\D/g, "").length < 9) return setError(w.errors.BAD_PHONE)
    setBusy(true)
    const { status, body } = await post("code", JSON.stringify({ phone, locale }))
    setBusy(false)
    if (status === 404) return setLoad({ state: "gone" })
    // A code sent a moment ago is still good: go on to it.
    if (body?.success || body?.code === "CODE_TOO_SOON") {
      setSentTo(body.sentTo ?? "")
      setResendAt(Date.now() + (body.resendInSeconds ?? body.retryAfterSeconds ?? 60) * 1000)
      setClock(Date.now())
      if (step !== "code") setCode("")
      setStep("code")
      if (body.code && step === "code") setError(problem(w, body))
      return
    }
    setError(problem(w, body))
  }

  async function confirm() {
    if (busy) return
    setError(null)
    if (code.length !== 6) return setError(w.errors.CODE_REQUIRED)
    setBusy(true)
    const { body } = await post("confirm", JSON.stringify({ phone, code }))
    if (!body?.success) {
      setBusy(false)
      return setError(problem(w, body))
    }
    const fresh = await read()
    setBusy(false)
    if (fresh?.me) goOn(fresh)
    else setError(w.failed)
  }

  async function sendPhoto(file: File | undefined) {
    if (!file || busy) return
    setBusy(true)
    setError(null)
    setPhotoUrl(URL.createObjectURL(file))
    setStep("checking")
    const form = new FormData()
    form.set("photo", await shrink(file), "receipt.jpg")
    const { status, body } = await post("receipt", form, false)
    if (body?.success && body.entry) {
      await read()
      setEntryId(body.entry.id)
      setStep("entry")
    } else if (status === 401) {
      await read()
      setStep("phone")
    } else {
      setStep("receipt")
      setError(problem(w, body))
    }
    setBusy(false)
  }

  async function openBox() {
    if (!entry || opening) return
    setOpening(true)
    setError(null)
    const [{ body }] = await Promise.all([post("draw", JSON.stringify({ entryId: entry.id })), new Promise((resolve) => setTimeout(resolve, 1000))])
    if (body?.success) await read()
    else setError(problem(w, body))
    setOpening(false)
  }

  if (load.state !== "ok" || !offer) {
    return (
      <main className="lw lw-plain" data-testid="win-page">
        <div className="lw-answer">
          {load.state === "loading" ? <p className="lw-sub"><Loader2 className="lw-spin" /> {w.loading}</p> : (
            <>
              <h1>{load.state === "gone" ? w.gone : w.failed}</h1>
              {load.state === "gone" ? <p className="lw-sub">{w.goneText}</p> : <button type="button" className="lw-btn" onClick={() => void read().then((next) => next && goOn(next))}>{w.retry}</button>}
            </>
          )}
        </div>
      </main>
    )
  }

  const gold = step === "land" || (step === "entry" && (entry?.state === "box" || entry?.state === "won"))
  const sms = offer.channel === "sms"
  const waitSeconds = Math.max(0, Math.ceil((resendAt - clock) / 1000))
  const mayShoot = offer.phase === "open"
  const usedToday = offer.me?.usedToday ?? 0
  const languages: WinLocale[] = offer.locale === "en" ? ["az", "ru", "en"] : ["az", "ru"]
  const again = mayShoot ? <button type="button" className={entry?.state === "won" || entry?.state === "review" ? "lw-link" : "lw-btn"} onClick={() => go("receipt")} data-testid="win-another">{w.another}</button> : null
  const note = error ? <p className="lw-error" role="alert"><AlertTriangle aria-hidden /> {error}</p> : null

  return (
    <main className={`lw ${gold ? "lw-gold" : "lw-plain"}`} lang={locale} data-testid="win-page" data-step={step}>
      <header className="lw-top">
        <b>{offer.campaign}</b>
        <span className="lw-langs">
          {languages.map((language) => (
            <button key={language} type="button" aria-pressed={locale === language} onClick={() => setLang(language)}>{language.toUpperCase()}</button>
          ))}
        </span>
      </header>

      {step === "land" && (
        <>
          <section className="lw-hero">
            <h1>{w.headline(offer.minItems)}</h1>
            <Shelf />
          </section>
          <section className="lw-sheet">
            {offer.phase === "open" ? (
              <ol className="lw-how">{w.how(sms).map((line, index) => <li key={line}><b>{index + 1}</b>{line}</li>)}</ol>
            ) : (
              <p className="lw-notice" data-testid="win-phase">{offer.phase === "soon" ? w.soon(day(offer.startsOn)) : offer.phase === "paused" ? w.paused : w.over}</p>
            )}
            <h2>{w.prizes}</h2>
            <ul className="lw-prizes">{offer.prizes.map((prize) => <li key={prize}><Gift aria-hidden />{prize}</li>)}</ul>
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
            {offer.phase === "open" && <button type="button" className="lw-btn" onClick={() => go(offer.me ? "receipt" : "phone")} data-testid="win-take">{w.take} <ArrowRight aria-hidden /></button>}
            {offer.phase !== "open" && offer.phase !== "soon" && !offer.me && (
              <>
                <p className="lw-fine">{w.overMine}</p>
                <button type="button" className="lw-btn" onClick={() => go("phone")}>{w.signIn}</button>
              </>
            )}
            <button type="button" className="lw-link" onClick={() => setRules((open) => !open)} aria-expanded={rules}>{rules ? w.hideRules : w.rules}</button>
          </section>
        </>
      )}

      {step === "phone" && (
        <form className="lw-pad" onSubmit={(event) => { event.preventDefault(); void sendCode() }}>
          <button type="button" className="lw-back" onClick={() => go("land")}><ArrowLeft aria-hidden /> {w.back}</button>
          <h1>{w.phoneTitle}</h1>
          <p className="lw-sub">{w.phoneText(sms)}</p>
          <input className="lw-field" type="tel" inputMode="tel" autoComplete="tel" autoFocus maxLength={20} value={phone} placeholder="050 123 45 67" aria-label={w.phoneTitle} onChange={(event) => setPhone(event.target.value)} data-testid="win-phone" />
          <p className="lw-fine">{w.phoneHint}</p>
          {note}
          <p className="lw-fine">{w.consent}</p>
          <span className="lw-grow" />
          <button type="submit" className="lw-btn" aria-disabled={busy} data-testid="win-send">{busy ? w.sending : w.send}</button>
        </form>
      )}

      {step === "code" && (
        <form className="lw-pad" onSubmit={(event) => { event.preventDefault(); void confirm() }}>
          <button type="button" className="lw-back" onClick={() => go("phone")}><ArrowLeft aria-hidden /> {w.back}</button>
          <h1>{w.codeTitle}</h1>
          <p className="lw-sub">{w.codeText(sentTo)}</p>
          <input className="lw-field lw-code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} placeholder="••••••" aria-label={w.codeLabel} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="win-code" />
          {note}
          <span className="lw-grow" />
          <button type="submit" className="lw-btn" aria-disabled={busy} data-testid="win-confirm">{busy ? w.confirming : w.confirm}</button>
          {waitSeconds > 0 ? <p className="lw-fine lw-center">{w.resendIn(waitSeconds)}</p> : <button type="button" className="lw-link" onClick={() => void sendCode()}>{w.resend}</button>}
        </form>
      )}

      {step === "receipt" && (
        <section className="lw-pad">
          <h1>{w.receiptTitle}</h1>
          <p className="lw-sub">{w.receiptText(offer.minItems)}</p>
          <ul className="lw-tips">{w.tips(day(offer.startsOn), day(offer.endsOn)).map((tip) => <li key={tip}><Check aria-hidden />{tip}</li>)}</ul>
          <p className="lw-fine">{w.used(usedToday, offer.dailyReceipts)}</p>
          {note}
          <span className="lw-grow" />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { void sendPhoto(event.target.files?.[0]); event.target.value = "" }} />
          <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" hidden data-testid="win-file" onChange={(event) => { void sendPhoto(event.target.files?.[0]); event.target.value = "" }} />
          <button type="button" className="lw-btn" onClick={() => camera.current?.click()} data-testid="win-shoot"><Camera aria-hidden /> {w.shoot}</button>
          <button type="button" className="lw-link" onClick={() => gallery.current?.click()}><ImageIcon aria-hidden /> {w.gallery}</button>
          <MyReceipts w={w} entries={offer.me?.entries ?? []} current={null} onPick={(id) => { setEntryId(id); go("entry") }} />
        </section>
      )}

      {step === "checking" && (
        <section className="lw-pad lw-center" aria-live="polite">
          <h1>{w.checking}</h1>
          <p className="lw-sub">{w.checkingText}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- the shopper's own photo, from this phone */}
          {photoUrl && <img className="lw-photo" src={photoUrl} alt="" />}
          <ul className="lw-checks">{w.checks(offer.minItems).map((line) => <li key={line}><Loader2 className="lw-spin" aria-hidden />{line}</li>)}</ul>
        </section>
      )}

      {step === "entry" && entry && (
        <section className="lw-answer" data-testid={`win-entry-${entry.state}`}>
          {entry.state === "box" && (
            <>
              <span className="lw-ok"><Check aria-hidden /> {w.accepted}</span>
              <h1>{w.boxTitle}</h1>
              <button type="button" className="lw-gift" onClick={() => void openBox()} aria-label={w.open}><GiftBox open={opening} /></button>
              {note}
              <button type="button" className="lw-btn" onClick={() => void openBox()} aria-disabled={opening} data-testid="win-open"><Gift aria-hidden /> {w.open}</button>
            </>
          )}
          {entry.state === "won" && (
            <>
              <span className="lw-prize"><Gift aria-hidden /></span>
              <h1>{w.won}</h1>
              <p className="lw-won">{w.wonText(entry.prize ?? "")}</p>
              <div className="lw-ticket">
                <span>{w.prizeCode}</span>
                <b data-testid="win-prize-code">{entry.code}</b>
                <em className={entry.handedAt ? "is-done" : ""}>{entry.handedAt ? w.collected : w.notCollected}</em>
              </div>
              {!entry.handedAt && <p className="lw-where"><Store aria-hidden /><span><b>{w.where}</b>{offer.collectNote ? `${offer.collectNote} ` : ""}{w.whereText(day(offer.collectUntil))}</span></p>}
              {again}
            </>
          )}
          {entry.state === "lost" && <><span className="lw-mark"><Gift aria-hidden /></span><h1>{w.lost}</h1><p className="lw-sub">{w.lostText}</p>{again}</>}
          {entry.state === "review" && <><span className="lw-mark is-wait"><Clock aria-hidden /></span><h1>{w.review}</h1><p className="lw-sub">{w.reviewText}</p>{again}</>}
          {entry.state === "rejected" && (
            <>
              <span className="lw-mark is-no"><X aria-hidden /></span>
              <h1>{w.rejected}</h1>
              <p className="lw-sub">{w.reasons[entry.reason ?? ""] ?? w.reasons.unreadable}</p>
              {entry.items.length > 0 && (
                <ul className="lw-found">{entry.items.map((item, index) => <li key={index} className={item.counted ? "is-counted" : ""}><span>{item.text} × {item.quantity}</span><span>{item.counted ? w.counted : w.notCounted}</span></li>)}</ul>
              )}
              {again}
            </>
          )}
          <MyReceipts w={w} entries={offer.me?.entries ?? []} current={entry.id} onPick={setEntryId} />
        </section>
      )}
    </main>
  )
}

function MyReceipts({ w, entries, current, onPick }: { w: WinWords; entries: ShopperEntry[]; current: string | null; onPick: (id: string) => void }) {
  const others = entries.filter((entry) => entry.id !== current)
  if (others.length === 0) return null
  return (
    <div className="lw-mine">
      <h2>{w.mine}</h2>
      <ul>
        {others.map((entry) => (
          <li key={entry.id}>
            <button type="button" onClick={() => onPick(entry.id)}>
              <span>{new Date(entry.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
              <b>{entry.state === "won" ? entry.prize : w.states[entry.state]}</b>
              <ArrowRight aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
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

function GiftBox({ open }: { open: boolean }) {
  return (
    <svg className={open ? "is-open" : ""} viewBox="0 -20 220 234" aria-hidden="true">
      <ellipse cx="110" cy="200" rx="80" ry="9" fill="#e59a00" />
      <path className="lw-burst" d="M110 82V34M82 86L58 50M138 86l24-36M66 100L34 82M154 100l32-18" stroke="#fff" strokeWidth="7" strokeLinecap="round" fill="none" />
      <rect x="36" y="98" width="148" height="96" rx="10" fill="#fff" stroke="#1b1404" strokeWidth="5" />
      <rect x="98" y="98" width="24" height="96" fill="#1b1404" />
      <g className="lw-lid">
        <rect x="26" y="68" width="168" height="36" rx="9" fill="#fff" stroke="#1b1404" strokeWidth="5" />
        <rect x="98" y="68" width="24" height="36" fill="#1b1404" />
        <path d="M110 68c-16-31-53-29-47-8 4 13 33 10 47 8zm0 0c16-31 53-29 47-8-4 13-33 10-47 8z" fill="#1b1404" />
      </g>
    </svg>
  )
}

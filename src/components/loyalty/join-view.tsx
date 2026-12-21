"use client"

/**
 * The company's join link (`/k/join/<token>`, owner 2026-12-06, mockup «Клиент
 * получает карту сам» — «Давай»): name and WhatsApp number → the code sent to
 * that number → the customer's own card (`/k/<card token>`). No login;
 * everything comes from /api/v1/public/loyalty-join/<token>.
 *
 * The words live in this file, in the three languages, like the member's card:
 * the customer has no CRM language, the page starts in the company's language
 * and the customer switches themselves.
 */
import { useCallback, useEffect, useRef, useState } from "react"

type Locale = "az" | "ru" | "en"

interface Offer {
  company: string
  locale: Locale
  welcomePoints: number
  reward: { name: string; cost: number } | null
  codeAvailable: boolean
}

type Words = {
  title: string
  gift: (points: number) => string
  rewardLine: (cost: number, name: string) => string
  name: string
  phone: string
  phoneHint: string
  send: string
  sending: string
  oneCode: string
  haveCard: string
  codeTitle: string
  codeSent: (to: string) => string
  code: string
  confirm: string
  confirming: string
  changeNumber: string
  resend: string
  resendIn: (seconds: number) => string
  resent: string
  badName: string
  badPhone: string
  codeSix: string
  tooSoon: (seconds: number) => string
  tooMany: string
  busy: string
  noWhatsApp: string
  notSent: string
  unavailable: string
  codeWrong: (left: number) => string
  codeExpired: string
  codeLocked: string
  codeNone: string
  full: string
  failed: string
  goneTitle: string
  goneText: string
  retry: string
  loading: string
}

const WORDS: Record<Locale, Words> = {
  az: {
    title: "Bonus kartınızı alın",
    gift: (points) => `Qoşulan kimi ${points} xal hədiyyə.`,
    rewardLine: (cost, name) => `${cost} xal — ${name}.`,
    name: "Adınız",
    phone: "WhatsApp nömrəniz",
    phoneHint: "Məsələn: 050 123 45 67",
    send: "WhatsApp-da kod al",
    sending: "Göndərilir…",
    oneCode: "Bu nömrəyə bir təsdiq kodu göndərəcəyik.",
    haveCard: "Kartınız artıq var? Eyni nömrəni yazın — kartınızı açacağıq.",
    codeTitle: "Kodu yazın",
    codeSent: (to) => `${to} nömrəsinə WhatsApp-da 6 rəqəm göndərdik.`,
    code: "Mesajdakı kod",
    confirm: "Təsdiqlə",
    confirming: "Yoxlanılır…",
    changeNumber: "Nömrəni dəyiş",
    resend: "Kodu yenidən göndər",
    resendIn: (seconds) => `Yeni kod ${seconds} saniyədən sonra`,
    resent: "Yeni kod göndərildi.",
    badName: "Adınızı yazın — ən azı iki hərf.",
    badPhone: "Nömrəni yoxlayın: WhatsApp olan mobil nömrə lazımdır, məsələn 050 123 45 67.",
    codeSix: "Altı rəqəm lazımdır.",
    tooSoon: (seconds) => `Kod indicə göndərilib. ${seconds} saniyədən sonra yenisini istəyə bilərsiniz.`,
    tooMany: "Bu nömrəyə çox kod göndərilib. Bir saatdan sonra cəhd edin və ya kartı kassada istəyin.",
    busy: "Hazırda sorğu çoxdur. Bir neçə dəqiqədən sonra cəhd edin və ya kartı kassada istəyin.",
    noWhatsApp: "Bu nömrədə WhatsApp yoxdur. Başqa nömrə yazın və ya kartı kassada istəyin.",
    notSent: "Kod göndərilmədi. Nömrəni yoxlayıb yenidən cəhd edin.",
    unavailable: "Hazırda kod göndərmək mümkün deyil. Kartı kassada istəyin.",
    codeWrong: (left) => (left > 0 ? `Kod düz deyil. Daha ${left} cəhd qalıb.` : "Kod düz deyil. Yeni kod istəyin."),
    codeExpired: "Kodun vaxtı bitib. Yeni kod istəyin.",
    codeLocked: "Çox səhv cəhd oldu. Yeni kod istəyin.",
    codeNone: "Bu kod artıq işləmir. Yeni kod istəyin.",
    full: "Hazırda kart almaq mümkün deyil — bunu kassada deyin.",
    failed: "Alınmadı. Bir az sonra yenidən cəhd edin.",
    goneTitle: "Bu link işləmir",
    goneText: "Kartı kassada istəyin — sizə yeni QR göstərəcəklər.",
    retry: "Yenidən cəhd et",
    loading: "Açılır…",
  },
  ru: {
    title: "Получите бонусную карту",
    gift: (points) => `${points} баллов в подарок сразу.`,
    rewardLine: (cost, name) => `${cost} баллов — ${name}.`,
    name: "Как вас зовут",
    phone: "Номер WhatsApp",
    phoneHint: "Например: 050 123 45 67",
    send: "Получить код в WhatsApp",
    sending: "Отправляем…",
    oneCode: "На этот номер придёт один код подтверждения.",
    haveCard: "Карта уже есть? Введите тот же номер — откроем вашу карту.",
    codeTitle: "Введите код",
    codeSent: (to) => `Отправили 6 цифр в WhatsApp на ${to}.`,
    code: "Код из сообщения",
    confirm: "Подтвердить",
    confirming: "Проверяем…",
    changeNumber: "Изменить номер",
    resend: "Отправить код ещё раз",
    resendIn: (seconds) => `Новый код — через ${seconds} с`,
    resent: "Новый код отправлен.",
    badName: "Напишите имя — хотя бы две буквы.",
    badPhone: "Проверьте номер: нужен мобильный с WhatsApp, например 050 123 45 67.",
    codeSix: "Нужно шесть цифр.",
    tooSoon: (seconds) => `Код только что отправлен. Новый можно попросить через ${seconds} с.`,
    tooMany: "На этот номер ушло слишком много кодов. Попробуйте через час или попросите карту на кассе.",
    busy: "Сейчас слишком много запросов. Попробуйте через несколько минут или попросите карту на кассе.",
    noWhatsApp: "На этом номере нет WhatsApp. Введите другой номер или попросите карту на кассе.",
    notSent: "Код не отправился. Проверьте номер и попробуйте ещё раз.",
    unavailable: "Сейчас код отправить нельзя. Попросите карту на кассе.",
    codeWrong: (left) => (left > 0 ? `Код не подошёл. Осталось попыток: ${left}.` : "Код не подошёл. Попросите новый код."),
    codeExpired: "Код устарел. Попросите новый.",
    codeLocked: "Слишком много неверных попыток. Попросите новый код.",
    codeNone: "Этот код уже не действует. Попросите новый.",
    full: "Сейчас карту получить нельзя — скажите об этом на кассе.",
    failed: "Не получилось. Попробуйте чуть позже.",
    goneTitle: "Эта ссылка не работает",
    goneText: "Попросите карту на кассе — вам покажут новый QR.",
    retry: "Попробовать снова",
    loading: "Открываем…",
  },
  en: {
    title: "Get your bonus card",
    gift: (points) => `${points} points as a gift right away.`,
    rewardLine: (cost, name) => `${cost} points — ${name}.`,
    name: "Your name",
    phone: "WhatsApp number",
    phoneHint: "For example: 050 123 45 67",
    send: "Get a code in WhatsApp",
    sending: "Sending…",
    oneCode: "We will send one confirmation code to this number.",
    haveCard: "Already have a card? Enter the same number — we will open it.",
    codeTitle: "Enter the code",
    codeSent: (to) => `We sent 6 digits in WhatsApp to ${to}.`,
    code: "Code from the message",
    confirm: "Confirm",
    confirming: "Checking…",
    changeNumber: "Change the number",
    resend: "Send the code again",
    resendIn: (seconds) => `A new code in ${seconds} s`,
    resent: "A new code has been sent.",
    badName: "Write your name — at least two letters.",
    badPhone: "Check the number: a mobile with WhatsApp is needed, for example 050 123 45 67.",
    codeSix: "Six digits are needed.",
    tooSoon: (seconds) => `A code was just sent. You can ask for a new one in ${seconds} s.`,
    tooMany: "Too many codes went to this number. Try in an hour or ask for a card at the till.",
    busy: "Too many requests right now. Try in a few minutes or ask for a card at the till.",
    noWhatsApp: "This number has no WhatsApp. Enter another number or ask for a card at the till.",
    notSent: "The code was not sent. Check the number and try again.",
    unavailable: "A code cannot be sent right now. Ask for a card at the till.",
    codeWrong: (left) => (left > 0 ? `The code does not match. Tries left: ${left}.` : "The code does not match. Ask for a new code."),
    codeExpired: "The code has expired. Ask for a new one.",
    codeLocked: "Too many wrong tries. Ask for a new code.",
    codeNone: "This code no longer works. Ask for a new one.",
    full: "A card cannot be made right now — tell the staff at the till.",
    failed: "It did not work. Try a little later.",
    goneTitle: "This link does not work",
    goneText: "Ask for a card at the till — they will show you a new QR.",
    retry: "Try again",
    loading: "Opening…",
  },
}

const BRAND = "#0F766E"

type Load = { state: "loading" } | { state: "gone" } | { state: "failed" } | { state: "ok"; offer: Offer }

type CodeAnswer = {
  success?: boolean
  code?: string
  sentTo?: string
  retryAfterSeconds?: number
  resendInSeconds?: number
  noWhatsApp?: boolean
  attemptsLeft?: number
  token?: string
  existing?: boolean
}

function codeProblem(w: Words, body: CodeAnswer | null): string {
  switch (body?.code) {
    case "BAD_PHONE":
      return w.badPhone
    case "BAD_NAME":
      return w.badName
    case "CODE_TOO_SOON":
      return w.tooSoon(body.retryAfterSeconds ?? 60)
    case "CODE_TOO_MANY":
      return w.tooMany
    case "BUSY":
    case "SLOW_DOWN":
      return w.busy
    case "CODE_NOT_SENT":
      return body.noWhatsApp ? w.noWhatsApp : w.notSent
    case "CODE_UNAVAILABLE":
    case "UNAVAILABLE":
      return w.unavailable
    case "CODE_WRONG":
      return w.codeWrong(body.attemptsLeft ?? 0)
    case "CODE_EXPIRED":
      return w.codeExpired
    case "CODE_LOCKED":
      return w.codeLocked
    case "CODE_NONE":
      return w.codeNone
    case "CODE_REQUIRED":
      return w.codeSix
    case "FULL":
      return w.full
    default:
      return w.failed
  }
}

function openCard(token: string, existing: boolean) {
  window.location.assign(`/k/${token}#${existing ? "back" : "new"}`)
}

export function JoinView({ token, onJoined = openCard }: { token: string; onJoined?: (cardToken: string, existing: boolean) => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [lang, setLang] = useState<Locale | null>(null)
  const [step, setStep] = useState<"form" | "code">("form")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [sentTo, setSentTo] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  const codeInput = useRef<HTMLInputElement>(null)

  const base = `/api/v1/public/loyalty-join/${encodeURIComponent(token)}`

  const read = useCallback(async () => {
    setLoad({ state: "loading" })
    try {
      const response = await fetch(base, { cache: "no-store" })
      if (response.status === 404) return setLoad({ state: "gone" })
      const body = (await response.json().catch(() => null)) as { data?: Offer } | null
      if (!response.ok || !body?.data) return setLoad({ state: "failed" })
      setLoad({ state: "ok", offer: body.data })
    } catch {
      setLoad({ state: "failed" })
    }
  }, [base])

  useEffect(() => {
    void read()
  }, [read])

  // The «new code in N s» line counts down by itself.
  useEffect(() => {
    if (step !== "code" || resendAt <= Date.now()) return
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [step, resendAt])

  useEffect(() => {
    if (step === "code") codeInput.current?.focus()
  }, [step])

  const locale: Locale = lang ?? (load.state === "ok" ? load.offer.locale : "az")
  const w = WORDS[locale]
  const languages: Locale[] = load.state === "ok" && load.offer.locale === "en" ? ["az", "ru", "en"] : ["az", "ru"]
  const waitSeconds = Math.max(0, Math.ceil((resendAt - clock) / 1000))

  async function post(path: string, payload: Record<string, unknown>): Promise<{ status: number; body: CodeAnswer | null }> {
    const response = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, locale }),
    })
    return { status: response.status, body: (await response.json().catch(() => null)) as CodeAnswer | null }
  }

  async function sendCode(again: boolean) {
    if (busy) return
    setError(null)
    setNote(null)
    if (!again && !/\p{L}.*\p{L}|\p{L}{2}/u.test(name.trim())) return setError(w.badName)
    if (phone.replace(/\D/g, "").length < 9) return setError(w.badPhone)
    setBusy(true)
    try {
      const { status, body } = await post("code", { phone })
      if (status === 404) return setLoad({ state: "gone" })
      if (body?.success) {
        setSentTo(body.sentTo ?? "")
        setResendAt(Date.now() + (body.resendInSeconds ?? 60) * 1000)
        setClock(Date.now())
        setCode("")
        setStep("code")
        if (again) setNote(w.resent)
        return
      }
      // A code sent a moment ago is still good: go on to it.
      if (body?.code === "CODE_TOO_SOON" && !again) {
        setSentTo(body.sentTo ?? "")
        setResendAt(Date.now() + (body.retryAfterSeconds ?? 60) * 1000)
        setClock(Date.now())
        setStep("code")
        return
      }
      if (body?.code === "CODE_TOO_SOON") {
        setResendAt(Date.now() + (body.retryAfterSeconds ?? 60) * 1000)
        setClock(Date.now())
      }
      setError(codeProblem(w, body))
    } catch {
      setError(w.failed)
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (busy) return
    setError(null)
    setNote(null)
    if (!/^\d{6}$/.test(code.trim())) return setError(w.codeSix)
    setBusy(true)
    try {
      const { status, body } = await post("confirm", { name: name.trim(), phone, code: code.trim() })
      if (status === 404) return setLoad({ state: "gone" })
      if (body?.success && body.token) return onJoined(body.token, body.existing === true)
      if (body?.code === "BAD_NAME" || body?.code === "BAD_PHONE") setStep("form")
      setError(codeProblem(w, body))
    } catch {
      setError(w.failed)
    } finally {
      setBusy(false)
    }
  }

  const field = "h-12 w-full rounded-xl border border-[#D6D9E0] bg-white px-3.5 text-[16px] text-[#1A2332] outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-[#0F766E]/25"
  const mainButton = "h-12 w-full rounded-xl text-[15px] font-bold text-white disabled:opacity-60"
  const quietButton = "h-11 w-full rounded-xl border border-[#D6D9E0] bg-white text-sm font-bold text-[#1A2332] disabled:opacity-50"

  return (
    <div className="min-h-dvh bg-[#F3F4F7] text-[#1A2332]" lang={locale}>
      <div className="mx-auto flex w-full max-w-md flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-[#EAEAEA] bg-white px-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] text-sm font-extrabold text-white" style={{ background: BRAND }} aria-hidden="true">
            {(load.state === "ok" ? load.offer.company : "★").slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1 truncate text-base font-bold">{load.state === "ok" ? load.offer.company : ""}</div>
          <div role="group" aria-label="Dil / Язык" className="flex rounded-[10px] bg-[#ECEDF1] p-[3px]">
            {languages.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setLang(item)
                  setError(null)
                  setNote(null)
                }}
                aria-pressed={locale === item}
                className={`h-8 min-w-11 rounded-lg text-[13px] font-bold ${locale === item ? "bg-white text-[#1A2332]" : "text-[#5F6B7A]"}`}
              >
                {item.toUpperCase()}
              </button>
            ))}
          </div>
        </header>

        {load.state === "loading" && (
          <p role="status" className="px-6 py-24 text-center text-[15px] text-[#5F6B7A]">{w.loading}</p>
        )}

        {load.state === "gone" && (
          <main className="flex flex-col items-center gap-3 px-7 pt-28 text-center" data-testid="loyalty-join-gone">
            <h1 className="text-[22px] font-extrabold">{w.goneTitle}</h1>
            <p className="text-[15px] leading-[22px] text-[#5F6B7A]">{w.goneText}</p>
          </main>
        )}

        {load.state === "failed" && (
          <main className="flex flex-col items-center gap-4 px-7 pt-28 text-center">
            <p role="alert" className="text-[15px] text-[#92400E]">{w.failed}</p>
            <button type="button" onClick={() => void read()} className="h-11 rounded-lg border border-[#D6D9E0] bg-white px-5 text-sm font-bold">
              {w.retry}
            </button>
          </main>
        )}

        {load.state === "ok" && (
          <main className="flex flex-col gap-4 p-4" data-testid="loyalty-join">
            {step === "form" && (
              <form
                className="flex flex-col gap-4 rounded-2xl border border-[#EAEAEA] bg-white p-5"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault()
                  void sendCode(false)
                }}
              >
                <h1 className="text-[22px] font-extrabold leading-7">{w.title}</h1>
                {(load.offer.welcomePoints > 0 || load.offer.reward) && (
                  <p className="rounded-xl bg-[#ECFDF5] px-4 py-3 text-[14.5px] font-semibold leading-[21px] text-[#065F46]" data-testid="join-gift">
                    {load.offer.welcomePoints > 0 && <span>{w.gift(load.offer.welcomePoints)} </span>}
                    {load.offer.reward && <span>{w.rewardLine(load.offer.reward.cost, load.offer.reward.name)}</span>}
                  </p>
                )}
                {!load.offer.codeAvailable && (
                  <p role="alert" className="rounded-xl bg-[#FEF3C7] px-4 py-3 text-[14px] font-semibold leading-5 text-[#92400E]" data-testid="join-unavailable">
                    {w.unavailable}
                  </p>
                )}
                <label className="flex flex-col gap-1.5 text-[13.5px] font-bold" htmlFor="join-name">
                  {w.name}
                  <input
                    id="join-name"
                    data-testid="join-name"
                    className={field}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    autoComplete="given-name"
                    maxLength={80}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-[13.5px] font-bold" htmlFor="join-phone">
                  {w.phone}
                  <input
                    id="join-phone"
                    data-testid="join-phone"
                    className={field}
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder={w.phoneHint}
                    maxLength={24}
                  />
                </label>
                {error && (
                  <p role="alert" className="text-[14px] font-semibold leading-5 text-[#B42318]" data-testid="join-error">{error}</p>
                )}
                <button
                  data-crm-color-role="primary"
                  type="submit"
                  data-testid="join-send"
                  disabled={busy || !load.offer.codeAvailable}
                  className={mainButton}
                  style={{ background: BRAND }}
                >
                  {busy ? w.sending : w.send}
                </button>
                <p className="text-[13px] leading-[19px] text-[#5F6B7A]">{w.oneCode}</p>
                <p className="text-[13px] leading-[19px] text-[#5F6B7A]">{w.haveCard}</p>
              </form>
            )}

            {step === "code" && (
              <form
                className="flex flex-col gap-4 rounded-2xl border border-[#EAEAEA] bg-white p-5"
                noValidate
                data-testid="join-code-step"
                onSubmit={(event) => {
                  event.preventDefault()
                  void confirm()
                }}
              >
                <h1 className="text-[22px] font-extrabold leading-7">{w.codeTitle}</h1>
                <p className="text-[14.5px] leading-[21px] text-[#5F6B7A]">{w.codeSent(sentTo)}</p>
                <label className="flex flex-col gap-1.5 text-[13.5px] font-bold" htmlFor="join-code">
                  {w.code}
                  <input
                    id="join-code"
                    ref={codeInput}
                    data-testid="join-code"
                    className={`${field} text-center font-mono text-[24px] tracking-[0.35em]`}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="······"
                    maxLength={6}
                  />
                </label>
                {error && (
                  <p role="alert" className="text-[14px] font-semibold leading-5 text-[#B42318]" data-testid="join-error">{error}</p>
                )}
                {note && (
                  <p role="status" className="text-[14px] font-semibold leading-5 text-[#065F46]">{note}</p>
                )}
                <button
                  data-crm-color-role="primary"
                  type="submit"
                  data-testid="join-confirm"
                  disabled={busy}
                  className={mainButton}
                  style={{ background: BRAND }}
                >
                  {busy ? w.confirming : w.confirm}
                </button>
                <button type="button" data-testid="join-resend" disabled={busy || waitSeconds > 0} onClick={() => void sendCode(true)} className={quietButton}>
                  {waitSeconds > 0 ? w.resendIn(waitSeconds) : w.resend}
                </button>
                <button
                  type="button"
                  data-testid="join-change"
                  disabled={busy}
                  onClick={() => {
                    setStep("form")
                    setError(null)
                    setNote(null)
                  }}
                  className={quietButton}
                >
                  {w.changeNumber}
                </button>
              </form>
            )}
          </main>
        )}
      </div>
    </div>
  )
}

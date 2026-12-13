"use client"

/**
 * The member's own loyalty card, opened from the WhatsApp button (`/k/<token>`,
 * owner 2026-12-04, mockup «Карта клиента по ссылке»). No login: everything
 * here comes from GET /api/v1/public/loyalty-card/<token>, so the page cannot
 * show more than that answer does.
 *
 * The words live in this file, in the three languages, and not in the CRM's
 * message catalogue: the member has no CRM language, the page starts in the
 * company's language and the member switches AZ · RU themselves.
 */
import { useCallback, useEffect, useState } from "react"
import type { CardLocale, MemberCardView as CardData } from "@/lib/loyalty/member-card-types"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { formatDateTime } from "@/lib/format-date"

type Words = {
  cardLabel: string
  balance: string
  unit: string
  toNext: (tier: string, points: number) => string
  topTier: string
  qrTitle: string
  cardNo: string
  qrHint: string
  rewards: string
  canTake: string
  more: (points: number) => string
  takeHow: (reward: string, cost: number) => string
  notYet: (points: number) => string
  history: string
  emptyHistory: string
  earn: string
  redeem: string
  expire: string
  credit: string
  debit: string
  noticesTitle: string
  noticesOn: string
  noticesOff: string
  noticesStopped: string
  privacy: string
  sample: string
  goneTitle: string
  goneText: string
  failed: string
  retry: string
  loading: string
  joinedNew: string
  joinedBack: string
  walletApple: string
  walletGoogle: string
  walletHint: string
  walletBusy: string
  walletFailed: string
}

const WORDS: Record<CardLocale, Words> = {
  az: {
    cardLabel: "Bonus kartı",
    balance: "Balans",
    unit: "xal",
    toNext: (tier, points) => `«${tier}» səviyyəsinə ${points} xal qalıb`,
    topTier: "Ən yüksək səviyyədəsiniz",
    qrTitle: "Kassada bu kodu göstərin",
    cardNo: "Kart №",
    qrHint: "Kassir kodu oxudanda alışın xalları sizin hesabınıza yazılır.",
    rewards: "Hədiyyələr",
    canTake: "Götürə bilərsiniz",
    more: (points) => `Daha ${points} xal`,
    takeHow: (reward, cost) => `Kassirə kodu göstərin və «${reward}» deyin — hədiyyəni kassir verəcək, ${cost} xal hesabınızdan çıxılacaq.`,
    notYet: (points) => `Hələ ${points} xal çatmır.`,
    history: "Son əməliyyatlar",
    emptyHistory: "Hələ əməliyyat yoxdur — ilk alışdan sonra xallar burada görünəcək.",
    earn: "Xal yazıldı",
    redeem: "Xal çıxıldı",
    expire: "Xalların müddəti bitdi",
    credit: "Düzəliş",
    debit: "Düzəliş",
    noticesTitle: "WhatsApp bildirişləri",
    noticesOn: "Xal yazılanda və çıxılanda mesaj gəlir.",
    noticesOff: "Dayandırılıb. Balansı bu səhifədə görə bilərsiniz.",
    noticesStopped: "Siz STOP yazmısınız. Yenidən almaq üçün bu nömrəyə WhatsApp-da START yazın.",
    privacy: "Bu link yalnız sizindir — başqası ilə paylaşmayın.",
    sample: "Nümunə kart — rəqəmlər şərtidir.",
    goneTitle: "Bu link artıq işləmir",
    goneText: "Son mesajdakı «Kartımı aç» düyməsini basın və ya kassada yeni link istəyin.",
    failed: "Kart açılmadı. Bir az sonra yenidən cəhd edin.",
    retry: "Yenidən",
    loading: "Kart açılır…",
    joinedNew: "Kartınız hazırdır. Bu səhifəni yadda saxlayın — kassada QR-i göstərəcəksiniz.",
    joinedBack: "Bu nömrənin artıq kartı var — budur.",
    walletApple: "Apple Wallet-a əlavə et",
    walletGoogle: "Google Wallet-a əlavə et",
    walletHint: "Kart telefonunuzda bank kartlarının yanında olacaq, balans özü yenilənəcək.",
    walletBusy: "Açılır…",
    walletFailed: "Alınmadı. Bir az sonra yenidən cəhd edin.",
  },
  ru: {
    cardLabel: "Бонусная карта",
    balance: "Баланс",
    unit: "баллов",
    toNext: (tier, points) => `До уровня «${tier}» — ${points} баллов`,
    topTier: "У вас самый высокий уровень",
    qrTitle: "Покажите этот код на кассе",
    cardNo: "Карта №",
    qrHint: "Кассир сканирует код — баллы за покупку начисляются на ваш счёт.",
    rewards: "Подарки",
    canTake: "Можно взять",
    more: (points) => `Ещё ${points} баллов`,
    takeHow: (reward, cost) => `Покажите код кассиру и скажите «${reward}» — подарок выдаст кассир, ${cost} баллов спишутся с вашего счёта.`,
    notYet: (points) => `Пока не хватает ${points} баллов.`,
    history: "Последние операции",
    emptyHistory: "Операций пока нет — после первой покупки баллы появятся здесь.",
    earn: "Начислены баллы",
    redeem: "Списаны баллы",
    expire: "Баллы сгорели",
    credit: "Корректировка",
    debit: "Корректировка",
    noticesTitle: "Уведомления в WhatsApp",
    noticesOn: "Сообщение приходит, когда баллы начислены или списаны.",
    noticesOff: "Выключено. Баланс всегда виден на этой странице.",
    noticesStopped: "Вы написали STOP. Чтобы снова получать сообщения, напишите START на этот номер в WhatsApp.",
    privacy: "Эта ссылка только ваша — не пересылайте её.",
    sample: "Пример карты — цифры условные.",
    goneTitle: "Ссылка больше не работает",
    goneText: "Нажмите «Открыть карту» в последнем сообщении или попросите новую ссылку на кассе.",
    failed: "Карта не открылась. Попробуйте чуть позже.",
    retry: "Ещё раз",
    loading: "Открываем карту…",
    joinedNew: "Ваша карта готова. Сохраните эту страницу — на кассе покажете QR.",
    joinedBack: "У этого номера карта уже была — вот она.",
    walletApple: "Добавить в Apple Wallet",
    walletGoogle: "Добавить в Google Wallet",
    walletHint: "Карта будет в телефоне рядом с банковскими, баланс обновится сам.",
    walletBusy: "Открываем…",
    walletFailed: "Не получилось. Попробуйте чуть позже.",
  },
  en: {
    cardLabel: "Rewards card",
    balance: "Balance",
    unit: "points",
    toNext: (tier, points) => `${points} points to «${tier}»`,
    topTier: "You are at the top tier",
    qrTitle: "Show this code at the till",
    cardNo: "Card No.",
    qrHint: "The cashier scans the code and the purchase's points go to your account.",
    rewards: "Rewards",
    canTake: "Available",
    more: (points) => `${points} more points`,
    takeHow: (reward, cost) => `Show the code to the cashier and ask for «${reward}» — the cashier hands it over and ${cost} points come off your balance.`,
    notYet: (points) => `${points} points to go.`,
    history: "Recent activity",
    emptyHistory: "Nothing yet — your points appear here after your first purchase.",
    earn: "Points added",
    redeem: "Points used",
    expire: "Points expired",
    credit: "Adjustment",
    debit: "Adjustment",
    noticesTitle: "WhatsApp messages",
    noticesOn: "You get a message when points are added or used.",
    noticesOff: "Off. Your balance is always on this page.",
    noticesStopped: "You wrote STOP. To get messages again, send START to this number in WhatsApp.",
    privacy: "This link is yours alone — do not forward it.",
    sample: "Sample card — the numbers are made up.",
    goneTitle: "This link no longer works",
    goneText: "Tap «Open my card» in the latest message, or ask for a new link at the till.",
    failed: "The card did not open. Try again in a moment.",
    retry: "Try again",
    loading: "Opening your card…",
    joinedNew: "Your card is ready. Keep this page — you will show the QR at the till.",
    joinedBack: "This number already had a card — here it is.",
    walletApple: "Add to Apple Wallet",
    walletGoogle: "Add to Google Wallet",
    walletHint: "The card sits in your phone next to your bank cards, and the balance updates by itself.",
    walletBusy: "Opening…",
    walletFailed: "That did not work. Please try again a little later.",
  },
}

const DATE_LOCALE: Record<CardLocale, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

const BRAND = "#0F766E"

type Load = { state: "loading" } | { state: "gone" } | { state: "failed" } | { state: "ok"; card: CardData }

function when(iso: string, locale: CardLocale): string {
  try {
    return formatDateTime(iso, DATE_LOCALE[locale], { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) || iso.slice(0, 16).replace("T", " ")
  } catch {
    return iso.slice(0, 16).replace("T", " ")
  }
}

type Phone = "ios" | "android" | "other"

/** Which wallet this phone has: an iPhone shows Apple's, Android — Google's, a computer — both. */
export function phoneOf(userAgent: string, touchPoints = 0): Phone {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "ios"
  if (/Android/.test(userAgent)) return "android"
  return "other"
}

/** «Добавить в Apple / Google Wallet» under the QR (owner 2026-12-07, «Сразу оба»). */
function WalletButtons({ token, wallets, w, go }: { token: string; wallets: CardData["wallets"]; w: Words; go: (url: string) => void }) {
  const [phone, setPhone] = useState<Phone>("other")
  const [google, setGoogle] = useState<"idle" | "busy" | "failed">("idle")

  useEffect(() => {
    setPhone(phoneOf(navigator.userAgent, navigator.maxTouchPoints ?? 0))
  }, [])

  const showApple = wallets.apple && phone !== "android"
  const showGoogle = wallets.google && phone !== "ios"
  if (!showApple && !showGoogle) return null

  const addToGoogle = async () => {
    if (google === "busy") return
    setGoogle("busy")
    try {
      const response = await fetch(`/api/v1/public/loyalty-card/${encodeURIComponent(token)}/wallet/google`, { cache: "no-store" })
      const body = (await response.json().catch(() => null)) as { data?: { url?: string } } | null
      const url = body?.data?.url
      if (!response.ok || !url || !url.startsWith("https://pay.google.com/")) return setGoogle("failed")
      go(url)
      setGoogle("idle")
    } catch {
      setGoogle("failed")
    }
  }

  const button = "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-black px-4 text-[15px] font-semibold text-white"
  return (
    <section className="flex flex-col gap-2" data-testid="loyalty-card-wallets">
      {showApple && (
        <a href={`/api/v1/public/loyalty-card/${encodeURIComponent(token)}/wallet/apple`} className={button} data-testid="loyalty-card-wallet-apple">
          {w.walletApple}
        </a>
      )}
      {showGoogle && (
        <button type="button" onClick={() => void addToGoogle()} disabled={google === "busy"} className={`${button} disabled:opacity-70`} data-testid="loyalty-card-wallet-google">
          {google === "busy" ? w.walletBusy : w.walletGoogle}
        </button>
      )}
      {google === "failed" ? (
        <p role="alert" className="text-center text-[13px] text-[#92400E]" data-testid="loyalty-card-wallet-failed">{w.walletFailed}</p>
      ) : (
        <p className="text-center text-[13px] leading-[18px] text-[#5F6B7A]">{w.walletHint}</p>
      )}
    </section>
  )
}

const goTo = (url: string) => window.location.assign(url)

export function MemberCardView({ token, go = goTo }: { token: string; go?: (url: string) => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [lang, setLang] = useState<CardLocale | null>(null)
  const [open, setOpen] = useState<number | null>(0)
  const [switching, setSwitching] = useState(false)
  // Arrived from the company's join link (/k/join/…): one line saying so, then the address is clean again.
  const [joined, setJoined] = useState<"new" | "back" | null>(null)

  useEffect(() => {
    const mark = window.location.hash.slice(1)
    if (mark !== "new" && mark !== "back") return
    setJoined(mark)
    window.history.replaceState(null, "", window.location.pathname)
  }, [])

  const read = useCallback(async () => {
    setLoad({ state: "loading" })
    try {
      const response = await fetch(`/api/v1/public/loyalty-card/${encodeURIComponent(token)}`, { cache: "no-store" })
      if (response.status === 404) return setLoad({ state: "gone" })
      const body = (await response.json().catch(() => null)) as { data?: CardData } | null
      if (!response.ok || !body?.data) return setLoad({ state: "failed" })
      setLoad({ state: "ok", card: body.data })
    } catch {
      setLoad({ state: "failed" })
    }
  }, [token])

  useEffect(() => {
    void read()
  }, [read])

  const locale: CardLocale = lang ?? (load.state === "ok" ? load.card.locale : "az")
  const w = WORDS[locale]

  const switchNotices = async (on: boolean) => {
    if (load.state !== "ok" || switching) return
    setSwitching(true)
    try {
      const response = await fetch(`/api/v1/public/loyalty-card/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notices: on }),
      })
      const body = (await response.json().catch(() => null)) as { data?: { notices: "on" | "off" }; code?: string } | null
      if (response.ok && body?.data) {
        setLoad({ state: "ok", card: { ...load.card, notices: body.data.notices } })
      } else if (body?.code === "STOPPED") {
        setLoad({ state: "ok", card: { ...load.card, notices: "stopped" } })
      }
    } finally {
      setSwitching(false)
    }
  }

  const languages: CardLocale[] = load.state === "ok" && load.card.locale === "en" ? ["az", "ru", "en"] : ["az", "ru"]

  return (
    <div className="min-h-dvh bg-[#F3F4F7] text-[#1A2332]" lang={locale}>
      <div className="mx-auto flex w-full max-w-md flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-[#EAEAEA] bg-white px-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] text-sm font-extrabold text-white" style={{ background: BRAND }} aria-hidden="true">
            {(load.state === "ok" ? load.card.company : "★").slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1 truncate text-base font-bold">{load.state === "ok" ? load.card.company : ""}</div>
          <div role="group" aria-label="Dil / Язык" className="flex rounded-[10px] bg-[#ECEDF1] p-[3px]">
            {languages.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                aria-pressed={locale === code}
                className={`h-8 min-w-11 rounded-lg text-[13px] font-bold ${locale === code ? "bg-white text-[#1A2332]" : "text-[#5F6B7A]"}`}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
        </header>

        {load.state === "loading" && (
          <p role="status" className="px-6 py-24 text-center text-[15px] text-[#5F6B7A]">{w.loading}</p>
        )}

        {load.state === "gone" && (
          <main className="flex flex-col items-center gap-3 px-7 pt-28 text-center" data-testid="loyalty-card-gone">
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
          <main className="flex flex-col gap-4 p-4" data-testid="loyalty-card">
            {joined && !load.card.sample && (
              <p role="status" data-testid="loyalty-card-joined" className="rounded-xl bg-[#ECFDF5] px-4 py-2.5 text-[13.5px] font-semibold leading-5 text-[#065F46]">
                {joined === "new" ? w.joinedNew : w.joinedBack}
              </p>
            )}
            {load.card.sample && (
              <p className="rounded-xl bg-[#FEF3C7] px-4 py-2.5 text-[13.5px] font-semibold text-[#92400E]">{w.sample}</p>
            )}

            <section className="flex flex-col gap-4 rounded-[20px] p-5 text-white shadow-[0_10px_24px_-12px_rgba(15,23,42,0.45)]" style={{ background: BRAND }}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold uppercase tracking-[0.08em] opacity-80">{w.cardLabel}</div>
                  {load.card.member.name && <h1 className="mt-1 truncate text-xl font-extrabold">{load.card.member.name}</h1>}
                </div>
                {load.card.tier && (
                  <span className="shrink-0 rounded-full bg-white/20 px-3 py-1 text-[13px] font-bold">{load.card.tierIn?.[locale].tier ?? load.card.tier}</span>
                )}
              </div>
              <div>
                <div className="text-[13px] opacity-85">{w.balance}</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-[52px] font-extrabold leading-[56px] tracking-tight tabular-nums" data-testid="loyalty-card-points">{loyaltyNumber(load.card.points, locale)}</span>
                  <span className="text-lg font-bold opacity-90">{w.unit}</span>
                </div>
              </div>
              {load.card.next ? (
                <div className="flex flex-col gap-2">
                  <div className="text-sm font-semibold">{w.toNext(load.card.tierIn?.[locale].next ?? load.card.next.name, load.card.next.pointsToGo)}</div>
                  <div className="h-2 overflow-hidden rounded bg-white/25" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={load.card.next.progressPct}>
                    <div className="h-2 rounded bg-white" style={{ width: `${load.card.next.progressPct}%` }} />
                  </div>
                </div>
              ) : load.card.tier ? (
                <div className="text-sm font-semibold">{w.topTier}</div>
              ) : null}
            </section>

            <section className="flex flex-col items-center gap-3 rounded-2xl border border-[#EAEAEA] bg-white p-5 text-center">
              <h2 className="text-[17px] font-extrabold">{w.qrTitle}</h2>
              {load.card.qr && (
                // eslint-disable-next-line @next/next/no-img-element -- a data URL made by the server; nothing to optimise
                <img src={load.card.qr} alt="QR" width={176} height={176} className="h-44 w-44" />
              )}
              <div className="text-[13px] text-[#5F6B7A]">
                {w.cardNo}{" "}
                <span className="font-mono font-bold tracking-[0.08em] text-[#1A2332]">{load.card.member.number}</span>
              </div>
              <p className="text-[13.5px] leading-5 text-[#5F6B7A]">{w.qrHint}</p>
            </section>

            {!load.card.sample && load.card.wallets && <WalletButtons token={token} wallets={load.card.wallets} w={w} go={go} />}

            {load.card.rewards.length > 0 && (
              <section className="rounded-2xl border border-[#EAEAEA] bg-white py-2">
                <h2 className="px-5 pb-2 pt-3 text-[17px] font-extrabold">{w.rewards}</h2>
                {load.card.rewards.map((reward, index) => {
                  const enough = load.card.points >= reward.cost
                  const need = reward.cost - load.card.points
                  const expanded = open === index
                  return (
                    <div key={`${reward.name}-${index}`} className="border-t border-[#F0F1F4]">
                      <button
                        type="button"
                        onClick={() => setOpen(expanded ? null : index)}
                        aria-expanded={expanded}
                        className="flex min-h-[68px] w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-[#F7F8FA]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-bold">{reward.name}</div>
                          <div className="text-[13px] text-[#5F6B7A]">{reward.cost} {w.unit}</div>
                        </div>
                        <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-bold ${enough ? "bg-[#DCFCE7] text-[#166534]" : "bg-[#ECEDF1] text-[#5F6B7A]"}`}>
                          {enough ? w.canTake : w.more(need)}
                        </span>
                      </button>
                      {expanded && (
                        <p className="mx-5 mb-3.5 rounded-xl bg-[#F3F4F7] px-3.5 py-3 text-[13.5px] leading-5">
                          {enough ? w.takeHow(reward.name, reward.cost) : w.notYet(need)}
                        </p>
                      )}
                    </div>
                  )
                })}
              </section>
            )}

            <section className="rounded-2xl border border-[#EAEAEA] bg-white py-2">
              <h2 className="px-5 pb-2 pt-3 text-[17px] font-extrabold">{w.history}</h2>
              {load.card.history.length === 0 && (
                <p className="px-5 pb-4 pt-2 text-sm leading-5 text-[#5F6B7A]">{w.emptyHistory}</p>
              )}
              {load.card.history.map((row, index) => (
                <div key={`${row.at}-${index}`} className="flex items-center gap-3 border-t border-[#F0F1F4] px-5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-semibold">{row.reward ?? w[row.kind]}</div>
                    <div className="text-[12.5px] text-[#5F6B7A]">{when(row.at, locale)}</div>
                  </div>
                  <div className={`text-base font-extrabold tabular-nums ${row.delta > 0 ? "text-[#0F766E]" : "text-[#B45309]"}`}>
                    {row.delta > 0 ? `+${row.delta}` : `−${Math.abs(row.delta)}`}
                  </div>
                </div>
              ))}
            </section>

            {load.card.notices !== "none" && !load.card.sample && (
              <section className="flex items-center gap-3.5 rounded-2xl border border-[#EAEAEA] bg-white px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-bold">{w.noticesTitle}</div>
                  <div className="text-[13px] leading-[19px] text-[#5F6B7A]" data-testid="loyalty-card-notices-text">
                    {load.card.notices === "on" ? w.noticesOn : load.card.notices === "stopped" ? w.noticesStopped : w.noticesOff}
                  </div>
                </div>
                <button
                  data-crm-color-role="toggle"
                  type="button"
                  role="switch"
                  aria-checked={load.card.notices === "on"}
                  aria-label={w.noticesTitle}
                  disabled={switching || load.card.notices === "stopped"}
                  onClick={() => void switchNotices(load.card.notices !== "on")}
                  className={`relative h-[30px] w-[52px] shrink-0 rounded-full transition disabled:opacity-50 ${load.card.notices === "on" ? "bg-[#0F766E]" : "bg-[#C5CAD3]"}`}
                >
                  <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all ${load.card.notices === "on" ? "left-[25px]" : "left-[3px]"}`} />
                </button>
              </section>
            )}

            <p className="px-2 pb-2 text-center text-[12.5px] leading-[18px] text-[#5F6B7A]">{w.privacy}</p>
          </main>
        )}
      </div>
    </div>
  )
}

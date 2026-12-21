/**
 * Words a person reads on a loyalty screen that the screens used to print in
 * English whatever the language (owner's review of the E2E walk, 2026-12-06):
 * the reason the system itself writes on a movement («POS purchase»,
 * «Redeemed: Pulsuz qəhvə») and «this minute» — Chromium has no Azerbaijani
 * relative time and falls back to English.
 *
 * Pure: no Prisma, safe for client code.
 */
type Lang = "az" | "ru" | "en"

const lang = (locale: string): Lang => (locale.startsWith("ru") ? "ru" : locale.startsWith("en") ? "en" : "az")

/**
 * The reasons the till writes on its own movements (till-purchase-store.ts). One place for the words the server
 * stores and the words a screen reads: a cashier's payment with points is not «taken off by hand» (found filming the
 * loyalty guides, 2026-12-07 — the panel said so, with the English reason in quotes).
 */
export const TILL_POINTS_REASON = "Paid with points at the till"
export const TILL_CANCEL_BACK_REASON = "Till purchase cancelled: points paid back"
export const TILL_CANCEL_REASON = "Till purchase cancelled"

type SystemKind = "purchase" | "award" | "reward" | "tillPoints" | "tillCancelBack" | "tillCancel" | "rewardCancelled" | "birthday"

/** A reason the system wrote, as opposed to one a person typed. */
export function systemReason(reason: string | null | undefined): { kind: SystemKind; name?: string } | null {
  const text = (reason ?? "").trim()
  if (text === "POS purchase") return { kind: "purchase" }
  if (text === "POS award") return { kind: "award" }
  if (text === TILL_POINTS_REASON) return { kind: "tillPoints" }
  if (text === TILL_CANCEL_BACK_REASON) return { kind: "tillCancelBack" }
  if (text === TILL_CANCEL_REASON) return { kind: "tillCancel" }
  if (text === "Birthday bonus") return { kind: "birthday" }
  const reward = /^Redeemed:\s*(.+)$/.exec(text)
  if (reward) return { kind: "reward", name: reward[1].trim() }
  const cancelled = /^Reward cancelled:\s*(.*)$/.exec(text)
  if (cancelled) return { kind: "rewardCancelled", name: cancelled[1].trim() }
  return null
}

type Words = Record<Exclude<SystemKind, "reward" | "rewardCancelled">, string> & { reward: (name: string) => string; rewardCancelled: (name: string) => string }

const REASONS: Record<Lang, Words> = {
  az: {
    purchase: "Kassada alış", award: "Kassada xal yazıldı", reward: (name) => `Mükafat alındı: ${name}`,
    tillPoints: "Kassada xalla ödəniş", tillCancelBack: "Alış ləğv edildi: ödənişə gedən xallar qaytarıldı", tillCancel: "Alış ləğv edildi: yazılan xallar silindi",
    rewardCancelled: (name) => (name ? `Mükafat sifarişi ləğv edildi: ${name}` : "Mükafat sifarişi ləğv edildi"), birthday: "Ad günü bonusu",
  },
  ru: {
    purchase: "Покупка на кассе", award: "Начислено на кассе", reward: (name) => `Получена награда: ${name}`,
    tillPoints: "Оплата баллами на кассе", tillCancelBack: "Покупка отменена: баллы оплаты вернулись", tillCancel: "Покупка отменена: начисленные баллы сняты",
    rewardCancelled: (name) => (name ? `Заказ награды отменён: ${name}` : "Заказ награды отменён"), birthday: "Бонус ко дню рождения",
  },
  en: {
    purchase: "Purchase at the till", award: "Points added at the till", reward: (name) => `Reward taken: ${name}`,
    tillPoints: "Paid with points at the till", tillCancelBack: "Purchase cancelled: the points paid came back", tillCancel: "Purchase cancelled: the points earned were taken off",
    rewardCancelled: (name) => (name ? `Reward order cancelled: ${name}` : "Reward order cancelled"), birthday: "Birthday bonus",
  },
}

/** The movement's reason in the reader's language; what a person typed is shown as typed. */
export function reasonText(reason: string | null | undefined, locale: string): string {
  const text = (reason ?? "").trim()
  if (!text) return ""
  const system = systemReason(text)
  if (!system) return text
  const words = REASONS[lang(locale)]
  if (system.kind === "reward") return words.reward(system.name ?? "")
  if (system.kind === "rewardCancelled") return words.rewardCancelled(system.name ?? "")
  return words[system.kind]
}

const AGO: Record<Lang, { now: string; minutes: (n: number) => string; hours: (n: number) => string; yesterday: string; days: (n: number) => string; months: (n: number) => string }> = {
  az: { now: "indicə", minutes: (n) => `${n} dəq əvvəl`, hours: (n) => `${n} saat əvvəl`, yesterday: "dünən", days: (n) => `${n} gün əvvəl`, months: (n) => `${n} ay əvvəl` },
  ru: { now: "только что", minutes: (n) => `${n} мин назад`, hours: (n) => `${n} ч назад`, yesterday: "вчера", days: (n) => `${n} дн. назад`, months: (n) => `${n} мес. назад` },
  en: { now: "just now", minutes: (n) => `${n} min ago`, hours: (n) => `${n} h ago`, yesterday: "yesterday", days: (n) => `${n} days ago`, months: (n) => `${n} mo ago` },
}

/** How long ago, in the reader's language. A moment in the future (a clock that runs ahead) reads as «just now». */
export function timeAgo(iso: string | null | undefined, locale: string, now: number = Date.now()): string {
  if (!iso) return "—"
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return "—"
  const words = AGO[lang(locale)]
  const minutes = Math.floor((now - then) / 60_000)
  if (minutes < 1) return words.now
  if (minutes < 60) return words.minutes(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return words.hours(hours)
  const days = Math.floor(hours / 24)
  if (days === 1) return words.yesterday
  if (days < 30) return words.days(days)
  return words.months(Math.floor(days / 30))
}

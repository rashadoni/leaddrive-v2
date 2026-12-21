/**
 * What the member's card shows in the phone's wallet — Apple and Google from one
 * description, so the two cannot drift apart, and the same facts as the card at
 * its link (`/k/<token>`): the company, the member, balance, tier and the way to
 * the next one, the nearest reward, the QR the till scans.
 *
 * The QR is the card link's own token (src/lib/loyalty/card-link.ts): the till
 * takes it only while it is the account's current one, so «Новая ссылка» changes
 * the card's face and the wallets are told the new code.
 */
import { createHash, createHmac } from "node:crypto"
import type { CardLocale } from "../member-card-types"

export interface WalletCardFace {
  accountId: string
  organizationId: string
  company: string
  locale: CardLocale
  memberName: string | null
  /** «•••• D2XA» — never the whole permanent number. */
  number: string
  points: number
  tier: string | null
  next: { name: string; pointsToGo: number } | null
  /** The cheapest active reward and how far the member is from it. */
  reward: { name: string; cost: number } | null
  /** What the QR carries: the card link's token. */
  token: string
  cardUrl: string
  /** #RRGGBB */
  color: string
}

export type WalletWords = {
  program: string
  points: string
  tier: string
  member: string
  number: string
  reward: string
  rewardReady: (name: string) => string
  rewardToGo: (name: string, points: number) => string
  next: string
  nextToGo: (tier: string, points: number) => string
  openCard: string
  showAtTill: string
  description: (company: string) => string
}

export const WALLET_WORDS: Record<CardLocale, WalletWords> = {
  az: {
    program: "Bonus kartı",
    points: "Xal",
    tier: "Səviyyə",
    member: "Müştəri",
    number: "Kart №",
    reward: "Hədiyyə",
    rewardReady: (name) => `«${name}» götürə bilərsiniz`,
    rewardToGo: (name, points) => `«${name}» üçün ${points} xal qalıb`,
    next: "Növbəti səviyyə",
    nextToGo: (tier, points) => `«${tier}» səviyyəsinə ${points} xal qalıb`,
    openCard: "Kartı aç",
    showAtTill: "Kassada QR kodu göstərin — alışın xalları hesabınıza yazılır.",
    description: (company) => `${company} bonus kartı`,
  },
  ru: {
    program: "Бонусная карта",
    points: "Баллы",
    tier: "Уровень",
    member: "Клиент",
    number: "Карта №",
    reward: "Награда",
    rewardReady: (name) => `Можно получить «${name}»`,
    rewardToGo: (name, points) => `До «${name}» — ${points} баллов`,
    next: "Следующий уровень",
    nextToGo: (tier, points) => `До уровня «${tier}» — ${points} баллов`,
    openCard: "Открыть карту",
    showAtTill: "Покажите QR на кассе — баллы за покупку начислятся на ваш счёт.",
    description: (company) => `Бонусная карта ${company}`,
  },
  en: {
    program: "Loyalty card",
    points: "Points",
    tier: "Level",
    member: "Member",
    number: "Card no.",
    reward: "Reward",
    rewardReady: (name) => `«${name}» is yours to take`,
    rewardToGo: (name, points) => `${points} points to «${name}»`,
    next: "Next level",
    nextToGo: (tier, points) => `${points} points to «${tier}»`,
    openCard: "Open the card",
    showAtTill: "Show the QR at the till — the purchase's points go to your account.",
    description: (company) => `${company} loyalty card`,
  },
}

export const DEFAULT_CARD_COLOR = "#0F766E"

/** The company's colour when it set a usable one, else the card's own. */
export function walletColor(branding: unknown): string {
  const value = branding && typeof branding === "object" ? (branding as Record<string, unknown>).primaryColor : null
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim().toUpperCase() : DEFAULT_CARD_COLOR
}

/** The reward line: ready to take, or how many points are left. */
export function rewardLine(face: WalletCardFace): string | null {
  if (!face.reward) return null
  const words = WALLET_WORDS[face.locale]
  return face.points >= face.reward.cost
    ? words.rewardReady(face.reward.name)
    : words.rewardToGo(face.reward.name, face.reward.cost - face.points)
}

/**
 * The face, hashed: when it is the same as what the wallets were last told,
 * nothing is sent. The account id is in it so two cards never share one.
 */
export function faceFingerprint(face: WalletCardFace): string {
  const shown = [
    face.accountId, face.company, face.locale, face.memberName, face.number, face.points, face.tier,
    face.next?.name ?? null, face.next?.pointsToGo ?? null, face.reward?.name ?? null, face.reward?.cost ?? null,
    face.token, face.color,
  ]
  return createHash("sha256").update(JSON.stringify(shown)).digest("hex")
}

/**
 * When a card's face changed, for Apple. An iPhone asks again with the
 * `Last-Modified` it was given, and an HTTP date has whole seconds: a second
 * change inside the same second would read «not modified», and the phone would
 * keep the older card (customer adds the card, cashier credits it a moment
 * later). So a change is always stamped in a later second than the previous one.
 */
export function nextChangeAt(previous: Date | null, now: Date): Date {
  if (!previous) return now
  const nextSecond = (Math.floor(previous.getTime() / 1000) + 1) * 1000
  return now.getTime() >= nextSecond ? now : new Date(nextSecond)
}

const WALLET_CONTEXT = "loyalty-wallet:v1"

function walletSecret(env: Partial<Record<string, string | undefined>>): string | null {
  const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}

/**
 * The token Apple's devices present for a card (`Authorization: ApplePass …`).
 * Bound to the account and not to the link's version: «Новая ссылка» changes the
 * QR on the card, and the phone must still be able to fetch that new card.
 */
export function appleAuthToken(accountId: string, env: Partial<Record<string, string | undefined>> = process.env): string | null {
  const key = walletSecret(env)
  if (!key) return null
  return createHmac("sha256", key).update(`${WALLET_CONTEXT}\napple-auth\n${accountId}`).digest().subarray(0, 24).toString("base64url")
}

/** The company's mark for Google's card (`/…/loyalty-wallet-service/logo/<orgId>.<mac>.png`). */
export function logoKey(organizationId: string, env: Partial<Record<string, string | undefined>> = process.env): string | null {
  const key = walletSecret(env)
  if (!key || !/^[A-Za-z0-9_-]{6,64}$/.test(organizationId)) return null
  const mac = createHmac("sha256", key).update(`${WALLET_CONTEXT}\nlogo\n${organizationId}`).digest().subarray(0, 12).toString("base64url")
  return `${organizationId}.${mac}`
}

export function readLogoKey(value: unknown, env: Partial<Record<string, string | undefined>> = process.env): string | null {
  if (typeof value !== "string") return null
  const organizationId = value.split(".")[0]
  const expected = logoKey(organizationId, env)
  return expected && expected === value ? organizationId : null
}

/** Two letters of the company for the card's mark. */
export function companyInitials(company: string): string {
  const words = company.replace(/[«»"'()]/g, " ").split(/\s+/).filter((word) => /\p{L}|\p{N}/u.test(word))
  const letters = words.length >= 2 ? `${[...words[0]][0]}${[...words[1]][0]}` : [...(words[0] ?? "★")].slice(0, 2).join("")
  return letters.toLocaleUpperCase("az")
}

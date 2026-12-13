/**
 * The shape of a member's card as the public card answer gives it — shared by
 * the server (src/lib/loyalty/member-card.ts) and the page in the member's
 * browser, which must not pull any server code into its bundle.
 */
export type CardLocale = "az" | "ru" | "en"

export type CardHistoryKind = "earn" | "redeem" | "expire" | "credit" | "debit"

export interface MemberCardView {
  state: "ok"
  sample: boolean
  company: string
  locale: CardLocale
  member: { name: string | null; number: string }
  points: number
  tier: string | null
  next: { name: string; pointsToGo: number; progressPct: number } | null
  /** The tier and the next one as each language of the card's switch says them; absent in an older answer. */
  tierIn?: Record<CardLocale, { tier: string | null; next: string | null }>
  rewards: Array<{ name: string; cost: number }>
  history: Array<{ kind: CardHistoryKind; delta: number; at: string; reward: string | null }>
  qr: string | null
  /** on / off — the member's own switch; stopped — they wrote STOP; none — the company sends no messages. */
  notices: "on" | "off" | "stopped" | "none"
  /** Which phone wallets the platform can put this card into (src/lib/loyalty/wallet/config.ts). */
  wallets: { apple: boolean; google: boolean }
}

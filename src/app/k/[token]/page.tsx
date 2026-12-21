import type { Metadata } from "next"
import { MemberCardView } from "@/components/loyalty/member-card-view"

// The card is the member's balance now: never a stored copy.
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * What a messenger shows of a pasted link is the title and description, to
 * everybody in the chat: neither names the company or the member.
 */
export const metadata: Metadata = {
  title: "Bonus kartı · Бонусная карта",
  robots: { index: false, follow: false, nocache: true },
}

/**
 * /k/[token] — a loyalty member's own card, the button of every WhatsApp
 * message about their points (src/lib/loyalty/card-link.ts). It reads nothing
 * itself: the view asks GET /api/v1/public/loyalty-card/[token] in the
 * member's browser, so one route decides what a person with no login is told.
 */
export default async function LoyaltyMemberCardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <MemberCardView key={token} token={token} />
}

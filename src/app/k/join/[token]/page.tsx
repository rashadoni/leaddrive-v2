import type { Metadata } from "next"
import { JoinView } from "@/components/loyalty/join-view"

export const dynamic = "force-dynamic"
export const revalidate = 0

/** What a messenger shows of a pasted link: neither line names the company. */
export const metadata: Metadata = {
  title: "Bonus kartı · Бонусная карта",
  robots: { index: false, follow: false, nocache: true },
}

/**
 * /k/join/[token] — the company's join link (src/lib/loyalty/self-join.ts): a
 * customer writes a name and a WhatsApp number, names the code sent to it and
 * lands on their own card (/k/<card token>). The page reads nothing itself:
 * the view asks /api/v1/public/loyalty-join/[token] in the customer's browser.
 */
export default async function LoyaltyJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <JoinView key={token} token={token} />
}

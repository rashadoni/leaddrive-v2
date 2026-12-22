import type { Metadata } from "next"
import { WinView } from "@/components/loyalty/campaign/win-view"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const metadata: Metadata = {
  title: "Kampaniya · Акция",
  robots: { index: false, follow: false, nocache: true },
}

/** A receipt campaign's page, opened by the QR in the store (src/lib/loyalty/campaign). */
export default async function LoyaltyCampaignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <WinView key={token} token={token} />
}

import type { Metadata } from "next"
import { StartView } from "@/components/trial/start-view"
import { readCameFrom } from "@/lib/came-from"
import { readTrialWants } from "@/lib/trial/trial"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "LeadDrive — 14 gün pulsuz",
  description: "CRM-i 14 gün pulsuz sınayın: kart lazım deyil, menecer gözləmədən.",
}

/**
 * /start — a company registers itself for a 14-day trial (src/lib/trial). Public: the link under the
 * sign-in form and the demo page's «14 günlük pulsuz sınaq» block lead here. The page reads nothing
 * itself; the view asks /api/v1/public/trial/*. `?for=hr` opens it with that one thing chosen — a site that sells one
 * line links here so. `&from=staffdrive`: which site sent them (src/lib/came-from.ts).
 */
export default async function StartPage({ searchParams }: { searchParams: Promise<{ for?: string | string[]; from?: string | string[] }> }) {
  const { for: asked, from } = await searchParams
  return <StartView initialWants={readTrialWants([asked].flat())} from={readCameFrom(from)} />
}

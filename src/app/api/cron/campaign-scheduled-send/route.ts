import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runWhatsAppCampaignDispatch } from "@/lib/campaigns/whatsapp-dispatch"
import { runScheduledCampaignSends } from "@/lib/campaigns/scheduled-send-job"
import { runAbTestWinners } from "@/lib/campaigns/ab-test-winner"
import { runLoyaltyWhatsAppNotices } from "@/lib/loyalty/whatsapp-notices"
import { runLoyaltyWalletSync } from "@/lib/loyalty/wallet/sync"
import { runCompanyMailChecks } from "@/lib/company-mail/store"

/**
 * Sends campaigns whose scheduled time has come, then the A/B winners whose
 * test time is over, then the loyalty members' WhatsApp messages about their
 * points, then the company mail domains waiting for their DNS records (a domain
 * is looked at every ten minutes, a connected one once a day —
 * src/lib/company-mail/store.ts). Every minute from
 * `scripts/install-resilience-crons.sh` — the loyalty messages and the domain
 * checks ride on this tick because no minute may start more than fifteen
 * schedules (cron-trigger-spread.test.ts).
 * Why a campaign can never go out twice is documented in
 * `src/lib/campaigns/scheduled-send-job.ts` and `ab-test-winner.ts`; why a
 * movement of points is told at most once in `src/lib/loyalty/whatsapp-notices.ts`.
 */
export async function POST(req: NextRequest) {
  // Authenticate first: the job discovers due campaigns across every tenant.
  const cronError = requireCronAuth(req)
  if (cronError) return cronError

  // Deploy verification proves the schedule is wired up. It must not send.
  if (new URL(req.url).searchParams.get("smoke") === "1") {
    return NextResponse.json({ success: true, data: { due: 0, sent: 0, smoke: true } })
  }

  try {
    const summary = await runScheduledCampaignSends()
    const abWinners = await runAbTestWinners()
    const whatsapp = await runWhatsAppCampaignDispatch()
    // Its own failure must not fail the campaigns above.
    const loyaltyNotices = await runLoyaltyWhatsAppNotices().catch((error: unknown) => {
      console.error("[Campaign Cron] loyalty notices failed:", error instanceof Error ? error.name : typeof error)
      return null
    })
    // Cards in the phone's wallet follow the balance (src/lib/loyalty/wallet/sync.ts).
    const loyaltyWallets = await runLoyaltyWalletSync().catch((error: unknown) => {
      console.error("[Campaign Cron] loyalty wallets failed:", error instanceof Error ? error.name : typeof error)
      return null
    })
    const companyMail = await runCompanyMailChecks().catch((error: unknown) => {
      console.error("[Campaign Cron] company mail checks failed:", error instanceof Error ? error.name : typeof error)
      return null
    })
    return NextResponse.json({ success: true, data: { ...summary, abWinners, whatsapp, loyaltyNotices, loyaltyWallets, companyMail } })
  } catch (error) {
    console.error("[Campaign Cron] scheduled-send failed:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

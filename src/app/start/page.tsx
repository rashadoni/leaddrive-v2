import { headers } from "next/headers"
import { isStaffDriveHost } from "@/lib/brand"
import type { Metadata } from "next"
import { StartView } from "@/components/trial/start-view"
import { dashboardFont } from "@/lib/fonts/dashboard-font"
import { readCameFrom } from "@/lib/came-from"
import { readTrialWants } from "@/lib/trial/trial"

export const dynamic = "force-dynamic"

type Search = Promise<{ for?: string | string[]; from?: string | string[] }>

export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  return (await cameFrom((await searchParams).from)) === "staffdrive"
    ? { title: "StaffDrive — 14 gün pulsuz", description: "Kadr uçotunu 14 gün pulsuz sınayın: kart lazım deyil, menecer gözləmədən." }
    : { title: "LeadDrive — 14 gün pulsuz", description: "CRM-i 14 gün pulsuz sınayın: kart lazım deyil, menecer gözləmədən." }
}

/** Which site sent the person; a StaffDrive address (lib/brand.ts) says it without the link's help. */
async function cameFrom(from: string | string[] | undefined) {
  return isStaffDriveHost((await headers()).get("host")) ? "staffdrive" as const : readCameFrom(from)
}

/**
 * /start — a company registers itself for a 14-day trial (src/lib/trial). Public: the link under the
 * sign-in form and the demo page's «14 günlük pulsuz sınaq» block lead here. The page reads nothing
 * itself; the view asks /api/v1/public/trial/*. `?for=hr` opens it with that one thing chosen — a site that sells one
 * line links here so. `&from=staffdrive`: which site sent them (src/lib/came-from.ts).
 */
export default async function StartPage({ searchParams }: { searchParams: Search }) {
  const { for: asked, from } = await searchParams
  // The font is staffdrive.app's too; the page takes it only for a person sent by that site (trial.css).
  return (
    <div className={dashboardFont.variable}>
      <StartView initialWants={readTrialWants([asked].flat())} from={await cameFrom(from)} />
    </div>
  )
}

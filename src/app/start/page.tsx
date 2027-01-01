import { headers } from "next/headers"
import { isStaffDriveHost } from "@/lib/brand"
import type { Metadata } from "next"
import { StartView, type StartInvite } from "@/components/trial/start-view"
import { abroadCountry } from "@/lib/access-gate/abroad"
import { readCameFrom } from "@/lib/came-from"
import { readTrialInvite } from "@/lib/trial/signup-store"
import { readTrialWants } from "@/lib/trial/trial"

export const dynamic = "force-dynamic"

type Search = Promise<{ for?: string | string[]; from?: string | string[]; go?: string | string[] }>

export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  return (await cameFrom((await searchParams).from)) === "staffdrive"
    ? { title: "StaffDrive — 14 gün pulsuz", description: "Kadr uçotunu 14 gün pulsuz sınayın: VÖEN-i yazın, girişi açaq. Kart lazım deyil." }
    : { title: "LeadDrive — 14 gün pulsuz", description: "CRM-i 14 gün pulsuz sınayın: VÖEN-i yazın, girişi açaq. Kart lazım deyil." }
}

/** Which site sent the person; a StaffDrive address (lib/brand.ts) says it without the link's help. */
async function cameFrom(from: string | string[] | undefined) {
  return isStaffDriveHost((await headers()).get("host")) ? "staffdrive" as const : readCameFrom(from)
}

/**
 * /start — a company asks for a 14-day trial (src/lib/trial). Public: the link under the sign-in form and
 * the demo page's «14 günlük pulsuz sınaq» block lead here. The view asks /api/v1/public/trial/*.
 * `?go=<invite>` — the link of the letter the owner's «allow» sends (src/lib/access-gate): the page reads
 * whom it is for, and the person sets a password. `?for=hr` opens it with that one thing chosen — a site that sells one
 * line links here so. `&from=staffdrive`: which site sent them (src/lib/came-from.ts).
 */
export default async function StartPage({ searchParams }: { searchParams: Search }) {
  const { for: asked, from, go } = await searchParams
  const invite = typeof go === "string" ? await inviteOf(go) : null
  return <StartView initialWants={readTrialWants(invite?.wants ?? [asked].flat())} from={await cameFrom(from)} invite={invite} abroad={abroadCountry(await headers()) !== null} />
}

async function inviteOf(token: string): Promise<(StartInvite & { wants: string[] }) | null> {
  const found = await readTrialInvite(token)
  return found
    ? { token, state: found.used ? "used" : "good", company: found.company, email: found.used ? "" : found.email, wants: found.wants }
    : { token: "", state: "over", company: "", email: "", wants: [] }
}

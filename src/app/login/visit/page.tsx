import type { Metadata } from "next"
import { PlatformVisitEntry } from "@/components/platform-admin/visit-entry"

export const metadata: Metadata = { title: "LeadDrive", robots: { index: false, follow: false } }

/** The door of a visit from the platform administration (lib/platform-admin/visits.ts). */
export default function PlatformVisitPage() {
  return <PlatformVisitEntry />
}

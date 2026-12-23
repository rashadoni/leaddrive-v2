import type { Metadata } from "next"
import { TrialPlansView } from "@/components/trial/trial-plans-view"

export const dynamic = "force-dynamic"

export const metadata: Metadata = { title: "LeadDrive", robots: { index: false, follow: false } }

/**
 * /trial — where a company on a trial it registered for itself chooses a plan, and the one page it
 * reaches once the trial is over (src/lib/trial/trial-gate.ts). Outside the dashboard shell on
 * purpose: after the end every other call of the shell answers 403.
 */
export default function TrialPage() {
  return <TrialPlansView />
}

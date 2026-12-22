"use client"

import { Suspense } from "react"
import { MotionPage } from "@/components/ui/motion"
import { CampaignsPage } from "@/components/loyalty/campaign/campaigns-page"

/** Receipt campaigns with instant prizes (src/lib/loyalty/campaign). */
export default function LoyaltyCampaignsPage() {
  return (
    <MotionPage className="p-4 sm:p-6">
      <div className="mx-auto max-w-7xl">
        <Suspense fallback={null}>
          <CampaignsPage />
        </Suspense>
      </div>
    </MotionPage>
  )
}

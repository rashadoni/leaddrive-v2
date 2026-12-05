"use client"

import { Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"
import { CampaignWizard } from "@/components/campaigns/campaign-wizard"

/** «New campaign» — the four-step wizard; `?id=` reopens its draft. */
function WizardPage() {
  const params = useSearchParams()
  // Read once: the wizard writes `?id=` itself after the first save, and must
  // not start over when it does.
  const [draftId] = useState(() => params.get("id") || undefined)
  return <CampaignWizard draftId={draftId} />
}

export default function NewCampaignPage() {
  return (
    <Suspense fallback={null}>
      <WizardPage />
    </Suspense>
  )
}

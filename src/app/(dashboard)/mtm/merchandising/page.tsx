import { Suspense } from "react"
import { MerchWorkspace } from "@/components/mtm/merch/merch-workspace"
import { MtmFeatureGate } from "@/components/mtm/mtm-feature-gate"

export default function MtmMerchandisingPage() {
  return (
    <MtmFeatureGate feature="merchandisingEnabled">
      <Suspense fallback={null}>
        <MerchWorkspace />
      </Suspense>
    </MtmFeatureGate>
  )
}

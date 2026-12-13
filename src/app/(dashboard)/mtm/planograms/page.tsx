import { Suspense } from "react"
import { MtmFeatureGate } from "@/components/mtm/mtm-feature-gate"
import { PlanogramWorkspace } from "@/components/mtm/planogram/planogram-workspace"

export default function MtmPlanogramsPage() {
  return (
    <MtmFeatureGate feature="planogramsEnabled">
      <Suspense fallback={null}>
        <PlanogramWorkspace />
      </Suspense>
    </MtmFeatureGate>
  )
}

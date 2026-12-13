import { MtmFeatureGate } from "@/components/mtm/mtm-feature-gate"
import { PlanogramEditor } from "@/components/mtm/planogram/planogram-editor"

export default async function MtmPlanogramPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <MtmFeatureGate feature="planogramsEnabled">
      <PlanogramEditor id={id} />
    </MtmFeatureGate>
  )
}

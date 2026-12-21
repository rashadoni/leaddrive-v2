"use client"

/** One call of «Söhbət analitikası» — src/components/call-quality/call-card.tsx. */
import { use } from "react"
import { MotionPage } from "@/components/ui/motion"
import { CallCard } from "@/components/call-quality/call-card"

export default function ConversationCallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return (
    <MotionPage className="p-6">
      <div className="max-w-6xl mx-auto">
        <CallCard callId={id} />
      </div>
    </MotionPage>
  )
}

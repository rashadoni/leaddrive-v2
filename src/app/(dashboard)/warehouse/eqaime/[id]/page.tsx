"use client"

import { use } from "react"
import { EqaimeAcceptPage } from "@/components/erp/eqaime-accept"

/** One incoming e-qaimə received: which goods, how much came, done (ERP card 024a, rules E-12–E-12g). */
export default function ReceiveEqaimePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <EqaimeAcceptPage key={id} id={id} />
}

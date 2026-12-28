"use client"

import { useParams } from "next/navigation"
import { EnvelopePage } from "@/components/finance/funds/envelope-page"

export default function OneEnvelopePage() {
  return <EnvelopePage id={String(useParams()?.id ?? "")} />
}

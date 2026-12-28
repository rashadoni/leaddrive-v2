"use client"

import { useParams } from "next/navigation"
import { EnvelopeFormPage } from "@/components/finance/funds/envelope-form"

export default function EditEnvelopePage() {
  return <EnvelopeFormPage id={String(useParams()?.id ?? "")} />
}

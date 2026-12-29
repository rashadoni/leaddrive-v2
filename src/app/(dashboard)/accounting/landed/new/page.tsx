"use client"

import { useSearchParams } from "next/navigation"
import { LandedPaperPage } from "@/components/erp/landed-form"

/** A declaration or a carrier's bill (ERP card 047k): `way` — which of them, `source` — the invoice whose goods become dearer. */
export default function AccountingLandedNewPage() {
  const query = useSearchParams()
  return <LandedPaperPage key={`${query.get("way") ?? ""}|${query.get("source") ?? ""}`} id={null} />
}

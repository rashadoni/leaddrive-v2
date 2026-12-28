import { Suspense } from "react"
import { OpeningSectionPage } from "@/components/erp/opening-section"

/** One section of the opening balances (ERP card 042, rules A-79–A-85). */
export default function AccountingOpeningSectionPage() {
  return <Suspense><OpeningSectionPage /></Suspense>
}

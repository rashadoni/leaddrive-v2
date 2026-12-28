import { Suspense } from "react"
import { OpeningStartPage } from "@/components/erp/opening-start"

/** «Начать работу» (ERP card 042a, rules A-03, A-76). */
export default function AccountingOpeningStartPage() {
  return <Suspense><OpeningStartPage /></Suspense>
}

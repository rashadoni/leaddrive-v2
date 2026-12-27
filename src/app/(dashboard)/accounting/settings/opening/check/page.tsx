import { Suspense } from "react"
import { OpeningCheckPage } from "@/components/erp/opening-check"

/** The balances beside the previous program (ERP card 042a, rule A-76). */
export default function AccountingOpeningCheckPage() {
  return <Suspense><OpeningCheckPage /></Suspense>
}

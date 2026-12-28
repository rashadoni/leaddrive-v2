import { Suspense } from "react"
import { OpeningPage } from "@/components/erp/opening-home"

/** «Помощник ввода остатков» (ERP card 042, rules A-77–A-78). */
export default function AccountingOpeningPage() {
  return <Suspense><OpeningPage /></Suspense>
}

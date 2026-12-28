import { Suspense } from "react"
import { OpeningVatQuestionsPage } from "@/components/erp/opening-vat-questions"

/** The VAT of the previous program a person decides on (ERP card 042a, rules O-03, I-09). */
export default function AccountingOpeningVatPage() {
  return <Suspense><OpeningVatQuestionsPage /></Suspense>
}

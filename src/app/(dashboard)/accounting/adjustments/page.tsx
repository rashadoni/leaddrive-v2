"use client"

import { AdjustmentsPage } from "@/components/erp/adjustments"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Корректировка долга»: the corrections (ERP card 036, rule R-05). */
export default function AccountingAdjustmentsPage() {
  return <AdjustmentsPage filter={<LegalEntityFilter />} />
}

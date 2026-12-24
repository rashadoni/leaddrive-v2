"use client"

import { AccountingPanel } from "@/components/erp/accounting-panel"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** The panel of «Бухгалтерия» (the owner's mock-up docs/mockups/erp-ux); its figures are of one organization when one is chosen (rule A-04). */
export default function AccountingPage() {
  return <AccountingPanel filter={<LegalEntityFilter />} />
}

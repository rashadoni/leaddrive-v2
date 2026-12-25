"use client"

import { ReconciliationsPage } from "@/components/erp/reconciliations"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Акт сверки расчетов»: the acts that are kept (ERP card 036, rule R-07). */
export default function AccountingReconciliationsPage() {
  return <ReconciliationsPage filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { MoneyJournalPage } from "@/components/erp/money-journal"

/** «Кассовые документы» (ERP card 031, rules D-01–D-03). */
export default function AccountingCashPage() {
  return <MoneyJournalPage journal="cash" filter={<LegalEntityFilter />} />
}

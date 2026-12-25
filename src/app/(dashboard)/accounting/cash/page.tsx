"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { MoneyJournalPage } from "@/components/erp/money-journal"

/** «Кассовые документы» (ERP card 031, rules D-01–D-03). It stands in the menu when its documents are written (card 032). */
export default function AccountingCashPage() {
  return <MoneyJournalPage journal="cash" filter={<LegalEntityFilter />} />
}

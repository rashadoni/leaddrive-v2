import { CurrencyPage } from "@/components/erp/currency-home"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Валюта» (ERP card 047j): what we have in dollars and euro, whom we owe in them, today's rate. */
export default function AccountingCurrencyPage() {
  return <CurrencyPage filter={<LegalEntityFilter />} />
}

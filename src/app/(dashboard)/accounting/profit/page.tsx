import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ProfitPage } from "@/components/erp/profit"

/** «Прибыль и налог» (ERP card 047l): what a month and its year earned, and the profit tax. */
export default function AccountingProfitPage() {
  return <ProfitPage filter={<LegalEntityFilter />} />
}

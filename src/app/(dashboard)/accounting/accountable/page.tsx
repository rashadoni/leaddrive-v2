import { AccountablePage } from "@/components/erp/accountable-home"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Деньги у сотрудников» (ERP card 047i): who holds how much of the company's money. */
export default function AccountingAccountablePage() {
  return <AccountablePage filter={<LegalEntityFilter />} />
}

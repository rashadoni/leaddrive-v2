import { BankStatementPage } from "@/components/erp/bank-statement"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Bank çıxarışı»: the bank's file is loaded and its lines become payments (ERP card 034a). */
export default function AccountingBankStatementPage() {
  return <BankStatementPage filter={<LegalEntityFilter />} />
}

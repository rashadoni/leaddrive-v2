"use client"

import { ContractsAndDebts } from "@/components/erp/contracts-debts"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Müqavilələr və borclar» (ERP card 024, rules A-58, R-01): the directory of contracts with what is owed by each; «Организация:» over it (rule A-04). */
export default function ContractsPage() {
  return <ContractsAndDebts filter={<LegalEntityFilter />} />
}

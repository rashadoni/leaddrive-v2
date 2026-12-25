"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { OperationsPage } from "@/components/erp/operations-list"

/** «Операции, введенные вручную» (ERP card 027, rule D-4.1); «Организация:» over it (rule A-04). */
export default function AccountingOperationsPage() {
  return <OperationsPage filter={<LegalEntityFilter />} />
}

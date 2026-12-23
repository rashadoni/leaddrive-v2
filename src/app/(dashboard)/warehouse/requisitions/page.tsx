"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { RequisitionList } from "@/components/erp/stock-documents"

/** «Требование-накладная» of «Склад» (ERP card 017), with «Организация:» over the list (rule A-04). */
export default function RequisitionListPage() {
  return <RequisitionList filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { TransferList } from "@/components/erp/stock-documents"

/** «Перемещение товаров» of «Склад» (ERP card 018), with «Организация:» over the list (rule A-04). */
export default function TransferListPage() {
  return <TransferList filter={<LegalEntityFilter />} />
}

"use client"

import { LedgerReportPage } from "@/components/erp/ledger-page"

/** «Карточка счета» (ERP card 028, rule D-7.5): simply or as the program's form; «Организация» is a field of its head. */
export default function CardReportPage() {
  return <LedgerReportPage report="card" />
}

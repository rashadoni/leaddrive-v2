"use client"

import { LedgerReportPage } from "@/components/erp/ledger-page"

/** «Анализ субконто» (ERP card 028, rule D-7.7): simply or as the program's form; «Организация» is a field of its head. */
export default function SubkontoReportPage() {
  return <LedgerReportPage report="subkonto" />
}

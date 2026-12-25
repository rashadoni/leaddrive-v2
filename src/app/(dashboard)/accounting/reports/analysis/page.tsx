"use client"

import { LedgerReportPage } from "@/components/erp/ledger-page"

/** «Анализ счета» (ERP card 028, rule D-7.6): simply or as the program's form; «Организация» is a field of its head. */
export default function AnalysisReportPage() {
  return <LedgerReportPage report="analysis" />
}

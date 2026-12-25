"use client"

import { LedgerReportPage } from "@/components/erp/ledger-page"

/** «Оборотно-сальдовая ведомость» (ERP card 028, rule D-7.3): simply or as the program's form; «Организация» is a field of its head. */
export default function BalanceReportPage() {
  return <LedgerReportPage report="balance" />
}

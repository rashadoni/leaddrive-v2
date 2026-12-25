"use client"

import { LedgerReportPage } from "@/components/erp/ledger-page"

/** «Оборотно-сальдовая ведомость по счету» (ERP card 028, rule D-7.4): simply or as the program's form; «Организация» is a field of its head. */
export default function AccountReportPage() {
  return <LedgerReportPage report="account" />
}

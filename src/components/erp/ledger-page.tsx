"use client"

/** A report of the accountant in the look the person works in (ERP card 028): one answer, told simply or as the program's sheet. */
import { useCallback, type ComponentType } from "react"
import { CardSimple } from "@/components/erp/ledger-days"
import { LedgerForm } from "@/components/erp/ledger-form"
import { AccountSimple, AnalysisSimple, BalanceSimple, SubkontoSimple, type SimpleReport } from "@/components/erp/ledger-simple"
import { useLedgerReport, type LedgerStart } from "@/components/erp/ledger-state"
import { LookSwitch, useLook } from "@/components/erp/work-parts"
import type { AccountReport, ReportSettings } from "@/lib/erp/ledger-reports"

const SIMPLE: Record<AccountReport, ComponentType<SimpleReport>> = { balance: BalanceSimple, account: AccountSimple, card: CardSimple, analysis: AnalysisSimple, subkonto: SubkontoSimple }
/** What a report opens with before anything is chosen: the goods in the warehouse, the money in the bank, the counterparties. */
const accountOf = (start: LedgerStart, code: string) => (start.accounts.some((one) => one.code === code) ? code : start.accounts.find((one) => one.code.length > 2)?.code ?? "")
const USUAL: Record<AccountReport, (start: LedgerStart) => Partial<ReportSettings>> = {
  balance: () => ({}),
  account: (start) => ({ account: accountOf(start, "205.01"), order: "sum" }),
  card: (start) => ({ account: accountOf(start, "223.01") }),
  analysis: (start) => ({ account: accountOf(start, "223.01"), corrBySubaccounts: true }),
  subkonto: () => ({ about: "counterparties", order: "sum" }),
}

export function LedgerReportPage({ report }: { report: AccountReport }) {
  const [look, setLook] = useLook()
  const work = useLedgerReport(report, { auto: look === "simple", usual: useCallback((start: LedgerStart) => USUAL[report](start), [report]) })
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <LedgerForm work={work} looks={looks} />
  const Simple = SIMPLE[report]
  return <Simple work={work} looks={looks} />
}

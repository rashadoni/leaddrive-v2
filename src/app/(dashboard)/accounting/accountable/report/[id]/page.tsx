import { AccountableReportPage } from "@/components/erp/accountable-report"

/** An «Авансовый отчёт» as it is written (ERP card 047i); it names its organization itself. */
export default async function AccountingAccountableReportPage({ params }: { params: Promise<{ id: string }> }) {
  return <AccountableReportPage id={(await params).id} />
}

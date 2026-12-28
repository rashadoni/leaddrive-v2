import { MonthClosePage } from "@/components/erp/month-close"

/** «Регламентная операция»: the document has no form of its own, its month opens (ERP card 044, rule D-5.4). */
export default async function AccountingMonthOperationPage({ params }: { params: Promise<{ id: string }> }) {
  return <MonthClosePage document={(await params).id} />
}

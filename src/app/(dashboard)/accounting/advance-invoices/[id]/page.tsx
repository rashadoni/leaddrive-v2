import { AdvanceInvoicesPage } from "@/components/erp/advance-invoices"

/** One of them, among the others of its month (ERP card 035, rule C-06b). */
export default async function AccountingAdvanceInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  return <AdvanceInvoicesPage document={(await params).id} />
}

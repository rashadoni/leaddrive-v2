import { VatMonthPage } from "@/components/erp/vat-month"

/** One «Взаимозачет НДС», in its month (ERP card 039, rule P-03). */
export default async function AccountingVatDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  return <VatMonthPage document={(await params).id} />
}

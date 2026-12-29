import { CurrencyPaymentPage } from "@/components/erp/currency-payment"

/** One payment in currency (ERP card 047j). */
export default async function AccountingCurrencyPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  return <CurrencyPaymentPage id={(await params).id} />
}
